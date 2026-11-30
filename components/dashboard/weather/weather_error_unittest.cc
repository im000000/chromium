// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather/weather_error.h"

#include <algorithm>
#include <array>
#include <string>

#include "base/strings/string_number_conversions.h"
#include "components/dashboard/weather/weather_types.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace dashboard {

// All error codes in declaration order. If a code is added to
// WeatherErrorCode, it must be added here too so IsRetryable() gets tested.
constexpr std::array<WeatherErrorCode, 10> kAllErrorCodes = {
    WeatherErrorCode::kNetworkFailure, WeatherErrorCode::kTimeout,
    WeatherErrorCode::kServerError,    WeatherErrorCode::kRateLimited,
    WeatherErrorCode::kClientError,    WeatherErrorCode::kTooLarge,
    WeatherErrorCode::kBadResponse,    WeatherErrorCode::kNoCoverage,
    WeatherErrorCode::kCancelled,      WeatherErrorCode::kUnknownProvider,
};

// The codes IsRetryable() is expected to call "yes" for.
constexpr std::array<WeatherErrorCode, 4> kRetryableCodes = {
    WeatherErrorCode::kNetworkFailure,
    WeatherErrorCode::kTimeout,
    WeatherErrorCode::kServerError,
    WeatherErrorCode::kRateLimited,
};

class RetryableTest : public ::testing::TestWithParam<WeatherErrorCode> {};

TEST_P(RetryableTest, MatchesTransientSet) {
  const WeatherErrorCode code = GetParam();
  const bool expected =
      std::ranges::find(kRetryableCodes, code) != kRetryableCodes.end();
  EXPECT_EQ(IsRetryable(WeatherError{.code = code}), expected)
      << "code: " << static_cast<int>(code);
}

INSTANTIATE_TEST_SUITE_P(
    WeatherErrorTest,
    RetryableTest,
    ::testing::ValuesIn(kAllErrorCodes),
    [](const ::testing::TestParamInfo<WeatherErrorCode>& info) {
      return base::NumberToString(static_cast<int>(info.param));
    });

}  // namespace dashboard
