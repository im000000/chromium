// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_WEATHER_WEATHER_HTTP_FACTORY_H_
#define COMPONENTS_DASHBOARD_WEATHER_WEATHER_HTTP_FACTORY_H_

#include <memory>
#include <string>

#include "base/memory/scoped_refptr.h"
#include "components/dashboard/dashboard_export.h"
#include "components/dashboard/weather/weather_http_fetcher.h"
#include "components/dashboard/weather/weather_types.h"

namespace network {
class SharedURLLoaderFactory;
}

namespace dashboard {

class WeatherHttpFactoryInterface {
 public:
  WeatherHttpFactoryInterface() = default;
  virtual ~WeatherHttpFactoryInterface() = default;

  virtual std::unique_ptr<WeatherHttpFetcher> Create(
      const ProviderInfo& info) = 0;
};

class DASHBOARD_EXPORT WeatherHttpFactory : public WeatherHttpFactoryInterface {
 public:
  explicit WeatherHttpFactory(
      scoped_refptr<network::SharedURLLoaderFactory> loader_factory);
  ~WeatherHttpFactory() override;

  std::unique_ptr<WeatherHttpFetcher> Create(const ProviderInfo& info) override;

 private:
  scoped_refptr<network::SharedURLLoaderFactory> url_loader_factory_;
};

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_WEATHER_WEATHER_HTTP_FACTORY_H_
