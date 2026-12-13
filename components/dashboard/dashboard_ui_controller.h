// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef COMPONENTS_DASHBOARD_DASHBOARD_UI_CONTROLLER_H_
#define COMPONENTS_DASHBOARD_DASHBOARD_UI_CONTROLLER_H_

#include <memory>

#include "base/memory/raw_ptr.h"
#include "components/dashboard/dashboard_export.h"
#include "components/dashboard/dashboard_page_handler.h"
#include "components/dashboard/mojom/dashboard.mojom.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "ui/webui/mojo_web_ui_controller.h"

namespace dashboard {

class DashboardService;

// The WebUI for chrome://dashboard
class DASHBOARD_EXPORT DashboardUIController
    : public ui::MojoWebUIController,
      public dashboard::mojom::PageHandlerFactory {
 public:
  explicit DashboardUIController(content::WebUI* web_ui,
                                 DashboardService* dashboard_service);
  ~DashboardUIController() override;

  DashboardUIController(const DashboardUIController&) = delete;
  DashboardUIController& operator=(const DashboardUIController&) = delete;

  // Instantiates the implementor of the
  // dashboard::mojom::PageHandlerFactory mojo interface.
  void BindInterface(
      mojo::PendingReceiver<dashboard::mojom::PageHandlerFactory> receiver);

 private:
  // dashboard::mojom::PageHandlerFactory
  void CreatePageHandler(
      mojo::PendingRemote<dashboard::mojom::Page> page,
      mojo::PendingReceiver<dashboard::mojom::PageHandler> receiver) override;

  void SetupDataSource();

  raw_ptr<DashboardService> dashboard_service_;
  std::unique_ptr<DashboardPageHandler> page_handler_;
  mojo::Receiver<dashboard::mojom::PageHandlerFactory> page_factory_receiver_{
      this};

  WEB_UI_CONTROLLER_TYPE_DECL();
};

}  // namespace dashboard

#endif  // COMPONENTS_DASHBOARD_DASHBOARD_UI_CONTROLLER_H_
