// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather_result_batcher.h"

#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/test/task_environment.h"
#include "base/time/time.h"
#include "components/dashboard/mojom/dashboard.mojom.h"
#include "components/dashboard/weather/weather_types.h"
#include "testing/gmock/include/gmock/gmock.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace dashboard {

namespace {

using testing::ElementsAre;

constexpr int32_t kRequestId = 7;
constexpr int32_t kOtherRequestId = 8;
constexpr char kProviderId[] = "open-meteo";
constexpr char kOtherProviderId[] = "met-norway";

// One city's result holding weather. The batcher never looks inside a result,
// so the weather itself does not matter here: only the city id is checked.
LocationResult MakeResult(const std::string& city_id) {
  return LocationResult{
      .city_id = city_id,
      .result = FetchedWeather{.fetched_at = base::Time::Now()}};
}

// The city ids of a group, in the order the group holds them.
std::vector<std::string> CityIds(const mojom::WeatherResultGroup& group) {
  std::vector<std::string> city_ids;
  for (const mojom::LocationResultPtr& result : group.results) {
    city_ids.push_back(result->city_id);
  }
  return city_ids;
}

// The group labelled with both ids, or nullptr if the list has none. The order
// of the groups inside one send is not promised, so tests look a group up by
// its label and never by its position.
const mojom::WeatherResultGroup* FindGroup(
    const std::vector<mojom::WeatherResultGroupPtr>& groups,
    int32_t request_id,
    const std::string& provider_id) {
  for (const mojom::WeatherResultGroupPtr& group : groups) {
    if (group->request_id == request_id && group->provider_id == provider_id) {
      return group.get();
    }
  }
  return nullptr;
}

}  // namespace

// A batcher whose "send" stores every list it is given, on the test clock.
// No service, no provider, no pipe, no fake page.
class WeatherResultBatcherTest : public testing::Test {
 protected:
  // The batcher's "send": keeps what it was handed so a test can look at it.
  void StoreSend(std::vector<mojom::WeatherResultGroupPtr> groups) {
    sends_.push_back(std::move(groups));
  }

  // Declared first: the batcher's timer needs a task runner to exist. With
  // MOCK_TIME the clock only moves when a test calls FastForwardBy().
  base::test::TaskEnvironment task_environment_{
      base::test::TaskEnvironment::TimeSource::MOCK_TIME};

  // One entry per call to "send".
  std::vector<std::vector<mojom::WeatherResultGroupPtr>> sends_;

  // Unretained is safe: the fixture owns the batcher, so the batcher (and its
  // timer) is gone before the fixture is.
  std::unique_ptr<WeatherResultBatcher> batcher_ =
      std::make_unique<WeatherResultBatcher>(
          base::BindRepeating(&WeatherResultBatcherTest::StoreSend,
                              base::Unretained(this)));
};

// Catches: each result sent as it arrives, with no batching.
TEST_F(WeatherResultBatcherTest, NothingIsSentBeforeTheWindowEnds) {
  batcher_->Add(kRequestId, kProviderId, MakeResult("london"));
  batcher_->Add(kRequestId, kProviderId, MakeResult("paris"));
  batcher_->Add(kRequestId, kProviderId, MakeResult("tokyo"));

  // Well before the window ends.
  task_environment_.FastForwardBy(WeatherResultBatcher::kWindow / 2);

  EXPECT_TRUE(sends_.empty());
}

// Catches: one send per result; a wrong or missing label; results lost or out
// of order.
TEST_F(WeatherResultBatcherTest, OneSendHoldsEverythingCollected) {
  batcher_->Add(kRequestId, kProviderId, MakeResult("london"));
  batcher_->Add(kRequestId, kProviderId, MakeResult("paris"));
  batcher_->Add(kRequestId, kProviderId, MakeResult("tokyo"));

  // Well after the window ends.
  task_environment_.FastForwardBy(WeatherResultBatcher::kWindow * 2);

  ASSERT_EQ(sends_.size(), 1u);
  ASSERT_EQ(sends_[0].size(), 1u);
  const mojom::WeatherResultGroup& group = *sends_[0][0];
  EXPECT_EQ(group.request_id, kRequestId);
  EXPECT_EQ(group.provider_id, kProviderId);
  EXPECT_THAT(CityIds(group), ElementsAre("london", "paris", "tokyo"));
}

// Catches: a timer that restarts on every arrival. With that bug the send
// would come a full window after Paris (1.5 windows after London), so at the
// first check nothing would have been sent.
TEST_F(WeatherResultBatcherTest, LaterResultDoesNotExtendTheWindow) {
  batcher_->Add(kRequestId, kProviderId, MakeResult("london"));
  task_environment_.FastForwardBy(WeatherResultBatcher::kWindow / 2);
  batcher_->Add(kRequestId, kProviderId, MakeResult("paris"));

  // 1.25 windows since London: a quarter window after the right moment and a
  // quarter window before the wrong one, so neither side is a boundary.
  task_environment_.FastForwardBy(WeatherResultBatcher::kWindow * 3 / 4);

  ASSERT_EQ(sends_.size(), 1u);
  ASSERT_EQ(sends_[0].size(), 1u);
  EXPECT_THAT(CityIds(*sends_[0][0]), ElementsAre("london", "paris"));

  // Nothing more is sent later.
  task_environment_.FastForwardBy(WeatherResultBatcher::kWindow * 2);
  EXPECT_EQ(sends_.size(), 1u);
}

// Catches: the pending list not emptied (London sent twice); the timer not
// usable a second time (Tokyo never sent); the second window measured from the
// first one's start (Tokyo sent at once).
TEST_F(WeatherResultBatcherTest, ResultAfterASendOpensANewWindow) {
  batcher_->Add(kRequestId, kProviderId, MakeResult("london"));
  task_environment_.FastForwardBy(WeatherResultBatcher::kWindow * 2);
  ASSERT_EQ(sends_.size(), 1u);

  batcher_->Add(kRequestId, kProviderId, MakeResult("tokyo"));

  // Well before the second window ends: still only the first send.
  task_environment_.FastForwardBy(WeatherResultBatcher::kWindow / 2);
  EXPECT_EQ(sends_.size(), 1u);

  // Well after it ends: a second send, holding only Tokyo.
  task_environment_.FastForwardBy(WeatherResultBatcher::kWindow * 2);
  ASSERT_EQ(sends_.size(), 2u);
  ASSERT_EQ(sends_[1].size(), 1u);
  const mojom::WeatherResultGroup& group = *sends_[1][0];
  EXPECT_EQ(group.request_id, kRequestId);
  EXPECT_EQ(group.provider_id, kProviderId);
  EXPECT_THAT(CityIds(group), ElementsAre("tokyo"));
}

// Catches: every result getting its own group; grouping by "what arrived next
// to each other" instead of by label (Paris arrives after Oslo and must still
// land with London).
TEST_F(WeatherResultBatcherTest, TwoRequestsMakeTwoGroups) {
  batcher_->Add(kRequestId, kProviderId, MakeResult("london"));
  batcher_->Add(kOtherRequestId, kProviderId, MakeResult("oslo"));
  batcher_->Add(kRequestId, kProviderId, MakeResult("paris"));

  task_environment_.FastForwardBy(WeatherResultBatcher::kWindow * 2);

  ASSERT_EQ(sends_.size(), 1u);
  ASSERT_EQ(sends_[0].size(), 2u);

  const mojom::WeatherResultGroup* first_request =
      FindGroup(sends_[0], kRequestId, kProviderId);
  ASSERT_TRUE(first_request);
  EXPECT_THAT(CityIds(*first_request), ElementsAre("london", "paris"));

  const mojom::WeatherResultGroup* second_request =
      FindGroup(sends_[0], kOtherRequestId, kProviderId);
  ASSERT_TRUE(second_request);
  EXPECT_THAT(CityIds(*second_request), ElementsAre("oslo"));
}

// Catches: matching on the request id alone, which would put Oslo under
// "open-meteo" and attach it to the wrong card.
TEST_F(WeatherResultBatcherTest, SameRequestIdWithTwoProvidersStaysTwoGroups) {
  batcher_->Add(kRequestId, kProviderId, MakeResult("london"));
  batcher_->Add(kRequestId, kOtherProviderId, MakeResult("oslo"));

  task_environment_.FastForwardBy(WeatherResultBatcher::kWindow * 2);

  ASSERT_EQ(sends_.size(), 1u);
  ASSERT_EQ(sends_[0].size(), 2u);

  const mojom::WeatherResultGroup* first_provider =
      FindGroup(sends_[0], kRequestId, kProviderId);
  ASSERT_TRUE(first_provider);
  EXPECT_THAT(CityIds(*first_provider), ElementsAre("london"));

  const mojom::WeatherResultGroup* second_provider =
      FindGroup(sends_[0], kRequestId, kOtherProviderId);
  ASSERT_TRUE(second_provider);
  EXPECT_THAT(CityIds(*second_provider), ElementsAre("oslo"));
}

// Catches: a window implemented as a loose delayed task instead of a timer the
// batcher owns. A loose task would still run after the batcher is gone.
TEST_F(WeatherResultBatcherTest, DestroyedWithAWindowOpenSendsNothing) {
  batcher_->Add(kRequestId, kProviderId, MakeResult("london"));

  batcher_.reset();
  task_environment_.FastForwardBy(WeatherResultBatcher::kWindow * 2);

  EXPECT_TRUE(sends_.empty());
}

}  // namespace dashboard
