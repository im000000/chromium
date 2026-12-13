// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather/weather_http_factory.h"

#include <memory>
#include <string>

#include "base/memory/scoped_refptr.h"
#include "components/dashboard/weather/authenticator.h"
#include "components/dashboard/weather/simple_url_loader_fetcher.h"
#include "components/dashboard/weather/weather_config.h"
#include "components/dashboard/weather/weather_http_fetcher.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"

namespace dashboard {

WeatherHttpFactory::WeatherHttpFactory(
    scoped_refptr<network::SharedURLLoaderFactory> loader_factory)
    : url_loader_factory_(std::move(loader_factory)) {}

WeatherHttpFactory::~WeatherHttpFactory() {}

std::unique_ptr<WeatherHttpFetcher> WeatherHttpFactory::Create(
    const ProviderInfo& info) {
  if (info.id == kOpenMeteoProviderId) {
    std::unique_ptr<WeatherHttpFetcher> openMeteoFetcher =
        std::make_unique<SimpleUrlLoaderFetcher>(url_loader_factory_,
                                                 std::make_unique<NoAuth>(),
                                                 info.request_timeout);
    return openMeteoFetcher;
  }
  return nullptr;
}

}  // namespace dashboard
