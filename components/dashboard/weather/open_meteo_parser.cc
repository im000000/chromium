// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather/open_meteo_parser.h"

#include <cstddef>
#include <optional>
#include <string_view>

#include "base/json/json_reader.h"
#include "base/values.h"

namespace dashboard {

namespace {

// Returns nullopt if `body` is not valid JSON. Strict (RFC) parsing on
// purpose: the bytes come from the network, so accept as little as possible.
std::optional<base::Value> ReadJsonBody(std::string_view body) {
  return base::JSONReader::Read(body, base::JSON_PARSE_RFC);
}

// The error for "the reply was not usable". Named so the code is explicit.
WeatherError MakeBadResponse() {
  WeatherError error;
  error.code = WeatherErrorCode::kBadResponse;
  return error;
}

}  // namespace

OpenMeteoParser::OpenMeteoParser() = default;

OpenMeteoParser::~OpenMeteoParser() = default;

ParsedBatch OpenMeteoParser::Parse(std::string_view body,
                                   std::size_t expected_count) const {
  const WeatherError bad_response = MakeBadResponse();

  std::optional<base::Value> root = ReadJsonBody(body);
  if (!root) {
    return base::unexpected(bad_response);
  }

  if (root->GetIfDict() && root->GetDict().contains("error")) {
    return base::unexpected(bad_response);
  }

  ParsedBatch batch;
  batch->reserve(expected_count);

  if (root->is_dict()) {
    if (expected_count != 1) {
      return base::unexpected(bad_response);
    }

    batch->emplace_back(ParseOne(root->GetDict()));
    if (!batch->at(0).has_value()) {
      return base::unexpected(bad_response);
    }

  } else {
    if (!root->is_list()) {
      return base::unexpected(bad_response);
    }

    const base::ListValue& list = root->GetList();
    if (list.size() != expected_count) {
      return base::unexpected(bad_response);
    }

    for (const auto& item : list) {
      batch->emplace_back(item.is_dict() ? ParseOne(item.GetDict())
                                         : base::unexpected(bad_response));
    }
  }
  return batch;
}

WeatherCondition OpenMeteoParser::MapWmoCode(int wmo) {
  switch (wmo) {
    case 0:
    case 1:
      return WeatherCondition::kClear;
    case 2:
      return WeatherCondition::kPartlyCloudy;
    case 3:
      return WeatherCondition::kCloudy;
    case 45:
    case 48:
      return WeatherCondition::kFog;
    case 51:
    case 53:
    case 55:
      return WeatherCondition::kDrizzle;
    case 56:
    case 57:
    case 66:
    case 67:
      return WeatherCondition::kSleet;
    case 61:
    case 63:
    case 65:
    case 80:
    case 81:
    case 82:
      return WeatherCondition::kRain;
    case 71:
    case 73:
    case 75:
    case 77:
    case 85:
    case 86:
      return WeatherCondition::kSnow;
    case 95:
    case 96:
    case 99:
      return WeatherCondition::kThunderstorm;
    default:
      return WeatherCondition::kUnknown;  // Not listed, or undocumented.
  }
}

base::expected<WeatherReading, WeatherError> OpenMeteoParser::ParseOne(
    const base::DictValue& dict) const {
  const WeatherError bad_response = MakeBadResponse();

  // Walk to "current"
  const base::DictValue* current = dict.FindDict("current");
  if (!current) {
    return base::unexpected(bad_response);
  }

  WeatherReading r;

  // temperature_2m - required
  std::optional<double> temp = current->FindDouble("temperature_2m");
  if (!temp) {
    return base::unexpected(bad_response);
  }
  r.temperature_celsius = *temp;

  // weather_code - optional: absent or not an integer means kUnknown.
  std::optional<int> code = current->FindInt("weather_code");
  if (code) {
    r.condition = MapWmoCode(*code);
  } else {
    r.condition = WeatherCondition::kUnknown;
  }

  // is_day - optional, default true
  std::optional<int> is_day = current->FindInt("is_day");
  if (is_day) {
    r.is_daytime = (*is_day != 0);
  }

  // wind_speed_10m - optional
  std::optional<double> wind = current->FindDouble("wind_speed_10m");
  if (wind) {
    r.wind_speed_kmh = *wind;
  }

  return r;
}

}  // namespace dashboard
