// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_WEATHER_RESULT_BATCHER_H_
#define COMPONENTS_DASHBOARD_WEATHER_RESULT_BATCHER_H_

#include <map>
#include <string>
#include <vector>

#include "base/functional/callback.h"
#include "base/timer/timer.h"
#include "components/dashboard/dashboard_export.h"
#include "components/dashboard/mojom/dashboard.mojom.h"
#include "components/dashboard/weather/weather_types.h"

namespace dashboard {

class DASHBOARD_EXPORT WeatherResultBatcher {
 public:
  struct PendingWeatherData {
    int32_t request_id;
    std::string provider_id;
    LocationResult location_data;
  };

  using SendCallback = base::RepeatingCallback<void(
      std::vector<mojom::WeatherResultGroupPtr> results)>;

  static constexpr base::TimeDelta kWindow = base::Milliseconds(100);

  explicit WeatherResultBatcher(SendCallback callback);
  ~WeatherResultBatcher();

  // add one citys result to the group for this request  and provider
  void Add(int32_t request_id,
           const std::string& provider_id,
           LocationResult result);

 private:
  // Run by the timer when the window ends. Hands the whole pending list to
  // the send callback and leaves the list empty.
  void SendPendingWeatherData();

  SendCallback callback_;
  unsigned int incoming_request_id_ = 0;
  std::map<unsigned int, std::vector<PendingWeatherData>> pending_data_;
  base::OneShotTimer timer_;
};

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_WEATHER_RESULT_BATCHER_H_
