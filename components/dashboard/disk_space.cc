// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/disk_space.h"

#include <vector>

#include "base/files/file_path.h"
#include "base/functional/callback.h"
#include "base/strings/utf_string_conversions.h"
#include "base/system/sys_info.h"
#include "base/task/thread_pool.h"
#include "components/storage_monitor/storage_monitor.h"

namespace dashboard {
std::vector<DiskInfo> GetDiskInfo(
    const std::vector<storage_monitor::StorageInfo> storage_list) {
  std::vector<DiskInfo> results;
  results.reserve(storage_list.size());

  storage_monitor::StorageInfo storage_info;
  for (const auto& storage : storage_list) {
    DiskInfo info;
    info.id = storage.device_id();
    info.label = base::UTF16ToUTF8(storage.storage_label());
    info.location = base::FilePath(storage.location());
    info.vendor = base::UTF16ToUTF8(storage.vendor_name());
    info.model = base::UTF16ToUTF8(storage.model_name());
    info.is_removable = storage.IsRemovableDevice(storage.device_id());
    info.is_profile_disk = false;
    if (storage_monitor::StorageMonitor::GetInstance()) {
      info.is_profile_disk =
          storage_monitor::StorageMonitor::GetInstance()->GetStorageInfoForPath(
              info.location, &storage_info);
    }
    info.space = base::SysInfo::AmountOfDiskSpace(info.location);
    results.emplace_back(std::move(info));
  }
  return results;
}

void GetDisks(DisksCallback callback) {
  // The step that runs once Chrome's disk lister is ready: read its list, then
  // post the slow part (a disk read per entry) to the thread pool. With no
  // lister the list is empty, and the reply still comes later, through the
  // pool, so callers always get their answer after GetDisks returns.
  // The lambda captures nothing: BindOnce allows no captures, so the callback
  // is passed in as an argument.
  auto list_and_post = [](DisksCallback callback) {
    auto* monitor = storage_monitor::StorageMonitor::GetInstance();
    std::vector<storage_monitor::StorageInfo> storage_list;
    if (monitor) {
      storage_list = monitor->GetAllAvailableStorages();
    }
    base::ThreadPool::PostTaskAndReplyWithResult(
        FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_VISIBLE},
        base::BindOnce(&GetDiskInfo, std::move(storage_list)),
        std::move(callback));
  };

  auto* monitor = storage_monitor::StorageMonitor::GetInstance();
  if (!monitor) {
    // No lister installed (some tests): answer with an empty list.
    list_and_post(std::move(callback));
    return;
  }

  // The lister starts lazily and its list is empty until it is ready, and
  // nothing else promises to have started it. EnsureInitialized runs the step
  // now if the lister is ready, or later, once it is.
  monitor->EnsureInitialized(
      base::BindOnce(list_and_post, std::move(callback)));
}

}  // namespace dashboard
