// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather/default_weather_provider_factory.h"

#include <memory>
#include <string_view>

#include "base/notreached.h"
#include "base/test/task_environment.h"
#include "components/dashboard/weather/weather_config.h"
#include "components/dashboard/weather/weather_provider.h"
#include "components/dashboard/weather/weather_types.h"
#include "services/network/public/cpp/weak_wrapper_shared_url_loader_factory.h"
#include "services/network/test/test_url_loader_factory.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace dashboard {

namespace {

// The Open-Meteo row of the real provider table (the row itself, not a copy).
const ProviderInfo& OpenMeteoRow() {
  for (const ProviderInfo& row : kWeatherProvidersConfig) {
    if (row.id == "open-meteo") {
      return row;
    }
  }
  NOTREACHED();
}

}  // namespace

// No request goes over the network in this file: the factory is only asked to
// build a provider, never to fetch. So there is no test server and no reply to
// wait for.
class DefaultWeatherProviderFactoryTest : public testing::Test {
 public:
  DefaultWeatherProviderFactoryTest() = default;
  ~DefaultWeatherProviderFactoryTest() override = default;

 protected:
  // Declared first, so it is built first and destroyed last.
  base::test::TaskEnvironment task_environment_;

  // The fake network. Declared before `factory_`: the factory is built from
  // its handle, so it must already exist, and it is destroyed after the
  // factory.
  network::TestURLLoaderFactory loader_factory_;

  // The factory under test, shared by both tests.
  DefaultWeatherProviderFactory factory_{loader_factory_.GetSafeWeakWrapper()};
};

TEST_F(DefaultWeatherProviderFactoryTest, KnownIdBuildsProvider) {
  // Arrange: the Open-Meteo row of the shared provider table, to compare
  // against.
  const ProviderInfo& row = OpenMeteoRow();

  // Act: ask the factory for "open-meteo".
  std::unique_ptr<WeatherProvider> provider = factory_.Create("open-meteo");

  // Assert: a provider came back. ASSERT, not EXPECT: the lines below read
  // through the pointer.
  ASSERT_NE(provider, nullptr);

  // Its info carries the id "open-meteo".
  EXPECT_EQ(provider->info().id, "open-meteo");

  // sanity check that the providers info matches some of the known values in
  // the provider table.
  EXPECT_EQ(provider->info().cities.size(), row.cities.size());
}

TEST_F(DefaultWeatherProviderFactoryTest, UnknownIdReturnsNull) {
  // Arrange: nothing beyond the fixture.

  // Act + Assert: each of these ids gives no provider, and nothing crashes.
  // Create() has two different ways to build nothing, and each needs an id
  // that reaches it:
  //   "nws"         The row EXISTS in the table, but no provider class is
  //                 built for it yet. This is the only id here that gets past
  //                 the row lookup. When the NWS provider class is added, this
  //                 case must fail: replace it then with a test that a
  //                 provider is built.
  //   "nws-zzz"     No such row.
  //   ""            Empty id: no such row.
  //   "Open-Meteo"  Right name, wrong letter case: ids are compared exactly,
  //                 so no row matches.
  for (std::string_view id : {"nws", "nws-zzz", "", "Open-Meteo"}) {
    SCOPED_TRACE(testing::Message() << "id: \"" << id << "\"");
    EXPECT_EQ(factory_.Create(id), nullptr);
  }
}

}  // namespace dashboard
