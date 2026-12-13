// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/dashboard/dashboard_service_factory.h"

#include <memory>

#include "base/no_destructor.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/profiles/profile_keyed_service_factory.h"
#include "chrome/browser/profiles/profile_selections.h"
#include "chrome/common/channel_info.h"
#include "components/dashboard/dashboard_service.h"

namespace dashboard {

DashboardService* DashboardServiceFactory::GetForProfile(Profile* profile) {
  return static_cast<DashboardService*>(
      GetInstance()->GetServiceForBrowserContext(profile, true));
}

DashboardServiceFactory* DashboardServiceFactory::GetInstance() {
  static base::NoDestructor<DashboardServiceFactory> instance;
  return instance.get();
}

DashboardServiceFactory::DashboardServiceFactory()
    : ProfileKeyedServiceFactory(
          "DashboardService",
          ProfileSelections::Builder()
              .WithRegular(ProfileSelection::kOwnInstance)
              .WithGuest(ProfileSelection::kOwnInstance)
              .WithSystem(ProfileSelection::kNone)
              .Build()) {}

DashboardServiceFactory::~DashboardServiceFactory() = default;

std::unique_ptr<KeyedService>
DashboardServiceFactory::BuildServiceInstanceForBrowserContext(
    content::BrowserContext* context) const {
  DashboardServiceParams params;
  params.channel_name =
      chrome::GetChannelName(chrome::WithExtendedStable(false));
  params.url_loader_factory =
      Profile::FromBrowserContext(context)->GetURLLoaderFactory();
  return std::make_unique<DashboardService>(params);
}

}  // namespace dashboard
