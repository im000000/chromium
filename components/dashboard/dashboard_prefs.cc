// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/dashboard_prefs.h"

#include "base/time/time.h"
#include "components/pref_registry/pref_registry_syncable.h"

namespace dashboard {

const char kDashboardPrefsShowSystemInfo[] = "dashboard.show_system_info";
const char kDashboardPrefsLastVisited[] = "dashboard.last_visited";

void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry) {
  registry->RegisterBooleanPref(kDashboardPrefsShowSystemInfo, true);
  registry->RegisterTimePref(kDashboardPrefsLastVisited, base::Time());
}

}  // namespace dashboard
