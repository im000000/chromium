// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_WEATHER_OPEN_METEO_PARSER_H_
#define COMPONENTS_DASHBOARD_WEATHER_OPEN_METEO_PARSER_H_

#include <cstddef>
#include <string_view>

#include "base/values.h"
#include "components/dashboard/dashboard_export.h"
#include "components/dashboard/weather/weather_parser.h"
#include "components/dashboard/weather/weather_types.h"

namespace dashboard {

class DASHBOARD_EXPORT OpenMeteoParser : public WeatherParser {
 public:
  OpenMeteoParser();
  ~OpenMeteoParser() override;

  ParsedBatch Parse(std::string_view body,
                    std::size_t expected_count) const override;

  // WMO weather codes -> our enum. Provider-specific, so it lives here.
  static WeatherCondition MapWmoCode(int wmo);

 private:
  // Parses one city object into a WeatherReading.
  // Returns kBadResponse if a REQUIRED field is missing or the wrong type.
  base::expected<WeatherReading, WeatherError> ParseOne(
      const base::DictValue& dict) const;
};

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_WEATHER_OPEN_METEO_PARSER_H_
