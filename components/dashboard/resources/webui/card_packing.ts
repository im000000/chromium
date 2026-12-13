// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// How a section packs its cards into columns (the user's rules, 2026-12-13):
//   - as many columns as fit across the section's area, never more than there
//     are cards, packed from the left: no empty column between cards;
//   - a 'top' card is always in the top row; an 'edge' card too, with an
//     affinity for the rightmost column, then the leftmost, then the middle:
//     the first that balances best;
//   - every other card, tallest first, goes to the shortest column, so the
//     columns end as evenly as possible;
//   - a card that would leave its column two or more heights above the
//     shortest is shown one height above it, and scrolls inside;
//   - in one column there is nothing to balance: every card in full.
// Heights are in common heights (one card = 1). Plain data in and out.

export type CardPin = 'top'|'edge';

export interface CardToPack {
  id: string;
  // The common heights the card needs to show all of its content (at least 1).
  heights: number;
  pin?: CardPin;
}

export interface PackedCard {
  id: string;
  // From 0, left to right.
  column: number;
  // The common height the card starts at, from 0 at the top.
  row: number;
  // The common heights it is shown at: less than it needs when it is cut.
  heights: number;
}

export interface CardPacking {
  columns: number;
  // In the order the cards were given.
  cards: PackedCard[];
}

// How many cards of `cardPx` fit across `widthPx`, `gapPx` apart: at least 1,
// and 1 when a size is not a number (a section not drawn yet).
export function columnsThatFit(
    widthPx: number, cardPx: number, gapPx: number): number {
  const fit = Math.floor((widthPx + gapPx) / (cardPx + gapPx));
  return Number.isFinite(fit) && fit > 1 ? fit : 1;
}

interface Placed {
  card: CardToPack;
  index: number;
  column: number;
  shown: number;
}

export function packCards(cards: CardToPack[], fit: number): CardPacking {
  const columns = Math.max(1, Math.min(fit, cards.length));
  let placed: Placed[];
  if (columns === 1) {
    placed = cards.map(
        (card, index) => ({card, index, column: 0, shown: card.heights}));
  } else {
    placed = balancedPlacement(cards, columns);
    cutTallest(placed, columns);
  }
  return {columns, cards: positions(placed, cards.length)};
}

// The placement whose columns end most evenly, trying the edge card on the
// right, then the left, then each middle column; the first wins a tie.
function balancedPlacement(cards: CardToPack[], columns: number): Placed[] {
  const edge = cards.findIndex(c => c.pin === 'edge');
  const tries = edge < 0 ?
      [-1] :
      [columns - 1, 0, ...Array.from({length: columns - 2}, (_, i) => i + 1)];
  let best: Placed[] = [];
  let bestSpread = Infinity;
  for (const edgeColumn of tries) {
    const placed = placeWithEdgeAt(cards, columns, edge, edgeColumn);
    const ends = columnEnds(placed, columns, p => p.card.heights);
    const spread = Math.max(...ends) - Math.min(...ends);
    if (spread < bestSpread) {
      best = placed;
      bestSpread = spread;
    }
  }
  return best;
}

function placeWithEdgeAt(
    cards: CardToPack[], columns: number, edge: number,
    edgeColumn: number): Placed[] {
  const placed: Placed[] = [];
  const used = new Array(columns).fill(0);
  const put = (index: number, column: number) => {
    const card = cards[index]!;
    placed.push({card, index, column, shown: card.heights});
    used[column] += card.heights;
  };
  const empty = new Set(Array.from({length: columns}, (_, i) => i));
  if (edge >= 0) {
    put(edge, edgeColumn);
    empty.delete(edgeColumn);
  }
  // The top cards, in page order, in the first empty columns from the left.
  cards.forEach((card, index) => {
    if (card.pin === 'top' && empty.size) {
      const column = Math.min(...empty);
      put(index, column);
      empty.delete(column);
    }
  });
  // The rest, tallest first (page order on a tie): an empty column first, so
  // the top row fills before anything stacks; then the shortest column, the
  // leftmost on a tie.
  const rest =
      cards.map((card, index) => ({card, index}))
          .filter(({index}) => !placed.some(p => p.index === index))
          .sort((a, b) => b.card.heights - a.card.heights || a.index - b.index);
  for (const {index} of rest) {
    let column: number;
    if (empty.size) {
      column = Math.min(...empty);
      empty.delete(column);
    } else {
      column = used.indexOf(Math.min(...used));
    }
    put(index, column);
  }
  return placed;
}

// No column more than one height above the shortest: the tallest card of the
// tallest column is cut, never below one height.
function cutTallest(placed: Placed[], columns: number): void {
  for (;;) {
    const ends = columnEnds(placed, columns, p => p.shown);
    const lowest = Math.min(...ends);
    const tallestColumn = ends.indexOf(Math.max(...ends));
    const over = ends[tallestColumn]! - lowest - 1;
    if (over <= 0) {
      return;
    }
    const inColumn = placed.filter(p => p.column === tallestColumn);
    const tallest = inColumn.reduce((a, b) => b.shown > a.shown ? b : a);
    if (tallest.shown <= 1) {
      return;  // Nothing left to cut there.
    }
    tallest.shown = Math.max(1, tallest.shown - over);
  }
}

function columnEnds(
    placed: Placed[], columns: number,
    height: (p: Placed) => number): number[] {
  const ends = new Array(columns).fill(0);
  for (const p of placed) {
    ends[p.column] += height(p);
  }
  return ends;
}

// Each card's row: stacked in its column in the order it was placed.
function positions(placed: Placed[], count: number): PackedCard[] {
  const out = new Array<PackedCard>(count);
  const ends = new Map<number, number>();
  for (const p of placed) {
    const row = ends.get(p.column) ?? 0;
    out[p.index] = {id: p.card.id, column: p.column, row, heights: p.shown};
    ends.set(p.column, row + p.shown);
  }
  return out;
}
