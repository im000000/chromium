// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/dashboard_service.h"

#include <memory>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "base/memory/raw_ptr.h"
#include "base/notreached.h"
#include "base/test/bind.h"
#include "base/test/run_until.h"
#include "base/test/task_environment.h"
#include "base/time/time.h"
#include "components/dashboard/weather/weather_config.h"
#include "components/dashboard/weather/weather_error.h"
#include "components/dashboard/weather/weather_provider.h"
#include "components/dashboard/weather/weather_test_support.h"
#include "components/dashboard/weather/weather_types.h"
#include "services/network/public/cpp/weak_wrapper_shared_url_loader_factory.h"
#include "services/network/test/test_url_loader_factory.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace dashboard {

namespace {

// The row of the real provider table with this id.
const ProviderInfo& Row(std::string_view provider_id) {
  for (const ProviderInfo& row : kWeatherProvidersConfig) {
    if (row.id == provider_id) {
      return row;
    }
  }
  NOTREACHED();
}

// A successful result for one city. Tests give each result its own
// temperature so two results can be told apart.
LocationResult MakeResult(const std::string& city_id, double temperature) {
  return LocationResult{
      .city_id = city_id,
      .result = FetchedWeather{
          .reading = WeatherReading{.temperature_celsius = temperature,
                                    .condition = WeatherCondition::kClear,
                                    .is_daytime = true},
          .fetched_at = base::Time::Now()}};
}

}  // namespace

// How every test here works:
//   1. SetUp() builds the service the normal way, then swaps its real provider
//      factory for a fake one (before any fetch).
//   2. The test adds fake providers to the fake factory and tells each one
//      what to answer ("script").
//   3. The test calls FetchWeather() with Collector() as the callback. The call
//      returns at once. Nothing has arrived yet: a fake provider POSTS each
//      result as a task.
//   4. The test runs the task queue until the results are in (RunUntil), then
//      checks results_.
class DashboardServiceTest : public testing::Test {
 public:
  DashboardServiceTest() = default;
  ~DashboardServiceTest() override = default;

  DashboardServiceTest(const DashboardServiceTest&) = delete;
  DashboardServiceTest& operator=(const DashboardServiceTest&) = delete;

  void SetUp() override {
    DashboardServiceParams params;
    params.channel_name = "test-channel";
    params.url_loader_factory = test_url_loader_factory_.GetSafeWeakWrapper();
    service_impl_ = std::make_unique<DashboardService>(params);

    // Swap in the fake factory. Must happen before the first FetchWeather().
    auto fake_factory = std::make_unique<FakeWeatherProviderFactory>();
    fake_factory_ = fake_factory.get();
    service_impl_->SetWeatherProviderFactoryForTesting(std::move(fake_factory));
  }

  void TearDown() override {
    // The service owns the fake factory. Drop our pointer to it first, so it
    // never points at a destroyed object.
    fake_factory_ = nullptr;
    service_impl_.reset();
  }

 protected:
  // Adds a fake provider for `provider_id` (its row comes from the real
  // table) and returns a pointer to it, so the test can script it and ask how
  // often it was called. The pointer stays valid until the service is
  // destroyed: first the fake factory owns the provider, then the service.
  FakeWeatherProvider* AddFakeProvider(std::string_view provider_id) {
    auto provider = std::make_unique<FakeWeatherProvider>(Row(provider_id));
    FakeWeatherProvider* raw = provider.get();
    fake_factory_->AddProvider(std::move(provider));
    return raw;
  }

  // The callback handed to FetchWeather(): stores every result it is given.
  WeatherProvider::LocationResultCallback Collector() {
    return base::BindLambdaForTesting([this](LocationResult result) {
      results_.push_back(std::move(result));
    });
  }

  base::test::TaskEnvironment task_environment_;
  network::TestURLLoaderFactory test_url_loader_factory_;
  std::unique_ptr<DashboardService> service_impl_;
  raw_ptr<FakeWeatherProviderFactory> fake_factory_ = nullptr;

  // Every city result delivered so far, in the order it arrived.
  std::vector<LocationResult> results_;
};

TEST_F(DashboardServiceTest, DeliversEachLocationsResultFromItsProvider) {
  // Arrange: two fake providers, "open-meteo" and "nws". Each is scripted for
  // its first call with DIFFERENT results for chicago and los_angeles.
  FakeWeatherProvider* open_meteo = AddFakeProvider("open-meteo");
  FakeWeatherProvider* nws = AddFakeProvider("nws");

  open_meteo->SetResult(1, "chicago", MakeResult("chicago", 1.0));
  open_meteo->SetResult(1, "los_angeles", MakeResult("los_angeles", 2.0));

  const LocationResult nws_chicago = MakeResult("chicago", 11.0);
  const LocationResult nws_los_angeles = MakeResult("los_angeles", 12.0);
  nws->SetResult(1, "chicago", nws_chicago);
  nws->SetResult(1, "los_angeles", nws_los_angeles);

  // Act: fetch chicago and los_angeles from "nws".
  auto status =
      service_impl_->FetchWeather("nws",
                                  {WeatherLocation{.city_id = "chicago"},
                                   WeatherLocation{.city_id = "los_angeles"}},
                                  FetchOptions{}, Collector());

  // Assert: the call was accepted, and nothing was delivered inside the call.
  ASSERT_TRUE(status.has_value());
  EXPECT_TRUE(results_.empty());

  // Run the task queue until both results are in.
  ASSERT_TRUE(base::test::RunUntil([&]() { return results_.size() >= 2u; }));

  // Exactly 2 results, and both are the "nws" fake's, in the order asked.
  ASSERT_EQ(results_.size(), 2u);
  EXPECT_EQ(results_[0], nws_chicago);
  EXPECT_EQ(results_[1], nws_los_angeles);

  // Only the named provider was asked.
  EXPECT_EQ(nws->current_call_count(), 1);
  EXPECT_EQ(open_meteo->current_call_count(), 0);
}

TEST_F(DashboardServiceTest, UnknownProviderIsRejectedWithOneError) {
  // Arrange: the fake factory knows only "open-meteo".
  FakeWeatherProvider* open_meteo = AddFakeProvider("open-meteo");

  // Asked twice. The second ask catches a service that stored the factory's
  // "no such provider" answer and then tried to use it.
  for (int ask = 1; ask <= 2; ++ask) {
    SCOPED_TRACE(testing::Message() << "ask " << ask);

    // Act: fetch chicago and los_angeles from "nws".
    auto status =
        service_impl_->FetchWeather("nws",
                                    {WeatherLocation{.city_id = "chicago"},
                                     WeatherLocation{.city_id = "los_angeles"}},
                                    FetchOptions{}, Collector());

    // Assert: the call itself returned ONE error. It says "unknown provider",
    // it is not retryable, and the network facts are empty.
    ASSERT_FALSE(status.has_value());
    const WeatherError& error = status.error();
    EXPECT_EQ(error.code, WeatherErrorCode::kUnknownProvider);
    EXPECT_FALSE(IsRetryable(error));
    EXPECT_FALSE(error.http_status.has_value());
    EXPECT_FALSE(error.chromium_net_error_code.has_value());
    EXPECT_FALSE(error.retry_after.has_value());

    // Kept on purpose: this checks that NOTHING arrives, so there is no
    // condition to wait for. Flushing the queue is enough.
    task_environment_.RunUntilIdle();
    EXPECT_TRUE(results_.empty());
  }

  // The provider that does exist was never asked.
  EXPECT_EQ(open_meteo->current_call_count(), 0);
}

TEST_F(DashboardServiceTest, ProvidersAreBuiltOnceAndReused) {
  // Arrange: one fake "open-meteo", scripted with a different chicago result
  // for its first and its second call.
  FakeWeatherProvider* open_meteo = AddFakeProvider("open-meteo");
  const LocationResult first = MakeResult("chicago", 1.0);
  const LocationResult second = MakeResult("chicago", 2.0);
  open_meteo->SetResult(1, "chicago", first);
  open_meteo->SetResult(2, "chicago", second);

  // Act: first fetch. The service asks the factory to build the provider.
  auto status = service_impl_->FetchWeather(
      "open-meteo", {WeatherLocation{.city_id = "chicago"}}, FetchOptions{},
      Collector());
  ASSERT_TRUE(status.has_value());
  ASSERT_TRUE(base::test::RunUntil([&]() { return results_.size() >= 1u; }));
  ASSERT_EQ(results_.size(), 1u);
  EXPECT_EQ(results_[0], first);

  // Act: second fetch. The service must reuse the provider it kept. If it
  // asked the factory again, the fake factory would stop the test here
  // ("Provider already handed out").
  status = service_impl_->FetchWeather("open-meteo",
                                       {WeatherLocation{.city_id = "chicago"}},
                                       FetchOptions{}, Collector());
  ASSERT_TRUE(status.has_value());
  ASSERT_TRUE(base::test::RunUntil([&]() { return results_.size() >= 2u; }));
  ASSERT_EQ(results_.size(), 2u);
  EXPECT_EQ(results_[1], second);

  // Assert: the same provider object answered both calls.
  EXPECT_EQ(open_meteo->current_call_count(), 2);
}

}  // namespace dashboard
