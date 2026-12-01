// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// weather-city-card — one city from one weather source, as a tile on the
// Weather page.
//
//   in:   card          the card to draw (weather_card_model.ts)
//         clockReading  the page's clock, in milliseconds, when it was last
//                       read
//   out:  'card-remove' with {providerId, cityId}, when the x is pressed
//
// It holds no state and fetches nothing: the same card and the same time
// always draw the same tile. The weather section owns the cards.
//
// The look, the words and every name used below (tile, band, plate, the
// --wx-* sizes) are from the sprint's signed look. A tile is always the same
// size, in every state.

import '//resources/cr_elements/cr_icon_button/cr_icon_button.js';

import {getCss as getCrIconsCss} from '//resources/cr_elements/cr_icons_lit.css.js';
import {I18nMixinLit} from '//resources/cr_elements/i18n_mixin_lit.js';
import {CrLitElement, css, html, nothing} from '//resources/lit/v3_0/lit.rollup.js';
import type {CSSResultGroup, TemplateResult} from '//resources/lit/v3_0/lit.rollup.js';

import {WeatherCondition, WeatherErrorCode} from './dashboard.mojom-webui.js';
import type {WeatherReading} from './dashboard.mojom-webui.js';
import {showsNoResponse, showsUpdatingMark} from './weather_card_model.js';
import type {Card} from './weather_card_model.js';
import {weatherIcon} from './weather_icons.js';

export interface CardRemoveDetail {
  providerId: string;
  cityId: string;
}

// What a tile is showing. Exactly one at a time.
export enum TileState {
  WAITING = 'waiting',              // new, no weather yet: grey blocks
  WEATHER = 'weather',              // weather, nothing else to say
  UPDATING = 'updating',            // asked more than a second ago
  NO_RESPONSE = 'no-response',      // asked more than a minute ago
  ERROR = 'error',                  // the last answer was an error
  NOT_AVAILABLE = 'not-available',  // the source cannot serve this city
  LEAVING = 'leaving',              // the city has left the browser's list
}

// The one place that decides the state. A problem that is already known stays
// on show while the card is asked again; it clears when an answer arrives.
export function tileState(card: Card, now: number): TileState {
  if (!card.supported) {
    return TileState.LEAVING;
  }
  if (card.error) {
    const code = card.error.code;
    return code === WeatherErrorCode.kNoCoverage ||
            code === WeatherErrorCode.kUnknownProvider ?
        TileState.NOT_AVAILABLE :
        TileState.ERROR;
  }
  if (showsNoResponse(card, now)) {
    return TileState.NO_RESPONSE;
  }
  if (showsUpdatingMark(card, now)) {
    return TileState.UPDATING;
  }
  return card.weather ? TileState.WEATHER : TileState.WAITING;
}

// The name of the string that says what the state is, as a whole sentence. It
// is the tile's tooltip, and what a screen reader is told. Empty for the
// states that have nothing to say.
export function tileSentenceId(state: TileState, hasWeather: boolean): string {
  switch (state) {
    case TileState.UPDATING:
      return 'weatherUpdating';
    case TileState.NO_RESPONSE:
      return 'weatherSentenceNoResponse';
    case TileState.ERROR:
      return hasWeather ? 'weatherSentenceCouldNotUpdate' :
                          'weatherSentenceCouldNotGet';
    case TileState.NOT_AVAILABLE:
      return 'weatherSentenceNotAvailable';
    case TileState.LEAVING:
      return 'weatherSentenceNoLongerSupported';
    default:
      // Waiting and plain weather have nothing to say.
      return '';
  }
}

// The short message in the band at the foot of a tile, for the states that
// have a band.
const BAND_MESSAGE_ID: Partial<Record<TileState, string>> = {
  [TileState.NO_RESPONSE]: 'weatherBandNoResponse',
  [TileState.ERROR]: 'weatherBandCouldNotUpdate',
  [TileState.NOT_AVAILABLE]: 'weatherBandNotAvailable',
  [TileState.LEAVING]: 'weatherBandNoLongerSupported',
};

// The words for each state of the sky. A clear sky has two: see
// weatherWordsId().
const WORDS_ID: Record<WeatherCondition, string> = {
  [WeatherCondition.kClear]: 'weatherConditionSunny',
  [WeatherCondition.kPartlyCloudy]: 'weatherConditionPartlyCloudy',
  [WeatherCondition.kCloudy]: 'weatherConditionCloudy',
  [WeatherCondition.kFog]: 'weatherConditionFog',
  [WeatherCondition.kHaze]: 'weatherConditionHaze',
  [WeatherCondition.kDrizzle]: 'weatherConditionDrizzle',
  [WeatherCondition.kRain]: 'weatherConditionRain',
  [WeatherCondition.kSleet]: 'weatherConditionSleet',
  [WeatherCondition.kSnow]: 'weatherConditionSnow',
  [WeatherCondition.kThunderstorm]: 'weatherConditionThunderstorm',
  [WeatherCondition.kUnknown]: 'weatherConditionUnknown',
};

// "Sunny" by day and "Clear" by night; every other state has one name.
function weatherWordsId(weather: WeatherReading): string {
  return weather.condition === WeatherCondition.kClear && !weather.isDaytime ?
      'weatherConditionClear' :
      WORDS_ID[weather.condition];
}

// Whole degrees. A half rounds up (12.5 is 13). Never "-0".
function wholeDegrees(temperatureCelsius: number): string {
  const whole = Math.round(temperatureCelsius);
  return String(whole === 0 ? 0 : whole);
}

// The sizes of the look, by name. The weather section lays the tiles out with
// the same numbers, so it takes this fragment too.
export const weatherSizes: CSSResultGroup = css`
  :host {
    --wx-tile-width: 180px;
    --wx-tile-height: 152px;
    --wx-tile-pad-block: 12px;
    --wx-tile-pad-inline: 14px;
    --wx-tile-pad: var(--wx-tile-pad-block) var(--wx-tile-pad-inline);
    --wx-city-size: 15px;
    --wx-state-size: 11.5px;
    --wx-temp-size: 30px;
    --wx-icon-size: 42px;
    --wx-words-size: 12.5px;
    --wx-source-size: 11px;
    --wx-band-size: 12px;
    --wx-plate-reach: 5px;
    --wx-plate-bar-weight: 3px;
    --wx-stale-opacity: 0.45;
    --wx-leaving-edge: 1.5px dashed var(--dash-sys-warning);
    --wx-remove-size: 26px;
  }
`;

export class WeatherCityCardElement extends I18nMixinLit
(CrLitElement) {
  static get is() {
    return 'weather-city-card';
  }

  static override get styles(): CSSResultGroup {
    return [
      getCrIconsCss(),
      weatherSizes,
      css`
        :host {
          display: block;
          width: var(--wx-tile-width);
          height: var(--wx-tile-height);
        }
        * {
          box-sizing: border-box;
        }
        .tile {
          position: relative;
          width: 100%;
          height: 100%;
          display: flex;
          flex-direction: column;
          gap: 6px;
          padding: var(--wx-tile-pad);
          line-height: 1.4;
          color: var(--dash-sys-text-strong);
          background: var(--dash-sys-surface-card);
          border: 1px solid var(--dash-sys-border-hairline);
          border-radius: var(--dash-sys-radius-card);
        }
        .tile.leaving {
          border: var(--wx-leaving-edge);
        }

        /* The city, with the state beside it. */
        .who {
          display: flex;
          align-items: baseline;
          gap: 6px;
          min-width: 0;
        }
        .city {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          font-size: var(--wx-city-size);
          font-weight: 800;
          letter-spacing: -0.01em;
        }
        .state {
          flex: none;
          font-size: var(--wx-state-size);
          color: var(--dash-sys-text-dim);
        }

        /* The icon on the left, the temperature on the right. */
        .weather-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          margin: 2px 0;
          height: var(--wx-icon-size);
        }
        .icon {
          display: block;
          flex: none;
          width: var(--wx-icon-size);
          height: var(--wx-icon-size);
          fill: currentColor;
          color: var(--dash-sys-accent);
        }
        .temperature {
          font-size: var(--wx-temp-size);
          font-weight: 800;
          letter-spacing: -0.02em;
          font-variant-numeric: tabular-nums;
          line-height: 1;
        }
        /* Earlier weather above a band. */
        .stale .icon,
        .stale .temperature {
          opacity: var(--wx-stale-opacity);
        }
        /* A problem tile with no weather: a dash, never the grey blocks. */
        .temperature.none {
          margin-inline-start: auto;
          color: var(--dash-sys-text-dim);
          opacity: 0.6;
        }

        /* Waiting: grey blocks the size of what will replace them. */
        .block {
          display: block;
          background: var(--dash-sys-border-hairline);
          border-radius: 6px;
        }
        .block.for-icon {
          width: var(--wx-icon-size);
          height: var(--wx-icon-size);
          border-radius: 10px;
        }
        .block.for-temperature {
          width: calc(var(--wx-temp-size) * 1.5);
          height: calc(var(--wx-temp-size) * 0.92);
        }
        .block.for-words {
          width: 70px;
          height: 11px;
          margin-top: 3px;
        }

        /* The weather words. "Updating…" takes this line while a source is
           slow. */
        .line {
          display: flex;
          min-width: 0;
          min-height: 1.4em;
          font-size: var(--wx-words-size);
          color: var(--dash-sys-text-dim);
        }
        .words,
        .source {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .updating {
          display: flex;
          align-items: center;
          gap: 6px;
          min-width: 0;
        }
        .updating span {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .spinner {
          flex: none;
          width: 14px;
          height: 14px;
          animation: turn 1s linear infinite;
        }
        @keyframes turn {
          to {
            transform: rotate(360deg);
          }
        }
        .source {
          margin-top: auto;
          font-size: var(--wx-source-size);
          color: var(--dash-sys-text-dim);
        }

        /* The band: a sign and the message, then the source's name. */
        .band {
          display: grid;
          grid-template-columns: 14px minmax(0, 1fr);
          column-gap: 6px;
          row-gap: 3px;
          align-items: center;
          margin: auto calc(-1 * var(--wx-tile-pad-inline))
              calc(-1 * var(--wx-tile-pad-block));
          padding: 7px var(--wx-tile-pad-inline) var(--wx-tile-pad-block);
          font-size: var(--wx-band-size);
          line-height: 1.35;
          border-radius: 0 0 calc(var(--dash-sys-radius-card) - 1px)
              calc(var(--dash-sys-radius-card) - 1px);
        }
        .band svg {
          width: 14px;
          height: 14px;
        }
        .band .message {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          font-weight: 600;
        }
        .band .source {
          grid-column: 1 / -1;
          margin-top: 0;
          line-height: 1.35;
          color: var(--dash-sys-text-strong);
        }
        .band.problem {
          background: var(--dash-sys-band-problem);
        }
        .band.problem svg {
          color: var(--dash-sys-warning);
        }
        .band.unavailable {
          background: var(--dash-sys-band-unavailable);
        }
        .band.unavailable svg {
          color: var(--dash-sys-text-dim);
        }
        .band.leaving {
          background: var(--dash-sys-band-leaving);
          color: var(--dash-sys-surface-card);
        }
        .band.leaving .source {
          color: inherit;
        }

        /* The x: on the corner. It shows when the tile is pointed at or holds
           the keyboard focus, and always on a tile that is leaving. */
        #remove {
          --cr-icon-button-size: var(--wx-remove-size);
          --cr-icon-button-icon-size: 14px;
          --cr-icon-button-margin-start: 0;
          --cr-icon-button-margin-end: 0;
          --cr-icon-button-fill-color: var(--dash-sys-text-dim);
          --cr-icon-button-focus-outline-color: var(--dash-sys-accent);
          position: absolute;
          top: -10px;
          right: -10px;
          border: 1px solid var(--dash-sys-border-hairline);
          border-radius: 50%;
          background: var(--dash-sys-surface-card);
          opacity: 0;
          transition: opacity 0.12s;
        }
        .tile:hover #remove,
        .tile:focus-within #remove,
        .tile.leaving #remove {
          opacity: 1;
        }
        #remove:hover {
          --cr-icon-button-fill-color: var(--dash-sys-text-strong);
        }

        /* Read by a screen reader, not drawn. */
        .spoken {
          position: absolute;
          width: 1px;
          height: 1px;
          overflow: hidden;
          clip-path: inset(50%);
          white-space: nowrap;
        }

        @media (prefers-reduced-motion: reduce) {
          .spinner {
            animation: none;
          }
          #remove {
            transition: none;
          }
        }
      `,
    ];
  }

  static override get properties() {
    return {
      card: {type: Object},
      clockReading: {type: Number},
    };
  }

  accessor card: Card|null = null;
  accessor clockReading: number = 0;

  // Puts the keyboard focus on this tile's x.
  focusRemove() {
    this.shadowRoot!.querySelector<HTMLElement>('#remove')?.focus();
  }

  protected onRemoveClick_() {
    const card = this.card!;
    this.fire('card-remove', {
      providerId: card.provider.id,
      cityId: card.city.id,
    } satisfies CardRemoveDetail);
  }

  // The icon and the temperature; or what stands in for them.
  private renderWeatherRow_(
      state: TileState, weather: WeatherReading|undefined) {
    if (weather) {
      return html`
        ${weatherIcon(weather.condition, weather.isDaytime)}
        <span id="temperature" class="temperature">${
          this.i18n(
              'weatherTemperatureCelsius',
              wholeDegrees(weather.temperatureCelsius))}</span>`;
    }
    if (state === TileState.WAITING || state === TileState.UPDATING) {
      return html`
        <span class="block for-icon"></span>
        <span class="block for-temperature"></span>`;
    }
    return html`
      <span id="temperature" class="temperature none">${
        this.i18n('weatherTemperatureCelsius', '--')}</span>`;
  }

  // The weather words and the source's name; "Updating…" or a grey block may
  // stand in for the words.
  private renderFoot_(state: TileState, weather: WeatherReading|undefined) {
    const card = this.card!;
    let line: TemplateResult;
    if (state === TileState.UPDATING) {
      line = html`
        <span class="updating">
          <svg class="spinner" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" stroke-width="2.2" stroke-linecap="round"
              aria-hidden="true">
            <circle cx="12" cy="12" r="9" stroke-dasharray="40 100"></circle>
          </svg>
          <span id="sentence">${this.i18n('weatherUpdating')}</span>
        </span>`;
    } else if (weather) {
      const words = this.i18n(weatherWordsId(weather));
      line =
          html`<span id="words" class="words" title="${words}">${words}</span>`;
    } else {
      line = html`<span class="block for-words"></span>`;
    }
    return html`
      <div class="line">${line}</div>
      <div id="source" class="source" title="${card.provider.displayName}">${
        card.provider.displayName}</div>`;
  }

  // A triangle for a problem and for a tile that is leaving; a struck circle
  // for "not available". No state is told by colour alone.
  private renderSign_(state: TileState) {
    return state === TileState.NOT_AVAILABLE ? html`
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
              stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"
              aria-hidden="true" data-sign="struck-circle">
            <circle cx="12" cy="12" r="9"></circle>
            <path d="M5.8 5.8l12.4 12.4"></path>
          </svg>` :
                                               html`
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
              stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"
              aria-hidden="true" data-sign="triangle">
            <path d="M12 3.5 2.5 20h19L12 3.5z"></path>
            <path d="M12 10v4.5M12 17.2v.1"></path>
          </svg>`;
  }

  private renderBand_(state: TileState, messageId: string, sentence: string) {
    const card = this.card!;
    const kind = state === TileState.LEAVING ? 'leaving' :
        state === TileState.NOT_AVAILABLE    ? 'unavailable' :
                                               'problem';
    const message = this.i18n(messageId);
    return html`
      <div class="band ${kind}" title="${sentence}">
        ${this.renderSign_(state)}
        <span class="message">${message}</span>
        <span id="source" class="source" title="${card.provider.displayName}">${
        card.provider.displayName}</span>
        <span id="sentence" class="spoken">${sentence}</span>
      </div>`;
  }

  override render() {
    const card = this.card;
    if (!card) {
      return nothing;
    }
    const state = tileState(card, this.clockReading);
    const weather = card.weather;
    const sentenceId = tileSentenceId(state, weather !== undefined);
    const sentence = sentenceId ? this.i18n(sentenceId) : '';
    const bandMessageId = BAND_MESSAGE_ID[state];
    // Weather above a band is dimmed, except under "No response".
    const stale =
        bandMessageId !== undefined && state !== TileState.NO_RESPONSE;
    const removeLabel = this.i18n(
        'weatherRemoveCard', card.city.displayName, card.provider.displayName);
    return html`
      <article class="tile ${stale ? 'stale' : ''} ${
        state === TileState.LEAVING ? 'leaving' : ''}"
          data-state="${state}" role="group"
          aria-labelledby="city state source temperature words sentence">
        <cr-icon-button id="remove" class="icon-clear"
            aria-label="${removeLabel}" title="${removeLabel}"
            @click="${this.onRemoveClick_}"></cr-icon-button>
        <div class="who">
          <span id="city" class="city" title="${card.city.displayName}">${
        card.city.displayName}</span>
          <span id="state" class="state">${card.city.state}</span>
        </div>
        <div class="weather-row">
          ${this.renderWeatherRow_(state, weather)}
        </div>
        ${
        bandMessageId ? this.renderBand_(state, bandMessageId, sentence) :
                        this.renderFoot_(state, weather)}
      </article>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'weather-city-card': WeatherCityCardElement;
  }
}

customElements.define(WeatherCityCardElement.is, WeatherCityCardElement);
