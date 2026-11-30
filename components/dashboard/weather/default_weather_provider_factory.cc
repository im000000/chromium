// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.
#include "components/dashboard/weather/default_weather_provider_factory.h"

#include <algorithm>
#include <memory>

#include "components/dashboard/weather/open_meteo_parser.h"
#include "components/dashboard/weather/open_meteo_provider.h"
#include "components/dashboard/weather/weather_config.h"
#include "components/dashboard/weather/weather_http_factory.h"

namespace dashboard {

DefaultWeatherProviderFactory::DefaultWeatherProviderFactory(
    scoped_refptr<network::SharedURLLoaderFactory> url_loader_factory)
    : http_factory_(
          std::make_unique<WeatherHttpFactory>(std::move(url_loader_factory))) {
}

DefaultWeatherProviderFactory::~DefaultWeatherProviderFactory() = default;

std::unique_ptr<WeatherProvider> DefaultWeatherProviderFactory::Create(
    std::string_view provider_id) {
  auto it = std::find_if(
      kWeatherProvidersConfig.begin(), kWeatherProvidersConfig.end(),
      [&](const ProviderInfo& config) { return config.id == provider_id; });
  if (it == kWeatherProvidersConfig.end()) {
    return nullptr;  // No such row.
  }
  if (it->id == kOpenMeteoProviderId) {
    return CreateOpenMeteoProvider(*it);
  }
  return nullptr;  // The row exists, but no provider class is built for it.
}

std::unique_ptr<WeatherProvider>
DefaultWeatherProviderFactory::CreateOpenMeteoProvider(
    const ProviderInfo& row) {
  return std::make_unique<OpenMeteoProvider>(
      row, http_factory_.get(), std::make_unique<OpenMeteoParser>());
}

}  // namespace dashboard
