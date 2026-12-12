// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// dashboard-nav — the left navigation rail.
//
// PATTERN: the "master" list of an App Shell + Master–Detail layout, built as a
// Container/Presentational component. It owns NO application state: the shell
// passes the section list in through the `sections` property (data flows DOWN),
// and this element only renders the rail from it. Living in its own shadow root
// seals its styles off from the rest of the page; it reads the shared design
// tokens (--dash-sys-*), which INHERIT through the shadow boundary from the
// shell's :host (custom properties are the one thing that crosses a shadow
// seal). A `navigate` event and active-item highlighting arrive in T4, when URL
// routing gives them something to do.

import {I18nMixinLit} from '//resources/cr_elements/i18n_mixin_lit.js';
import {CrLitElement, css, html} from '//resources/lit/v3_0/lit.rollup.js';
import type {CSSResultGroup} from '//resources/lit/v3_0/lit.rollup.js';

/**
 * One entry in the left nav. `id` is the (future) URL slug; `soon` marks an
 * inactive placeholder. The shell owns the actual list (NAV_SECTIONS); this is
 * the shape it hands in.
 */
export interface NavSection {
  id: string;
  labelKey: string;
  soon?: boolean;
}

export class DashboardNavElement extends I18nMixinLit
(CrLitElement) {
  static get is() {
    return 'dashboard-nav';
  }

  static override get styles(): CSSResultGroup {
    return css`
      * {
        box-sizing: border-box;
      }

      /* The host element IS the nav rail (a flex column of items). */
      :host {
        display: flex;
        flex-direction: column;
        gap: 2px;
        border-right: 1px solid var(--dash-sys-border-hairline);
        padding: var(--dash-sys-space-4) var(--dash-sys-space-3);
      }
      .nav-item {
        display: flex;
        align-items: center;
        gap: var(--dash-sys-space-2);
        padding: 9px 12px;
        border-radius: var(--dash-sys-radius-control);
        color: var(--dash-sys-text-dim);
        font-size: 0.91rem;
        font-weight: 600;
        text-decoration: none;
        cursor: pointer;
        border: 0;
        background: none;
        width: 100%;
        text-align: left;
        font-family: inherit;
      }
      .nav-item.active {
        background: var(--dash-sys-accent-soft);
        color: var(--dash-sys-accent);
      }
      /* "soon" sections are greyed as a not-ready hint, but still clickable
         (they route to a "coming soon" view). */
      .nav-item.soon {
        opacity: 0.5;
      }

      /* Narrow-screen behavior is owned by the shell (dashboard.ts): below a
         section's tier threshold the shell's .nav-host wraps this element in an
         off-canvas drawer. This element renders the same vertical list either
         way, so it carries no breakpoint of its own (T5). */
    `;
  }

  static override get properties() {
    return {
      sections: {type: Array},
      activeId: {type: String},
    };
  }

  // Data in (from the shell): the section list, and which id is currently
  // active (so we can highlight it). This element owns no routing state.
  accessor sections: NavSection[] = [];
  accessor activeId: string = '';

  // Report the user's choice UP to the shell (which owns routing).
  // composed:true so the event crosses this component's shadow boundary; the id
  // rides in detail.
  private onItemClick_(id: string): void {
    this.dispatchEvent(new CustomEvent(
        'navigate', {detail: id, bubbles: true, composed: true}));
  }

  override connectedCallback(): void {
    super.connectedCallback();
    // This element is the navigation landmark (equivalent to a <nav> element),
    // so expose the role + localized label on the host for assistive tech.
    this.setAttribute('role', 'navigation');
    this.setAttribute('aria-label', this.i18n('navLandmarkLabel'));
  }

  override render() {
    return this.sections.map(section => {
      // Highlight the section the URL says is active (not "whatever isn't
      // soon").
      const active = section.id === this.activeId;
      return html`
        <button
            class="nav-item ${active ? 'active' : ''} ${
          section.soon ? 'soon' : ''}"
            type="button"
            aria-current=${active ? 'page' : 'false'}
            @click=${() => this.onItemClick_(section.id)}>
          <span>${this.i18n(section.labelKey)}</span>
        </button>
      `;
    });
  }
}

customElements.define(DashboardNavElement.is, DashboardNavElement);
