// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather/weather_test_support.h"

#include <string>
#include <utility>

#include "base/check.h"
#include "base/functional/bind.h"
#include "base/location.h"
#include "base/task/sequenced_task_runner.h"
#include "base/test/task_environment.h"

namespace dashboard {

FakeWeatherHttpFetcher::FakeWeatherHttpFetcher() = default;
FakeWeatherHttpFetcher::~FakeWeatherHttpFetcher() = default;

void FakeWeatherHttpFetcher::Fetch(
    const GURL& url,
    WeatherResponseCallback on_weather_response) {
  url_ = url.spec();
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(std::move(on_weather_response), response_));
}

void FakeWeatherHttpFetcher::SetResponse(
    base::expected<HttpResponse, WeatherError> response) {
  response_ = std::move(response);
}

FakeWeatherParser::FakeWeatherParser() = default;
FakeWeatherParser::~FakeWeatherParser() = default;

void FakeWeatherParser::SetParseResult(ParsedBatch result) {
  parse_result_ = std::move(result);
}

ParsedBatch FakeWeatherParser::Parse(std::string_view body,
                                     std::size_t expected_count) const {
  last_body_ = std::string(body);
  ++parse_call_count_;
  return parse_result_;
}

FakeWeatherProvider::FakeWeatherProvider(const ProviderInfo& info)
    : info_(info) {}
FakeWeatherProvider::~FakeWeatherProvider() = default;
const ProviderInfo& FakeWeatherProvider::info() const {
  return info_;
}
void FakeWeatherProvider::Fetch(std::vector<WeatherLocation> locations,
                                FetchOptions options,
                                LocationResultCallback on_location_result) {
  ++current_call_count_;
  for (const auto& location : locations) {
    if (hold_results_.count({current_call_count_, location.city_id}) > 0) {
      pending_callbacks_[{current_call_count_, location.city_id}] =
          on_location_result;
      continue;
    }
    CHECK(results_.count({current_call_count_, location.city_id}) != 0)
        << "No result set for city " << location.city_id;
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE,
        base::BindOnce(on_location_result,
                       results_[{current_call_count_, location.city_id}]));
  }
}
void FakeWeatherProvider::HoldResult(int call_count,
                                     const std::string& city_id) {
  hold_results_.insert({call_count, city_id});
}
void FakeWeatherProvider::Release(int call_count, const std::string& city_id) {
  if (pending_callbacks_.count({call_count, city_id})) {
    CHECK(results_.count({call_count, city_id}))
        << "No result set for city " << city_id;
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(pending_callbacks_[{call_count, city_id}],
                                  results_[{call_count, city_id}]));
  }
  hold_results_.erase({call_count, city_id});
  results_.erase({call_count, city_id});
  pending_callbacks_.erase({call_count, city_id});
}

void FakeWeatherProvider::ReleaseAll() {
  for (auto it = pending_callbacks_.begin(); it != pending_callbacks_.end();
       ++it) {
    CHECK(results_.count({it->first.call_count, it->first.city_id}))
        << "No result set for city " << it->first.city_id;
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE,
        base::BindOnce(it->second,
                       results_[{it->first.call_count, it->first.city_id}]));
  }
  pending_callbacks_.clear();
  hold_results_.clear();
  results_.clear();
}

FakeWeatherProviderFactory::FakeWeatherProviderFactory() = default;
FakeWeatherProviderFactory::~FakeWeatherProviderFactory() = default;

std::unique_ptr<WeatherProvider> FakeWeatherProviderFactory::Create(
    std::string_view provider_id) {
  auto it = providers_.find(std::string(provider_id));
  if (it == providers_.end()) {
    return nullptr;
  }
  CHECK(it->second) << "Provider already handed out for id " << provider_id;
  return std::move(it->second);
}

void FakeWeatherProviderFactory::AddProvider(
    std::unique_ptr<WeatherProvider> provider) {
  std::string id(provider->info().id);
  CHECK(providers_.count(id) == 0) << "Provider already added for id " << id;
  providers_[id] = std::move(provider);
}

}  // namespace dashboard
