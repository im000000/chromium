// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather/weather_config.h"

#include <set>
#include <string>
#include <string_view>

#include "components/dashboard/weather/weather_types.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace dashboard {

TEST(WeatherConfigTest, EveryCityCoordinateIsInRange) {
  auto check_coordinate = [](const City& city) {
    EXPECT_GE(city.latitude, -90.0);
    EXPECT_LE(city.latitude, 90.0);
    EXPECT_GE(city.longitude, -180.0);
    EXPECT_LE(city.longitude, 180.0);
  };

  for (const auto& provider : kWeatherProvidersConfig) {
    for (const auto& city : provider.cities) {
      SCOPED_TRACE(std::string(provider.id) + " / " + std::string(city.id));
      check_coordinate(city);
    }
  }
}

TEST(WeatherConfigTest, CityIdsAreUniqueWithinAProvider) {
  for (const auto& provider : kWeatherProvidersConfig) {
    std::set<std::string_view> ids;
    for (const auto& city : provider.cities) {
      SCOPED_TRACE(std::string(provider.id) + " / " + std::string(city.id));
      EXPECT_TRUE(ids.insert(city.id).second) << "duplicate city id";
    }
  }
}

TEST(WeatherConfigTest, ProviderIdsAreUnique) {
  std::set<std::string_view> ids;
  for (const auto& provider : kWeatherProvidersConfig) {
    SCOPED_TRACE(std::string(provider.id));
    EXPECT_TRUE(ids.insert(provider.id).second) << "duplicate provider id";
  }
}

TEST(WeatherConfigTest, EveryProviderHasNameAndAttribution) {
  for (const auto& provider : kWeatherProvidersConfig) {
    SCOPED_TRACE(std::string(provider.id));
    EXPECT_FALSE(provider.display_name.empty());
    EXPECT_FALSE(provider.attribution_url.empty());
    EXPECT_TRUE(provider.attribution_url.starts_with("https://"));
  }
}

TEST(WeatherConfigTest, EveryProviderHasAtLeastOneCity) {
  for (const auto& provider : kWeatherProvidersConfig) {
    SCOPED_TRACE(std::string(provider.id));
    EXPECT_FALSE(provider.cities.empty());
  }
}

}  // namespace dashboard
