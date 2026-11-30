// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// weather_card_storage — where the weather cards are kept between visits.
//
// This is the ONLY file that knows the place. Today it is the page's local
// storage: one name holds the whole state, as JSON text. Everything else works
// with the state object and never sees text. If the place changes later (a
// browser pref, for example), only this file changes.
//
// Neither function throws. Storage can be blocked or full; the weather section
// must still work for that visit.

import type {SavedWeatherState} from './weather_card_model.js';

// The one name in local storage that holds the state.
export const WEATHER_STATE_KEY = 'dashboard.weather.state';

// What was saved, as a value nobody has checked yet: cardsFromSavedState()
// checks it. null means nothing usable: nothing is saved, the saved text is
// not JSON, or storage cannot be read.
export function readWeatherState(): unknown {
  try {
    const text = window.localStorage.getItem(WEATHER_STATE_KEY);
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

// Replaces the whole saved state in one write.
export function writeWeatherState(state: SavedWeatherState): void {
  try {
    window.localStorage.setItem(WEATHER_STATE_KEY, JSON.stringify(state));
  } catch {
    // Storage is blocked or full. The cards stay on screen for this visit.
  }
}
