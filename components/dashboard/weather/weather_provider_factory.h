// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_WEATHER_WEATHER_PROVIDER_FACTORY_H_
#define COMPONENTS_DASHBOARD_WEATHER_WEATHER_PROVIDER_FACTORY_H_

#include <map>
#include <memory>
#include <string>
#include <string_view>

#include "components/dashboard/weather/weather_provider.h"

namespace dashboard {
// weather_provider_factory.h  -  unknown id gives nullptr
class WeatherProviderFactory {
 public:
  WeatherProviderFactory() = default;
  virtual ~WeatherProviderFactory() = default;
  virtual std::unique_ptr<WeatherProvider> Create(
      std::string_view provider_id) = 0;
};

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_WEATHER_WEATHER_PROVIDER_FACTORY_H_
