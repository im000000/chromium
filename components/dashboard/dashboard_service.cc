// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/dashboard_service.h"

#include "components/dashboard/weather/default_weather_provider_factory.h"

namespace dashboard {

DashboardService::DashboardService(DashboardServiceParams params)
    : channel_name_(std::move(params.channel_name)),
      provider_factory_(std::make_unique<DefaultWeatherProviderFactory>(
          std::move(params.url_loader_factory))) {}

DashboardService::~DashboardService() = default;

base::expected<void, WeatherError> DashboardService::FetchWeather(
    std::string_view provider_id,
    std::vector<WeatherLocation> locations,
    FetchOptions options,
    WeatherProvider::LocationResultCallback on_location_result) {
  // Built once: used to search, then moved into the map if an entry is added.
  std::string key(provider_id);
  auto it = weather_providers_.find(key);
  if (it == weather_providers_.end()) {
    auto provider = provider_factory_->Create(provider_id);
    if (!provider) {
      WeatherError error;
      error.code = WeatherErrorCode::kUnknownProvider;
      return base::unexpected(error);
    }
    // emplace returns two things: an iterator to the entry, and whether
    // it was inserted (always true here: the id was not in the map).
    // Keep the iterator: no second search.
    auto [entry, inserted] =
        weather_providers_.emplace(std::move(key), std::move(provider));
    it = entry;
  }
  it->second->Fetch(std::move(locations), std::move(options),
                    std::move(on_location_result));
  return base::ok();
}

}  // namespace dashboard
