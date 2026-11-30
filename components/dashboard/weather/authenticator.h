// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_WEATHER_AUTHENTICATOR_H_
#define COMPONENTS_DASHBOARD_WEATHER_AUTHENTICATOR_H_

namespace network {
struct ResourceRequest;
}  // namespace network

namespace dashboard {

// authenticator.h  -  can't fail. NoAuth does nothing
class Authenticator {
 public:
  Authenticator() = default;
  virtual ~Authenticator() = default;
  virtual void Prepare(network::ResourceRequest* request) const = 0;
};

class NoAuth : public Authenticator {
 public:
  NoAuth() = default;
  ~NoAuth() override = default;
  void Prepare(network::ResourceRequest* request) const override {}
};

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_WEATHER_AUTHENTICATOR_H_
