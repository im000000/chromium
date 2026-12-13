// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/disk_mojom_conversions.h"

namespace dashboard {

mojom::DiskInfoPtr ToMojom(const DiskInfo& disk) {
  auto disk_info = mojom::DiskInfo::New();
  disk_info->id = disk.id;
  disk_info->label = disk.label;
  disk_info->location = disk.location.AsUTF8Unsafe();
  disk_info->vendor = disk.vendor;
  disk_info->model = disk.model;
  disk_info->is_removable = disk.is_removable;
  disk_info->is_profile_disk = disk.is_profile_disk;
  if (disk.space.has_value()) {
    const base::SysInfo::DiskSpaceInfo& space = disk.space.value();
    auto space_info = mojom::DiskSpaceInfo::New();
    space_info->total_bytes = space.total.InBytes();
    space_info->available_bytes = space.available.InBytes();
    disk_info->space = std::move(space_info);
  }
  return disk_info;
}

}  // namespace dashboard
