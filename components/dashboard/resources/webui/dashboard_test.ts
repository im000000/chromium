// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// we want to force inclusion of DashboardAppElement type -- as a type only
// import TSC will remove it, but we need it for the test fixture.
import 'chrome://dashboard/dashboard.js'; // side effect: customElements.define

import {loadTimeData} from '//resources/js/load_time_data.js';
import {BrowserProxy} from 'chrome://dashboard/browser_proxy.js';
import type {DashboardAppElement} from 'chrome://dashboard/dashboard.js';
import type {DashboardNavElement} from 'chrome://dashboard/dashboard_nav.js';
import {formatDiskSize, SHOW_REFRESHING_AFTER_MS} from 'chrome://dashboard/disk_card_model.js';
import {goToSection} from 'chrome://dashboard/router.js';
import type {ThisDeviceSectionElement} from 'chrome://dashboard/this_device_section.js';
import {assertDeepEquals, assertEquals, assertFalse, assertTrue} from 'chrome://webui-test/chai_assert.js';
import {MockTimer} from 'chrome://webui-test/mock_timer.js';
import {microtasksFinished} from 'chrome://webui-test/test_util.js';

import type {City, DiskInfo, ProviderInfo} from './dashboard.mojom-webui.js';
import {TestBrowserProxy} from './test_browser_proxy.js';

// A fake config reply, deliberately out of order: Open-Meteo before National
// Weather Service, and cities not A–Z. Chicago is offered by both providers.
function city(id: string, displayName: string, state: string): City {
  return {id, displayName, state, latitude: 0, longitude: 0};
}

function fakeWeatherConfig(): ProviderInfo[] {
  return [
    {
      id: 'open-meteo',
      displayName: 'Open-Meteo',
      attributionUrl: 'https://open-meteo.com/',
      maxCities: 50,
      cities: [
        city('seattle', 'Seattle', 'WA'),
        city('chicago', 'Chicago', 'IL'),
        city('boston', 'Boston', 'MA'),
      ],
    },
    {
      id: 'nws',
      displayName: 'National Weather Service',
      attributionUrl: 'https://weather.gov',
      maxCities: 10,
      cities: [
        city('new_york', 'New York', 'NY'),
        city('chicago', 'Chicago', 'IL'),
        city('atlanta', 'Atlanta', 'GA'),
      ],
    },
  ];
}

// The disks of the storage card's tests (test plan, "Rows used below"). The
// used parts are 75% and 25% on purpose: at 50% a bar that shows free instead
// of used would look right.
const GIB = 1024n ** 3n;
const TIB = 1024n ** 4n;

function disk(
    location: string, totalBytes: bigint|null, availableBytes: bigint|null,
    isProfileDisk = false, isRemovable = false): DiskInfo {
  return {
    id: location,
    label: '',
    location,
    vendor: '',
    model: '',
    isRemovable,
    isProfileDisk,
    space: totalBytes === null ? null :
                                 {totalBytes, availableBytes: availableBytes!},
  };
}

const HOME = disk('/home/me', 2n * TIB, 512n * GIB, /*isProfileDisk=*/ true);
const USB = disk(
    '/media/usb', 400n * GIB, 300n * GIB, /*isProfileDisk=*/ false,
    /*isRemovable=*/ true);
// `space` is null, not missing: what the generated code hands the page.
const BROKEN = disk('/media/broken', null, null);
// The same sizes as USB, for ties; a capital letter, so a sort that does not
// ignore case puts it first.
const APPS = disk('/Volumes/Apps', 400n * GIB, 300n * GIB);

suite('DashboardTest', function() {
  let element: DashboardAppElement;
  let testProxy: TestBrowserProxy;

  // After 2b the device content lives in <this-device-section>'s shadow root.
  // This pierces to it and waits for its own render (D-3: query paths follow
  // the moved elements; the asserted values are unchanged).
  async function sectionShadow(): Promise<ShadowRoot> {
    const section = element.shadowRoot!.querySelector<ThisDeviceSectionElement>(
        'this-device-section')!;
    await section.updateComplete;
    return section.shadowRoot!;
  }

  // After T3 the card content moved one level deeper into each card's own
  // component (DEC-23). This pierces section → card and waits for the card's
  // render (D-3: query path follows the moved element; assertion unchanged).
  async function cardShadow(tag: string): Promise<ShadowRoot> {
    const sec = await sectionShadow();
    const card =
        sec.querySelector<HTMLElement&{updateComplete: Promise<unknown>}>(tag)!;
    await card.updateComplete;
    return card.shadowRoot!;
  }

  // suiteSetup runs ONCE before all tests.
  // loadTimeData is a singleton — set it up once, not per test.
  suiteSetup(function() {
    loadTimeData.data = {
      // Status strings (pre-existing, real values — out of Sprint 3 scope).
      statusInitializing: 'Initializing...',
      statusReady: 'Ready',
      // T2 / T3.
      showSystemInfo: '⟦SSI⟧',
      lastVisitedAt: 'LV $1',
      firstVisit: '⟦FIRST⟧',
      // T4 — sentinels (D-3): a hardcoded literal would fail the string tests.
      dashboardTitle: '⟦TITLE⟧',
      settingsButtonLabel: '⟦SETTINGS_BTN⟧',
      settingsMenuHeading: '⟦SETTINGS_HD⟧',
      darkMode: '⟦DARK⟧',
      darkModeDescription: '⟦DARK_DESC⟧',
      navThisDevice: '⟦ND⟧',
      navSignedInDevices: '⟦NAV_SID⟧',
      navYourData: '⟦NAV_YD⟧',
      navSitePermissions: '⟦NAV_SP⟧',
      navWeather: '⟦NAV_W⟧',
      navLandmarkLabel: '⟦NAV_LM⟧',
      systemInfoLabel: '⟦SYS⟧',
      platformLabel: '⟦OS⟧',
      architectureLabel: '⟦ARCH⟧',
      versionLabel: '⟦VER⟧',
      systemInfoHiddenNote: '⟦HIDDEN⟧',
      loadingDeviceInfo: '⟦LOADING⟧',
      // T4 routing placeholders.
      comingSoon: '⟦SOON⟧',
      sectionNotFound: '⟦NOTFOUND⟧',
      // T5 — hamburger aria-label.
      openNavigation: '⟦OPEN_NAV⟧',
      // T6a — skip link.
      skipToContent: '⟦SKIP⟧',
      // Sprint 6 T3 — city panel. $1/$2 kept in the sentinels so the tests
      // prove the page passes values as placeholders, not glued strings.
      weatherChooseCities: '⟦W_CHOOSE⟧',
      weatherPanelTitle: '⟦W_PANEL⟧',
      weatherPanelHint: '⟦W_HINT⟧',
      weatherPanelClose: '⟦W_CLOSE⟧',
      weatherSearchCities: '⟦W_SEARCH⟧',
      weatherSearchClear: '⟦W_SEARCH_CLEAR⟧',
      weatherSearchNoMatch: '⟦W_NO_MATCH $1⟧',
      weatherSearchMatches: '⟦W_MATCHES $1⟧',
      weatherProviderTicked: '⟦W_TICKED $1 $2⟧',
      weatherPickedCount: '⟦W_PICKED $1⟧',
      weatherClearPicks: '⟦W_CLEAR_PICKS⟧',
      weatherPanelApply: '⟦W_APPLY⟧',
      weatherPanelCancel: '⟦W_CANCEL⟧',
      // Sprint 9: weather cards. The weather section shows a message or a tile
      // in every test that opens it, so their strings must be here too.
      weatherConditionSunny: '⟦W_CONDITION_SUNNY⟧',
      weatherConditionClear: '⟦W_CONDITION_CLEAR⟧',
      weatherConditionPartlyCloudy: '⟦W_CONDITION_PARTLY_CLOUDY⟧',
      weatherConditionCloudy: '⟦W_CONDITION_CLOUDY⟧',
      weatherConditionFog: '⟦W_CONDITION_FOG⟧',
      weatherConditionHaze: '⟦W_CONDITION_HAZE⟧',
      weatherConditionDrizzle: '⟦W_CONDITION_DRIZZLE⟧',
      weatherConditionRain: '⟦W_CONDITION_RAIN⟧',
      weatherConditionSleet: '⟦W_CONDITION_SLEET⟧',
      weatherConditionSnow: '⟦W_CONDITION_SNOW⟧',
      weatherConditionThunderstorm: '⟦W_CONDITION_THUNDERSTORM⟧',
      weatherConditionUnknown: '⟦W_CONDITION_UNKNOWN⟧',
      weatherTemperatureCelsius: '⟦W_TEMPERATURE_CELSIUS $1⟧',
      weatherUpdating: '⟦W_UPDATING⟧',
      weatherBandNoResponse: '⟦W_BAND_NO_RESPONSE⟧',
      weatherBandCouldNotUpdate: '⟦W_BAND_COULD_NOT_UPDATE⟧',
      weatherBandNotAvailable: '⟦W_BAND_NOT_AVAILABLE⟧',
      weatherBandNoLongerSupported: '⟦W_BAND_NO_LONGER_SUPPORTED⟧',
      weatherSentenceNoResponse: '⟦W_SENTENCE_NO_RESPONSE⟧',
      weatherSentenceCouldNotUpdate: '⟦W_SENTENCE_COULD_NOT_UPDATE⟧',
      weatherSentenceCouldNotGet: '⟦W_SENTENCE_COULD_NOT_GET⟧',
      weatherSentenceNotAvailable: '⟦W_SENTENCE_NOT_AVAILABLE⟧',
      weatherSentenceNoLongerSupported: '⟦W_SENTENCE_NO_LONGER_SUPPORTED⟧',
      weatherRemoveCard: '⟦W_REMOVE_CARD $1 $2⟧',
      weatherEmptyTitle: '⟦W_EMPTY_TITLE⟧',
      weatherEmptyHint: '⟦W_EMPTY_HINT $1⟧',
      weatherLimitReached: '⟦W_LIMIT_REACHED $1⟧',
      weatherSourceNotPickable: '⟦W_SOURCE_NOT_PICKABLE⟧',
      weatherNoCitiesToShow: '⟦W_NO_CITIES_TO_SHOW⟧',
      weatherSpokenUpdating: '⟦W_SPOKEN_UPDATING $1 $2⟧',
      weatherSpokenUpdated: '⟦W_SPOKEN_UPDATED $1 $2⟧',
      weatherSpokenRemoved: '⟦W_SPOKEN_REMOVED $1 $2⟧',
      weatherSpokenProblem: '⟦W_SPOKEN_PROBLEM $1 $2 $3⟧',
      // The storage card (Sprint 12).
      diskCardTitle: '⟦D_TITLE⟧',
      diskScanning: '⟦D_SCANNING⟧',
      diskUnableToLoad: '⟦D_UNABLE⟧',
      diskNoDevices: '⟦D_NONE⟧',
      diskRetry: '⟦D_RETRY⟧',
      diskRefresh: '⟦D_REFRESH⟧',
      diskUpdating: '⟦D_UPDATING⟧',
      diskFreeOfTotal: '⟦D_FREE_OF $1 $2⟧',
      diskUnknown: '⟦D_UNKNOWN⟧',
      diskNoLimit: '⟦D_NO_LIMIT⟧',
      diskColumnLocation: '⟦D_COL_LOC⟧',
      diskColumnFree: '⟦D_COL_FREE⟧',
      diskColumnTotal: '⟦D_COL_TOTAL⟧',
      diskPartUsed: '⟦D_USED $1⟧',
      diskPartFree: '⟦D_FREE $1⟧',
      diskKeyUsed: '⟦D_KEY_USED⟧',
      diskKeyFree: '⟦D_KEY_FREE⟧',
      diskKeyLargest: '⟦D_KEY_LARGEST⟧',
      diskKeyBold: '⟦D_KEY_BOLD⟧',
      diskKeyProfile: '⟦D_KEY_PROFILE $1⟧',
    };
  });

  // setup runs before EACH test.
  // We create a fresh element and a fresh proxy for each test so state
  // doesn't leak between tests. Each test starts with a clean slate.
  setup(async function() {
    testProxy = new TestBrowserProxy();
    BrowserProxy.setInstance(testProxy);

    // Establish a routing context: in the Mocha environment the page's own URL
    // isn't a dashboard section path, so pin it to /this-device before the
    // element (and its startRouter) mount. Routing tests below override this.
    history.replaceState({}, '', '/this-device');

    // Create the element programmatically — don't rely on it being in the HTML.
    // document.body.appendChild triggers connectedCallback.
    element = document.createElement('dashboard-app') as DashboardAppElement;
    document.body.appendChild(element);

    // Wait for the first render. At this point connectedCallback has run
    // synchronously up to the `await Promise.all(...)` line — it set the
    // loading strings and is now blocked waiting for testProxy's Promises.
    await microtasksFinished();
  });

  // teardown runs after EACH test.
  // Remove the element from the DOM and reset BrowserProxy so the next test
  // gets a clean state.
  teardown(function() {
    element.remove();
    BrowserProxy.setInstance(null);
  });


  // Loading contract: before Mojo responds, the content region is busy and the
  // status overlay is present. Keys off [aria-busy]/[role], not copy or layout.
  test('IsBusyBeforeMojoResponds', async function() {
    const shadow = await sectionShadow();
    const main =
        shadow.querySelector('[aria-busy]');  // attribute, not a class name
    assertTrue(!!main);
    assertEquals('true', main!.getAttribute('aria-busy'));
    assertTrue(!!shadow.querySelector(
        '[role="status"]'));  // the spinner announces itself
  });

  // Ready contract: after all three resolve, busy clears and real data lands in
  // its semantic slots. includes() tolerates surrounding labels/whitespace.
  test('ShowsDataWhenReady', async function() {
    testProxy.resolveVersion({
      version: '120.0.6099.109',
      buildDate: '',
      channel: 'stable',
      name: 'Chromium',
    });
    testProxy.resolveSystemInfo(
        {os: 'Linux', architecture: 'x86_64', platform: 1});
    testProxy.resolveDashboardPrefs({showSystemInfo: true, lastVisited: ''});
    await microtasksFinished();

    const shadow = await sectionShadow();
    assertEquals(
        'false',
        shadow.querySelector('[aria-busy]')!.getAttribute(
            'aria-busy'));  // ready (aria-busy stays on the section's <main>)
    const card = await cardShadow('system-info-card');
    assertTrue(card.querySelector('#version')!.textContent!.includes(
        '120.0.6099.109'));
    assertTrue(card.querySelector('#platform')!.textContent!.includes('Linux'));
    assertTrue(
        card.querySelector('#architecture')!.textContent!.includes('x86_64'));
  });

  test('ToggleReflectsPrefOnLoad', async function() {
    // 1. Unblock connectedCallback's Promise.all — resolve BOTH data reads.
    // Simulate the C++ handler responding with data.
    testProxy.resolveVersion({
      version: '120.0.6099.109',
      buildDate: '',
      channel: 'stable',
      name: 'Chromium',
    });
    testProxy.resolveSystemInfo({
      os: 'Linux',
      architecture: 'x86_64',
      platform: 1,  // kLinux
    });
    testProxy.resolveDashboardPrefs({showSystemInfo: true, lastVisited: ''});

    // Promise.all resolves when all resolve. Wait for Lit to re-render.
    await microtasksFinished();


    // 4. Assert the toggle is in the on/checked state.
    const shadow = await sectionShadow();
    const toggle = shadow.querySelector('button[role="switch"]');
    assertTrue(!!toggle);
    assertEquals('true', toggle!.getAttribute('aria-checked'));
  });

  test('TogglingWritesPref', async function() {
    // get to the loaded state with the toggle ON (pref true)
    testProxy.resolveVersion(
        {version: '1', buildDate: '', channel: 'stable', name: 'Chromium'});
    testProxy.resolveSystemInfo(
        {os: 'Linux', architecture: 'x86_64', platform: 1});
    testProxy.resolveDashboardPrefs({showSystemInfo: true, lastVisited: ''});
    await microtasksFinished();

    // act: user flips the toggle (the click dispatches toggle-system-info UP to
    // the shell, which writes the pref)
    const shadow = await sectionShadow();
    const toggle =
        shadow.querySelector<HTMLButtonElement>('button[role="switch"]')!;
    toggle.click();

    // assert: the command fired exactly once, with false (true → click → false)
    assertEquals(1, testProxy.showSystemInfoCalls.length);
    assertEquals(false, testProxy.showSystemInfoCalls[0]);
  });

  test('RecordsVisitOnceOnLoad', async function() {
    // wait for data to come in
    // 1. Unblock connectedCallback's Promise.all — resolve BOTH data reads.
    // Simulate the C++ handler responding with data.
    testProxy.resolveVersion({
      version: '120.0.6099.109',
      buildDate: '',
      channel: 'stable',
      name: 'Chromium',
    });
    testProxy.resolveSystemInfo({
      os: 'Linux',
      architecture: 'x86_64',
      platform: 1,  // kLinux
    });
    testProxy.resolveDashboardPrefs(
        {showSystemInfo: false, lastVisited: '2026-01-15T10:00:00.000Z'});

    await microtasksFinished();

    // assert: that we call recordVisit() after we have received the prefs.
    assertEquals(1, testProxy.recordVisitCalls);
  });

  test('ShowSystemInfoLabelComesFromLoadTimeData', async function() {
    // fully render (mirrors the other tests)
    testProxy.resolveVersion(
        {version: '1', buildDate: '', channel: 'stable', name: 'Chromium'});
    testProxy.resolveSystemInfo(
        {os: 'Linux', architecture: 'x86_64', platform: 1});
    testProxy.resolveDashboardPrefs({showSystemInfo: true, lastVisited: ''});
    await microtasksFinished();

    const shadow = await sectionShadow();
    // visible label is sourced from loadTimeData (the sentinel), not a literal
    const label = shadow.querySelector('.pl');
    assertTrue(!!label);
    assertEquals('⟦SSI⟧', label!.textContent!.trim());

    // ...and the SAME key drives the toggle's aria-label (one id, two uses)
    const toggle = shadow.querySelector('button[role="switch"]');
    assertTrue(!!toggle);
    assertEquals('⟦SSI⟧', toggle!.getAttribute('aria-label'));
  });

  test('LastVisitedUsesPlaceholderMessage', async function() {
    const shadow = element.shadowRoot!;
    testProxy.resolveVersion(
        {version: '1', buildDate: '', channel: 'stable', name: 'Chromium'});
    testProxy.resolveSystemInfo(
        {os: 'Linux', architecture: 'x86_64', platform: 1});
    testProxy.resolveDashboardPrefs(
        {showSystemInfo: true, lastVisited: '2026-01-15T10:00:00.000Z'});
    await microtasksFinished();

    const sub = shadow.querySelector('[data-testid="last-visited"]')!;
    const expected =
        'LV ' + new Date('2026-01-15T10:00:00.000Z').toLocaleString();
    assertEquals(
        expected, sub.textContent!.trim());  // $1 substituted + sourced
  });

  test('FirstVisitComesFromLoadTimeData', async function() {
    const shadow = element.shadowRoot!;
    testProxy.resolveVersion(
        {version: '1', buildDate: '', channel: 'stable', name: 'Chromium'});
    testProxy.resolveSystemInfo(
        {os: 'Linux', architecture: 'x86_64', platform: 1});
    testProxy.resolveDashboardPrefs({showSystemInfo: true, lastVisited: ''});
    await microtasksFinished();

    const sub = shadow.querySelector('[data-testid="last-visited"]')!;
    assertEquals('⟦FIRST⟧', sub.textContent!.trim());
  });

  test('NavLabelsComeFromLoadTimeData', async function() {
    const shadow = element.shadowRoot!;
    testProxy.resolveVersion(
        {version: '1', buildDate: '', channel: 'stable', name: 'Chromium'});
    testProxy.resolveSystemInfo(
        {os: 'Linux', architecture: 'x86_64', platform: 1});
    testProxy.resolveDashboardPrefs({showSystemInfo: true, lastVisited: ''});
    await microtasksFinished();

    // The first nav item ("This device") reads its label from loadTimeData.
    // The nav moved into <dashboard-nav>'s shadow root, so pierce one more
    // level (D-3: query path updated, the asserted sentinel value is
    // unchanged).
    const nav = shadow.querySelector<DashboardNavElement>('dashboard-nav');
    await nav!.updateComplete;  // let the nested nav finish its own render
    const firstNavLabel = nav!.shadowRoot!.querySelector('.nav-item span');
    assertTrue(!!firstNavLabel);
    assertEquals('⟦ND⟧', firstNavLabel!.textContent!.trim());
  });

  test('CardLabelsComeFromLoadTimeData', async function() {
    testProxy.resolveVersion(
        {version: '1', buildDate: '', channel: 'stable', name: 'Chromium'});
    testProxy.resolveSystemInfo(
        {os: 'Linux', architecture: 'x86_64', platform: 1});
    testProxy.resolveDashboardPrefs({showSystemInfo: true, lastVisited: ''});
    await microtasksFinished();

    // The platform row label reads from the reused IDS_DASHBOARD_CARD_PLATFORM.
    // The card content moved into <system-info-card>'s shadow root (D-3).
    const card = await cardShadow('system-info-card');
    const platformRowLabel = card.querySelector('.row .k');
    assertTrue(!!platformRowLabel);
    assertEquals('⟦OS⟧', platformRowLabel!.textContent!.trim());
  });

  // ----- Section routing (T4) -----

  // Clicking a nav item routes to it: the URL updates AND the section switches
  // (Weather is a "soon" section, so it switches to the "coming soon" view).
  test('NavClickRoutesToSection', async function() {
    const nav = element.shadowRoot!.querySelector<DashboardNavElement>(
        'dashboard-nav')!;
    await nav.updateComplete;
    // NAV_SECTIONS order: [this-device, devices, your-data, permissions,
    // weather]. "Signed-in devices" (index 1) is still an unbuilt section, so
    // it routes to the "coming soon" view. (Weather became a real page in T7.)
    const soonBtn =
        nav.shadowRoot!.querySelectorAll<HTMLButtonElement>('.nav-item')[1]!;
    soonBtn.click();
    await microtasksFinished();

    assertTrue(location.pathname.endsWith('/devices'));
    const placeholder = element.shadowRoot!.querySelector('.placeholder');
    assertTrue(!!placeholder);
    assertEquals('⟦SOON⟧', placeholder!.textContent!.trim());
  });

  // Back returns to the previous section — URL and view together.
  test('BackButtonRestoresPreviousSection', async function() {
    const nav = element.shadowRoot!.querySelector<DashboardNavElement>(
        'dashboard-nav')!;
    await nav.updateComplete;
    nav.shadowRoot!.querySelectorAll<HTMLButtonElement>(
                       '.nav-item')[4]!.click();
    await microtasksFinished();
    assertTrue(location.pathname.endsWith('/weather'));

    // history.back() fires popstate asynchronously — wait for it explicitly.
    const popped = new Promise<void>(resolve => {
      window.addEventListener('popstate', () => resolve(), {once: true});
    });
    history.back();
    await popped;
    await microtasksFinished();

    assertTrue(location.pathname.endsWith('/this-device'));
    assertTrue(!!element.shadowRoot!.querySelector('this-device-section'));
  });

  // Deep-link: loading directly at /weather shows that section on first paint,
  // not the default this-device section.
  test('DeepLinkOpensSection', async function() {
    // Deep-link to a still-unbuilt section (Signed-in devices) → the "coming
    // soon" view on first paint. (Weather became a real page in T7.)
    history.replaceState({}, '', '/devices');
    const el = document.createElement('dashboard-app') as DashboardAppElement;
    document.body.appendChild(el);
    await microtasksFinished();

    assertFalse(!!el.shadowRoot!.querySelector('this-device-section'));
    const placeholder = el.shadowRoot!.querySelector('.placeholder');
    assertTrue(!!placeholder);
    assertEquals('⟦SOON⟧', placeholder!.textContent!.trim());
    el.remove();
  });

  // Unknown route → a generic "not found" message, never a blank page.
  test('UnknownRouteShowsGenericMessage', async function() {
    history.replaceState({}, '', '/does-not-exist');
    const el = document.createElement('dashboard-app') as DashboardAppElement;
    document.body.appendChild(el);
    await microtasksFinished();

    const placeholder = el.shadowRoot!.querySelector('.placeholder');
    assertTrue(!!placeholder);
    assertEquals('⟦NOTFOUND⟧', placeholder!.textContent!.trim());
    el.remove();
  });

  // ----- Responsive drawer (T5) -----

  // The hamburger opens the nav drawer and the scrim (outside click) closes it.
  // This is the toggle *behavior* — pure state, not layout — so it's
  // viewport-independent: the `.open` class + scrim key off drawerOpen_, which
  // the click flips at any width. (The width-driven rail-hide is CSS, verified
  // in the integration browsertest instead.)
  test('HamburgerTogglesDrawer', async function() {
    testProxy.resolveVersion(
        {version: '1', buildDate: '', channel: 'stable', name: 'Chromium'});
    testProxy.resolveSystemInfo(
        {os: 'Linux', architecture: 'x86_64', platform: 1});
    testProxy.resolveDashboardPrefs({showSystemInfo: true, lastVisited: ''});
    await microtasksFinished();

    const shadow = element.shadowRoot!;
    const hamburger = shadow.querySelector<HTMLButtonElement>('.hamburger');
    assertTrue(!!hamburger);  // the narrow-screen menu control exists

    const navHost = shadow.querySelector('.nav-host')!;
    // Closed to start: no open class, no scrim.
    assertFalse(navHost.classList.contains('open'));
    assertFalse(!!shadow.querySelector('.scrim'));

    // Open: click the hamburger.
    hamburger!.click();
    await microtasksFinished();
    assertTrue(navHost.classList.contains('open'));
    assertTrue(!!shadow.querySelector('.scrim'));

    // Dismiss via outside/close: click the scrim.
    shadow.querySelector<HTMLElement>('.scrim')!.click();
    await microtasksFinished();
    assertFalse(navHost.classList.contains('open'));
    assertFalse(!!shadow.querySelector('.scrim'));
  });

  // ----- Accessibility (T6) -----

  // Exactly the active nav item carries aria-current="page"; the others don't.
  test('ActiveSectionHasAriaCurrent', async function() {
    testProxy.resolveVersion(
        {version: '1', buildDate: '', channel: 'stable', name: 'Chromium'});
    testProxy.resolveSystemInfo(
        {os: 'Linux', architecture: 'x86_64', platform: 1});
    testProxy.resolveDashboardPrefs({showSystemInfo: true, lastVisited: ''});
    await microtasksFinished();

    const nav = element.shadowRoot!.querySelector<DashboardNavElement>(
        'dashboard-nav')!;
    await nav.updateComplete;
    const items = Array.from(nav.shadowRoot!.querySelectorAll('.nav-item'));
    const current =
        items.filter(i => i.getAttribute('aria-current') === 'page');
    assertEquals(1, current.length);  // exactly one active
    // ...and it's the default section (this-device, the first item).
    assertEquals('page', items[0]!.getAttribute('aria-current'));
  });

  // Escape closes an open drawer. The keydown is dispatched from within the
  // drawer (composed, so it bubbles to the shell's handler) — the real path a
  // keyboard user takes with focus trapped inside.
  test('EscapeClosesDrawer', async function() {
    testProxy.resolveVersion(
        {version: '1', buildDate: '', channel: 'stable', name: 'Chromium'});
    testProxy.resolveSystemInfo(
        {os: 'Linux', architecture: 'x86_64', platform: 1});
    testProxy.resolveDashboardPrefs({showSystemInfo: true, lastVisited: ''});
    await microtasksFinished();

    const shadow = element.shadowRoot!;
    shadow.querySelector<HTMLButtonElement>('.hamburger')!.click();
    await microtasksFinished();
    assertTrue(shadow.querySelector('.nav-host')!.classList.contains('open'));

    const nav = shadow.querySelector('dashboard-nav')!;
    nav.dispatchEvent(new KeyboardEvent(
        'keydown', {key: 'Escape', bubbles: true, composed: true}));
    await microtasksFinished();

    assertFalse(shadow.querySelector('.nav-host')!.classList.contains('open'));
    assertFalse(!!shadow.querySelector('.scrim'));
  });

  // Opening the drawer makes it modal: the rest of the shell is inert, focus
  // moves into the drawer, and Tab from the last item wraps back to the first
  // (never escaping to the covered page). (Trap logic is viewport-independent.)
  test('OpenDrawerTrapsFocus', async function() {
    testProxy.resolveVersion(
        {version: '1', buildDate: '', channel: 'stable', name: 'Chromium'});
    testProxy.resolveSystemInfo(
        {os: 'Linux', architecture: 'x86_64', platform: 1});
    testProxy.resolveDashboardPrefs({showSystemInfo: true, lastVisited: ''});
    await microtasksFinished();

    const shadow = element.shadowRoot!;
    shadow.querySelector<HTMLButtonElement>('.hamburger')!.click();
    await microtasksFinished();

    // The rest of the shell is inert (unreachable behind the modal drawer).
    assertTrue(shadow.querySelector('.topbar')!.hasAttribute('inert'));
    assertTrue(shadow.querySelector('.content-pane')!.hasAttribute('inert'));

    // Focus moved into the drawer (its first nav item).
    const nav = shadow.querySelector<DashboardNavElement>('dashboard-nav')!;
    await nav.updateComplete;
    const items =
        Array.from(nav.shadowRoot!.querySelectorAll<HTMLElement>('.nav-item'));
    const first = items[0]!;
    const last = items[items.length - 1]!;
    assertEquals(first, nav.shadowRoot!.activeElement);

    // Tab off the last focusable wraps back into the drawer, not out to the
    // page behind it.
    last.focus();
    nav.dispatchEvent(new KeyboardEvent(
        'keydown', {key: 'Tab', bubbles: true, composed: true}));
    await microtasksFinished();
    assertEquals(first, nav.shadowRoot!.activeElement);
  });

  // The skip link is the first thing you Tab to (it precedes the header), and
  // activating it jumps focus past the nav straight to the content region — so
  // keyboard users don't tab through the whole nav on every visit.
  test('SkipLinkMovesFocusToContent', async function() {
    testProxy.resolveVersion(
        {version: '1', buildDate: '', channel: 'stable', name: 'Chromium'});
    testProxy.resolveSystemInfo(
        {os: 'Linux', architecture: 'x86_64', platform: 1});
    testProxy.resolveDashboardPrefs({showSystemInfo: true, lastVisited: ''});
    await microtasksFinished();

    const shadow = element.shadowRoot!;
    const skip = shadow.querySelector<HTMLButtonElement>('.skip-link');
    assertTrue(!!skip);

    // It comes before the header in DOM order (so it's the first tab stop).
    const topbar = shadow.querySelector('.topbar')!;
    assertTrue(
        !!(skip!.compareDocumentPosition(topbar) &
           Node.DOCUMENT_POSITION_FOLLOWING));

    // Activating it moves focus to the content region.
    skip!.click();
    await microtasksFinished();
    assertEquals(shadow.querySelector('.content-pane'), shadow.activeElement);
  });

  // ----- Weather city panel (Sprint 6 T3) -----
  //
  // DOM contract the panel must meet (requirements Step 10):
  //   <weather-section>:  #chooseCities (gear, aria-expanded),
  //   <weather-city-panel> <weather-city-panel>:
  //     .provider[data-provider-id][aria-expanded]  > .provider-name,
  //     .provider-count cr-checkbox.city[data-provider-id][data-city-id] >
  //     .city-name #search (input), #clearSearch, #noMatch, #pickedCount,
  //     #clearPicks

  type Updatable = HTMLElement&{updateComplete: Promise<unknown>};
  type Checkbox = HTMLElement&{checked: boolean};

  async function clickNav(index: number) {
    const nav = element.shadowRoot!.querySelector<DashboardNavElement>(
        'dashboard-nav')!;
    await nav.updateComplete;
    nav.shadowRoot!.querySelectorAll<HTMLButtonElement>(
                       '.nav-item')[index]!.click();
    await microtasksFinished();
  }

  // Weather is nav item 4 (NAV_SECTIONS order).
  async function goToWeather(): Promise<Updatable> {
    await clickNav(4);
    const section =
        element.shadowRoot!.querySelector<Updatable>('weather-section')!;
    await section.updateComplete;
    return section;
  }

  // Goes to Weather, answers the config request, presses the gear, and returns
  // the section and the panel's shadow root.
  async function openPanel(reply: ProviderInfo[] = fakeWeatherConfig()) {
    const section = await goToWeather();
    testProxy.resolveWeatherConfig(reply);
    await microtasksFinished();
    section.shadowRoot!.querySelector<HTMLElement>('#chooseCities')!.click();
    await microtasksFinished();
    const panel =
        section.shadowRoot!.querySelector<Updatable>('weather-city-panel')!;
    await panel.updateComplete;
    return {section, root: panel.shadowRoot!};
  }

  function providerRow(root: ShadowRoot, id: string): HTMLElement|null {
    return root.querySelector<HTMLElement>(
        `.provider[data-provider-id="${id}"]`);
  }

  function providerNames(root: ShadowRoot): string[] {
    return Array.from(root.querySelectorAll('.provider .provider-name'))
        .map(e => e.textContent!.trim());
  }

  function cityBox(
      root: ShadowRoot, providerId: string, cityId: string): Checkbox|null {
    return root.querySelector<Checkbox>(
        `cr-checkbox.city[data-provider-id="${providerId}"]` +
        `[data-city-id="${cityId}"]`);
  }

  function cityNames(root: ShadowRoot, providerId: string): string[] {
    return Array
        .from(root.querySelectorAll(
            `cr-checkbox.city[data-provider-id="${providerId}"] .city-name`))
        .map(e => e.textContent!.trim());
  }

  async function typeSearch(root: ShadowRoot, text: string) {
    const input = root.querySelector<HTMLInputElement>('#search')!;
    input.value = text;
    input.dispatchEvent(new Event('input', {bubbles: true, composed: true}));
    await microtasksFinished();
  }

  async function pressEscape(root: ShadowRoot) {
    root.querySelector<HTMLInputElement>('#search')!.dispatchEvent(
        new KeyboardEvent(
            'keydown', {key: 'Escape', bubbles: true, composed: true}));
    await microtasksFinished();
  }

  // Sorted A–Z whatever order the browser sends; asked for once per page load,
  // only when Weather is first shown.
  test('WeatherPanelListsProvidersAndCitiesSortedByName', async function() {
    // On This device: Weather not shown yet, so nothing asked.
    assertEquals(0, testProxy.getWeatherConfigCalls);

    const reply = fakeWeatherConfig();
    const {section, root} = await openPanel(reply);
    assertEquals(
        '⟦W_CHOOSE⟧',
        section.shadowRoot!.querySelector('#chooseCities')!.getAttribute(
            'aria-label'));

    // Providers A–Z (the reply sent Open-Meteo first).
    assertDeepEquals(
        ['National Weather Service', 'Open-Meteo'], providerNames(root));

    // Open both; each lists its cities A–Z (the reply was out of order).
    providerRow(root, 'nws')!.click();
    providerRow(root, 'open-meteo')!.click();
    await microtasksFinished();
    assertDeepEquals(
        ['Atlanta', 'Chicago', 'New York'], cityNames(root, 'nws'));
    assertDeepEquals(
        ['Boston', 'Chicago', 'Seattle'], cityNames(root, 'open-meteo'));

    // The page sorted a copy: the reply itself is untouched.
    assertEquals('open-meteo', reply[0]!.id);
    assertEquals('seattle', reply[0]!.cities[0]!.id);

    // Leave Weather and come back: still one request.
    await clickNav(0);
    await goToWeather();
    assertEquals(1, testProxy.getWeatherConfigCalls);
  });

  // Search: any case, "contains"; every provider with a match opens with only
  // the matches; others hide; clearing restores the user's own folds.
  test('WeatherPanelSearchShowsOnlyMatchesAndRestoresFolds', async function() {
    const {section, root} = await openPanel();
    providerRow(root, 'open-meteo')!.click();  // the user's own fold
    await microtasksFinished();

    await typeSearch(root, 'CHI');
    assertDeepEquals(
        ['National Weather Service', 'Open-Meteo'], providerNames(root));
    assertEquals(
        'true', providerRow(root, 'nws')!.getAttribute('aria-expanded'));
    assertDeepEquals(['Chicago'], cityNames(root, 'nws'));
    assertDeepEquals(['Chicago'], cityNames(root, 'open-meteo'));

    // A provider with no match is hidden.
    await typeSearch(root, 'bos');
    assertDeepEquals(['Open-Meteo'], providerNames(root));
    assertDeepEquals(['Boston'], cityNames(root, 'open-meteo'));

    // No match anywhere: the message, with the text as a placeholder.
    await typeSearch(root, 'zzz');
    assertEquals(0, providerNames(root).length);
    assertEquals(
        '⟦W_NO_MATCH zzz⟧',
        root.querySelector('#noMatch')!.textContent!.trim());

    // Clear (×): search empty, folds back to what the user had.
    root.querySelector<HTMLElement>('#clearSearch')!.click();
    await microtasksFinished();
    assertEquals('', root.querySelector<HTMLInputElement>('#search')!.value);
    assertEquals(
        'false', providerRow(root, 'nws')!.getAttribute('aria-expanded'));
    assertEquals(
        'true', providerRow(root, 'open-meteo')!.getAttribute('aria-expanded'));

    // Escape clears the search first, then closes the panel.
    await typeSearch(root, 'chi');
    await pressEscape(root);
    assertEquals('', root.querySelector<HTMLInputElement>('#search')!.value);
    await pressEscape(root);
    assertEquals(
        'false',
        section.shadowRoot!.querySelector('#chooseCities')!.getAttribute(
            'aria-expanded'));
  });

  // Ticks: the box follows each click, counts update, a search survives a
  // tick, the same city from two providers is two separate picks, and
  // "Clear picks" unticks everything.
  test('WeatherPanelTicksToggleACityAndKeepTheSearch', async function() {
    const {root} = await openPanel();
    providerRow(root, 'open-meteo')!.click();
    await microtasksFinished();

    const count = () =>
        providerRow(root, 'open-meteo')!.querySelector('.provider-count')!
            .textContent!.trim();
    const picked = () =>
        root.querySelector('#pickedCount')!.textContent!.trim();

    cityBox(root, 'open-meteo', 'boston')!.click();
    await microtasksFinished();
    assertTrue(cityBox(root, 'open-meteo', 'boston')!.checked);
    assertEquals('⟦W_TICKED 1 3⟧', count());
    assertEquals('⟦W_PICKED 1⟧', picked());

    cityBox(root, 'open-meteo', 'boston')!.click();
    await microtasksFinished();
    assertFalse(cityBox(root, 'open-meteo', 'boston')!.checked);
    assertEquals('⟦W_TICKED 0 3⟧', count());
    assertEquals('⟦W_PICKED 0⟧', picked());

    // Tick while searching: the search text stays.
    await typeSearch(root, 'chi');
    cityBox(root, 'nws', 'chicago')!.click();
    await microtasksFinished();
    assertEquals('chi', root.querySelector<HTMLInputElement>('#search')!.value);
    assertTrue(cityBox(root, 'nws', 'chicago')!.checked);
    assertFalse(cityBox(root, 'open-meteo', 'chicago')!.checked);

    root.querySelector<HTMLElement>('#clearPicks')!.click();
    await microtasksFinished();
    assertFalse(cityBox(root, 'nws', 'chicago')!.checked);
    assertEquals('⟦W_PICKED 0⟧', picked());
  });

  // FormatDiskSizeDividesBy1024AndShowsAtMostOneDecimal (Sprint 12, test plan
  // TP-1). The size rule of the storage card. Each value was worked out from
  // the rule with Node. Browser tests follow the machine's language: these
  // are the en-US forms.
  test('FormatDiskSizeDividesBy1024AndShowsAtMostOneDecimal', function() {
    // A full disk has 0 available.
    assertEquals('0 MB', formatDiskSize(0n));
    // 992 MiB: the smallest unit; no decimal from 100 up.
    assertEquals('992 MB', formatDiskSize(1040187392n));
    // 1023 GiB: just before the unit changes.
    assertEquals('1,023 GB', formatDiskSize(1098437885952n));
    // 1 TiB: just where it changes.
    assertEquals('1 TB', formatDiskSize(1099511627776n));
    // 1.5 TiB: one decimal.
    assertEquals('1.5 TB', formatDiskSize(1649267441664n));
  });

  // The storage card (Sprint 12). The page is opened with "This device" shown
  // and "Show system info" on, so the card asks for the disks.
  async function openWithDiskCardShown(): Promise<void> {
    testProxy.resolveVersion(
        {version: '1', buildDate: '', channel: 'stable', name: 'Chromium'});
    testProxy.resolveSystemInfo(
        {os: 'Linux', architecture: 'x86_64', platform: 1});
    testProxy.resolveDashboardPrefs({showSystemInfo: true, lastVisited: ''});
    await microtasksFinished();
  }

  function diskRows(card: ShadowRoot): HTMLElement[] {
    return Array.from(
        card.querySelectorAll<HTMLElement>('[role="row"][data-location]'));
  }

  function diskRow(card: ShadowRoot, location: string): HTMLElement {
    const row = diskRows(card).find(r => r.dataset['location'] === location);
    assertTrue(!!row, `no row for ${location}`);
    return row!;
  }

  // DiskCardShowsFreeAndTotalSpaceAndMarksTheProfileDisk (test plan TP-4).
  test(
      'DiskCardShowsFreeAndTotalSpaceAndMarksTheProfileDisk', async function() {
        await openWithDiskCardShown();
        assertEquals(1, testProxy.getDisksCalls);

        // Before the answer: the waiting sign only.
        let card = await cardShadow('disk-card');
        const scanning = card.querySelector('#scanning');
        assertTrue(!!scanning);
        assertEquals('status', scanning!.getAttribute('role'));
        assertEquals('⟦D_SCANNING⟧', scanning!.textContent!.trim());
        assertEquals(0, diskRows(card).length);

        testProxy.resolveGetDisks([HOME, USB]);
        await microtasksFinished();
        card = await cardShadow('disk-card');

        assertEquals(
            '⟦D_TITLE⟧', card.querySelector('.card-h')!.textContent!.trim());
        assertFalse(!!card.querySelector('#scanning'));
        assertEquals(2, diskRows(card).length);

        const home = diskRow(card, '/home/me');
        assertEquals(
            '⟦D_FREE_OF 512 GB 2 TB⟧',
            home.querySelector('.sizes')!.textContent!.trim());
        assertEquals(
            '75', home.querySelector('.bar')!.getAttribute('data-used'));
        assertEquals(
            '/home/me', home.querySelector('.loc')!.getAttribute('title'));

        const usb = diskRow(card, '/media/usb');
        assertEquals(
            '⟦D_FREE_OF 300 GB 400 GB⟧',
            usb.querySelector('.sizes')!.textContent!.trim());
        assertEquals(
            '25', usb.querySelector('.bar')!.getAttribute('data-used'));

        // The mark is on the profile's disk only, and the bold key explains it.
        assertTrue(home.hasAttribute('data-profile'));
        assertFalse(usb.hasAttribute('data-profile'));
        const key = card.querySelector('#profile-key');
        assertTrue(!!key);
        assertEquals('⟦D_KEY_PROFILE ⟦D_KEY_BOLD⟧⟧', key!.textContent!.trim());
        assertEquals('⟦D_KEY_BOLD⟧', key!.querySelector('b')!.textContent);

        // Each row is a tab stop; focus shows its strip, and only its strip.
        assertEquals('0', home.getAttribute('tabindex'));
        home.focus();
        await microtasksFinished();
        assertTrue(!!home.querySelector('.strip'));
        assertFalse(!!usb.querySelector('.strip'));
        home.blur();
        await microtasksFinished();
        assertFalse(!!home.querySelector('.strip'));
      });

  // DiskCardShowsUnknownForADiskWithoutSpace (test plan TP-5).
  test('DiskCardShowsUnknownForADiskWithoutSpace', async function() {
    await openWithDiskCardShown();
    testProxy.resolveGetDisks([BROKEN, USB]);
    await microtasksFinished();
    const card = await cardShadow('disk-card');

    const broken = diskRow(card, '/media/broken');
    assertEquals(
        '⟦D_UNKNOWN⟧', broken.querySelector('.sizes')!.textContent!.trim());
    assertFalse(!!broken.querySelector('.bar'));
    broken.focus();
    await microtasksFinished();
    assertFalse(!!broken.querySelector('.strip'));

    const usb = diskRow(card, '/media/usb');
    assertEquals(
        '⟦D_FREE_OF 300 GB 400 GB⟧',
        usb.querySelector('.sizes')!.textContent!.trim());
    // The unknown disk is left out of the scale, so the USB disk is the
    // largest: its block is the whole bar.
    assertEquals('100', usb.querySelector('.bar')!.getAttribute('data-block'));
  });

  // DiskCardShowsNoDisksMessageForAnEmptyList (test plan TP-6).
  test('DiskCardShowsNoDisksMessageForAnEmptyList', async function() {
    await openWithDiskCardShown();
    testProxy.resolveGetDisks([]);
    await microtasksFinished();
    const card = await cardShadow('disk-card');

    assertEquals('⟦D_NONE⟧', card.querySelector('#none')!.textContent!.trim());
    assertEquals(0, diskRows(card).length);
    assertFalse(!!card.querySelector('#scanning'));
  });

  function refreshButton(card: ShadowRoot): HTMLButtonElement {
    const button = card.querySelector<HTMLButtonElement>('#refresh');
    assertTrue(!!button);
    return button!;
  }

  async function clickSwitch(): Promise<void> {
    const shadow = await sectionShadow();
    shadow.querySelector<HTMLButtonElement>('button[role="switch"]')!.click();
    await microtasksFinished();
  }

  // Leaves "This device" for Weather and comes back.
  async function leaveAndReturn(): Promise<void> {
    goToSection('weather');
    await microtasksFinished();
    goToSection('this-device');
    await microtasksFinished();
  }

  // GetDisksIsNotCalledAgainWhenTheUserLeavesAndReturns (test plan TP-2).
  test('GetDisksIsNotCalledAgainWhenTheUserLeavesAndReturns', async function() {
    await openWithDiskCardShown();
    assertEquals(1, testProxy.getDisksCalls);

    // The wait survives leaving the section.
    await leaveAndReturn();
    assertTrue(!!(await cardShadow('disk-card')).querySelector('#scanning'));

    testProxy.resolveGetDisks([HOME]);
    await microtasksFinished();

    await leaveAndReturn();
    diskRow(await cardShadow('disk-card'), '/home/me');

    await clickSwitch();
    await clickSwitch();
    diskRow(await cardShadow('disk-card'), '/home/me');

    // The browser tab hidden and shown again.
    document.dispatchEvent(new Event('visibilitychange'));
    await microtasksFinished();
    diskRow(await cardShadow('disk-card'), '/home/me');

    assertEquals(1, testProxy.getDisksCalls);
  });

  // GetDisksIsNotCalledUntilTheDiskCardIsVisible (test plan TP-3).
  test('GetDisksIsNotCalledUntilTheDiskCardIsVisible', async function() {
    // Case 1: the switch is off in the saved settings.
    await microtasksFinished();
    assertEquals(0, testProxy.getDisksCalls);  // the settings have not arrived
    testProxy.resolveVersion(
        {version: '1', buildDate: '', channel: 'stable', name: 'Chromium'});
    testProxy.resolveSystemInfo(
        {os: 'Linux', architecture: 'x86_64', platform: 1});
    testProxy.resolveDashboardPrefs({showSystemInfo: false, lastVisited: ''});
    await microtasksFinished();
    assertEquals(0, testProxy.getDisksCalls);
    assertFalse(!!(await sectionShadow()).querySelector('disk-card'));
    await clickSwitch();
    assertEquals(1, testProxy.getDisksCalls);

    // Case 2: the page opens on Weather. A new page with its own stand-in, so
    // the first page above cannot call it.
    element.remove();
    testProxy = new TestBrowserProxy();
    BrowserProxy.setInstance(testProxy);
    history.replaceState({}, '', '/weather');
    element = document.createElement('dashboard-app') as DashboardAppElement;
    document.body.appendChild(element);
    await openWithDiskCardShown();
    assertEquals(0, testProxy.getDisksCalls);
    goToSection('this-device');
    await microtasksFinished();
    assertEquals(1, testProxy.getDisksCalls);
  });

  // RefreshDisksKeepsOldRowsUntilNewRowsArrive (test plan TP-7).
  test('RefreshDisksKeepsOldRowsUntilNewRowsArrive', async function() {
    await openWithDiskCardShown();
    testProxy.resolveGetDisks([HOME, USB]);
    await microtasksFinished();
    let card = await cardShadow('disk-card');

    refreshButton(card).click();
    await microtasksFinished();
    refreshButton(card).click();  // a second press while the call is out
    await microtasksFinished();
    card = await cardShadow('disk-card');
    assertEquals(2, testProxy.getDisksCalls);
    assertEquals(2, diskRows(card).length);
    assertTrue(refreshButton(card).disabled);

    // The answer replaces all the rows at once, sorted by location with case
    // ignored: /media/usb before /Volumes/Apps.
    const usbLessFree = disk(
        '/media/usb', 400n * GIB, 100n * GIB, /*isProfileDisk=*/ false,
        /*isRemovable=*/ true);
    testProxy.resolveGetDisks([APPS, usbLessFree]);
    await microtasksFinished();
    card = await cardShadow('disk-card');
    assertDeepEquals(
        ['/media/usb', '/Volumes/Apps'],
        diskRows(card).map(r => r.dataset['location']));
    assertEquals(
        '⟦D_FREE_OF 100 GB 400 GB⟧',
        diskRow(card, '/media/usb')
            .querySelector('.sizes')!.textContent!.trim());
    assertFalse(refreshButton(card).disabled);
  });

  // DiskCardShowsRetryMessageWhenGetDisksIsRejected (test plan TP-9).
  test('DiskCardShowsRetryMessageWhenGetDisksIsRejected', async function() {
    await openWithDiskCardShown();
    testProxy.rejectGetDisks();
    await microtasksFinished();
    let card = await cardShadow('disk-card');

    assertEquals(
        '⟦D_UNABLE⟧', card.querySelector('#unable')!.textContent!.trim());
    assertEquals(0, diskRows(card).length);
    assertFalse(!!card.querySelector('#scanning'));
    assertFalse(
        !!card.querySelector('#failed-icon'));  // that is TP-25, with rows

    refreshButton(card).click();
    await microtasksFinished();
    card = await cardShadow('disk-card');
    assertEquals(2, testProxy.getDisksCalls);
    assertTrue(!!card.querySelector('#scanning'));
    assertFalse(!!card.querySelector('#unable'));
  });

  // The sort (Sprint 12, step 6). Every test leaves nothing saved behind.
  const SORT_KEY = 'dashboard.disk_card.state';
  teardown(function() {
    window.localStorage.removeItem(SORT_KEY);
  });

  // First by location, last by free space: an order that tells the two apart.
  const DATA = disk('/data', 100n * GIB, 10n * GIB);

  function rowOrder(card: ShadowRoot): string[] {
    return diskRows(card).map(r => r.dataset['location']!);
  }

  function columnHeader(card: ShadowRoot, column: string): HTMLElement {
    const header = card.querySelector<HTMLElement>(
        `[role="columnheader"][data-column="${column}"]`);
    assertTrue(!!header, `no column header for ${column}`);
    return header!;
  }

  async function clickColumn(column: string): Promise<void> {
    const card = await cardShadow('disk-card');
    columnHeader(card, column).querySelector('button')!.click();
    await microtasksFinished();
  }

  // The sorted column and its way, as a screen reader hears them; the other
  // columns must say nothing.
  function assertSortedBy(card: ShadowRoot, column: string, way: string) {
    for (const c of ['location', 'free', 'total']) {
      const sort = columnHeader(card, c).getAttribute('aria-sort');
      assertEquals(c === column ? way : null, sort, `aria-sort of ${c}`);
    }
  }

  // A new page over the old one, as when the user opens the page again.
  function reopenPage(): void {
    element.remove();
    testProxy = new TestBrowserProxy();
    BrowserProxy.setInstance(testProxy);
    history.replaceState({}, '', '/this-device');
    element = document.createElement('dashboard-app') as DashboardAppElement;
    document.body.appendChild(element);
  }

  async function showDisks(disks: DiskInfo[]): Promise<ShadowRoot> {
    await openWithDiskCardShown();
    testProxy.resolveGetDisks(disks);
    await microtasksFinished();
    return cardShadow('disk-card');
  }

  // DiskCardSortsByLocationAscendingByDefault (test plan TP-11).
  test('DiskCardSortsByLocationAscendingByDefault', async function() {
    const card = await showDisks([USB, HOME, APPS]);
    assertDeepEquals(
        ['/home/me', '/media/usb', '/Volumes/Apps'], rowOrder(card));
    assertSortedBy(card, 'location', 'ascending');
  });

  // DiskCardColumnClickSortsAscendingThenDescending (test plan TP-12).
  test('DiskCardColumnClickSortsAscendingThenDescending', async function() {
    await showDisks([HOME, USB, APPS]);

    await clickColumn('total');
    let card = await cardShadow('disk-card');
    assertDeepEquals(
        ['/media/usb', '/Volumes/Apps', '/home/me'], rowOrder(card));
    assertSortedBy(card, 'total', 'ascending');

    await clickColumn('total');
    card = await cardShadow('disk-card');
    assertEquals('/home/me', rowOrder(card)[0]);
    assertSortedBy(card, 'total', 'descending');

    // A new column starts going up, whatever way the last one pointed.
    await clickColumn('free');
    card = await cardShadow('disk-card');
    assertDeepEquals(
        ['/media/usb', '/Volumes/Apps', '/home/me'], rowOrder(card));
    assertSortedBy(card, 'free', 'ascending');
  });

  // DiskCardColumnNamesAreButtonsWithTheirSortState (test plan TP-15).
  test('DiskCardColumnNamesAreButtonsWithTheirSortState', async function() {
    let card = await showDisks([HOME, USB]);
    const names = new Map([
      ['location', '⟦D_COL_LOC⟧'],
      ['free', '⟦D_COL_FREE⟧'],
      ['total', '⟦D_COL_TOTAL⟧'],
    ]);
    for (const [column, name] of names) {
      const button = columnHeader(card, column).querySelector('button');
      // A real button: Enter and Space press it, with no code of ours.
      assertTrue(!!button, `${column} is not a button`);
      assertTrue(button!.textContent!.includes(name));
    }
    assertSortedBy(card, 'location', 'ascending');

    // Enter on a native button is a click; the test presses it that way.
    const free = columnHeader(card, 'free').querySelector('button')!;
    free.focus();
    free.click();
    await microtasksFinished();
    card = await cardShadow('disk-card');
    assertSortedBy(card, 'free', 'ascending');
    assertDeepEquals(['/media/usb', '/home/me'], rowOrder(card));
  });

  // DiskCardStorageSavesAndRestoresTheSort (test plan TP-16).
  test('DiskCardStorageSavesAndRestoresTheSort', async function() {
    window.localStorage.removeItem(SORT_KEY);
    let card = await showDisks([HOME, DATA]);
    assertDeepEquals(['/data', '/home/me'], rowOrder(card));

    await clickColumn('free');
    await clickColumn('free');
    const saved = JSON.parse(window.localStorage.getItem(SORT_KEY)!);
    assertEquals('number', typeof saved.version);
    assertEquals('free', saved.diskSortColumn);
    assertEquals(false, saved.diskSortAscending);

    reopenPage();
    card = await showDisks([HOME, DATA]);
    assertDeepEquals(['/home/me', '/data'], rowOrder(card));
    assertSortedBy(card, 'free', 'descending');
  });

  // DiskCardStorageFallsBackToLocationAscendingAndNeverThrows (TP-17).
  test(
      'DiskCardStorageFallsBackToLocationAscendingAndNeverThrows',
      async function() {
        // Each bad value would sort by Free, going down, if it were used.
        const badValues: Array<string|null> = [
          null,
          '{oops',
          JSON.stringify(
              {version: 99, diskSortColumn: 'free', diskSortAscending: false}),
          JSON.stringify(
              {version: 1, diskSortColumn: 'size', diskSortAscending: false}),
        ];
        for (const value of badValues) {
          if (value === null) {
            window.localStorage.removeItem(SORT_KEY);
          } else {
            window.localStorage.setItem(SORT_KEY, value);
          }
          reopenPage();
          const card = await showDisks([HOME, DATA]);
          assertDeepEquals(
              ['/data', '/home/me'], rowOrder(card), `saved: ${value}`);
          assertSortedBy(card, 'location', 'ascending');
        }

        // Storage that cannot be written to: the sort still works.
        const realSetItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function() {
          throw new Error('storage is full');
        };
        try {
          await clickColumn('free');
        } finally {
          Storage.prototype.setItem = realSetItem;
        }
        const card = await cardShadow('disk-card');
        assertDeepEquals(['/data', '/home/me'], rowOrder(card));
        assertSortedBy(card, 'free', 'ascending');
      });

  // DiskCardShowsColumnNamesOnlyWithTwoOrMoreRows (test plan TP-18).
  test('DiskCardShowsColumnNamesOnlyWithTwoOrMoreRows', async function() {
    let card = await showDisks([USB]);
    assertEquals(0, card.querySelectorAll('[role="columnheader"]').length);

    refreshButton(card).click();
    await microtasksFinished();
    testProxy.resolveGetDisks([HOME, USB]);
    await microtasksFinished();
    card = await cardShadow('disk-card');
    assertEquals(3, card.querySelectorAll('[role="columnheader"]').length);
  });

  // The bars and the keys (Sprint 12, step 7).
  const ZERO = disk('/mnt/zero', 0n, 0n);
  const UNLIMITED = disk('/mnt/unlimited', 2n ** 64n - 1n, 2n ** 64n - 1n);

  // Refresh, and the answer given: the same card, new rows.
  async function answerAgain(disks: DiskInfo[]): Promise<ShadowRoot> {
    refreshButton(await cardShadow('disk-card')).click();
    await microtasksFinished();
    testProxy.resolveGetDisks(disks);
    await microtasksFinished();
    return cardShadow('disk-card');
  }

  // DiskCardShowsLargestDiskKeyOnlyWhenTotalsDiffer (test plan TP-19).
  test('DiskCardShowsLargestDiskKeyOnlyWhenTotalsDiffer', async function() {
    let card = await showDisks([HOME, USB]);
    assertEquals(
        '⟦D_KEY_USED⟧', card.querySelector('#key-used')!.textContent!.trim());
    assertEquals(
        '⟦D_KEY_FREE⟧', card.querySelector('#key-free')!.textContent!.trim());
    assertEquals(
        '⟦D_KEY_LARGEST⟧',
        card.querySelector('#key-line')!.textContent!.trim());

    card = await answerAgain([USB, APPS]);  // both 400 GB
    assertTrue(!!card.querySelector('#key-used'));
    assertTrue(!!card.querySelector('#key-free'));
    assertFalse(!!card.querySelector('#key-line'));

    card = await answerAgain([USB]);
    assertTrue(!!card.querySelector('#key-used'));
    assertFalse(!!card.querySelector('#key-line'));
  });

  // DiskCardShowsBoldKeyOnlyWhenAProfileDiskIsListed (test plan TP-20).
  test('DiskCardShowsBoldKeyOnlyWhenAProfileDiskIsListed', async function() {
    let card = await showDisks([HOME, USB]);
    assertTrue(!!card.querySelector('#profile-key'));

    card = await answerAgain([USB, APPS]);
    assertFalse(!!card.querySelector('#profile-key'));
    assertFalse(diskRows(card).some(r => r.hasAttribute('data-profile')));
  });

  // DiskCardDrawsNoBarForAZeroTotalOrNoLimit (test plan TP-22).
  test('DiskCardDrawsNoBarForAZeroTotalOrNoLimit', async function() {
    const card = await showDisks([ZERO, UNLIMITED, USB]);

    const zero = diskRow(card, '/mnt/zero');
    assertEquals(
        '⟦D_FREE_OF 0 MB 0 MB⟧',
        zero.querySelector('.sizes')!.textContent!.trim());
    assertFalse(!!zero.querySelector('.bar'));

    const unlimited = diskRow(card, '/mnt/unlimited');
    assertEquals(
        '⟦D_NO_LIMIT⟧', unlimited.querySelector('.sizes')!.textContent!.trim());
    assertFalse(!!unlimited.querySelector('.bar'));

    // Neither is on the scale, so the USB disk is the largest.
    const usb = diskRow(card, '/media/usb');
    assertEquals('100', usb.querySelector('.bar')!.getAttribute('data-block'));

    for (const row of [zero, unlimited]) {
      row.focus();
      await microtasksFinished();
      assertFalse(!!row.querySelector('.strip'), row.dataset['location']);
    }
  });

  // Refreshing and a failed refresh (Sprint 12, step 8).

  // The real timer, saved before any test puts in the mock clock:
  // microtasksFinished() waits on setTimeout, which the mock clock holds.
  const realSetTimeout = window.setTimeout.bind(window);
  async function drawnUnderMockClock(): Promise<ShadowRoot> {
    await new Promise<void>(resolve => realSetTimeout(() => resolve(), 0));
    return cardShadow('disk-card');
  }

  // RefreshSpinnerShowsOnlyAfterOneSecondAndStaysUntilTheAnswer (TP-10).
  test(
      'RefreshSpinnerShowsOnlyAfterOneSecondAndStaysUntilTheAnswer',
      async function() {
        await showDisks([HOME, USB]);
        const clock = new MockTimer();
        clock.install();
        try {
          // Case 1, a quick answer: never a spinner.
          refreshButton(await drawnUnderMockClock()).click();
          clock.tick(SHOW_REFRESHING_AFTER_MS / 2);
          let card = await drawnUnderMockClock();
          assertFalse(!!card.querySelector('#updating'));
          testProxy.resolveGetDisks([HOME, USB]);
          card = await drawnUnderMockClock();
          clock.tick(2 * SHOW_REFRESHING_AFTER_MS);
          card = await drawnUnderMockClock();
          assertFalse(!!card.querySelector('#updating'));

          // Case 2, a slow answer: the spinner, for as long as it takes.
          refreshButton(card).click();
          clock.tick(2 * SHOW_REFRESHING_AFTER_MS);
          card = await drawnUnderMockClock();
          const updating = card.querySelector('#updating');
          assertTrue(!!updating);
          assertEquals('status', updating!.getAttribute('role'));
          assertEquals('⟦D_UPDATING⟧', updating!.textContent!.trim());

          clock.tick(10 * 60 * 1000);
          card = await drawnUnderMockClock();
          assertTrue(!!card.querySelector('#updating'));
          assertEquals(2, diskRows(card).length);
          assertFalse(!!card.querySelector('#failed-icon'));
          assertFalse(!!card.querySelector('#unable'));

          testProxy.resolveGetDisks([HOME, USB]);
          card = await drawnUnderMockClock();
          assertFalse(!!card.querySelector('#updating'));
          assertEquals(3, testProxy.getDisksCalls);
        } finally {
          clock.uninstall();
        }
      });

  // RefreshFailureKeepsRowsAndShowsRetryIcon (test plan TP-25).
  test('RefreshFailureKeepsRowsAndShowsRetryIcon', async function() {
    let card = await showDisks([HOME, USB]);
    refreshButton(card).click();
    await microtasksFinished();
    testProxy.rejectGetDisks();
    await microtasksFinished();
    card = await cardShadow('disk-card');

    assertEquals(2, diskRows(card).length);
    assertFalse(!!card.querySelector('#updating'));
    const icon = card.querySelector<HTMLButtonElement>('#failed-icon');
    assertTrue(!!icon);
    assertEquals('⟦D_UNABLE⟧', icon!.getAttribute('aria-label'));
    // The message waits for the icon.
    assertFalse(!!card.querySelector('#failed-pop'));

    icon!.click();
    await microtasksFinished();
    card = await cardShadow('disk-card');
    const pop = card.querySelector('#failed-pop');
    assertTrue(!!pop);
    assertTrue(pop!.textContent!.includes('⟦D_UNABLE⟧'));
    const retry = pop!.querySelector<HTMLButtonElement>('#retry');
    assertEquals('⟦D_RETRY⟧', retry!.textContent!.trim());

    retry!.click();
    await microtasksFinished();
    card = await cardShadow('disk-card');
    assertEquals(3, testProxy.getDisksCalls);  // the first load, then two
    assertFalse(!!card.querySelector('#failed-icon'));
    assertFalse(!!card.querySelector('#failed-pop'));
    assertEquals(2, diskRows(card).length);
    assertTrue(refreshButton(card).disabled);  // refreshing, as in TP-10
  });

  // CardsKeepTheirWidthHeightAndGap (test plan TP-26, changed 2026-12-13 on
  // the user's word). The layout, read from the page: a lost stylesheet must
  // fail here, not only by eye.
  test('CardsKeepTheirWidthHeightAndGap', async function() {
    await showDisks([HOME, USB]);
    const section = await sectionShadow();
    const cards = section.querySelector<HTMLElement>('.cards')!;
    const style = getComputedStyle(cards);
    assertEquals('grid', style.display);
    assertEquals('16px', style.rowGap);
    assertEquals('16px', style.columnGap);

    const system =
        section.querySelector('system-info-card')!.getBoundingClientRect();
    const storage = section.querySelector('disk-card')!.getBoundingClientRect();
    // Every card 350 px wide, whatever the window; narrower only when the
    // page itself is.
    const width = Math.min(350, cards.clientWidth);
    assertEquals(width, Math.round(system.width), 'system card width');
    assertEquals(width, Math.round(storage.width), 'storage card width');
    // Every card one common height (200 px) at least: System exactly.
    assertEquals(200, Math.round(system.height), 'system card height');
    // Side by side when the page is wide enough, Storage on the right and the
    // gap between them; otherwise one column, System first and the gap above.
    if (Math.round(storage.top) === Math.round(system.top)) {
      assertEquals(16, Math.round(storage.left - system.right));
    } else {
      assertEquals(16, Math.round(storage.top - system.bottom));
    }
    // The storage card is a whole number of common heights: n * 200 + (n - 1)
    // * 16.
    const n = (storage.height + 16) / (200 + 16);
    assertEquals(
        Math.round(n), Number(n.toFixed(2)), `height ${storage.height}`);
  });

  // DiskCardWithOneDiskFitsOneCommonHeight (test plan TP-27). The common
  // height is set from the storage card with one disk; a font or a word that
  // makes it taller must fail here.
  test('DiskCardWithOneDiskFitsOneCommonHeight', async function() {
    const card = await showDisks([HOME]);
    const section = await sectionShadow();
    const storage = section.querySelector<HTMLElement>('disk-card')!;
    assertEquals(200, Math.round(storage.getBoundingClientRect().height));
    const rows = card.querySelector<HTMLElement>('.rows')!;
    assertTrue(
        rows.scrollHeight <= rows.clientHeight,
        `rows ${rows.scrollHeight}px in ${rows.clientHeight}px`);
    // The system card fits the same height.
    const system = section.querySelector<HTMLElement>('system-info-card')!;
    assertTrue(
        system.scrollHeight <= system.clientHeight,
        `system ${system.scrollHeight}px in ${system.clientHeight}px`);
  });

  // DiskCardPutsTheSizesUnderTheLocation (test plan TP-28).
  test('DiskCardPutsTheSizesUnderTheLocation', async function() {
    const card = await showDisks([HOME]);
    const loc = card.querySelector('.row .loc')!.getBoundingClientRect();
    const sizes = card.querySelector('.row .sizes')!.getBoundingClientRect();
    assertTrue(
        sizes.top >= loc.bottom - 0.5,
        `sizes at ${sizes.top}, location ends at ${loc.bottom}`);
    assertEquals(Math.round(loc.left), Math.round(sizes.left));
  });

  // Eight disks: more than one height above the system card.
  const EIGHT =
      Array.from({length: 8}, (_, i) => disk(`/media/disk${i}`, TIB, GIB));

  async function nextFrame(): Promise<void> {
    await new Promise(resolve => requestAnimationFrame(resolve));
    await microtasksFinished();
  }

  // DiskCardIsCutToOneHeightAboveSystemAndScrolls (test plan TP-35).
  test('DiskCardIsCutToOneHeightAboveSystemAndScrolls', async function() {
    const card = await showDisks(EIGHT);
    // The card reports its height when it renders; the section's new packing
    // is drawn in the frames that follow.
    await nextFrame();
    await nextFrame();
    const section = await sectionShadow();
    const system =
        section.querySelector('system-info-card')!.getBoundingClientRect();
    const storage = section.querySelector('disk-card')!.getBoundingClientRect();
    assertEquals(
        Math.round(system.top), Math.round(storage.top),
        'the test window has room for two columns');
    // Two common heights: one above System.
    assertEquals(2 * 200 + 16, Math.round(storage.height));
    const rows = card.querySelector<HTMLElement>('.rows')!;
    assertTrue(
        rows.scrollHeight > rows.clientHeight,
        `rows ${rows.scrollHeight}px in ${rows.clientHeight}px`);
  });

  // CardsAreaScrollsAndThePageHeadStays (test plan TP-36).
  test('CardsAreaScrollsAndThePageHeadStays', async function() {
    await showDisks([HOME, USB]);
    const host =
        element.shadowRoot!.querySelector<HTMLElement>('this-device-section')!;
    // A short window: the section's area is less than one card high.
    host.style.height = '300px';
    await nextFrame();
    const section = await sectionShadow();
    const cards = section.querySelector<HTMLElement>('.cards')!;
    const head = section.querySelector<HTMLElement>('.page-head')!;
    assertTrue(
        cards.scrollHeight > cards.clientHeight,
        `cards ${cards.scrollHeight}px in ${cards.clientHeight}px`);
    const headTop = head.getBoundingClientRect().top;
    cards.scrollTop = 100;
    await nextFrame();
    assertTrue(cards.scrollTop > 0, 'the cards area scrolls');
    assertEquals(headTop, head.getBoundingClientRect().top, 'the head stays');
    host.style.height = '';
  });

  // A row's strip (shown on hover or focus) stays inside the list: showing it
  // never gives the list, or the cards area, anything to scroll sideways, and
  // never makes the list taller. Hover, not focus: a focus event needs the
  // test window to have focus, which browser_tests does not promise.
  test('DiskCardNeverScrollsSideways', async function() {
    const card = await showDisks([HOME, USB]);
    const section = await sectionShadow();
    const cards = section.querySelector<HTMLElement>('.cards')!;
    const rows = card.querySelector<HTMLElement>('.rows')!;
    for (const row of diskRows(card)) {
      const where = row.dataset['location'];
      row.dispatchEvent(new MouseEvent('mouseenter'));
      await microtasksFinished();
      const strip = row.querySelector('.strip');
      assertTrue(!!strip, `strip shown on ${where}`);
      // Inside its row on every side, so it adds no width and no height
      // (half a pixel allowed for rounding).
      const s = strip!.getBoundingClientRect();
      const r = row.getBoundingClientRect();
      assertTrue(
          s.left >= r.left - 0.5 && s.right <= r.right + 0.5 &&
              s.bottom <= r.bottom + 0.5,
          `strip ${s.left}-${s.right}, ${s.bottom} in row ${r.left}-${
              r.right}, ${r.bottom} on ${where}`);
      assertEquals(rows.clientWidth, rows.scrollWidth, `list width, ${where}`);
      assertEquals(
          cards.clientWidth, cards.scrollWidth, `cards area width, ${where}`);
      row.dispatchEvent(new MouseEvent('mouseleave'));
      await microtasksFinished();
    }
  });

  // Chrome draws scroll bars in the page's colour scheme: dark ones in the
  // dark theme, light ones in the light theme.
  test('DarkThemeGivesDarkScrollBars', async function() {
    const card = await showDisks([HOME, USB]);
    const rows = card.querySelector<HTMLElement>('.rows')!;
    assertEquals('light', getComputedStyle(rows).colorScheme);

    // The page's own control: open ⋯ Settings, flip the Dark mode switch,
    // close the menu.
    const toggleDarkMode = async () => {
      const settings =
          element.shadowRoot!.querySelector<HTMLButtonElement>('button.ov')!;
      settings.click();
      await microtasksFinished();
      element.shadowRoot!
          .querySelector<HTMLButtonElement>(
              '.menu button[role="switch"]')!.click();
      await microtasksFinished();
      settings.click();
      await microtasksFinished();
    };
    await toggleDarkMode();
    assertEquals('dark', element.getAttribute('data-theme'));
    assertEquals('dark', getComputedStyle(rows).colorScheme);

    await toggleDarkMode();
    assertEquals('light', element.getAttribute('data-theme'));
    assertEquals('light', getComputedStyle(rows).colorScheme);
  });

  // The section is rebuilt when the user comes back from another section; the
  // new storage card measures the same disks and gets the same height, with
  // no hover or click.
  test('DiskCardKeepsItsHeightAfterLeavingAndReturning', async function() {
    await showDisks(EIGHT);
    await nextFrame();
    await nextFrame();
    const height = async () => {
      const card = (await sectionShadow()).querySelector('disk-card')!;
      return Math.round(card.getBoundingClientRect().height);
    };
    // Two common heights on the first visit.
    assertEquals(2 * 200 + 16, await height(), 'first visit');

    await leaveAndReturn();
    await nextFrame();
    await nextFrame();
    assertEquals(2 * 200 + 16, await height(), 'after leaving and returning');
  });
});
