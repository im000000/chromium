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
import type {ThisDeviceSectionElement} from 'chrome://dashboard/this_device_section.js';
import {assertDeepEquals, assertEquals, assertFalse, assertTrue} from 'chrome://webui-test/chai_assert.js';
import {microtasksFinished} from 'chrome://webui-test/test_util.js';

import type {City, ProviderInfo} from './dashboard.mojom-webui.js';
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
      moreDeviceFacts: '⟦MDF⟧',
      moreDeviceFactsNote: '⟦MDF_NOTE⟧',
      soonBadge: '⟦LATER⟧',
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

  test('SoonBadgeComesFromLoadTimeData', async function() {
    testProxy.resolveVersion(
        {version: '1', buildDate: '', channel: 'stable', name: 'Chromium'});
    testProxy.resolveSystemInfo(
        {os: 'Linux', architecture: 'x86_64', platform: 1});
    testProxy.resolveDashboardPrefs({showSystemInfo: true, lastVisited: ''});
    await microtasksFinished();

    // The "coming later" badge reads from loadTimeData, not a hardcoded
    // literal. It moved into <more-facts-card>'s shadow root (D-3).
    const card = await cardShadow('more-facts-card');
    const badge = card.querySelector('.soon-tag');
    assertTrue(!!badge);
    assertEquals('⟦LATER⟧', badge!.textContent!.trim());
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
});
