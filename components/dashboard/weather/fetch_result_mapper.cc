// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather/fetch_result_mapper.h"

#include "net/base/net_errors.h"

namespace dashboard {

namespace {

// A 3xx or 304 reply cannot be used as weather data. The fetcher's classifier
// calls these kClientError, so they are corrected here, where the status
// number is visible.
bool IsRedirectStatus(int status_code) {
  return status_code >= 300 && status_code < 400;
}

WeatherErrorCode ErrorCodeFor(const FetchResult& result) {
  switch (result.outcome) {
    case FetchOutcome::kClientError:
      return IsRedirectStatus(result.status_code)
                 ? WeatherErrorCode::kBadResponse
                 : WeatherErrorCode::kClientError;
    case FetchOutcome::kServerError:
      return WeatherErrorCode::kServerError;
    case FetchOutcome::kRateLimited:
      return WeatherErrorCode::kRateLimited;
    case FetchOutcome::kTimeout:
      return WeatherErrorCode::kTimeout;
    case FetchOutcome::kTooLarge:
      return WeatherErrorCode::kTooLarge;
    case FetchOutcome::kNetworkFailure:
    case FetchOutcome::kInvalidUrl:  // WeatherErrorCode has no invalid-URL
                                     // value.
    case FetchOutcome::kSuccess:     // Not reached: success is handled first.
      return WeatherErrorCode::kNetworkFailure;
  }
  return WeatherErrorCode::kNetworkFailure;
}

}  // namespace

base::expected<HttpResponse, WeatherError> ToWeatherResult(
    const FetchResult& result) {
  if (result.outcome == FetchOutcome::kSuccess) {
    HttpResponse response;
    response.body = result.body;
    response.max_age = result.max_age;
    return response;
  }

  WeatherError error;
  error.code = ErrorCodeFor(result);
  // Set only what is true: a status only if a reply happened, a net error code
  // only if the network itself failed.
  if (result.status_code != 0) {
    error.http_status = result.status_code;
  }
  if (result.net_error != net::OK) {
    error.chromium_net_error_code = result.net_error;
  }
  error.retry_after = result.retry_after;
  return base::unexpected(error);
}

}  // namespace dashboard
