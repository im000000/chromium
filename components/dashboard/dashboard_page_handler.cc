// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/dashboard_page_handler.h"

#include <string>

#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/i18n/time_formatting.h"
#include "base/system/sys_info.h"
#include "base/time/time.h"
#include "base/version_info/version_info.h"
#include "build/build_config.h"
#include "components/dashboard/dashboard_prefs.h"
#include "components/dashboard/dashboard_service.h"
#include "components/dashboard/disk_mojom_conversions.h"
#include "components/dashboard/disk_space.h"
#include "components/dashboard/weather/weather_config.h"
#include "components/dashboard/weather_mojom_conversions.h"
#include "components/dashboard/weather_result_batcher.h"
#include "components/prefs/pref_service.h"
#include "components/storage_monitor/storage_monitor.h"

namespace dashboard {

DashboardPageHandler::DashboardPageHandler(
    mojo::PendingReceiver<mojom::PageHandler> receiver,
    mojo::PendingRemote<mojom::Page> page,
    PrefService* pref_service,
    DashboardService* dashboard_service,
    const base::FilePath& profile_path)
    : profile_path_(profile_path),
      receiver_(this, std::move(receiver)),
      page_(std::move(page)),
      pref_service_(pref_service),
      dashboard_service_(dashboard_service) {
  CHECK(pref_service_);  // assert the precondition once, at the wiring point
  CHECK(dashboard_service_);

  weather_result_batcher_ = std::make_unique<WeatherResultBatcher>(
      base::BindRepeating(&DashboardPageHandler::SendWeatherResults,
                          weak_ptr_factory_.GetWeakPtr()));
}

DashboardPageHandler::~DashboardPageHandler() = default;

void DashboardPageHandler::GetVersion(GetVersionCallback callback) {
  // WHY std::move(callback):
  // GetVersionCallback is base::OnceCallback — intentionally NOT copyable.
  // Each Mojo request gets exactly one reply slot on the pipe. If the callback
  // could be copied and called twice, we'd send two replies to the same
  // request, corrupting the channel. The type system enforces this: you must
  // std::move to call it, which leaves the original empty. Calling an empty
  // OnceCallback is a DCHECK crash, making accidental double-reply impossible
  // in debug builds.
  std::move(callback).Run(GetVersionInfo());
}

void DashboardPageHandler::GetSystemInfo(GetSystemInfoCallback callback) {
  auto info = mojom::SystemInfo::New();
  info->os = base::SysInfo::OperatingSystemName();
  info->architecture = base::SysInfo::OperatingSystemArchitecture();
  info->platform = GetPlatform();
  // std::move(info): mojom StructPtrs are not copyable (like unique_ptr).
  // std::move(callback): same OnceCallback reason as GetVersion above.
  std::move(callback).Run(std::move(info));
}

void DashboardPageHandler::GetDashboardPrefs(
    GetDashboardPrefsCallback callback) {
  auto prefs = mojom::DashboardPrefs::New();
  prefs->show_system_info =
      pref_service_->GetBoolean(dashboard::kDashboardPrefsShowSystemInfo);

  auto last_visited_time =
      pref_service_->GetTime(dashboard::kDashboardPrefsLastVisited);

  prefs->last_visited = std::string();
  if (!last_visited_time.is_null()) {
    prefs->last_visited = base::TimeFormatAsIso8601(last_visited_time);
  }

  std::move(callback).Run(std::move(prefs));
}

mojom::VersionInfoPtr DashboardPageHandler::GetVersionInfo() const {
  auto info = mojom::VersionInfo::New();
  info->version = std::string(version_info::GetVersionNumber());
  info->build_date = std::string("");
  info->name = std::string(version_info::GetProductName());
  info->channel = dashboard_service_->channel_name();
  return info;
}

constexpr mojom::Platform DashboardPageHandler::GetPlatform() const {
  if constexpr (BUILDFLAG(IS_LINUX)) {
    return mojom::Platform::kLinux;
  } else if constexpr (BUILDFLAG(IS_WIN)) {
    return mojom::Platform::kWindows;
  } else if constexpr (BUILDFLAG(IS_MAC)) {
    return mojom::Platform::kMacOS;
  } else {
    return mojom::Platform::kUnknown;
  }
}

void DashboardPageHandler::SetShowSystemInfo(bool show_system_info) {
  pref_service_->SetBoolean(dashboard::kDashboardPrefsShowSystemInfo,
                            show_system_info);
}

void DashboardPageHandler::RecordVisit() {
  pref_service_->SetTime(dashboard::kDashboardPrefsLastVisited,
                         base::Time::Now());
}

void DashboardPageHandler::GetWeatherConfig(GetWeatherConfigCallback callback) {
  std::vector<mojom::ProviderInfoPtr> providers;

  for (const auto& provider : kWeatherProvidersConfig) {
    auto provider_info = mojom::ProviderInfo::New();
    provider_info->id = std::string(provider.id);
    provider_info->display_name = std::string(provider.display_name);
    provider_info->attribution_url = std::string(provider.attribution_url);
    provider_info->max_cities = provider.max_cities;

    std::vector<mojom::CityPtr> cities;
    for (const auto& city : provider.cities) {
      auto city_info = mojom::City::New();
      city_info->id = std::string(city.id);
      city_info->display_name = std::string(city.display_name);
      city_info->state = std::string(city.state);
      city_info->latitude = city.latitude;
      city_info->longitude = city.longitude;
      cities.push_back(std::move(city_info));
    }

    provider_info->cities = std::move(cities);

    providers.push_back(std::move(provider_info));
  }
  std::move(callback).Run(std::move(providers));
}

void DashboardPageHandler::RequestWeather(
    int32_t request_id,
    const std::string& provider_id,
    std::vector<mojom::WeatherLocationPtr> locations,
    mojom::FetchOptionsPtr options) {
  std::vector<WeatherLocation> weather_locations;

  for (auto& location : locations) {
    if (location) {
      weather_locations.push_back(FromMojom(*location));
    }
  }

  auto status = dashboard_service_->FetchWeather(
      provider_id, weather_locations, FromMojom(*options),
      base::BindRepeating(&DashboardPageHandler::OnLocationResult,
                          weak_ptr_factory_.GetWeakPtr(), request_id,
                          provider_id));

  if (!status.has_value()) {
    for (auto& location : weather_locations) {
      LocationResult error_result{.city_id = location.city_id,
                                  .result = base::unexpected(status.error())};
      weather_result_batcher_->Add(request_id, provider_id, error_result);
    }
  }
}

void DashboardPageHandler::OnLocationResult(int32_t request_id,
                                            const std::string& provider_id,
                                            LocationResult result) {
  weather_result_batcher_->Add(request_id, provider_id, result);
}

void DashboardPageHandler::SendWeatherResults(
    std::vector<mojom::WeatherResultGroupPtr> groups) {
  page_->OnWeatherResults(std::move(groups));
}

void DashboardPageHandler::GetDisks(GetDisksCallback callback) {
  dashboard::GetDisks(base::BindOnce(&DashboardPageHandler::OnGotDisks,
                                     weak_ptr_factory_.GetWeakPtr(),
                                     std::move(callback)));
}

void DashboardPageHandler::OnGotDisks(GetDisksCallback callback,
                                      std::vector<DiskInfo> disks) {
  storage_monitor::StorageInfo profile_disk;
  bool found_profile_disk = false;
  auto* monitor = storage_monitor::StorageMonitor::GetInstance();
  if (monitor) {
    found_profile_disk =
        monitor->GetStorageInfoForPath(profile_path_, &profile_disk);
  }
  std::vector<mojom::DiskInfoPtr> mojom_disks;
  mojom_disks.reserve(disks.size());

  for (auto& disk : disks) {
    if (found_profile_disk && disk.id == profile_disk.device_id()) {
      disk.is_profile_disk = true;
    }
    mojom_disks.push_back(dashboard::ToMojom(disk));
  }
  std::move(callback).Run(std::move(mojom_disks));
}

}  // namespace dashboard
