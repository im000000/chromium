// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather_mojom_conversions.h"

#include <optional>
#include <string>

#include "base/time/time.h"
#include "base/types/expected.h"
#include "components/dashboard/mojom/dashboard.mojom.h"
#include "components/dashboard/weather/weather_error.h"
#include "components/dashboard/weather/weather_types.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace dashboard {

namespace {

// London on a rainy night with some wind. Every value differs from the
// struct's default, so a field the conversion forgets shows up as a wrong
// value.
LocationResult MakeWeatherResult() {
  return LocationResult{
      .city_id = "london",
      .result = FetchedWeather{
          .reading = WeatherReading{.temperature_celsius = 12.5,
                                    .condition = WeatherCondition::kRain,
                                    .is_daytime = false,
                                    .wind_speed_kmh = 18.0},
          .fetched_at = base::Time::Now()}};
}

// Paris with an error.
LocationResult MakeErrorResult(const WeatherError& error) {
  return LocationResult{.city_id = "paris", .result = base::unexpected(error)};
}

}  // namespace

// Each test calls a function from weather_mojom_conversions.h and looks at
// what comes back. No fixture, no clock, no pipe.

TEST(WeatherMojomConversionsTest, CityWithWeatherConverts) {
  mojom::LocationResultPtr wire = ToMojom(MakeWeatherResult());

  ASSERT_TRUE(wire);
  EXPECT_EQ(wire->city_id, "london");
  ASSERT_TRUE(wire->result);
  ASSERT_TRUE(wire->result->is_weather());

  const mojom::WeatherReadingPtr& reading =
      wire->result->get_weather()->reading;
  ASSERT_TRUE(reading);
  EXPECT_EQ(reading->temperature_celsius, 12.5);
  EXPECT_EQ(reading->condition, mojom::WeatherCondition::kRain);
  EXPECT_FALSE(reading->is_daytime);
  ASSERT_TRUE(reading->wind_speed_kmh.has_value());
  EXPECT_EQ(reading->wind_speed_kmh.value(), 18.0);
}

TEST(WeatherMojomConversionsTest, MissingWindStaysMissing) {
  LocationResult result = MakeWeatherResult();
  result.result->reading.wind_speed_kmh = std::nullopt;

  mojom::LocationResultPtr wire = ToMojom(result);

  ASSERT_TRUE(wire);
  ASSERT_TRUE(wire->result);
  ASSERT_TRUE(wire->result->is_weather());
  // Absent, not 0: a card would show 0 as "wind: 0".
  EXPECT_FALSE(
      wire->result->get_weather()->reading->wind_speed_kmh.has_value());
}

TEST(WeatherMojomConversionsTest, EverySkyConditionMapsToItsTwin) {
  // Written out by hand, one pair per name. The conversion's own list is
  // not reused here, or a slip in it would go unseen.
  struct Pair {
    WeatherCondition from;
    mojom::WeatherCondition to;
  };
  const Pair kPairs[] = {
      {WeatherCondition::kClear, mojom::WeatherCondition::kClear},
      {WeatherCondition::kPartlyCloudy, mojom::WeatherCondition::kPartlyCloudy},
      {WeatherCondition::kCloudy, mojom::WeatherCondition::kCloudy},
      {WeatherCondition::kFog, mojom::WeatherCondition::kFog},
      {WeatherCondition::kHaze, mojom::WeatherCondition::kHaze},
      {WeatherCondition::kDrizzle, mojom::WeatherCondition::kDrizzle},
      {WeatherCondition::kRain, mojom::WeatherCondition::kRain},
      {WeatherCondition::kSleet, mojom::WeatherCondition::kSleet},
      {WeatherCondition::kSnow, mojom::WeatherCondition::kSnow},
      {WeatherCondition::kThunderstorm, mojom::WeatherCondition::kThunderstorm},
      {WeatherCondition::kUnknown, mojom::WeatherCondition::kUnknown},
  };

  for (const Pair& pair : kPairs) {
    SCOPED_TRACE(testing::Message() << "wire condition " << pair.to);
    LocationResult result = MakeWeatherResult();
    result.result->reading.condition = pair.from;

    mojom::LocationResultPtr wire = ToMojom(result);

    ASSERT_TRUE(wire);
    ASSERT_TRUE(wire->result);
    ASSERT_TRUE(wire->result->is_weather());
    EXPECT_EQ(wire->result->get_weather()->reading->condition, pair.to);
  }
}

TEST(WeatherMojomConversionsTest, EveryErrorCodeMapsToItsTwinWithRetryFlag) {
  // Written out by hand, one pair per name.
  struct Pair {
    WeatherErrorCode from;
    mojom::WeatherErrorCode to;
  };
  const Pair kPairs[] = {
      {WeatherErrorCode::kNetworkFailure,
       mojom::WeatherErrorCode::kNetworkFailure},
      {WeatherErrorCode::kTimeout, mojom::WeatherErrorCode::kTimeout},
      {WeatherErrorCode::kServerError, mojom::WeatherErrorCode::kServerError},
      {WeatherErrorCode::kRateLimited, mojom::WeatherErrorCode::kRateLimited},
      {WeatherErrorCode::kClientError, mojom::WeatherErrorCode::kClientError},
      {WeatherErrorCode::kTooLarge, mojom::WeatherErrorCode::kTooLarge},
      {WeatherErrorCode::kBadResponse, mojom::WeatherErrorCode::kBadResponse},
      {WeatherErrorCode::kNoCoverage, mojom::WeatherErrorCode::kNoCoverage},
      {WeatherErrorCode::kCancelled, mojom::WeatherErrorCode::kCancelled},
      {WeatherErrorCode::kUnknownProvider,
       mojom::WeatherErrorCode::kUnknownProvider},
  };

  for (const Pair& pair : kPairs) {
    SCOPED_TRACE(testing::Message() << "wire code " << pair.to);
    WeatherError error{.code = pair.from};
    if (pair.from == WeatherErrorCode::kRateLimited) {
      // The server said when to come back. Neither value is on the wire, and
      // neither decides the retry flag.
      error.http_status = 429;
      error.retry_after = base::Seconds(30);
    }

    mojom::LocationResultPtr wire = ToMojom(MakeErrorResult(error));

    ASSERT_TRUE(wire);
    EXPECT_EQ(wire->city_id, "paris");
    ASSERT_TRUE(wire->result);
    ASSERT_TRUE(wire->result->is_error());
    EXPECT_EQ(wire->result->get_error()->code, pair.to);
    // One function owns the retry rule: IsRetryable().
    EXPECT_EQ(wire->result->get_error()->retryable, IsRetryable(error));
  }
}

TEST(WeatherMojomConversionsTest, FetchTimeBecomesIso8601UtcText) {
  base::Time fetched_at;
  ASSERT_TRUE(base::Time::FromUTCString("14 Nov 2026 09:30:00", &fetched_at));
  LocationResult result = MakeWeatherResult();
  result.result->fetched_at = fetched_at;

  mojom::LocationResultPtr wire = ToMojom(result);

  ASSERT_TRUE(wire);
  ASSERT_TRUE(wire->result);
  ASSERT_TRUE(wire->result->is_weather());
  // Written out by hand on purpose. Working it out with the function the
  // conversion uses would pass even with a wrong form.
  EXPECT_EQ(wire->result->get_weather()->fetched_at,
            "2026-11-14T09:30:00.000Z");
}

TEST(WeatherMojomConversionsTest, PlaceAndOptionsConvertGoingIn) {
  mojom::WeatherLocationPtr wire_place = mojom::WeatherLocation::New();
  wire_place->city_id = "london";
  wire_place->latitude = 51.5074;
  wire_place->longitude = -0.1278;

  WeatherLocation place = FromMojom(*wire_place);

  EXPECT_EQ(place.city_id, "london");
  EXPECT_EQ(place.latitude, 51.5074);
  EXPECT_EQ(place.longitude, -0.1278);

  mojom::FetchOptionsPtr wire_options = mojom::FetchOptions::New();
  wire_options->force_refresh = true;

  FetchOptions options = FromMojom(*wire_options);

  EXPECT_TRUE(options.force_refresh);
}

}  // namespace dashboard
