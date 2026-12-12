// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather/simple_url_loader_fetcher.h"

#include "base/functional/bind.h"
#include "base/location.h"
#include "base/logging.h"
#include "base/memory/weak_ptr.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "components/dashboard/weather/fetch_result_mapper.h"
#include "net/base/net_errors.h"
#include "net/http/http_util.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/url_response_head.mojom.h"

namespace dashboard {

constexpr net::NetworkTrafficAnnotationTag kTrafficAnnotation =
    net::DefineNetworkTrafficAnnotation("dashboard_weather_fetch", R"(
      semantics {
        sender: "Dashboard Weather"
        description:
          "Fetches the current weather for the cities shown on the "
          "chrome://dashboard weather page from a public weather service."
        trigger:
          "When the weather page is opened, and again on a refresh schedule "
          "while it stays open."
        data:
          "The latitude and longitude of each city, as URL query "
          "parameters. No cookies, account information or other headers "
          "that identify the user."
        destination: OTHER
        destination_other:
          "The weather service named in the weather provider settings "
          "(currently api.open-meteo.com)."
        internal {
          contacts {
            email: "irumbo@gmail.com"
          }
        }
        user_data {
          type: LOCATION
        }
        last_reviewed: "2026-10-09"
      }
      policy {
        cookies_allowed: NO
        setting:
          "There is no setting yet. Weather is only fetched while the "
          "weather page is open."
        policy_exception_justification:
          "Not yet implemented. Dashboard is an experimental page."
      })");

SimpleUrlLoaderFetcher::SimpleUrlLoaderFetcher(
    scoped_refptr<network::SharedURLLoaderFactory> factory,
    std::unique_ptr<Authenticator> authenticator,
    base::TimeDelta timeout)
    : timeout_(timeout),
      factory_(std::move(factory)),
      authenticator_(std::move(authenticator)) {}

SimpleUrlLoaderFetcher::~SimpleUrlLoaderFetcher() = default;

void SimpleUrlLoaderFetcher::Fetch(
    const GURL& url,
    WeatherResponseCallback on_weather_response) {
  // 0. Guard: only valid http(s) URLs go any further. Anything else is refused
  // here, before a request, a loader or the authenticator exists.
  if (!url.is_valid() || !url.SchemeIsHTTPOrHTTPS()) {
    LOG(ERROR) << "Refusing to fetch a URL that is not valid http(s): "
               << url.possibly_invalid_spec().substr(0, 60);
    FetchResult refused;
    refused.net_error = net::ERR_INVALID_URL;
    refused.outcome = FetchOutcome::kInvalidUrl;
    // The callback must never run inside Fetch(), so deliver it as a task. The
    // weak pointer drops the task (and the callback) if we are destroyed first.
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE,
        base::BindOnce(&SimpleUrlLoaderFetcher::DeliverRefusedResult,
                       weak_factory_.GetWeakPtr(),
                       std::move(on_weather_response), std::move(refused)));
    return;
  }

  on_weather_response_ = std::move(on_weather_response);

  // 1. Describe the request: anonymous GET.
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = url;
  request->method = "GET";
  request->credentials_mode = network::mojom::CredentialsMode::kOmit;

  // 1b. Let the authenticator add its credentials/headers (NoAuth adds none).
  authenticator_->Prepare(request.get());

  // 2. Create the loader and set limits.
  loader_ =
      network::SimpleURLLoader::Create(std::move(request), kTrafficAnnotation);
  loader_->SetTimeoutDuration(timeout_);

  // 4. Start. The callback runs later; WeakPtr makes it safe if we are gone.
  VLOG(1) << "fetch start: " << url.host() << url.path();
  loader_->DownloadToString(factory_.get(),
                            base::BindOnce(&SimpleUrlLoaderFetcher::OnDone,
                                           weak_factory_.GetWeakPtr()),
                            kMaxBodySize);  // size cap: 1 MiB
}

void SimpleUrlLoaderFetcher::DeliverRefusedResult(
    WeatherResponseCallback on_weather_response,
    FetchResult result) {
  std::move(on_weather_response).Run(ToWeatherResult(result));
}

void SimpleUrlLoaderFetcher::OnDone(std::optional<std::string> body) {
  FetchResult r;

  // The loader reports any non-2xx reply as -379 and drops the body. But the
  // server DID answer, so for us the exchange worked: the status code (read
  // below from the response info) decides what it means, not this error.
  const int loader_error = loader_->NetError();
  r.net_error = (loader_error == net::ERR_HTTP_RESPONSE_CODE_FAILURE)
                    ? net::OK
                    : loader_error;

  // ---- Case 1: network-level failure ----
  if (r.net_error != net::OK) {
    r.outcome = ClassifyOutcome(r);
    LOG(WARNING) << "Fetch failed at network layer: "
                 << net::ErrorToString(r.net_error) << " (" << r.net_error
                 << ")"
                 << " outcome=" << FetchOutcomeToString(r.outcome);
    std::move(on_weather_response_).Run(ToWeatherResult(r));
    return;
  }

  // ---- Case 2: HTTP response received ----
  auto* headers = loader_->ResponseInfo()->headers.get();
  r.status_code = headers->response_code();

  // `body` is nullopt for a body-less response (204) or when the loader
  // hit the size cap. It is NOT nullopt for 4xx/5xx.
  if (body.has_value()) {
    r.body = std::move(*body);
  }

  // ---- Parse Retry-After ----
  // EnumerateHeader (not GetNormalizedHeader): Retry-After may be a date that
  // contains commas, so Chrome refuses to join it. `iter` is a bookmark that
  // starts at the first header line; we only read the first Retry-After.
  size_t iter = 0;
  if (std::optional<std::string_view> retry_after_view =
          headers->EnumerateHeader(&iter, "Retry-After")) {
    // ParseRetryAfterHeader wants a std::string, so copy the view once.
    const std::string retry_after_str(*retry_after_view);
    base::TimeDelta retry_delta;
    if (net::HttpUtil::ParseRetryAfterHeader(retry_after_str, base::Time::Now(),
                                             &retry_delta)) {
      r.retry_after = retry_delta;
      VLOG(1) << "  Retry-After: " << retry_after_str << " ("
              << retry_delta.InSeconds() << "s)";
    } else {
      LOG(WARNING) << "  Ignoring malformed Retry-After: " << retry_after_str;
    }
  }

  // ---- Parse Cache-Control: max-age ----
  r.max_age = headers->GetMaxAgeValue();

  // ---- Classify and log ----
  r.outcome = ClassifyOutcome(r);
  // ... same logging as before ...

  std::move(on_weather_response_).Run(ToWeatherResult(r));
}

}  // namespace dashboard
