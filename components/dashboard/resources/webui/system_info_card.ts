// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// system-info-card — the "This device" system card (OS / architecture / Chrome
// version).
//
// PATTERN: a Container/Presentational card. Per the card firewall (DEC-19) it
// receives its data ONLY as typed props (platform / version / architecture) and
// styles ONLY via --dash-sys-* tokens, which inherit through the shadow seal
// from the shell's :host. It owns no state, no Mojo, and knows nothing about
// the section that renders it — so it's reusable and unit-testable in isolation
// (create it, set props, assert its DOM). Per DEC-23 there is NO card registry;
// the section renders <system-info-card> directly.

import {I18nMixinLit} from '//resources/cr_elements/i18n_mixin_lit.js';
import {CrLitElement, css, html} from '//resources/lit/v3_0/lit.rollup.js';
import type {CSSResultGroup} from '//resources/lit/v3_0/lit.rollup.js';

export class SystemInfoCardElement extends I18nMixinLit
(CrLitElement) {
  static get is() {
    return 'system-info-card';
  }

  static override get styles(): CSSResultGroup {
    return css`
      * {
        box-sizing: border-box;
      }

      /* The host element IS the card box. */
      :host {
        display: block;
        background: var(--dash-sys-surface-card);
        border: 1px solid var(--dash-sys-border-hairline);
        border-radius: var(--dash-sys-radius-card);
        padding: var(--dash-sys-space-4) var(--dash-sys-space-5);
      }
      .card-h {
        margin: 0 0 var(--dash-sys-space-4);
        font-size: 0.74rem;
        letter-spacing: 0.14em;
        text-transform: uppercase;
        color: var(--dash-sys-accent);
        font-weight: 700;
        display: flex;
        align-items: center;
        gap: var(--dash-sys-space-2);
      }
      .row {
        display: flex;
        justify-content: space-between;
        gap: var(--dash-sys-space-4);
        padding: 9px 0;
        border-top: 1px solid var(--dash-sys-border-hairline);
      }
      .row:first-of-type {
        border-top: 0;
      }
      .row .k {
        color: var(--dash-sys-text-dim);
        font-size: 0.92rem;
      }
      .row .v {
        font-weight: 600;
        font-size: 0.92rem;
        font-variant-numeric: tabular-nums;
      }
      /* A card under 300 px wide (a phone): the label on one line, the value
         under it. The query reads the card's inside: 300 px less 2 x 20 px
         padding and 2 x 1 px border. */
      :host {
        container-type: inline-size;
      }
      @container (max-width: 257.98px) {
        .row {
          flex-direction: column;
          gap: 2px;
          padding: 8px 0;
        }
      }
    `;
  }

  static override get properties() {
    return {
      platform: {type: String},
      version: {type: String},
      architecture: {type: String},
    };
  }

  // Data in (from the section). Purely presentational.
  accessor platform: string = '';
  accessor version: string = '';
  accessor architecture: string = '';

  override render() {
    return html`
      <h3 class="card-h">${this.i18n('systemInfoLabel')}</h3>
      <div class="row">
        <span class="k">${this.i18n('platformLabel')}</span>
        <span class="v" id="platform">${this.platform}</span>
      </div>
      <div class="row">
        <span class="k">${this.i18n('architectureLabel')}</span>
        <span class="v" id="architecture">${this.architecture}</span>
      </div>
      <div class="row">
        <span class="k">${this.i18n('versionLabel')}</span>
        <span class="v" id="version">${this.version}</span>
      </div>
    `;
  }
}

customElements.define(SystemInfoCardElement.is, SystemInfoCardElement);
