// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// WeatherCardModelTest: the rules of the weather cards, as plain functions in
// weather_card_model.ts. Plain data in, plain data out: no page, no browser
// call, no storage.
//
// The test plan (the sprint's test-plan.md) holds what each test must prove,
// under the same name.
//
// Two rules for every test here:
//  - No check sits on a boundary. "Well inside" a limit is half of its
//    constant, "well past" is double. The constants are used by name, never as
//    numbers.
//  - Time is the `now` argument. `T` is any fixed time.

import {WeatherCondition, WeatherErrorCode} from 'chrome://dashboard/dashboard.mojom-webui.js';
import type {City, LocationResult, ProviderInfo, WeatherReading, WeatherResultGroup} from 'chrome://dashboard/dashboard.mojom-webui.js';
import {allNormalCards, applyResults, buildRequests, cardsFromSavedState, checkAgainstList, cityKey, groupByCity, markAsked, NO_RESPONSE_AFTER_MS, SAVED_STATE_VERSION, showsNoResponse, showsUpdatingMark, sortCards, STALE_AFTER_MS, staleCards, tickedKeys, toSavedState, UPDATING_MARK_AFTER_MS} from 'chrome://dashboard/weather_card_model.js';
import type {Card, CardProvider} from 'chrome://dashboard/weather_card_model.js';
import {assertDeepEquals, assertEquals, assertFalse, assertTrue} from 'chrome://webui-test/chai_assert.js';

// Any fixed time, in milliseconds.
const T = 1764230400000;

// The two sources and six cities, with the values the browser's list holds
// (components/dashboard/weather/weather_config.h).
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

const BOSTON: City = {
  id: 'boston',
  displayName: 'Boston',
  state: 'MA',
  latitude: 42.3601,
  longitude: -71.0589,
};
const CHICAGO: City = {
  id: 'chicago',
  displayName: 'Chicago',
  state: 'IL',
  latitude: 41.8781,
  longitude: -87.6298,
};
const DENVER: City = {
  id: 'denver',
  displayName: 'Denver',
  state: 'CO',
  latitude: 39.7392,
  longitude: -104.9903,
};
const NEW_YORK: City = {
  id: 'new-york',
  displayName: 'New York',
  state: 'NY',
  latitude: 40.7128,
  longitude: -74.0060,
};
const SEATTLE: City = {
  id: 'seattle',
  displayName: 'Seattle',
  state: 'WA',
  latitude: 47.6062,
  longitude: -122.3321,
};
// A made-up city that is in a saved state and not in the browser's list.
const TULSA: City = {
  id: 'tulsa',
  displayName: 'Tulsa',
  state: 'OK',
  latitude: 36.154,
  longitude: -95.9928,
};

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
    windSpeedKmh: number|null = null): WeatherReading {
  return {temperatureCelsius, condition, isDaytime: true, windSpeedKmh};
}

function weatherFor(cityId: string, weather: WeatherReading): LocationResult {
  return {
    cityId,
    result:
        {weather: {reading: weather, fetchedAt: '2026-11-27T09:00:00.000Z'}},
  };
}

function errorFor(cityId: string, code: WeatherErrorCode, retryable: boolean):
    LocationResult {
  return {cityId, result: {error: {code, retryable}}};
}

function group(
    providerId: string, results: LocationResult[]): WeatherResultGroup {
  return {requestId: 1, providerId, results};
}

// The one card of this source and city. Fails the test if it is not there
// exactly once.
function find(cards: Card[], provider: CardProvider, city: City): Card {
  const found =
      cards.filter(c => c.provider.id === provider.id && c.city.id === city.id);
  assertEquals(1, found.length, `${provider.id} ${city.id}`);
  return found[0]!;
}

function cityIds(cards: Card[]): string[] {
  return cards.map(c => c.city.id);
}

suite('WeatherCardModelTest', function() {
  // The saved state

  test('NothingSavedGivesNoCards', function() {
    assertDeepEquals([], cardsFromSavedState(null));
  });

  test('WrongShapeVersionOrTypeStartsNew', function() {
    const valid = toSavedState([
      card(OPEN_METEO, BOSTON, {
        weather: reading(12.5, WeatherCondition.kRain, 18.0),
        weatherAt: T,
      }),
    ]);
    // The starting point really is valid, so each case below fails for the one
    // thing it changes.
    assertEquals(1, cardsFromSavedState(valid).length);

    const good = valid.cards[0]!;
    const textForANumber = {
      version: valid.version,
      cards: [{
        ...good,
        weather: {...good.weather, temperatureCelsius: '12.5'},
      }],
    };
    const oneGoodOneBad = {
      version: valid.version,
      cards: [good, {provider: {id: 'open-meteo'}}],
    };

    const cases: Array<[string, unknown]> = [
      ['a number', 7],
      ['a string', 'weather'],
      ['an empty object', {}],
      ['an unknown version', {version: SAVED_STATE_VERSION + 1, cards: []}],
      ['no cards', {version: SAVED_STATE_VERSION}],
      [
        'a card with no city',
        {
          version: SAVED_STATE_VERSION,
          cards: [{provider: {id: 'open-meteo'}}],
        },
      ],
      ['text where a number belongs', textForANumber],
      ['one good card and one bad card', oneGoodOneBad],
    ];
    for (const [what, value] of cases) {
      assertDeepEquals([], cardsFromSavedState(value), what);
    }
  });

  test('SaveThenLoadGivesTheSameCards', function() {
    const boston = card(OPEN_METEO, BOSTON, {
      weather: reading(12.5, WeatherCondition.kRain, 18.0),
      weatherAt: T,
      askedAt: T,
      error: {code: WeatherErrorCode.kTimeout, retryable: true},
    });
    const seattle = card(OPEN_METEO, SEATTLE);

    const loaded = cardsFromSavedState(toSavedState([boston, seattle]));

    assertEquals(2, loaded.length);
    const loadedBoston = find(loaded, OPEN_METEO, BOSTON);
    assertDeepEquals(boston.provider, loadedBoston.provider);
    assertDeepEquals(boston.city, loadedBoston.city);
    assertDeepEquals(boston.weather, loadedBoston.weather);
    assertEquals(T, loadedBoston.weatherAt);
    const loadedSeattle = find(loaded, OPEN_METEO, SEATTLE);
    assertEquals(undefined, loadedSeattle.weather);
    assertEquals(undefined, loadedSeattle.weatherAt);
    for (const c of loaded) {
      assertEquals(undefined, c.askedAt, c.city.id);
      assertEquals(undefined, c.error, c.city.id);
      assertTrue(c.supported, c.city.id);
    }
  });

  // Checked against the browser's list

  test('CardInTheListIsNormalWithTheBrowsersName', function() {
    const weather = reading(12.5, WeatherCondition.kRain, 18.0);
    const saved = card(
        OPEN_METEO, {...BOSTON, displayName: 'Boston (old)'},
        {weather, weatherAt: T});

    const checked = checkAgainstList([saved], browsersList());

    const boston = find(checked, OPEN_METEO, BOSTON);
    assertTrue(boston.supported);
    assertEquals('Boston', boston.city.displayName);
    assertDeepEquals(weather, boston.weather);
    assertEquals(T, boston.weatherAt);
  });

  test('CardNotInTheListIsNotSupported', function() {
    const weather = reading(20.0, WeatherCondition.kClear);
    const cards = [
      card(OPEN_METEO, BOSTON),
      card(OPEN_METEO, TULSA, {weather, weatherAt: T}),
    ];

    const checked = checkAgainstList(cards, browsersList());

    assertEquals(2, checked.length);
    assertTrue(find(checked, OPEN_METEO, BOSTON).supported);
    const tulsa = find(checked, OPEN_METEO, TULSA);
    assertFalse(tulsa.supported);
    assertEquals('Tulsa', tulsa.city.displayName);
    assertEquals('OK', tulsa.city.state);
    assertDeepEquals(OPEN_METEO, tulsa.provider);
    assertDeepEquals(weather, tulsa.weather);
  });

  test('WholeSourceGoneMakesItsCardsNotSupported', function() {
    const cards = [card(OPEN_METEO, BOSTON), card(NWS, NEW_YORK)];

    const checked = checkAgainstList(cards, [source(OPEN_METEO, 50)]);

    assertEquals(2, checked.length);
    assertTrue(find(checked, OPEN_METEO, BOSTON).supported);
    assertFalse(find(checked, NWS, NEW_YORK).supported);
  });

  test('NotSupportedCardsAreOutsideTheLimit', function() {
    const cards = [
      card(OPEN_METEO, BOSTON),
      card(OPEN_METEO, SEATTLE),
      card(OPEN_METEO, TULSA),
    ];

    const checked = checkAgainstList(cards, [source(OPEN_METEO, 2)]);

    // Two supported cards is not over a limit of two: both are still there.
    assertTrue(find(checked, OPEN_METEO, BOSTON).supported);
    assertTrue(find(checked, OPEN_METEO, SEATTLE).supported);
    const ticked = tickedKeys(checked);
    assertEquals(2, ticked.size);
    assertTrue(ticked.has(cityKey('open-meteo', 'boston')));
    assertTrue(ticked.has(cityKey('open-meteo', 'seattle')));
    assertFalse(ticked.has(cityKey('open-meteo', 'tulsa')));
  });

  test('DriftedCardsAreLeftOutOfTheSavedState', function() {
    const cards = [
      card(OPEN_METEO, BOSTON),
      card(OPEN_METEO, TULSA, {supported: false}),
    ];

    const saved = toSavedState(cards);

    assertEquals(SAVED_STATE_VERSION, saved.version);
    assertEquals(1, saved.cards.length);
    assertEquals('boston', saved.cards[0]!.city.id);
  });

  test('OverTheLimitResetsThatSourceOnly', function() {
    const cards = [
      card(OPEN_METEO, BOSTON),
      card(OPEN_METEO, SEATTLE),
      card(OPEN_METEO, DENVER),
      card(NWS, NEW_YORK),
    ];

    // Three cards against a limit of two: that source starts again.
    const overTheLimit =
        checkAgainstList(cards, [source(OPEN_METEO, 2), source(NWS, 10)]);
    assertEquals(1, overTheLimit.length);
    assertTrue(find(overTheLimit, NWS, NEW_YORK).supported);

    // Three cards against a limit of three: nothing is reset.
    const atTheLimit =
        checkAgainstList(cards, [source(OPEN_METEO, 3), source(NWS, 10)]);
    assertEquals(4, atTheLimit.length);
  });

  // What is asked

  test('NoCardsMeansNoRequest', function() {
    assertDeepEquals([], buildRequests(staleCards([], T), browsersList()));
  });

  test('OnlyDriftedCardsMeansNoRequest', function() {
    const cards = [
      card(OPEN_METEO, TULSA, {supported: false}),
      card(NWS, TULSA, {supported: false}),
    ];

    const stale = staleCards(cards, T);
    const normal = allNormalCards(cards);

    assertDeepEquals([], stale);
    assertDeepEquals([], normal);
    assertDeepEquals([], buildRequests(stale, browsersList()));
    assertDeepEquals([], buildRequests(normal, browsersList()));
  });

  test('CardWithNoWeatherIsStale', function() {
    const cards = [card(OPEN_METEO, BOSTON)];
    assertDeepEquals(['boston'], cityIds(staleCards(cards, T)));
  });

  test('WeatherWellPastTheLimitIsStale', function() {
    const cards = [card(OPEN_METEO, BOSTON, {
      weather: reading(12.5, WeatherCondition.kRain),
      weatherAt: T - 2 * STALE_AFTER_MS,
    })];
    assertDeepEquals(['boston'], cityIds(staleCards(cards, T)));
  });

  test('WeatherWellInsideTheLimitIsNotStale', function() {
    const cards = [card(OPEN_METEO, BOSTON, {
      weather: reading(12.5, WeatherCondition.kRain),
      weatherAt: T - STALE_AFTER_MS / 2,
    })];
    assertDeepEquals([], staleCards(cards, T));
  });

  test('TenCardsFourStaleAsksForJustTheFour', function() {
    const cities: City[] = [];
    for (let i = 0; i < 10; i++) {
      cities.push({
        id: `city-${i}`,
        displayName: `City ${i}`,
        state: 'ZZ',
        latitude: i,
        longitude: -i,
      });
    }
    // The stale ones are spread out, so their place in the list is no help.
    const staleIds = ['city-1', 'city-4', 'city-6', 'city-9'];
    const cards = cities.map(
        c => card(OPEN_METEO, c, {
          weather: reading(12.5, WeatherCondition.kRain),
          weatherAt: staleIds.includes(c.id) ? T - 2 * STALE_AFTER_MS :
                                               T - STALE_AFTER_MS / 2,
        }));

    const requests =
        buildRequests(staleCards(cards, T), [source(OPEN_METEO, 50, cities)]);

    assertEquals(1, requests.length);
    assertEquals('open-meteo', requests[0]!.providerId);
    assertDeepEquals(staleIds, requests[0]!.locations.map(l => l.cityId));
  });

  test('TwoSourcesGiveOneRequestEachWithTheListsCoordinates', function() {
    const cards = [
      // The saved coordinates are wrong on purpose: they must not be sent.
      card(OPEN_METEO, {...BOSTON, latitude: 0, longitude: 0}),
      card(NWS, NEW_YORK),
    ];

    const requests = buildRequests(staleCards(cards, T), browsersList());

    assertEquals(2, requests.length);
    assertDeepEquals(
        [{cityId: 'boston', latitude: 42.3601, longitude: -71.0589}],
        requests.find(r => r.providerId === 'open-meteo')!.locations);
    assertDeepEquals(
        [{cityId: 'new-york', latitude: 40.7128, longitude: -74.0060}],
        requests.find(r => r.providerId === 'nws')!.locations);
  });

  test('CardWhoseLastAnswerWasAnErrorIsStaleAgain', function() {
    const cards = [card(OPEN_METEO, BOSTON, {
      weather: reading(12.5, WeatherCondition.kRain),
      weatherAt: T - 2 * STALE_AFTER_MS,
    })];

    const answered = applyResults(
        cards,
        [group('open-meteo', [errorFor(
                                 'boston', WeatherErrorCode.kTimeout, true)])],
        T);

    // An error does not stamp the card, so it is asked again on the next
    // showing, not 15 minutes later.
    assertDeepEquals(
        ['boston'], cityIds(staleCards(answered, T + STALE_AFTER_MS / 2)));
  });

  test('StampLaterThanTheClockIsStale', function() {
    const cards = [card(OPEN_METEO, BOSTON, {
      weather: reading(12.5, WeatherCondition.kRain),
      weatherAt: T + 2 * STALE_AFTER_MS,
    })];
    assertDeepEquals(['boston'], cityIds(staleCards(cards, T)));
  });

  // Answers applied

  test('WeatherUpdatesTheCardAndStampsIt', function() {
    const cards = [card(OPEN_METEO, BOSTON, {
      askedAt: T - UPDATING_MARK_AFTER_MS / 2,
      error: {code: WeatherErrorCode.kServerError, retryable: true},
    })];
    const weather = reading(13.0, WeatherCondition.kCloudy, 18.0);

    const answered = applyResults(
        cards, [group('open-meteo', [weatherFor('boston', weather)])], T);

    const boston = find(answered, OPEN_METEO, BOSTON);
    assertDeepEquals(weather, boston.weather);
    // The page's clock, not the time the browser sent.
    assertEquals(T, boston.weatherAt);
    assertEquals(undefined, boston.error);
    assertEquals(undefined, boston.askedAt);
  });

  test('MissingWindStaysMissing', function() {
    const cards = [card(OPEN_METEO, BOSTON, {askedAt: T})];

    const answered = applyResults(
        cards,
        [group(
            'open-meteo',
            [weatherFor('boston', reading(13.0, WeatherCondition.kCloudy))])],
        T);

    assertEquals(
        null, find(answered, OPEN_METEO, BOSTON).weather!.windSpeedKmh);
  });

  test('ErrorKeepsTheWeatherAndItsStamp', function() {
    const weather = reading(12.5, WeatherCondition.kRain, 18.0);
    const stamp = T - 2 * STALE_AFTER_MS;
    const cards = [
      card(OPEN_METEO, BOSTON, {weather, weatherAt: stamp, askedAt: T}),
    ];

    const answered = applyResults(
        cards,
        [group('open-meteo', [errorFor(
                                 'boston', WeatherErrorCode.kTimeout, true)])],
        T);

    const boston = find(answered, OPEN_METEO, BOSTON);
    assertDeepEquals(weather, boston.weather);
    assertEquals(stamp, boston.weatherAt);
    assertDeepEquals(
        {code: WeatherErrorCode.kTimeout, retryable: true}, boston.error);
    assertEquals(undefined, boston.askedAt);
  });

  test('UnknownSourceAndNoCoverageKeepTheCard', function() {
    const codes =
        [WeatherErrorCode.kUnknownProvider, WeatherErrorCode.kNoCoverage];
    for (const code of codes) {
      const cards = [card(NWS, NEW_YORK, {askedAt: T})];

      const answered = applyResults(
          cards, [group('nws', [errorFor('new-york', code, false)])], T);

      assertEquals(1, answered.length);
      const newYork = find(answered, NWS, NEW_YORK);
      assertTrue(newYork.supported);
      assertEquals(code, newYork.error!.code);
    }
  });

  test('AnswerForACardThatIsGoneIsIgnored', function() {
    const cards = [card(OPEN_METEO, BOSTON, {askedAt: T})];
    const weather = reading(13.0, WeatherCondition.kCloudy);

    const answered = applyResults(
        cards,
        [group(
            'open-meteo',
            [
              weatherFor('boston', weather),
              weatherFor('seattle', reading(9.0, WeatherCondition.kRain)),
            ])],
        T);

    assertDeepEquals(['boston'], cityIds(answered));
    assertDeepEquals(weather, answered[0]!.weather);
  });

  test('TheTwoIdsPickTheRightCard', function() {
    const cards = [
      card(OPEN_METEO, CHICAGO, {askedAt: T}),
      card(NWS, CHICAGO, {askedAt: T}),
    ];
    const weather = reading(5.0, WeatherCondition.kSnow);

    const answered = applyResults(
        cards, [group('nws', [weatherFor('chicago', weather)])], T);

    assertDeepEquals(weather, find(answered, NWS, CHICAGO).weather);
    const other = find(answered, OPEN_METEO, CHICAGO);
    assertEquals(undefined, other.weather);
    assertEquals(T, other.askedAt);
  });

  test('TwoGroupsInOnePushAreBothApplied', function() {
    const cards = [
      card(OPEN_METEO, BOSTON, {askedAt: T}),
      card(NWS, NEW_YORK, {askedAt: T}),
    ];
    const bostonWeather = reading(13.0, WeatherCondition.kCloudy);
    const newYorkWeather = reading(3.0, WeatherCondition.kSnow);

    // The groups come in the other order than the cards.
    const answered = applyResults(
        cards,
        [
          group('nws', [weatherFor('new-york', newYorkWeather)]),
          group('open-meteo', [weatherFor('boston', bostonWeather)]),
        ],
        T);

    assertDeepEquals(bostonWeather, find(answered, OPEN_METEO, BOSTON).weather);
    assertDeepEquals(newYorkWeather, find(answered, NWS, NEW_YORK).weather);
  });

  test('OneCardsErrorLeavesTheOthersUnchanged', function() {
    const oldWeather = reading(9.0, WeatherCondition.kRain);
    const stamp = T - 2 * STALE_AFTER_MS;
    const cards = [
      card(OPEN_METEO, BOSTON, {weather: oldWeather, weatherAt: stamp}),
      card(OPEN_METEO, SEATTLE, {weather: oldWeather, weatherAt: stamp}),
    ];
    const newWeather = reading(13.0, WeatherCondition.kCloudy);

    const answered = applyResults(
        cards, [group(
                   'open-meteo',
                   [
                     weatherFor('boston', newWeather),
                     errorFor('seattle', WeatherErrorCode.kServerError, true),
                   ])],
        T);

    const boston = find(answered, OPEN_METEO, BOSTON);
    assertDeepEquals(newWeather, boston.weather);
    assertEquals(undefined, boston.error);
    const seattle = find(answered, OPEN_METEO, SEATTLE);
    assertDeepEquals(oldWeather, seattle.weather);
    assertEquals(stamp, seattle.weatherAt);
    assertEquals(WeatherErrorCode.kServerError, seattle.error!.code);
  });

  test('TheSameAnswerTwiceLeavesTheSameCard', function() {
    const cards = [card(OPEN_METEO, BOSTON, {askedAt: T})];
    const groups = [group(
        'open-meteo',
        [weatherFor('boston', reading(13.0, WeatherCondition.kCloudy))])];

    const once = applyResults(cards, groups, T);
    const twice = applyResults(once, groups, T);

    assertEquals(1, twice.length);
    assertDeepEquals(once, twice);
  });

  // Waiting, and the order

  test('AskingNeverClearsACard', function() {
    const weather = reading(12.5, WeatherCondition.kRain);
    const boston = card(OPEN_METEO, BOSTON, {weather, weatherAt: T});
    const seattle = card(OPEN_METEO, SEATTLE, {weather, weatherAt: T});

    const asked = markAsked([boston, seattle], [boston], T);

    const askedBoston = find(asked, OPEN_METEO, BOSTON);
    assertEquals(T, askedBoston.askedAt);
    assertDeepEquals(weather, askedBoston.weather);
    assertEquals(undefined, find(asked, OPEN_METEO, SEATTLE).askedAt);
    // The card that was handed in is not changed.
    assertEquals(undefined, boston.askedAt);
  });

  test('UpdatingMarkShowsOnlyAfterTheWait', function() {
    const boston = card(OPEN_METEO, BOSTON, {askedAt: T});

    assertFalse(showsUpdatingMark(boston, T + UPDATING_MARK_AFTER_MS / 2));
    assertTrue(showsUpdatingMark(boston, T + 2 * UPDATING_MARK_AFTER_MS));

    const later = T + 2 * UPDATING_MARK_AFTER_MS;
    const answered = applyResults(
        [boston],
        [group(
            'open-meteo',
            [weatherFor('boston', reading(13.0, WeatherCondition.kCloudy))])],
        later);
    assertFalse(showsUpdatingMark(find(answered, OPEN_METEO, BOSTON), later));

    // A card that was never asked.
    assertFalse(showsUpdatingMark(
        card(OPEN_METEO, SEATTLE), T + 2 * UPDATING_MARK_AFTER_MS));
  });

  test('NoResponseShowsOnlyAfterTheLongWait', function() {
    const boston = card(OPEN_METEO, BOSTON, {askedAt: T});

    assertFalse(showsNoResponse(boston, T + NO_RESPONSE_AFTER_MS / 2));
    assertTrue(showsNoResponse(boston, T + 2 * NO_RESPONSE_AFTER_MS));

    // A late answer is still taken, and the note goes away.
    const late = T + 3 * NO_RESPONSE_AFTER_MS;
    const weather = reading(13.0, WeatherCondition.kCloudy);
    const answered = applyResults(
        [boston], [group('open-meteo', [weatherFor('boston', weather)])], late);
    const answeredBoston = find(answered, OPEN_METEO, BOSTON);
    assertDeepEquals(weather, answeredBoston.weather);
    assertFalse(showsNoResponse(answeredBoston, late));
  });

  test('CardsAreOrderedByCityThenSource', function() {
    const cards = [
      card(OPEN_METEO, SEATTLE),
      card(OPEN_METEO, CHICAGO),
      card(NWS, NEW_YORK),
      card(OPEN_METEO, BOSTON),
      card(NWS, CHICAGO),
    ];

    const sorted = sortCards(cards);

    assertDeepEquals(
        [
          'Boston (Open-Meteo)',
          'Chicago (National Weather Service)',
          'Chicago (Open-Meteo)',
          'New York (National Weather Service)',
          'Seattle (Open-Meteo)',
        ],
        sorted.map(c => `${c.city.displayName} (${c.provider.displayName})`));
  });

  // Added after the walk against the look

  // Two different cities with one name. Made up: neither is in the list.
  const PORTLAND_ME: City = {
    id: 'portland-me',
    displayName: 'Portland',
    state: 'ME',
    latitude: 43.6591,
    longitude: -70.2568,
  };
  const PORTLAND_OR: City = {
    id: 'portland-or',
    displayName: 'Portland',
    state: 'OR',
    latitude: 45.5152,
    longitude: -122.6784,
  };

  function portlandCards(): Card[] {
    return [
      card(OPEN_METEO, PORTLAND_OR),
      card(NWS, PORTLAND_ME),
      card(NWS, PORTLAND_OR),
      card(OPEN_METEO, PORTLAND_ME),
    ];
  }

  test('CitiesWithOneNameStayApartInTheOrder', function() {
    const sorted = sortCards(portlandCards());

    assertDeepEquals(
        [
          'portland-me (National Weather Service)',
          'portland-me (Open-Meteo)',
          'portland-or (National Weather Service)',
          'portland-or (Open-Meteo)',
        ],
        sorted.map(c => `${c.city.id} (${c.provider.displayName})`));
  });

  test('TilesOfOneCityFormOneGroup', function() {
    const sorted = [
      card(OPEN_METEO, BOSTON),
      card(NWS, CHICAGO),
      card(OPEN_METEO, CHICAGO),
      card(OPEN_METEO, DENVER),
    ];

    const groups = groupByCity(sorted);

    assertDeepEquals(
        [['boston'], ['chicago', 'chicago'], ['denver']], groups.map(cityIds));
    // Every card is in exactly one group, and in the order it came in.
    assertDeepEquals(sorted, groups.flat());

    // One name, two cities: grouped by the city id, not by the name.
    const portlands = sortCards(portlandCards());
    const portlandGroups = groupByCity(portlands);
    assertDeepEquals(
        [['portland-me', 'portland-me'], ['portland-or', 'portland-or']],
        portlandGroups.map(cityIds));
    assertDeepEquals(portlands, portlandGroups.flat());

    assertDeepEquals([], groupByCity([]));
  });
});
