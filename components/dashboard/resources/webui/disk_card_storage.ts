// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// disk_card_storage — where the storage card keeps its sort between visits
// (F17).
//
// This is the ONLY file that knows the place: the page's local storage, one
// name holding the whole state as JSON text. The card works with the state
// object and never sees text.
//
// Neither function throws. Storage can be blocked or full, and the saved text
// can be anything; the card must still sort for that visit.

import {DISK_SORT_COLUMNS} from './disk_card_model.js';
import type {DiskSortColumn} from './disk_card_model.js';

// The one name in local storage that holds the state.
export const DISK_CARD_STATE_KEY = 'dashboard.disk_card.state';

// Raised when the saved shape changes; an older shape is not read.
export const DISK_CARD_STATE_VERSION = 1;

export interface SavedDiskCardState {
  version: number;
  diskSortColumn: DiskSortColumn;
  diskSortAscending: boolean;
}

// The start: Location, going up.
function startState(): SavedDiskCardState {
  return {
    version: DISK_CARD_STATE_VERSION,
    diskSortColumn: 'location',
    diskSortAscending: true,
  };
}

// The saved sort, or the start when nothing usable is saved: nothing saved,
// text that is not JSON, another version, an unknown column, or storage that
// cannot be read.
export function readDiskCardState(): SavedDiskCardState {
  try {
    const text = window.localStorage.getItem(DISK_CARD_STATE_KEY);
    const saved = text === null ? null : JSON.parse(text);
    if (saved !== null && typeof saved === 'object' &&
        saved.version === DISK_CARD_STATE_VERSION &&
        DISK_SORT_COLUMNS.includes(saved.diskSortColumn) &&
        typeof saved.diskSortAscending === 'boolean') {
      return {
        version: DISK_CARD_STATE_VERSION,
        diskSortColumn: saved.diskSortColumn,
        diskSortAscending: saved.diskSortAscending,
      };
    }
  } catch {
    // Fall through to the start.
  }
  return startState();
}

// Replaces the whole saved state in one write.
export function writeDiskCardState(state: SavedDiskCardState): void {
  try {
    window.localStorage.setItem(DISK_CARD_STATE_KEY, JSON.stringify(state));
  } catch {
    // Storage is blocked or full. The sort still holds for this visit.
  }
}
