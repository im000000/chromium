// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// more-facts-card — a static placeholder card ("More device facts" + a "Later"
// badge), shown greyed-out until a later tutorial fills it with real data.
//
// PATTERN: same Container/Presentational card as system-info-card, but with no
// data props yet — its content is static (localized) text. Styles via
// --dash-sys-* only (DEC-19 firewall). Per DEC-23 the section renders it
// directly (no card registry).

import {I18nMixinLit} from '//resources/cr_elements/i18n_mixin_lit.js';
import {CrLitElement, css, html} from '//resources/lit/v3_0/lit.rollup.js';
import type {CSSResultGroup} from '//resources/lit/v3_0/lit.rollup.js';

export class MoreFactsCardElement extends I18nMixinLit
(CrLitElement) {
  static get is() {
    return 'more-facts-card';
  }

  static override get styles(): CSSResultGroup {
    return css`
      * {
        box-sizing: border-box;
      }

      /* The host IS the card box; greyed (was .card.future). */
      :host {
        display: block;
        background: var(--dash-sys-surface-card);
        border: 1px solid var(--dash-sys-border-hairline);
        border-radius: var(--dash-sys-radius-card);
        padding: var(--dash-sys-space-4) var(--dash-sys-space-5);
        opacity: 0.62;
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
      .soon-tag {
        font-family: ui-monospace, monospace;
        font-size: 0.6rem;
        font-weight: 600;
        color: var(--dash-sys-text-dim);
        border: 1px solid var(--dash-sys-border-hairline);
        border-radius: 5px;
        padding: 1px 6px;
      }
      .note {
        margin: 0;
        color: var(--dash-sys-text-dim);
        font-size: 0.86rem;
        line-height: 1.5;
      }
    `;
  }

  override render() {
    return html`
      <h3 class="card-h">${
        this.i18n('moreDeviceFacts')} <span class="soon-tag">${
        this.i18n('soonBadge')}</span></h3>
      <p class="note">${this.i18n('moreDeviceFactsNote')}</p>
    `;
  }
}

customElements.define(MoreFactsCardElement.is, MoreFactsCardElement);
