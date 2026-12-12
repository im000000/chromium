// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather/fetch_result_mapper.h"

#include <string>

#include "base/strings/string_number_conversions.h"
#include "base/time/time.h"
#include "components/dashboard/weather/weather_types.h"
#include "net/base/net_errors.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace dashboard {

// 29.
// A successful FetchResult becomes an HttpResponse carrying the same body and
// the same max_age.
TEST(FetchResultMapperTest, SuccessMapsToHttpResponse) {
  // Arrange
  FetchResult fetched;
  fetched.net_error = net::OK;
  fetched.status_code = 200;
  fetched.body = R"({"ok":1})";
  fetched.max_age = base::Seconds(600);
  fetched.outcome = FetchOutcome::kSuccess;

  // Act
  base::expected<HttpResponse, WeatherError> mapped = ToWeatherResult(fetched);

  // Assert — the bytes and the freshness time arrive unchanged.
  ASSERT_TRUE(mapped.has_value());
  EXPECT_EQ(mapped->body, R"({"ok":1})");
  ASSERT_TRUE(mapped->max_age.has_value());
  EXPECT_EQ(*mapped->max_age, base::Seconds(600));
}

// 30.
// Table: one row per failing outcome, each maps to its agreed WeatherErrorCode.
TEST(FetchResultMapperTest, EachOutcomeMapsToItsErrorCode) {
  // Arrange
  struct Row {
    FetchOutcome outcome;
    int status_code;  // 0 = no HTTP reply happened
    int net_error;
    WeatherErrorCode expected;
  };
  const Row kRows[] = {
      {FetchOutcome::kClientError, 404, net::OK,
       WeatherErrorCode::kClientError},
      {FetchOutcome::kServerError, 500, net::OK,
       WeatherErrorCode::kServerError},
      {FetchOutcome::kRateLimited, 429, net::OK,
       WeatherErrorCode::kRateLimited},
      {FetchOutcome::kNetworkFailure, 0, net::ERR_CONNECTION_REFUSED,
       WeatherErrorCode::kNetworkFailure},
      {FetchOutcome::kTimeout, 0, net::ERR_TIMED_OUT,
       WeatherErrorCode::kTimeout},
      {FetchOutcome::kTooLarge, 0, net::ERR_INSUFFICIENT_RESOURCES,
       WeatherErrorCode::kTooLarge},
      // There is no invalid-URL code in WeatherErrorCode.
      {FetchOutcome::kInvalidUrl, 0, net::ERR_INVALID_URL,
       WeatherErrorCode::kNetworkFailure},
  };

  for (const Row& row : kRows) {
    // Act
    SCOPED_TRACE(FetchOutcomeToString(row.outcome));  // names the failing row
    FetchResult fetched;
    fetched.outcome = row.outcome;
    fetched.status_code = row.status_code;
    fetched.net_error = row.net_error;
    base::expected<HttpResponse, WeatherError> mapped =
        ToWeatherResult(fetched);

    // Assert
    ASSERT_FALSE(mapped.has_value());
    EXPECT_EQ(mapped.error().code, row.expected);
  }
}

// 31.
// When the server answered, the error keeps the HTTP status and carries the
// Retry-After across.
TEST(FetchResultMapperTest, ErrorKeepsHttpStatusAndRetryAfter) {
  // Arrange
  FetchResult fetched;
  fetched.net_error = net::OK;
  fetched.status_code = 429;
  fetched.retry_after = base::Seconds(30);
  fetched.outcome = FetchOutcome::kRateLimited;

  // Act
  base::expected<HttpResponse, WeatherError> mapped = ToWeatherResult(fetched);

  // Assert — a reply happened, so there is a status and no net error code.
  ASSERT_FALSE(mapped.has_value());
  EXPECT_EQ(mapped.error().code, WeatherErrorCode::kRateLimited);
  ASSERT_TRUE(mapped.error().http_status.has_value());
  EXPECT_EQ(*mapped.error().http_status, 429);
  ASSERT_TRUE(mapped.error().retry_after.has_value());
  EXPECT_EQ(*mapped.error().retry_after, base::Seconds(30));
  EXPECT_FALSE(mapped.error().chromium_net_error_code.has_value());
}

// 32.
// When no reply happened, the error keeps the net error code and has no HTTP
// status. An invalid URL becomes a network failure with -300.
TEST(FetchResultMapperTest, NetworkFailureKeepsNetCodeAndHasNoStatus) {
  // Arrange — A: connection refused.
  FetchResult refused;
  refused.outcome = FetchOutcome::kNetworkFailure;
  refused.net_error = net::ERR_CONNECTION_REFUSED;
  refused.status_code = 0;

  // B: a bad URL.
  FetchResult bad_url;
  bad_url.outcome = FetchOutcome::kInvalidUrl;
  bad_url.net_error = net::ERR_INVALID_URL;
  bad_url.status_code = 0;

  // Act
  base::expected<HttpResponse, WeatherError> mapped_refused =
      ToWeatherResult(refused);
  base::expected<HttpResponse, WeatherError> mapped_bad_url =
      ToWeatherResult(bad_url);

  // Assert
  ASSERT_FALSE(mapped_refused.has_value());
  EXPECT_EQ(mapped_refused.error().code, WeatherErrorCode::kNetworkFailure);
  ASSERT_TRUE(mapped_refused.error().chromium_net_error_code.has_value());
  EXPECT_EQ(*mapped_refused.error().chromium_net_error_code,
            net::ERR_CONNECTION_REFUSED);
  EXPECT_FALSE(mapped_refused.error().http_status.has_value());  // not 0

  ASSERT_FALSE(mapped_bad_url.has_value());
  EXPECT_EQ(mapped_bad_url.error().code, WeatherErrorCode::kNetworkFailure);
  ASSERT_TRUE(mapped_bad_url.error().chromium_net_error_code.has_value());
  EXPECT_EQ(*mapped_bad_url.error().chromium_net_error_code,
            net::ERR_INVALID_URL);
  EXPECT_FALSE(mapped_bad_url.error().http_status.has_value());
}

// 33.
// A 3xx or 304 reply is unusable, so it becomes kBadResponse with the status
// kept. The fetcher's classifier calls these kClientError; the mapper corrects
// that. A real 4xx is left alone.
TEST(FetchResultMapperTest, RedirectStatusMapsToBadResponse) {
  // Arrange
  struct Row {
    int status_code;
    WeatherErrorCode expected;
  };
  const Row kRows[] = {
      {304, WeatherErrorCode::kBadResponse},
      {301, WeatherErrorCode::kBadResponse},
      {302, WeatherErrorCode::kBadResponse},
      {404, WeatherErrorCode::kClientError},  // control: not a redirect
  };

  for (const Row& row : kRows) {
    // Act
    SCOPED_TRACE(base::NumberToString(row.status_code));
    FetchResult fetched;
    fetched.net_error = net::OK;
    fetched.status_code = row.status_code;
    fetched.outcome = FetchOutcome::kClientError;  // what the classifier says
    base::expected<HttpResponse, WeatherError> mapped =
        ToWeatherResult(fetched);

    // Assert — the code is right and the status number is kept.
    ASSERT_FALSE(mapped.has_value());
    EXPECT_EQ(mapped.error().code, row.expected);
    ASSERT_TRUE(mapped.error().http_status.has_value());
    EXPECT_EQ(*mapped.error().http_status, row.status_code);
  }
}

}  // namespace dashboard
