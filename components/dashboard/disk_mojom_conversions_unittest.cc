// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/disk_mojom_conversions.h"

#include "base/files/file_path.h"
#include "components/dashboard/disk_space.h"
#include "components/dashboard/mojom/dashboard.mojom.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace dashboard {

namespace {
DiskInfo MakeDiskInfo() {
  return DiskInfo{.id = "4C1A-8E3B",
                  .label = "System SSD",
                  .location = base::FilePath("/mnt/disk1"),
                  .vendor = "Samsung",
                  .model = "MZVLQ987HMLU-00000",
                  .is_removable = true,
                  .is_profile_disk = false,
                  .space = base::SysInfo::DiskSpaceInfo{
                      .total = base::ByteSize(4000000),
                      .available = base::ByteSize(20000),
                  }};
}

}  // namespace

// A full row keeps every field: nothing in the conversion drops or defaults a
// value on the way to the mojom struct. make sure every field is set to a
// non-default value, then convert and check
TEST(DiskMojomConversionsTest, FullRowKeepsEveryField) {
  // ACT: convert a row where every field is set and distinct from the default.
  auto disk_info = MakeDiskInfo();
  disk_info.is_removable = true;
  disk_info.is_profile_disk = true;
  mojom::DiskInfoPtr wire = ToMojom(disk_info);

  // ASSERT: every field of the converted struct equals its source value.
  ASSERT_TRUE(wire);
  ASSERT_TRUE(wire->space);
  EXPECT_EQ(wire->id, disk_info.id);
  EXPECT_EQ(wire->label, disk_info.label);
  EXPECT_EQ(wire->location, disk_info.location.AsUTF8Unsafe());
  EXPECT_EQ(wire->vendor, disk_info.vendor);
  EXPECT_EQ(wire->model, disk_info.model);
  EXPECT_EQ(wire->is_removable, disk_info.is_removable);
  EXPECT_EQ(wire->is_profile_disk, disk_info.is_profile_disk);
  EXPECT_EQ(wire->space->total_bytes, disk_info.space->total.InBytes());
  EXPECT_EQ(wire->space->available_bytes, disk_info.space->available.InBytes());
}

// A missing space is null, not zero: an absent size stays unknown instead of
// being flattened to 0.
TEST(DiskMojomConversionsTest, MissingSpaceIsNullNotZero) {
  // ACT: convert a row whose space fields are unset/unknown.
  auto disk_info = MakeDiskInfo();
  disk_info.space.reset();
  mojom::DiskInfoPtr wire = ToMojom(disk_info);

  // ASSERT: the converted struct reports null/absent for those fields, not 0.
  ASSERT_TRUE(wire);
  ASSERT_FALSE(wire->space);
  EXPECT_TRUE(wire->space.is_null());
}

// The largest size is not cut: a very large value survives conversion without
// truncation or overflow.
TEST(DiskMojomConversionsTest, LargestSizeIsNotCut) {
  // ACT: convert a row carrying the largest representable size.
  auto disk_info = MakeDiskInfo();
  disk_info.space->total = base::ByteSize::Max();
  disk_info.space->available = base::ByteSize::Max();

  mojom::DiskInfoPtr wire = ToMojom(disk_info);

  // ASSERT: the converted struct holds the exact same value, uncut.
  ASSERT_TRUE(wire);
  ASSERT_TRUE(wire->space);
  EXPECT_EQ(wire->space->total_bytes, disk_info.space->total.InBytes());
  EXPECT_EQ(wire->space->available_bytes, disk_info.space->available.InBytes());
}

}  // namespace dashboard
