// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// weather-city-panel — the side panel for choosing cities.
//
// Shows every provider (A–Z); each folds out its cities (A–Z) with a tick box.
// A search box filters cities across providers. Presentational: the weather
// section passes in the provider list and the ticked cities; this element
// only reports clicks. Its own state is view-only: which providers are open
// and the search text.
//
// The footer has three buttons, and each only reports:
//   "Clear picks"  'clear-picks'   untick every box
//   Cancel         'panel-close'   close and change nothing
//   Apply          'panel-apply'   make the ticks real, then close
// The x at the top, Escape and a click outside the panel are Cancel.

import '//resources/cr_elements/cr_checkbox/cr_checkbox.js';
import '//resources/cr_elements/cr_icon_button/cr_icon_button.js';

import {getCss as getCrIconsCss} from '//resources/cr_elements/cr_icons_lit.css.js';
import {I18nMixinLit} from '//resources/cr_elements/i18n_mixin_lit.js';
import {CrLitElement, css, html, nothing} from '//resources/lit/v3_0/lit.rollup.js';
import type {CSSResultGroup, PropertyValues} from '//resources/lit/v3_0/lit.rollup.js';

import type {City, ProviderInfo} from './dashboard.mojom-webui.js';
import {providerAndCityKey} from './weather_card_model.js';

export interface CityToggledDetail {
  providerId: string;
  cityId: string;
}

function byDisplayName(a: {displayName: string}, b: {displayName: string}) {
  return a.displayName.localeCompare(b.displayName);
}

export class WeatherCityPanelElement extends I18nMixinLit
(CrLitElement) {
  static get is() {
    return 'weather-city-panel';
  }

  static override get styles(): CSSResultGroup {
    return [
      getCrIconsCss(),
      css`
        /* Chrome's controls follow the OS light/dark setting; the dashboard
           has its own theme. Pin their colors to our tokens, set on the
           element itself (each control defines these on its own :host,
           which beats a value inherited from us). */
        cr-checkbox {
          --cr-checkbox-label-color: var(--dash-sys-text-strong);
          --cr-checkbox-checked-box-color: var(--dash-sys-accent);
          --cr-checkbox-unchecked-box-color: var(--dash-sys-text-dim);
          --cr-checkbox-mark-color: var(--dash-sys-surface-card);
        }
        * {
          box-sizing: border-box;
        }
        .scrim {
          position: fixed;
          inset: 0;
          background: rgba(15, 18, 22, 0.35);
          z-index: 10;
        }
        .panel {
          position: fixed;
          top: 0;
          right: 0;
          bottom: 0;
          z-index: 11;
          width: min(100%, 400px);
          display: flex;
          flex-direction: column;
          background: var(--dash-sys-surface-card);
          color: var(--dash-sys-text-strong);
          border-left: 1px solid var(--dash-sys-border-hairline);
          box-shadow: -8px 0 24px rgba(0, 0, 0, 0.12);
        }
        .head {
          display: flex;
          align-items: center;
          gap: var(--dash-sys-space-2);
          padding: var(--dash-sys-space-4);
          border-bottom: 1px solid var(--dash-sys-border-hairline);
        }
        .head-text {
          flex: 1;
        }
        h2 {
          margin: 0;
          font-size: 1.05rem;
        }
        .hint {
          font-size: 0.8rem;
          color: var(--dash-sys-text-dim);
        }
        /* Our own search box (not cr-search-field): matches the dashboard. */
        .search {
          display: flex;
          align-items: center;
          gap: var(--dash-sys-space-2);
          margin: var(--dash-sys-space-3) var(--dash-sys-space-4);
          padding: 8px 12px;
          border: 1px solid var(--dash-sys-border-hairline);
          border-radius: var(--dash-sys-radius-control);
          background: var(--dash-sys-surface-page);
        }
        .search:focus-within {
          border-color: var(--dash-sys-accent);
        }
        .search svg {
          width: 16px;
          height: 16px;
          flex: none;
          color: var(--dash-sys-text-dim);
        }
        #search {
          flex: 1;
          min-width: 0;
          border: 0;
          background: transparent;
          color: inherit;
          font: inherit;
          outline: none;
        }
        #clearSearch {
          display: grid;
          place-items: center;
          width: 24px;
          height: 24px;
          padding: 0;
          border: 0;
          border-radius: 50%;
          background: none;
          color: var(--dash-sys-text-dim);
          cursor: pointer;
        }
        #clearSearch:hover {
          background: var(--dash-sys-border-hairline);
        }
        #clearSearch svg {
          width: 14px;
          height: 14px;
        }
        .list {
          flex: 1;
          overflow-y: auto;
          border-top: 1px solid var(--dash-sys-border-hairline);
        }
        .provider {
          position: sticky;
          top: 0;
          z-index: 1;
          width: 100%;
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 12px var(--dash-sys-space-4);
          border: 0;
          border-bottom: 1px solid var(--dash-sys-border-hairline);
          background: var(--dash-sys-surface-card);
          color: inherit;
          font: inherit;
          text-align: start;
          cursor: pointer;
        }
        .provider:disabled {
          cursor: default;
        }
        .provider svg {
          width: 16px;
          height: 16px;
          flex: none;
          color: var(--dash-sys-text-dim);
          transition: transform 0.15s;
        }
        .provider[aria-expanded='true'] svg {
          transform: rotate(90deg);
        }
        .provider-name {
          flex: 1;
          font-weight: 700;
        }
        .provider-count {
          font-size: 0.8rem;
          color: var(--dash-sys-text-dim);
        }
        .city {
          display: flex;
          padding: 10px var(--dash-sys-space-4) 10px 44px;
          border-bottom: 1px solid var(--dash-sys-border-hairline);
        }
        .city-state {
          margin-inline-start: 8px;
          font-size: 0.85rem;
          color: var(--dash-sys-text-dim);
        }
        #noMatch,
        #noList {
          margin: 0;
          padding: var(--dash-sys-space-4);
          color: var(--dash-sys-text-dim);
        }
        /* A source at its limit: a note under its heading, and the boxes that
           are not ticked cannot be ticked. */
        .limit-note {
          margin: 0;
          padding: 8px var(--dash-sys-space-4) 8px 44px;
          border-bottom: 1px solid var(--dash-sys-border-hairline);
          font-size: 0.8rem;
          color: var(--dash-sys-text-dim);
        }
        cr-checkbox.city[disabled] {
          opacity: 0.42;
        }
        /* How many cities are ticked, under the search box. */
        #pickedCount {
          padding: 0 var(--dash-sys-space-4) 10px;
          font-size: 0.85rem;
          color: var(--dash-sys-text-dim);
        }
        /* The footer: "Clear picks" at the left, Cancel and Apply at the
           right. */
        .foot {
          display: flex;
          align-items: center;
          gap: var(--dash-sys-space-2);
          padding: var(--dash-sys-space-3) var(--dash-sys-space-4);
          border-top: 1px solid var(--dash-sys-border-hairline);
        }
        .foot .gap {
          flex: 1;
        }
        .button {
          padding: 9px 18px;
          border: 1px solid var(--dash-sys-border-hairline);
          border-radius: var(--dash-sys-radius-control);
          background: var(--dash-sys-surface-card);
          color: var(--dash-sys-text-strong);
          font: inherit;
          font-size: 0.9rem;
          font-weight: 600;
          line-height: 1.2;
          cursor: pointer;
        }
        .button.primary {
          border-color: var(--dash-sys-accent);
          background: var(--dash-sys-accent);
          color: var(--dash-sys-surface-card);
        }
        .button.quiet {
          padding-inline: 4px;
          border-color: transparent;
          background: none;
          color: var(--dash-sys-accent);
        }
        .button:focus-visible {
          outline: 2px solid var(--dash-sys-accent);
          outline-offset: 2px;
        }
        .button:disabled {
          opacity: 0.42;
          cursor: default;
        }
        @media (prefers-reduced-motion: reduce) {
          .provider svg {
            transition: none;
          }
        }
      `,
    ];
  }

  static override get properties() {
    return {
      providers: {type: Array},
      selected: {type: Object},
      open: {type: Boolean, reflect: true},
      expanded_: {type: Object, state: true},
      query_: {type: String, state: true},
    };
  }

  // Data in (from the weather section): the browser's list, which the section
  // gets from the shell, and the ticked cities, which the section works out
  // from its cards.
  accessor providers: ProviderInfo[] = [];
  accessor selected: Set<string> = new Set();
  accessor open: boolean = false;

  // View state. expanded_ = providers the user opened by hand; search never
  // changes it, so clearing the search restores it exactly.
  protected accessor expanded_: Set<string> = new Set();
  protected accessor query_: string = '';

  override willUpdate(changedProperties: PropertyValues<this>) {
    super.willUpdate(changedProperties);
    // Each time the panel opens: empty search, and open the providers that
    // already have a tick so the user sees them.
    if (changedProperties.has('open') && this.open) {
      this.query_ = '';
      const withTicks =
          this.providers.filter(p => this.tickedCount_(p) > 0).map(p => p.id);
      this.expanded_ = new Set([...this.expanded_, ...withTicks]);
    }
  }

  override updated(changedProperties: PropertyValues<this>) {
    super.updated(changedProperties);
    if (changedProperties.has('open') && this.open) {
      this.shadowRoot!.querySelector<HTMLInputElement>('#search')?.focus();
    }
  }

  private tickedCount_(provider: ProviderInfo): number {
    return provider.cities
        .filter(c => this.selected.has(providerAndCityKey(provider.id, c.id)))
        .length;
  }

  private get searchText_(): string {
    return this.query_.trim().toLowerCase();
  }

  private matchingCities_(provider: ProviderInfo): City[] {
    const text = this.searchText_;
    // Sort a copy; never reorder the reply itself.
    return [...provider.cities]
        .filter(c => !text || c.displayName.toLowerCase().includes(text))
        .sort(byDisplayName);
  }

  protected onProviderClick_(e: Event) {
    const id = (e.currentTarget as HTMLElement).dataset['providerId']!;
    const next = new Set(this.expanded_);
    next.has(id) ? next.delete(id) : next.add(id);
    this.expanded_ = next;
  }

  protected onCityChange_(e: Event) {
    const box = e.currentTarget as HTMLElement;
    this.fire('city-toggled', {
      providerId: box.dataset['providerId']!,
      cityId: box.dataset['cityId']!,
    } satisfies CityToggledDetail);
  }

  protected onSearchInput_(e: Event) {
    this.query_ = (e.target as HTMLInputElement).value;
  }

  protected clearSearch_() {
    this.query_ = '';
    this.shadowRoot!.querySelector<HTMLInputElement>('#search')?.focus();
  }

  protected close_() {
    this.fire('panel-close');
  }

  // Escape clears the search first; a second Escape closes the panel.
  protected onKeydown_(e: KeyboardEvent) {
    if (e.key !== 'Escape') {
      return;
    }
    e.stopPropagation();
    if (this.query_) {
      this.clearSearch_();
    } else {
      this.close_();
    }
  }

  private renderProvider_(provider: ProviderInfo) {
    const searching = this.searchText_ !== '';
    const cities = this.matchingCities_(provider);
    if (searching && cities.length === 0) {
      return nothing;  // searching: hide providers with no match
    }
    const isOpen = searching || this.expanded_.has(provider.id);
    const ticked = this.tickedCount_(provider);
    const count = searching ?
        this.i18n('weatherSearchMatches', cities.length) :
        this.i18n('weatherProviderTicked', ticked, provider.cities.length);
    // At the limit, a ticked box stays usable so that a city can be unticked.
    // A limit of 0 lists the cities and allows none.
    const atLimit = ticked >= provider.maxCities;
    const limitNote = provider.maxCities === 0 ?
        this.i18n('weatherSourceNotPickable') :
        this.i18n('weatherLimitReached', provider.maxCities);
    return html`
      <button class="provider" data-provider-id="${provider.id}"
          aria-expanded="${isOpen}" ?disabled="${searching}"
          @click="${this.onProviderClick_}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"
            aria-hidden="true"><path d="M9 6l6 6-6 6"></path></svg>
        <span class="provider-name">${provider.displayName}</span>
        <span class="provider-count">${count}</span>
      </button>
      ${
        isOpen && atLimit ? html`
        <p class="limit-note" data-provider-id="${provider.id}">${
                                limitNote}</p>` :
                            nothing}
      ${
        isOpen ? cities.map(c => {
          const checked =
              this.selected.has(providerAndCityKey(provider.id, c.id));
          return html`
        <cr-checkbox class="city" data-provider-id="${provider.id}"
            data-city-id="${c.id}"
            ?checked="${checked}" ?disabled="${atLimit && !checked}"
            @change="${this.onCityChange_}">
          <span class="city-name">${c.displayName}</span>
          <span class="city-state">${c.state}</span>
        </cr-checkbox>`;
        }) :
                 nothing}
    `;
  }

  override render() {
    if (!this.open) {
      return nothing;
    }
    const groups = [...this.providers]
                       .sort(byDisplayName)
                       .map(p => this.renderProvider_(p))
                       .filter(g => g !== nothing);
    return html`
      <div class="scrim" @click="${this.close_}"></div>
      <aside class="panel" role="dialog" aria-modal="true"
          aria-labelledby="title" @keydown="${this.onKeydown_}">
        <div class="head">
          <div class="head-text">
            <h2 id="title">${this.i18n('weatherPanelTitle')}</h2>
            <div class="hint">${this.i18n('weatherPanelHint')}</div>
          </div>
          <cr-icon-button class="icon-clear" id="close"
              aria-label="${this.i18n('weatherPanelClose')}"
              title="${this.i18n('weatherPanelClose')}"
              @click="${this.close_}"></cr-icon-button>
        </div>
        <div class="search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
              stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7"></circle>
            <path d="M20 20l-3.5-3.5"></path>
          </svg>
          <input id="search" type="text" spellcheck="false"
              .value="${this.query_}"
              placeholder="${this.i18n('weatherSearchCities')}"
              aria-label="${this.i18n('weatherSearchCities')}"
              @input="${this.onSearchInput_}">
          ${
        this.query_ ? html`
            <button id="clearSearch"
                aria-label="${this.i18n('weatherSearchClear')}"
                title="${this.i18n('weatherSearchClear')}"
                @click="${this.clearSearch_}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18"></path>
              </svg>
            </button>` :
                      nothing}
        </div>
        <div id="pickedCount">${
        this.i18n('weatherPickedCount', this.selected.size)}</div>
        <div class="list">
          ${groups.length ? groups : nothing}
          ${
        this.providers.length === 0 ?
            html`<p id="noList">${this.i18n('weatherNoCitiesToShow')}</p>` :
            nothing}
          ${
    !groups.length && this.searchText_ ?
        html`
            <p id="noMatch">${
            this.i18n('weatherSearchNoMatch', this.query_.trim())}</p>` :
        nothing}
        </div>
        <div class="foot">
          <button id="clearPicks" class="button quiet"
              ?disabled="${this.selected.size === 0}"
              @click="${() => this.fire('clear-picks')}">
            ${this.i18n('weatherClearPicks')}
          </button>
          <span class="gap"></span>
          <button id="cancel" class="button" @click="${this.close_}">
            ${this.i18n('weatherPanelCancel')}
          </button>
          <button id="apply" class="button primary"
              ?disabled="${this.providers.length === 0}"
              @click="${() => this.fire('panel-apply')}">
            ${this.i18n('weatherPanelApply')}
          </button>
        </div>
      </aside>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'weather-city-panel': WeatherCityPanelElement;
  }
}

customElements.define(WeatherCityPanelElement.is, WeatherCityPanelElement);
