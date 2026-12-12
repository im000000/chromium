// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/ui/webui/dashboard/dashboard_ui.h"

#include <memory>

#include "base/check.h"
#include "chrome/browser/dashboard/dashboard_service_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "components/dashboard/dashboard_ui_controller.h"
#include "content/public/browser/browser_context.h"

namespace dashboard {

DashboardUIConfig::DashboardUIConfig()
    : WebUIConfig(content::kChromeUIScheme, "dashboard") {}

DashboardUIConfig::~DashboardUIConfig() = default;

std::unique_ptr<content::WebUIController>
DashboardUIConfig::CreateWebUIController(content::WebUI* web_ui,
                                         const GURL& url) {
  Profile* profile = Profile::FromWebUI(web_ui);
  DashboardService* service =
      dashboard::DashboardServiceFactory::GetForProfile(profile);
  // The factory returns null for profile types it does not serve (e.g. the
  // system profile); chrome://dashboard must not be opened there.
  CHECK(service) << "No DashboardService for this profile type";
  return std::make_unique<DashboardUIController>(web_ui, service);
}

}  // namespace dashboard
