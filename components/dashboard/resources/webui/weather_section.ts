// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// weather-section — the "Weather" page. It owns the weather cards.
//
//   needs                  from               how
//   the list of sources    the shell          the `providers` property
//   the saved cards        weather_card_storage   readWeatherState()
//   ticks, clear, apply,   <weather-city-panel>   'city-toggled',
//   cancel                                        'clear-picks', 'panel-apply',
//                                                 'panel-close'
//   a press on an x        <weather-city-card>    'card-remove'
//   answers                the browser        callbackRouter.onWeatherResults
//                                             on the browser proxy
//   the time               the page's clock   read once per event, and passed
//                                             to the rule functions as `now`
//
//   hands on               to
//   one card and the time  each <weather-city-card>
//   the ticked cities      <weather-city-panel>
//   the whole state        weather_card_storage (writeWeatherState)
//   requests               the browser proxy (requestWeather)
//
// Every rule about the cards is a plain function in weather_card_model.ts.
// This element holds the cards, calls those functions when something happens,
// and draws the result. Only weather_card_storage.ts knows where the cards are
// saved.
//
// The settings panel: while it is open, ticks are only picks. They are kept
// here, apart from the cards, and nothing on the page changes.
//  - Apply: the picks become the cards; the section saves and asks for weather.
//  - Cancel (also the x, Escape, a click outside): the picks are dropped.
//
// When it asks for weather:
//  - once the browser's list has arrived: for the cards with no weather newer
//    than 15 minutes;
//  - on Apply: for every card;
//  - on a check, once a minute while the tab is visible: for the cards that
//    are due. A card is refreshed every 15 minutes; a request that got no
//    reply at all is sent again, at most three times;
//  - when the tab is shown again: for the cards with no weather newer than 15
//    minutes.
// Nothing is sent while the panel is open, on Cancel, while the tab is hidden,
// or when the user leaves.
//
// When it saves: on Apply, when the user leaves this section, and when the tab
// is hidden or closed. Nothing is saved while the panel is open or on Cancel.

// Bare side-effect imports register the elements (kept bare so TSC can't
// tree-shake them away).
import './weather_city_card.js';
import './weather_city_panel.js';
import '//resources/cr_elements/cr_icon_button/cr_icon_button.js';

import {getInstance as getAnnouncerInstance} from '//resources/cr_elements/cr_a11y_announcer/cr_a11y_announcer.js';
import {getCss as getCrIconsCss} from '//resources/cr_elements/cr_icons_lit.css.js';
import {I18nMixinLit} from '//resources/cr_elements/i18n_mixin_lit.js';
import {loadTimeData} from '//resources/js/load_time_data.js';
import {CrLitElement, css, html} from '//resources/lit/v3_0/lit.rollup.js';
import type {CSSResultGroup, PropertyValues} from '//resources/lit/v3_0/lit.rollup.js';

import {BrowserProxy} from './browser_proxy.js';
import {WeatherCondition} from './dashboard.mojom-webui.js';
import type {ProviderInfo, WeatherResultGroup} from './dashboard.mojom-webui.js';
import {addCard, allSupportedCards, applyWeatherAnswers, buildRequests, cardsDueForRefresh, cardsFromSavedState, cardsNeedingFreshWeather, checkAgainstBrowserList, groupByCity, providerAndCityKey, recordAskedTime, REFRESH_CHECK_INTERVAL_MS, removeCard, SHOW_NO_RESPONSE_AFTER_WAITING_MS, SHOW_UPDATING_AFTER_WAITING_MS, sortCards, tickedKeys, toSavedState} from './weather_card_model.js';
import type {Card} from './weather_card_model.js';
import {readWeatherState, writeWeatherState} from './weather_card_storage.js';
import {tileSentenceId, tileState, TileState, weatherSizes} from './weather_city_card.js';
import type {CardRemoveDetail, WeatherCityCardElement} from './weather_city_card.js';
import type {CityToggledDetail} from './weather_city_panel.js';
import {weatherIcon} from './weather_icons.js';

function keyOf(card: Card): string {
  return providerAndCityKey(card.provider.id, card.city.id);
}

// Every request carries a new number. One counter for the page, so a number is
// never used twice, however often the section is shown.
let nextRequestId = 1;

// The states in which a tile reports a problem.
const PROBLEM_STATES: TileState[] =
    [TileState.NO_RESPONSE, TileState.ERROR, TileState.NOT_AVAILABLE];

export class WeatherSectionElement extends I18nMixinLit
(CrLitElement) {
  static get is() {
    return 'weather-section';
  }

  static override get styles(): CSSResultGroup {
    return [
      getCrIconsCss(),
      weatherSizes,
      css`
      :host {
        display: block;
      }
      /* Title on the left, gear on the right. */
      .title-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--dash-sys-space-3);
      }
      #chooseCities {
        color: var(--dash-sys-text-dim);
      }
      #chooseCities[aria-expanded='true'] {
        color: var(--dash-sys-accent);
      }
      .main {
        padding: var(--dash-sys-space-5);
        display: flex;
        flex-direction: column;
        gap: var(--dash-sys-space-4);
      }
      .page-title {
        margin: 0;
        font-size: 1.3rem;
        font-weight: 800;
        letter-spacing: -0.01em;
      }

      /* The tiles: as many to a line as fit, starting from the left. */
      .tiles {
        position: relative;
        z-index: 0;
        display: flex;
        flex-wrap: wrap;
        gap: var(--dash-sys-space-4);
      }
      /* A tile never grows or shrinks, however narrow the window. */
      weather-city-card {
        flex: none;
      }
      /* A city with one tile: the tile sits straight in the line. */
      .group {
        display: contents;
      }
      /* A city with two tiles or more: its tiles stay together on a plate. */
      .group.shared {
        position: relative;
        display: grid;
        grid-template-columns: repeat(auto-fit, var(--wx-tile-width));
        gap: var(--dash-sys-space-4);
        max-width: 100%;
      }
      /* The plate, with its bar along the top. */
      .group.shared::before {
        content: '';
        position: absolute;
        z-index: -1;
        inset: calc(-1 * var(--wx-plate-reach));
        border-radius:
            calc(var(--dash-sys-radius-card) + var(--wx-plate-reach));
        background: var(--dash-sys-plate);
        border-top: var(--wx-plate-bar-weight) solid
            var(--dash-sys-plate-bar-a);
      }
      .group.shared.bar-b::before {
        border-top-color: var(--dash-sys-plate-bar-b);
      }

      /* No tile yet. */
      .empty {
        padding: 28px 20px;
        text-align: center;
        line-height: 1.4;
        color: var(--dash-sys-text-dim);
      }
      .empty .icon {
        display: block;
        width: 54px;
        height: 54px;
        margin: 0 auto 6px;
        fill: currentColor;
        opacity: 0.6;
      }
      .empty h3 {
        margin: 0 0 4px;
        font-size: 16px;
        font-weight: 700;
        color: var(--dash-sys-text-strong);
      }
      .empty p {
        margin: 0;
        font-size: 14px;
      }
      /* The gear drawn in the sentence that points at the gear button. */
      .inline-gear {
        display: inline-block;
        width: 16px;
        height: 16px;
        vertical-align: -3px;
        background-color: currentColor;
        -webkit-mask: var(--cr-icon-image) center / 16px no-repeat;
      }

    `,
    ];
  }

  static override get properties() {
    return {
      providers: {type: Array},
      cards_: {type: Array, state: true},
      lastClockReading_: {type: Number, state: true},
      panelOpen_: {type: Boolean, state: true},
      picks_: {type: Object, state: true},
    };
  }

  // Whether the cards have been checked against the browser's list since this
  // section was shown.
  private checkedAgainstBrowserList_ = false;

  // Stops listening for the browser's answers. Set while the section is
  // shown.
  private stopListening_ = () => {};

  // Whether "Clear picks" was pressed since the panel opened.
  private picksCleared_ = false;

  // Timers that redraw the tiles when a wait has lasted long enough.
  private redrawTimers_ = new Set<number>();

  // The repeating timer of the checks. null while no check is scheduled.
  private refreshCheckTimer_: number|null = null;

  private onVisibilityChange_ = () => {
    if (document.visibilityState === 'hidden') {
      // The tab is hidden, or is being closed.
      this.save_();
      this.stopRefreshChecks_();
      return;
    }
    // The tab is shown again. This is not a new start: nothing kept on the
    // cards is cleared. Old weather is asked for at once, as when the section
    // is shown, and the checks start again.
    this.startRefreshChecks_();
    if (this.checkedAgainstBrowserList_ && !this.panelOpen_) {
      this.requestWeatherFor_(
          cardsNeedingFreshWeather(this.cards_, Date.now()));
    }
  };

  // Data in (from the shell): the browser's list of sources and cities. Empty
  // until it has arrived.
  accessor providers: ProviderInfo[] = [];

  // The cards. Replaced, never changed in place.
  protected accessor cards_: Card[] = [];

  // The page's clock when it was last read. The tiles are drawn from it.
  protected accessor lastClockReading_: number = 0;

  // Whether the city panel is open. View state, owned here.
  protected accessor panelOpen_: boolean = false;

  // The cities ticked in the open panel, as keys. They become cards on Apply
  // and are dropped on Cancel. null while the panel is closed.
  protected accessor picks_: Set<string>|null = null;

  override connectedCallback() {
    super.connectedCallback();
    this.checkedAgainstBrowserList_ = false;
    this.panelOpen_ = false;
    this.picks_ = null;
    this.lastClockReading_ = Date.now();
    this.cards_ = cardsFromSavedState(readWeatherState());

    const router = BrowserProxy.getInstance().callbackRouter;
    const listenerId = router.onWeatherResults.addListener(
        (groups: WeatherResultGroup[]) => this.onWeatherResults_(groups));
    this.stopListening_ = () => router.removeListener(listenerId);
    document.addEventListener('visibilitychange', this.onVisibilityChange_);
    this.startRefreshChecks_();
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    // The user has left the section: save, and send nothing. An answer that
    // comes after this finds no listener; its card is asked again next time.
    this.stopListening_();
    this.stopListening_ = () => {};
    document.removeEventListener('visibilitychange', this.onVisibilityChange_);
    this.redrawTimers_.forEach(timer => clearTimeout(timer));
    this.redrawTimers_.clear();
    this.stopRefreshChecks_();
    this.save_();
  }

  override willUpdate(changedProperties: PropertyValues<this>) {
    super.willUpdate(changedProperties);
    // Once the browser's list has arrived, and once per showing: check the
    // saved cards against it, then ask for the ones whose weather is old.
    // Until then the cards show as they were saved, and nothing is asked.
    if (!this.checkedAgainstBrowserList_ && this.providers.length > 0) {
      this.checkedAgainstBrowserList_ = true;
      this.cards_ = checkAgainstBrowserList(this.cards_, this.providers);
      this.requestWeatherFor_(
          cardsNeedingFreshWeather(this.cards_, Date.now()));
    }
  }

  override updated(changedProperties: PropertyValues<this>) {
    super.updated(changedProperties);
    // Closing the panel returns focus to the gear that opened it.
    // Cast: a protected property isn't in keyof (same as the shell's
    // drawerOpen_ check).
    const changed = changedProperties as Map<PropertyKey, unknown>;
    if (changed.get('panelOpen_') === true && !this.panelOpen_) {
      this.focusGear_();
    }
  }

  // Starts the repeating check, if it is not running and the tab is visible.
  private startRefreshChecks_() {
    if (this.refreshCheckTimer_ !== null ||
        document.visibilityState === 'hidden') {
      return;
    }
    this.refreshCheckTimer_ =
        setInterval(() => this.refreshDueTiles_(), REFRESH_CHECK_INTERVAL_MS);
  }

  // Stops the repeating check.
  private stopRefreshChecks_() {
    if (this.refreshCheckTimer_ !== null) {
      clearInterval(this.refreshCheckTimer_);
      this.refreshCheckTimer_ = null;
    }
  }

  // One check: asks for the cards that are due. Which ones are due is a rule
  // in weather_card_model.ts; the timer knows nothing about cards. Nothing is
  // asked while the settings panel is open; the first check after it closes
  // asks for whatever is due by then.
  private refreshDueTiles_() {
    if (this.panelOpen_) {
      return;
    }
    this.requestWeatherFor_(cardsDueForRefresh(this.cards_, Date.now()));
  }

  private focusGear_() {
    this.shadowRoot!.querySelector<HTMLElement>('#chooseCities')?.focus();
  }

  private save_() {
    writeWeatherState(toSavedState(this.cards_));
  }

  // Sends one request per source for these cards, and notes on each card when
  // it was asked. A card keeps showing its weather while it waits.
  private requestWeatherFor_(toAsk: Card[]) {
    const requests = buildRequests(toAsk, this.providers);
    if (requests.length === 0) {
      return;
    }
    const proxy = BrowserProxy.getInstance();
    for (const request of requests) {
      proxy.requestWeather(
          nextRequestId++, request.providerId, request.locations,
          {forceRefresh: false});
    }
    const now = Date.now();
    this.lastClockReading_ = now;
    this.cards_ = recordAskedTime(this.cards_, toAsk, now);
    // Nothing extra shows at first. The tiles are drawn again when the wait
    // has lasted long enough for "Updating…", and again for "No response".
    this.redrawAfterWait_(now, SHOW_UPDATING_AFTER_WAITING_MS);
    this.redrawAfterWait_(now, SHOW_NO_RESPONSE_AFTER_WAITING_MS);
  }

  private redrawAfterWait_(waitingSince: number, wait: number) {
    const timer = setTimeout(() => {
      this.redrawTimers_.delete(timer);
      // A timer may run a moment early by the page's clock. The wait is over
      // all the same.
      this.setClock_(Math.max(Date.now(), waitingSince + wait));
    }, wait);
    this.redrawTimers_.add(timer);
  }

  // Moves the page's clock on, and says aloud what that changes on a tile.
  private setClock_(now: number) {
    const before = this.lastClockReading_;
    this.lastClockReading_ = now;
    this.announceChanges_(this.cards_, before, this.cards_, now);
  }

  // The browser's answers. An answer for a card that is no longer here is
  // ignored.
  private onWeatherResults_(groups: WeatherResultGroup[]) {
    const before = this.cards_;
    const beforeNow = this.lastClockReading_;
    const now = Date.now();
    this.cards_ = applyWeatherAnswers(this.cards_, groups, now);
    this.lastClockReading_ = now;
    this.announceChanges_(before, beforeNow, this.cards_, now);
  }

  // Tells a screen reader what changed on a tile. A refresh that is over
  // within a second changes nothing a tile says, so it is not announced.
  private announceChanges_(
      before: Card[], beforeNow: number, after: Card[], afterNow: number) {
    const was =
        new Map(before.map(card => [keyOf(card), tileState(card, beforeNow)]));
    for (const card of after) {
      const from = was.get(keyOf(card));
      const to = tileState(card, afterNow);
      if (from === undefined || from === to) {
        continue;
      }
      const city = card.city.displayName;
      const source = card.provider.displayName;
      if (to === TileState.UPDATING) {
        this.announce_(this.i18n('weatherSpokenUpdating', city, source));
      } else if (PROBLEM_STATES.includes(to)) {
        const sentence =
            this.i18n(tileSentenceId(to, card.weather !== undefined));
        this.announce_(
            this.i18n('weatherSpokenProblem', city, source, sentence));
      } else if (
          to === TileState.WEATHER &&
          (from === TileState.UPDATING || PROBLEM_STATES.includes(from))) {
        this.announce_(this.i18n('weatherSpokenUpdated', city, source));
      }
    }
  }

  private announce_(text: string) {
    getAnnouncerInstance().announce(text);
  }

  // The gear opens the panel. The panel starts with the cities that have a
  // card ticked.
  protected togglePanel_() {
    if (this.panelOpen_) {
      this.cancelPanel_();
      return;
    }
    this.picks_ = tickedKeys(this.cards_);
    this.picksCleared_ = false;
    this.panelOpen_ = true;
  }

  // Cancel, the x, Escape or a click outside: the panel closes and the picks
  // are dropped. The cards are as they were; nothing is saved or sent.
  protected cancelPanel_() {
    this.panelOpen_ = false;
    this.picks_ = null;
  }

  // Apply: the picks become the cards, in one go. Then the section saves and
  // asks for every card, fresh or not: Apply is also how the user refreshes
  // everything.
  protected applyPanel_() {
    if (!this.panelOpen_ || !this.picks_) {
      return;
    }
    const picks = this.picks_;
    // A card whose city has left the list is not in the panel, so it has no
    // box to untick. It goes only if the user pressed "Clear picks".
    let cards = this.cards_.filter(
        card => card.supported ? picks.has(keyOf(card)) : !this.picksCleared_);
    for (const provider of this.providers) {
      for (const city of provider.cities) {
        if (picks.has(providerAndCityKey(provider.id, city.id))) {
          // Adds nothing when the card is already there.
          cards = addCard(cards, provider, city);
        }
      }
    }
    this.cards_ = cards;
    this.lastClockReading_ = Date.now();
    this.panelOpen_ = false;
    this.picks_ = null;
    this.save_();
    this.requestWeatherFor_(allSupportedCards(this.cards_));
  }

  // A tick in the panel, or a tick taken away. It changes the picks only.
  protected onCityToggled_(e: CustomEvent<CityToggledDetail>) {
    e.stopPropagation();
    const key = providerAndCityKey(e.detail.providerId, e.detail.cityId);
    // A new Set each time so Lit sees the change (it compares by reference).
    const picks = new Set(this.picks_);
    if (!picks.delete(key)) {
      picks.add(key);
    }
    this.picks_ = picks;
  }

  // "Clear picks" unticks every box. Nothing else happens until Apply.
  protected onClearPicks_(e: Event) {
    e.stopPropagation();
    this.picks_ = new Set();
    this.picksCleared_ = true;
  }

  // The x on a tile. The keyboard focus moves to the x of the tile that takes
  // its place, or to the gear when no tile is left.
  protected async onCardRemove_(e: CustomEvent<CardRemoveDetail>) {
    e.stopPropagation();
    const {providerId, cityId} = e.detail;
    const before = sortCards(this.cards_);
    const place = before.findIndex(
        card => keyOf(card) === providerAndCityKey(providerId, cityId));
    const removed = before[place];
    this.cards_ = removeCard(this.cards_, providerId, cityId);
    if (removed) {
      this.announce_(this.i18n(
          'weatherSpokenRemoved', removed.city.displayName,
          removed.provider.displayName));
    }

    await this.updateComplete;
    const after = sortCards(this.cards_);
    const next = after[Math.min(place, after.length - 1)];
    if (place < 0 || !next) {
      this.focusGear_();
      return;
    }
    this.tileOf_(next)?.focusRemove();
  }

  private tileOf_(card: Card): WeatherCityCardElement|null {
    return this.shadowRoot!.querySelector<WeatherCityCardElement>(
        `weather-city-card[data-key="${CSS.escape(keyOf(card))}"]`);
  }

  // The tiles, in order. The tiles of one city sit in one group; a group of
  // two or more is "shared" and gets a plate. Plates take bar A, then bar B,
  // going down the page.
  private renderTiles_() {
    let plates = 0;
    return groupByCity(sortCards(this.cards_)).map(group => {
      const shared = group.length > 1;
      const bar = shared ? (plates++ % 2 === 0 ? 'bar-a' : 'bar-b') : '';
      return html`
        <div class="group ${shared ? 'shared' : ''} ${bar}">
          ${group.map(card => html`
            <weather-city-card data-key="${keyOf(card)}" .card=${card}
                .clockReading=${this.lastClockReading_}></weather-city-card>`)}
        </div>`;
    });
  }

  // Shown when there is no card. The sentence points at the gear button, and
  // a small gear is drawn in it, at the place the string marks.
  private renderEmpty_() {
    const hint =
        loadTimeData.getSubstitutedStringPieces(this.i18n('weatherEmptyHint'));
    return html`
      <div id="empty" class="empty">
        ${weatherIcon(WeatherCondition.kPartlyCloudy, true)}
        <h3>${this.i18n('weatherEmptyTitle')}</h3>
        <p>${
        hint.map(
            piece => piece.arg ? html`<span class="inline-gear icon-settings"
                    aria-hidden="true"></span>` :
                                 piece.value)}</p>
      </div>`;
  }

  override render() {
    return html`
      <main class="main">
        <div class="title-row">
          <h2 class="page-title">${this.i18n('navWeather')}</h2>
          <cr-icon-button id="chooseCities" class="icon-settings"
              aria-label="${this.i18n('weatherChooseCities')}"
              title="${this.i18n('weatherChooseCities')}"
              aria-expanded="${this.panelOpen_}"
              @click="${this.togglePanel_}"></cr-icon-button>
        </div>
        ${this.cards_.length === 0 ? this.renderEmpty_() : html`
          <div id="tiles" class="tiles" @card-remove=${this.onCardRemove_}>
            ${this.renderTiles_()}
          </div>`}
      </main>
      <weather-city-panel
          .providers=${this.providers}
          .selected=${this.picks_ ?? tickedKeys(this.cards_)}
          .open=${this.panelOpen_}
          @city-toggled=${this.onCityToggled_}
          @clear-picks=${this.onClearPicks_}
          @panel-apply=${this.applyPanel_}
          @panel-close=${this.cancelPanel_}></weather-city-panel>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'weather-section': WeatherSectionElement;
  }
}

customElements.define(WeatherSectionElement.is, WeatherSectionElement);
