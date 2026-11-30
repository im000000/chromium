// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_DASHBOARD_SERVICE_H_
#define COMPONENTS_DASHBOARD_DASHBOARD_SERVICE_H_

#include <map>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

#include "base/check.h"
#include "base/functional/callback.h"
#include "base/types/expected.h"
#include "components/dashboard/dashboard_export.h"
#include "components/dashboard/weather/weather_provider.h"
#include "components/dashboard/weather/weather_provider_factory.h"
#include "components/dashboard/weather/weather_types.h"
#include "components/keyed_service/core/keyed_service.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"

namespace dashboard {

struct DASHBOARD_EXPORT DashboardServiceParams {
  std::string channel_name;
  scoped_refptr<network::SharedURLLoaderFactory> url_loader_factory;
};

// `KeyedService` for managing the state related to the dashboard feature.
// This includes system information and weather data.
class DASHBOARD_EXPORT DashboardService : public KeyedService {
 public:
  explicit DashboardService(DashboardServiceParams params);
  ~DashboardService() override;

  const std::string& channel_name() const { return channel_name_; }

  base::expected<void, WeatherError> FetchWeather(
      std::string_view provider_id,
      std::vector<WeatherLocation> locations,
      FetchOptions options,
      WeatherProvider::LocationResultCallback on_location_result);

  void SetWeatherProviderFactoryForTesting(
      std::unique_ptr<WeatherProviderFactory> factory) {
    CHECK(weather_providers_.empty())
        << "Cannot set factory after providers have been created.";
    provider_factory_ = std::move(factory);
  }

 private:
  std::string channel_name_;

  // Order matters: `provider_factory_` must be declared before
  // `weather_providers_`. Members are destroyed in reverse order, and each
  // provider points into the factory that built it, so the providers must be
  // destroyed first.
  std::unique_ptr<WeatherProviderFactory> provider_factory_;
  std::map<std::string, std::unique_ptr<WeatherProvider>> weather_providers_;
};

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_DASHBOARD_SERVICE_H_
