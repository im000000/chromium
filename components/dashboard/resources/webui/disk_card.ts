// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// disk-card — the "Storage" card of the This device page: one row per disk,
// with its free and total space and a bar.
//
// PATTERN: a Container/Presentational card, like system-info-card. It draws
// what it is given (`disks`, `waiting`) and never calls the browser: the shell
// asks and keeps the answer (requirements section 4). The rules it draws by
// are plain functions in disk_card_model.ts. The look is the sprint's signed
// look.md.

import {I18nMixinLit} from '//resources/cr_elements/i18n_mixin_lit.js';
import {loadTimeData} from '//resources/js/load_time_data.js';
import {CrLitElement, css, html, nothing} from '//resources/lit/v3_0/lit.rollup.js';
import type {CSSResultGroup, PropertyValues} from '//resources/lit/v3_0/lit.rollup.js';

import type {DiskInfo} from './dashboard.mojom-webui.js';
import {DISK_SORT_COLUMNS, diskBlockPercent, diskHasBar, diskHasNoLimit, diskHoverPart, diskTotalsDiffer, diskUsedPercent, formatDiskSize, sortDisks} from './disk_card_model.js';
import type {DiskSortColumn} from './disk_card_model.js';
import {DISK_CARD_STATE_VERSION, readDiskCardState, writeDiskCardState} from './disk_card_storage.js';

export class DiskCardElement extends I18nMixinLit
(CrLitElement) {
  static get is() {
    return 'disk-card';
  }

  static override get styles(): CSSResultGroup {
    return css`
      * {
        box-sizing: border-box;
      }

      /* The host element IS the card box, as for system-info-card. */
      :host {
        display: flex;
        /* A grid item: it keeps to the height the section gives it, and the
           rows scroll inside. */
        min-height: 0;
        flex-direction: column;
        background: var(--dash-sys-surface-card);
        border: 1px solid var(--dash-sys-border-hairline);
        border-radius: var(--dash-sys-radius-card);
        padding: var(--dash-sys-space-4) var(--dash-sys-space-5);
        --disk-free: color-mix(
            in srgb, var(--dash-sys-accent) 30%, var(--dash-sys-surface-card));
      }
      .head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--dash-sys-space-2);
        margin: 0 0 var(--dash-sys-space-4);
      }
      .card-h {
        margin: 0;
        font-size: 0.74rem;
        letter-spacing: 0.14em;
        text-transform: uppercase;
        color: var(--dash-sys-accent);
        font-weight: 700;
      }

      .title {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      /* Refreshing: a 12 px spinner before the title, no words on screen. */
      #updating .spinner {
        width: 12px;
        height: 12px;
        border-width: 2px;
      }
      .sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip: rect(0 0 0 0);
        white-space: nowrap;
      }
      /* A failed refresh: an amber "!" before the title; its message only on
         hover, focus or a click. */
      .err-wrap {
        position: relative;
        display: inline-flex;
      }
      #failed-icon {
        width: 16px;
        height: 16px;
        padding: 0;
        border: 0;
        border-radius: 50%;
        background: var(--dash-sys-warning);
        color: var(--dash-sys-surface-card);
        font-size: 0.7rem;
        font-weight: 800;
        line-height: 16px;
        cursor: pointer;
      }
      #failed-icon:focus-visible {
        outline: 2px solid var(--dash-sys-accent);
        outline-offset: 2px;
      }
      #failed-pop {
        position: absolute;
        top: calc(100% + 6px);
        left: 0;
        z-index: 3;
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 6px 10px;
        white-space: nowrap;
        font-size: 0.8rem;
        color: var(--dash-sys-text-strong);
        background: var(--dash-sys-surface-card);
        border: 1px solid var(--dash-sys-border-hairline);
        border-radius: var(--dash-sys-radius-control);
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.14);
      }
      #retry {
        border: 0;
        background: none;
        padding: 0;
        font: inherit;
        font-weight: 700;
        color: var(--dash-sys-accent);
        cursor: pointer;
      }
      #refresh {
        width: 30px;
        height: 30px;
        display: grid;
        place-items: center;
        border: 0;
        border-radius: 50%;
        background: none;
        color: var(--dash-sys-text-dim);
        font-size: 1rem;
        cursor: pointer;
      }
      #refresh:hover {
        background: color-mix(in srgb, var(--dash-sys-text-dim) 12%, transparent);
      }
      #refresh:focus-visible {
        outline: 2px solid var(--dash-sys-accent);
      }
      #refresh:disabled {
        opacity: 0.4;
        cursor: default;
      }

      /* Waiting and messages. */
      .message {
        flex: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 10px;
        color: var(--dash-sys-text-dim);
        font-size: 0.9rem;
      }
      .spinner {
        width: 20px;
        height: 20px;
        border-radius: 50%;
        border: 2px solid var(--dash-sys-border-hairline);
        border-top-color: var(--dash-sys-accent);
        animation: spin 0.8s linear infinite;
      }
      @keyframes spin {
        to {
          transform: rotate(360deg);
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .spinner {
          animation: none;
        }
      }

      /* The table: the column names stay in place, the rows scroll. */
      .table {
        flex: 1 1 auto;
        min-height: 0;
        display: flex;
        flex-direction: column;
      }
      .cols {
        display: flex;
        gap: 14px;
        padding: 0 0 6px;
      }
      .cols [role='columnheader']:first-child {
        flex: 1;
      }
      .cols button {
        padding: 0;
        border: 0;
        background: none;
        font: inherit;
        font-size: 0.7rem;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--dash-sys-text-dim);
        cursor: pointer;
      }
      .cols button.on {
        color: var(--dash-sys-text-strong);
        font-weight: 800;
      }
      .cols button:focus-visible {
        outline: 2px solid var(--dash-sys-accent);
        border-radius: 2px;
      }

      /* A row: the location, the sizes, and the bar under them. */
      .rows {
        flex: 1 1 auto;
        min-height: 0;
        overflow: auto;
      }
      .row {
        position: relative;
        padding: 10px 0;
        border-top: 1px solid var(--dash-sys-border-hairline);
        outline: none;
      }
      .row:first-child {
        border-top: 0;
      }
      .row:focus-visible {
        box-shadow: 0 0 0 2px var(--dash-sys-accent);
        border-radius: 4px;
      }
      /* The location on one line, free and total on the next (the 350 px
         card, 2026-12-13). */
      .top {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
      }
      /* A long location is cut at its start, so its end stays in view. */
      .loc {
        flex: none;
        min-width: 0;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        direction: rtl;
        text-align: left;
        font-family: ui-monospace, monospace;
        font-size: 0.86rem;
      }
      .loc bdi {
        direction: ltr;
        unicode-bidi: isolate;
      }
      .row[data-profile] .loc {
        font-weight: 800;
      }
      .sizes {
        flex: none;
        font-size: 0.8rem;
        color: var(--dash-sys-text-dim);
        font-variant-numeric: tabular-nums;
      }
      .sizes.none {
        font-style: italic;
      }

      /* The bar: a block on the shared scale, then a thin line to the end. */
      .bar {
        position: relative;
        height: 10px;
        margin-top: 7px;
      }
      .bar::before {
        content: '';
        position: absolute;
        inset: 4px 0 auto;
        height: 2px;
        background: var(--dash-sys-border-hairline);
      }
      .block {
        position: absolute;
        inset: 0 auto 0 0;
        display: flex;
        background: var(--disk-free);
      }
      .used {
        height: 100%;
        background: var(--dash-sys-accent);
      }

      /* The strip: on hover or focus, over the row's bar, the disk alone at
         full length. */
      .strip {
        position: absolute;
        inset: auto -4px 4px;
        height: 24px;
        padding: 3px;
        display: flex;
        background: var(--dash-sys-surface-card);
        border: 1px solid var(--dash-sys-border-hairline);
        border-radius: 6px;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.14);
        z-index: 2;
      }
      .strip .whole {
        position: relative;
        flex: 1;
        display: flex;
        background: var(--disk-free);
      }
      /* The strip's words: the larger part in its middle, the total at the
         right end. */
      .strip .part,
      .strip .tot {
        position: absolute;
        top: 0;
        bottom: 0;
        display: flex;
        align-items: center;
        font-size: 0.72rem;
        font-weight: 600;
        white-space: nowrap;
        color: var(--dash-sys-text-strong);
      }
      .strip .part {
        justify-content: center;
      }
      .strip .tot {
        right: 6px;
      }
      .strip .on-used {
        color: var(--dash-sys-surface-card);
      }

      /* The key at the bottom. */
      .foot {
        margin-top: var(--dash-sys-space-2);
        padding-top: 8px;
        border-top: 1px solid var(--dash-sys-border-hairline);
        font-size: 0.76rem;
        color: var(--dash-sys-text-dim);
      }
      .legend {
        display: flex;
        flex-wrap: wrap;
        gap: 12px;
        font-size: 0.72rem;
      }
      .legend span {
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .swatch {
        width: 14px;
        height: 8px;
      }
      .swatch.line {
        height: 2px;
        background: var(--dash-sys-border-hairline);
      }
      #profile-key {
        margin-top: 6px;
      }
      #profile-key b {
        color: var(--dash-sys-text-strong);
        font-weight: 800;
      }
    `;
  }

  static override get properties() {
    return {
      disks: {type: Array},
      waiting: {type: Boolean},
      failed: {type: Boolean},
      slow: {type: Boolean},
      failedOpen_: {type: Boolean, state: true},
      sortColumn_: {type: String, state: true},
      sortAscending_: {type: Boolean, state: true},
      activeRow_: {type: String, state: true},
    };
  }

  // Data in (from the section). Missing until the first answer; an empty
  // list is an answer.
  accessor disks: DiskInfo[]|undefined = undefined;
  // True while a getDisks call is out.
  accessor waiting: boolean = false;
  // True when the last call was rejected.
  accessor failed: boolean = false;
  // True once a call has been out for a second: the refresh spinner.
  accessor slow: boolean = false;
  // True while the amber icon's message is open: on hover, focus or a click.
  protected accessor failedOpen_: boolean = false;
  // The location of the row under the pointer or with the focus: its strip
  // is drawn. Empty for none.
  protected accessor activeRow_: string = '';
  // The sort (F15, F17): read from storage when the card is put on the page,
  // written on every click.
  protected accessor sortColumn_: DiskSortColumn = 'location';
  protected accessor sortAscending_: boolean = true;

  // Watches the card and its rows, to tell the section how tall the card
  // would be with every row in view (F21).
  private resizeObserver_: ResizeObserver|null = null;
  // The height last told to the section; the same height is not told twice.
  private reportedPx_: number = -1;

  override connectedCallback(): void {
    super.connectedCallback();
    const saved = readDiskCardState();
    this.sortColumn_ = saved.diskSortColumn;
    this.sortAscending_ = saved.diskSortAscending;
    // The report waits for the next frame: the section's answer resizes this
    // card, and a resize inside the observer's own callback is a loop.
    this.resizeObserver_ = new ResizeObserver(
        () => requestAnimationFrame(() => this.reportHeight_()));
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.resizeObserver_?.disconnect();
    this.resizeObserver_ = null;
  }

  override updated(changed: PropertyValues<this>): void {
    super.updated(changed);
    // The rows' box is new after a change of state, so it is watched again.
    if (this.resizeObserver_) {
      this.resizeObserver_.disconnect();
      this.resizeObserver_.observe(this);
      const rowsIn = this.shadowRoot!.querySelector('.rows-in');
      if (rowsIn) {
        this.resizeObserver_.observe(rowsIn);
      }
    }
  }

  // The card's height with every row in view: its own height, less the rows'
  // visible box, plus the rows' full height. The section turns it into a
  // number of common heights.
  private reportHeight_(): void {
    const rows = this.shadowRoot!.querySelector<HTMLElement>('.rows');
    const rowsIn = this.shadowRoot!.querySelector<HTMLElement>('.rows-in');
    const contentPx = rows && rowsIn ?
        this.offsetHeight - rows.clientHeight + rowsIn.offsetHeight :
        0;
    if (contentPx === this.reportedPx_) {
      return;
    }
    this.reportedPx_ = contentPx;
    this.dispatchEvent(new CustomEvent(
        'disk-card-content',
        {bubbles: true, composed: true, detail: contentPx}));
  }

  // A first click on a column sorts it going up; a second, going down.
  private onColumnClick_(column: DiskSortColumn): void {
    this.sortAscending_ =
        column === this.sortColumn_ ? !this.sortAscending_ : true;
    this.sortColumn_ = column;
    writeDiskCardState({
      version: DISK_CARD_STATE_VERSION,
      diskSortColumn: this.sortColumn_,
      diskSortAscending: this.sortAscending_,
    });
  }

  private columnName_(column: DiskSortColumn): string {
    switch (column) {
      case 'location':
        return this.i18n('diskColumnLocation');
      case 'free':
        return this.i18n('diskColumnFree');
      case 'total':
        return this.i18n('diskColumnTotal');
    }
  }

  // The column names, as buttons in column headers. aria-sort is on the
  // sorted column only; the arrow is for the eye.
  private renderColumns_() {
    return html`
      <div class="cols" role="row">
        ${DISK_SORT_COLUMNS.map(column => {
      const on = column === this.sortColumn_;
      const way = this.sortAscending_ ? 'ascending' : 'descending';
      return html`
            <span role="columnheader" data-column="${column}"
                aria-sort=${on ? way : nothing}>
              <button type="button" class="${on ? 'on' : ''}"
                  @click=${() => this.onColumnClick_(column)}>${
          this.columnName_(column)}<span aria-hidden="true">${
          on ? (this.sortAscending_ ? ' ↑' : ' ↓') : ''}</span></button>
            </span>`;
    })}
      </div>`;
  }

  private renderBar_(disk: DiskInfo) {
    const block = diskBlockPercent(disk, this.disks!);
    const used = diskUsedPercent(disk);
    return html`
      <div class="bar" data-block="${block}" data-used="${used}"
          aria-hidden="true">
        <span class="block" style="width: ${block}%">
          <span class="used" style="width: ${used}%"></span>
        </span>
      </div>`;
  }

  // The strip (F20): the disk alone at full length. It labels the larger part
  // in that part's middle (a tie goes to free) and the total at the right end.
  // Hidden from screen readers: the row's sizes say the same.
  private renderStrip_(disk: DiskInfo) {
    const used = diskUsedPercent(disk);
    const {part, bytes} = diskHoverPart(disk.space!);
    const size = formatDiskSize(bytes);
    // The free part's label keeps clear of the total at the right end.
    const label = part === 'used' ?
        html`<span class="part on-used" style="left: 0; right: ${100 - used}%"
            >${this.i18n('diskPartUsed', size)}</span>` :
        html`<span class="part" style="left: ${used}%; right: 5.5em"
            >${this.i18n('diskPartFree', size)}</span>`;
    // Over a thin free part, the total sits on the used colour.
    const totalOnUsed = used > 80;
    return html`
      <div class="strip" aria-hidden="true">
        <span class="whole">
          <span class="used" style="width: ${used}%"></span>
          ${label}
          <span class="tot ${totalOnUsed ? 'on-used' : ''}">${
        formatDiskSize(disk.space!.totalBytes)}</span>
        </span>
      </div>`;
  }

  private renderRow_(disk: DiskInfo) {
    const hasBar = diskHasBar(disk);
    const sizes = disk.space === null ?
        html`<span class="sizes none" role="cell">${
            this.i18n('diskUnknown')}</span>` :
        diskHasNoLimit(disk) ?
        html`<span class="sizes none" role="cell">${
            this.i18n('diskNoLimit')}</span>` :
        html`<span class="sizes" role="cell">${
            this.i18n(
                'diskFreeOfTotal', formatDiskSize(disk.space.availableBytes),
                formatDiskSize(disk.space.totalBytes))}</span>`;
    return html`
      <div class="row" role="row" tabindex="0"
          data-location="${disk.location}"
          ?data-profile=${disk.isProfileDisk}
          @mouseenter=${() => this.activeRow_ = disk.location}
          @mouseleave=${() => this.activeRow_ = ''}
          @focus=${() => this.activeRow_ = disk.location}
          @blur=${() => this.activeRow_ = ''}>
        <div class="top">
          <span class="loc" role="cell" title="${disk.location}"><bdi>${
        disk.location}</bdi></span>
          ${sizes}
        </div>
        ${hasBar ? this.renderBar_(disk) : nothing}
        ${
        hasBar && this.activeRow_ === disk.location ? this.renderStrip_(disk) :
                                                      nothing}
      </div>`;
  }

  // "Bold: the device your profile is on", with only the word for bold drawn
  // in bold. The sentence comes whole from the catalog, so a translation may
  // put that word anywhere in it.
  private renderProfileKey_() {
    const [before, after] =
        loadTimeData.getString('diskKeyProfile').split('$1');
    return html`<div id="profile-key">${before}<b>${
        this.i18n('diskKeyBold')}</b>${after}</div>`;
  }

  private renderFoot_(disks: DiskInfo[]) {
    return html`
      <div class="foot">
        <div class="legend">
          <span id="key-used"><i class="swatch"
              style="background: var(--dash-sys-accent)"></i>${
        this.i18n('diskKeyUsed')}</span>
          <span id="key-free"><i class="swatch"
              style="background: var(--disk-free)"></i>${
        this.i18n('diskKeyFree')}</span>
          ${
        diskTotalsDiffer(disks) ? html`
          <span id="key-line"><i class="swatch line"></i>${
                                      this.i18n('diskKeyLargest')}</span>` :
                                  nothing}
        </div>
        ${disks.some(d => d.isProfileDisk) ? this.renderProfileKey_() : nothing}
      </div>`;
  }

  private renderBody_() {
    if (this.disks === undefined) {
      if (this.waiting) {
        return html`
          <div id="scanning" class="message" role="status">
            <span class="spinner" aria-hidden="true"></span>
            ${this.i18n('diskScanning')}
          </div>`;
      }
      return this.failed ? html`<div id="unable" class="message">${
                               this.i18n('diskUnableToLoad')}</div>` :
                           nothing;
    }
    if (this.disks.length === 0) {
      return html`<div id="none" class="message">${
          this.i18n('diskNoDevices')}</div>`;
    }
    const rows = sortDisks(this.disks, this.sortColumn_, this.sortAscending_);
    return html`
      <div class="table" role="table" aria-label="${
        this.i18n('diskCardTitle')}">
        ${this.disks.length >= 2 ? this.renderColumns_() : nothing}
        <div class="rows" role="rowgroup">
          <div class="rows-in">${rows.map(d => this.renderRow_(d))}</div>
        </div>
      </div>
      ${this.renderFoot_(this.disks)}`;
  }

  // Refresh: the shell makes the call. Disabled while a call is out.
  private onRefresh_(): void {
    this.dispatchEvent(
        new CustomEvent('refresh-disks', {bubbles: true, composed: true}));
  }

  // The refresh spinner (F6): only while rows are shown and the call has been
  // out for a second. Spoken as "Updating".
  private renderUpdating_() {
    if (!this.waiting || !this.slow || this.disks === undefined) {
      return nothing;
    }
    return html`
      <span id="updating" role="status">
        <span class="spinner" aria-hidden="true"></span>
        <span class="sr-only">${this.i18n('diskUpdating')}</span>
      </span>`;
  }

  // A failed refresh with rows shown (F22): the amber icon, and its message
  // with Retry while it is open.
  private renderFailed_() {
    if (!this.failed || this.waiting || this.disks === undefined) {
      return nothing;
    }
    return html`
      <span class="err-wrap"
          @mouseenter=${() => this.failedOpen_ = true}
          @mouseleave=${() => this.failedOpen_ = false}
          @focusin=${() => this.failedOpen_ = true}
          @focusout=${(e: FocusEvent) => {
      if (!(e.currentTarget as HTMLElement)
               .contains(e.relatedTarget as Node | null)) {
        this.failedOpen_ = false;
      }
    }}>
        <button id="failed-icon" type="button"
            aria-label="${this.i18n('diskUnableToLoad')}"
            aria-expanded="${this.failedOpen_}"
            @click=${() => this.failedOpen_ = !this.failedOpen_}>!</button>
        ${
        this.failedOpen_ ? html`
          <span id="failed-pop">
            ${this.i18n('diskUnableToLoad')}
            <button id="retry" type="button"
                @click=${() => this.onRetry_()}>${
                               this.i18n('diskRetry')}</button>
          </span>` :
                           nothing}
      </span>`;
  }

  private onRetry_(): void {
    this.failedOpen_ = false;
    this.onRefresh_();
  }

  override render() {
    return html`
      <div class="head">
        <div class="title">
          ${this.renderUpdating_()}${this.renderFailed_()}
          <h3 class="card-h">${this.i18n('diskCardTitle')}</h3>
        </div>
        ${this.disks === undefined && this.waiting ? nothing : html`
        <button id="refresh" type="button" ?disabled=${this.waiting}
            aria-label="${this.i18n('diskRefresh')}"
            title="${this.i18n('diskRefresh')}"
            @click=${() => this.onRefresh_()}>
          <span aria-hidden="true">↻</span>
        </button>`}
      </div>
      ${this.renderBody_()}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'disk-card': DiskCardElement;
  }
}

customElements.define(DiskCardElement.is, DiskCardElement);
