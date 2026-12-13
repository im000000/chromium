// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_DASHBOARD_DASHBOARD_SERVICE_FACTORY_H_
#define CHROME_BROWSER_DASHBOARD_DASHBOARD_SERVICE_FACTORY_H_

#include "chrome/browser/profiles/profile_keyed_service_factory.h"

namespace base {
template <typename T>
class NoDestructor;
}  // namespace base

class Profile;

namespace dashboard {

class DashboardService;

// Factory for DashboardService instances, keyed by Profile.
class DashboardServiceFactory : public ProfileKeyedServiceFactory {
 public:
  DashboardServiceFactory(const DashboardServiceFactory&) = delete;
  DashboardServiceFactory& operator=(const DashboardServiceFactory&) = delete;

  // Retrieve the shared DashboardService instance for the given profile.
  static DashboardService* GetForProfile(Profile* profile);

  static DashboardServiceFactory* GetInstance();

 private:
  friend base::NoDestructor<DashboardServiceFactory>;

  DashboardServiceFactory();
  ~DashboardServiceFactory() override;

  // ProfileKeyedServiceFactory:
  std::unique_ptr<KeyedService> BuildServiceInstanceForBrowserContext(
      content::BrowserContext* context) const override;
};

}  // namespace dashboard

#endif  // CHROME_BROWSER_DASHBOARD_DASHBOARD_SERVICE_FACTORY_H_
