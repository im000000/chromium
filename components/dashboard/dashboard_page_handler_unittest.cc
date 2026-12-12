// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/dashboard_page_handler.h"

#include <memory>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "base/check.h"
#include "base/i18n/time_formatting.h"
#include "base/memory/raw_ptr.h"
#include "base/notreached.h"
#include "base/test/bind.h"
#include "base/test/task_environment.h"
#include "base/time/time.h"
#include "base/types/expected.h"
#include "components/dashboard/dashboard_service.h"
#include "components/dashboard/mojom/dashboard.mojom.h"
#include "components/dashboard/weather/weather_config.h"
#include "components/dashboard/weather/weather_error.h"
#include "components/dashboard/weather/weather_test_support.h"
#include "components/dashboard/weather/weather_types.h"
#include "components/dashboard/weather_mojom_conversions.h"
#include "components/dashboard/weather_result_batcher.h"
#include "components/sync_preferences/testing_pref_service_syncable.h"
#include "mojo/core/embedder/embedder.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "services/network/public/cpp/weak_wrapper_shared_url_loader_factory.h"
#include "services/network/test/test_url_loader_factory.h"
#include "testing/gtest/include/gtest/gtest.h"

using sync_preferences::TestingPrefServiceSyncable;
namespace dashboard {

constexpr int32_t kRequestId = 7;
constexpr int32_t kOtherRequestId = 8;
constexpr char kProviderId[] = "open-meteo";
constexpr char kOtherProviderId[] = "met-norway";

namespace {

// The row of the real provider table with this id. Same helper as in
// dashboard_service_unittest.cc; copied because nothing under weather/ changes
// in this sprint.
const ProviderInfo& Row(std::string_view provider_id) {
  for (const ProviderInfo& row : kWeatherProvidersConfig) {
    if (row.id == provider_id) {
      return row;
    }
  }
  NOTREACHED();
}

}  // namespace

class FakePage : public mojom::Page {
 public:
  FakePage() = default;
  ~FakePage() override = default;

  mojo::PendingRemote<mojom::Page> BindAndGetRemote() {
    DCHECK(!receiver_.is_bound());
    return receiver_.BindNewPipeAndPassRemote();
  }

  void OnWeatherResults(
      std::vector<mojom::WeatherResultGroupPtr> groups) override {
    groups_list_.emplace_back(std::move(groups));
  }

  const std::vector<std::vector<mojom::WeatherResultGroupPtr>>&
  GetWeatherResults() const {
    return groups_list_;
  }

 private:
  std::vector<std::vector<mojom::WeatherResultGroupPtr>> groups_list_;

  mojo::Receiver<mojom::Page> receiver_{this};
};

class DashboardPageHandlerTest : public testing::Test {
 public:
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
    service_ = std::make_unique<DashboardService>(DashboardServiceParams{
        "test-channel", test_url_loader_factory_.GetSafeWeakWrapper()});

    // Swap in the fake factory. Must happen before the first FetchWeather().
    auto fake_factory = std::make_unique<FakeWeatherProviderFactory>();
    fake_factory_ = fake_factory.get();
    service_->SetWeatherProviderFactoryForTesting(std::move(fake_factory));

    // WHY mojo::Remote, not mojo::Receiver:
    // mojo::Remote = client/caller side ("I call methods on someone else").
    // mojo::Receiver = server/implementor side ("I receive and handle calls").
    // DashboardPageHandler IS the server — its constructor takes a
    // PendingReceiver (server end). So the test needs the client side (Remote)
    // and calls BindNewPipeAndPassReceiver() to get the server end to hand
    // over.
    handler_ = std::make_unique<DashboardPageHandler>(
        handler_remote_.BindNewPipeAndPassReceiver(),
        fake_page_.BindAndGetRemote(), &local_state_, service_.get(),
        profile_path_);
  }

 protected:
  // Adds a fake provider for `provider_id` (its row comes from the real
  // table) to the fake factory and returns a pointer to it, so a test can tell
  // it what to answer. The pointer stays valid until the service is destroyed:
  // first the fake factory owns the provider, then the service.
  FakeWeatherProvider* AddFakeProvider(std::string_view provider_id) {
    auto provider = std::make_unique<FakeWeatherProvider>(Row(provider_id));
    FakeWeatherProvider* raw = provider.get();
    fake_factory_->AddProvider(std::move(provider));
    return raw;
  }

  // WHY task_environment_ must be declared FIRST:
  // mojo::Remote::Bind() requires a sequenced task runner to already exist.
  // Mojo uses it to post messages. Without one, Bind() crashes with
  // "HasCurrentDefault() failed — this caller requires a sequenced context."
  // SingleThreadTaskEnvironment sets up a fake message loop for the test.
  // C++ constructs members top-to-bottom, so task_environment_ must be declared
  // before handler_remote_ to ensure the task runner exists when Bind() runs.
  base::test::SingleThreadTaskEnvironment task_environment_{
      base::test::TaskEnvironment::TimeSource::MOCK_TIME};
  FakePage fake_page_;
  base::FilePath profile_path_ = base::FilePath("/fake/profile/path");
  mojo::Remote<mojom::PageHandler> handler_remote_;
  network::TestURLLoaderFactory test_url_loader_factory_;
  std::unique_ptr<DashboardService> service_;
  raw_ptr<FakeWeatherProviderFactory> fake_factory_ = nullptr;
  // Declared before `handler_` so that it is destroyed after it: the handler
  // keeps a raw pointer to these prefs.
  sync_preferences::TestingPrefServiceSyncable local_state_;
  std::unique_ptr<DashboardPageHandler> handler_;
};

// Tests call handler_ methods directly as regular C++ — no Mojo pipe needed.
// base::BindLambdaForTesting wraps a lambda into a base::OnceCallback so it
// matches the callback signature the handler expects. The lambda captures
// `result` by reference so we can ASSERT on it after the call returns.
// Note: GetVersion/GetSystemInfo are synchronous — the callback fires
// immediately inside the method, before Run() returns.

TEST_F(DashboardPageHandlerTest, GetVersionReturnsNonEmptyVersion) {
  mojom::VersionInfoPtr result;
  handler_->GetVersion(base::BindLambdaForTesting(
      [&](mojom::VersionInfoPtr info) { result = std::move(info); }));

  ASSERT_TRUE(result);
  EXPECT_FALSE(result->version.empty());
}

TEST_F(DashboardPageHandlerTest, GetSystemInfoReturnsNonEmptyOs) {
  mojom::SystemInfoPtr result;
  handler_->GetSystemInfo(base::BindLambdaForTesting(
      [&](mojom::SystemInfoPtr info) { result = std::move(info); }));

  ASSERT_TRUE(result);
  EXPECT_FALSE(result->os.empty());
  EXPECT_FALSE(result->architecture.empty());
}

TEST_F(DashboardPageHandlerTest, GetDashboardPrefsReturnsDefaultPrefs) {
  mojom::DashboardPrefsPtr result;

  dashboard::RegisterProfilePrefs(local_state_.registry());

  handler_->GetDashboardPrefs(
      base::BindLambdaForTesting([&](mojom::DashboardPrefsPtr dashboardPrefs) {
        result = std::move(dashboardPrefs);
      }));

  ASSERT_TRUE(result);
  EXPECT_TRUE(result->show_system_info);
}

TEST_F(DashboardPageHandlerTest, SetShowSystemInfoUpdatesPrefs) {
  dashboard::RegisterProfilePrefs(local_state_.registry());
  handler_->SetShowSystemInfo(false);

  EXPECT_FALSE(
      local_state_.GetBoolean(dashboard::kDashboardPrefsShowSystemInfo));
}

TEST_F(DashboardPageHandlerTest,
       GetDashboardPrefsReturnsEmptyLastVisitedWhenNull) {
  mojom::DashboardPrefsPtr result;

  dashboard::RegisterProfilePrefs(local_state_.registry());

  handler_->GetDashboardPrefs(
      base::BindLambdaForTesting([&](mojom::DashboardPrefsPtr dashboardPrefs) {
        result = std::move(dashboardPrefs);
      }));

  ASSERT_TRUE(result);
  EXPECT_TRUE(result->last_visited.empty());
}

TEST_F(DashboardPageHandlerTest, GetDashboardPrefsFormatsLastVisitedAsIso8601) {
  mojom::DashboardPrefsPtr result;
  dashboard::RegisterProfilePrefs(local_state_.registry());

  base::Time now = base::Time::Now();
  local_state_.SetTime(dashboard::kDashboardPrefsLastVisited, now);

  handler_->GetDashboardPrefs(
      base::BindLambdaForTesting([&](mojom::DashboardPrefsPtr dashboardPrefs) {
        result = std::move(dashboardPrefs);
      }));

  ASSERT_TRUE(result);
  EXPECT_EQ(result->last_visited, base::TimeFormatAsIso8601(now));
}

TEST_F(DashboardPageHandlerTest, RecordVisitStampsCurrentTime) {
  dashboard::RegisterProfilePrefs(local_state_.registry());
  base::Time before = base::Time::Now();
  handler_->RecordVisit();
  base::Time after = base::Time::Now();

  base::Time last_visited =
      local_state_.GetTime(dashboard::kDashboardPrefsLastVisited);

  EXPECT_GE(last_visited, before);
  EXPECT_LE(last_visited, after);
}

TEST_F(DashboardPageHandlerTest, GetVersionReportsInjectedChannel) {
  mojom::VersionInfoPtr result;
  handler_->GetVersion(base::BindLambdaForTesting(
      [&](mojom::VersionInfoPtr info) { result = std::move(info); }));

  ASSERT_TRUE(result);
  EXPECT_EQ(result->channel, "test-channel");
}

// Match the data in weather_config.h, which is the source of truth for the
// test.
TEST_F(DashboardPageHandlerTest,
       GetWeatherConfigSendsEveryProviderAndItsCities) {
  std::vector<mojom::ProviderInfoPtr> result;

  handler_->GetWeatherConfig(base::BindLambdaForTesting(
      [&](std::vector<mojom::ProviderInfoPtr> p) { result = std::move(p); }));

  ASSERT_EQ(result.size(), kWeatherProvidersConfig.size());
  for (size_t i = 0; i < result.size(); ++i) {
    const auto& expected = kWeatherProvidersConfig[i];
    const auto& actual = result[i];

    SCOPED_TRACE("Providers expected:actual " + std::string(expected.id) +
                 " : " + std::string(actual->id));

    EXPECT_EQ(actual->id, expected.id);
    EXPECT_EQ(actual->display_name, expected.display_name);
    EXPECT_EQ(actual->attribution_url, expected.attribution_url);
    EXPECT_EQ(actual->max_cities, expected.max_cities);
    ASSERT_EQ(actual->cities.size(), expected.cities.size());

    for (size_t j = 0; j < actual->cities.size(); ++j) {
      const auto& expected_city = expected.cities[j];
      const auto& actual_city = actual->cities[j];

      SCOPED_TRACE("Cities expected:actual " + std::string(expected_city.id) +
                   " : " + std::string(actual_city->id));

      EXPECT_EQ(actual_city->id, expected_city.id);
      EXPECT_EQ(actual_city->display_name, expected_city.display_name);
      EXPECT_EQ(actual_city->state, expected_city.state);
      EXPECT_EQ(actual_city->latitude, expected_city.latitude);
      EXPECT_EQ(actual_city->longitude, expected_city.longitude);
    }
  }
}

TEST_F(DashboardPageHandlerTest, RequestWeatherPushesOneLabelledGroup) {
  // Given: a fake provider registered as kProviderId. For its first call,
  // Chicago answers with weather and Boston answers with an error.
  FakeWeatherProvider* provider = AddFakeProvider(kProviderId);
  provider->SetResult(
      1, "Chicago",
      LocationResult{
          .city_id = "Chicago",
          .result = FetchedWeather{
              .reading = WeatherReading{.temperature_celsius = 12.5,
                                        .condition = WeatherCondition::kClear,
                                        .is_daytime = true},
              .fetched_at = base::Time::Now()}});
  provider->SetResult(1, "Boston",
                      LocationResult{.city_id = "Boston",
                                     .result = base::unexpected(WeatherError{
                                         .code = WeatherErrorCode::kTimeout})});

  std::vector<mojom::WeatherLocationPtr> locations;

  auto location = mojom::WeatherLocation::New();
  location->city_id = "Chicago";
  location->latitude = 41.88;
  location->longitude = -87.65;
  locations.push_back(std::move(location));

  auto other_location = mojom::WeatherLocation::New();
  other_location->city_id = "Boston";
  other_location->latitude = 42.36;
  other_location->longitude = -71.06;
  locations.push_back(std::move(other_location));

  auto options = mojom::FetchOptions::New();
  options->force_refresh = false;

  // When: the page asks, and enough time passes for the fake provider's
  // answers to arrive and for the batcher's window to end.
  handler_->RequestWeather(kRequestId, kProviderId, std::move(locations),
                           std::move(options));
  task_environment_.FastForwardBy(WeatherResultBatcher::kWindow * 2);

  // Then: the page received exactly one push, holding one group.
  const auto& pushes = fake_page_.GetWeatherResults();
  ASSERT_EQ(pushes.size(), 1u);
  ASSERT_EQ(pushes[0].size(), 1u);

  // The group carries the two ids the page sent.
  const mojom::WeatherResultGroup& group = *pushes[0][0];
  EXPECT_EQ(group.request_id, kRequestId);
  EXPECT_EQ(group.provider_id, kProviderId);

  // Both cities are in it, in arrival order: one with weather, one with the
  // error. A failed city is not dropped.
  ASSERT_EQ(group.results.size(), 2u);

  EXPECT_EQ(group.results[0]->city_id, "Chicago");
  ASSERT_TRUE(group.results[0]->result->is_weather());
  EXPECT_EQ(
      group.results[0]->result->get_weather()->reading->temperature_celsius,
      12.5);

  EXPECT_EQ(group.results[1]->city_id, "Boston");
  ASSERT_TRUE(group.results[1]->result->is_error());
  EXPECT_EQ(group.results[1]->result->get_error()->code,
            mojom::WeatherErrorCode::kTimeout);
}

TEST_F(DashboardPageHandlerTest, UnknownProviderGivesEveryCityAnError) {
  std::vector<mojom::WeatherLocationPtr> locations;

  auto location = mojom::WeatherLocation::New();
  location->city_id = "Chicago";
  location->latitude = 41.88;
  location->longitude = -87.65;
  locations.push_back(std::move(location));

  auto other_location = mojom::WeatherLocation::New();
  other_location->city_id = "Boston";
  other_location->latitude = 42.36;
  other_location->longitude = -71.06;
  locations.push_back(std::move(other_location));

  auto options = mojom::FetchOptions::New();
  options->force_refresh = false;

  // When: the page asks a provider the factory does not know (no fake
  // provider was added in this test, so the service refuses the request), and
  // the batcher's window ends.
  handler_->RequestWeather(kOtherRequestId, kOtherProviderId,
                           std::move(locations), std::move(options));
  task_environment_.FastForwardBy(WeatherResultBatcher::kWindow * 2);

  // Then: the page received exactly one push, holding one group, labelled
  // with the two ids the page sent.
  const auto& pushes = fake_page_.GetWeatherResults();
  ASSERT_EQ(pushes.size(), 1u);
  ASSERT_EQ(pushes[0].size(), 1u);

  const mojom::WeatherResultGroup& group = *pushes[0][0];
  EXPECT_EQ(group.request_id, kOtherRequestId);
  EXPECT_EQ(group.provider_id, kOtherProviderId);

  // Every city that was asked for got the service's error, not only the first.
  ASSERT_EQ(group.results.size(), 2u);
  EXPECT_EQ(group.results[0]->city_id, "Chicago");
  EXPECT_EQ(group.results[1]->city_id, "Boston");

  const WeatherError unknown_provider{.code =
                                          WeatherErrorCode::kUnknownProvider};
  for (const mojom::LocationResultPtr& result : group.results) {
    SCOPED_TRACE("City " + result->city_id);
    ASSERT_TRUE(result->result->is_error());
    EXPECT_EQ(result->result->get_error()->code,
              mojom::WeatherErrorCode::kUnknownProvider);
    EXPECT_EQ(result->result->get_error()->retryable,
              IsRetryable(unknown_provider));
  }
}

TEST_F(DashboardPageHandlerTest, ResultAfterTheHandlerIsGoneIsDropped) {
  // Given: a fake provider that has an answer for Chicago but holds it back.
  FakeWeatherProvider* provider = AddFakeProvider(kProviderId);
  provider->SetResult(
      1, "Chicago",
      LocationResult{
          .city_id = "Chicago",
          .result = FetchedWeather{
              .reading = WeatherReading{.temperature_celsius = 12.5,
                                        .condition = WeatherCondition::kClear,
                                        .is_daytime = true},
              .fetched_at = base::Time::Now()}});
  provider->HoldResult(1, "Chicago");

  std::vector<mojom::WeatherLocationPtr> locations;

  auto location = mojom::WeatherLocation::New();
  location->city_id = "Chicago";
  location->latitude = 41.88;
  location->longitude = -87.65;
  locations.push_back(std::move(location));

  auto options = mojom::FetchOptions::New();
  options->force_refresh = false;

  handler_->RequestWeather(kRequestId, kProviderId, std::move(locations),
                           std::move(options));

  // When: the handler goes away while the answer is still held back, and only
  // then the answer is released. The provider is owned by the service, so it
  // outlives the handler.
  handler_.reset();
  provider->Release(1, "Chicago");
  task_environment_.FastForwardBy(WeatherResultBatcher::kWindow * 2);

  // Then: the test got this far without crashing, and nothing was pushed.
  EXPECT_TRUE(fake_page_.GetWeatherResults().empty());
}

TEST_F(DashboardPageHandlerTest, GetDisksRepliesWithTheProfileDiskMarked) {
  GTEST_SKIP() << "Not implemented";
  EXPECT_TRUE(false)
      << "Stub reached: implement this test or restore the skip.";
}


TEST_F(DashboardPageHandlerTest, ReplyAfterTheHandlerIsGoneIsDropped) {
  GTEST_SKIP() << "Not implemented";
  EXPECT_TRUE(false)
      << "Stub reached: implement this test or restore the skip.";
}

}  // namespace dashboard
