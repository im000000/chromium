// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather/authenticator.h"

#include "services/network/public/cpp/resource_request.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "url/gurl.h"

namespace dashboard {

// NoAuth is the authenticator for providers that need no key (Open-Meteo).
// Its job is to do nothing: whatever the request looked like before Prepare(),
// it must look exactly the same after.
TEST(NoAuthTest, NoAuthLeavesRequestUntouched) {
  // Arrange — a request that already carries a URL, a method and a header.
  network::ResourceRequest request;
  request.url = GURL("https://example.test/forecast?latitude=1&longitude=2");
  request.method = "GET";
  request.headers.SetHeader("X-Probe", "1");

  // Remember what it looked like before.
  const GURL url_before = request.url;
  const std::string method_before = request.method;
  const std::string headers_before = request.headers.ToString();

  // Act
  NoAuth().Prepare(&request);

  // Assert — nothing was added, changed or removed.
  EXPECT_EQ(request.url, url_before);
  EXPECT_EQ(request.method, method_before);
  EXPECT_EQ(request.headers.ToString(), headers_before);
  EXPECT_FALSE(request.headers.HasHeader("Authorization"));
}

}  // namespace dashboard
