// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather/weather_error.h"

namespace dashboard {

// Returns true if the error is retryable.
bool IsRetryable(const WeatherError& error) {
  switch (error.code) {
    case WeatherErrorCode::kRateLimited:
    case WeatherErrorCode::kServerError:
    case WeatherErrorCode::kTimeout:
    case WeatherErrorCode::kNetworkFailure:
      return true;
    case WeatherErrorCode::kClientError:
    case WeatherErrorCode::kTooLarge:
    case WeatherErrorCode::kBadResponse:
    case WeatherErrorCode::kNoCoverage:
    case WeatherErrorCode::kCancelled:
    case WeatherErrorCode::kUnknownProvider:
      return false;
  }
}

}  // namespace dashboard
