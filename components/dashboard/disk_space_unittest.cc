// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/disk_space.h"

#include <memory>
#include <vector>

#include "base/files/file_path.h"
#include "base/files/scoped_temp_dir.h"
#include "base/strings/utf_string_conversions.h"
#include "base/test/bind.h"
#include "base/test/task_environment.h"
#include "base/test/test_future.h"
#include "base/threading/thread_restrictions.h"
#include "components/storage_monitor/storage_info.h"
#include "components/storage_monitor/storage_monitor.h"
#include "components/storage_monitor/test_storage_monitor.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace dashboard {

namespace {
// Two disks whose paths are made up: they exist on no machine, so their space
// cannot be read. A test that needs a real path copies an entry and changes
// its location with set_location().
std::vector<storage_monitor::StorageInfo> CreateFakeStorageInfoList() {
  std::vector<storage_monitor::StorageInfo> storage_list;

  // Device 1: Removable 16 GB USB Flash Drive
  storage_list.emplace_back(
      storage_monitor::StorageInfo::MakeDeviceId(
          storage_monitor::StorageInfo::REMOVABLE_MASS_STORAGE_WITH_DCIM,
          "device_id_1"),
      FILE_PATH_LITERAL("/media/my/usb_drive"), u"My USB Drive", u"SanDisk",
      u"Ultra Fit", 16ULL * 1024 * 1024 * 1024);

  // Device 2: Non-removable (Fixed) 500 GB SSD
  storage_list.emplace_back(
      storage_monitor::StorageInfo::MakeDeviceId(
          storage_monitor::StorageInfo::FIXED_MASS_STORAGE, "device_id_2"),
      FILE_PATH_LITERAL("/media/my/internal_ssd"), u"Internal SSD", u"Samsung",
      u"980 PRO", 500ULL * 1024 * 1024 * 1024);

  return storage_list;
}
}  // namespace

// GetDiskInfo turns each StorageInfo into a row; space it cannot read is
// left empty.
TEST(DiskSpaceTest, GetDiskInfoCopiesFieldsAndLeavesUnknownSpaceEmpty) {
  // Arrange: each removable StorageInfo with an id, a label with a non-English
  // letter, a vendor, a model, and a location that does not exist.
  // Act: call GetDiskInfo on a list holding it.
  // Assert: each row; id, vendor, model and location equal the input; the
  // label is the same text in UTF-8; is_removable is true; is_profile_disk is
  // false; space is not set.
  auto storage_list = CreateFakeStorageInfoList();
  auto rows = GetDiskInfo(storage_list);

  ASSERT_EQ(rows.size(), storage_list.size());
  for (size_t i = 0; i < rows.size(); ++i) {
    const auto& row = rows[i];
    const auto& storage = storage_list[i];
    EXPECT_EQ(row.id, storage.device_id());
    EXPECT_EQ(row.label, base::UTF16ToUTF8(storage.storage_label()));
    EXPECT_EQ(row.location, base::FilePath(storage.location()));
    EXPECT_EQ(row.vendor, base::UTF16ToUTF8(storage.vendor_name()));
    EXPECT_EQ(row.model, base::UTF16ToUTF8(storage.model_name()));
    EXPECT_EQ(row.is_removable, storage.IsRemovableDevice(storage.device_id()));
    EXPECT_FALSE(row.is_profile_disk);
    EXPECT_FALSE(row.space.has_value());
  }
}

// Threading / GetDisks behavior.

// Shared by every GetDisks test. Each test installs the disk lister it needs
// (a ready one, a not-ready one, or none), so installing is not done here.
class GetDisksTest : public testing::Test {
 protected:
  // Removes whatever lister the test installed. Safe when none was: Destroy()
  // deletes a null pointer.
  void TearDown() override { storage_monitor::StorageMonitor::Destroy(); }

  // A main thread plus a real thread pool. GetDisks posts the disk reads to
  // the pool and the reply comes back to this main thread.
  base::test::TaskEnvironment task_environment_;
};

// The answer comes later, once, on the calling sequence.
TEST_F(GetDisksTest, GetDisksRepliesLaterOnTheCallingThread) {
  // A lister that is already ready. This is the risky case: EnsureInitialized
  // runs our step inside the GetDisks call, so a reply run directly (instead of
  // through the pool) would arrive before GetDisks returns. No disks are
  // added: the empty list goes through the same door as a full one.
  ASSERT_TRUE(storage_monitor::TestStorageMonitor::CreateAndInstall());

  // The future's callback stores the reply and wakes Wait(). It must run on
  // the sequence the future was made on (this main thread); its store step
  // DCHECKs that, so a reply run on the pool thread fails the test in a build
  // with DCHECKs on. GetCallback(), not GetSequenceBoundCallback(): the latter
  // posts the reply back here for us and would hide that bug.
  base::test::TestFuture<std::vector<DiskInfo>> future;
  GetDisks(future.GetCallback());

  // Not answered inside the call. No waiting is needed to check this.
  EXPECT_FALSE(future.IsReady());

  // Runs the main thread's queue until the reply has arrived. Wait() returns
  // false if it gave up (a timeout), so its result is the check.
  EXPECT_TRUE(future.Wait());

  // "Once" needs no check: the callback is a OnceCallback and cannot run
  // twice.
}

// The disk read runs off the calling thread.
TEST_F(GetDisksTest, GetDisksDoesNotBlockTheCallingThread) {
  // A real folder, so the read has something to measure. Made here, while
  // blocking is still allowed: creating a folder is itself a blocking call.
  // Declared first so it is destroyed last: deleting the folder also blocks,
  // and must happen after `disallow_blocking` below has ended. Works the same
  // on Linux, Mac and Windows (each OS's own temp location).
  base::ScopedTempDir temp_dir;
  ASSERT_TRUE(temp_dir.CreateUniqueTempDir());

  // A ready lister holding one disk: a fake entry pointed at the real folder.
  // At least one disk is needed: an empty list never reads, so the guard
  // below would have nothing to catch.
  auto* monitor = storage_monitor::TestStorageMonitor::CreateAndInstall();
  ASSERT_TRUE(monitor);
  storage_monitor::StorageInfo disk = CreateFakeStorageInfoList()[0];
  disk.set_location(temp_dir.GetPath().value());
  monitor->receiver()->ProcessAttach(disk);

  // From here to the end of the test, any blocking call on this (main) thread
  // fails a DCHECK. The disk read declares itself blocking
  // (ScopedBlockingCall in base::SysInfo::AmountOfDiskSpace), so it must run
  // on the pool. Pool threads are not affected. Proves nothing in a build
  // without DCHECKs.
  base::ScopedDisallowBlocking disallow_blocking;

  base::test::TestFuture<std::vector<DiskInfo>> future;
  GetDisks(future.GetCallback());

  // Get() waits like Wait() does, running this thread's queue, so the guard
  // also covers a read posted to this thread's own queue.
  const std::vector<DiskInfo>& disks = future.Get();
  ASSERT_EQ(disks.size(), 1u);

  // The read really happened. Without this, a GetDiskInfo that skipped the
  // read would make no blocking call and pass the guard for the wrong reason.
  EXPECT_TRUE(disks[0].space.has_value());
}

// No lister at all still answers.
TEST_F(GetDisksTest, GetDisksWithNoListerRepliesWithAnEmptyList) {
  // No lister is installed. The answer is still posted to the pool, so the
  // callback is still called later, on the calling sequence.
  // Make sure no lister is installed: GetInstance() returns null when none is.
  ASSERT_FALSE(storage_monitor::StorageMonitor::GetInstance());

  // The future's callback stores the reply and wakes Wait(). It must run on
  // the sequence the future was made on (this main thread); its store step
  // DCHECKs that, so a reply run on the pool thread fails the test in a build
  // with DCHECKs on. GetCallback(), not GetSequenceBoundCallback(): the latter
  // posts the reply back here for us and would hide that bug.
  base::test::TestFuture<std::vector<DiskInfo>> future;
  GetDisks(future.GetCallback());

  // Not answered inside the call. No waiting is needed to check this.
  EXPECT_FALSE(future.IsReady());

  // Runs the main thread's queue until the reply has arrived. Wait() returns
  // false if it gave up (a timeout), so its result is the check.
  EXPECT_TRUE(future.Wait());

  // With no lister there are no disks to report. Get() hands over the stored
  // answer (it would also wait, but Wait() above already did).
  EXPECT_TRUE(future.Get().empty());

  // "Once" needs no check: the callback is a OnceCallback and cannot run
  // twice.
}

// The list is taken only when the lister is ready.
TEST_F(GetDisksTest, GetDisksWaitsForTheListerToBeReady) {
  // A lister that exists but is NOT ready. Both TestStorageMonitor factories
  // mark it ready before returning, so build one and install it ourselves.
  // Keep a raw pointer: ownership moves into the singleton on the next line.
  // The fixture's TearDown() deletes it.
  auto owned = std::make_unique<storage_monitor::TestStorageMonitor>();
  storage_monitor::TestStorageMonitor* monitor = owned.get();
  storage_monitor::StorageMonitor::SetStorageMonitorForTesting(
      std::move(owned));

  base::test::TestFuture<std::vector<DiskInfo>> future;
  GetDisks(future.GetCallback());

  // GetDisks asked the lister to start getting ready (EnsureInitialized calls
  // Init()). The browser creates the lister but never starts it, so without
  // this the lister would never become ready and the page never answered.
  EXPECT_TRUE(monitor->init_called());

  // Not answered: the lister keeps our step until it is ready.
  EXPECT_FALSE(future.IsReady());

  // WHY THE ORDER MATTERS. The disk is attached AFTER the GetDisks call and
  // BEFORE the lister is ready. It works as a timestamp:
  //  - a GetDisks that takes the list too early (at the call) sees 0 disks;
  //  - a GetDisks that waits for ready sees 1 disk.
  // Attached before the call, both versions would see 1 disk and the test
  // could not tell them apart. This order is also the real one: the Linux
  // lister attaches every disk it finds, then marks itself ready
  // (storage_monitor_linux.cc:407-416).
  monitor->receiver()->ProcessAttach(CreateFakeStorageInfoList()[0]);

  // The lister becomes ready: it runs the steps it kept, ours included.
  monitor->MarkInitialized();

  // The list was taken when the lister was ready, so the late disk is in it.
  // Get() waits for the read on the pool and the reply here.
  ASSERT_EQ(future.Get().size(), 1u);
}

}  // namespace dashboard
