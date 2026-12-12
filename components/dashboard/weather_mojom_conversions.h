// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_WEATHER_MOJOM_CONVERSIONS_H_
#define COMPONENTS_DASHBOARD_WEATHER_MOJOM_CONVERSIONS_H_

#include "components/dashboard/dashboard_export.h"
#include "components/dashboard/mojom/dashboard.mojom.h"
#include "components/dashboard/weather/weather_types.h"

namespace dashboard {

// Going in: wire form to C++ form.
DASHBOARD_EXPORT WeatherLocation
FromMojom(const mojom::WeatherLocation& location);
DASHBOARD_EXPORT FetchOptions FromMojom(const mojom::FetchOptions& options);

// Coming back: C++ form to wire form. One city's whole result.
DASHBOARD_EXPORT mojom::LocationResultPtr ToMojom(
    const LocationResult& location);

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_WEATHER_MOJOM_CONVERSIONS_H_
