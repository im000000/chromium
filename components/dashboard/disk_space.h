// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_DISK_SPACE_H_
#define COMPONENTS_DASHBOARD_DISK_SPACE_H_

#include <optional>
#include <string>
#include <vector>

#include "base/files/file_path.h"
#include "base/functional/callback.h"
#include "base/system/sys_info.h"
#include "components/dashboard/dashboard_export.h"
#include "components/storage_monitor/storage_monitor.h"

namespace dashboard {

// One attached disk. Field names match mojom::DiskInfo.
struct DASHBOARD_EXPORT DiskInfo {
  std::string id;
  std::string label;
  base::FilePath location;
  std::string vendor;
  std::string model;
  bool is_removable = false;
  bool is_profile_disk = false;
  // Absent = the OS could not answer for `location`.
  std::optional<base::SysInfo::DiskSpaceInfo> space;
};

// Fills in `space` for every row from the OS, by the row's `location`.
// Returns the same rows, in the same order. A row the OS cannot answer for
// comes back with no `space`.
// BLOCKS: call it only where blocking is allowed, never on the UI thread.
DASHBOARD_EXPORT std::vector<DiskInfo> GetDiskInfo(
    std::vector<storage_monitor::StorageInfo> disks);

using DisksCallback = base::OnceCallback<void(std::vector<DiskInfo>)>;

// Lists every disk Chrome's disk lister knows, reads their space on the
// thread pool, then runs `callback` once, on the sequence that called.
// Never blocks the caller and never runs `callback` before returning.
// With no lister, or a lister with no disks, the list is empty.
// Call it on the browser's UI thread: the lister lives there.
DASHBOARD_EXPORT void GetDisks(DisksCallback callback);

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_DISK_SPACE_H_
