// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/dashboard_prefs.h"

#include "base/time/time.h"
#include "components/sync_preferences/testing_pref_service_syncable.h"
#include "testing/gtest/include/gtest/gtest.h"

using sync_preferences::TestingPrefServiceSyncable;

namespace dashboard {

TEST(DashboardPrefsTest, ShowSystemInfoDefaultsToTrue) {
  sync_preferences::TestingPrefServiceSyncable prefs;

  dashboard::RegisterProfilePrefs(prefs.registry());

  EXPECT_TRUE(prefs.GetBoolean(dashboard::kDashboardPrefsShowSystemInfo));
}

TEST(DashboardPrefsTest, ShowSystemInfoCanBeSetToFalse) {
  sync_preferences::TestingPrefServiceSyncable prefs;

  dashboard::RegisterProfilePrefs(prefs.registry());

  prefs.SetBoolean(dashboard::kDashboardPrefsShowSystemInfo, false);
  EXPECT_FALSE(prefs.GetBoolean(dashboard::kDashboardPrefsShowSystemInfo));
}

TEST(DashboardPrefsTest, LastVisitedIsRegisteredAsTimePref) {
  sync_preferences::TestingPrefServiceSyncable prefs;

  dashboard::RegisterProfilePrefs(prefs.registry());

  EXPECT_TRUE(prefs.GetTime(dashboard::kDashboardPrefsLastVisited).is_null());
}

TEST(DashboardPrefsTest, LastVisitedSetToCurrentTime) {
  sync_preferences::TestingPrefServiceSyncable prefs;
  base::Time now = base::Time::Now();

  dashboard::RegisterProfilePrefs(prefs.registry());

  prefs.SetTime(dashboard::kDashboardPrefsLastVisited, now);
  EXPECT_EQ(prefs.GetTime(dashboard::kDashboardPrefsLastVisited), now);
}

}  // namespace dashboard
