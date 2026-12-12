// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_DISK_MOJOM_CONVERSIONS_H_
#define COMPONENTS_DASHBOARD_DISK_MOJOM_CONVERSIONS_H_

#include "components/dashboard/dashboard_export.h"
#include "components/dashboard/disk_space.h"
#include "components/dashboard/mojom/dashboard.mojom.h"

namespace dashboard {

DASHBOARD_EXPORT mojom::DiskInfoPtr ToMojom(const DiskInfo& disk);

}  // namespace dashboard
#endif  // COMPONENTS_DASHBOARD_DISK_MOJOM_CONVERSIONS_H_
