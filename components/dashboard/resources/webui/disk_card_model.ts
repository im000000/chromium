// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// disk_card_model — the rules of the storage card, as plain functions.
//
// Plain data in, plain data out. Nothing here touches the page, the browser or
// storage. The card (disk_card.ts) draws what these functions return.

import type {DiskInfo, DiskSpaceInfo} from './dashboard.mojom-webui.js';

// A part of a whole, in percent with two decimals, from bigints: 3n of 4n is
// 75. The division is done on bigints so a disk's size never loses precision.
function percentOf(part: bigint, whole: bigint): number {
  return Number((part * 10000n) / whole) / 100;
}

// The largest number the wire carries: a disk with no size limit (state 17).
export const NO_LIMIT_BYTES = 2n ** 64n - 1n;

// A refresh shows its spinner only after this long with no answer, so a
// quick answer shows nothing (F6). There is no time limit after it.
export const SHOW_REFRESHING_AFTER_MS = 1000;

// The shortest block, in percent of the bar, so a tiny disk can still be seen
// (F18). A draft value (look.md): change it here only.
export const MIN_BLOCK_PERCENT = 3;

// True for a disk with no size limit: "no limit", no bar.
export function diskHasNoLimit(disk: DiskInfo): boolean {
  return disk.space !== null && disk.space.totalBytes === NO_LIMIT_BYTES;
}

// True for a row that draws a bar: it has sizes, a total above 0, and a
// limit. The other rows are left out of the scale and have no hover strip.
export function diskHasBar(disk: DiskInfo): boolean {
  return disk.space !== null && disk.space.totalBytes > 0n &&
      !diskHasNoLimit(disk);
}

// The used part of a disk's own block, in percent (F14).
export function diskUsedPercent(disk: DiskInfo): number {
  if (!diskHasBar(disk)) {
    return 0;
  }
  const {totalBytes, availableBytes} = disk.space!;
  return percentOf(totalBytes - availableBytes, totalBytes);
}

// The disk's block on the shared scale, in percent of the bar: its total out
// of the largest total among the disks that draw a bar, and never shorter than
// MIN_BLOCK_PERCENT (F18). 0 for a row with no bar.
export function diskBlockPercent(disk: DiskInfo, disks: DiskInfo[]): number {
  if (!diskHasBar(disk)) {
    return 0;
  }
  const largest =
      disks.filter(diskHasBar)
          .reduce(
              (most, d) =>
                  d.space!.totalBytes > most ? d.space!.totalBytes : most,
              0n);
  return Math.max(
      percentOf(disk.space!.totalBytes, largest), MIN_BLOCK_PERCENT);
}

// Writes a size as the card shows it: "992 MB", "1,023 GB", "1.5 TB".
// Divides by 1024 until the value is under 1024 or the unit is PB; the
// smallest unit is MB. At most one decimal under 100, none from 100 up.
// Written in the browser's own language.
const SIZE_UNITS = ['megabyte', 'gigabyte', 'terabyte', 'petabyte'];

// The size in its unit, as formatDiskSize and the sort both see it.
function inUnit(bytes: bigint): {value: number, unit: number} {
  // A bigint cannot be mixed with a number; the loss of precision does not
  // show at one decimal.
  let value = Number(bytes) / 1024 / 1024;
  let unit = 0;
  while (value >= 1024 && unit < SIZE_UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  return {value, unit};
}

function decimalsFor(value: number): number {
  return value < 100 ? 1 : 0;
}

export function formatDiskSize(bytes: bigint): string {
  const {value, unit} = inUnit(bytes);
  return new Intl
      .NumberFormat(undefined, {
        style: 'unit',
        unit: SIZE_UNITS[unit],
        unitDisplay: 'short',
        maximumFractionDigits: decimalsFor(value),
      })
      .format(value);
}

// The sort (F15): a column, up or down. A tie goes to the other columns in
// their fixed order, whichever way the column points; the order per column
// is the signed drawing's (mockups-states.py, SORTS).
export type DiskSortColumn = 'location'|'free'|'total';

export const DISK_SORT_COLUMNS: DiskSortColumn[] =
    ['location', 'free', 'total'];

const TIE_ORDER: Record<DiskSortColumn, DiskSortColumn[]> = {
  location: ['free', 'total'],
  free: ['location', 'total'],
  total: ['free', 'location'],
};

// A size as it looks on screen, so two sizes that look the same tie. An
// unknown size counts as 0; no limit is the largest.
function shownSize(bytes: bigint|undefined): number {
  if (bytes === undefined) {
    return 0;
  }
  if (bytes === NO_LIMIT_BYTES) {
    return Infinity;
  }
  const {value, unit} = inUnit(bytes);
  const step = 10 ** decimalsFor(value);
  return Math.round(value * step) / step * 1024 ** unit;
}

// Going up: a before b is negative. Case is ignored for locations.
function compareBy(a: DiskInfo, b: DiskInfo, column: DiskSortColumn): number {
  if (column === 'location') {
    return a.location.localeCompare(
        b.location, undefined, {sensitivity: 'accent'});
  }
  const bytes = (d: DiskInfo) =>
      column === 'free' ? d.space?.availableBytes : d.space?.totalBytes;
  return Math.sign(shownSize(bytes(a)) - shownSize(bytes(b)));
}

// The rows in the card's order. Returns a new list; the one given is left
// as it is.
export function sortDisks(
    disks: DiskInfo[], column: DiskSortColumn, ascending: boolean): DiskInfo[] {
  return [...disks].sort((a, b) => {
    const first = compareBy(a, b, column);
    if (first !== 0) {
      return ascending ? first : -first;
    }
    for (const tie of TIE_ORDER[column]) {
      // Location A to Z, sizes most first.
      const next =
          tie === 'location' ? compareBy(a, b, tie) : compareBy(b, a, tie);
      if (next !== 0) {
        return next;
      }
    }
    return 0;
  });
}

// The larger part of a disk, for the hover strip's label (F20): used or free,
// and its size. A tie goes to free.
export function diskHoverPart(space: DiskSpaceInfo):
    {part: 'used'|'free', bytes: bigint} {
  const used = space.totalBytes - space.availableBytes;
  return used > space.availableBytes ?
      {part: 'used', bytes: used} :
      {part: 'free', bytes: space.availableBytes};
}

// True when the bars have different lengths, so the line "up to the largest
// disk" is drawn and needs its key (F19).
export function diskTotalsDiffer(disks: DiskInfo[]): boolean {
  return new Set(disks.filter(diskHasBar).map(d => d.space!.totalBytes)).size >=
      2;
}

// How many common heights the card spans (F21): the fewest that fit its
// content, never more than the room allows, never less than one. A common
// height and the gaps between them make the card's height:
// n heights = n * common + (n - 1) * gap.
export function diskCardSpan(
    contentPx: number, commonPx: number, gapPx: number,
    roomPx: number): number {
  const step = commonPx + gapPx;
  const needed = Math.ceil((contentPx + gapPx) / step);
  const fits = Math.floor((roomPx + gapPx) / step);
  return Math.max(1, Math.min(needed, fits));
}
