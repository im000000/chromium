// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_DASHBOARD_PREFS_H_
#define COMPONENTS_DASHBOARD_DASHBOARD_PREFS_H_

#include "components/dashboard/dashboard_export.h"

namespace user_prefs {
class PrefRegistrySyncable;
}  // namespace user_prefs

namespace dashboard {

// The name of the preference that stores the visibility toggle.
DASHBOARD_EXPORT extern const char kDashboardPrefsShowSystemInfo[];
// The name of the preference that stores the last visited time.
DASHBOARD_EXPORT extern const char kDashboardPrefsLastVisited[];

DASHBOARD_EXPORT void RegisterProfilePrefs(
    user_prefs::PrefRegistrySyncable* registry);

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_DASHBOARD_PREFS_H_
