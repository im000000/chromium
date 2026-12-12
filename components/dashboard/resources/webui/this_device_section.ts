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
import './more_facts_card.js';
import './system_info_card.js';

import {I18nMixinLit} from '//resources/cr_elements/i18n_mixin_lit.js';
import {CrLitElement, css, html} from '//resources/lit/v3_0/lit.rollup.js';
import type {CSSResultGroup} from '//resources/lit/v3_0/lit.rollup.js';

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

      /* The host fills the content column of the shell's body grid. */
      :host {
        display: block;
      }

      .main {
        position: relative;
        padding: var(--dash-sys-space-5);
      }
      .content {
        display: flex;
        flex-direction: column;
        gap: var(--dash-sys-space-4);
      }
      /* Loading state: blur ONLY the content region; the shell (header/nav)
         stays crisp. Interaction is blocked while busy. */
      .main.busy .content {
        filter: blur(3px);
        pointer-events: none;
        user-select: none;
      }
      .loading-overlay {
        position: absolute;
        inset: 0;
        display: grid;
        place-items: center;
        background: color-mix(
            in srgb, var(--dash-sys-surface-page) 55%, transparent);
        z-index: 2;
        /* Anti-flash: stay invisible for 150ms so a fast local Mojo call never
           flashes a spinner; only slow loads ever reveal it. */
        opacity: 0;
        animation: overlay-in 0.2s ease 0.15s both;
      }
      .spinner {
        width: 34px;
        height: 34px;
        border-radius: 50%;
        border: 3px solid var(--dash-sys-border-hairline);
        border-top-color: var(--dash-sys-accent);
        animation: spin 0.8s linear infinite;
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
      @keyframes spin {
        to {
          transform: rotate(360deg);
        }
      }
      @keyframes overlay-in {
        to {
          opacity: 1;
        }
      }
      /* Respect reduced-motion: pulse instead of spin. */
      @media (prefers-reduced-motion: reduce) {
        .spinner {
          animation: pulse 1.2s ease-in-out infinite;
        }
      }
      @keyframes pulse {
        50% {
          opacity: 0.4;
        }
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

      .cards {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: var(--dash-sys-space-4);
      }
      /* The individual card styles (.card, .card-h, .row, .soon-tag, .note)
         moved to system_info_card.ts / more_facts_card.ts. The .cards grid
         above (the section owns the layout) and .hidden-note (a section state)
         stay here. */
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

      /* Content reflow (NOT the rail↔drawer breakpoint — that's the shell's
         tier scale in dashboard.ts). This is a separate, smaller concern: once
         the content pane itself gets narrow, the two card columns stack into
         one. */
      @media (max-width: 520px) {
        .cards {
          grid-template-columns: 1fr;
        }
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
    };
  }

  // Data in (from the shell). This element is purely presentational.
  accessor platform: string = '';
  accessor version: string = '';
  accessor architecture: string = '';
  accessor status: string = '';
  accessor showSystemInfo: boolean = true;
  accessor loading: boolean = true;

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
      <div class="cards">
        <system-info-card
            .platform=${this.platform}
            .version=${this.version}
            .architecture=${this.architecture}></system-info-card>
        <more-facts-card></more-facts-card>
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
          <div class="loading-overlay" role="status" aria-live="polite">
            <div class="spinner"></div>
            <span class="sr-only">${this.i18n('loadingDeviceInfo')}</span>
          </div>
        ` :
                       ''}
      </main>
    `;
  }
}

customElements.define(ThisDeviceSectionElement.is, ThisDeviceSectionElement);
