// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.
#include "components/dashboard/weather_result_batcher.h"

#include <algorithm>

#include "components/dashboard/weather_mojom_conversions.h"

namespace dashboard {

WeatherResultBatcher::WeatherResultBatcher(SendCallback callback)
    : callback_(std::move(callback)) {}

WeatherResultBatcher::~WeatherResultBatcher() = default;

void WeatherResultBatcher::Add(int32_t request_id,
                               const std::string& provider_id,
                               LocationResult result) {
  // start timer if it is not already running.
  if (!timer_.IsRunning()) {
    timer_.Start(FROM_HERE, kWindow, this,
                 &WeatherResultBatcher::SendPendingWeatherData);
  }

  pending_data_[incoming_request_id_].push_back(
      PendingWeatherData{.request_id = request_id,
                         .provider_id = provider_id,
                         .location_data = std::move(result)});
}

void WeatherResultBatcher::SendPendingWeatherData() {
  incoming_request_id_++;

  auto stop_it = pending_data_.lower_bound(incoming_request_id_);

  std::map<std::pair<int32_t, std::string>, std::vector<LocationResult>>
      grouped_results;
  for (auto it = pending_data_.begin(); it != stop_it; ++it) {
    for (const auto& pending : it->second) {
      grouped_results[{pending.request_id, pending.provider_id}].push_back(
          pending.location_data);
    }
  }
  pending_data_.erase(pending_data_.begin(), stop_it);

  std::vector<mojom::WeatherResultGroupPtr> groups;
  for (auto& [key, results] : grouped_results) {
    mojom::WeatherResultGroupPtr group = mojom::WeatherResultGroup::New();
    group->request_id = key.first;
    group->provider_id = key.second;
    for (const auto& result : results) {
      group->results.push_back(ToMojom(result));
    }

    groups.push_back(std::move(group));
  }

  if (!groups.empty()) {
    callback_.Run(std::move(groups));
  }
}

}  // namespace dashboard
