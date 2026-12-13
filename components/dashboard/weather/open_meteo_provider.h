// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_WEATHER_OPEN_METEO_PROVIDER_H_
#define COMPONENTS_DASHBOARD_WEATHER_OPEN_METEO_PROVIDER_H_

#include <map>
#include <memory>
#include <set>
#include <string>
#include <vector>

#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "components/dashboard/dashboard_export.h"
#include "components/dashboard/weather/weather_http_factory.h"
#include "components/dashboard/weather/weather_http_fetcher.h"
#include "components/dashboard/weather/weather_parser.h"
#include "components/dashboard/weather/weather_provider.h"
#include "components/dashboard/weather/weather_types.h"

namespace dashboard {

struct InFlightFetch {
  std::string requestId;
  int nChunks;
  int nChunksReceived{0};
  WeatherRequestInfo rqstInfo;
  std::vector<WeatherLocation> locations;
  std::map<int, std::unique_ptr<WeatherHttpFetcher>> fetcher;
};
class DASHBOARD_EXPORT OpenMeteoProvider : public WeatherProvider {
 public:
  explicit OpenMeteoProvider(
      ProviderInfo info,
      raw_ptr<WeatherHttpFactory>
          weather_request_factory,  // called once per chunk
      std::unique_ptr<WeatherParser> parser);

  ~OpenMeteoProvider() override;

  const ProviderInfo& info() const override;
  OpenMeteoProvider(const OpenMeteoProvider&) = delete;
  OpenMeteoProvider& operator=(const OpenMeteoProvider&) = delete;

  void Fetch(std::vector<WeatherLocation> locations,
             FetchOptions options,
             LocationResultCallback on_location_result) override;

  int current_call_count() const { return current_call_count_; }

  std::string GenerateURLRequest(const std::vector<WeatherLocation>& locations,
                                 size_t start,
                                 size_t stop,
                                 std::vector<std::string>& cities) const;

  void OnWeatherResponse(std::vector<std::string> cities,
                         WeatherRequestInfo rqstInfo,
                         LocationResultCallback on_location_result,
                         base::expected<HttpResponse, WeatherError> result);

 protected:
  void UpdateRequestStatus(const std::string& requestId);

 private:
  ProviderInfo info_;
  std::map<std::string, InFlightFetch> inflight_requests_;
  raw_ptr<WeatherHttpFactory> weather_request_factory_;
  std::unique_ptr<WeatherParser> parser_;
  int current_call_count_ = 0;
  base::WeakPtrFactory<OpenMeteoProvider> weak_ptr_factory_{
      this};  // declare last
};

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_WEATHER_OPEN_METEO_PROVIDER_H_
