// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_WEATHER_WEATHER_TEST_SUPPORT_H_
#define COMPONENTS_DASHBOARD_WEATHER_WEATHER_TEST_SUPPORT_H_

#include <map>
#include <set>
#include <string>
#include <string_view>

#include "base/functional/callback.h"
#include "base/types/expected.h"
#include "components/dashboard/weather/weather_http_fetcher.h"
#include "components/dashboard/weather/weather_parser.h"
#include "components/dashboard/weather/weather_provider.h"
#include "components/dashboard/weather/weather_provider_factory.h"
#include "components/dashboard/weather/weather_types.h"
#include "url/gurl.h"

namespace dashboard {

class FakeWeatherHttpFetcher : public WeatherHttpFetcher {
 public:
  FakeWeatherHttpFetcher();
  ~FakeWeatherHttpFetcher() override;

  void Fetch(const GURL& url,
             WeatherResponseCallback on_weather_response) override;
  void SetResponse(base::expected<HttpResponse, WeatherError> response);
  const std::string& url() const { return url_; }

 private:
  base::expected<HttpResponse, WeatherError> response_;
  std::string url_;
};

class FakeWeatherParser : public WeatherParser {
 public:
  FakeWeatherParser();
  ~FakeWeatherParser() override;
  ParsedBatch Parse(std::string_view body,
                    std::size_t expected_count) const override;

  void SetParseResult(ParsedBatch result);
  int parse_call_count() const { return parse_call_count_; }
  const std::string& last_body() const { return last_body_; }

 private:
  ParsedBatch parse_result_;
  mutable std::string last_body_;
  mutable int parse_call_count_ = 0;
};

class FakeWeatherProvider : public WeatherProvider {
 public:
  explicit FakeWeatherProvider(const ProviderInfo& info);
  ~FakeWeatherProvider() override;
  const ProviderInfo& info() const override;
  void Fetch(std::vector<WeatherLocation> locations,
             FetchOptions options,
             LocationResultCallback on_location_result) override;
  void SetResult(int call_count,
                 const std::string& city_id,
                 LocationResult result) {
    results_[{call_count, city_id}] = std::move(result);
  }
  void HoldResult(int call_count, const std::string& city_id);
  void Release(int call_count, const std::string& city_id);
  void ReleaseAll();
  int current_call_count() const { return current_call_count_; }

 private:
  ProviderInfo info_;
  std::map<FetchKey, LocationResult> results_;
  std::map<FetchKey, LocationResultCallback> pending_callbacks_;
  std::set<FetchKey> hold_results_;
  int current_call_count_ = 0;
};

// A factory that hands out providers the test prepared in advance. A provider
// can be handed out once; the service is expected to keep it.
class FakeWeatherProviderFactory : public WeatherProviderFactory {
 public:
  FakeWeatherProviderFactory();
  ~FakeWeatherProviderFactory() override;

  // Returns nullptr for an id nobody added. Stops the test if the provider for
  // this id was already handed out.
  std::unique_ptr<WeatherProvider> Create(
      std::string_view provider_id) override;

  // Registers a provider under its own id (provider->info().id).
  void AddProvider(std::unique_ptr<WeatherProvider> provider);

 private:
  // The entry stays after handoff (as a null pointer) so a second Create() for
  // the same id can be told apart from an id that was never added.
  std::map<std::string, std::unique_ptr<WeatherProvider>> providers_;
};

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_WEATHER_WEATHER_TEST_SUPPORT_H_
