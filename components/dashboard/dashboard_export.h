// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_DASHBOARD_EXPORT_H_
#define COMPONENTS_DASHBOARD_DASHBOARD_EXPORT_H_

#if defined(COMPONENT_BUILD)
#if defined(WIN32)

#if defined(IS_DASHBOARD_IMPL)
#define DASHBOARD_EXPORT __declspec(dllexport)
#else
#define DASHBOARD_EXPORT __declspec(dllimport)
#endif  // defined(IS_DASHBOARD_IMPL)

#else  // defined(WIN32)
#if defined(IS_DASHBOARD_IMPL)
#define DASHBOARD_EXPORT __attribute__((visibility("default")))
#else
#define DASHBOARD_EXPORT
#endif

#endif  // defined(WIN32)

#else  // defined(COMPONENT_BUILD)
#define DASHBOARD_EXPORT
#endif

#endif  // COMPONENTS_DASHBOARD_DASHBOARD_EXPORT_H_
