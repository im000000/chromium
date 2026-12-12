// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_DASHBOARD_PAGE_HANDLER_H_
#define COMPONENTS_DASHBOARD_DASHBOARD_PAGE_HANDLER_H_

#include <memory>

#include "base/files/file_path.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "components/dashboard/dashboard_export.h"
#include "components/dashboard/dashboard_prefs.h"
#include "components/dashboard/disk_space.h"
#include "components/dashboard/mojom/dashboard.mojom.h"
#include "components/dashboard/weather/weather_types.h"
#include "components/dashboard/weather_result_batcher.h"
#include "components/prefs/pref_service.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/bindings/remote.h"

namespace dashboard {

class DashboardService;
class DASHBOARD_EXPORT DashboardPageHandler : public mojom::PageHandler {
 public:
  DashboardPageHandler(mojo::PendingReceiver<mojom::PageHandler> receiver,
                       mojo::PendingRemote<mojom::Page> page,
                       PrefService* pref_service,
                       DashboardService* dashboard_service,
                       const base::FilePath& profile_path);

  DashboardPageHandler(const DashboardPageHandler&) = delete;
  DashboardPageHandler& operator=(const DashboardPageHandler&) = delete;

  ~DashboardPageHandler() override;

  // mojom::PageHandler:
  void GetSystemInfo(GetSystemInfoCallback callback) override;
  void GetVersion(GetVersionCallback callback) override;
  void GetDashboardPrefs(GetDashboardPrefsCallback callback) override;
  void SetShowSystemInfo(bool show_system_info) override;
  void RecordVisit() override;
  void GetWeatherConfig(GetWeatherConfigCallback callback) override;
  void RequestWeather(int32_t request_id,
                      const std::string& provider_id,
                      std::vector<mojom::WeatherLocationPtr> locations,
                      mojom::FetchOptionsPtr options) override;
  void GetDisks(GetDisksCallback callback) override;

 private:
  constexpr mojom::Platform GetPlatform() const;
  mojom::VersionInfoPtr GetVersionInfo() const;

  // The disk space list lands here
  void OnGotDisks(GetDisksCallback callback, std::vector<DiskInfo> disks);

  // The service's callback lands here, once per city. Hands the result to the
  // batcher.
  void OnLocationResult(int32_t request_id,
                        const std::string& provider_id,
                        LocationResult result);

  // The batcher's "send": pushes the groups to the page.
  void SendWeatherResults(std::vector<mojom::WeatherResultGroupPtr> groups);

  const base::FilePath profile_path_;
  mojo::Receiver<mojom::PageHandler> receiver_;
  mojo::Remote<mojom::Page> page_;

  raw_ptr<PrefService> pref_service_;
  raw_ptr<DashboardService> dashboard_service_;
  std::unique_ptr<WeatherResultBatcher> weather_result_batcher_;
  base::WeakPtrFactory<DashboardPageHandler> weak_ptr_factory_{this};
};

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_DASHBOARD_PAGE_HANDLER_H_
