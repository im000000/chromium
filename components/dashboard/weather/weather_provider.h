// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_WEATHER_WEATHER_PROVIDER_H_
#define COMPONENTS_DASHBOARD_WEATHER_WEATHER_PROVIDER_H_

#include <vector>

#include "base/functional/callback.h"
#include "components/dashboard/weather/weather_error.h"
#include "components/dashboard/weather/weather_types.h"

namespace dashboard {

// weather_provider.h  -  exactly one result per city; never called inside Fetch
class WeatherProvider {
 public:
  WeatherProvider() = default;
  virtual ~WeatherProvider() = default;

  using LocationResultCallback = base::RepeatingCallback<void(LocationResult)>;
  virtual const ProviderInfo& info() const = 0;
  virtual void Fetch(std::vector<WeatherLocation> locations,
                     FetchOptions options,
                     LocationResultCallback on_location_result) = 0;
};
}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_WEATHER_WEATHER_PROVIDER_H_
