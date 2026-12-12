// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather/weather_types.h"

#include <atomic>
#include <cstdint>
#include <string>

#include "base/notreached.h"
#include "base/strings/string_number_conversions.h"
#include "base/time/time.h"

namespace dashboard {

FetchOutcome ClassifyOutcome(const FetchResult& r) {
  if (r.net_error != net::OK) {
    switch (r.net_error) {
      case net::ERR_TIMED_OUT:
      case net::ERR_CONNECTION_TIMED_OUT:
        return FetchOutcome::kTimeout;
      case net::ERR_INSUFFICIENT_RESOURCES:
        return FetchOutcome::kTooLarge;
      case net::ERR_INVALID_ARGUMENT:
      case net::ERR_INVALID_URL:
        return FetchOutcome::kInvalidUrl;
      default:
        return FetchOutcome::kNetworkFailure;
    }
  }

  const int s = r.status_code;
  if (s == 429) {
    return FetchOutcome::kRateLimited;
  }
  if (s == 304) {
    return FetchOutcome::kClientError;
  }
  if (s >= 500) {
    return FetchOutcome::kServerError;
  }
  if (s >= 400) {
    return FetchOutcome::kClientError;
  }
  if (s >= 200 && s < 300) {
    return FetchOutcome::kSuccess;
  }
  return FetchOutcome::kClientError;
}

const char* FetchOutcomeToString(FetchOutcome o) {
  switch (o) {
    case FetchOutcome::kSuccess:
      return "kSuccess";
    case FetchOutcome::kClientError:
      return "kClientError";
    case FetchOutcome::kServerError:
      return "kServerError";
    case FetchOutcome::kRateLimited:
      return "kRateLimited";
    case FetchOutcome::kNetworkFailure:
      return "kNetworkFailure";
    case FetchOutcome::kTimeout:
      return "kTimeout";
    case FetchOutcome::kTooLarge:
      return "kTooLarge";
    case FetchOutcome::kInvalidUrl:
      return "kInvalidUrl";
  }
  NOTREACHED();
}

std::string NextRequestId() {
  static std::atomic<uint64_t> counter{0};

  const int64_t us =
      base::Time::Now().ToDeltaSinceWindowsEpoch().InMicroseconds();

  return base::NumberToString(us) + "-" +
         base::NumberToString(counter.fetch_add(1, std::memory_order_relaxed));
}

}  // namespace dashboard
