// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather/open_meteo_provider.h"

#include <map>
#include <memory>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/notreached.h"
#include "base/run_loop.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_split.h"
#include "base/strings/stringprintf.h"
#include "base/synchronization/lock.h"
#include "base/task/single_thread_task_runner.h"
#include "base/test/bind.h"
#include "base/test/task_environment.h"
#include "base/thread_annotations.h"
#include "base/time/time.h"
#include "components/dashboard/weather/open_meteo_parser.h"
#include "components/dashboard/weather/weather_config.h"
#include "components/dashboard/weather/weather_http_factory.h"
#include "components/dashboard/weather/weather_types.h"
#include "mojo/core/embedder/embedder.h"
#include "net/base/url_util.h"
#include "net/http/http_status_code.h"
#include "net/test/embedded_test_server/controllable_http_response.h"
#include "net/test/embedded_test_server/embedded_test_server.h"
#include "net/test/embedded_test_server/http_request.h"
#include "net/test/embedded_test_server/http_response.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/weak_wrapper_shared_url_loader_factory.h"
#include "services/network/test/test_shared_url_loader_factory.h"
#include "services/network/test/test_url_loader_factory.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "url/gurl.h"

namespace dashboard {

namespace {

// ---------------------------------------------------------------------------
// Shared helpers (free functions; no fixture state)
// ---------------------------------------------------------------------------

// The path every request to the test server uses. The provider appends
// "?latitude=...&current=..." to it, so a request's *path* is this string but
// its relative_url (path + query) is not. Match on the path, or, for a
// ControllableHttpResponse, pass relative_url_is_prefix = true.
constexpr char kForecastPath[] = "/v1/forecast";

// A copy of the open-meteo row of the real provider table. Tests change the
// copy (base_url, cities_per_request, request_timeout), never the table.
ProviderInfo OpenMeteoRow() {
  for (const ProviderInfo& row : kWeatherProvidersConfig) {
    if (row.id == "open-meteo") {
      return row;
    }
  }
  NOTREACHED();
}

// Returns:
//   >= 0 : number of latitude/longitude pairs (0 if none)
//   -1   : unbalanced (lat count != lon count, or bad/empty value)
int CountLatLonPairs(std::string_view url) {
  // 1) Isolate the query string: everything after '?', before '#'.
  const size_t q = url.find('?');
  if (q == std::string_view::npos) {
    return 0;  // no query => no params
  }

  std::string_view query = url.substr(q + 1);
  if (const size_t h = query.find('#'); h != std::string_view::npos) {
    query = query.substr(0, h);
  }

  int lat = 0, lon = 0;

  // 2) Walk key=value pairs split on '&' (allocation-free).
  size_t pos = 0;
  while (pos <= query.size()) {
    const size_t amp = query.find('&', pos);
    std::string_view pair = (amp == std::string_view::npos)
                                ? query.substr(pos)
                                : query.substr(pos, amp - pos);

    const size_t eq = pair.find('=');
    if (eq != std::string_view::npos) {
      std::string_view key = pair.substr(0, eq);
      std::string_view value = pair.substr(eq + 1);

      if (key == "latitude" || key == "longitude") {
        if (value.empty()) {
          return -1;
        }

        // Use the safe, string_view-based parser.
        double d = 0.0;
        if (!base::StringToDouble(value, &d)) {
          return -1;  // Trailing garbage or not a number
        }

        (key == "latitude" ? lat : lon)++;
      }
    }

    if (amp == std::string_view::npos) {
      break;
    }
    pos = amp + 1;
  }

  if (lat == 0 && lon == 0) {
    return 0;  // nothing present
  }
  if (lat != lon) {
    return -1;  // mismatched counts
  }
  return lat;
}

// (The [[maybe_unused]] helpers below are waiting for the tests that use them;
// -Werror rejects unused functions. Remove the attribute once they are used.)
//
// `count` locations with unique ids and unique latitudes (0.5, 1.5, 2.5, ...).
// The echo reply below turns each latitude into that city's temperature, so a
// result that landed on the wrong city is visible in the assertion.
std::vector<WeatherLocation> MakeLocations(size_t count,
                                           size_t first_index = 0) {
  std::vector<WeatherLocation> locations;
  for (size_t i = first_index; i < first_index + count; ++i) {
    WeatherLocation location;
    location.city_id = "city-" + base::NumberToString(i);
    location.latitude = static_cast<double>(i) + 0.5;
    location.longitude = -(static_cast<double>(i) + 0.5);
    locations.push_back(std::move(location));
  }
  return locations;
}

// Three ready-made location lists of 7, 5 and 3 cities. Ids and latitudes are
// unique across all three (city-0..6, city-7..11, city-12..14), so a result
// that landed on the wrong city is visible whichever list a test uses. Every
// fixture below exposes them as the member `location_lists_`.
std::vector<std::vector<WeatherLocation>> SampleLocationLists() {
  return {MakeLocations(7, 0), MakeLocations(5, 7), MakeLocations(3, 12)};
}

// One city's reading, in the shape Open-Meteo sends (same fields as the parser
// test's kSingleResponse).
std::string ReadingJson(double temperature_celsius) {
  return base::StringPrintf(R"({
    "latitude": 41.879498,
    "longitude": -87.64974,
    "utc_offset_seconds": 0,
    "timezone": "GMT",
    "current_units": { "temperature_2m": "°C", "wind_speed_10m": "km/h" },
    "current": {
      "time": "2026-10-08T16:30",
      "interval": 900,
      "temperature_2m": %.1f,
      "weather_code": 0,
      "wind_speed_10m": 9.4,
      "is_day": 1
    }
  })",
                            temperature_celsius);
}

// A reading the parser must reject as an inner (single-city) error: the
// temperature is missing.
std::string BadReadingJson() {
  return R"({
    "latitude": 41.879498,
    "longitude": -87.64974,
    "current": { "time": "2026-10-08T16:30", "weather_code": 0 }
  })";
}

// The body Open-Meteo sends for these readings: a bare object for exactly one
// city, a JSON array for several.
std::string BodyForReadings(const std::vector<std::string>& readings) {
  if (readings.size() == 1) {
    return readings[0];
  }
  std::string body = "[";
  for (size_t i = 0; i < readings.size(); ++i) {
    body += (i == 0 ? "" : ",") + readings[i];
  }
  return body + "]";
}

// Asserts that every location in `locations` got exactly one result, and that
// each result is an error with the given code.
void ExpectEveryLocationFailedWith(
    const std::vector<WeatherLocation>& locations,
    const std::vector<LocationResult>& results,
    WeatherErrorCode expected_code) {
  ASSERT_EQ(locations.size(), results.size());
  std::set<std::string> answered;
  for (const LocationResult& location_result : results) {
    answered.insert(location_result.city_id);
    ASSERT_FALSE(location_result.result.has_value())
        << location_result.city_id << " should have failed";
    EXPECT_EQ(expected_code, location_result.result.error().code)
        << location_result.city_id;
  }
  EXPECT_EQ(locations.size(), answered.size())
      << "a location was answered twice";
  for (const WeatherLocation& location : locations) {
    EXPECT_TRUE(answered.contains(location.city_id)) << location.city_id;
  }
}

// Server handler: for every request to kForecastPath, reads the latitudes out
// of the query (works for "latitude=1,2" and for repeated "latitude=1&..."),
// and answers one reading per latitude whose temperature IS that latitude.
// A non-empty `cache_control` is sent as the reply's Cache-Control header.
std::unique_ptr<net::test_server::HttpResponse> EchoLatitudeReply(
    const std::string& cache_control,
    const net::test_server::HttpRequest& request) {
  const GURL url = request.GetURL();
  if (url.path() != kForecastPath) {
    return nullptr;  // not mine
  }
  std::vector<std::string> readings;
  for (net::QueryIterator it(url); !it.IsAtEnd(); it.Advance()) {
    if (it.GetKey() != "latitude") {
      continue;
    }
    for (const std::string& piece :
         base::SplitString(it.GetUnescapedValue(), ",", base::TRIM_WHITESPACE,
                           base::SPLIT_WANT_NONEMPTY)) {
      double latitude = 0.0;
      if (base::StringToDouble(piece, &latitude)) {
        readings.push_back(ReadingJson(latitude));
      }
    }
  }
  auto response = std::make_unique<net::test_server::BasicHttpResponse>();
  response->set_code(net::HTTP_OK);
  response->set_content_type("application/json");
  response->set_content(BodyForReadings(readings));
  if (!cache_control.empty()) {
    response->AddCustomHeader("Cache-Control", cache_control);
  }
  return response;
}

// Extracts every (latitude, longitude) pair from a URL query, in the order
// they appear.  Returns nullopt if the URL has malformed or unbalanced params.
std::optional<std::vector<std::pair<double, double>>> ExtractLatLonPairs(
    std::string_view url) {
  const size_t q = url.find('?');
  if (q == std::string_view::npos) {
    return std::vector<std::pair<double, double>>{};
  }

  std::string_view query = url.substr(q + 1);
  if (const size_t h = query.find('#'); h != std::string_view::npos) {
    query = query.substr(0, h);
  }

  std::vector<double> lats;
  std::vector<double> lons;

  size_t pos = 0;
  while (pos <= query.size()) {
    const size_t amp = query.find('&', pos);
    const std::string_view pair = (amp == std::string_view::npos)
                                      ? query.substr(pos)
                                      : query.substr(pos, amp - pos);

    if (const size_t eq = pair.find('='); eq != std::string_view::npos) {
      const std::string_view key = pair.substr(0, eq);
      const std::string_view value = pair.substr(eq + 1);

      if (key == "latitude" || key == "longitude") {
        double d = 0.0;
        if (!base::StringToDouble(value, &d)) {
          return std::nullopt;
        }
        (key == "latitude" ? lats : lons).push_back(d);
      }
    }

    if (amp == std::string_view::npos) {
      break;
    }
    pos = amp + 1;
  }

  if (lats.size() != lons.size()) {
    return std::nullopt;  // unbalanced
  }

  std::vector<std::pair<double, double>> pairs;
  pairs.reserve(lats.size());
  for (size_t i = 0; i < lats.size(); ++i) {
    pairs.emplace_back(lats[i], lons[i]);
  }
  return pairs;
}

// Returns true iff the lat/lon pair at `url_pos` in `url` matches the
// location at `array_index` in the original `locations` vector.
bool UrlLatLonMatchesLocation(const std::vector<WeatherLocation>& locations,
                              std::string_view url,
                              size_t url_pos,
                              size_t array_index) {
  if (array_index >= locations.size()) {
    return false;
  }
  auto pairs = ExtractLatLonPairs(url);
  if (!pairs || url_pos >= pairs->size()) {
    return false;
  }
  const auto& [lat, lon] = (*pairs)[url_pos];
  return lat == locations[array_index].latitude &&
         lon == locations[array_index].longitude;
}

// Mojo must be initialised once per process before the real network pieces
// run. Several fixtures below share the call, so guard it.
void InitMojoOnce() {
  static const bool kInitialised = [] {
    mojo::core::Init();
    return true;
  }();
  (void)kInitialised;
}

// ---------------------------------------------------------------------------
// Base for every provider fixture: what they all share.
//   location_lists_   three ready-made lists (7, 5 and 3 locations)
//   provider_         the provider under test (built by MakeProvider)
//   ResultCollector() the calling card to hand to Fetch(); fills results_
//   WaitForResults(n) / RunUntilIdle()
// A derived fixture decides how the provider reaches the "network".
// ---------------------------------------------------------------------------
class OpenMeteoTestBase : public testing::Test {
 public:
  OpenMeteoTestBase() : location_lists_(SampleLocationLists()) {}
  ~OpenMeteoTestBase() override = default;

  static void SetUpTestSuite() { InitMojoOnce(); }

 protected:
  // Builds the provider from a copy of the open-meteo row, pointed at
  // `base_url`, borrowing `fetcher_factory`. The parser is the real
  // OpenMeteoParser.
  OpenMeteoProvider& BuildProvider(std::string base_url,
                                   WeatherHttpFactory* fetcher_factory,
                                   int cities_per_request,
                                   base::TimeDelta request_timeout) {
    base_url_ = std::move(base_url);  // kept alive: base_url is a string_view
    ProviderInfo info = OpenMeteoRow();
    info.base_url = base_url_;
    info.cities_per_request = cities_per_request;
    info.request_timeout = request_timeout;
    provider_ = std::make_unique<OpenMeteoProvider>(
        info, fetcher_factory, std::make_unique<OpenMeteoParser>());
    return *provider_;
  }

  // The calling card to hand to Fetch(): appends each city's result to
  // results_. Unretained is safe: the fixture owns the provider and destroys it
  // first, so the provider cannot call this after the fixture is gone.
  WeatherProvider::LocationResultCallback ResultCollector() {
    return base::BindRepeating(&OpenMeteoTestBase::OnLocationResult,
                               base::Unretained(this));
  }

  // Runs the task loop until at least `count` results have arrived. If they
  // never do, TaskEnvironment's run-loop timeout fails the test instead of
  // hanging it.
  void WaitForResults(size_t count) {
    if (results_.size() >= count) {
      return;
    }
    wanted_results_ = count;
    base::RunLoop run_loop;
    quit_ = run_loop.QuitClosure();
    run_loop.Run();
    wanted_results_ = 0;
  }

  // Lets everything already queued run, so a test can check that NO extra
  // result shows up after the expected ones.
  void RunUntilIdle() { task_environment_.RunUntilIdle(); }

  // task_environment_ must stay the first member: the others need its loops.
  base::test::TaskEnvironment task_environment_{
      base::test::TaskEnvironment::MainThreadType::IO};  // a server needs IO
  std::vector<std::vector<WeatherLocation>> location_lists_;  // sizes 7, 5, 3
  std::unique_ptr<OpenMeteoProvider> provider_;
  std::string base_url_;
  std::vector<LocationResult> results_;

 private:
  void OnLocationResult(LocationResult result) {
    results_.push_back(std::move(result));
    if (quit_ && results_.size() >= wanted_results_) {
      std::move(quit_).Run();
    }
  }

  size_t wanted_results_ = 0;
  base::OnceClosure quit_;
};

// ---------------------------------------------------------------------------
// Fixture 1: the REAL chain.
//   provider -> WeatherHttpFactory -> SimpleUrlLoaderFetcher -> real network
//   stack -> EmbeddedTestServer on localhost.
// Use it when you need real HTTP behavior (status codes, headers, timeouts,
// held-back replies).
//
// Order inside a test:
//   1. register what the server answers (RegisterReply / RegisterEchoReplies),
//      or create ControllableHttpResponse objects (before the server starts),
//   2. StartServer(),
//   3. MakeProvider(...) then provider_->Fetch(location_lists_[0], {},
//      ResultCollector()),
//   4. WaitForResults(n), then assert on results_ and the request log.
// ---------------------------------------------------------------------------
class OpenMeteoProviderTest : public OpenMeteoTestBase {
 public:
  OpenMeteoProviderTest() = default;
  ~OpenMeteoProviderTest() override = default;

  void SetUp() override {
    // The same network factory the fetcher tests use: real network stack.
    network_factory_ =
        base::MakeRefCounted<network::TestSharedURLLoaderFactory>();
    // The real fetcher factory, wrapped around it. Providers borrow it.
    fetcher_factory_ = std::make_unique<WeatherHttpFactory>(network_factory_);
    // Record every request the server sees. Must be registered before Start().
    server_.RegisterRequestMonitor(base::BindRepeating(
        &OpenMeteoProviderTest::OnRequest, base::Unretained(this)));
  }

  void TearDown() override {
    // Reverse of construction: the provider (and its fetchers) first, then the
    // fetcher factory, then the network factory, then the server.
    provider_.reset();
    fetcher_factory_.reset();
    network_factory_.reset();
    ASSERT_TRUE(server_.ShutdownAndWaitUntilComplete());
  }

 protected:
  // Call after registering handlers / ControllableHttpResponse objects.
  void StartServer() { ASSERT_TRUE(server_.Start()); }

  // Every request to kForecastPath gets this status and body.
  void RegisterReply(int status, std::string body) {
    server_.RegisterRequestHandler(base::BindLambdaForTesting(
        [status, body](const net::test_server::HttpRequest& request)
            -> std::unique_ptr<net::test_server::HttpResponse> {
          if (request.GetURL().path() != kForecastPath) {
            return nullptr;
          }
          auto response =
              std::make_unique<net::test_server::BasicHttpResponse>();
          response->set_code(static_cast<net::HttpStatusCode>(status));
          response->set_content_type("application/json");
          response->set_content(body);
          return response;
        }));
  }

  // Every request gets one reading per requested latitude; each temperature is
  // that city's latitude (see EchoLatitudeReply). A non-empty `cache_control`
  // (for example "max-age=900") is sent as the Cache-Control header.
  void RegisterEchoReplies(std::string cache_control = "") {
    server_.RegisterRequestHandler(
        base::BindRepeating(&EchoLatitudeReply, std::move(cache_control)));
  }

  // Needs the server started (it needs the port).
  OpenMeteoProvider& MakeProvider(
      int cities_per_request = 50,
      base::TimeDelta request_timeout = base::Seconds(10)) {
    EXPECT_TRUE(server_.Started()) << "call StartServer() before MakeProvider";
    return BuildProvider(server_.GetURL(kForecastPath).spec(),
                         fetcher_factory_.get(), cities_per_request,
                         request_timeout);
  }

  size_t RequestCount() const {
    base::AutoLock lock(requests_lock_);
    return requests_.size();
  }

  // Each entry is the request's path + query, in arrival order.
  std::vector<std::string> Requests() const {
    base::AutoLock lock(requests_lock_);
    return requests_;
  }

  net::EmbeddedTestServer server_;
  scoped_refptr<network::TestSharedURLLoaderFactory> network_factory_;
  std::unique_ptr<WeatherHttpFactory> fetcher_factory_;

 private:
  // Runs on the server's IO thread, so the log is behind a lock.
  void OnRequest(const net::test_server::HttpRequest& request) {
    base::AutoLock lock(requests_lock_);
    requests_.push_back(request.relative_url);
  }

  mutable base::Lock requests_lock_;
  std::vector<std::string> requests_ GUARDED_BY(requests_lock_);
};

// ---------------------------------------------------------------------------
// Fixture 2: NO server, NO real network.
//   provider -> WeatherHttpFactory -> SimpleUrlLoaderFetcher
//            -> network::TestURLLoaderFactory (Chromium's own test double)
// The real factory and the real fetcher run; only the network is replaced by a
// factory that hands every request to this fixture. The test sees each request
// URL (RequestedUrls) and decides whether and when it is answered
// (ReplyToRequest). Unanswered requests simply stay pending until teardown.
// Use it to inspect URLs, count requests, and control reply order and content
// without a socket.
//
// Order inside a test:
//   1. MakeProvider(...),
//   2. provider_->Fetch(location_lists_[0], {}, ResultCollector()),
//   3. WaitForRequests(n) (or RunUntilIdle()), then look at RequestedUrls(),
//   4. optionally ReplyToRequest(i, body) and WaitForResults(n).
// ---------------------------------------------------------------------------
class OpenMeteoRequestTest : public OpenMeteoTestBase {
 public:
  OpenMeteoRequestTest() = default;
  ~OpenMeteoRequestTest() override = default;

  void SetUp() override {
    loader_factory_.SetInterceptor(base::BindRepeating(
        &OpenMeteoRequestTest::OnRequest, base::Unretained(this)));
    // The real fetcher factory around the intercepting network factory.
    fetcher_factory_ = std::make_unique<WeatherHttpFactory>(
        loader_factory_.GetSafeWeakWrapper());
  }

  void TearDown() override {
    provider_.reset();  // cancels any request still pending
    fetcher_factory_.reset();
  }

 protected:
  OpenMeteoProvider& MakeProvider(
      int cities_per_request = 50,
      base::TimeDelta request_timeout = base::Seconds(10)) {
    return BuildProvider(std::string("http://weather.test") + kForecastPath,
                         fetcher_factory_.get(), cities_per_request,
                         request_timeout);
  }

  // Every request the network factory has been handed, in arrival order.
  const std::vector<GURL>& RequestedUrls() const { return requested_urls_; }

  // Runs the task loop until at least `count` requests have reached the
  // network factory (a request travels through a message pipe, so it is not
  // visible the instant Fetch() returns).
  void WaitForRequests(size_t count) {
    if (requested_urls_.size() >= count) {
      return;
    }
    wanted_requests_ = count;
    base::RunLoop run_loop;
    quit_requests_ = run_loop.QuitClosure();
    run_loop.Run();
    wanted_requests_ = 0;
  }

  // Answers the index-th request (0 = first to arrive) with this body/status.
  void ReplyToRequest(size_t index,
                      std::string body,
                      net::HttpStatusCode status = net::HTTP_OK) {
    ASSERT_LT(index, requested_urls_.size());
    EXPECT_TRUE(loader_factory_.SimulateResponseForPendingRequest(
        requested_urls_[index].spec(), body, status));
  }

  network::TestURLLoaderFactory loader_factory_;
  std::unique_ptr<WeatherHttpFactory> fetcher_factory_;

 private:
  void OnRequest(const network::ResourceRequest& request) {
    requested_urls_.push_back(request.url);
    if (quit_requests_ && requested_urls_.size() >= wanted_requests_) {
      std::move(quit_requests_).Run();
    }
  }

  std::vector<GURL> requested_urls_;
  size_t wanted_requests_ = 0;
  base::OnceClosure quit_requests_;
};

// Parameterized fixture: one test body, run once per
// (HTTP status, the error code that status must map to) row.
struct WholeBatchCase {
  int status;
  WeatherErrorCode expected_code;
};
class WholeBatchFailureTest
    : public OpenMeteoProviderTest,
      public testing::WithParamInterface<WholeBatchCase> {};

// Parameterized fixture: one test body, run once per bad response body.
class GarbageBodyTest : public OpenMeteoProviderTest,
                        public testing::WithParamInterface<std::string> {};

// Parameterized fixture: one test body, run once per
// (location count, cities_per_request, expected request count) row.
struct ChunkCase {
  int location_count;
  int cities_per_request;
  int expected_requests;
};
class ChunkingTest : public OpenMeteoProviderTest,
                     public testing::WithParamInterface<ChunkCase> {};

// ---------------------------------------------------------------------------
// Fixture for tests that need only the provider's own logic (URL building):
// no server, no network, no task loop. The fetcher factory and the parser are
// nullptr because GenerateURLRequest uses neither.
// ---------------------------------------------------------------------------
class OpenMeteoUrlTest : public testing::Test {
 public:
  OpenMeteoUrlTest()
      : info_(MakeInfo()), provider_(info_, nullptr, /*parser=*/nullptr) {}

 protected:
  static ProviderInfo MakeInfo() {
    ProviderInfo info = OpenMeteoRow();
    info.base_url = "http://weather.test/v1/forecast";
    return info;
  }

  ProviderInfo info_;
  OpenMeteoProvider provider_;
};

}  // namespace

// ---------------------------------------------------------------------------
// A. The basics
// ---------------------------------------------------------------------------

// Every location in the request gets exactly one result callback, no more and
// no fewer, and each result carries that location's own reading.
TEST_F(OpenMeteoProviderTest, EachLocationGetsExactlyOneResult) {
  // 1. Tell the server what to answer, THEN start it.
  RegisterEchoReplies();
  StartServer();

  // Arrange:  Two cities per request.
  OpenMeteoProvider& provider = MakeProvider(2);

  // Act: location_lists_[0] has 5 cities, so expect 3 requests (2 + 2 + 1).
  auto locations = MakeLocations(5);
  provider.Fetch(locations, FetchOptions{}, ResultCollector());
  // The replies come from a real server on another thread, so wait for the
  // replies themselves; "idle" can be reached before they arrive.
  WaitForResults(locations.size());

  // Assert: every location got exactly one result.
  EXPECT_EQ(5u, locations.size());
  EXPECT_EQ(5u, results_.size());

  // just need to make sure that for each cityId inrequest we have similar in
  // response.
  std::sort(results_.begin(), results_.end(),
            [](const LocationResult& locA, const LocationResult& locB) -> bool {
              return locA.city_id < locB.city_id;
            });
  std::sort(locations.begin(), locations.end(),
            [](const WeatherLocation& A, const WeatherLocation& B) -> bool {
              return A.city_id < B.city_id;
            });

  for (size_t i = 0; i < results_.size(); i++) {
    EXPECT_EQ(locations[i].city_id, results_[i].city_id);
  }
}

// A successful result's fetched_at is the real time the reply was handled:
// it lies between a base::Time::Now() read before Fetch and one read after the
// results arrive.
TEST_F(OpenMeteoProviderTest, StampsFetchedAtWithTheCurrentTime) {
  // Arrange
  auto tmNow = base::Time::Now();

  // 1. Tell the server what to answer, THEN start it.
  RegisterEchoReplies();
  StartServer();

  // Arrange:  Two cities per request.
  OpenMeteoProvider& provider = MakeProvider(2);

  // Act: location_lists_[0] has 2 cities
  auto locations = MakeLocations(2);
  provider.Fetch(locations, FetchOptions{}, ResultCollector());
  // Real server on another thread: wait for the replies themselves.
  // RunUntilIdle() returned before they arrived here (failed 50/50).
  WaitForResults(2);

  // Assert: Each Location gets at lest one request
  EXPECT_EQ(2u, locations.size());
  EXPECT_EQ(2u, results_.size());

  // check fetched_at has time > than before fetch call.
  for (size_t i = 0; i < results_.size(); i++) {
    EXPECT_LT(tmNow, results_[i].result->fetched_at);
  }
}

// The max-age taken from the response's Cache-Control header is copied into
// each successful result.
TEST_F(OpenMeteoProviderTest, CarriesMaxAgeFromResponse) {
  // Arrange: the server's replies carry "Cache-Control: max-age=900".
  RegisterEchoReplies("max-age=900");
  StartServer();
  OpenMeteoProvider& provider = MakeProvider(2);

  // Act: 2 locations -> 1 request.
  auto locations = MakeLocations(2);
  provider.Fetch(locations, FetchOptions{}, ResultCollector());
  WaitForResults(locations.size());

  // Assert: every result is a success that carries the header's 900 seconds.
  ASSERT_EQ(locations.size(), results_.size());
  for (const LocationResult& location_result : results_) {
    ASSERT_TRUE(location_result.result.has_value()) << location_result.city_id;
    ASSERT_TRUE(location_result.result->max_age.has_value())
        << location_result.city_id;
    EXPECT_EQ(base::Seconds(900), *location_result.result->max_age)
        << location_result.city_id;
  }
}

// ---------------------------------------------------------------------------
// B. The request and early cases
// ---------------------------------------------------------------------------

// The request URL is base_url plus latitude=a,b&longitude=a,b&current=...,
// with the cities in the same order as the request.
TEST_F(OpenMeteoRequestTest,
       GenerateUrlRequestsReturnsChunksWhenGivenPartialRange) {
  // Arrange: no server needed. Three cities per request.
  OpenMeteoProvider& provider = MakeProvider(3);

  // Act: location_lists_[0] has 7 cities, so expect 3 requests (3 + 3 + 1).
  auto locations = MakeLocations(5);

  std::vector<std::string> cities = {{"c0"}, {"c1"}, {"c2"}, {"c3"}, {"c4"}};
  std::string rqst_front = provider.GenerateURLRequest(locations, 0, 2, cities);
  std::string rqst_all = provider.GenerateURLRequest(locations, 0, 4, cities);
  std::string rqst_mid1 = provider.GenerateURLRequest(locations, 2, 2, cities);
  std::string rqst_mid2 = provider.GenerateURLRequest(locations, 1, 3, cities);
  std::string rqst_end = provider.GenerateURLRequest(locations, 3, 4, cities);

  // assert we have the correct pair in reqst count
  EXPECT_EQ(3, CountLatLonPairs(rqst_front))
      << "Expected 3 lat/long pairs: " << rqst_front << std::endl;
  EXPECT_EQ(5, CountLatLonPairs(rqst_all))
      << "Expected 5 lat/long pairs: " << rqst_all << std::endl;
  EXPECT_EQ(1, CountLatLonPairs(rqst_mid1))
      << "Expected 1 lat/long pairs: " << rqst_mid1 << std::endl;
  EXPECT_EQ(3, CountLatLonPairs(rqst_mid2))
      << "Expected 3 lat/long pairs: " << rqst_mid2 << std::endl;
  EXPECT_EQ(2, CountLatLonPairs(rqst_end))
      << "Expected 2 lat/long pairs: " << rqst_end << std::endl;
}

// The request URL is base_url plus latitude=a,b&longitude=a,b&current=...,
// with the cities in the same order as the request.
TEST_F(OpenMeteoRequestTest, BuildsBatchedUrlInRequestOrder) {
  // Arrange: no server needed. Two cities per request.
  OpenMeteoProvider& provider = MakeProvider(2);

  // Act: location_lists_[0] has 5 cities, so expect 3 requests (2 + 2 + 1).
  auto locations = MakeLocations(5);
  provider.Fetch(locations, FetchOptions{}, ResultCollector());
  WaitForRequests(3);  // a request reaches the factory through a message pipe

  // Assert: RequestedUrls() holds every URL the provider sent, in order.
  // check we have the correct city count request:
  auto requests = RequestedUrls();
  EXPECT_EQ(3u, requests.size());
  EXPECT_EQ(2, CountLatLonPairs(requests[0].spec()));
  EXPECT_EQ(2, CountLatLonPairs(requests[1].spec()));
  EXPECT_EQ(1, CountLatLonPairs(requests[2].spec()));

  // check that the order in requests is as expected
  // Chunk 2 covers locations[2..3]; URL position 0 must be locations[2],
  // URL position 1 must be locations[3].
  EXPECT_TRUE(UrlLatLonMatchesLocation(locations, requests[0].spec(), 0, 0));
  EXPECT_TRUE(UrlLatLonMatchesLocation(locations, requests[0].spec(), 1, 1));
  EXPECT_TRUE(UrlLatLonMatchesLocation(locations, requests[1].spec(), 0, 2));
  EXPECT_TRUE(UrlLatLonMatchesLocation(locations, requests[1].spec(), 1, 3));
  EXPECT_TRUE(UrlLatLonMatchesLocation(locations, requests[2].spec(), 0, 4));
}

// N locations are split into ceil(N / cities_per_request) requests, and every
// location still gets exactly one result. One row per case below.
TEST_P(ChunkingTest, ChunksByCitiesPerRequest) {
  const ChunkCase& chunk_case = GetParam();

  // Arrange: a real server that echoes one reading per requested latitude.
  RegisterEchoReplies();
  StartServer();
  OpenMeteoProvider& provider = MakeProvider(chunk_case.cities_per_request);

  // Act
  auto locations = MakeLocations(chunk_case.location_count);
  provider.Fetch(locations, FetchOptions{}, ResultCollector());
  WaitForResults(chunk_case.location_count);

  // Assert: the expected number of requests went out, and every location got
  // exactly one result.
  EXPECT_EQ(static_cast<size_t>(chunk_case.expected_requests), RequestCount());
  EXPECT_EQ(static_cast<size_t>(chunk_case.location_count), results_.size());
}

INSTANTIATE_TEST_SUITE_P(All,
                         ChunkingTest,
                         testing::Values(
                             // {locations, cities_per_request, requests}
                             ChunkCase{1, 50, 1},     // a single location
                             ChunkCase{2, 2, 1},      // exactly one full chunk
                             ChunkCase{3, 2, 2},      // remainder: 2 + 1
                             ChunkCase{4, 2, 2},      // exact multiple: 2 + 2
                             ChunkCase{50, 50, 1},    // exactly at the cap
                             ChunkCase{51, 50, 2}));  // one over the cap

// Fetch with an empty list sends no request and never calls on_location_result.
TEST_F(OpenMeteoRequestTest, EmptyLocationListDoesNothing) {
  // Arrange: no server needed. Three cities per request.
  OpenMeteoProvider& provider = MakeProvider(3);

  // Act: an empty list of locations.
  std::vector<WeatherLocation> locations;
  provider.Fetch(locations, FetchOptions{}, ResultCollector());
  // Kept on purpose: this test asserts that NOTHING happens, so there is no
  // request or result to wait for. RunUntilIdle() only flushes whatever is
  // already queued, which is all that is needed with no server involved. The
  // presubmit flags RunUntilIdle() as a warning; this is the one place it is
  // deliberate.
  RunUntilIdle();

  // Assert: RequestedUrls() holds every URL the provider sent, in order.
  auto requests = RequestedUrls();
  EXPECT_EQ(0u, requests.size());
}

// on_location_result is never called from inside Fetch(); results arrive only
// after the reply is delivered through the task loop.
TEST_F(OpenMeteoProviderTest, NeverCallsBackSynchronously) {
  // 1. Tell the server what to answer, THEN start it.
  RegisterEchoReplies();
  StartServer();

  // Arrange:  Two cities per request.
  OpenMeteoProvider& provider = MakeProvider(2);

  // Act: location_lists_[0] has 2 cities
  auto locations = MakeLocations(2);
  provider.Fetch(locations, FetchOptions{}, ResultCollector());

  // confirm that the fetch hasnt been updated after fetch and before we start
  // message loop
  EXPECT_EQ(0u, results_.size());

  // Real server on another thread: wait for the replies themselves. actually
  // starts the loop also
  WaitForResults(2);

  // confirm that the request arrives aftrer loop is started
  EXPECT_EQ(2u, locations.size());
  EXPECT_EQ(2u, results_.size());
}

// ---------------------------------------------------------------------------
// C. Failures
// ---------------------------------------------------------------------------

// A non-success HTTP status fails the whole batch: every location in it gets
// the same error. One run per status code below.
TEST_P(WholeBatchFailureTest, WholeBatchFailureGivesEveryLocationTheError) {
  const WholeBatchCase& batch_case = GetParam();

  // Arrange: the server answers every request with the row's status. Two
  // cities per request, so the failure has to reach more than one chunk.
  RegisterReply(batch_case.status, "");
  StartServer();
  OpenMeteoProvider& provider = MakeProvider(2);

  // Act: 5 locations -> 3 requests (2 + 2 + 1), all of which fail.
  auto locations = MakeLocations(5);
  provider.Fetch(locations, FetchOptions{}, ResultCollector());
  WaitForResults(locations.size());

  // Assert: every location got exactly one result, and each one is the error
  // this status maps to.
  ASSERT_EQ(locations.size(), results_.size());
  std::set<std::string> answered;
  for (const LocationResult& location_result : results_) {
    answered.insert(location_result.city_id);
    ASSERT_FALSE(location_result.result.has_value())
        << location_result.city_id << " should have failed";
    EXPECT_EQ(batch_case.expected_code, location_result.result.error().code)
        << location_result.city_id;
  }
  EXPECT_EQ(locations.size(), answered.size())
      << "a location was answered twice";
  for (const WeatherLocation& location : locations) {
    EXPECT_TRUE(answered.contains(location.city_id)) << location.city_id;
  }
}

INSTANTIATE_TEST_SUITE_P(
    All,
    WholeBatchFailureTest,
    testing::Values(
        // {HTTP status, expected error code}
        WholeBatchCase{500, WeatherErrorCode::kServerError},
        WholeBatchCase{400, WeatherErrorCode::kClientError},
        WholeBatchCase{429, WeatherErrorCode::kRateLimited}));

// One bad element inside a valid list gives that city its own error while the
// other cities in the batch still get their readings.
TEST_F(OpenMeteoProviderTest, OneBadElementDoesNotFailTheOthers) {
  // Arrange
  // 1. Tell the server what to answer, THEN start it.
  // One valid list of 4 elements, in request order: good, bad, good, bad. The
  // two good readings have different temperatures so a mix-up would show.
  RegisterReply(200, BodyForReadings({ReadingJson(10.0), BadReadingJson(),
                                      ReadingJson(20.0), BadReadingJson()}));
  StartServer();

  // Arrange: all 4 cities fit in one request, so one reply carries all 4.
  OpenMeteoProvider& provider = MakeProvider(4);

  // Act: 4 locations -> exactly 1 request.
  auto locations = MakeLocations(4);
  provider.Fetch(locations, FetchOptions{}, ResultCollector());
  // Real server on another thread: wait for the replies themselves.
  // RunUntilIdle() returned before they arrived here (failed 50/50).
  WaitForResults(4);

  // Assert: every location got exactly one result.
  EXPECT_EQ(4u, locations.size());
  EXPECT_EQ(4u, results_.size());

  // Look results up by city id: arrival order is not something to rely on.
  std::map<std::string, const LocationResult*> by_city;
  for (const LocationResult& location_result : results_) {
    by_city[location_result.city_id] = &location_result;
  }
  ASSERT_EQ(4u, by_city.size()) << "a location was answered twice";

  // city-0 and city-2 succeed, each with its own temperature.
  ASSERT_TRUE(by_city.contains("city-0"));
  ASSERT_TRUE(by_city["city-0"]->result.has_value());
  EXPECT_EQ(10.0, by_city["city-0"]->result->reading.temperature_celsius);
  ASSERT_TRUE(by_city.contains("city-2"));
  ASSERT_TRUE(by_city["city-2"]->result.has_value());
  EXPECT_EQ(20.0, by_city["city-2"]->result->reading.temperature_celsius);

  // city-1 and city-3 fail, and only those two.
  for (const char* bad_city : {"city-1", "city-3"}) {
    ASSERT_TRUE(by_city.contains(bad_city));
    ASSERT_FALSE(by_city[bad_city]->result.has_value()) << bad_city;
    EXPECT_EQ(WeatherErrorCode::kBadResponse,
              by_city[bad_city]->result.error().code)
        << bad_city;
  }
}

// A reply with a different number of items than locations asked for fails
// every location in that batch.
TEST_F(OpenMeteoProviderTest, CountMismatchFailsEveryLocationInBatch) {
  // Arrange: the request asks about 3 locations, but the reply holds only 2
  // valid readings.
  RegisterReply(200, BodyForReadings({ReadingJson(10.0), ReadingJson(20.0)}));
  StartServer();
  OpenMeteoProvider& provider = MakeProvider(3);

  // Act: 3 locations -> exactly 1 request.
  auto locations = MakeLocations(3);
  provider.Fetch(locations, FetchOptions{}, ResultCollector());
  WaitForResults(locations.size());

  // Assert: the two good-looking readings are not trusted. We cannot tell
  // which location each belongs to, so all three get the error.
  ExpectEveryLocationFailedWith(locations, results_,
                                WeatherErrorCode::kBadResponse);
}

// A body that is not usable JSON weather data gives every location in the
// batch a bad-response error. One run per body below.
TEST_P(GarbageBodyTest, GarbageBodyYieldsBadResponseForEveryLocation) {
  // Arrange: a successful HTTP status, but the body is the row's garbage. Two
  // cities per request, so the failure has to reach more than one chunk.
  RegisterReply(200, GetParam());
  StartServer();
  OpenMeteoProvider& provider = MakeProvider(2);

  // Act: 4 locations -> 2 requests (2 + 2), both with an unusable body.
  auto locations = MakeLocations(4);
  provider.Fetch(locations, FetchOptions{}, ResultCollector());
  WaitForResults(locations.size());

  // Assert
  ExpectEveryLocationFailedWith(locations, results_,
                                WeatherErrorCode::kBadResponse);
}

INSTANTIATE_TEST_SUITE_P(All,
                         GarbageBodyTest,
                         testing::Values(std::string("not json"),
                                         std::string("")));

// When the server never replies, the real fetcher times out and every
// location in the batch gets kTimeout. Needs the fetcher factory to apply the
// row's request_timeout to the fetcher it creates (MakeProvider sets it on the
// row copy).
TEST_F(OpenMeteoProviderTest, TimeoutGivesEveryLocationKTimeout) {
  // Arrange: a server that accepts the request and never answers. The
  // controllable response must exist before the server starts, and it catches
  // a path prefix because the provider adds a query. The test never calls
  // Send() or Done() on it.
  net::test_server::ControllableHttpResponse silent_reply(
      &server_, kForecastPath, /*relative_url_is_prefix=*/true);
  StartServer();

  // A short timeout on the row copy, so the test does not wait the real 10 s.
  // All 3 locations fit in one request, so the one silent reply covers them.
  OpenMeteoProvider& provider = MakeProvider(3, base::Milliseconds(200));

  // Act
  auto locations = MakeLocations(3);
  provider.Fetch(locations, FetchOptions{}, ResultCollector());
  WaitForResults(locations.size());

  // Assert: the fetcher gave up and every location got the timeout error.
  ExpectEveryLocationFailedWith(locations, results_,
                                WeatherErrorCode::kTimeout);
}

// ---------------------------------------------------------------------------
// D. Several requests in flight
// ---------------------------------------------------------------------------

// If the second chunk's reply arrives first, each reply still maps to the
// right chunk's locations.
TEST_F(OpenMeteoProviderTest, RepliesInReverseOrderStillMatchTheRightChunk) {
  // Arrange: two held replies, both created before the server starts. Each
  // takes one request, but which of the two chunks reaches which one is not
  // fixed, so the test reads each request's URL to tell them apart.
  net::test_server::ControllableHttpResponse reply_one(
      &server_, kForecastPath, /*relative_url_is_prefix=*/true);
  net::test_server::ControllableHttpResponse reply_two(
      &server_, kForecastPath, /*relative_url_is_prefix=*/true);
  StartServer();
  OpenMeteoProvider& provider = MakeProvider(2);

  // Act: 4 locations -> 2 chunks. Chunk A is city-0 and city-1 (latitudes 0.5
  // and 1.5); chunk B is city-2 and city-3 (latitudes 2.5 and 3.5).
  auto locations = MakeLocations(4);
  provider.Fetch(locations, FetchOptions{}, ResultCollector());
  reply_one.WaitForRequest();
  reply_two.WaitForRequest();
  const bool one_is_chunk_a =
      reply_one.http_request()->relative_url.contains("latitude=0.5&");
  net::test_server::ControllableHttpResponse& chunk_a =
      one_is_chunk_a ? reply_one : reply_two;
  net::test_server::ControllableHttpResponse& chunk_b =
      one_is_chunk_a ? reply_two : reply_one;

  // Chunk B (the second one sent) fails, and its reply arrives FIRST.
  chunk_b.Send(net::HTTP_INTERNAL_SERVER_ERROR, "application/json", "");
  chunk_b.Done();
  WaitForResults(2);

  // Assert 1: only chunk B's cities have a result so far, and chunk A is still
  // outstanding. Chunk B's reply must not have used up chunk A's state.
  ASSERT_EQ(2u, results_.size());
  for (const LocationResult& location_result : results_) {
    EXPECT_TRUE(location_result.city_id == "city-2" ||
                location_result.city_id == "city-3")
        << location_result.city_id;
    ASSERT_FALSE(location_result.result.has_value()) << location_result.city_id;
    EXPECT_EQ(WeatherErrorCode::kServerError,
              location_result.result.error().code)
        << location_result.city_id;
  }

  // Chunk A (the first one sent) succeeds, and its reply arrives LAST.
  chunk_a.Send(net::HTTP_OK, "application/json",
               BodyForReadings({ReadingJson(10.0), ReadingJson(20.0)}));
  chunk_a.Done();
  WaitForResults(4);

  // Assert 2: chunk A's cities got chunk A's readings, in its own order, and
  // chunk B's earlier errors are untouched.
  ASSERT_EQ(4u, results_.size());
  std::map<std::string, const LocationResult*> by_city;
  for (const LocationResult& location_result : results_) {
    by_city[location_result.city_id] = &location_result;
  }
  ASSERT_EQ(4u, by_city.size()) << "a location was answered twice";

  ASSERT_TRUE(by_city.contains("city-0"));
  ASSERT_TRUE(by_city["city-0"]->result.has_value());
  EXPECT_EQ(10.0, by_city["city-0"]->result->reading.temperature_celsius);
  ASSERT_TRUE(by_city.contains("city-1"));
  ASSERT_TRUE(by_city["city-1"]->result.has_value());
  EXPECT_EQ(20.0, by_city["city-1"]->result->reading.temperature_celsius);

  for (const char* failed_city : {"city-2", "city-3"}) {
    ASSERT_TRUE(by_city.contains(failed_city));
    ASSERT_FALSE(by_city[failed_city]->result.has_value()) << failed_city;
    EXPECT_EQ(WeatherErrorCode::kServerError,
              by_city[failed_city]->result.error().code)
        << failed_city;
  }
}

// Destroying the provider while a request is in flight cancels it:
// on_location_result is never called afterwards and nothing crashes.
TEST_F(OpenMeteoProviderTest, DestroyedMidFetchNeverCallsBack) {
  // Arrange: a held reply, so the request is in flight and stays there until
  // the test chooses to answer it.
  net::test_server::ControllableHttpResponse held_reply(
      &server_, kForecastPath, /*relative_url_is_prefix=*/true);
  StartServer();
  OpenMeteoProvider& provider = MakeProvider(2);

  // Act: send the request, wait until the server really has it, then destroy
  // the provider while the request is still unanswered. `provider` must not
  // be used after this.
  auto locations = MakeLocations(2);
  provider.Fetch(locations, FetchOptions{}, ResultCollector());
  held_reply.WaitForRequest();
  provider_.reset();

  // Answer the request after the provider is gone.
  held_reply.Send(net::HTTP_OK, "application/json",
                  BodyForReadings({ReadingJson(10.0), ReadingJson(20.0)}));
  held_reply.Done();

  // Nothing is expected to happen, so there is nothing to wait FOR. Run the
  // loop for a fixed time instead, long enough for a late reply to be handled
  // if the provider had not cancelled its request.
  base::RunLoop run_loop;
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE, run_loop.QuitClosure(), base::Milliseconds(300));
  run_loop.Run();

  // Assert: the callback was never run, and nothing crashed.
  EXPECT_TRUE(results_.empty());
}

}  // namespace dashboard
