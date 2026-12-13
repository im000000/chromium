// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_WEATHER_WEATHER_ERROR_H_
#define COMPONENTS_DASHBOARD_WEATHER_WEATHER_ERROR_H_

#include "components/dashboard/dashboard_export.h"
#include "components/dashboard/weather/weather_types.h"

namespace dashboard {

// Returns true if the error is retryable.
DASHBOARD_EXPORT bool IsRetryable(const WeatherError& error);

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_WEATHER_WEATHER_ERROR_H_
