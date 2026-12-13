// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// this-device-section — the "This device" page: the "detail" pane of the App
// Shell + Master–Detail layout that the shell mounts for the this-device route.
//
// PATTERN: Container/Presentational. It owns NO application state and does NO
// Mojo — the shell loads the data and passes it in as properties (platform,
// version, …, showSystemInfo, loading), and this element only renders it.
// User intent flows the other way as an EVENT: clicking the toggle dispatches
// `toggle-system-info` UP (composed, so it crosses the shadow boundary); the
// shell decides what to do (write the pref). Data down, events up. It reads
// only --dash-sys-* tokens, which inherit through the shadow seal from the
// shell's :host. The shell routes by swapping which section it mounts (T4);
// this element is the one shown for the 'this-device' route.

// Bare side-effect imports register the card elements (DEC-23: rendered
// directly, no registry). Bare so TSC can't tree-shake them away.
import './disk_card.js';
import './system_info_card.js';

import {I18nMixinLit} from '//resources/cr_elements/i18n_mixin_lit.js';
import {CrLitElement, css, html} from '//resources/lit/v3_0/lit.rollup.js';
import type {CSSResultGroup, PropertyValues} from '//resources/lit/v3_0/lit.rollup.js';

import type {CardPacking} from './card_packing.js';
import {columnsThatFit, packCards} from './card_packing.js';
import type {DiskInfo} from './dashboard.mojom-webui.js';
import {diskCardSpan} from './disk_card_model.js';

/**
 * Reserved section states (T6). A section is always in exactly one of these.
 * Only `loading` and `ready` are reachable today; `empty` and `error` are HOOKS
 * for Sprint 005's real weather fetch (there's no failing/absent data source
 * yet) — reserving them now means that work plugs into an existing slot instead
 * of forcing a refactor. Exposed as `data-state` on the section for styling /
 * testing later.
 */
export type SectionState = 'loading'|'ready'|'empty'|'error';

export class ThisDeviceSectionElement extends I18nMixinLit
(CrLitElement) {
  static get is() {
    return 'this-device-section';
  }

  static override get styles(): CSSResultGroup {
    return css`
      * {
        box-sizing: border-box;
      }

      /* The host fills the content column of the shell's body grid, and no
         more: the cards' area scrolls inside it, the page head stays. */
      :host {
        display: block;
        height: 100%;
      }

      .main {
        position: relative;
        height: 100%;
        display: flex;
        flex-direction: column;
        padding: var(--dash-sys-space-5);
      }
      .content {
        flex: 1;
        min-height: 0;
        display: flex;
        flex-direction: column;
        gap: var(--dash-sys-space-4);
      }
      /* Loading state (the signed state 1, Sprint 12): no blur; each card
         waits for its own data. The switch cannot be pressed before the
         saved settings arrive. The status is for screen readers only. */
      .main.busy .content {
        pointer-events: none;
        user-select: none;
      }
      .sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        border: 0;
      }
      .page-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--dash-sys-space-4);
      }
      .page-titles {
        display: flex;
        align-items: baseline;
        gap: 10px;
      }
      .page-title {
        margin: 0;
        font-size: 1.3rem;
        font-weight: 800;
        letter-spacing: -0.01em;
      }
      .status {
        font-size: 0.82rem;
        color: var(--dash-sys-text-dim);
      }
      .pref-inline {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .pref-inline .pl {
        font-size: 0.9rem;
        font-weight: 600;
        color: var(--dash-sys-text-dim);
      }

      /* The width of every card (F23, changed 2026-12-13 on the user's word):
         350 px. It does not grow with the window; the space to the right
         stays empty. It does not shrink either: a page narrower than one card
         cuts the card off, and nothing scrolls sideways (the user, 2026-12-13:
         if that is ever handled, the whole dashboard scrolls, not each card).
         To let the cards share the space later, set --dash-card-max to 1fr:
         nothing else changes. */
      /* The height of every card (F21): the common height, 200 px, the disk
         card with one disk, its title and its key (measured 2026-12-13). It
         may go up later when a new card needs more room, then for all cards.
         A card spans the whole common heights its content needs, as
         packCards() decides. */
      /* Where each card goes (card_packing.ts, the user's rules 2026-12-13):
         the columns that fit, packed from the left; System in the top row;
         Storage on an edge; the columns balanced, none more than one height
         above the shortest. The packing sets --columns and each card's
         grid-column and grid-row. The cards' area is the rest of the section
         below the page head; past that, it scrolls. */
      .cards {
        --dash-card-w: 350px;
        --dash-card-max: var(--dash-card-w);
        --dash-card-min-h: 200px;
        flex: 1;
        min-height: 0;
        overflow-x: hidden;
        overflow-y: auto;
        display: grid;
        grid-template-columns: repeat(
            var(--columns, 1),
            minmax(var(--dash-card-w), var(--dash-card-max)));
        grid-auto-rows: var(--dash-card-min-h);
        align-content: start;
        gap: var(--dash-sys-space-4);
      }
      /* The individual card styles (.card, .card-h, .row, .soon-tag, .note)
         moved to the cards' own files (system_info_card.ts, disk_card.ts).
         The .cards grid above (the section owns the layout) and .hidden-note
         (a section state) stay here. */
      .hidden-note {
        border: 1px dashed var(--dash-sys-border-hairline);
        border-radius: var(--dash-sys-radius-card);
        padding: var(--dash-sys-space-5);
        color: var(--dash-sys-text-dim);
        font-size: 0.9rem;
        line-height: 1.5;
      }

      /* the on/off switch control (also used by the shell's menu; DEC-19
         firewall means each shadow root carries its own copy of shared
         component CSS). */
      .sw {
        width: 46px;
        height: 26px;
        border-radius: 20px;
        background: var(--dash-sys-accent);
        position: relative;
        border: 0;
        padding: 0;
        flex: none;
        cursor: pointer;
      }
      .sw::after {
        content: '';
        position: absolute;
        top: 3px;
        right: 3px;
        width: 20px;
        height: 20px;
        border-radius: 50%;
        background: #fff;
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3);
      }
      .sw.off {
        background: var(--dash-sys-border-hairline);
      }
      .sw.off::after {
        right: auto;
        left: 3px;
      }
      .sw:focus-visible {
        outline: 2px solid var(--dash-sys-accent);
        outline-offset: 2px;
      }
    `;
  }

  static override get properties() {
    return {
      platform: {type: String},
      version: {type: String},
      architecture: {type: String},
      status: {type: String},
      showSystemInfo: {type: Boolean},
      loading: {type: Boolean},
      disks: {type: Array},
      waitingForDisks: {type: Boolean},
      disksFailed: {type: Boolean},
      disksSlow: {type: Boolean},
      packing_: {type: Object, state: true},
    };
  }

  // Data in (from the shell). This element is purely presentational.
  accessor platform: string = '';
  accessor version: string = '';
  accessor architecture: string = '';
  accessor status: string = '';
  accessor showSystemInfo: boolean = true;
  accessor loading: boolean = true;
  // The storage card's data, kept by the shell and passed straight on.
  accessor disks: DiskInfo[]|undefined = undefined;
  accessor waitingForDisks: boolean = false;
  accessor disksFailed: boolean = false;
  accessor disksSlow: boolean = false;
  // Where the cards go (card_packing.ts), and the content height the disk
  // card last reported.
  protected accessor packing_: CardPacking|null = null;
  private diskContentPx_: number = 0;
  // The section's size: its width sets the columns. Not the window's: the
  // rail and the padding take their share first.
  private readonly resizeObserver_ = new ResizeObserver(() => this.pack_());

  override connectedCallback(): void {
    super.connectedCallback();
    this.resizeObserver_.observe(this);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.resizeObserver_.disconnect();
  }

  private onDiskCardContent_(e: CustomEvent<number>): void {
    this.diskContentPx_ = e.detail;
    this.pack_();
  }

  // Packs the cards: System one common height, the disk card the fewest that
  // hold its content (F21). Sets the state only on a change, so a layout pass
  // never starts another.
  private pack_(): void {
    const cards = this.shadowRoot!.querySelector<HTMLElement>('.cards');
    if (!cards) {
      return;
    }
    const style = getComputedStyle(cards);
    const cardPx = parseFloat(style.getPropertyValue('--dash-card-w'));
    const commonPx = parseFloat(style.getPropertyValue('--dash-card-min-h'));
    const gapPx = parseFloat(style.rowGap) || 0;
    if (!(cardPx > 0) || !(commonPx > 0)) {
      return;  // Not styled yet: the next resize or render packs.
    }
    const packing = packCards(
        [
          {id: 'system', heights: 1, pin: 'top'},
          {
            id: 'storage',
            heights:
                diskCardSpan(this.diskContentPx_, commonPx, gapPx, Infinity),
            pin: 'edge',
          },
        ],
        columnsThatFit(cards.clientWidth, cardPx, gapPx));
    if (JSON.stringify(packing) !== JSON.stringify(this.packing_)) {
      this.packing_ = packing;
    }
  }

  // A card's place in the grid, from the packing.
  private place_(id: string): string {
    const card = this.packing_?.cards.find(c => c.id === id);
    return card ? `grid-column: ${card.column + 1}; grid-row: ${
                      card.row + 1} / span ${card.heights}` :
                  '';
  }

  override updated(changed: PropertyValues<this>): void {
    super.updated(changed);
    // The cards appear (the first render, or the switch turned on): pack them
    // for the section's width now.
    if (changed.has('showSystemInfo')) {
      this.pack_();
    }
  }

  // The section's current reserved state. Today it's just loading vs ready
  // (derived from the `loading` prop); `empty`/`error` become reachable when a
  // real data source arrives (Sprint 005). Kept as one getter so that's a
  // one-line change, not a rewrite.
  private get state_(): SectionState {
    return this.loading ? 'loading' : 'ready';
  }

  // Event up: the shell owns the pref, so we just report the user's intent.
  private onToggle_(): void {
    this.dispatchEvent(
        new CustomEvent('toggle-system-info', {bubbles: true, composed: true}));
  }

  private renderSystemCards_() {
    // The section owns the LAYOUT (the .cards grid) and WHICH cards to show;
    // the cards themselves are independent components (DEC-23 — rendered
    // directly, no registry). Data flows in as typed props.
    return html`
      <div class="cards" style="--columns: ${this.packing_?.columns ?? 1}">
        <system-info-card
            style="${this.place_('system')}"
            .platform=${this.platform}
            .version=${this.version}
            .architecture=${this.architecture}></system-info-card>
        <disk-card
            style="${this.place_('storage')}"
            @disk-card-content=${this.onDiskCardContent_}
            .disks=${this.disks}
            .waiting=${this.waitingForDisks}
            .failed=${this.disksFailed}
            .slow=${this.disksSlow}></disk-card>
      </div>
    `;
  }

  override render() {
    return html`
      <main
          class="main ${this.loading ? 'busy' : ''}"
          data-state=${this.state_}
          aria-busy="${this.loading}">
        <div class="content">
          <div class="page-head">
            <div class="page-titles">
              <h2 class="page-title">${this.i18n('navThisDevice')}</h2>
              <span id="status" class="status">${this.status}</span>
            </div>
            <label class="pref-inline">
              <span class="pl">${this.i18n('showSystemInfo')}</span>
              <button
                  class="sw ${this.showSystemInfo ? '' : 'off'}"
                  type="button"
                  role="switch"
                  aria-checked="${this.showSystemInfo}"
                  aria-label="${this.i18n('showSystemInfo')}"
                  @click=${() => this.onToggle_()}></button>
            </label>
          </div>

          ${this.showSystemInfo ? this.renderSystemCards_() : html`
            <div class="hidden-note">${this.i18n('systemInfoHiddenNote')}</div>
          `}
        </div>
        ${
        this.loading ? html`
          <div class="sr-only" role="status" aria-live="polite">${
                           this.i18n('loadingDeviceInfo')}</div>
        ` :
                       ''}
      </main>
    `;
  }
}

customElements.define(ThisDeviceSectionElement.is, ThisDeviceSectionElement);
