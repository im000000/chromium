// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_WEATHER_DEFAULT_WEATHER_PROVIDER_FACTORY_H_
#define COMPONENTS_DASHBOARD_WEATHER_DEFAULT_WEATHER_PROVIDER_FACTORY_H_

#include "components/dashboard/dashboard_export.h"
#include "components/dashboard/weather/weather_http_factory.h"
#include "components/dashboard/weather/weather_provider.h"
#include "components/dashboard/weather/weather_provider_factory.h"
#include "components/dashboard/weather/weather_types.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"

namespace dashboard {
class DASHBOARD_EXPORT DefaultWeatherProviderFactory
    : public WeatherProviderFactory {
 public:
  explicit DefaultWeatherProviderFactory(
      scoped_refptr<network::SharedURLLoaderFactory> url_loader_factory);
  ~DefaultWeatherProviderFactory() override;

  std::unique_ptr<WeatherProvider> Create(
      std::string_view provider_id) override;

 private:
  std::unique_ptr<WeatherProvider> CreateOpenMeteoProvider(
      const ProviderInfo& row);
  std::unique_ptr<WeatherHttpFactory> http_factory_;
};

}  // namespace dashboard
#endif  // COMPONENTS_DASHBOARD_WEATHER_DEFAULT_WEATHER_PROVIDER_FACTORY_H_
