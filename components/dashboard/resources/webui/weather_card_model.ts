// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// weather_card_model — the rules of the weather cards, as plain functions.
//
// Plain data in, plain data out. Nothing here touches the page, the browser or
// storage, and nothing reads the clock: the time is passed in as `now`, in
// milliseconds. Every function returns a new list and changes nothing it was
// given.
//
// Two shapes:
//  - CardRecord: what is saved for one card.
//  - Card: that record, plus what lives only while the page is open (whether
//    the city is still in the browser's list, a request that is out, when the
//    card was last asked, the retries it has used, the last error).

import {WeatherCondition} from './dashboard.mojom-webui.js';
import type {City, LocationOutcome, ProviderInfo, WeatherError, WeatherLocation, WeatherReading, WeatherResultGroup} from './dashboard.mojom-webui.js';

export const SAVED_STATE_VERSION = 1;
// Weather this old is asked for again.
export const WEATHER_REFRESH_INTERVAL_MS = 15 * 60 * 1000;
// A tile that has waited this long for its answer shows "Updating…".
export const SHOW_UPDATING_AFTER_WAITING_MS = 1000;
// A tile that has waited this long for its answer shows "No response".
export const SHOW_NO_RESPONSE_AFTER_WAITING_MS = 60 * 1000;
// How often the page looks for tiles that are due.
export const REFRESH_CHECK_INTERVAL_MS = 60 * 1000;
// A tile is sent again at most this many times while the section lives.
export const MAX_RETRIES = 3;
// A retry is made only this soon after the ask it repeats: the first third of
// the refresh interval.
export const RETRY_WINDOW_MS = WEATHER_REFRESH_INTERVAL_MS / 3;

export interface CardProvider {
  id: string;
  displayName: string;
  attributionUrl: string;
}

// What is saved for one card.
export interface CardRecord {
  provider: CardProvider;
  city: City;                // the browser's entry, whole
  weather?: WeatherReading;  // last good weather
  weatherAt?: number;        // the page's clock when it arrived
}

export interface SavedWeatherState {
  version: number;
  cards: CardRecord[];
}

// One card while the page is open: the record plus what is never saved.
export interface Card extends CardRecord {
  supported: boolean;     // false = the city has left the browser's list
  waitingSince?: number;  // set while an answer is awaited
  // The page's time of this card's last ordinary ask. A retry does not move
  // it. Kept after the answer arrives.
  lastAskedAt?: number;
  // Retries used since the section appeared. Left out when none.
  retriesUsed?: number;
  error?: WeatherError;  // set when the last answer was an error
}

export interface WeatherRequest {
  providerId: string;
  locations: WeatherLocation[];
}

// One card = one city from one provider. Chicago from two providers is two
// cards, with two keys.
export function providerAndCityKey(providerId: string, cityId: string): string {
  return `${providerId}|${cityId}`;
}

function keyOf(card: CardRecord): string {
  return providerAndCityKey(card.provider.id, card.city.id);
}

function toCardProvider(provider: CardProvider): CardProvider {
  return {
    id: provider.id,
    displayName: provider.displayName,
    attributionUrl: provider.attributionUrl,
  };
}

// ---- The saved state ------------------------------------------------------

// A saved state is text that anything may have changed. Nothing in it is
// trusted: each value is checked, and only the checked values are copied out.
type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function readProvider(value: unknown): CardProvider|null {
  if (!isFields(value)) {
    return null;
  }
  const id = value['id'];
  const displayName = value['displayName'];
  const attributionUrl = value['attributionUrl'];
  if (typeof id !== 'string' || typeof displayName !== 'string' ||
      typeof attributionUrl !== 'string') {
    return null;
  }
  return {id, displayName, attributionUrl};
}

function readCity(value: unknown): City|null {
  if (!isFields(value)) {
    return null;
  }
  const id = value['id'];
  const displayName = value['displayName'];
  const state = value['state'];
  const latitude = value['latitude'];
  const longitude = value['longitude'];
  if (typeof id !== 'string' || typeof displayName !== 'string' ||
      typeof state !== 'string' || !isNumber(latitude) ||
      !isNumber(longitude)) {
    return null;
  }
  return {id, displayName, state, latitude, longitude};
}

function readWeather(value: unknown): WeatherReading|null {
  if (!isFields(value)) {
    return null;
  }
  const temperatureCelsius = value['temperatureCelsius'];
  const condition = value['condition'];
  const isDaytime = value['isDaytime'];
  // JSON has no "missing number": a reading with no wind is saved as null.
  const windSpeedKmh = value['windSpeedKmh'] ?? null;
  if (!isNumber(temperatureCelsius) || !isNumber(condition) ||
      !Number.isInteger(condition) || condition < WeatherCondition.MIN_VALUE ||
      condition > WeatherCondition.MAX_VALUE ||
      typeof isDaytime !== 'boolean' ||
      (windSpeedKmh !== null && !isNumber(windSpeedKmh))) {
    return null;
  }
  return {temperatureCelsius, condition, isDaytime, windSpeedKmh};
}

function readRecord(value: unknown): CardRecord|null {
  if (!isFields(value)) {
    return null;
  }
  const provider = readProvider(value['provider']);
  const city = readCity(value['city']);
  if (!provider || !city) {
    return null;
  }
  // The weather and its stamp are saved together or not at all.
  const savedWeather = value['weather'];
  const savedStamp = value['weatherAt'];
  if (savedWeather === undefined && savedStamp === undefined) {
    return {provider, city};
  }
  const weather = readWeather(savedWeather);
  if (!weather || !isNumber(savedStamp)) {
    return null;
  }
  return {provider, city, weather, weatherAt: savedStamp};
}

// Turns what storage handed back into cards. If the saved state does not
// check out in ANY way, the whole state is dropped and the result is no cards:
// a half-read state is worse than a fresh start.
export function cardsFromSavedState(saved: unknown): Card[] {
  if (!isFields(saved) || saved['version'] !== SAVED_STATE_VERSION) {
    return [];
  }
  const entries = saved['cards'];
  if (!Array.isArray(entries)) {
    return [];
  }
  const cards: Card[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const record = readRecord(entry);
    if (!record || seen.has(keyOf(record))) {
      return [];
    }
    seen.add(keyOf(record));
    cards.push({...record, supported: true});
  }
  return cards;
}

// The state to save. Cards whose city has left the list are left out, and so
// is everything that lives only while the page is open.
export function toSavedState(cards: Card[]): SavedWeatherState {
  const records = cards.filter(card => card.supported).map(card => {
    const record: CardRecord = {
      provider: toCardProvider(card.provider),
      city: {...card.city},
    };
    if (card.weather !== undefined && card.weatherAt !== undefined) {
      record.weather = {...card.weather};
      record.weatherAt = card.weatherAt;
    }
    return record;
  });
  return {version: SAVED_STATE_VERSION, cards: records};
}

// ---- When the section is shown --------------------------------------------

// Checks the cards against the browser's list. Three things, in this order:
//  1. a card whose provider or city is not in the list is marked not supported
//     (it is kept, so it can be shown once);
//  2. a provider with more supported cards than its limit loses all of them;
//  3. every supported card takes the browser's current provider and city
//     entries, so a renamed city shows its new name.
export function checkAgainstBrowserList(
    cards: Card[], providers: ProviderInfo[]): Card[] {
  const checked = cards.map((card): Card => {
    const provider = providers.find(p => p.id === card.provider.id);
    const city = provider?.cities.find(c => c.id === card.city.id);
    if (!provider || !city) {
      return {...card, supported: false};
    }
    return {
      ...card,
      supported: true,
      provider: toCardProvider(provider),
      city: {...city},
    };
  });

  const counts = new Map<string, number>();
  for (const card of checked) {
    if (card.supported) {
      counts.set(card.provider.id, (counts.get(card.provider.id) ?? 0) + 1);
    }
  }
  const overTheLimit =
      new Set(providers.filter(p => (counts.get(p.id) ?? 0) > p.maxCities)
                  .map(p => p.id));
  return checked.filter(
      card => !(card.supported && overTheLimit.has(card.provider.id)));
}

// ---- Changes made by the user ---------------------------------------------

// Adds a card with no weather yet. Adding a card that is already there changes
// nothing.
export function addCard(
    cards: Card[], provider: ProviderInfo, city: City): Card[] {
  const key = providerAndCityKey(provider.id, city.id);
  if (cards.some(card => keyOf(card) === key)) {
    return [...cards];
  }
  return [
    ...cards,
    {provider: toCardProvider(provider), city: {...city}, supported: true},
  ];
}

// Removes a card, supported or not.
export function removeCard(
    cards: Card[], providerId: string, cityId: string): Card[] {
  const key = providerAndCityKey(providerId, cityId);
  return cards.filter(card => keyOf(card) !== key);
}

// ---- What to ask -----------------------------------------------------------

function needsFreshWeather(card: Card, now: number): boolean {
  if (card.weather === undefined || card.weatherAt === undefined) {
    return true;
  }
  // A stamp later than the clock means the clock was changed: ask again.
  return card.weatherAt > now ||
      now - card.weatherAt >= WEATHER_REFRESH_INTERVAL_MS;
}

// The cards to ask for when the section is shown: supported, and with no good
// weather newer than WEATHER_REFRESH_INTERVAL_MS.
export function cardsNeedingFreshWeather(cards: Card[], now: number): Card[] {
  return cards.filter(card => card.supported && needsFreshWeather(card, now));
}

// An ordinary refresh: the card's weather is missing or old, and its last
// ordinary ask was not within the last refresh interval. Nothing else stops
// it: a card is refreshed for as long as the page checks.
function isDueForOrdinaryRefresh(card: Card, now: number): boolean {
  if (!needsFreshWeather(card, now)) {
    return false;
  }
  const lastAsked = card.lastAskedAt;
  // A time later than the clock means the clock was changed: long ago.
  return lastAsked === undefined || lastAsked > now ||
      now - lastAsked >= WEATHER_REFRESH_INTERVAL_MS;
}

// A retry: the card's request got no reply at all (it shows "No response"),
// its last ordinary ask is less than RETRY_WINDOW_MS ago, and it has retries
// left. The age of its weather does not matter. An error is a reply: a card
// that got one is never retried.
function isDueForRetry(card: Card, now: number): boolean {
  const lastAsked = card.lastAskedAt;
  return showsNoResponse(card, now) && lastAsked !== undefined &&
      lastAsked <= now && now - lastAsked < RETRY_WINDOW_MS &&
      (card.retriesUsed ?? 0) < MAX_RETRIES;
}

// The cards a check asks for: supported, and due for an ordinary refresh or
// for a retry.
export function cardsDueForRefresh(cards: Card[], now: number): Card[] {
  return cards.filter(
      card => card.supported &&
          (isDueForOrdinaryRefresh(card, now) || isDueForRetry(card, now)));
}

// The cards to ask for on Apply: every supported card.
export function allSupportedCards(cards: Card[]): Card[] {
  return cards.filter(card => card.supported);
}

// One request per provider, never an empty one. The coordinates come from the
// browser's list, never from the card: a saved card may hold old ones.
export function buildRequests(
    toAsk: Card[], providers: ProviderInfo[]): WeatherRequest[] {
  const requests: WeatherRequest[] = [];
  for (const card of toAsk) {
    if (!card.supported) {
      continue;
    }
    const city = providers.find(p => p.id === card.provider.id)
                     ?.cities.find(c => c.id === card.city.id);
    if (!city) {
      continue;
    }
    let request = requests.find(r => r.providerId === card.provider.id);
    if (!request) {
      request = {providerId: card.provider.id, locations: []};
      requests.push(request);
    }
    request.locations.push({
      cityId: city.id,
      latitude: city.latitude,
      longitude: city.longitude,
    });
  }
  return requests;
}

// Notes on each asked card when it was asked. A card keeps showing its weather
// while it waits.
//  - A card that is due for a retry at `now` uses one of its retries and keeps
//    its "last asked" time: a retry does not move the next refresh. Whoever
//    asks, sending an unanswered request again is a retry.
//  - Any other card takes `now` as its "last asked" time.
export function recordAskedTime(
    cards: Card[], asked: Card[], now: number): Card[] {
  const askedKeys = new Set(asked.map(keyOf));
  return cards.map((card): Card => {
    if (!askedKeys.has(keyOf(card))) {
      return card;
    }
    if (isDueForRetry(card, now)) {
      return {
        ...card,
        waitingSince: now,
        retriesUsed: (card.retriesUsed ?? 0) + 1,
      };
    }
    return {...card, waitingSince: now, lastAskedAt: now};
  });
}

// ---- Answers ---------------------------------------------------------------

// Applies the browser's answers. A card is found by its provider id and its
// city id together. An answer for a card that is not here is ignored.
//  - Weather: the card takes it, is stamped with `now`, and loses its error.
//  - An error: the card keeps its weather and its stamp, and holds the error.
// Either way the card is no longer waiting. It keeps its "last asked" time and
// the retries it has used: an answer gives no retry back.
export function applyWeatherAnswers(
    cards: Card[], groups: WeatherResultGroup[], now: number): Card[] {
  const outcomes = new Map<string, LocationOutcome>();
  for (const group of groups) {
    for (const result of group.results) {
      outcomes.set(
          providerAndCityKey(group.providerId, result.cityId), result.result);
    }
  }
  return cards.map((card): Card => {
    const outcome = outcomes.get(keyOf(card));
    if (!outcome || !card.supported) {
      return card;
    }
    const answered: Card = {
      provider: card.provider,
      city: card.city,
      supported: true,
    };
    if (card.lastAskedAt !== undefined) {
      answered.lastAskedAt = card.lastAskedAt;
    }
    if (card.retriesUsed !== undefined) {
      answered.retriesUsed = card.retriesUsed;
    }
    if (outcome.weather) {
      answered.weather = {...outcome.weather.reading};
      answered.weatherAt = now;
      return answered;
    }
    if (outcome.error) {
      if (card.weather !== undefined && card.weatherAt !== undefined) {
        answered.weather = card.weather;
        answered.weatherAt = card.weatherAt;
      }
      answered.error = {...outcome.error};
      return answered;
    }
    return card;
  });
}

// ---- For the screen --------------------------------------------------------

function compareText(a: string, b: string): number {
  return a < b ? -1 : (a > b ? 1 : 0);
}

// By city name, then city id, then provider name. The city id keeps two
// different cities with one name apart.
export function sortCards(cards: Card[]): Card[] {
  return [...cards].sort(
      (a, b) => a.city.displayName.localeCompare(b.city.displayName) ||
          compareText(a.city.id, b.city.id) ||
          a.provider.displayName.localeCompare(b.provider.displayName));
}

// Takes cards already sorted by sortCards(). A card starts a new group when
// its city id differs from the card before it.
export function groupByCity(sorted: Card[]): Card[][] {
  const groups: Card[][] = [];
  for (const card of sorted) {
    const last = groups[groups.length - 1];
    if (last && last[0]?.city.id === card.city.id) {
      last.push(card);
    } else {
      groups.push([card]);
    }
  }
  return groups;
}

// The keys of the cards that count as ticked in the picker. A card whose city
// has left the list is not ticked, so it never counts toward a limit.
export function tickedKeys(cards: Card[]): Set<string> {
  return new Set(cards.filter(card => card.supported).map(keyOf));
}

export function showsUpdatingMark(card: Card, now: number): boolean {
  return card.waitingSince !== undefined &&
      now - card.waitingSince >= SHOW_UPDATING_AFTER_WAITING_MS;
}

export function showsNoResponse(card: Card, now: number): boolean {
  return card.waitingSince !== undefined &&
      now - card.waitingSince >= SHOW_NO_RESPONSE_AFTER_WAITING_MS;
}
