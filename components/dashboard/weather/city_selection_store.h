// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_WEATHER_CITY_SELECTION_STORE_H_
#define COMPONENTS_DASHBOARD_WEATHER_CITY_SELECTION_STORE_H_

#include <vector>

#include "components/dashboard/weather/weather_types.h"

namespace dashboard {

// city_selection_store.h  -  Save replaces the whole list; Load skips damaged
// entries
class CitySelectionStore {
 public:
  CitySelectionStore() = default;
  virtual ~CitySelectionStore() = default;

  virtual std::vector<CardConfig> Load() const = 0;
  virtual void Save(const std::vector<CardConfig>& cards) = 0;
};

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_WEATHER_CITY_SELECTION_STORE_H_
