// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_WEATHER_WEATHER_TYPES_H_
#define COMPONENTS_DASHBOARD_WEATHER_WEATHER_TYPES_H_

#include <compare>
#include <cstddef>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "base/containers/span.h"
#include "base/memory/raw_ptr_exclusion.h"
#include "base/time/time.h"
#include "base/types/expected.h"
#include "components/dashboard/dashboard_export.h"
#include "net/base/net_errors.h"

namespace dashboard {

enum class WeatherCondition {
  kClear,  // clear or mostly clear
  kPartlyCloudy,
  kCloudy,
  kFog,
  kHaze,  // haze, smoke, dust
  kDrizzle,
  kRain,   // includes showers
  kSleet,  // freezing rain, mixed ice
  kSnow,
  kThunderstorm,  // also tornado / hurricane for now
  kUnknown,       // code we don't recognise (not an error)
};

// Exactly what the card shows. Other provider data is ignored on purpose.
struct WeatherReading {
  double temperature_celsius = 0.0;
  WeatherCondition condition = WeatherCondition::kUnknown;
  bool is_daytime = true;
  std::optional<double> wind_speed_kmh;

  bool operator==(const WeatherReading&) const = default;
};

// A city a provider is asked about.
struct WeatherLocation {
  std::string city_id;
  double latitude = 0.0;
  double longitude = 0.0;
};

// One row of the city catalog.
struct City {
  std::string_view id;
  std::string_view display_name;
  std::string_view state;
  double latitude = 0.0;
  double longitude = 0.0;
  std::string_view time_zone;
};

// One saved card: a city shown from one provider. The pair is unique.
struct CardConfig {
  std::string city_id;
  std::string provider_id;

  // Compares city_id, then provider_id. Also gives ==, !=, <, >, <=, >=.
  auto operator<=>(const CardConfig&) const = default;
};

enum class WeatherErrorCode {
  kNetworkFailure,   // No connection, DNS failure or reset.
  kTimeout,          // The request took too long.
  kServerError,      // The server answered with HTTP 5xx.
  kRateLimited,      // HTTP 429: the server asked us to slow down.
  kClientError,      // Any other HTTP 4xx.
  kTooLarge,         // The reply was bigger than the allowed size.
  kBadResponse,      // Unreadable reply, or the temperature is missing.
  kNoCoverage,       // The provider has no data for this place.
  kCancelled,        // We stopped on purpose.
  kUnknownProvider,  // No provider for this id: no row, or no class built yet.
};

// Why a fetch or a parse failed. Whether to retry is decided only by
// IsRetryable() in weather_error.h.
struct WeatherError {
  WeatherErrorCode code = WeatherErrorCode::kBadResponse;
  std::optional<int> http_status;  // Set if there was an HTTP reply.
  std::optional<int> chromium_net_error_code;  // Set for network-level errors.
  std::optional<base::TimeDelta>
      retry_after;  // Set if the server said how long to wait.

  bool operator==(const WeatherError&) const = default;
};

// A successful reply, before parsing.
struct HttpResponse {
  std::string body;
  std::optional<base::TimeDelta>
      max_age;  // How long the server says it is valid.
};

// A reading plus when we got it.
struct FetchedWeather {
  WeatherReading reading;
  base::Time fetched_at;  // Set by the provider, never by the parser.
  std::optional<base::TimeDelta> max_age;

  bool operator==(const FetchedWeather&) const = default;
};

// used to keep track of WeatherRequest Info useful if we need to chunk requests
// etc
struct WeatherRequestInfo {
  std::string requestId;
  int callCount{0};
  int chunkNumber;
  base::Time fetched_at;
  std::optional<base::TimeDelta> max_age;
};

// The outcome for one city: its weather, or why it failed.
struct LocationResult {
  std::string city_id;
  base::expected<FetchedWeather, WeatherError> result;

  bool operator==(const LocationResult&) const = default;
};

// Options for one fetch.
struct FetchOptions {
  bool force_refresh = false;  // Manual refresh: ignore any cached answer.
};

// How a provider's requests are authenticated.
enum class AuthKind {
  kNone,       // Nothing to add (Open-Meteo).
  kUserAgent,  // A User-Agent header on every request (NWS).
};

// Everything we know about one provider: the single source of truth. One row
// per provider lives in kWeatherProvidersConfig (weather_config.h). Text fields
// are views of string literals, so the whole struct is trivially destructible
// and can sit in a constexpr table. Keep fields in this order: designated
// initializers must follow it.
struct ProviderInfo {
  // Who it is.
  std::string_view id;
  std::string_view display_name;

  // Credit / source link shown on the card.
  std::string_view attribution_url;

  // What it offers. Shown on the page. Points at a constexpr array in
  // weather_config.h that lives for the whole program. Not a raw_span<>: it
  // only points at static memory that is never freed, so it cannot dangle.
  RAW_PTR_EXCLUSION base::span<const City> cities;

  // Where to call. The provider turns this into a GURL. Tests point it at a
  // local test server (the string must outlive the provider).
  std::string_view base_url;

  // Limits and batching.
  int max_cities = 0;          // Most cities this provider accepts.
  int cities_per_request = 0;  // Cities sent in one request (one batch).
  int max_in_flight = 0;       // Requests allowed at the same time.

  // Timing and safety.
  base::TimeDelta refresh_window;      // How often its data really changes.
  base::TimeDelta request_timeout;     // Give up on a request after this long.
  std::size_t max_response_bytes = 0;  // A bigger reply is rejected.

  // Auth.
  AuthKind auth = AuthKind::kNone;
  std::string_view user_agent;  // Used only when auth == kUserAgent.

  // NWS lookup limits (S006). Zero means "not used by this provider".
  int max_stations_to_try = 0;
  base::TimeDelta max_observation_age;
};

// info used for ordering fetches
struct FetchKey {
  int call_count = 0;
  std::string city_id;
  auto operator<=>(const FetchKey&) const = default;
  bool operator==(const FetchKey&) const = default;
};

// Parser output. Outer error: the whole reply was bad. Inner errors: only that
// one city failed. Inner results are in request order.
using ParsedBatch =
    base::expected<std::vector<base::expected<WeatherReading, WeatherError>>,
                   WeatherError>;

// High-level classification of how a Fetch() attempt ended. Callers use this
// instead of poking at raw status codes / net errors.
enum class FetchOutcome {
  kSuccess,         // 2xx with a fully-read body
  kClientError,     // 4xx (except 429) — request was bad
  kServerError,     // 5xx (except 503-with-Retry-After still counts here)
  kRateLimited,     // 429 Too Many Requests
  kNetworkFailure,  // net layer failed (DNS, connection refused, TLS, ...)
  kTimeout,         // no response within the deadline
  kTooLarge,        // body exceeded the configured cap
  kInvalidUrl,      // URL rejected before any request was made
};

inline constexpr size_t kMaxBodySize = 1024 * 1024;
struct FetchResult {
  // ---- Network layer ----
  // net::OK if an HTTP response was received (even a 4xx/5xx).
  // Non-OK if the network itself failed; HTTP fields below are then unset.
  int net_error = net::ERR_FAILED;

  // ---- HTTP layer (only meaningful when net_error == net::OK) ----
  int status_code = 0;  // 200, 404, 500, ...
  std::string body;     // raw response bytes

  // ---- Parsed response headers (only if present on the response) ----
  std::optional<base::TimeDelta> retry_after;  // from "Retry-After"
  std::optional<base::TimeDelta> max_age;      // from "Cache-Control: max-age="

  // ---- High-level classification ----
  FetchOutcome outcome = FetchOutcome::kNetworkFailure;

  // ---- Convenience predicates ----
  bool IsSuccess() const { return outcome == FetchOutcome::kSuccess; }

  bool IsFailure() const { return outcome != FetchOutcome::kSuccess; }
};

FetchOutcome DASHBOARD_EXPORT
ClassifyOutcome(const FetchResult&);  // policy: "what does this result mean?"
const char* DASHBOARD_EXPORT
    FetchOutcomeToString(FetchOutcome);  // debug:  "how do I print this enum?"

std::string DASHBOARD_EXPORT NextRequestId();

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_WEATHER_WEATHER_TYPES_H_
