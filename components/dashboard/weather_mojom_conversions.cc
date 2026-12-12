// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather_mojom_conversions.h"

#include "base/i18n/time_formatting.h"
#include "components/dashboard/weather/weather_error.h"

namespace dashboard {

namespace {

// One case per name and no default: a name added to WeatherCondition with no
// case here stops the build.
mojom::WeatherCondition ToMojoCondition(WeatherCondition condition) {
  switch (condition) {
    case WeatherCondition::kClear:
      return mojom::WeatherCondition::kClear;
    case WeatherCondition::kPartlyCloudy:
      return mojom::WeatherCondition::kPartlyCloudy;
    case WeatherCondition::kCloudy:
      return mojom::WeatherCondition::kCloudy;
    case WeatherCondition::kFog:
      return mojom::WeatherCondition::kFog;
    case WeatherCondition::kHaze:
      return mojom::WeatherCondition::kHaze;
    case WeatherCondition::kDrizzle:
      return mojom::WeatherCondition::kDrizzle;
    case WeatherCondition::kRain:
      return mojom::WeatherCondition::kRain;
    case WeatherCondition::kSleet:
      return mojom::WeatherCondition::kSleet;
    case WeatherCondition::kSnow:
      return mojom::WeatherCondition::kSnow;
    case WeatherCondition::kThunderstorm:
      return mojom::WeatherCondition::kThunderstorm;
    case WeatherCondition::kUnknown:
      return mojom::WeatherCondition::kUnknown;
  }
}

mojom::FetchedWeatherPtr ToMojoWeather(const FetchedWeather& weather) {
  auto mojom_weather = mojom::FetchedWeather::New();
  mojom_weather->reading = mojom::WeatherReading::New();
  mojom_weather->reading->temperature_celsius =
      weather.reading.temperature_celsius;
  mojom_weather->reading->condition =
      ToMojoCondition(weather.reading.condition);
  mojom_weather->reading->is_daytime = weather.reading.is_daytime;
  mojom_weather->reading->wind_speed_kmh = weather.reading.wind_speed_kmh;
  mojom_weather->fetched_at = base::TimeFormatAsIso8601(weather.fetched_at);
  return mojom_weather;
}

// One case per name and no default: a name added to WeatherErrorCode with no
// case here stops the build.
mojom::WeatherErrorCode ToMojoErrorCode(WeatherErrorCode code) {
  switch (code) {
    case WeatherErrorCode::kNetworkFailure:
      return mojom::WeatherErrorCode::kNetworkFailure;
    case WeatherErrorCode::kTimeout:
      return mojom::WeatherErrorCode::kTimeout;
    case WeatherErrorCode::kServerError:
      return mojom::WeatherErrorCode::kServerError;
    case WeatherErrorCode::kRateLimited:
      return mojom::WeatherErrorCode::kRateLimited;
    case WeatherErrorCode::kClientError:
      return mojom::WeatherErrorCode::kClientError;
    case WeatherErrorCode::kTooLarge:
      return mojom::WeatherErrorCode::kTooLarge;
    case WeatherErrorCode::kBadResponse:
      return mojom::WeatherErrorCode::kBadResponse;
    case WeatherErrorCode::kNoCoverage:
      return mojom::WeatherErrorCode::kNoCoverage;
    case WeatherErrorCode::kCancelled:
      return mojom::WeatherErrorCode::kCancelled;
    case WeatherErrorCode::kUnknownProvider:
      return mojom::WeatherErrorCode::kUnknownProvider;
  }
}

mojom::WeatherErrorPtr ToMojoWeatherError(const WeatherError& error) {
  auto mojom_error = mojom::WeatherError::New();
  mojom_error->code = ToMojoErrorCode(error.code);
  mojom_error->retryable = IsRetryable(error);
  return mojom_error;
}

}  // namespace

WeatherLocation FromMojom(const mojom::WeatherLocation& location) {
  WeatherLocation result;
  result.city_id = location.city_id;
  result.latitude = location.latitude;
  result.longitude = location.longitude;
  return result;
}

FetchOptions FromMojom(const mojom::FetchOptions& options) {
  FetchOptions result;
  result.force_refresh = options.force_refresh;
  return result;
}

mojom::LocationResultPtr ToMojom(const LocationResult& location) {
  auto mojom_location = mojom::LocationResult::New();
  mojom_location->city_id = location.city_id;

  if (location.result.has_value()) {
    const FetchedWeather& weather = location.result.value();
    mojom_location->result =
        mojom::LocationOutcome::NewWeather(ToMojoWeather(weather));
  } else {
    const WeatherError& error = location.result.error();
    mojom_location->result =
        mojom::LocationOutcome::NewError(ToMojoWeatherError(error));
  }

  return mojom_location;
}

}  // namespace dashboard
