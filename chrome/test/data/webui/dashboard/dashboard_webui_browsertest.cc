// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/common/webui_url_constants.h"
#include "chrome/test/base/web_ui_mocha_browser_test.h"
#include "content/public/test/browser_test.h"

class DashboardWebUIBrowserTest : public WebUIMochaBrowserTest {
 protected:
  DashboardWebUIBrowserTest() {
    set_test_loader_host(chrome::kChromeUIDashboardHost);
  }
};

IN_PROC_BROWSER_TEST_F(DashboardWebUIBrowserTest, All) {
  RunTest("dashboard/dashboard_test.js", "mocha.run()");
}

IN_PROC_BROWSER_TEST_F(DashboardWebUIBrowserTest, CardPacking) {
  RunTest("dashboard/card_packing_test.js", "mocha.run()");
}

IN_PROC_BROWSER_TEST_F(DashboardWebUIBrowserTest, DiskCardModel) {
  RunTest("dashboard/disk_card_model_test.js", "mocha.run()");
}

IN_PROC_BROWSER_TEST_F(DashboardWebUIBrowserTest, WeatherCardModel) {
  RunTest("dashboard/weather_card_model_test.js", "mocha.run()");
}

IN_PROC_BROWSER_TEST_F(DashboardWebUIBrowserTest, WeatherSection) {
  RunTest("dashboard/weather_section_test.js", "mocha.run()");
}
