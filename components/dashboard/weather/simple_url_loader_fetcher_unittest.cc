// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather/simple_url_loader_fetcher.h"

#include <map>
#include <memory>
#include <string>
#include <tuple>

#include "base/run_loop.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/task/single_thread_task_runner.h"
#include "base/test/bind.h"
#include "base/test/task_environment.h"
#include "base/time/time.h"
#include "base/types/expected.h"
#include "components/dashboard/weather/authenticator.h"
#include "components/dashboard/weather/weather_types.h"
#include "mojo/core/embedder/embedder.h"
#include "net/base/net_errors.h"
#include "net/test/embedded_test_server/controllable_http_response.h"
#include "net/test/embedded_test_server/embedded_test_server.h"
#include "net/test/embedded_test_server/http_request.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/weak_wrapper_shared_url_loader_factory.h"
#include "services/network/test/test_shared_url_loader_factory.h"
#include "services/network/test/test_url_loader_factory.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "third_party/zlib/google/compression_utils.h"

namespace dashboard {

// What every fetch delivers: the locked weather result.
using WeatherResult = base::expected<HttpResponse, WeatherError>;

class SimpleUrlLoaderFetcherTest : public testing::Test {
 public:
  SimpleUrlLoaderFetcherTest() = default;
  ~SimpleUrlLoaderFetcherTest() override = default;

  // WHY mojo::core::Init() here:
  // In production Chrome, the Mojo runtime is initialized at process startup
  // automatically. A standalone test binary is not Chrome — nothing initializes
  // Mojo for us. Any attempt to create a Mojo pipe before Init() crashes with
  // "Mojo has not been initialized in this process."
  // SetUpTestSuite() is a static gtest hook that runs ONCE before all tests in
  // this class (unlike SetUp() which runs before each individual test). Calling
  // Init() more than once crashes, so SetUpTestSuite is the right place.
  static void SetUpTestSuite() { mojo::core::Init(); }

  void SetUp() override {
    // The server is NOT started here: a test must register its handlers
    // first, then call StartServer().
    // (3) build factory_ so the SUT can use the real network stack
    factory_ = base::MakeRefCounted<network::TestSharedURLLoaderFactory>();
  }

  // Call after RegisterRequestHandler(), before server_.GetURL() or any fetch.
  void StartServer() {
    ASSERT_TRUE(server_.Start());  // (1) bind a real port & listen
  }

  void TearDown() override {
    fetcher_.reset();
    factory_.reset();                                     // drop the client
    ASSERT_TRUE(server_.ShutdownAndWaitUntilComplete());  // stop listening
  }

  WeatherResult FetchAndWait(const GURL& url) {
    WeatherResult result;
    base::RunLoop run_loop;

    fetcher_ = std::make_unique<SimpleUrlLoaderFetcher>(
        factory_, std::make_unique<NoAuth>());
    fetcher_->Fetch(url, base::BindLambdaForTesting([&](WeatherResult r) {
                      result = std::move(r);
                      run_loop.Quit();
                    }));

    run_loop.Run();
    return result;
  }

 protected:
  void RegisterRequestHandler(
      const std::string& path,
      int status,
      const std::string& body,
      const std::string& extra_headers = std::string()) {
    server_.RegisterRequestHandler(base::BindLambdaForTesting(
        [path, status, body,
         extra_headers](const net::test_server::HttpRequest& req)
            -> std::unique_ptr<net::test_server::HttpResponse> {
          // ---- 1. ROUTING: is this my path? ----
          if (req.relative_url != path) {
            return nullptr;  // "not mine, try the next handler / fall back to
                             // 404"
          }

          // ---- 2. BUILD THE RESPONSE ----
          auto response =
              std::make_unique<net::test_server::BasicHttpResponse>();
          response->set_code(static_cast<net::HttpStatusCode>(status));
          response->set_content_type("application/json");
          response->set_content(body);

          // ---- 3. ADD EXTRA HEADERS (e.g. Retry-After) ----
          for (const auto& line :
               base::SplitString(extra_headers, "\r\n", base::TRIM_WHITESPACE,
                                 base::SPLIT_WANT_NONEMPTY)) {
            size_t colon = line.find(':');
            if (colon == std::string::npos) {
              continue;
            }
            std::string key = line.substr(0, colon);
            std::string val = line.substr(colon + 1);
            base::TrimWhitespaceASCII(val, base::TRIM_ALL, &val);
            response->AddCustomHeader(key, val);
          }
          return response;
        }));
  }

  base::test::TaskEnvironment task_environment_{
      base::test::TaskEnvironment::MainThreadType::IO};  // server needs IO
  net::EmbeddedTestServer server_;  // real HTTP on localhost
  std::unique_ptr<SimpleUrlLoaderFetcher> fetcher_;
  scoped_refptr<network::TestSharedURLLoaderFactory> factory_;  // real network
};

// 1.
// Happy path: the server returns 200 with a non-empty body; Fetch() should
// succeed and surface exactly that body to the caller.
TEST_F(SimpleUrlLoaderFetcherTest, SuccessReturnsBody) {
  // Arrange — the fake server will answer GET /weather with 200 + "hello
  // world".
  RegisterRequestHandler("/weather", /*status=*/200, /*body=*/"hello world");
  StartServer();  // handlers first, then start; GetURL needs the running port
  const GURL url = server_.GetURL("/weather");

  // Act — run the SUT and block until its callback fires.
  WeatherResult result = FetchAndWait(url);

  // Assert — every layer of the pipeline got it right.
  ASSERT_TRUE(result.has_value());
  EXPECT_EQ(result->body, "hello world");
}

// 2.
// The request that reaches the embedded server must be a GET (not POST/PUT)
// and must target exactly the URL that was passed to Fetch().
TEST_F(SimpleUrlLoaderFetcherTest, RequestIsAGetForTheGivenUrl) {
  // Arrange — handler records what the SUT sent.
  net::test_server::HttpMethod seen_method;
  std::string seen_path;

  server_.RegisterRequestHandler(base::BindLambdaForTesting(
      [&](const net::test_server::HttpRequest& req)
          -> std::unique_ptr<net::test_server::HttpResponse> {
        seen_method = req.method;
        seen_path = req.relative_url;

        auto resp = std::make_unique<net::test_server::BasicHttpResponse>();
        resp->set_code(net::HTTP_OK);
        resp->set_content("ok");
        return resp;
      }));

  StartServer();

  const GURL url = server_.GetURL("/weather");

  // Act — run the SUT.
  std::ignore = FetchAndWait(url);

  // Assert — the server saw exactly what we expected.
  EXPECT_EQ(seen_method, net::test_server::HttpMethod::METHOD_GET);
  EXPECT_EQ(seen_path, "/weather");
  EXPECT_EQ(seen_path, url.path());  // belt and braces
}

// 4.
// The fetcher must run its Authenticator on EVERY request and the header the
// authenticator adds must really go out on the wire (a call counter would not
// prove that). The server records the header it sees for each path.
TEST_F(SimpleUrlLoaderFetcherTest, AuthenticatorHeaderReachesTheServer) {
  // A test authenticator: stamps one known header on whatever it is given.
  class HeaderAuth : public Authenticator {
   public:
    void Prepare(network::ResourceRequest* request) const override {
      request->headers.SetHeader("X-Test-Auth", "secret");
    }
  };

  // Arrange — the handler notes, per path, the X-Test-Auth value it received
  // ("<missing>" if the header was not there).
  std::map<std::string, std::string> seen;
  server_.RegisterRequestHandler(base::BindLambdaForTesting(
      [&](const net::test_server::HttpRequest& req)
          -> std::unique_ptr<net::test_server::HttpResponse> {
        auto it = req.headers.find("X-Test-Auth");  // case-insensitive map
        seen[req.relative_url] =
            (it != req.headers.end()) ? it->second : "<missing>";

        auto resp = std::make_unique<net::test_server::BasicHttpResponse>();
        resp->set_code(net::HTTP_OK);
        resp->set_content("ok");
        return resp;
      }));
  StartServer();

  // One fetcher, built with the test authenticator, used for two requests.
  fetcher_ = std::make_unique<SimpleUrlLoaderFetcher>(
      factory_, std::make_unique<HeaderAuth>());

  // Act — two fetches, one after the other.
  for (const char* path : {"/a", "/b"}) {
    base::RunLoop run_loop;
    fetcher_->Fetch(
        server_.GetURL(path),
        base::BindLambdaForTesting([&](WeatherResult) { run_loop.Quit(); }));
    run_loop.Run();
  }

  // Assert — both requests carried the header.
  EXPECT_EQ(seen["/a"], "secret");
  EXPECT_EQ(seen["/b"], "secret");
}

// 5.
// A 4xx response (e.g. 404) should be surfaced as a client-error result that
// preserves the HTTP status code rather than being collapsed into a generic
// failure.
TEST_F(SimpleUrlLoaderFetcherTest, ClientErrorKeepsStatus) {
  // Arrange — the fake server will answer GET /weather with 404
  RegisterRequestHandler("/weather", /*status=*/404, /*body=*/"");
  StartServer();  // handlers first, then start; GetURL needs the running port
  const GURL url = server_.GetURL("/weather");

  // Act — run the SUT and block until its callback fires.
  WeatherResult result = FetchAndWait(url);

  // Assert — every layer of the pipeline got it right.
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().code, WeatherErrorCode::kClientError);
  EXPECT_EQ(result.error().http_status, 404);
  EXPECT_FALSE(result.error().chromium_net_error_code.has_value());
}

// 6.
// A 5xx response (e.g. 500) should be surfaced as a server-error result,
// distinct from a client error.
TEST_F(SimpleUrlLoaderFetcherTest, ServerErrorYieldsServerError) {
  // Arrange — the fake server will answer GET /weather with 500 + "".
  RegisterRequestHandler("/weather", /*status=*/500, /*body=*/"");
  StartServer();  // handlers first, then start; GetURL needs the running port
  const GURL url = server_.GetURL("/weather");

  // Act — run the SUT and block until its callback fires.
  WeatherResult result = FetchAndWait(url);

  // Assert — every layer of the pipeline got it right.
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().code, WeatherErrorCode::kServerError);
  EXPECT_EQ(result.error().http_status, 500);
  EXPECT_FALSE(result.error().chromium_net_error_code.has_value());
}

// 7.
// A 429 Too Many Requests should map to a rate-limited result, not a generic
// client error — callers need to distinguish throttling from other 4xx.
TEST_F(SimpleUrlLoaderFetcherTest, TooManyRequestsYieldsRateLimited) {
  // Arrange — the fake server will answer GET /weather with 500 + "".
  RegisterRequestHandler("/weather", /*status=*/429, /*body=*/"");
  StartServer();  // handlers first, then start; GetURL needs the running port
  const GURL url = server_.GetURL("/weather");

  // Act — run the SUT and block until its callback fires.
  WeatherResult result = FetchAndWait(url);

  // Assert — every layer of the pipeline got it right.
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().code, WeatherErrorCode::kRateLimited);
  EXPECT_EQ(result.error().http_status, 429);
  EXPECT_FALSE(result.error().chromium_net_error_code.has_value());
}

// 8.
// A 304 Not Modified is meaningless to this fetcher (it holds no cache), so it
// must be treated as a failure rather than a silent success.
TEST_F(SimpleUrlLoaderFetcherTest, NotModifiedIsAFailure) {
  // Arrange — the fake server will answer GET /weather with 500 + "".
  RegisterRequestHandler("/weather", /*status=*/304, /*body=*/"");
  StartServer();  // handlers first, then start; GetURL needs the running port
  const GURL url = server_.GetURL("/weather");

  // Act — run the SUT and block until its callback fires.
  WeatherResult result = FetchAndWait(url);

  // Assert — every layer of the pipeline got it right.
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().code, WeatherErrorCode::kBadResponse);
  EXPECT_EQ(result.error().http_status, 304);
  EXPECT_FALSE(result.error().chromium_net_error_code.has_value());
}

// 9.
// 200 OK with a zero-length body is still a successful fetch.
TEST_F(SimpleUrlLoaderFetcherTest, EmptyBodyOn200IsSuccess) {
  // Arrange — the fake server will answer GET /weather with 200 + ""
  RegisterRequestHandler("/weather", /*status=*/200, /*body=*/"");
  StartServer();  // handlers first, then start; GetURL needs the running port
  const GURL url = server_.GetURL("/weather");

  // Act — run the SUT and block until its callback fires.
  WeatherResult result = FetchAndWait(url);

  // Assert — every layer of the pipeline got it right.
  ASSERT_TRUE(result.has_value());
  EXPECT_EQ(result->body, "");
}

// 10.
// 204 No Content is a success with an empty body.
TEST_F(SimpleUrlLoaderFetcherTest, Status204IsSuccessWithEmptyBody) {
  // Arrange — the fake server will answer GET /weather with 200 + ""
  RegisterRequestHandler("/weather", /*status=*/204, /*body=*/"");
  StartServer();  // handlers first, then start; GetURL needs the running port
  const GURL url = server_.GetURL("/weather");

  // Act — run the SUT and block until its callback fires.
  WeatherResult result = FetchAndWait(url);

  // Assert — every layer of the pipeline got it right.
  ASSERT_TRUE(result.has_value());
  EXPECT_TRUE(result->body.empty());
}

// 11.
// A `Retry-After: <seconds>` header should be parsed and carried into the
// result so callers can back off for the advertised duration.
TEST_F(SimpleUrlLoaderFetcherTest, RetryAfterSecondsIsCarried) {
  // Arrange — the server answers 429 with an empty body and Retry-After: 30.
  RegisterRequestHandler("/weather", /*status=*/429, /*body=*/"",
                         /*extra_headers=*/"Retry-After: 30\r\n");
  StartServer();
  const GURL url = server_.GetURL("/weather");

  // Act
  WeatherResult result = FetchAndWait(url);

  // Assert — the number of seconds survived, and the status was understood.
  ASSERT_FALSE(result.has_value());
  ASSERT_TRUE(result.error().retry_after.has_value());
  EXPECT_EQ(*result.error().retry_after, base::Seconds(30));
  EXPECT_EQ(result.error().http_status, 429);
  EXPECT_EQ(result.error().code, WeatherErrorCode::kRateLimited);
}

// 12.
TEST_F(SimpleUrlLoaderFetcherTest, RetryAfterJunkIsIgnored) {
  // Arrange — a Retry-After that is neither seconds nor a date.
  RegisterRequestHandler("/weather", /*status=*/429, /*body=*/"",
                         /*extra_headers=*/"Retry-After: banana\r\n");
  StartServer();
  const GURL url = server_.GetURL("/weather");

  // Act
  WeatherResult result = FetchAndWait(url);

  // Assert — the junk is ignored, the reply is still understood as a 429.
  ASSERT_FALSE(result.has_value());
  EXPECT_FALSE(result.error().retry_after.has_value());
  EXPECT_EQ(result.error().http_status, 429);
  EXPECT_EQ(result.error().code, WeatherErrorCode::kRateLimited);
}

// 13.
TEST_F(SimpleUrlLoaderFetcherTest, MissingRetryAfterMeansEmpty) {
  // Arrange — a 429 with no Retry-After header at all.
  RegisterRequestHandler("/weather", /*status=*/429, /*body=*/"");
  StartServer();
  const GURL url = server_.GetURL("/weather");

  // Act
  WeatherResult result = FetchAndWait(url);

  // Assert — empty means "the server did not say"; it must not be 0 seconds.
  ASSERT_FALSE(result.has_value());
  EXPECT_FALSE(result.error().retry_after.has_value());
  EXPECT_EQ(result.error().code, WeatherErrorCode::kRateLimited);
}

// 14.
TEST_F(SimpleUrlLoaderFetcherTest, RetryAfterIsAlsoReadOn503) {
  // Arrange — Retry-After on a 503, not a 429.
  RegisterRequestHandler("/weather", /*status=*/503, /*body=*/"",
                         /*extra_headers=*/"Retry-After: 15\r\n");
  StartServer();
  const GURL url = server_.GetURL("/weather");

  // Act
  WeatherResult result = FetchAndWait(url);

  // Assert — the delay is carried, and a 503 is still a server error.
  ASSERT_FALSE(result.has_value());
  ASSERT_TRUE(result.error().retry_after.has_value());
  EXPECT_EQ(*result.error().retry_after, base::Seconds(15));
  EXPECT_EQ(result.error().http_status, 503);
  EXPECT_EQ(result.error().code, WeatherErrorCode::kServerError);
}

// 15.
TEST_F(SimpleUrlLoaderFetcherTest, RetryAfterDoesNotLeakIntoNextRequest) {
  // Arrange — two paths on one server: /first is a 429 with Retry-After,
  // /second is a plain 200. The helper returns nullptr for other paths, so
  // two registrations coexist.
  RegisterRequestHandler("/first", /*status=*/429, /*body=*/"",
                         /*extra_headers=*/"Retry-After: 30\r\n");
  RegisterRequestHandler("/second", /*status=*/200, /*body=*/"ok");
  StartServer();

  // ONE fetcher for both requests: that is what the test is about.
  fetcher_ = std::make_unique<SimpleUrlLoaderFetcher>(
      factory_, std::make_unique<NoAuth>());

  auto fetch = [&](const GURL& url) {
    WeatherResult result;
    base::RunLoop run_loop;
    fetcher_->Fetch(url, base::BindLambdaForTesting([&](WeatherResult r) {
                      result = std::move(r);
                      run_loop.Quit();
                    }));
    run_loop.Run();
    return result;
  };

  // Act — in order, on the same object.
  WeatherResult first = fetch(server_.GetURL("/first"));
  WeatherResult second = fetch(server_.GetURL("/second"));

  // Assert
  ASSERT_FALSE(first.has_value());
  ASSERT_TRUE(first.error().retry_after.has_value());
  EXPECT_EQ(*first.error().retry_after, base::Seconds(30));
  // The second reply is a plain success: a success carries no retry_after, so
  // nothing from the first request can have leaked into it.
  EXPECT_TRUE(second.has_value());
}

// 16.
// `Cache-Control: max-age=<n>` should be parsed out of the response and
// surfaced as the result's freshness lifetime.
TEST_F(SimpleUrlLoaderFetcherTest, MaxAgeIsReadFromCacheControl) {
  // Arrange
  // max_age travels on HttpResponse (a success); WeatherError has no max_age.
  RegisterRequestHandler("/weather", /*status=*/200, /*body=*/"x",
                         /*extra_headers=*/"Cache-Control: max-age=600\r\n");
  StartServer();
  const GURL url = server_.GetURL("/weather");

  // Act
  WeatherResult result = FetchAndWait(url);

  // Assert — the freshness lifetime from Cache-Control reaches the caller.
  ASSERT_TRUE(result.has_value());
  ASSERT_TRUE(result->max_age.has_value());
  EXPECT_EQ(*result->max_age, base::Seconds(600));
}

// 17.
// A transport-level net error (e.g. ERR_CONNECTION_REFUSED) should be surfaced
// as a network failure, distinct from any HTTP-status-based failure.
TEST_F(SimpleUrlLoaderFetcherTest, NetErrorYieldsNetworkFailure) {
  // Part A — connection refused: start the server to learn a real port, then
  // shut it down so nothing listens there any more.
  StartServer();
  const GURL closed_port_url = server_.GetURL("/weather");
  ASSERT_TRUE(server_.ShutdownAndWaitUntilComplete());

  WeatherResult refused = FetchAndWait(closed_port_url);

  ASSERT_FALSE(refused.has_value());
  EXPECT_EQ(refused.error().chromium_net_error_code,
            net::ERR_CONNECTION_REFUSED);
  EXPECT_EQ(refused.error().code, WeatherErrorCode::kNetworkFailure);
  // No HTTP reply happened.
  EXPECT_FALSE(refused.error().http_status.has_value());
}

// 18.
// If the server sends a 200 but the body stream then errors out mid-read, the
// overall result must be a failure — a 200 alone isn't sufficient.
TEST_F(SimpleUrlLoaderFetcherTest, Http200ThenNetErrorIsAFailure) {
  // Arrange — a controllable response must be created BEFORE the server starts.
  net::test_server::ControllableHttpResponse controllable(&server_, "/weather");
  StartServer();

  // Act — start the fetch, wait until the server has the request, then send
  // headers that promise 100 bytes, deliver only 3, and close the connection.
  WeatherResult result;
  base::RunLoop run_loop;
  fetcher_ = std::make_unique<SimpleUrlLoaderFetcher>(
      factory_, std::make_unique<NoAuth>());
  fetcher_->Fetch(server_.GetURL("/weather"),
                  base::BindLambdaForTesting([&](WeatherResult r) {
                    result = std::move(r);
                    run_loop.Quit();
                  }));
  controllable.WaitForRequest();
  controllable.Send(
      "HTTP/1.1 200 OK\r\n"
      "Content-Length: 100\r\n"
      "\r\n"
      "abc");
  controllable.Done();  // closes the connection: the body never completes
  run_loop.Run();

  // Assert — the 200 must not hide the broken body.
  // An error value has no body field, so a truncated body cannot travel on.
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().chromium_net_error_code,
            net::ERR_CONTENT_LENGTH_MISMATCH);
  EXPECT_EQ(result.error().code, WeatherErrorCode::kNetworkFailure);
}

// 19.
// If the server accepts the connection but never replies before the fetcher's
// timeout, the result should be a timeout.
TEST_F(SimpleUrlLoaderFetcherTest, NoReplyBeforeTimeoutYieldsTimeout) {
  // Arrange — the server receives the request and never answers.
  net::test_server::ControllableHttpResponse controllable(&server_, "/weather");
  StartServer();

  // A short timeout so the test does not wait the real 10 seconds.
  fetcher_ = std::make_unique<SimpleUrlLoaderFetcher>(
      factory_, std::make_unique<NoAuth>());
  fetcher_->SetTimeoutForTesting(base::Milliseconds(100));

  // Act
  WeatherResult result;
  int callback_count = 0;
  base::RunLoop run_loop;
  fetcher_->Fetch(server_.GetURL("/weather"),
                  base::BindLambdaForTesting([&](WeatherResult r) {
                    ++callback_count;
                    result = std::move(r);
                    run_loop.Quit();
                  }));
  controllable.WaitForRequest();  // the server has it; we never Send()
  run_loop.Run();                 // returns when the loader's timer fires

  // Assert
  EXPECT_EQ(callback_count, 1);
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().chromium_net_error_code, net::ERR_TIMED_OUT);
  EXPECT_EQ(result.error().code, WeatherErrorCode::kTimeout);
}

// 20.
// Table-driven: for each interesting net::Error, assert the fetcher maps it to
// the expected high-level failure kind.
TEST_F(SimpleUrlLoaderFetcherTest, MapNetErrorTable) {
  // Arrange — no network at all: this tests the mapping function only.
  struct Row {
    int net_error;
    FetchOutcome expected;
  };
  const Row kRows[] = {
      {net::ERR_TIMED_OUT, FetchOutcome::kTimeout},                  // -7
      {net::ERR_CONNECTION_TIMED_OUT, FetchOutcome::kTimeout},       // -118
      {net::ERR_INSUFFICIENT_RESOURCES, FetchOutcome::kTooLarge},    // -12
      {net::ERR_CONNECTION_REFUSED, FetchOutcome::kNetworkFailure},  // -102
      {net::ERR_NAME_NOT_RESOLVED, FetchOutcome::kNetworkFailure},   // -105
  };

  for (const Row& row : kRows) {
    // Act
    SCOPED_TRACE(net::ErrorToString(row.net_error));  // names the failing row
    FetchResult r;
    r.net_error = row.net_error;
    const FetchOutcome actual = ClassifyOutcome(r);

    // Assert
    EXPECT_EQ(actual, row.expected)
        << "got " << FetchOutcomeToString(actual) << ", want "
        << FetchOutcomeToString(row.expected);
  }
}

// 21.
// A response body strictly smaller than the configured cap should succeed.
TEST_F(SimpleUrlLoaderFetcherTest, BodyUnderCapSucceeds) {
  // Arrange
  const std::string body(kMaxBodySize - 1, 'x');
  RegisterRequestHandler("/weather", /*status=*/200, body);
  StartServer();

  // Act
  WeatherResult result = FetchAndWait(server_.GetURL("/weather"));

  // Assert
  ASSERT_TRUE(result.has_value());
  EXPECT_EQ(result->body.size(), kMaxBodySize - 1);
}

// 22.
// A response body exactly at the cap is still acceptable (cap is inclusive).
TEST_F(SimpleUrlLoaderFetcherTest, BodyExactlyAtCapSucceeds) {
  // Arrange
  const std::string body(kMaxBodySize, 'x');
  RegisterRequestHandler("/weather", /*status=*/200, body);
  StartServer();

  // Act
  WeatherResult result = FetchAndWait(server_.GetURL("/weather"));

  // Assert
  ASSERT_TRUE(result.has_value());
  EXPECT_EQ(result->body.size(), kMaxBodySize);
}

// 23.
// One byte over the cap must fail with a "too large" result and must not
// buffer the extra byte into the returned body.
TEST_F(SimpleUrlLoaderFetcherTest, BodyOneByteOverCapIsTooLarge) {
  // Arrange
  const std::string body(kMaxBodySize + 1, 'x');
  RegisterRequestHandler("/weather", /*status=*/200, body);
  StartServer();

  // Act
  WeatherResult result = FetchAndWait(server_.GetURL("/weather"));

  // Assert — the loader reports ERR_INSUFFICIENT_RESOURCES and no body.
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().code, WeatherErrorCode::kTooLarge);
}

// 24.
// The cap applies to the *decompressed* body: a small gzip payload that
// inflates past the cap must be rejected.
TEST_F(SimpleUrlLoaderFetcherTest, GzipBodyThatInflatesPastCapIsTooLarge) {
  // Arrange — 2 MiB of 'x' compresses to a few KB, but inflates past the cap.
  const std::string inflated(kMaxBodySize * 2, 'x');
  std::string compressed;
  ASSERT_TRUE(compression::GzipCompress(inflated, &compressed));
  ASSERT_LT(compressed.size(), kMaxBodySize);  // small on the wire

  RegisterRequestHandler("/weather", /*status=*/200, compressed,
                         /*extra_headers=*/"Content-Encoding: gzip\r\n");
  StartServer();

  // Act
  WeatherResult result = FetchAndWait(server_.GetURL("/weather"));

  // Assert
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().code, WeatherErrorCode::kTooLarge);
}

// 25.
// The outgoing request must omit credentials — no cookies, no
// Authorization, credentials mode != include.
TEST_F(SimpleUrlLoaderFetcherTest, RequestOmitsCredentials) {
  // Arrange — /set hands out a cookie; /check records the Cookie header it
  // receives ("<none>" if there is no Cookie header).
  RegisterRequestHandler("/set", /*status=*/200, /*body=*/"ok",
                         /*extra_headers=*/"Set-Cookie: session=abc\r\n");

  std::string cookie_seen = "<not called>";
  server_.RegisterRequestHandler(base::BindLambdaForTesting(
      [&](const net::test_server::HttpRequest& req)
          -> std::unique_ptr<net::test_server::HttpResponse> {
        if (req.relative_url != "/check") {
          return nullptr;
        }
        auto it = req.headers.find("Cookie");
        cookie_seen = (it != req.headers.end()) ? it->second : "<none>";
        auto resp = std::make_unique<net::test_server::BasicHttpResponse>();
        resp->set_code(net::HTTP_OK);
        resp->set_content("ok");
        return resp;
      }));
  StartServer();

  // Act — request 1 receives a cookie; request 2 would send it back if
  // cookies were stored and attached.
  std::ignore = FetchAndWait(server_.GetURL("/set"));
  std::ignore = FetchAndWait(server_.GetURL("/check"));

  // Assert
  EXPECT_EQ(cookie_seen, "<none>");
}

namespace {

// What the two bad-URL tests need to look at after one Fetch().
struct GuardRun {
  WeatherResult result;
  int requests_seen = 0;  // requests handed to the loader factory
  bool callback_ran_inside_fetch = false;
};

// Runs one Fetch() against a factory that only COUNTS the requests it is
// handed. No server is involved: the question is "did the fetcher ever hand
// this URL to the network stack?", and only the factory can answer that.
GuardRun FetchWithCountingFactory(const GURL& url) {
  GuardRun run;

  network::TestURLLoaderFactory loader_factory;
  loader_factory.SetInterceptor(base::BindLambdaForTesting(
      [&](const network::ResourceRequest&) { ++run.requests_seen; }));

  SimpleUrlLoaderFetcher fetcher(loader_factory.GetSafeWeakWrapper(),
                                 std::make_unique<NoAuth>());
  // This factory never answers. If the guard is missing the request would wait
  // forever, so use a short timeout: a missing guard then ends as a clean
  // failure (requests_seen == 1) instead of a hang.
  fetcher.SetTimeoutForTesting(base::Milliseconds(500));

  bool callback_ran = false;
  base::RunLoop run_loop;
  fetcher.Fetch(url, base::BindLambdaForTesting([&](WeatherResult r) {
                  callback_ran = true;
                  run.result = std::move(r);
                  run_loop.Quit();
                }));
  run.callback_ran_inside_fetch = callback_ran;  // must still be false here
  run_loop.Run();
  return run;
}

}  // namespace

// 26.
// A syntactically invalid URL (e.g. "not a url") must fail fast, before any
// request is handed to the network stack.
TEST_F(SimpleUrlLoaderFetcherTest,
       GarbageUrlYieldsErrorWithoutStartingARequest) {
  // Act
  GuardRun run = FetchWithCountingFactory(GURL("not a url"));

  // Assert
  EXPECT_EQ(run.requests_seen, 0);  // nothing reached the network stack
  EXPECT_FALSE(run.callback_ran_inside_fetch);  // always async
  ASSERT_FALSE(run.result.has_value());
  EXPECT_EQ(run.result.error().code, WeatherErrorCode::kNetworkFailure);
  EXPECT_EQ(run.result.error().chromium_net_error_code, net::ERR_INVALID_URL);
}

// 27.
// A `data:` URL is a valid URL but not one this class fetches; it must error
// without ever reaching the network stack.
TEST_F(SimpleUrlLoaderFetcherTest, DataUrlYieldsErrorWithoutStartingARequest) {
  // Act
  GuardRun run = FetchWithCountingFactory(GURL("data:text/plain,hello"));

  // Assert
  EXPECT_EQ(run.requests_seen, 0);
  EXPECT_FALSE(run.callback_ran_inside_fetch);
  ASSERT_FALSE(run.result.has_value());
  EXPECT_EQ(run.result.error().code, WeatherErrorCode::kNetworkFailure);
  EXPECT_EQ(run.result.error().chromium_net_error_code, net::ERR_INVALID_URL);
}

// 28.
// Destroying the SimpleUrlLoaderFetcher while a request is still in flight
// must be safe: no crash, no use-after-free, no callback after destruction.
TEST_F(SimpleUrlLoaderFetcherTest, DestroyingTheFetcherMidRequestIsSafe) {
  // Arrange — the server holds the request open until we say so.
  net::test_server::ControllableHttpResponse controllable(&server_, "/weather");
  StartServer();

  bool callback_ran = false;
  fetcher_ = std::make_unique<SimpleUrlLoaderFetcher>(
      factory_, std::make_unique<NoAuth>());
  fetcher_->Fetch(
      server_.GetURL("/weather"),
      base::BindLambdaForTesting([&](WeatherResult) { callback_ran = true; }));

  // Act — wait until the request is truly in flight, delete the fetcher, then
  // let the server answer anyway.
  controllable.WaitForRequest();
  fetcher_.reset();
  controllable.Send(
      "HTTP/1.1 200 OK\r\n"
      "Content-Length: 2\r\n"
      "\r\n"
      "ok");
  controllable.Done();

  // Give a late reply time to arrive (it must not reach the dead fetcher).
  base::RunLoop settle;
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE, settle.QuitClosure(), base::Milliseconds(200));
  settle.Run();

  // Assert — reaching this line means no crash; also no callback.
  EXPECT_FALSE(callback_ran);
}

// 34.
// The fetcher is what the providers call. Against a real server it delivers an
// HttpResponse on 200 and a WeatherError on 429 with Retry-After, and never
// runs its callback inside Fetch(). (Lives in this file so the binary calls
// mojo::core::Init() only once.)
TEST_F(SimpleUrlLoaderFetcherTest, FetchDeliversMappedResultsFromARealServer) {
  // Arrange
  RegisterRequestHandler("/ok", /*status=*/200, /*body=*/"hello");
  RegisterRequestHandler("/slow", /*status=*/429, /*body=*/"",
                         /*extra_headers=*/"Retry-After: 30\r\n");
  StartServer();

  fetcher_ = std::make_unique<SimpleUrlLoaderFetcher>(
      factory_, std::make_unique<NoAuth>());

  auto fetch = [&](const GURL& url, bool* ran_inside_fetch) {
    WeatherResult result;
    bool callback_ran = false;
    base::RunLoop run_loop;
    fetcher_->Fetch(url, base::BindLambdaForTesting([&](WeatherResult r) {
                      callback_ran = true;
                      result = std::move(r);
                      run_loop.Quit();
                    }));
    *ran_inside_fetch = callback_ran;  // must still be false here
    run_loop.Run();
    return result;
  };

  // Act
  bool ok_inside = true;
  bool slow_inside = true;
  WeatherResult ok = fetch(server_.GetURL("/ok"), &ok_inside);
  WeatherResult slow = fetch(server_.GetURL("/slow"), &slow_inside);

  // Assert
  EXPECT_FALSE(ok_inside);
  EXPECT_FALSE(slow_inside);

  ASSERT_TRUE(ok.has_value());
  EXPECT_EQ(ok->body, "hello");

  ASSERT_FALSE(slow.has_value());
  EXPECT_EQ(slow.error().code, WeatherErrorCode::kRateLimited);
  ASSERT_TRUE(slow.error().http_status.has_value());
  EXPECT_EQ(*slow.error().http_status, 429);
  ASSERT_TRUE(slow.error().retry_after.has_value());
  EXPECT_EQ(*slow.error().retry_after, base::Seconds(30));
}

}  // namespace dashboard
