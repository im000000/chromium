// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/dashboard_ui_controller.h"

#include <memory>

#include "base/containers/span.h"
#include "components/dashboard/grit/dashboard_resources.h"
#include "components/dashboard/grit/dashboard_resources_map.h"
#include "components/prefs/pref_service.h"
#include "components/strings/grit/components_strings.h"
#include "components/user_prefs/user_prefs.h"
#include "content/public/browser/browser_context.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_ui.h"
#include "content/public/browser/web_ui_data_source.h"
#include "ui/webui/webui_util.h"

namespace dashboard {

static constexpr webui::LocalizedString kLocalizedDashboardStrings[] = {
    // Page chrome / brand.
    {"dashboardTitle", IDS_DASHBOARD_TITLE},
    // Overflow (settings) menu.
    {"settingsButtonLabel", IDS_DASHBOARD_SETTINGS_BUTTON_LABEL},
    {"settingsMenuHeading", IDS_DASHBOARD_SETTINGS_MENU_HEADING},
    {"darkMode", IDS_DASHBOARD_DARK_MODE},
    {"darkModeDescription", IDS_DASHBOARD_DARK_MODE_DESC},
    // Left navigation.
    {"navThisDevice", IDS_DASHBOARD_NAV_THIS_DEVICE},
    {"navSignedInDevices", IDS_DASHBOARD_NAV_SIGNED_IN_DEVICES},
    {"navYourData", IDS_DASHBOARD_NAV_YOUR_DATA},
    {"navSitePermissions", IDS_DASHBOARD_NAV_SITE_PERMISSIONS},
    {"navWeather", IDS_DASHBOARD_NAV_WEATHER},
    {"navLandmarkLabel", IDS_DASHBOARD_NAV_LANDMARK_LABEL},
    // System card.
    {"systemInfoLabel", IDS_DASHBOARD_CARD_SYSTEM_INFO},
    {"platformLabel", IDS_DASHBOARD_CARD_PLATFORM},
    {"architectureLabel", IDS_DASHBOARD_CARD_ARCHITECTURE},
    {"versionLabel", IDS_DASHBOARD_CARD_VERSION},
    {"moreDeviceFacts", IDS_DASHBOARD_MORE_DEVICE_FACTS},
    {"moreDeviceFactsNote", IDS_DASHBOARD_MORE_DEVICE_FACTS_NOTE},
    {"soonBadge", IDS_DASHBOARD_SOON_BADGE},
    {"systemInfoHiddenNote", IDS_DASHBOARD_SYSTEM_INFO_HIDDEN_NOTE},
    {"loadingDeviceInfo", IDS_DASHBOARD_LOADING_DEVICE_INFO},
    // Toggle + last-visited (Sprint 3 T2/T3).
    {"showSystemInfo", IDS_DASHBOARD_SHOW_SYSTEM_INFO},
    {"firstVisit", IDS_DASHBOARD_FIRST_VISIT},
    {"lastVisitedAt", IDS_DASHBOARD_LAST_VISITED_AT},
    // Status strings.
    {"statusInitializing", IDS_DASHBOARD_STATUS_INITIALIZING},
    {"statusReady", IDS_DASHBOARD_STATUS_READY},
    {"comingSoon", IDS_DASHBOARD_COMING_SOON},
    {"sectionNotFound", IDS_DASHBOARD_SECTION_NOT_FOUND},
    {"openNavigation", IDS_DASHBOARD_OPEN_NAVIGATION},
    {"skipToContent", IDS_DASHBOARD_SKIP_TO_CONTENT},
    // Weather city panel (Sprint 6 T3).
    {"weatherChooseCities", IDS_DASHBOARD_WEATHER_CHOOSE_CITIES},
    {"weatherPanelTitle", IDS_DASHBOARD_WEATHER_PANEL_TITLE},
    {"weatherPanelHint", IDS_DASHBOARD_WEATHER_PANEL_HINT},
    {"weatherPanelClose", IDS_DASHBOARD_WEATHER_PANEL_CLOSE},
    {"weatherSearchCities", IDS_DASHBOARD_WEATHER_SEARCH_CITIES},
    {"weatherSearchClear", IDS_DASHBOARD_WEATHER_SEARCH_CLEAR},
    {"weatherSearchNoMatch", IDS_DASHBOARD_WEATHER_SEARCH_NO_MATCH},
    {"weatherSearchMatches", IDS_DASHBOARD_WEATHER_SEARCH_MATCHES},
    {"weatherProviderTicked", IDS_DASHBOARD_WEATHER_PROVIDER_TICKED},
    {"weatherPickedCount", IDS_DASHBOARD_WEATHER_PICKED_COUNT},
    {"weatherClearPicks", IDS_DASHBOARD_WEATHER_CLEAR_PICKS},
    {"weatherPanelApply", IDS_DASHBOARD_WEATHER_PANEL_APPLY},
    {"weatherPanelCancel", IDS_DASHBOARD_WEATHER_PANEL_CANCEL},
    // Weather cards (Sprint 9).
    {"weatherConditionSunny", IDS_DASHBOARD_WEATHER_CONDITION_SUNNY},
    {"weatherConditionClear", IDS_DASHBOARD_WEATHER_CONDITION_CLEAR},
    {"weatherConditionPartlyCloudy",
     IDS_DASHBOARD_WEATHER_CONDITION_PARTLY_CLOUDY},
    {"weatherConditionCloudy", IDS_DASHBOARD_WEATHER_CONDITION_CLOUDY},
    {"weatherConditionFog", IDS_DASHBOARD_WEATHER_CONDITION_FOG},
    {"weatherConditionHaze", IDS_DASHBOARD_WEATHER_CONDITION_HAZE},
    {"weatherConditionDrizzle", IDS_DASHBOARD_WEATHER_CONDITION_DRIZZLE},
    {"weatherConditionRain", IDS_DASHBOARD_WEATHER_CONDITION_RAIN},
    {"weatherConditionSleet", IDS_DASHBOARD_WEATHER_CONDITION_SLEET},
    {"weatherConditionSnow", IDS_DASHBOARD_WEATHER_CONDITION_SNOW},
    {"weatherConditionThunderstorm",
     IDS_DASHBOARD_WEATHER_CONDITION_THUNDERSTORM},
    {"weatherConditionUnknown", IDS_DASHBOARD_WEATHER_CONDITION_UNKNOWN},
    {"weatherTemperatureCelsius", IDS_DASHBOARD_WEATHER_TEMPERATURE_CELSIUS},
    {"weatherUpdating", IDS_DASHBOARD_WEATHER_UPDATING},
    {"weatherBandNoResponse", IDS_DASHBOARD_WEATHER_BAND_NO_RESPONSE},
    {"weatherBandCouldNotUpdate", IDS_DASHBOARD_WEATHER_BAND_COULD_NOT_UPDATE},
    {"weatherBandNotAvailable", IDS_DASHBOARD_WEATHER_BAND_NOT_AVAILABLE},
    {"weatherBandNoLongerSupported",
     IDS_DASHBOARD_WEATHER_BAND_NO_LONGER_SUPPORTED},
    {"weatherSentenceNoResponse", IDS_DASHBOARD_WEATHER_SENTENCE_NO_RESPONSE},
    {"weatherSentenceCouldNotUpdate",
     IDS_DASHBOARD_WEATHER_SENTENCE_COULD_NOT_UPDATE},
    {"weatherSentenceCouldNotGet",
     IDS_DASHBOARD_WEATHER_SENTENCE_COULD_NOT_GET},
    {"weatherSentenceNotAvailable",
     IDS_DASHBOARD_WEATHER_SENTENCE_NOT_AVAILABLE},
    {"weatherSentenceNoLongerSupported",
     IDS_DASHBOARD_WEATHER_SENTENCE_NO_LONGER_SUPPORTED},
    {"weatherRemoveCard", IDS_DASHBOARD_WEATHER_REMOVE_CARD},
    {"weatherEmptyTitle", IDS_DASHBOARD_WEATHER_EMPTY_TITLE},
    {"weatherEmptyHint", IDS_DASHBOARD_WEATHER_EMPTY_HINT},
    {"weatherLimitReached", IDS_DASHBOARD_WEATHER_LIMIT_REACHED},
    {"weatherSourceNotPickable", IDS_DASHBOARD_WEATHER_SOURCE_NOT_PICKABLE},
    {"weatherNoCitiesToShow", IDS_DASHBOARD_WEATHER_NO_CITIES_TO_SHOW},
    {"weatherSpokenUpdating", IDS_DASHBOARD_WEATHER_SPOKEN_UPDATING},
    {"weatherSpokenUpdated", IDS_DASHBOARD_WEATHER_SPOKEN_UPDATED},
    {"weatherSpokenRemoved", IDS_DASHBOARD_WEATHER_SPOKEN_REMOVED},
    {"weatherSpokenProblem", IDS_DASHBOARD_WEATHER_SPOKEN_PROBLEM},
};

DashboardUIController::DashboardUIController(
    content::WebUI* web_ui,
    DashboardService* dashboard_service)
    : ui::MojoWebUIController(web_ui), dashboard_service_(dashboard_service) {
  CHECK(dashboard_service_);
  SetupDataSource();
}

DashboardUIController::~DashboardUIController() = default;

void DashboardUIController::BindInterface(
    mojo::PendingReceiver<dashboard::mojom::PageHandlerFactory> receiver) {
  page_factory_receiver_.reset();

  page_factory_receiver_.Bind(std::move(receiver));
}

void DashboardUIController::CreatePageHandler(
    mojo::PendingRemote<dashboard::mojom::Page> page,
    mojo::PendingReceiver<dashboard::mojom::PageHandler> receiver) {
  DCHECK(page);

  PrefService* prefs = user_prefs::UserPrefs::Get(
      web_ui()->GetWebContents()->GetBrowserContext());
  page_handler_ = std::make_unique<DashboardPageHandler>(
      std::move(receiver), std::move(page), prefs, dashboard_service_,
      web_ui()->GetWebContents()->GetBrowserContext()->GetPath());
}

void DashboardUIController::SetupDataSource() {
  content::WebUIDataSource* source = content::WebUIDataSource::CreateAndAdd(
      web_ui()->GetWebContents()->GetBrowserContext(), "dashboard");

  webui::SetupWebUIDataSource(source, kDashboardResources,
                              IDR_DASHBOARD_DASHBOARD_HTML);

  source->AddLocalizedStrings(kLocalizedDashboardStrings);
}

WEB_UI_CONTROLLER_TYPE_IMPL(DashboardUIController)

}  // namespace dashboard
