// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "components/dashboard/weather/open_meteo_parser.h"

#include <string>
#include <vector>

#include "components/dashboard/weather/weather_types.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace dashboard {
// ---------------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------------

class OpenMeteoParserTest : public testing::Test {
 public:
  OpenMeteoParserTest() = default;
  ~OpenMeteoParserTest() override = default;

 protected:
  OpenMeteoParser parser_;
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
constexpr char kSingleResponse[] = R"({
        "latitude": 41.879498,
        "longitude": -87.64974,
        "utc_offset_seconds": 0,
        "timezone": "GMT",
        "current_units": { "temperature_2m": "°C", "wind_speed_10m": "km/h" },
        "current": {
          "time": "2026-10-08T16:30",
          "interval": 900,
          "temperature_2m": 19.0,
          "weather_code": 0,
          "wind_speed_10m": 9.4,
          "is_day": 1
        }
                      })";

constexpr char kMultiResponse[] = R"([{
                          "latitude": 41.879498,
                          "longitude": -87.64974,
                          "generationtime_ms": 0.3197193145751953,
                          "utc_offset_seconds": 0,
                          "timezone": "GMT",
                          "timezone_abbreviation": "GMT",
                          "elevation": 241.0,
                          "current_units": {
                            "time": "iso8601",
                            "interval": "seconds",
                            "temperature_2m": "°C",
                            "weather_code": "wmo code",
                            "wind_speed_10m": "km/h",
                            "is_day": ""
                          },
                          "current": {
                            "time": "2026-10-08T17:00",
                            "interval": 900,
                            "temperature_2m": 19.7,
                            "weather_code": 0,
                            "wind_speed_10m": 10.9,
                            "is_day": 1
                          }
                        },
                        {
                          "latitude": 40.710335,
                          "longitude": -73.99308,
                          "generationtime_ms": 0.3026723861694336,
                          "utc_offset_seconds": 0,
                          "timezone": "GMT",
                          "timezone_abbreviation": "GMT",
                          "elevation": 32.0,
                          "location_id": 1,
                          "current_units": {
                            "time": "iso8601",
                            "interval": "seconds",
                            "temperature_2m": "°C",
                            "weather_code": "wmo code",
                            "wind_speed_10m": "km/h",
                            "is_day": ""
                          },
                          "current": {
                            "time": "2026-10-08T17:00",
                            "interval": 900,
                            "temperature_2m": 23.8,
                            "weather_code": 45,
                            "wind_speed_10m": 25.2,
                            "is_day": 1
                          }
                        }
                      ])";

// WHY EVERY TEST GATES BEFORE USING THE RESULT
// `result` is a base::expected: it holds EITHER a value OR an error. `result->`
// and `*result` on one that holds an error is undefined behaviour: the test
// binary crashes instead of reporting a failure, so the real cause is hidden
// and every test after it in the same run is lost. ASSERT_* returns from the
// test at once, so a regression shows up as a normal red FAIL with a message.
// Gate order: whole body ok -> size -> each element ok -> only then read
// fields.
TEST_F(OpenMeteoParserTest, ParsesSingleLocationFixtureIntoReading) {
  // Prepare: single-location JSON body (plain object, not array).

  // Act: parse the body into one reading.
  // WeatherReading reading = parser_.ParseSingle(body);
  auto result = parser_.Parse(kSingleResponse, 1);

  // Assert: one reading, fields match fixture values.
  // Gate: stop here (red, not a crash) if the parse failed.
  ASSERT_TRUE(result.has_value())
      << "whole-body error: " << static_cast<int>(result.error().code);
  ASSERT_EQ(1u, result->size());
  ASSERT_TRUE(result->at(0).has_value())
      << "element 0 error: " << static_cast<int>(result->at(0).error().code);
  EXPECT_TRUE(result->at(0)->is_daytime);
  EXPECT_EQ(19.0, result->at(0)->temperature_celsius);
  EXPECT_EQ(WeatherCondition::kClear, result->at(0)->condition);
  EXPECT_EQ(9.4, *(result->at(0)->wind_speed_kmh));
}

TEST_F(OpenMeteoParserTest, ParsesBatchFixtureInRequestOrder) {
  // Prepare: batch JSON body (array of two locations).

  // Act: parse the body into two readings.
  auto result = parser_.Parse(kMultiResponse, 2);

  // Assert: 2 readings, in request order, fixture values.
  // Gate: stop here (red, not a crash) if the parse failed.
  ASSERT_TRUE(result.has_value())
      << "whole-body error: " << static_cast<int>(result.error().code);
  ASSERT_EQ(2u, result->size());
  ASSERT_TRUE(result->at(0).has_value())
      << "element 0 error: " << static_cast<int>(result->at(0).error().code);
  ASSERT_TRUE(result->at(1).has_value())
      << "element 1 error: " << static_cast<int>(result->at(1).error().code);

  EXPECT_EQ(19.7, result->at(0)->temperature_celsius);
  EXPECT_EQ(23.8, result->at(1)->temperature_celsius);
  EXPECT_EQ(WeatherCondition::kClear, result->at(0)->condition);
  EXPECT_EQ(WeatherCondition::kFog, result->at(1)->condition);
}

TEST_F(OpenMeteoParserTest, CountMismatchFailsWholeBody) {
  // Prepare: request asks for 3 locations but body has 2 (and vice versa).
  auto result = parser_.Parse(kMultiResponse, 3);

  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(WeatherErrorCode::kBadResponse, result.error().code);
}

TEST_F(OpenMeteoParserTest, MissingCurrentFailsOnlyThatElement) {
  // Prepare: batch of 3 where one element lacks "current".
  const std::string body =
      R"([
          {
            "current": {
                          "temperature_2m": 23.8,
                          "weather_code": 45,
                          "is_day": 1
                        }
          },
          {},
          {
            "current": {
                          "temperature_2m": 23.8,
                          "weather_code": 45,
                          "is_day": 1
                        }
          }
        ])";

  // Act: parse the batch.
  auto result = parser_.Parse(body, 3);

  // Must gate every -> and * on this.
  ASSERT_TRUE(result.has_value())
      << "batch error: " << static_cast<int>(result.error().code);

  // Assert: the middle element errors; the other two succeed.
  ASSERT_EQ(3UL, result->size());  // Gate: at(1) below needs 3 elements.
  EXPECT_TRUE(result->at(0).has_value());
  EXPECT_FALSE(result->at(1).has_value());
  EXPECT_TRUE(result->at(2).has_value());
}

TEST_F(OpenMeteoParserTest, MissingTemperatureFailsOnlyThatElement) {
  // Prepare: batch of 3; only the middle element lacks "temperature_2m".
  const std::string body =
      R"([{"current":{"temperature_2m":10}},
          {"current":{"weather_code":0}},
          {"current":{"temperature_2m":30}}])";

  // Act: parse the batch.
  auto result = parser_.Parse(body, 3);

  // Batch-level: if this fires, the parser aborted the whole batch on the
  // bad element. That is a design mismatch, not a test bug.
  ASSERT_TRUE(result.has_value())
      << "batch error: " << static_cast<int>(result.error().code);
  ASSERT_EQ(3u, result->size());

  // Element 0: fine, temperature 10.
  ASSERT_TRUE(result->at(0).has_value());
  EXPECT_EQ(result->at(0)->temperature_celsius, 10.0);

  // Element 1: no temperature -> per-element error, not 0.0.
  EXPECT_FALSE(result->at(1).has_value());
  EXPECT_EQ(result->at(1).error().code, WeatherErrorCode::kBadResponse);

  // Element 2: fine, temperature 30.
  ASSERT_TRUE(result->at(2).has_value());
  EXPECT_EQ(result->at(2)->temperature_celsius, 30.0);
}

TEST_F(OpenMeteoParserTest, IntegerTemperatureIsAccepted) {
  // Prepare: body with a whole-number temperature (no decimal).
  const std::string body = R"({"current":{"temperature_2m":20}})";

  // Act: parse.
  auto result = parser_.Parse(body, 1);

  // Assert: reading succeeds; integer is valid, no rejection.
  // Gate: stop here (red, not a crash) if the parse failed.
  ASSERT_TRUE(result.has_value())
      << "whole-body error: " << static_cast<int>(result.error().code);
  ASSERT_EQ(1u, result->size());
  ASSERT_TRUE(result->at(0).has_value())
      << "element 0 error: " << static_cast<int>(result->at(0).error().code);
  EXPECT_EQ(result->at(0)->temperature_celsius, 20.0);
}

// A REAL server error, not garbage: this is valid JSON from a healthy server
// saying "your request was wrong" (HTTP 400, latitude 999). Compare with
// MalformedJsonFailsWholeBody, which is bytes that are not JSON at all.
//   PASS: no value, code kBadResponse.
//   FAIL a: a reading with temperature 0 comes back.
//   FAIL b: the parser crashes because there is no "current".
TEST_F(OpenMeteoParserTest, ErrorBodyFailsWholeBody) {
  // Prepare: the exact body Open-Meteo sends for a bad latitude.
  const std::string body =
      R"({"reason":"Latitude must be in range of -90 to 90°. )"
      R"(Given: 999.0.","error":true})";

  // Act: parse.
  auto result = parser_.Parse(body, 1);

  // Assert: the whole body fails with kBadResponse.
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(WeatherErrorCode::kBadResponse, result.error().code);
}

// FAIL c of the test above: the error flag must win even if a valid "current"
// block is also present. A parser that only looks for "current" accepts this
// and shows weather from an error reply. Expect RED until Parse checks "error".
TEST_F(OpenMeteoParserTest, ErrorFlagWithValidCurrentStillFails) {
  // Prepare: error:true AND a perfectly good current block.
  const std::string body =
      R"({"error":true,"reason":"x","current":{"temperature_2m":5}})";

  // Act: parse.
  auto result = parser_.Parse(body, 1);

  // Assert: still the whole body fails.
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(WeatherErrorCode::kBadResponse, result.error().code);
}

TEST_F(OpenMeteoParserTest, MalformedJsonFailsWholeBody) {
  // Prepare: garbage / non-JSON body.
  const std::string body = "this is not json {{{";

  // Act: parse.
  auto result = parser_.Parse(body, 1);

  // Assert: kBadResponse.
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(WeatherErrorCode::kBadResponse, result.error().code);
}

TEST_F(OpenMeteoParserTest, EmptyBodyFailsWholeBody) {
  // Prepare: empty string.
  const std::string body = "";

  // Act: parse.
  auto result = parser_.Parse(body, 1);

  // Assert: kBadResponse.
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(WeatherErrorCode::kBadResponse, result.error().code);
}

TEST_F(OpenMeteoParserTest, ReadsIsDayFlag) {
  // Prepare: two bodies – one with is_day=1, one with is_day=0.
  const std::string day_body =
      R"({"current":{"temperature_2m":15,"is_day":1}})";
  const std::string night_body =
      R"({"current":{"temperature_2m":10,"is_day":0}})";

  // Act: parse both.
  auto result1 = parser_.Parse(day_body, 1);
  auto result2 = parser_.Parse(night_body, 1);

  // Assert

  // Gate both results before reading either.
  ASSERT_TRUE(result1.has_value())
      << "whole-body error: " << static_cast<int>(result1.error().code);
  ASSERT_EQ(1u, result1->size());
  ASSERT_TRUE(result1->at(0).has_value())
      << "element 0 error: " << static_cast<int>(result1->at(0).error().code);
  ASSERT_TRUE(result2.has_value())
      << "whole-body error: " << static_cast<int>(result2.error().code);
  ASSERT_EQ(1u, result2->size());
  ASSERT_TRUE(result2->at(0).has_value())
      << "element 0 error: " << static_cast<int>(result2->at(0).error().code);
  EXPECT_TRUE(result1->at(0)->is_daytime);
  EXPECT_FALSE(result2->at(0)->is_daytime);
}

TEST_F(OpenMeteoParserTest, MissingIsDayDefaultsToDay) {
  // Prepare: body with no "is_day" field.
  const std::string body = R"({"current":{"temperature_2m":15}})";

  // Act: parse both.
  auto result = parser_.Parse(body, 1);

  // Assert
  // Gate: stop here (red, not a crash) if the parse failed.
  ASSERT_TRUE(result.has_value())
      << "whole-body error: " << static_cast<int>(result.error().code);
  ASSERT_EQ(1u, result->size());
  ASSERT_TRUE(result->at(0).has_value())
      << "element 0 error: " << static_cast<int>(result->at(0).error().code);

  EXPECT_TRUE(result->at(0)->is_daytime);
}

TEST_F(OpenMeteoParserTest, MissingWindIsNotAnError) {
  // Prepare: body with no wind fields.
  const std::string body = R"({"current":{"temperature_2m":15}})";

  // Act: parse both.
  auto result = parser_.Parse(body, 1);

  // Assert
  // Gate: stop here (red, not a crash) if the parse failed.
  ASSERT_TRUE(result.has_value())
      << "whole-body error: " << static_cast<int>(result.error().code);
  ASSERT_EQ(1u, result->size());

  EXPECT_TRUE(result->at(0).has_value());
}

TEST_F(OpenMeteoParserTest, NonObjectElementFailsOnlyThatElement) {
  // Prepare: body with no wind fields.
  const std::string body = R"([{"current":{"temperature_2m":10}}, 5, )"
                           R"({"current":{"temperature_2m":30}}])";

  // Act: parse both.
  auto result = parser_.Parse(body, 3);

  // Assert
  // Gate: stop here (red, not a crash) if the batch or its size is wrong.
  ASSERT_TRUE(result.has_value())
      << "whole-body error: " << static_cast<int>(result.error().code);
  ASSERT_EQ(3u, result->size());

  EXPECT_FALSE(result->at(1).has_value());
}

// A code Open-Meteo does not document (76) must not cost us the reading.
//   PASS: a reading with 12.5 C and condition kUnknown.
//   FAIL: the whole reading errors, or the temperature is lost.
TEST_F(OpenMeteoParserTest,
       UnmappedCodeInBodyBecomesUnknownButReadingSucceeds) {
  // Prepare: a good body whose weather_code is not in the documented list.
  const std::string body =
      R"({"current":{"temperature_2m":12.5,"weather_code":76}})";

  // Act: parse.
  auto result = parser_.Parse(body, 1);

  // Gate: stop here (red, not a crash) if the parse failed.
  ASSERT_TRUE(result.has_value())
      << "whole-body error: " << static_cast<int>(result.error().code);
  ASSERT_EQ(1u, result->size());
  ASSERT_TRUE(result->at(0).has_value())
      << "element 0 error: " << static_cast<int>(result->at(0).error().code);

  // Assert: temperature kept, condition falls back to kUnknown.
  EXPECT_EQ(12.5, result->at(0)->temperature_celsius);
  EXPECT_EQ(WeatherCondition::kUnknown, result->at(0)->condition);
}

// The reply shape is up to Open-Meteo, so an array with ONE element must work
// the same as a plain object when we asked for one city.
//   PASS: a batch of 1 with temperature 10.
//   FAIL: kBadResponse because the reply was an array.
TEST_F(OpenMeteoParserTest, OneElementArrayIsAccepted) {
  // Prepare: an array holding a single good element.
  const std::string body = R"([{"current":{"temperature_2m":10}}])";

  // Act: parse, asking for one city.
  auto result = parser_.Parse(body, 1);

  // Gate: stop here (red, not a crash) if the parse failed.
  ASSERT_TRUE(result.has_value())
      << "whole-body error: " << static_cast<int>(result.error().code);
  ASSERT_EQ(1u, result->size());
  ASSERT_TRUE(result->at(0).has_value())
      << "element 0 error: " << static_cast<int>(result->at(0).error().code);

  // Assert: the value came through.
  EXPECT_EQ(10.0, result->at(0)->temperature_celsius);
}

// One city's object cannot answer a request for two cities. Never guess.
//   PASS: no value, code kBadResponse.
//   FAIL: a batch of 1 is returned for a request of 2.
TEST_F(OpenMeteoParserTest, ObjectWithExpectedCountTwoFailsWholeBody) {
  // Prepare: a plain object, but the caller asked for two cities.
  const std::string body = R"({"current":{"temperature_2m":10}})";

  // Act: parse.
  auto result = parser_.Parse(body, 2);

  // Assert: the whole body fails.
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(WeatherErrorCode::kBadResponse, result.error().code);
}

struct WmoCase {
  const char* name;
  int wmo;
  WeatherCondition expected;
};

class MapWmoCodeTest : public testing::TestWithParam<WmoCase> {};

TEST_P(MapWmoCodeTest, MapsCode) {
  const WmoCase& c = GetParam();
  EXPECT_EQ(OpenMeteoParser::MapWmoCode(c.wmo), c.expected) << "wmo=" << c.wmo;
}

// One row per code: the table is a named array so that the completeness test
// below can look at the SAME rows the parameterized test runs. "name" is the
// readable id gtest prints on a failure (MapsCode/snow_86, not MapsCode/22).
constexpr WmoCase kWmoCases[] = {
    // Clear
    WmoCase{"clear_0", 0, WeatherCondition::kClear},
    WmoCase{"clear_1", 1, WeatherCondition::kClear},
    // Partly cloudy / cloudy
    WmoCase{"partly_cloudy_2", 2, WeatherCondition::kPartlyCloudy},
    WmoCase{"cloudy_3", 3, WeatherCondition::kCloudy},
    // Fog
    WmoCase{"fog_45", 45, WeatherCondition::kFog},
    WmoCase{"fog_48", 48, WeatherCondition::kFog},
    // Drizzle
    WmoCase{"drizzle_51", 51, WeatherCondition::kDrizzle},
    WmoCase{"drizzle_53", 53, WeatherCondition::kDrizzle},
    WmoCase{"drizzle_55", 55, WeatherCondition::kDrizzle},
    // Sleet (freezing drizzle / freezing rain)
    WmoCase{"sleet_56", 56, WeatherCondition::kSleet},
    WmoCase{"sleet_57", 57, WeatherCondition::kSleet},
    WmoCase{"sleet_66", 66, WeatherCondition::kSleet},
    WmoCase{"sleet_67", 67, WeatherCondition::kSleet},
    // Rain (incl. showers)
    WmoCase{"rain_61", 61, WeatherCondition::kRain},
    WmoCase{"rain_63", 63, WeatherCondition::kRain},
    WmoCase{"rain_65", 65, WeatherCondition::kRain},
    WmoCase{"rain_80", 80, WeatherCondition::kRain},
    WmoCase{"rain_81", 81, WeatherCondition::kRain},
    WmoCase{"rain_82", 82, WeatherCondition::kRain},
    // Snow
    WmoCase{"snow_71", 71, WeatherCondition::kSnow},
    WmoCase{"snow_73", 73, WeatherCondition::kSnow},
    WmoCase{"snow_75", 75, WeatherCondition::kSnow},
    WmoCase{"snow_77", 77, WeatherCondition::kSnow},
    WmoCase{"snow_85", 85, WeatherCondition::kSnow},
    WmoCase{"snow_86", 86, WeatherCondition::kSnow},
    // Thunderstorm
    WmoCase{"thunder_95", 95, WeatherCondition::kThunderstorm},
    WmoCase{"thunder_96", 96, WeatherCondition::kThunderstorm},
    WmoCase{"thunder_99", 99, WeatherCondition::kThunderstorm},
    // Unknown / unrecognised
    WmoCase{"unknown_4", 4, WeatherCondition::kUnknown},
    WmoCase{"unknown_50", 50, WeatherCondition::kUnknown},
    WmoCase{"unknown_negative", -1, WeatherCondition::kUnknown},
    WmoCase{"unknown_large", 1000, WeatherCondition::kUnknown},
};

INSTANTIATE_TEST_SUITE_P(AllCodes,
                         MapWmoCodeTest,
                         testing::ValuesIn(kWmoCases),
                         [](const testing::TestParamInfo<WmoCase>& info) {
                           return info.param.name;
                         });

// Proves the table above is COMPLETE. Without this, a documented code that
// nobody wrote a row for is simply not tested, and every test stays green.
//   PASS: every documented code has a row, and that row is not kUnknown.
//   FAIL: a documented code is missing from kWmoCases (the message names it).
TEST(MapWmoCodeTableTest, EveryDocumentedCodeHasARow) {
  // Codes from the Open-Meteo docs (WMO interpretation codes), 28 of them.
  constexpr int kAllDocsCodes[] = {0,  1,  2,  3,  45, 48, 51, 53, 55, 56,
                                   57, 61, 63, 65, 66, 67, 71, 73, 75, 77,
                                   80, 81, 82, 85, 86, 95, 96, 99};
  for (int code : kAllDocsCodes) {
    const WmoCase* row = nullptr;
    for (const WmoCase& c : kWmoCases) {
      if (c.wmo == code) {
        row = &c;
      }
    }
    ASSERT_NE(nullptr, row) << "documented code has no table row: " << code;
    EXPECT_NE(WeatherCondition::kUnknown, row->expected)
        << "documented code expects kUnknown: " << code;
  }
}

}  // namespace dashboard
