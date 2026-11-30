// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_UI_WEBUI_DASHBOARD_DASHBOARD_UI_H_
#define CHROME_BROWSER_UI_WEBUI_DASHBOARD_DASHBOARD_UI_H_

#include <memory>

#include "content/public/browser/webui_config.h"
#include "content/public/common/url_constants.h"
#include "url/gurl.h"

namespace dashboard {
// The WebUI for chrome://dashboard

class DashboardUIConfig : public content::WebUIConfig {
 public:
  DashboardUIConfig();
  ~DashboardUIConfig() override;

  std::unique_ptr<content::WebUIController> CreateWebUIController(
      content::WebUI* web_ui,
      const GURL& url) override;
};
}  // namespace dashboard

#endif  // CHROME_BROWSER_UI_WEBUI_DASHBOARD_DASHBOARD_UI_H_
