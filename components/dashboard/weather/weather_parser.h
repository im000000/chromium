// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_WEATHER_WEATHER_PARSER_H_
#define COMPONENTS_DASHBOARD_WEATHER_WEATHER_PARSER_H_

#include <string_view>

#include "components/dashboard/weather/weather_types.h"

namespace dashboard {

// weather_parser.h  -  pure: no clock, no network, no memory
class WeatherParser {
 public:
  WeatherParser() = default;
  virtual ~WeatherParser() = default;

  virtual ParsedBatch Parse(std::string_view body,
                            std::size_t expected_count) const = 0;
};

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_WEATHER_WEATHER_PARSER_H_
