// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// DiskCardModelTest: the rules of the storage card, as plain functions in
// disk_card_model.ts. Plain data in, plain data out: no page, no browser call,
// no storage.
//
// The test plan (the sprint's test-plan.md) holds what each test must prove,
// under the same name.

import type {DiskInfo} from 'chrome://dashboard/dashboard.mojom-webui.js';
import {diskBlockPercent, diskCardSpan, diskHoverPart, diskUsedPercent, MIN_BLOCK_PERCENT, sortDisks} from 'chrome://dashboard/disk_card_model.js';
import {assertDeepEquals, assertEquals} from 'chrome://webui-test/chai_assert.js';

const GIB = 1024n ** 3n;
const TIB = 1024n ** 4n;
// The largest number the wire carries: a disk with no size limit.
const NO_LIMIT = 2n ** 64n - 1n;

function disk(
    location: string, totalBytes: bigint|null,
    availableBytes: bigint|null): DiskInfo {
  return {
    id: location,
    label: '',
    location,
    vendor: '',
    model: '',
    isRemovable: false,
    isProfileDisk: false,
    space: totalBytes === null ? null :
                                 {totalBytes, availableBytes: availableBytes!},
  };
}

// The rows of the test plan's table that these tests use.
const USB = disk('/media/usb', 400n * GIB, 300n * GIB);
const APPS = disk('/Volumes/Apps', 400n * GIB, 300n * GIB);
const BROKEN = disk('/media/broken', null, null);
const UNLIMITED = disk('/mnt/unlimited', NO_LIMIT, NO_LIMIT);
const HOME = disk('/home/me', 2n * TIB, 512n * GIB);  // 75% used
const TINY = disk('/media/tiny', GIB, GIB / 2n);

// The common height and the gap of the drawing, in px.
const COMMON = 281;
const GAP = 16;
// The height of a card that needs `n` common heights, or a room of that size.
function heights(n: number): number {
  return n * (COMMON + GAP) - GAP;
}

function locations(disks: DiskInfo[]): string[] {
  return disks.map(d => d.location);
}

suite('DiskCardModelTest', function() {
  // DiskCardBreaksSortTiesWithTheOtherColumns (test plan TP-13).
  test('DiskCardBreaksSortTiesWithTheOtherColumns', function() {
    // The rows come in the wrong order, so a tie left as it came fails.
    const rows = [APPS, USB];
    assertDeepEquals(
        ['/media/usb', '/Volumes/Apps'],
        locations(sortDisks(rows, 'free', true)));
    assertDeepEquals(
        ['/media/usb', '/Volumes/Apps'],
        locations(sortDisks(rows, 'free', false)));
    // The list given is not changed.
    assertDeepEquals(['/Volumes/Apps', '/media/usb'], locations(rows));
  });

  // DiskCardSortsUnknownAsZeroAndNoLimitAsLargest (test plan TP-14).
  test('DiskCardSortsUnknownAsZeroAndNoLimitAsLargest', function() {
    const rows = [UNLIMITED, BROKEN, USB];
    assertDeepEquals(
        ['/media/broken', '/media/usb', '/mnt/unlimited'],
        locations(sortDisks(rows, 'total', true)));
    assertDeepEquals(
        ['/mnt/unlimited', '/media/usb', '/media/broken'],
        locations(sortDisks(rows, 'total', false)));
  });

  // DiskCardDrawsEveryBarOnTheLargestDiskScale (test plan TP-21).
  test('DiskCardDrawsEveryBarOnTheLargestDiskScale', function() {
    const shown = [HOME, USB];
    assertEquals(100, diskBlockPercent(HOME, shown));
    assertEquals(19.53, diskBlockPercent(USB, shown));  // 400 GB of 2 TB
    assertEquals(75, diskUsedPercent(HOME));
    assertEquals(25, diskUsedPercent(USB));

    // A tiny disk still gets a block to see.
    assertEquals(MIN_BLOCK_PERCENT, diskBlockPercent(TINY, [HOME, TINY]));
  });

  // DiskHoverLabelsTheLargerPartAndTheTotal (test plan TP-23).
  test('DiskHoverLabelsTheLargerPartAndTheTotal', function() {
    assertDeepEquals(
        {part: 'used', bytes: 1536n * GIB}, diskHoverPart(HOME.space!));
    assertDeepEquals(
        {part: 'free', bytes: 300n * GIB}, diskHoverPart(USB.space!));
    // Exactly half used: a tie goes to free.
    assertDeepEquals(
        {part: 'free', bytes: 200n * GIB},
        diskHoverPart({totalBytes: 400n * GIB, availableBytes: 200n * GIB}));
  });

  // DiskCardSpansTheFewestCommonHeightsThatFit (test plan TP-24).
  test('DiskCardSpansTheFewestCommonHeightsThatFit', function() {
    const room = heights(10);
    assertEquals(1, diskCardSpan(heights(0.9), COMMON, GAP, room));
    assertEquals(3, diskCardSpan(heights(2.1), COMMON, GAP, room));
    // Room for 2.5 heights: 2, and the rows scroll.
    assertEquals(2, diskCardSpan(heights(2.1), COMMON, GAP, heights(2.5)));
    // Room for less than one: still 1.
    assertEquals(1, diskCardSpan(heights(2.1), COMMON, GAP, heights(0.5)));
  });
});
