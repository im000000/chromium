// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather/open_meteo_provider.h"

#include <numeric>
#include <string>
#include <vector>

#include "base/check_op.h"
#include "base/compiler_specific.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/logging.h"
#include "base/strings/string_number_conversions.h"
namespace dashboard {

OpenMeteoProvider::OpenMeteoProvider(
    ProviderInfo info,
    raw_ptr<WeatherHttpFactory> weather_request_factory,
    std::unique_ptr<WeatherParser> parser)
    : info_{info},
      weather_request_factory_(weather_request_factory),
      parser_(std::move(parser)) {
  CHECK_GT(info_.cities_per_request, 0);
}

OpenMeteoProvider::~OpenMeteoProvider() = default;

const ProviderInfo& OpenMeteoProvider::info() const {
  return info_;
}

void OpenMeteoProvider::Fetch(std::vector<WeatherLocation> locations,
                              FetchOptions options,
                              LocationResultCallback on_location_result) {
  auto [nChunks, remainder] =
      std::div(locations.size(), info_.cities_per_request);
  if (nChunks > 0 && remainder == 0) {
    nChunks -= 1;
  }

  VLOG(1) << "OpenMeteoProvider::Fetch : Info " << info_.display_name
          << " rqst_cap=" << info_.cities_per_request
          << " max=" << info_.max_cities << " nChunks=" << nChunks + 1
          << " locations=" << locations.size() << std::endl;

  if (locations.empty()) {
    LOG(WARNING) << PRETTY_FUNCTION << std::endl
                 << " - Fetch aborted locations empty";
    return;
  }
  auto requestId = NextRequestId();

  WeatherRequestInfo rqstInfo{.requestId = requestId,
                              .callCount = current_call_count_,
                              .chunkNumber = 0,
                              .fetched_at = base::Time::Now()};
  inflight_requests_[requestId].rqstInfo = rqstInfo;
  inflight_requests_[requestId].nChunks = static_cast<int>(nChunks + 1);

  for (size_t i = 0; i <= static_cast<size_t>(nChunks); i++) {
    auto start = i * info_.cities_per_request;
    auto stop =
        std::min(start + info_.cities_per_request - 1, locations.size() - 1);
    std::vector<std::string> cities;

    inflight_requests_[rqstInfo.requestId].fetcher[current_call_count_] =
        weather_request_factory_->Create(info_);
    rqstInfo.callCount = current_call_count_;
    rqstInfo.chunkNumber = i + 1;
    GURL url(std::string(GenerateURLRequest(locations, start, stop, cities)));

    VLOG(1) << "OpenMeteoProvider::Fetch : " << "(idx - nChunks): " << i
            << " - " << nChunks + 1 << " (" << start << "," << stop << ") "
            << url << std::endl;

    inflight_requests_[rqstInfo.requestId].fetcher[current_call_count_]->Fetch(
        url, base::BindOnce(&OpenMeteoProvider::OnWeatherResponse,
                            weak_ptr_factory_.GetWeakPtr(), cities, rqstInfo,
                            on_location_result));
    ++current_call_count_;
  }
}
void OpenMeteoProvider::OnWeatherResponse(
    std::vector<std::string> cities,
    WeatherRequestInfo rqstInfo,
    LocationResultCallback on_location_result,
    base::expected<HttpResponse, WeatherError> result) {
  VLOG(1) << "OnWeatherResponse: cities=" << cities.size()
          << " ok=" << result.has_value();

  if (!inflight_requests_.contains(rqstInfo.requestId)) {
    LOG(WARNING) << PRETTY_FUNCTION << std::endl
                 << info_.id << " - Rcvd expired response for "
                 << rqstInfo.requestId;
    return;
  }

  inflight_requests_[rqstInfo.requestId].nChunksReceived++;

  // Runs on every way out of this function, after the results are delivered:
  // erases the request's entry once its last chunk has been handled.
  // Unretained is safe: the guard lives on this stack frame, inside a member
  // call, so `this` outlives it.
  base::ScopedClosureRunner update_request_status(
      base::BindOnce(&OpenMeteoProvider::UpdateRequestStatus,
                     base::Unretained(this), rqstInfo.requestId));

  if (!result.has_value()) {
    for (size_t i = 0; i < cities.size(); i++) {
      LocationResult data;
      data.city_id = cities[i];
      data.result = base::unexpected(result.error());
      on_location_result.Run(data);
    }
    return;
  }

  auto parsed = parser_->Parse(result->body, cities.size());

  if (!parsed.has_value()) {
    for (size_t i = 0; i < cities.size(); i++) {
      LocationResult data;
      data.city_id = cities[i];
      data.result = base::unexpected(parsed.error());
      on_location_result.Run(data);
    }
    return;
  }

  for (size_t i = 0; i < parsed->size(); i++) {
    LocationResult data;
    data.city_id = cities[i];

    const auto& weatherInfo = (*parsed)[i];
    if (weatherInfo.has_value()) {
      data.result = FetchedWeather{.reading = *weatherInfo,
                                   .fetched_at = rqstInfo.fetched_at,
                                   .max_age = result->max_age};
    } else {
      data.result = base::unexpected(weatherInfo.error());
    }
    on_location_result.Run(data);
  }
}

std::string OpenMeteoProvider::GenerateURLRequest(
    const std::vector<WeatherLocation>& locations,
    size_t start,
    size_t stop,
    std::vector<std::string>& cities) const {
  auto itStart = locations.begin() + start;
  auto itEnd = locations.begin() + stop == locations.end()
                   ? locations.end()
                   : locations.begin() + stop;

  std::string url = std::string(info_.base_url);
  if (!url.ends_with('?')) {
    url += "?";
  }
  for (auto it = itStart; it != locations.end() && it <= itEnd; it++) {
    cities.push_back(it->city_id);
    url += "latitude=" + base::NumberToString(it->latitude) +
           "&longitude=" + base::NumberToString(it->longitude) + "&";
  }

  url += "current=temperature_2m,weather_code,wind_speed_10m,is_day";
  return url;
}

void OpenMeteoProvider::UpdateRequestStatus(const std::string& requestId) {
  auto it = inflight_requests_.find(requestId);
  if (it != inflight_requests_.end()) {
    if (it->second.nChunksReceived >= it->second.nChunks) {
      inflight_requests_.erase(it);
    }
  }
}
}  // namespace dashboard
