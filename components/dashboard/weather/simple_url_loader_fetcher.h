// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_WEATHER_SIMPLE_URL_LOADER_FETCHER_H_
#define COMPONENTS_DASHBOARD_WEATHER_SIMPLE_URL_LOADER_FETCHER_H_

#include <memory>
#include <optional>
#include <string>

#include "base/functional/callback.h"
#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "components/dashboard/dashboard_export.h"
#include "components/dashboard/weather/authenticator.h"
#include "components/dashboard/weather/weather_http_fetcher.h"
#include "components/dashboard/weather/weather_types.h"
#include "url/gurl.h"

namespace network {
class SharedURLLoaderFactory;
class SimpleURLLoader;
}  // namespace network

namespace dashboard {

// Runs one HTTP GET and delivers the locked weather result: an HttpResponse on
// success, a WeatherError otherwise. Internally it still observes a rich
// FetchResult; ToWeatherResult() converts it at the single point of delivery.
// Always async; destroying the fetcher cancels a request in flight and the
// callback is then not run. One fetcher carries one request at a time.
class DASHBOARD_EXPORT SimpleUrlLoaderFetcher : public WeatherHttpFetcher {
 public:
  // SimpleURLLoader has no timeout of its own, so this class always sets one.
  static constexpr base::TimeDelta kDefaultTimeout = base::Seconds(10);

  // `timeout` is fixed for the life of the fetcher; the factory passes the
  // provider row's request_timeout.
  SimpleUrlLoaderFetcher(scoped_refptr<network::SharedURLLoaderFactory> factory,
                         std::unique_ptr<Authenticator> authenticator,
                         base::TimeDelta timeout = kDefaultTimeout);
  ~SimpleUrlLoaderFetcher() override;

  // WeatherHttpFetcher:
  void Fetch(const GURL& url,
             WeatherResponseCallback on_weather_response) override;

  // Lets a test use a short timeout instead of waiting the real default.
  void SetTimeoutForTesting(base::TimeDelta timeout) { timeout_ = timeout; }

 private:
  void OnDone(std::optional<std::string> body);
  void DeliverRefusedResult(WeatherResponseCallback on_weather_response,
                            FetchResult result);

  WeatherResponseCallback on_weather_response_;
  base::TimeDelta timeout_;
  scoped_refptr<network::SharedURLLoaderFactory> factory_;
  std::unique_ptr<Authenticator> authenticator_;      // runs on every request
  std::unique_ptr<network::SimpleURLLoader> loader_;  // keep alive until OnDone
  base::WeakPtrFactory<SimpleUrlLoaderFetcher> weak_factory_{
      this};  // declare last
};

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_WEATHER_SIMPLE_URL_LOADER_FETCHER_H_
