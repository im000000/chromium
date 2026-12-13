// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// CardPackingTest: how the section packs its cards into columns, as plain
// functions in card_packing.ts. Heights are in common heights (one card = 1).
//
// The test plan (the sprint's test-plan.md) holds what each test must prove,
// under the same name.

import type {CardPacking, CardToPack} from 'chrome://dashboard/card_packing.js';
import {columnsThatFit, packCards} from 'chrome://dashboard/card_packing.js';
import {assertDeepEquals, assertEquals, assertTrue} from 'chrome://webui-test/chai_assert.js';

const SYSTEM: CardToPack = {
  id: 'system',
  heights: 1,
  pin: 'top',
};

function storage(heights: number): CardToPack {
  return {id: 'storage', heights, pin: 'edge'};
}

function others(...heights: number[]): CardToPack[] {
  return heights.map((h, i) => ({id: `card${i + 3}`, heights: h}));
}

function card(packing: CardPacking, id: string) {
  return packing.cards.find(c => c.id === id)!;
}

// The height each column ends at, in common heights.
function columnHeights(packing: CardPacking): number[] {
  const ends = new Array(packing.columns).fill(0);
  for (const c of packing.cards) {
    ends[c.column] = Math.max(ends[c.column], c.row + c.heights);
  }
  return ends;
}

suite('CardPackingTest', function() {
  // PackCardsUsesEveryColumnThatFitsButNoMoreThanCards (test plan TP-30).
  test('PackCardsUsesEveryColumnThatFitsButNoMoreThanCards', function() {
    // 350 px cards, 16 px gap: the widths of a small window, a laptop and a
    // full-HD monitor less the rail and the padding.
    assertEquals(1, columnsThatFit(300, 350, 16));
    assertEquals(1, columnsThatFit(715, 350, 16));
    assertEquals(2, columnsThatFit(716, 350, 16));
    assertEquals(2, columnsThatFit(1034, 350, 16));
    assertEquals(4, columnsThatFit(1674, 350, 16));

    assertEquals(2, packCards([SYSTEM, storage(4)], 4).columns);
    assertEquals(
        4, packCards([SYSTEM, storage(4), ...others(1, 1, 1)], 4).columns);
    assertEquals(3, packCards([SYSTEM, storage(4), ...others(1)], 3).columns);
  });

  // PackCardsKeepsSystemInTheTopRowAndStorageOnTheRight (test plan TP-31).
  test('PackCardsKeepsSystemInTheTopRowAndStorageOnTheRight', function() {
    let packing = packCards([SYSTEM, storage(2)], 2);
    assertDeepEquals(
        {id: 'system', column: 0, row: 0, heights: 1}, card(packing, 'system'));
    assertDeepEquals(
        {id: 'storage', column: 1, row: 0, heights: 2},
        card(packing, 'storage'));

    // No empty column between cards: Storage in the last column in use.
    packing = packCards([SYSTEM, storage(2), ...others(1, 1)], 4);
    assertEquals(4, packing.columns);
    assertEquals(0, card(packing, 'system').row);
    assertEquals(0, card(packing, 'system').column);
    assertEquals(3, card(packing, 'storage').column);
    assertEquals(0, card(packing, 'storage').row);
    // The top row fills before anything stacks.
    assertEquals(0, card(packing, 'card3').row);
    assertEquals(0, card(packing, 'card4').row);
  });

  // PackCardsBalancesTheColumns (test plan TP-32).
  test('PackCardsBalancesTheColumns', function() {
    // Mixed heights, two columns: both end at 6.
    let packing = packCards([SYSTEM, storage(4), ...others(2, 1, 1, 2, 1)], 2);
    assertDeepEquals([6, 6], columnHeights(packing));
    // Four one-height cards beside a 4-height Storage: 5 and 4.
    packing = packCards([SYSTEM, storage(4), ...others(1, 1, 1, 1)], 2);
    assertDeepEquals([5, 4], columnHeights(packing));
    // Cards in one column never overlap: each starts where the one above ends.
    for (let col = 0; col < packing.columns; col++) {
      const stack = packing.cards.filter(c => c.column === col)
                        .sort((a, b) => a.row - b.row);
      let end = 0;
      for (const c of stack) {
        assertEquals(end, c.row, `${c.id} in column ${col}`);
        end = c.row + c.heights;
      }
    }
  });

  // PackCardsCutsATallCardToOneHeightAboveTheShortestColumn (test plan TP-33).
  test('PackCardsCutsATallCardToOneHeightAboveTheShortestColumn', function() {
    // Storage needs 4, System 1: Storage is shown at 2.
    assertEquals(
        2, card(packCards([SYSTEM, storage(4)], 2), 'storage').heights);
    // One height above is allowed: no cut.
    assertEquals(
        2, card(packCards([SYSTEM, storage(2)], 2), 'storage').heights);
    // The cut is not only for Storage: a 4-height card is shown at 3.
    const packing = packCards([SYSTEM, storage(2), ...others(4, 1)], 2);
    assertEquals(3, card(packing, 'card3').heights);
    assertEquals(2, card(packing, 'storage').heights);
    const ends = columnHeights(packing);
    assertTrue(Math.max(...ends) - Math.min(...ends) <= 1, `${ends}`);
  });

  // PackCardsShowsEveryCardInFullInOneColumn (test plan TP-34).
  test('PackCardsShowsEveryCardInFullInOneColumn', function() {
    const packing = packCards([SYSTEM, storage(5), ...others(2)], 1);
    assertEquals(1, packing.columns);
    assertDeepEquals(
        [
          {id: 'system', column: 0, row: 0, heights: 1},
          {id: 'storage', column: 0, row: 1, heights: 5},
          {id: 'card3', column: 0, row: 6, heights: 2},
        ],
        packing.cards);
  });
});
