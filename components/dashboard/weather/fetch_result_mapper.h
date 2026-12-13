// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_WEATHER_FETCH_RESULT_MAPPER_H_
#define COMPONENTS_DASHBOARD_WEATHER_FETCH_RESULT_MAPPER_H_

#include "base/types/expected.h"
#include "components/dashboard/dashboard_export.h"
#include "components/dashboard/weather/weather_types.h"

namespace dashboard {

// Turns what the fetcher observed (a FetchResult) into the shape the rest of
// the weather code uses: an HttpResponse on success, a WeatherError otherwise.
// A pure function: no network, no state.
DASHBOARD_EXPORT base::expected<HttpResponse, WeatherError> ToWeatherResult(
    const FetchResult& result);

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_WEATHER_FETCH_RESULT_MAPPER_H_
