// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_WEATHER_WEATHER_HTTP_FETCHER_H_
#define COMPONENTS_DASHBOARD_WEATHER_WEATHER_HTTP_FETCHER_H_

#include "base/functional/callback.h"
#include "base/types/expected.h"
#include "components/dashboard/weather/weather_error.h"
#include "url/gurl.h"

namespace dashboard {

// weather_http_fetcher.h  -  always async; no callback after destruction
class WeatherHttpFetcher {
 public:
  WeatherHttpFetcher() = default;
  virtual ~WeatherHttpFetcher() = default;
  using WeatherResponseCallback =
      base::OnceCallback<void(base::expected<HttpResponse, WeatherError>)>;
  virtual void Fetch(const GURL& url,
                     WeatherResponseCallback on_weather_response) = 0;
};

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_WEATHER_WEATHER_HTTP_FETCHER_H_
