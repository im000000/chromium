// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// WeatherSectionTest: the weather section on the page, with the shared test
// proxy standing in for the browser.
//
// Each test mounts <weather-section> by itself and hands it a list of sources
// and cities, as the shell does. Local storage is the real one, cleared before
// and after every test. The test plan (the sprint's test-plan.md) holds what
// each test must prove, under the same name.
//
// Time: the section reads the page's clock, so a saved stamp is written
// relative to it. "Well inside" a limit is half of its constant, "well past"
// is double. The tree's fake clock stands in for the page's timers.

// Registers <weather-section> and the elements it uses.
import 'chrome://dashboard/weather_section.js';

import {loadTimeData} from '//resources/js/load_time_data.js';
import {BrowserProxy} from 'chrome://dashboard/browser_proxy.js';
import {WeatherCondition, WeatherErrorCode} from 'chrome://dashboard/dashboard.mojom-webui.js';
import type {City, LocationResult, ProviderInfo, WeatherReading, WeatherResultGroup} from 'chrome://dashboard/dashboard.mojom-webui.js';
import {cardsFromSavedState, MAX_RETRIES, REFRESH_CHECK_INTERVAL_MS, RETRY_WINDOW_MS, SHOW_NO_RESPONSE_AFTER_WAITING_MS, SHOW_UPDATING_AFTER_WAITING_MS, toSavedState, WEATHER_REFRESH_INTERVAL_MS} from 'chrome://dashboard/weather_card_model.js';
import type {Card, CardProvider} from 'chrome://dashboard/weather_card_model.js';
import {readWeatherState, WEATHER_STATE_KEY, writeWeatherState} from 'chrome://dashboard/weather_card_storage.js';
import type {WeatherCityCardElement} from 'chrome://dashboard/weather_city_card.js';
import type {WeatherSectionElement} from 'chrome://dashboard/weather_section.js';
import {assertDeepEquals, assertEquals, assertFalse, assertTrue} from 'chrome://webui-test/chai_assert.js';
import {MockTimer} from 'chrome://webui-test/mock_timer.js';
import {eventToPromise, microtasksFinished} from 'chrome://webui-test/test_util.js';

import {TestBrowserProxy} from './test_browser_proxy.js';

// Any fixed time, in milliseconds, for a tile that is drawn by itself.
const T = 1764230400000;

// The two sources and five cities, with the values the browser's list holds
// (components/dashboard/weather/weather_config.h). Tulsa is made up: it is in
// a saved state and not in the list.
const OPEN_METEO: CardProvider = {
  id: 'open-meteo',
  displayName: 'Open-Meteo',
  attributionUrl: 'https://open-meteo.com/',
};
const NWS: CardProvider = {
  id: 'nws',
  displayName: 'National Weather Service',
  attributionUrl: 'https://weather.gov',
};

function place(
    id: string, displayName: string, state: string, latitude: number,
    longitude: number): City {
  return {id, displayName, state, latitude, longitude};
}

const BOSTON = place('boston', 'Boston', 'MA', 42.3601, -71.0589);
const CHICAGO = place('chicago', 'Chicago', 'IL', 41.8781, -87.6298);
const DENVER = place('denver', 'Denver', 'CO', 39.7392, -104.9903);
const NEW_YORK = place('new-york', 'New York', 'NY', 40.7128, -74.0060);
const SEATTLE = place('seattle', 'Seattle', 'WA', 47.6062, -122.3321);
const TULSA = place('tulsa', 'Tulsa', 'OK', 36.154, -95.9928);

const LISTED_CITIES: City[] = [BOSTON, CHICAGO, DENVER, NEW_YORK, SEATTLE];

function source(
    provider: CardProvider, maxCities: number,
    cities: City[] = LISTED_CITIES): ProviderInfo {
  return {...provider, maxCities, cities: cities.map(c => ({...c}))};
}

// The browser's list: both sources offer the same cities, with their real
// limits.
function browsersList(): ProviderInfo[] {
  return [source(OPEN_METEO, 50), source(NWS, 10)];
}

function card(
    provider: CardProvider, city: City, more: Partial<Card> = {}): Card {
  return {provider: {...provider}, city: {...city}, supported: true, ...more};
}

function reading(
    temperatureCelsius: number, condition: WeatherCondition,
    isDaytime: boolean = true): WeatherReading {
  return {temperatureCelsius, condition, isDaytime, windSpeedKmh: null};
}

// The browser's answer for one city: weather, or an error.
function weatherFor(cityId: string, weather: WeatherReading): LocationResult {
  return {
    cityId,
    result:
        {weather: {reading: weather, fetchedAt: '2026-11-27T09:00:00.000Z'}},
  };
}

function errorFor(cityId: string, code: WeatherErrorCode): LocationResult {
  return {cityId, result: {error: {code, retryable: false}}};
}

function group(
    providerId: string, ...results: LocationResult[]): WeatherResultGroup {
  return {requestId: 1, providerId, results};
}

// Weather that is old enough to be asked for again, and weather that is not.
function oldWeather(weather: WeatherReading): Partial<Card> {
  return {weather, weatherAt: Date.now() - 2 * WEATHER_REFRESH_INTERVAL_MS};
}

function freshWeather(weather: WeatherReading): Partial<Card> {
  return {weather, weatherAt: Date.now() - WEATHER_REFRESH_INTERVAL_MS / 2};
}

// Puts cards in local storage, as an earlier visit would have left them.
function save(...cards: Card[]) {
  writeWeatherState(toSavedState(cards));
}

// The cards that are in local storage now.
function savedCards(): Card[] {
  return cardsFromSavedState(readWeatherState());
}

type Checkbox = HTMLElement&{checked: boolean, disabled: boolean};
type Updatable = HTMLElement&{updateComplete: Promise<unknown>};

suite('WeatherSectionTest', function() {
  let testProxy: TestBrowserProxy;
  let mounted: HTMLElement[] = [];
  // Set by a test that moves time: see useMovableTime().
  let fakeTimers: MockTimer|null = null;
  let fakeNow = 0;
  const realNow = Date.now;

  suiteSetup(function() {
    // Made-up strings, each one different, so a test can tell which string a
    // part of the page shows without knowing its wording. $1 and $2 are kept
    // where the real strings have them.
    loadTimeData.data = {
      navWeather: '⟦WEATHER⟧',
      // The settings panel.
      weatherChooseCities: '⟦CHOOSE⟧',
      weatherPanelTitle: '⟦PANEL⟧',
      weatherPanelHint: '⟦HINT⟧',
      weatherPanelClose: '⟦CLOSE⟧',
      weatherSearchCities: '⟦SEARCH⟧',
      weatherSearchClear: '⟦SEARCH_CLEAR⟧',
      weatherSearchNoMatch: '⟦NO_MATCH $1⟧',
      weatherSearchMatches: '⟦MATCHES $1⟧',
      weatherProviderTicked: '⟦TICKED $1 $2⟧',
      weatherPickedCount: '⟦PICKED $1⟧',
      weatherClearPicks: '⟦CLEAR_PICKS⟧',
      weatherPanelApply: '⟦APPLY⟧',
      weatherPanelCancel: '⟦CANCEL⟧',
      weatherLimitReached: '⟦LIMIT $1⟧',
      weatherSourceNotPickable: '⟦NOT_PICKABLE⟧',
      weatherNoCitiesToShow: '⟦NO_LIST⟧',
      // The tiles.
      weatherConditionSunny: '⟦SUNNY⟧',
      weatherConditionClear: '⟦CLEAR⟧',
      weatherConditionPartlyCloudy: '⟦PARTLY_CLOUDY⟧',
      weatherConditionCloudy: '⟦CLOUDY⟧',
      weatherConditionFog: '⟦FOG⟧',
      weatherConditionHaze: '⟦HAZE⟧',
      weatherConditionDrizzle: '⟦DRIZZLE⟧',
      weatherConditionRain: '⟦RAIN⟧',
      weatherConditionSleet: '⟦SLEET⟧',
      weatherConditionSnow: '⟦SNOW⟧',
      weatherConditionThunderstorm: '⟦THUNDERSTORM⟧',
      weatherConditionUnknown: '⟦UNKNOWN⟧',
      weatherTemperatureCelsius: '$1°C',
      weatherUpdating: '⟦UPDATING⟧',
      weatherBandNoResponse: '⟦BAND_NO_RESPONSE⟧',
      weatherBandCouldNotUpdate: '⟦BAND_COULD_NOT_UPDATE⟧',
      weatherBandNotAvailable: '⟦BAND_NOT_AVAILABLE⟧',
      weatherBandNoLongerSupported: '⟦BAND_NO_LONGER_SUPPORTED⟧',
      weatherSentenceNoResponse: '⟦SENTENCE_NO_RESPONSE⟧',
      weatherSentenceCouldNotUpdate: '⟦SENTENCE_COULD_NOT_UPDATE⟧',
      weatherSentenceCouldNotGet: '⟦SENTENCE_COULD_NOT_GET⟧',
      weatherSentenceNotAvailable: '⟦SENTENCE_NOT_AVAILABLE⟧',
      weatherSentenceNoLongerSupported: '⟦SENTENCE_NO_LONGER_SUPPORTED⟧',
      weatherRemoveCard: '⟦REMOVE $1 $2⟧',
      weatherEmptyTitle: '⟦EMPTY_TITLE⟧',
      weatherEmptyHint: '⟦EMPTY_HINT $1⟧',
      weatherSpokenUpdating: '⟦SPOKEN_UPDATING $1 $2⟧',
      weatherSpokenUpdated: '⟦SPOKEN_UPDATED $1 $2⟧',
      weatherSpokenRemoved: '⟦SPOKEN_REMOVED $1 $2⟧',
      weatherSpokenProblem: '⟦SPOKEN_PROBLEM $1 $2 $3⟧',
    };
  });

  setup(function() {
    window.localStorage.clear();
    testProxy = new TestBrowserProxy();
    BrowserProxy.setInstance(testProxy);
    mounted = [];
  });

  teardown(function() {
    mounted.forEach(element => element.remove());
    // After a test that moved time: the real timers, the real clock and the
    // tab's own state come back.
    if (fakeTimers) {
      fakeTimers.uninstall();
      fakeTimers = null;
      Date.now = realNow;
      delete (document as {visibilityState?: string}).visibilityState;
    }
    BrowserProxy.setInstance(null);
    window.localStorage.clear();
  });

  // Waits until the section, its panel and its tiles have drawn. Uses no
  // timer, so it also works under the fake clock.
  async function drawn(section: WeatherSectionElement) {
    await section.updateComplete;
    const panel =
        section.shadowRoot!.querySelector<Updatable>('weather-city-panel');
    await panel?.updateComplete;
    for (const tile of tilesOf(section)) {
      await tile.updateComplete;
    }
  }

  // The same, after everything that was queued has run.
  async function settle(section: WeatherSectionElement) {
    await microtasksFinished();
    await drawn(section);
    await microtasksFinished();
  }

  // Puts the weather section on the page with a list, as the shell does.
  function show(providers: ProviderInfo[] = browsersList()):
      WeatherSectionElement {
    const section = document.createElement('weather-section');
    section.providers = providers;
    document.body.appendChild(section);
    mounted.push(section);
    return section;
  }

  async function mount(providers: ProviderInfo[] = browsersList()):
      Promise<WeatherSectionElement> {
    const section = show(providers);
    await settle(section);
    return section;
  }

  // The browser pushes answers to the page.
  async function push(
      section: WeatherSectionElement, ...groups: WeatherResultGroup[]) {
    await testProxy.pushWeatherResults(groups);
    await drawn(section);
  }

  // The city ids of each request so far, with the source it went to.
  function requests(): string[] {
    return testProxy.requestWeatherCalls.map(
        call => `${call.providerId}: ${
            call.locations.map(l => l.cityId).sort().join(', ')}`);
  }

  function tilesOf(section: WeatherSectionElement): WeatherCityCardElement[] {
    return Array.from(
        section.shadowRoot!.querySelectorAll('weather-city-card'));
  }

  // The names on the tiles, in the order they are on screen.
  function tileNames(section: WeatherSectionElement): string[] {
    return tilesOf(section).map(tile => textOf(tile, '#city'));
  }

  function tileOf(
      section: WeatherSectionElement, provider: CardProvider,
      city: City): WeatherCityCardElement {
    const found = tilesOf(section).filter(
        tile => tile.card!.provider.id === provider.id &&
            tile.card!.city.id === city.id);
    assertEquals(1, found.length, `${provider.id} ${city.id}`);
    return found[0]!;
  }

  // A tile by itself, outside any section.
  async function drawTile(
      shown: Card, now: number): Promise<WeatherCityCardElement> {
    const tile = document.createElement('weather-city-card');
    tile.card = shown;
    tile.clockReading = now;
    document.body.appendChild(tile);
    mounted.push(tile);
    await tile.updateComplete;
    return tile;
  }

  function textOf(tile: WeatherCityCardElement, selector: string): string {
    return tile.shadowRoot!.querySelector(selector)?.textContent!.trim() ?? '';
  }

  // Everything a tile says and every shape it draws: its text, and the
  // drawing of each of its icons. No class, colour or size is in it.
  function wordsAndIcons(tile: WeatherCityCardElement): string {
    const face = tile.shadowRoot!.querySelector('.tile')!;
    const text = face.textContent!.replace(/\s+/g, ' ').trim();
    const icons = Array.from(face.querySelectorAll('svg'))
                      .map(svg => svg.innerHTML.replace(/\s+/g, ''));
    return [text, ...icons].join(' | ');
  }

  function showsUpdating(tile: WeatherCityCardElement): boolean {
    return !!tile.shadowRoot!.querySelector('.updating');
  }

  // The waiting look: no icon and no temperature yet, grey blocks instead.
  function inWaitingLook(tile: WeatherCityCardElement): boolean {
    const root = tile.shadowRoot!;
    return !root.querySelector('svg.icon') &&
        !root.querySelector('#temperature') && !!root.querySelector('.block');
  }

  function removeButton(tile: WeatherCityCardElement): HTMLElement {
    return tile.shadowRoot!.querySelector<HTMLElement>('#remove')!;
  }

  async function pressRemove(
      section: WeatherSectionElement, tile: WeatherCityCardElement) {
    removeButton(tile).click();
    await settle(section);
  }

  // Enter on the x, as a keyboard user presses it.
  async function pressEnterOnRemove(
      section: WeatherSectionElement, tile: WeatherCityCardElement) {
    const button = removeButton(tile);
    for (const type of ['keydown', 'keyup']) {
      button.dispatchEvent(new KeyboardEvent(
          type, {key: 'Enter', bubbles: true, composed: true}));
    }
    await settle(section);
  }

  function emptyMessage(section: WeatherSectionElement): HTMLElement|null {
    return section.shadowRoot!.querySelector<HTMLElement>('#empty');
  }

  // Presses the gear and returns the open panel's content.
  async function openPanel(section: WeatherSectionElement):
      Promise<ShadowRoot> {
    section.shadowRoot!.querySelector<HTMLElement>('#chooseCities')!.click();
    await settle(section);
    return section.shadowRoot!.querySelector('weather-city-panel')!.shadowRoot!;
  }

  // Apply: the ticks become tiles, and the panel closes.
  async function applyPanel(section: WeatherSectionElement, panel: ShadowRoot) {
    panel.querySelector<HTMLElement>('#apply')!.click();
    await settle(section);
  }

  // Cancel: the panel closes and nothing changes.
  async function cancelPanel(
      section: WeatherSectionElement, panel: ShadowRoot) {
    panel.querySelector<HTMLElement>('#cancel')!.click();
    await settle(section);
  }

  function panelIsOpen(section: WeatherSectionElement): boolean {
    return section.shadowRoot!.querySelector('weather-city-panel')!.open;
  }

  // The cities whose box is ticked in the panel, as "source: city".
  function tickedBoxes(panel: ShadowRoot): string[] {
    return Array.from(panel.querySelectorAll<Checkbox>('cr-checkbox.city'))
        .filter(box => box.checked)
        .map(box => `${box.dataset['providerId']}: ${box.dataset['cityId']}`)
        .sort();
  }

  // Folds a source's cities out, if they are not out already.
  async function showSource(
      section: WeatherSectionElement, panel: ShadowRoot, providerId: string) {
    const row = panel.querySelector<HTMLElement>(
        `.provider[data-provider-id="${providerId}"]`)!;
    if (row.getAttribute('aria-expanded') !== 'true') {
      row.click();
      await settle(section);
    }
  }

  function boxesOf(panel: ShadowRoot, providerId: string): Checkbox[] {
    return Array.from(panel.querySelectorAll<Checkbox>(
        `cr-checkbox.city[data-provider-id="${providerId}"]`));
  }

  function cityBox(
      panel: ShadowRoot, provider: CardProvider, city: City): Checkbox|null {
    return boxesOf(panel, provider.id)
               .find(box => box.dataset['cityId'] === city.id) ??
        null;
  }

  // Ticks a city, or takes its tick away.
  async function clickCity(
      section: WeatherSectionElement, panel: ShadowRoot, provider: CardProvider,
      city: City) {
    await showSource(section, panel, provider.id);
    cityBox(panel, provider, city)!.click();
    await settle(section);
  }

  function limitNote(panel: ShadowRoot, providerId: string): HTMLElement|null {
    return panel.querySelector<HTMLElement>(
        `.limit-note[data-provider-id="${providerId}"]`);
  }

  // ---- The tests ----

  // Storage

  test('SavedTextThatIsNotJsonReadsAsNothing', async function() {
    window.localStorage.setItem(WEATHER_STATE_KEY, 'not json {');
    assertEquals(null, readWeatherState());
  });

  test('OneWriteReplacesTheWholeSavedState', async function() {
    save(card(OPEN_METEO, BOSTON), card(OPEN_METEO, SEATTLE));
    save(card(OPEN_METEO, BOSTON));

    assertDeepEquals(['boston'], savedCards().map(c => c.city.id));
  });

  // Asking, answers and saving

  test('ShowingTheSectionAsksOnlyForStaleCards', async function() {
    save(
        card(
            OPEN_METEO, BOSTON,
            oldWeather(reading(12.5, WeatherCondition.kRain))),
        card(
            OPEN_METEO, SEATTLE,
            freshWeather(reading(9.0, WeatherCondition.kDrizzle))));

    await mount();

    assertDeepEquals(['open-meteo: boston'], requests());
    assertFalse(testProxy.requestWeatherCalls[0]!.options.forceRefresh);
  });

  test('NothingHappensUntilTheListArrives', async function() {
    save(card(OPEN_METEO, BOSTON), card(OPEN_METEO, TULSA));

    // The list never arrives: the section only ever has an empty one.
    const section = await mount([]);
    assertDeepEquals(['Boston', 'Tulsa'], tileNames(section));
    section.remove();

    assertEquals(0, testProxy.requestWeatherCalls.length);
    assertDeepEquals(
        ['boston', 'tulsa'], savedCards().map(c => c.city.id).sort());
  });

  test('TicksWithSettingsOpenSendNothing', async function() {
    const section = await mount();
    const panel = await openPanel(section);
    await clickCity(section, panel, OPEN_METEO, BOSTON);
    await clickCity(section, panel, OPEN_METEO, SEATTLE);
    await clickCity(section, panel, OPEN_METEO, SEATTLE);

    // The panel shows the ticks. Nothing else has happened: no tile, no
    // request, nothing written to storage.
    assertDeepEquals(['open-meteo: boston'], tickedBoxes(panel));
    assertEquals(0, tilesOf(section).length);
    assertEquals(0, testProxy.requestWeatherCalls.length);
    assertEquals(null, window.localStorage.getItem(WEATHER_STATE_KEY));
  });

  test('ClosingSettingsAsksForEveryNormalCard', async function() {
    save(card(
        OPEN_METEO, BOSTON,
        freshWeather(reading(12.5, WeatherCondition.kRain))));
    const section = await mount();
    // Boston is fresh, so showing the section asked for nothing.
    assertEquals(0, testProxy.requestWeatherCalls.length);

    let panel = await openPanel(section);
    await clickCity(section, panel, OPEN_METEO, SEATTLE);
    await applyPanel(section, panel);
    // Both, not only the new one.
    assertDeepEquals(['open-meteo: boston, seattle'], requests());
    assertFalse(testProxy.requestWeatherCalls[0]!.options.forceRefresh);

    // Opened and applied with nothing changed: everything is asked again.
    panel = await openPanel(section);
    await applyPanel(section, panel);
    assertDeepEquals(
        ['open-meteo: boston, seattle', 'open-meteo: boston, seattle'],
        requests());
  });

  test('LeavingWithSettingsOpenSavesAndSendsNothing', async function() {
    save(card(
        OPEN_METEO, SEATTLE,
        freshWeather(reading(9.0, WeatherCondition.kDrizzle))));
    const section = await mount();
    const panel = await openPanel(section);
    await clickCity(section, panel, OPEN_METEO, BOSTON);

    // The user goes to another section with the panel still open.
    section.remove();

    // Nothing is sent. What was applied is saved; the tick that was never
    // applied is dropped, as on Cancel.
    assertEquals(0, testProxy.requestWeatherCalls.length);
    assertDeepEquals(['seattle'], savedCards().map(c => c.city.id));
  });

  test('EveryRequestCarriesItsSourceAndANewNumber', async function() {
    // Neither card has weather, so both are asked for when the section shows.
    save(card(OPEN_METEO, BOSTON), card(NWS, NEW_YORK));
    const section = await mount();
    const panel = await openPanel(section);
    await applyPanel(section, panel);

    assertDeepEquals(
        [
          'nws: new-york',
          'nws: new-york',
          'open-meteo: boston',
          'open-meteo: boston',
        ],
        requests().sort());
    const numbers = testProxy.requestWeatherCalls.map(call => call.requestId);
    assertEquals(4, new Set(numbers).size);
  });

  test('AnAnswerAfterLeavingIsDropped', async function() {
    const old = oldWeather(reading(12.5, WeatherCondition.kRain));
    save(card(OPEN_METEO, BOSTON, old));
    const section = await mount();
    assertDeepEquals(['open-meteo: boston'], requests());

    section.remove();
    // The answer arrives after the user has left. Nothing may be thrown.
    await testProxy.pushWeatherResults([group(
        'open-meteo',
        weatherFor('boston', reading(13.0, WeatherCondition.kCloudy)))]);

    const saved = savedCards();
    assertEquals(1, saved.length);
    assertDeepEquals(old.weather, saved[0]!.weather);
    assertEquals(old.weatherAt, saved[0]!.weatherAt);
  });

  test('StateIsSavedWhenSettingsCloses', async function() {
    const section = await mount();
    const panel = await openPanel(section);
    await clickCity(section, panel, OPEN_METEO, BOSTON);
    // Nothing is saved while the panel is open.
    assertEquals(null, window.localStorage.getItem(WEATHER_STATE_KEY));

    // Apply closes the panel, and that is when the state is saved.
    await applyPanel(section, panel);

    const saved = savedCards();
    assertEquals(1, saved.length);
    assertEquals('open-meteo', saved[0]!.provider.id);
    assertEquals('boston', saved[0]!.city.id);
  });

  test('StateIsSavedWhenLeavingTheSection', async function() {
    save(card(OPEN_METEO, BOSTON), card(OPEN_METEO, SEATTLE));
    const section = await mount();
    await push(
        section,
        group(
            'open-meteo',
            weatherFor('boston', reading(13.0, WeatherCondition.kCloudy))));
    await pressRemove(section, tileOf(section, OPEN_METEO, SEATTLE));

    section.remove();

    const saved = savedCards();
    assertDeepEquals(['boston'], saved.map(c => c.city.id));
    assertEquals(13.0, saved[0]!.weather!.temperatureCelsius);
    assertEquals('number', typeof saved[0]!.weatherAt);
  });

  test('StateIsSavedWhenTheTabIsHidden', async function() {
    save(card(OPEN_METEO, BOSTON));
    const section = await mount();
    await push(
        section,
        group(
            'open-meteo',
            weatherFor('boston', reading(13.0, WeatherCondition.kCloudy))));
    assertEquals(undefined, savedCards()[0]!.weather);

    // The page reports that it is hidden, as it does when its tab is closed.
    Object.defineProperty(
        document, 'visibilityState', {value: 'hidden', configurable: true});
    try {
      document.dispatchEvent(new Event('visibilitychange'));
    } finally {
      delete (document as {visibilityState?: string}).visibilityState;
    }

    // Saved while the section is still on the page.
    assertTrue(section.isConnected);
    assertEquals(13.0, savedCards()[0]!.weather!.temperatureCelsius);
  });

  // Waiting

  test('ATickedCityIsAPlaceholderAtOnce', async function() {
    const section = await mount();
    const panel = await openPanel(section);
    await clickCity(section, panel, OPEN_METEO, BOSTON);
    // A tick is only a pick: there is no tile while the panel is open.
    assertTrue(panelIsOpen(section));
    assertEquals(0, tilesOf(section).length);

    await applyPanel(section, panel);

    // On Apply the tile is there at once, before any answer, in its waiting
    // look.
    assertDeepEquals(['Boston'], tileNames(section));
    assertTrue(inWaitingLook(tileOf(section, OPEN_METEO, BOSTON)));
  });

  test('ASavedCardShowsItsLastWeatherAtOnce', async function() {
    save(card(
        OPEN_METEO, BOSTON, oldWeather(reading(12.5, WeatherCondition.kRain))));
    const section = await mount();

    // The request is out and there is no answer yet.
    assertDeepEquals(['open-meteo: boston'], requests());
    const boston = tileOf(section, OPEN_METEO, BOSTON);
    assertEquals('13°C', textOf(boston, '#temperature'));
    assertEquals('⟦RAIN⟧', textOf(boston, '#words'));
    assertFalse(inWaitingLook(boston));
  });

  test('UpdatingMarkAppearsAfterTheWaitOnAskedCardsOnly', async function() {
    save(
        card(
            OPEN_METEO, BOSTON,
            oldWeather(reading(12.5, WeatherCondition.kRain))),
        card(
            OPEN_METEO, SEATTLE,
            freshWeather(reading(9.0, WeatherCondition.kDrizzle))));
    const clock = new MockTimer();
    clock.install();
    try {
      const section = show();
      await drawn(section);
      assertDeepEquals(['open-meteo: boston'], requests());
      const marked = () => tilesOf(section)
                               .filter(showsUpdating)
                               .map(tile => tile.card!.city.id);

      clock.tick(SHOW_UPDATING_AFTER_WAITING_MS / 2);
      await drawn(section);
      assertDeepEquals([], marked());

      // On to twice the wait: only the tile that was asked shows the mark.
      clock.tick(1.5 * SHOW_UPDATING_AFTER_WAITING_MS);
      await drawn(section);
      assertDeepEquals(['boston'], marked());

      await push(
          section,
          group(
              'open-meteo',
              weatherFor('boston', reading(13.0, WeatherCondition.kCloudy))));
      assertDeepEquals([], marked());
    } finally {
      clock.uninstall();
    }
  });

  // On the screen

  test('FirstVisitShowsTheAddWeatherMessage', async function() {
    const section = await mount();

    assertEquals(0, tilesOf(section).length);
    assertTrue(!!emptyMessage(section));
    assertEquals(0, testProxy.requestWeatherCalls.length);

    // With a tile the message is gone; after its x the message is back.
    const panel = await openPanel(section);
    await clickCity(section, panel, OPEN_METEO, BOSTON);
    await applyPanel(section, panel);
    assertFalse(!!emptyMessage(section));

    await pressRemove(section, tileOf(section, OPEN_METEO, BOSTON));
    assertEquals(0, tilesOf(section).length);
    assertTrue(!!emptyMessage(section));
  });

  test('EveryWeatherStateHasItsOwnIconAndText', async function() {
    // Every state of the sky by day, then the two that differ by night.
    const skies: Array<[WeatherCondition, boolean]> = [];
    for (let c = WeatherCondition.MIN_VALUE; c <= WeatherCondition.MAX_VALUE;
         c++) {
      skies.push([c, true]);
    }
    assertEquals(11, skies.length);
    skies.push([WeatherCondition.kClear, false]);
    skies.push([WeatherCondition.kPartlyCloudy, false]);

    const icons = new Set<string>();
    const texts = new Set<string>();
    for (const [condition, isDaytime] of skies) {
      const tile = await drawTile(
          card(OPEN_METEO, BOSTON, {
            weather: reading(12.5, condition, isDaytime),
            weatherAt: T,
          }),
          T);
      const what = `condition ${condition}, daytime ${isDaytime}`;
      const icon =
          tile.shadowRoot!.querySelector('svg.icon path')?.getAttribute('d');
      assertTrue(!!icon, what);
      icons.add(icon!);
      const text = textOf(tile, '#words');
      assertTrue(text !== '', what);
      texts.add(text);
    }
    // 13 pictures, no two the same. 12 texts: partly cloudy has one text for
    // day and night; a clear sky has two.
    assertEquals(13, icons.size);
    assertEquals(12, texts.size);
  });

  test('EveryCardStateCanBeToldApartWithoutColour', async function() {
    const now = T + 2 * SHOW_NO_RESPONSE_AFTER_WAITING_MS;
    const weather = {
      weather: reading(12.5, WeatherCondition.kRain),
      weatherAt: T,
    };
    const states: Array<[string, Card, number]> = [
      ['waiting with no weather', card(OPEN_METEO, BOSTON), now],
      ['weather', card(OPEN_METEO, BOSTON, weather), now],
      [
        'updating',
        card(OPEN_METEO, BOSTON, {...weather, waitingSince: now}),
        now + 2 * SHOW_UPDATING_AFTER_WAITING_MS,
      ],
      [
        'no response',
        card(OPEN_METEO, BOSTON, {...weather, waitingSince: now}),
        now + 2 * SHOW_NO_RESPONSE_AFTER_WAITING_MS,
      ],
      [
        'error with old weather',
        card(OPEN_METEO, BOSTON, {
          ...weather,
          error: {code: WeatherErrorCode.kTimeout, retryable: true},
        }),
        now,
      ],
      [
        'not supported by the answer',
        card(OPEN_METEO, BOSTON, {
          ...weather,
          error: {code: WeatherErrorCode.kNoCoverage, retryable: false},
        }),
        now,
      ],
      [
        'no longer supported',
        card(OPEN_METEO, BOSTON, {...weather, supported: false}),
        now,
      ],
    ];

    // What each state says and draws, with every class and colour left out.
    const seen = new Map<string, string>();
    for (const [name, shown, at] of states) {
      const look = wordsAndIcons(await drawTile(shown, at));
      assertFalse(
          seen.has(look), `"${name}" reads the same as "${seen.get(look)}"`);
      seen.set(look, name);
    }
    assertEquals(7, seen.size);
  });

  test('TheXRemovesTheCardAndUnticksItsCity', async function() {
    save(card(OPEN_METEO, BOSTON), card(OPEN_METEO, SEATTLE));
    const section = await mount();
    assertDeepEquals(['Boston', 'Seattle'], tileNames(section));
    const callsBefore = testProxy.requestWeatherCalls.length;

    await pressRemove(section, tileOf(section, OPEN_METEO, BOSTON));

    assertDeepEquals(['Seattle'], tileNames(section));
    assertEquals(callsBefore, testProxy.requestWeatherCalls.length);
    const panel = await openPanel(section);
    await showSource(section, panel, 'open-meteo');
    assertFalse(cityBox(panel, OPEN_METEO, BOSTON)!.checked);
    assertTrue(cityBox(panel, OPEN_METEO, SEATTLE)!.checked);
  });

  test('ClearPicksRemovesEveryCard', async function() {
    save(
        card(OPEN_METEO, BOSTON), card(NWS, NEW_YORK), card(OPEN_METEO, TULSA));
    const section = await mount();
    assertEquals(3, tilesOf(section).length);

    // "Clear picks", then Apply: every tile goes, also the one whose city has
    // left the list.
    const panel = await openPanel(section);
    panel.querySelector<HTMLElement>('#clearPicks')!.click();
    await settle(section);
    await applyPanel(section, panel);

    assertEquals(0, tilesOf(section).length);
    assertTrue(!!emptyMessage(section));
    assertEquals(0, savedCards().length);
  });

  test('EveryControlWorksByKeyboardAndHasALabel', async function() {
    save(card(OPEN_METEO, BOSTON));
    const section = await mount();
    const tile = tileOf(section, OPEN_METEO, BOSTON);
    const button = removeButton(tile);

    // A button that takes the keyboard focus, with a label that names the city.
    assertEquals('button', button.getAttribute('role'));
    button.focus();
    assertEquals(button, tile.shadowRoot!.activeElement);
    assertTrue(button.getAttribute('aria-label')!.includes('Boston'));

    await pressEnterOnRemove(section, tile);
    assertEquals(0, tilesOf(section).length);
  });

  test('AtTheLimitUntickedBoxesAreDisabled', async function() {
    const cities = [BOSTON, CHICAGO, DENVER, SEATTLE];
    save(card(OPEN_METEO, BOSTON), card(OPEN_METEO, SEATTLE));
    const section = await mount([source(OPEN_METEO, 2, cities)]);

    const panel = await openPanel(section);
    await showSource(section, panel, 'open-meteo');
    assertEquals(4, boxesOf(panel, 'open-meteo').length);
    for (const box of boxesOf(panel, 'open-meteo')) {
      // A ticked box stays usable, so a city can be unticked.
      assertEquals(!box.checked, box.disabled, box.dataset['cityId']);
    }
    assertTrue(!!limitNote(panel, 'open-meteo'));

    await clickCity(section, panel, OPEN_METEO, SEATTLE);
    for (const box of boxesOf(panel, 'open-meteo')) {
      assertFalse(box.disabled, box.dataset['cityId']);
    }
    assertFalse(!!limitNote(panel, 'open-meteo'));
  });

  test('LimitZeroListsCitiesAndAllowsNone', async function() {
    const section = await mount([source(OPEN_METEO, 0, [BOSTON, SEATTLE])]);

    const panel = await openPanel(section);
    await showSource(section, panel, 'open-meteo');
    const boxes = boxesOf(panel, 'open-meteo');
    assertEquals(2, boxes.length);
    for (const box of boxes) {
      assertTrue(box.disabled, box.dataset['cityId']);
      assertFalse(box.checked, box.dataset['cityId']);
    }
    assertTrue(!!limitNote(panel, 'open-meteo'));
  });

  test('ADriftedCardShowsItsMarkOnceAndIsNotInThePicker', async function() {
    save(card(OPEN_METEO, BOSTON), card(OPEN_METEO, TULSA, {
           weather: reading(20.0, WeatherCondition.kClear),
           weatherAt: Date.now() - WEATHER_REFRESH_INTERVAL_MS / 2,
         }));
    const section = await mount();

    // Tulsa shows with its saved name and the "no longer supported" mark.
    const tulsa = tileOf(section, OPEN_METEO, TULSA);
    assertEquals('Tulsa', textOf(tulsa, '#city'));
    assertEquals('⟦BAND_NO_LONGER_SUPPORTED⟧', textOf(tulsa, '.band .message'));
    assertEquals('', textOf(tileOf(section, OPEN_METEO, BOSTON), '.band'));

    // It is not in the picker, and it is never asked for.
    const panel = await openPanel(section);
    await showSource(section, panel, 'open-meteo');
    assertTrue(!!cityBox(panel, OPEN_METEO, BOSTON));
    assertEquals(null, cityBox(panel, OPEN_METEO, TULSA));
    await cancelPanel(section, panel);
    for (const call of testProxy.requestWeatherCalls) {
      assertFalse(call.locations.some(l => l.cityId === 'tulsa'));
    }

    // It does not come back: leave the section, and show it again.
    section.remove();
    const again = await mount();
    assertDeepEquals(['Boston'], tileNames(again));
  });

  test('StatusChangesAreSpoken', async function() {
    save(card(OPEN_METEO, BOSTON));
    const section = await mount();
    assertTrue(inWaitingLook(tileOf(section, OPEN_METEO, BOSTON)));

    const spoken = eventToPromise<CustomEvent<{messages: string[]}>>(
        'cr-a11y-announcer-messages-sent', document.body);
    await push(
        section,
        group('open-meteo', errorFor('boston', WeatherErrorCode.kTimeout)));
    const event = await spoken;

    // The change was handed to the part of the page that screen readers
    // announce, with the tile's name and what went wrong.
    const announcer = event.target as HTMLElement;
    const region = announcer.shadowRoot!.querySelector('#messages')!;
    assertEquals('polite', region.getAttribute('aria-live'));
    assertEquals(1, event.detail.messages.length);
    const message = event.detail.messages[0]!;
    assertTrue(message.includes('Boston'), message);
    assertTrue(message.includes('Open-Meteo'), message);
    assertTrue(message.includes('⟦SENTENCE_COULD_NOT_GET⟧'), message);
  });

  test('APlaceholderIsTheSizeOfACard', async function() {
    save(card(OPEN_METEO, BOSTON));
    const section = await mount();
    const boston = tileOf(section, OPEN_METEO, BOSTON);
    assertTrue(inWaitingLook(boston));
    const before = boston.getBoundingClientRect();
    assertTrue(before.height > 0);

    await push(
        section,
        group(
            'open-meteo',
            weatherFor('boston', reading(13.0, WeatherCondition.kCloudy))));

    assertFalse(inWaitingLook(boston));
    const after = boston.getBoundingClientRect();
    assertEquals(before.height, after.height);
    assertEquals(before.width, after.width);
  });

  test('TheSectionWorksWhenStorageFails', async function() {
    // Storage is blocked, for this test only: reading and writing both throw.
    const getItem = Storage.prototype.getItem;
    const setItem = Storage.prototype.setItem;
    Storage.prototype.getItem = () => {
      throw new Error('storage is blocked');
    };
    Storage.prototype.setItem = () => {
      throw new Error('storage is blocked');
    };
    try {
      const section = await mount();
      const panel = await openPanel(section);
      await clickCity(section, panel, OPEN_METEO, BOSTON);
      await applyPanel(section, panel);

      assertDeepEquals(['Boston'], tileNames(section));
      assertDeepEquals(['open-meteo: boston'], requests());
      section.remove();
    } finally {
      Storage.prototype.getItem = getItem;
      Storage.prototype.setItem = setItem;
    }
  });

  // Added after the walk against the look

  test('ASharedCityIsShownAsOneGroup', async function() {
    save(
        card(OPEN_METEO, BOSTON), card(OPEN_METEO, CHICAGO),
        card(NWS, CHICAGO));
    const section = await mount();

    const sharedGroups = () =>
        Array.from(section.shadowRoot!.querySelectorAll('.group.shared'));
    assertEquals(1, sharedGroups().length);
    const inPlate =
        Array.from(sharedGroups()[0]!.querySelectorAll('weather-city-card'));
    assertDeepEquals(
        ['chicago', 'chicago'], inPlate.map(tile => tile.card!.city.id));
    assertFalse(tileOf(section, OPEN_METEO, BOSTON)
                    .parentElement!.classList.contains('shared'));

    // One Chicago tile is left: a single tile has no plate.
    await pressRemove(section, tileOf(section, NWS, CHICAGO));
    assertEquals(2, tilesOf(section).length);
    assertEquals(0, sharedGroups().length);
  });

  test('EveryStateStillShowsTheSourceName', async function() {
    const now = T + 2 * SHOW_NO_RESPONSE_AFTER_WAITING_MS;
    const weather = {
      weather: reading(12.5, WeatherCondition.kRain),
      weatherAt: T,
    };
    const error = (code: WeatherErrorCode) => ({code, retryable: false});
    const states: Array<[string, Card, number]> = [
      ['waiting with no weather', card(NWS, CHICAGO), now],
      ['weather', card(NWS, CHICAGO, weather), now],
      [
        'updating',
        card(NWS, CHICAGO, {...weather, waitingSince: now}),
        now + 2 * SHOW_UPDATING_AFTER_WAITING_MS,
      ],
      [
        'no response',
        card(NWS, CHICAGO, {...weather, waitingSince: now}),
        now + 2 * SHOW_NO_RESPONSE_AFTER_WAITING_MS,
      ],
      [
        'error with old weather',
        card(
            NWS, CHICAGO,
            {...weather, error: error(WeatherErrorCode.kTimeout)}),
        now,
      ],
      [
        'not supported by the answer',
        card(NWS, CHICAGO, {
          ...weather,
          error: error(WeatherErrorCode.kNoCoverage),
        }),
        now,
      ],
      [
        'no longer supported',
        card(NWS, TULSA, {...weather, supported: false}),
        now,
      ],
    ];
    for (const [name, shown, at] of states) {
      const tile = await drawTile(shown, at);
      assertEquals('National Weather Service', textOf(tile, '#source'), name);
    }
  });

  test('AFailedTileWithNoWeatherDoesNotLookLikeWaiting', async function() {
    save(card(OPEN_METEO, BOSTON), card(OPEN_METEO, SEATTLE));
    const section = await mount();
    const boston = tileOf(section, OPEN_METEO, BOSTON);
    const seattle = tileOf(section, OPEN_METEO, SEATTLE);
    assertTrue(inWaitingLook(boston));
    assertTrue(inWaitingLook(seattle));

    await push(
        section,
        group(
            'open-meteo', errorFor('boston', WeatherErrorCode.kServerError),
            errorFor('seattle', WeatherErrorCode.kNoCoverage)));

    // Neither seems to be loading any more, and each says what is wrong.
    assertFalse(inWaitingLook(boston));
    assertEquals('⟦BAND_COULD_NOT_UPDATE⟧', textOf(boston, '.band .message'));
    assertFalse(inWaitingLook(seattle));
    assertEquals('⟦BAND_NOT_AVAILABLE⟧', textOf(seattle, '.band .message'));
  });

  test('TemperatureIsWholeDegreesAndNeverMinusZero', async function() {
    const weatherAt = Date.now() - WEATHER_REFRESH_INTERVAL_MS / 2;
    const withTemperature = (city: City, temperatureCelsius: number) =>
        card(OPEN_METEO, city, {
          weather: reading(temperatureCelsius, WeatherCondition.kCloudy),
          weatherAt,
        });
    save(
        withTemperature(BOSTON, 12.5), withTemperature(SEATTLE, 12.4),
        withTemperature(DENVER, -0.4), withTemperature(CHICAGO, -2.0));
    const section = await mount();

    const shown = (city: City) =>
        textOf(tileOf(section, OPEN_METEO, city), '#temperature');
    // A half rounds up; there is never a decimal point and never "-0".
    assertEquals('13°C', shown(BOSTON));
    assertEquals('12°C', shown(SEATTLE));
    assertEquals('0°C', shown(DENVER));
    assertEquals('-2°C', shown(CHICAGO));
  });

  test('ATileKeepsItsSizeInEveryStateAndWithALongName', async function() {
    const now = T + 2 * SHOW_NO_RESPONSE_AFTER_WAITING_MS;
    const weather = {
      weather: reading(12.5, WeatherCondition.kRain),
      weatherAt: T,
    };
    const error = (code: WeatherErrorCode) => ({code, retryable: false});
    const size = (tile: WeatherCityCardElement) => {
      const box = tile.getBoundingClientRect();
      return `${box.width} by ${box.height}`;
    };
    const first = size(await drawTile(card(OPEN_METEO, BOSTON, weather), now));
    assertTrue(first !== '0 by 0');

    const longName = {
      ...BOSTON,
      displayName: 'Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch',
    };
    const others: Array<[string, Card, number]> = [
      [
        'updating',
        card(OPEN_METEO, BOSTON, {...weather, waitingSince: now}),
        now + 2 * SHOW_UPDATING_AFTER_WAITING_MS,
      ],
      [
        'no response',
        card(OPEN_METEO, BOSTON, {...weather, waitingSince: now}),
        now + 2 * SHOW_NO_RESPONSE_AFTER_WAITING_MS,
      ],
      [
        'error',
        card(OPEN_METEO, BOSTON, {
          ...weather,
          error: error(WeatherErrorCode.kTimeout),
        }),
        now,
      ],
      [
        'not supported by the answer',
        card(OPEN_METEO, BOSTON, {
          ...weather,
          error: error(WeatherErrorCode.kNoCoverage),
        }),
        now,
      ],
      ['a very long name', card(OPEN_METEO, longName, weather), now],
    ];
    for (const [name, shown, at] of others) {
      assertEquals(first, size(await drawTile(shown, at)), name);
    }
  });

  test('TheXOfASharedCitySaysWhichSource', async function() {
    save(card(OPEN_METEO, CHICAGO), card(NWS, CHICAGO));
    const section = await mount();

    const label = (provider: CardProvider) =>
        removeButton(tileOf(section, provider, CHICAGO))
            .getAttribute('aria-label')!;
    assertTrue(label(OPEN_METEO) !== label(NWS));
    assertTrue(label(OPEN_METEO).includes('Open-Meteo'));
    assertTrue(label(NWS).includes('National Weather Service'));
  });

  test('FocusMovesOnAfterTheX', async function() {
    save(card(OPEN_METEO, BOSTON), card(OPEN_METEO, SEATTLE));
    const section = await mount();

    const boston = tileOf(section, OPEN_METEO, BOSTON);
    removeButton(boston).focus();
    await pressEnterOnRemove(section, boston);

    // Seattle has moved into Boston's place; the focus is on its x.
    const seattle = tileOf(section, OPEN_METEO, SEATTLE);
    assertEquals(seattle, section.shadowRoot!.activeElement);
    assertEquals(removeButton(seattle), seattle.shadowRoot!.activeElement);

    // No tile is left: the focus goes to the settings icon.
    await pressEnterOnRemove(section, seattle);
    assertEquals(0, tilesOf(section).length);
    assertEquals(
        section.shadowRoot!.querySelector('#chooseCities'),
        section.shadowRoot!.activeElement);
  });

  test('ThePickerSaysSoWhenNoListArrived', async function() {
    const section = await mount([]);

    const panel = await openPanel(section);
    assertEquals(
        '⟦NO_LIST⟧', panel.querySelector('#noList')!.textContent!.trim());
    assertEquals(0, panel.querySelectorAll('.provider').length);
    assertEquals(0, panel.querySelectorAll('cr-checkbox').length);
  });

  // Apply and Cancel in the settings panel

  test('OpeningThePanelTicksTheCitiesThatHaveATile', async function() {
    save(
        card(OPEN_METEO, BOSTON), card(NWS, NEW_YORK), card(OPEN_METEO, TULSA));
    const section = await mount();

    const panel = await openPanel(section);
    await showSource(section, panel, 'open-meteo');
    await showSource(section, panel, 'nws');

    // One tick per tile whose city is in the list; none for Tulsa, which has
    // left it.
    assertDeepEquals(
        ['nws: new-york', 'open-meteo: boston'], tickedBoxes(panel));
    assertEquals(
        '⟦PICKED 2⟧', panel.querySelector('#pickedCount')!.textContent!.trim());
  });

  test('ApplyAddsAndRemovesTilesInOneGo', async function() {
    const fresh = freshWeather(reading(12.5, WeatherCondition.kRain));
    save(card(OPEN_METEO, BOSTON, fresh), card(OPEN_METEO, SEATTLE, fresh));
    const section = await mount();
    assertEquals(0, testProxy.requestWeatherCalls.length);

    const panel = await openPanel(section);
    await clickCity(section, panel, OPEN_METEO, SEATTLE);
    await clickCity(section, panel, OPEN_METEO, DENVER);
    // Not yet.
    assertDeepEquals(['Boston', 'Seattle'], tileNames(section));

    await applyPanel(section, panel);

    // The picks are the tiles, they are saved, and weather is asked for them.
    assertFalse(panelIsOpen(section));
    assertDeepEquals(['Boston', 'Denver'], tileNames(section));
    assertDeepEquals(
        ['boston', 'denver'], savedCards().map(c => c.city.id).sort());
    assertDeepEquals(['open-meteo: boston, denver'], requests());
    // Boston kept its weather through the change.
    assertEquals(
        '13°C', textOf(tileOf(section, OPEN_METEO, BOSTON), '#temperature'));
  });

  test('CancelLeavesEverythingAsItWas', async function() {
    save(card(
        OPEN_METEO, BOSTON,
        freshWeather(reading(12.5, WeatherCondition.kRain))));
    const section = await mount();
    const savedBefore = window.localStorage.getItem(WEATHER_STATE_KEY);

    let panel = await openPanel(section);
    await clickCity(section, panel, OPEN_METEO, SEATTLE);
    await clickCity(section, panel, OPEN_METEO, BOSTON);
    await cancelPanel(section, panel);

    // The panel is closed, and nothing else happened.
    assertFalse(panelIsOpen(section));
    assertDeepEquals(['Boston'], tileNames(section));
    assertEquals(savedBefore, window.localStorage.getItem(WEATHER_STATE_KEY));
    assertEquals(0, testProxy.requestWeatherCalls.length);

    // Opened again, the panel shows the selections from before.
    panel = await openPanel(section);
    await showSource(section, panel, 'open-meteo');
    assertDeepEquals(['open-meteo: boston'], tickedBoxes(panel));
  });

  test('TheXEscapeAndAClickOutsideAreCancel', async function() {
    save(card(
        OPEN_METEO, BOSTON,
        freshWeather(reading(12.5, WeatherCondition.kRain))));
    const section = await mount();

    const waysOut: Array<[string, (panel: ShadowRoot) => void]> = [
      ['the x', panel => panel.querySelector<HTMLElement>('#close')!.click()],
      [
        'Escape',
        panel => panel.querySelector('.panel')!.dispatchEvent(new KeyboardEvent(
            'keydown', {key: 'Escape', bubbles: true, composed: true})),
      ],
      [
        'a click outside',
        panel => panel.querySelector<HTMLElement>('.scrim')!.click(),
      ],
    ];
    for (const [name, leave] of waysOut) {
      const panel = await openPanel(section);
      await clickCity(section, panel, OPEN_METEO, SEATTLE);
      leave(panel);
      await settle(section);

      assertFalse(panelIsOpen(section), name);
      assertDeepEquals(['Boston'], tileNames(section), name);
      assertEquals(0, testProxy.requestWeatherCalls.length, name);
    }
    assertDeepEquals(['boston'], savedCards().map(c => c.city.id));
  });

  test('ClearPicksThenCancelKeepsEveryTile', async function() {
    const fresh = freshWeather(reading(12.5, WeatherCondition.kRain));
    save(card(OPEN_METEO, BOSTON, fresh), card(NWS, NEW_YORK, fresh));
    const section = await mount();

    let panel = await openPanel(section);
    panel.querySelector<HTMLElement>('#clearPicks')!.click();
    await settle(section);
    // Every box is unticked. The tiles have not changed.
    assertDeepEquals([], tickedBoxes(panel));
    assertEquals(2, tilesOf(section).length);

    await cancelPanel(section, panel);

    assertEquals(2, tilesOf(section).length);
    assertEquals(2, savedCards().length);
    assertEquals(0, testProxy.requestWeatherCalls.length);
    // Opened again, the ticks are back.
    panel = await openPanel(section);
    assertDeepEquals(
        ['nws: new-york', 'open-meteo: boston'], tickedBoxes(panel));
  });

  test('TheLimitCountsTicksNotYetApplied', async function() {
    const cities = [BOSTON, CHICAGO, DENVER, SEATTLE];
    save(card(OPEN_METEO, BOSTON));
    const section = await mount([source(OPEN_METEO, 2, cities)]);

    const panel = await openPanel(section);
    await showSource(section, panel, 'open-meteo');
    assertFalse(!!limitNote(panel, 'open-meteo'));

    // A second tick, not applied yet, puts the source at its limit of two.
    await clickCity(section, panel, OPEN_METEO, SEATTLE);
    assertTrue(!!limitNote(panel, 'open-meteo'));
    for (const box of boxesOf(panel, 'open-meteo')) {
      assertEquals(!box.checked, box.disabled, box.dataset['cityId']);
    }
    assertDeepEquals(['Boston'], tileNames(section));
  });

  test(
      'ApplyAndCancelAreLabelledButtonsAndFocusReturnsToTheGear',
      async function() {
        const section = await mount();
        const gear = section.shadowRoot!.querySelector('#chooseCities');

        const labels: string[] = [];
        for (const id of ['cancel', 'apply']) {
          const panel = await openPanel(section);
          const button = panel.querySelector<HTMLButtonElement>(`#${id}`)!;
          // A real button, so the keyboard reaches it and presses it.
          assertEquals('BUTTON', button.tagName, id);
          assertFalse(button.disabled, id);
          labels.push(button.textContent!.trim());
          button.focus();
          assertEquals(button, panel.activeElement, id);

          button.click();
          await settle(section);
          assertFalse(panelIsOpen(section), id);
          assertEquals(gear, section.shadowRoot!.activeElement, id);
        }
        assertDeepEquals(['⟦CANCEL⟧', '⟦APPLY⟧'], labels);
      });

  test('ApplyIsOffWhenNoListArrived', async function() {
    const section = await mount([]);
    const panel = await openPanel(section);

    assertTrue(panel.querySelector<HTMLButtonElement>('#apply')!.disabled);
    assertFalse(panel.querySelector<HTMLButtonElement>('#cancel')!.disabled);
  });

  // Refreshing by itself, and retries
  //
  // These tests move time. The tree's fake timer moves the page's timers and
  // not its clock, and the section reads the clock. So a test replaces both
  // and moves them together, one check at a time: each check then reads its
  // own time. teardown() puts everything back.
  //
  // Under the fake timer a test waits with drawn(), never with settle().

  // Replaces the page's clock and its timers with ones the test moves, and
  // makes the tab report that it is visible. Call it before anything is saved
  // or shown.
  function useMovableTime() {
    fakeNow = realNow();
    Date.now = () => fakeNow;
    fakeTimers = new MockTimer();
    fakeTimers.install();
    Object.defineProperty(
        document, 'visibilityState', {value: 'visible', configurable: true});
  }

  // Moves the clock and the timers on together, one check at a time.
  function advanceTime(ms: number) {
    let left = ms;
    while (left > 0) {
      const step = Math.min(left, REFRESH_CHECK_INTERVAL_MS);
      fakeNow += step;
      fakeTimers!.tick(step);
      left -= step;
    }
  }

  // The tab reports that it was hidden, or that it is shown again.
  function tabBecomes(state: 'hidden'|'visible') {
    Object.defineProperty(
        document, 'visibilityState', {value: state, configurable: true});
    document.dispatchEvent(new Event('visibilitychange'));
  }

  function requestCount(): number {
    return testProxy.requestWeatherCalls.length;
  }

  test('OnlyTheDueTileIsAskedWithoutAnyAction', async function() {
    useMovableTime();
    save(
        card(
            OPEN_METEO, BOSTON,
            freshWeather(reading(12.5, WeatherCondition.kRain))),
        card(
            OPEN_METEO, CHICAGO,
            oldWeather(reading(9.0, WeatherCondition.kDrizzle))));
    const section = show();
    await drawn(section);
    // Showing the section asks for the old one only.
    assertDeepEquals(['open-meteo: chicago'], requests());
    await push(
        section,
        group(
            'open-meteo',
            weatherFor('chicago', reading(4.0, WeatherCondition.kCloudy))));

    // Nobody touches the page. Time goes by, one check at a time, until the
    // page asks again by itself.
    for (let waited = 0;
         requestCount() < 2 && waited < WEATHER_REFRESH_INTERVAL_MS;
         waited += REFRESH_CHECK_INTERVAL_MS) {
      advanceTime(REFRESH_CHECK_INTERVAL_MS);
    }
    assertDeepEquals(['open-meteo: chicago', 'open-meteo: boston'], requests());

    // Boston is answered, and more time goes by: nothing else is asked.
    await push(
        section,
        group(
            'open-meteo',
            weatherFor('boston', reading(13.0, WeatherCondition.kCloudy))));
    advanceTime(WEATHER_REFRESH_INTERVAL_MS / 4);
    assertDeepEquals(['open-meteo: chicago', 'open-meteo: boston'], requests());
  });

  test('NothingIsAskedWhileTheTabIsHidden', async function() {
    useMovableTime();
    save(card(
        OPEN_METEO, BOSTON,
        freshWeather(reading(12.5, WeatherCondition.kRain))));
    const section = show();
    await drawn(section);
    assertEquals(0, requestCount());

    tabBecomes('hidden');
    // Long enough for Boston's weather to grow old.
    advanceTime(2 * WEATHER_REFRESH_INTERVAL_MS);

    assertEquals(0, requestCount());
  });

  test('ShowingTheTabAgainAsksAtOnceForOldWeather', async function() {
    useMovableTime();
    save(card(
        OPEN_METEO, BOSTON,
        freshWeather(reading(12.5, WeatherCondition.kRain))));
    const section = show();
    await drawn(section);
    tabBecomes('hidden');
    advanceTime(2 * WEATHER_REFRESH_INTERVAL_MS);
    assertEquals(0, requestCount());

    // The tab is shown again, and no time passes.
    tabBecomes('visible');

    assertDeepEquals(['open-meteo: boston'], requests());
  });

  test('ShowingTheTabAgainWithFreshWeatherAsksNothing', async function() {
    useMovableTime();
    save(card(OPEN_METEO, BOSTON, {
      weather: reading(12.5, WeatherCondition.kRain),
      weatherAt: Date.now() - WEATHER_REFRESH_INTERVAL_MS / 4,
    }));
    const section = show();
    await drawn(section);

    // Hidden for a while, but not long enough for the weather to grow old.
    tabBecomes('hidden');
    advanceTime(WEATHER_REFRESH_INTERVAL_MS / 4);
    tabBecomes('visible');

    assertEquals(0, requestCount());
  });

  test('LeavingWeatherStopsTheChecks', async function() {
    useMovableTime();
    save(card(
        OPEN_METEO, BOSTON,
        freshWeather(reading(12.5, WeatherCondition.kRain))));
    const section = show();
    await drawn(section);
    assertEquals(0, requestCount());

    // The user goes to another section. Nothing may be thrown afterwards.
    section.remove();
    advanceTime(2 * WEATHER_REFRESH_INTERVAL_MS);

    assertEquals(0, requestCount());
  });

  test('AnAnswerThatArrivesWhileHiddenIsApplied', async function() {
    useMovableTime();
    save(card(
        OPEN_METEO, BOSTON, oldWeather(reading(12.5, WeatherCondition.kRain))));
    const section = show();
    await drawn(section);
    assertDeepEquals(['open-meteo: boston'], requests());

    tabBecomes('hidden');
    await push(
        section,
        group(
            'open-meteo',
            weatherFor('boston', reading(7.0, WeatherCondition.kCloudy))));

    assertEquals(
        '7°C', textOf(tileOf(section, OPEN_METEO, BOSTON), '#temperature'));
  });

  test('WithNoReplyThePageRetriesThreeTimesThenStops', async function() {
    useMovableTime();
    save(card(
        OPEN_METEO, BOSTON, oldWeather(reading(12.5, WeatherCondition.kRain))));
    const section = show();
    await drawn(section);
    assertDeepEquals(['open-meteo: boston'], requests());

    // No answer ever comes. On to well past the retry window.
    advanceTime(2 * RETRY_WINDOW_MS);
    await drawn(section);

    assertEquals(1 + MAX_RETRIES, requestCount());
    for (const request of requests()) {
      assertEquals('open-meteo: boston', request);
    }
    // The tile still shows its earlier weather.
    assertEquals(
        '13°C', textOf(tileOf(section, OPEN_METEO, BOSTON), '#temperature'));
  });

  test(
      'NoCheckAsksWhileSettingsIsOpenAndTheNextCheckAfterCancelDoes',
      async function() {
        useMovableTime();
        save(card(
            OPEN_METEO, BOSTON,
            freshWeather(reading(12.5, WeatherCondition.kRain))));
        const section = show();
        await drawn(section);
        assertEquals(0, requestCount());

        section.shadowRoot!.querySelector<HTMLElement>(
                               '#chooseCities')!.click();
        await drawn(section);
        assertTrue(panelIsOpen(section));
        // Boston's weather grows old behind the open panel. Nothing is asked.
        advanceTime(2 * WEATHER_REFRESH_INTERVAL_MS);
        assertEquals(0, requestCount());

        const panel = section.shadowRoot!.querySelector(
                                             'weather-city-panel')!.shadowRoot!;
        panel.querySelector<HTMLElement>('#cancel')!.click();
        await drawn(section);
        assertFalse(panelIsOpen(section));
        // Cancel itself asks for nothing.
        assertEquals(0, requestCount());

        // One check later Boston is asked. Only one: a second check with no
        // reply would send a retry as well.
        advanceTime(REFRESH_CHECK_INTERVAL_MS);
        assertDeepEquals(['open-meteo: boston'], requests());
      });

  test('NoRetryIsSentWhileTheTabIsHidden', async function() {
    useMovableTime();
    save(card(
        OPEN_METEO, BOSTON, oldWeather(reading(12.5, WeatherCondition.kRain))));
    const section = show();
    await drawn(section);
    assertDeepEquals(['open-meteo: boston'], requests());

    // No answer comes, and the tab is hidden.
    tabBecomes('hidden');
    advanceTime(2 * SHOW_NO_RESPONSE_AFTER_WAITING_MS);

    assertDeepEquals(['open-meteo: boston'], requests());
  });

  test(
      'NothingIsAskedWhenTheTabIsShownAgainWithSettingsOpen', async function() {
        useMovableTime();
        save(card(
            OPEN_METEO, BOSTON,
            freshWeather(reading(12.5, WeatherCondition.kRain))));
        const section = show();
        await drawn(section);
        section.shadowRoot!.querySelector<HTMLElement>(
                               '#chooseCities')!.click();
        await drawn(section);
        assertTrue(panelIsOpen(section));

        // With the panel open the tab is hidden, long enough for Boston's
        // weather to grow old, and shown again.
        tabBecomes('hidden');
        advanceTime(2 * WEATHER_REFRESH_INTERVAL_MS);
        tabBecomes('visible');
        await drawn(section);

        // The panel is still open: nothing is asked, now or on the checks that
        // follow.
        assertTrue(panelIsOpen(section));
        assertEquals(0, requestCount());
        advanceTime(2 * REFRESH_CHECK_INTERVAL_MS);
        assertEquals(0, requestCount());

        // Once the panel is closed, the next check carries on as usual.
        const panel = section.shadowRoot!.querySelector(
                                             'weather-city-panel')!.shadowRoot!;
        panel.querySelector<HTMLElement>('#cancel')!.click();
        await drawn(section);
        assertEquals(0, requestCount());
        advanceTime(REFRESH_CHECK_INTERVAL_MS);
        assertDeepEquals(['open-meteo: boston'], requests());
      });
});
