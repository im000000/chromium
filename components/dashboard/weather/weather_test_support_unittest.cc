// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather/weather_test_support.h"

#include <memory>

#include "base/test/bind.h"
#include "base/test/run_until.h"
#include "base/test/task_environment.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace dashboard {

class FakeWeatherProviderTest : public testing::Test {
 public:
  FakeWeatherProviderTest() = default;
  ~FakeWeatherProviderTest() override = default;

  FakeWeatherProviderTest(const FakeWeatherProviderTest&) = delete;
  FakeWeatherProviderTest& operator=(const FakeWeatherProviderTest&) = delete;

  void SetUp() override {
    chicago_weather_ = {
        .city_id = "chicago",
        .result = FetchedWeather{
            .reading = WeatherReading{.temperature_celsius = 20.0,
                                      .condition = WeatherCondition::kClear,
                                      .is_daytime = true},
            .fetched_at = base::Time::Now()}};
    boston_weather_ = {
        .city_id = "boston",
        .result = FetchedWeather{
            .reading = WeatherReading{.temperature_celsius = 20.0,
                                      .condition = WeatherCondition::kClear,
                                      .is_daytime = true},
            .fetched_at = base::Time::Now()}};
  }

 protected:
  base::test::TaskEnvironment task_environment_;
  LocationResult chicago_weather_;
  LocationResult boston_weather_;
};

TEST_F(FakeWeatherProviderTest, NeverDeliversInsideFetch) {
  ProviderInfo info = {.id = "fake", .max_cities = 10};
  FakeWeatherProvider provider(info);

  int call_count = 0;
  LocationResult last_location;

  provider.SetResult(1, "chicago", chicago_weather_);
  provider.SetResult(1, "boston", boston_weather_);

  provider.HoldResult(1, "boston");
  provider.Fetch({WeatherLocation{.city_id = "chicago"},
                  WeatherLocation{.city_id = "boston"}},
                 FetchOptions{},
                 base::BindLambdaForTesting([&](LocationResult result) {
                   call_count++;
                   last_location = result;
                 }));

  EXPECT_EQ(0, call_count);
  ASSERT_TRUE(base::test::RunUntil([&]() { return call_count >= 1; }));

  EXPECT_EQ(1, call_count);
  EXPECT_EQ(last_location, chicago_weather_);
}
TEST_F(FakeWeatherProviderTest, HeldResultsAreDeliveredAfterRelease) {
  ProviderInfo info = {.id = "fake", .max_cities = 10};
  FakeWeatherProvider provider(info);

  int call_count = 0;
  LocationResult last_location;

  provider.SetResult(1, "chicago", chicago_weather_);
  provider.SetResult(1, "boston", boston_weather_);

  provider.HoldResult(1, "boston");
  provider.HoldResult(1, "chicago");

  provider.Fetch({WeatherLocation{.city_id = "chicago"},
                  WeatherLocation{.city_id = "boston"}},
                 FetchOptions{},
                 base::BindLambdaForTesting([&](LocationResult result) {
                   call_count++;
                   last_location = result;
                 }));

  // Kept on purpose: this checks that NOTHING arrives while every result is
  // held, so there is no condition to wait for. Flushing the queue is enough.
  task_environment_.RunUntilIdle();
  EXPECT_EQ(0, call_count);

  provider.Release(1, "chicago");
  ASSERT_TRUE(base::test::RunUntil([&]() { return call_count >= 1; }));

  EXPECT_EQ(1, call_count);
  EXPECT_EQ(last_location, chicago_weather_);
}
TEST_F(FakeWeatherProviderTest, HeldResultsAreDeliveredAfterAllReleased) {
  ProviderInfo info = {.id = "fake", .max_cities = 1};
  FakeWeatherProvider provider(info);

  int call_count = 0;
  LocationResult last_location;

  provider.SetResult(1, "chicago", chicago_weather_);
  provider.SetResult(1, "boston", boston_weather_);

  provider.HoldResult(1, "boston");
  provider.HoldResult(1, "chicago");

  provider.Fetch({WeatherLocation{.city_id = "chicago"},
                  WeatherLocation{.city_id = "boston"}},
                 FetchOptions{},
                 base::BindLambdaForTesting([&](LocationResult result) {
                   call_count++;
                   last_location = result;
                 }));

  // Kept on purpose: this checks that NOTHING arrives while every result is
  // held, so there is no condition to wait for. Flushing the queue is enough.
  task_environment_.RunUntilIdle();
  EXPECT_EQ(0, call_count);

  provider.ReleaseAll();
  ASSERT_TRUE(base::test::RunUntil([&]() { return call_count >= 2; }));

  EXPECT_EQ(2, call_count);
}
TEST(FakeWeatherProviderFactoryTest, UnknownIdReturnsNull) {
  FakeWeatherProviderFactory factory;
  factory.AddProvider(std::make_unique<FakeWeatherProvider>(
      ProviderInfo{.id = "fake", .max_cities = 10}));

  EXPECT_EQ(nullptr, factory.Create("nobody-added-this"));
}

TEST(FakeWeatherProviderFactoryTest, KnownIdHandsOutTheAddedProvider) {
  FakeWeatherProviderFactory factory;
  auto provider = std::make_unique<FakeWeatherProvider>(
      ProviderInfo{.id = "fake", .max_cities = 10});
  WeatherProvider* added = provider.get();
  factory.AddProvider(std::move(provider));

  std::unique_ptr<WeatherProvider> created = factory.Create("fake");

  // The very same object the test added, not a new one.
  EXPECT_EQ(added, created.get());
  EXPECT_EQ("fake", created->info().id);
}

}  // namespace dashboard
