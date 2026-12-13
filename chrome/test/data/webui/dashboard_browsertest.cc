// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include <string>
#include <string_view>

#include "base/files/file_path.h"
#include "base/test/run_until.h"
#include "base/time/time.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/profiles/profile_manager.h"
#include "chrome/browser/ui/browser.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/common/webui_url_constants.h"
#include "chrome/test/base/in_process_browser_test.h"
#include "chrome/test/base/ui_test_utils.h"
#include "components/dashboard/dashboard_prefs.h"
#include "components/prefs/pref_service.h"
#include "components/storage_monitor/storage_info.h"
#include "components/storage_monitor/storage_monitor.h"
#include "components/storage_monitor/test_storage_monitor.h"
#include "components/strings/grit/components_strings.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/web_contents.h"
#include "content/public/test/browser_test.h"
#include "content/public/test/browser_test_utils.h"
#include "ui/base/base_window.h"
#include "ui/base/l10n/l10n_util.h"
#include "ui/events/keycodes/dom/dom_code.h"
#include "ui/events/keycodes/dom/dom_key.h"
#include "ui/events/keycodes/keyboard_codes.h"
#include "ui/gfx/geometry/rect.h"

// Integration test for chrome://dashboard.
//
// Uses InProcessBrowserTest to navigate to the actual dashboard page
// and verify the rendered DOM. This approach tests the full page lifecycle:
// HTML loads, scripts execute, Mojo handlers respond.
//
// Resilience note: these tests key off STABLE contracts — the ARIA `aria-busy`
// loading->ready signal and semantic element ids — not exact copy
// (`'Dashboard'`,
// `'Ready'`) or layout (`h1`). Copy/layout churn on every restyle; the ARIA
// contract exists for accessibility and stays put. See the Mocha tests in
// components/dashboard/resources/webui/dashboard_test.ts for the same approach.
//
// Note: For unit-testing individual JS modules/components, use
// WebUIMochaBrowserTest with test_loader instead.
class DashboardBrowserTest : public InProcessBrowserTest {};

// Helper: query the device content, which after T2 lives in the routed
// <this-device-section>'s shadow root, itself nested inside <dashboard-app>'s.
// Shadow DOM isn't reachable via document.getElementById, so we hop through
// BOTH shadow roots. (Name kept as SHADOW_QUERY; its body now spans both hops.)
#define SHADOW_QUERY(selector)                         \
  "document.querySelector('dashboard-app').shadowRoot" \
  ".querySelector('this-device-section').shadowRoot"   \
  ".querySelector('" selector "')"

// Poll `selector` inside the shadow root until `condition` (a JS expression on
// the matched element `el`) is true. Returns a Promise<bool> string for EvalJs.
#define POLL_UNTIL(selector, condition) \
  "new Promise(resolve => {"                        \
  "  const check = () => {"                          \
  "    const el = " SHADOW_QUERY(selector) ";"       \
  "    if (el && (" condition ")) { resolve(true); }" \
  "    else { setTimeout(check, 50); }"              \
  "  };"                                              \
  "  check();"                                        \
  "})"

// Like POLL_UNTIL, but pierces ONE MORE shadow root — into a card component
// (`card`) that lives inside <this-device-section> (T3 moved the card content
// into its own component). Optional-chains the card hop so early polls (before
// the card has rendered) simply retry instead of throwing.
#define POLL_UNTIL_CARD(card, selector, condition)         \
  "new Promise(resolve => {"                               \
  "  const check = () => {"                                \
  "    const el = document.querySelector('dashboard-app')" \
  "      .shadowRoot.querySelector('this-device-section')" \
  "      .shadowRoot.querySelector('" card                 \
  "')"                                                     \
  "      ?.shadowRoot?.querySelector('" selector           \
  "');"                                                    \
  "    if (el && (" condition                              \
  ")) { resolve(true); }"                                  \
  "    else { setTimeout(check, 50); }"                    \
  "  };"                                                   \
  "  check();"                                             \
  "})"

// Poll the SHELL's shadow root — ONE hop — for `selector` until `condition`
// holds. The hamburger and the nav-host live in <dashboard-app> itself (not in
// the section), so this stops at the shell's shadow root. `cs` is
// getComputedStyle(el), so a condition can read the layout the responsive
// @media rules drive (display, position). The element must always be in the
// DOM (visibility toggled by CSS), or the poll never resolves.
#define SHELL_POLL(selector, condition)                             \
  "new Promise(resolve => {"                                        \
  "  const check = () => {"                                         \
  "    const host = document.querySelector('dashboard-app');"       \
  "    const el = host && host.shadowRoot.querySelector('" selector \
  "');"                                                             \
  "    const cs = el && getComputedStyle(el);"                      \
  "    if (el && (" condition                                       \
  ")) { resolve(true); }"                                           \
  "    else { setTimeout(check, 50); }"                             \
  "  };"                                                            \
  "  check();"                                                      \
  "})"

// Like POLL_UNTIL, but the needle is computed at runtime (a localized string)
// rather than a compile-time literal. Polls the shadow-root `selector` until
// its textContent contains `needle`. JsReplace JSON-encodes both the selector
// and the needle, so quotes and any locale characters are escaped safely.
std::string PollUntilTextContains(std::string_view selector,
                                  std::string_view needle) {
  return content::JsReplace(
      "new Promise(resolve => {"
      "  const check = () => {"
      "    const host = document.querySelector('dashboard-app');"
      "    const el = host && host.shadowRoot.querySelector($1);"
      "    if (el && el.textContent.includes($2)) { resolve(true); }"
      "    else { setTimeout(check, 50); }"
      "  };"
      "  check();"
      "})",
      selector, needle);
}

IN_PROC_BROWSER_TEST_F(DashboardBrowserTest, PageLoads) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), GURL(chrome::kChromeUIDashboardURL)));

  content::WebContents* web_contents =
      browser()->tab_strip_model()->GetActiveWebContents();

  // The content region flips aria-busy "true" -> "false" once scripts run and
  // the Mojo data + pref resolve. Reaching "false" proves the page loaded end
  // to end. No dependence on heading text or layout.
  EXPECT_EQ(true, content::EvalJs(web_contents,
                                  POLL_UNTIL("[aria-busy]",
                                             "el.getAttribute('aria-busy') === "
                                             "'false'")));
}

IN_PROC_BROWSER_TEST_F(DashboardBrowserTest, PlatformDisplayed) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), GURL(chrome::kChromeUIDashboardURL)));

  content::WebContents* web_contents =
      browser()->tab_strip_model()->GetActiveWebContents();

  // Platform populates asynchronously from the Mojo system-info response; poll
  // the semantic slot until it has content. It lives in <system-info-card> now.
  EXPECT_EQ(true, content::EvalJs(
                      web_contents,
                      POLL_UNTIL_CARD("system-info-card", "#platform",
                                      "el.textContent.trim().length > 0")));
}

IN_PROC_BROWSER_TEST_F(DashboardBrowserTest, VersionDisplayed) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), GURL(chrome::kChromeUIDashboardURL)));

  content::WebContents* web_contents =
      browser()->tab_strip_model()->GetActiveWebContents();

  // Version is fetched asynchronously over Mojo; poll until the semantic slot
  // is populated. It lives in <system-info-card> now.
  EXPECT_EQ(true, content::EvalJs(
                      web_contents,
                      POLL_UNTIL_CARD("system-info-card", "#version",
                                      "el.textContent.trim().length > 0")));
}

// The browser-tab title must be localized too. The .html shell uses
// `<title>$i18n{dashboardTitle}</title>`, which the WebUIDataSource replaces
// with IDS_DASHBOARD_TITLE at serve time — so no hardcoded English tab title.
IN_PROC_BROWSER_TEST_F(DashboardBrowserTest, TabTitleIsLocalized) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), GURL(chrome::kChromeUIDashboardURL)));

  content::WebContents* web_contents =
      browser()->tab_strip_model()->GetActiveWebContents();

  EXPECT_EQ(l10n_util::GetStringUTF8(IDS_DASHBOARD_TITLE),
            content::EvalJs(web_contents, "document.title").ExtractString());
}

// Persistence (TP-6). gtest's PRE_ mechanism runs PRE_ShowSystemInfoPersists
// first and KEEPS THE SAME profile directory, then runs ShowSystemInfoPersists
// as a simulated restart into that profile. The on-disk Preferences file is
// what carries the value across — this is the real "does the pref survive a
// restart?" test, the automated version of toggling + relaunching by hand.
IN_PROC_BROWSER_TEST_F(DashboardBrowserTest, PRE_ShowSystemInfoPersists) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), GURL(chrome::kChromeUIDashboardURL)));
  content::WebContents* web_contents =
      browser()->tab_strip_model()->GetActiveWebContents();

  // Wait until the page is ready (pref loaded; the toggle defaults to on/true).
  EXPECT_EQ(true, content::EvalJs(web_contents,
                                  POLL_UNTIL("[aria-busy]",
                                             "el.getAttribute('aria-busy') === "
                                             "'false'")));

  // Set the pref the REAL way: click the toggle. This flips the UI
  // optimistically and sends a fire-and-forget Mojo SetShowSystemInfo toward
  // the browser process.
  ASSERT_TRUE(content::ExecJs(web_contents,
                              SHADOW_QUERY("[role=\"switch\"]") ".click()"));

  // The Mojo write is async, so wait until it has actually landed in the pref
  // store before the browser shuts down — otherwise shutdown could beat the
  // write and nothing would persist (the optimistic UI flip is NOT proof the
  // value was saved). RunUntil spins the message loop until the predicate holds
  // (or it times out and fails the expectation).
  ASSERT_TRUE(base::test::RunUntil([&]() {
    return !browser()->GetProfile()->GetPrefs()->GetBoolean(
        dashboard::kDashboardPrefsShowSystemInfo);
  }));
}

IN_PROC_BROWSER_TEST_F(DashboardBrowserTest, ShowSystemInfoPersists) {
  // Simulated restart into the SAME profile. The store must still read false,
  // proving the value survived on disk across the restart...
  EXPECT_FALSE(browser()->GetProfile()->GetPrefs()->GetBoolean(
      dashboard::kDashboardPrefsShowSystemInfo));

  // ...and the UI must reflect it: navigate and confirm the toggle comes up
  // OFF.
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), GURL(chrome::kChromeUIDashboardURL)));
  content::WebContents* web_contents =
      browser()->tab_strip_model()->GetActiveWebContents();
  EXPECT_EQ(true, content::EvalJs(web_contents,
                                  POLL_UNTIL("[role=\"switch\"]",
                                             "el.getAttribute('aria-checked') "
                                             "=== 'false'")));
}

IN_PROC_BROWSER_TEST_F(DashboardBrowserTest, PRE_LastVisitedPersists) {
  EXPECT_TRUE(browser()
                  ->GetProfile()
                  ->GetPrefs()
                  ->GetTime(dashboard::kDashboardPrefsLastVisited)
                  .is_null());

  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), GURL(chrome::kChromeUIDashboardURL)));

  // wait for the pref recordVisit to be set from the Mojo call in the page
  // handler.
  ASSERT_TRUE(base::test::RunUntil([&]() {
    return !browser()
                ->GetProfile()
                ->GetPrefs()
                ->GetTime(dashboard::kDashboardPrefsLastVisited)
                .is_null();
  }));
  content::WebContents* web_contents =
      browser()->tab_strip_model()->GetActiveWebContents();

  // The subtitle must show the localized "first visit" copy. The expected text
  // comes from the SAME IDS_ resource the UI renders, so the assertion stays
  // correct under translation instead of pinning English.
  EXPECT_EQ(true,
            content::EvalJs(web_contents, PollUntilTextContains(
                                              "[data-testid=\"last-visited\"]",
                                              l10n_util::GetStringUTF8(
                                                  IDS_DASHBOARD_FIRST_VISIT))));
}

IN_PROC_BROWSER_TEST_F(DashboardBrowserTest, LastVisitedPersists) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), GURL(chrome::kChromeUIDashboardURL)));

  content::WebContents* web_contents =
      browser()->tab_strip_model()->GetActiveWebContents();

  // After a real visit the subtitle shows the "Last visited: <date>" form. Use
  // the localized message with an empty date substitution ("Last visited: ") as
  // the needle — a locale-correct prefix of whatever date the page formats.
  EXPECT_EQ(true,
            content::EvalJs(web_contents, PollUntilTextContains(
                                              "[data-testid=\"last-visited\"]",
                                              l10n_util::GetStringFUTF8(
                                                  IDS_DASHBOARD_LAST_VISITED_AT,
                                                  std::u16string()))));
}

// Deep-link to a section (T4). Proves two things end to end: the
// WebUIDataSource serves the shell for an arbitrary sub-path (no 404 — the
// default-resource catch-all), AND the client router reads the URL and shows
// that section. "Signed-in devices" is a still-unbuilt section, so its content
// is the localized "coming soon" placeholder. (Weather became a real page in
// T7, so it's no longer the coming-soon example.)
IN_PROC_BROWSER_TEST_F(DashboardBrowserTest, DeepLinkRoutesToSection) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(),
                                           GURL("chrome://dashboard/devices")));
  content::WebContents* web_contents =
      browser()->tab_strip_model()->GetActiveWebContents();

  // The placeholder lives in the shell's shadow root (one hop), so use
  // PollUntilTextContains. The needle is the SAME IDS_ the UI renders.
  EXPECT_EQ(true,
            content::EvalJs(web_contents, PollUntilTextContains(
                                              ".placeholder",
                                              l10n_util::GetStringUTF8(
                                                  IDS_DASHBOARD_COMING_SOON))));
}

// Unknown sub-path (T4): the shell is still served (200, not 404), and the
// client renders a generic "not found" message — never a blank page.
IN_PROC_BROWSER_TEST_F(DashboardBrowserTest, UnknownRouteShowsGenericMessage) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), GURL("chrome://dashboard/does-not-exist")));
  content::WebContents* web_contents =
      browser()->tab_strip_model()->GetActiveWebContents();

  EXPECT_EQ(true, content::EvalJs(web_contents,
                                  PollUntilTextContains(
                                      ".placeholder",
                                      l10n_util::GetStringUTF8(
                                          IDS_DASHBOARD_SECTION_NOT_FOUND))));
}
// Responsive layout (T5). The active section (this-device) is the `standard`
// tier, which collapses the rail into a drawer below 840px. CSS @media queries
// need a REAL viewport, so we resize the browser window with SetBounds BEFORE
// navigating (per skills_page_interactive_uitest.cc) and check the two ends.
// We assert layout facts (display / position), not pixel widths — the window
// manager clamps and adds chrome, so exact widths aren't reliable.

// Narrow window (400px < 700px): the hamburger is shown and the nav sits in
// drawer mode (position:fixed, off the grid) — the in-flow rail is not shown.
IN_PROC_BROWSER_TEST_F(DashboardBrowserTest,
                       NarrowViewportHidesRailShowsHamburger) {
  browser()->GetWindow()->SetBounds(gfx::Rect(0, 0, 400, 800));
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), GURL(chrome::kChromeUIDashboardURL)));
  content::WebContents* web_contents =
      browser()->tab_strip_model()->GetActiveWebContents();

  EXPECT_EQ(true,
            content::EvalJs(web_contents,
                            SHELL_POLL(".hamburger", "cs.display !== 'none'")));
  EXPECT_EQ(true, content::EvalJs(
                      web_contents,
                      SHELL_POLL(".nav-host", "cs.position === 'fixed'")));
}

// Wide window (1280px >= 960px): the rail is in normal flow and the hamburger
// is hidden.
IN_PROC_BROWSER_TEST_F(DashboardBrowserTest, WideViewportShowsRail) {
  browser()->GetWindow()->SetBounds(gfx::Rect(0, 0, 1280, 1024));
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), GURL(chrome::kChromeUIDashboardURL)));
  content::WebContents* web_contents =
      browser()->tab_strip_model()->GetActiveWebContents();

  EXPECT_EQ(true, content::EvalJs(
                      web_contents,
                      SHELL_POLL(".nav-host", "cs.position === 'static'")));
  EXPECT_EQ(true,
            content::EvalJs(web_contents,
                            SHELL_POLL(".hamburger", "cs.display === 'none'")));
}

// Accessibility (T6). Keyboard focus on a nav item + Enter activates it, the
// same as a click. Native <button>s activate on Enter — but only a TRUSTED key
// event triggers that default action, so we send a REAL keypress via
// SimulateKeyPress (a synthetic JS keydown would not activate the button).
IN_PROC_BROWSER_TEST_F(DashboardBrowserTest, EnterKeyActivatesFocusedSection) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), GURL(chrome::kChromeUIDashboardURL)));
  content::WebContents* web_contents =
      browser()->tab_strip_model()->GetActiveWebContents();

  // Wait until the page is ready (inputs after load can be dropped otherwise).
  EXPECT_EQ(true, content::EvalJs(web_contents,
                                  POLL_UNTIL("[aria-busy]",
                                             "el.getAttribute('aria-busy') === "
                                             "'false'")));

  // Move keyboard focus onto the "Signed-in devices" nav item (index 1; a
  // still-unbuilt section that routes to the "coming soon" view). (Weather —
  // index 4 — became a real page in T7, so it's no longer the soon example.)
  ASSERT_TRUE(
      content::ExecJs(web_contents,
                      "document.querySelector('dashboard-app').shadowRoot"
                      ".querySelector('dashboard-nav').shadowRoot"
                      ".querySelectorAll('.nav-item')[1].focus()"));

  // Press Enter for real: the focused button activates -> router navigates.
  content::SimulateKeyPress(web_contents, ui::DomKey::ENTER, ui::DomCode::ENTER,
                            ui::VKEY_RETURN, /*control=*/false, /*shift=*/false,
                            /*alt=*/false, /*command=*/false);

  // The "coming soon" placeholder now shows — proving Enter had the same effect
  // as a click.
  EXPECT_EQ(true,
            content::EvalJs(web_contents, PollUntilTextContains(
                                              ".placeholder",
                                              l10n_util::GetStringUTF8(
                                                  IDS_DASHBOARD_COMING_SOON))));
}

// A weather card the user added is still there after the browser restarts
// (Sprint 9). The cards are kept in the page's local storage, which lives in
// the profile folder. gtest's PRE_ mechanism runs the first half, keeps the
// profile, and runs the second half as a restart into it.
//
// Tests have no network, so this proves that the saved CARD is back, not its
// weather.
IN_PROC_BROWSER_TEST_F(DashboardBrowserTest,
                       PRE_SavedWeatherCardSurvivesRestart) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(),
                                           GURL("chrome://dashboard/weather")));
  content::WebContents* web_contents =
      browser()->tab_strip_model()->GetActiveWebContents();

  // Add Boston the way a user does: open the settings panel, fold out a
  // source, tick the city, press Apply. Apply is what adds the card and saves.
  EXPECT_EQ(true, content::EvalJs(web_contents, R"js(
      (async () => {
        const wait = () => new Promise(resolve => setTimeout(resolve, 50));
        const until = async (find) => {
          for (;;) {
            const found = find();
            if (found) {
              return found;
            }
            await wait();
          }
        };
        const section = await until(
            () => document.querySelector('dashboard-app')
                      ?.shadowRoot?.querySelector('weather-section'));
        // The browser's list of sources and cities has arrived.
        await until(() => section.providers.length > 0);
        section.shadowRoot.querySelector('#chooseCities').click();
        const panel = await until(
            () => section.shadowRoot.querySelector('weather-city-panel')
                      ?.shadowRoot);
        const source = await until(
            () => panel.querySelector(
                '.provider[data-provider-id="open-meteo"]'));
        source.click();
        const box = await until(
            () => panel.querySelector(
                'cr-checkbox.city[data-provider-id="open-meteo"]' +
                '[data-city-id="boston"]'));
        box.click();
        // The tick has reached the panel's count; only then press Apply.
        await until(() => panel.host.selected.has('open-meteo|boston'));
        panel.querySelector('#apply').click();
        await until(
            () => section.shadowRoot.querySelector('weather-city-card'));
        await until(
            () => window.localStorage.getItem('dashboard.weather.state'));
        return true;
      })()
  )js"));

  // The user goes to another section. Then make sure the page's storage is
  // on disk before the browser shuts down.
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), GURL("chrome://dashboard/this-device")));
  web_contents->GetPrimaryMainFrame()->GetStoragePartition()->Flush();
}

IN_PROC_BROWSER_TEST_F(DashboardBrowserTest, SavedWeatherCardSurvivesRestart) {
  // Restarted into the same profile: the Weather page shows a card for Boston.
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(),
                                           GURL("chrome://dashboard/weather")));
  content::WebContents* web_contents =
      browser()->tab_strip_model()->GetActiveWebContents();

  EXPECT_EQ("open-meteo|boston", content::EvalJs(web_contents, R"js(
      new Promise(resolve => {
        const check = () => {
          const card = document.querySelector('dashboard-app')
                           ?.shadowRoot?.querySelector('weather-section')
                           ?.shadowRoot?.querySelector('weather-city-card');
          if (card) {
            resolve(card.dataset.key);
          } else {
            setTimeout(check, 50);
          }
        };
        check();
      })
  )js"));
}

#if !BUILDFLAG(IS_ANDROID) && !BUILDFLAG(IS_CHROMEOS)
// The storage card marks the disk that holds the window's profile folder, in
// every kind of window (Sprint 012, TP-8). The C++ unit test of the page
// handler is handed a folder; this test proves which folder each kind of window
// hands over: a regular window its own, an incognito window its parent's, a
// guest window the guest folder.
//
// Browser tests replace the disk lister with a stand-in that starts empty and
// makes a disk's id from a folder's own path (TestStorageMonitor). So the test
// adds two disks whose ids are the ones the stand-in makes for the two folders:
// a wrong folder marks the other disk, or none.
namespace {

// Adds a disk to the stand-in lister: the disk the stand-in reports for
// `folder`, located at that folder.
void AttachDiskFor(const base::FilePath& folder) {
  storage_monitor::StorageInfo info(
      storage_monitor::StorageInfo::MakeDeviceId(
          storage_monitor::StorageInfo::FIXED_MASS_STORAGE,
          folder.AsUTF8Unsafe()),
      folder.value(), std::u16string(), std::u16string(), std::u16string(), 0);
  // The stand-in lister of every browser test (InProcessBrowserTest installs
  // it), whose receiver is public.
  static_cast<storage_monitor::TestStorageMonitor*>(
      storage_monitor::StorageMonitor::GetInstance())
      ->receiver()
      ->ProcessAttach(info);
}

// Opens the This device page in `window`, waits for the storage card's rows,
// and returns "<rows>|<marked location>|<marked rows>".
std::string MarkedDisk(BrowserWindowInterface* window) {
  if (!ui_test_utils::NavigateToURL(window,
                                    GURL("chrome://dashboard/this-device"))) {
    return "navigation failed";
  }
  return content::EvalJs(window->GetTabStripModel()->GetActiveWebContents(),
                         R"js(
      new Promise(resolve => {
        const check = () => {
          const card = document.querySelector('dashboard-app')
              ?.shadowRoot?.querySelector('this-device-section')
              ?.shadowRoot?.querySelector('disk-card');
          const rows = card?.shadowRoot?.querySelectorAll('.row') ?? [];
          if (rows.length) {
            const marked =
                [...rows].filter(r => r.hasAttribute('data-profile'));
            resolve(`${rows.length}|${marked[0]?.dataset.location ?? ''}|` +
                    `${marked.length}`);
          } else {
            setTimeout(check, 50);
          }
        };
        check();
      })
  )js")
      .ExtractString();
}

}  // namespace

IN_PROC_BROWSER_TEST_F(
    DashboardBrowserTest,
    GetDisksMarksTheRightDiskInRegularIncognitoAndGuestWindows) {
  const base::FilePath regular_folder = browser()->GetProfile()->GetPath();
  const base::FilePath guest_folder =
      g_browser_process->profile_manager()->GetGuestProfilePath();
  ASSERT_NE(regular_folder, guest_folder);
  AttachDiskFor(regular_folder);
  AttachDiskFor(guest_folder);

  const std::string regular_marked =
      "2|" + regular_folder.AsUTF8Unsafe() + "|1";
  const std::string guest_marked = "2|" + guest_folder.AsUTF8Unsafe() + "|1";

  // A regular window: its own folder.
  EXPECT_EQ(regular_marked, MarkedDisk(browser()));
  // An incognito window: its parent's folder.
  EXPECT_EQ(regular_marked,
            MarkedDisk(CreateIncognitoBrowser(browser()->GetProfile())));
  // A guest window: the guest folder.
  EXPECT_EQ(guest_marked, MarkedDisk(CreateGuestBrowser()));
}
#endif  // !BUILDFLAG(IS_ANDROID) && !BUILDFLAG(IS_CHROMEOS)

#undef POLL_UNTIL
#undef POLL_UNTIL_CARD
#undef SHADOW_QUERY
#undef SHELL_POLL
