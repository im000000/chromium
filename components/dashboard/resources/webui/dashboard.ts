// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Side-effect import registers <dashboard-nav>. Kept as a BARE import so TSC
// cannot tree-shake it away — an unused value import would be elided and the
// custom element would never get defined.
import './dashboard_nav.js';
import './this_device_section.js';
import './weather_section.js';

import {I18nMixinLit} from '//resources/cr_elements/i18n_mixin_lit.js';
import {CrLitElement, css, html, nothing} from '//resources/lit/v3_0/lit.rollup.js';
import type {CSSResultGroup, PropertyValues} from '//resources/lit/v3_0/lit.rollup.js';

import {BrowserProxy} from './browser_proxy.js';
import type {DiskInfo, ProviderInfo} from './dashboard.mojom-webui.js';
import type {NavSection} from './dashboard_nav.js';
import {SHOW_REFRESHING_AFTER_MS} from './disk_card_model.js';
import {goToSection, onRouteChange, startRouter} from './router.js';

/**
 * L2 — Layout map. Which sections the left nav shows, in order.
 * Rearranging the dashboard = editing THIS data (see
 * design/dashboard-architecture.html). `soon` items are inactive placeholders
 * until a later tutorial adds their data.
 */
const NAV_SECTIONS: NavSection[] = [
  {id: 'this-device', labelKey: 'navThisDevice'},
  {id: 'devices', labelKey: 'navSignedInDevices', soon: true},
  {id: 'your-data', labelKey: 'navYourData', soon: true},
  {id: 'permissions', labelKey: 'navSitePermissions', soon: true},
  {id: 'weather', labelKey: 'navWeather'},
];

/**
 * Content-driven responsive tiers. Instead of one magic breakpoint, we use a
 * small fixed ladder (like a design system's sm/md/lg). A section names the
 * tier its content wants; the shell reflects the ACTIVE section's tier onto the
 * host as [data-active-size], and the CSS (styles below) collapses the rail
 * into a drawer once the window drops below that tier's threshold — pure CSS,
 * no matchMedia. A section not listed here inherits DEFAULT_TIER.
 *
 * ── Breakpoint scale — SINGLE SOURCE OF TRUTH ─────────────────────────────
 * A media query can't read a --token, so the px are written literally in each
 * @media block (see `styles`); THIS table is the authoritative reference —
 * change a number here AND in the matching @media block, and keep it in sync.
 *
 *   tier       collapses below   what it protects
 *   --------   ---------------   ------------------------------------
 *   compact        600px         one narrow column (phone)
 *   standard       840px         two cards side-by-side (this-device)
 *   wide          1200px         dense / multi-column sections
 * ──────────────────────────────────────────────────────────────────────────
 */
type Tier = 'compact'|'standard'|'wide';
const DEFAULT_TIER: Tier = 'standard';
const SECTION_TIER: Record<string, Tier> = {
  'this-device': 'standard',
};

/**
 * Main dashboard application component — Direction B "Settings" app shell.
 * Header (+ global ⋯ menu) · left nav · the active page's cards.
 * Styling is token-driven so restyles/dark-mode are token swaps, not rule
 * rewrites.
 */
export class DashboardAppElement extends I18nMixinLit
(CrLitElement) {
  static get is() {
    return 'dashboard-app';
  }

  static override get styles(): CSSResultGroup {
    return css`
      /* L3 — Presentation tokens. Components below reference ONLY the semantic
         tokens, so a restyle edits values here and nothing else. */
      :host {
        /* ── REF tier ─────────────────────────────────────────────────
           Raw primitives, named for WHAT they are (a specific teal, a grey).
           Components must NEVER read a --dash-ref-* directly — only the
           --dash-sys-* roles below are allowed to point at them. */
        --dash-ref-teal-600: #217b72;
        --dash-ref-teal-050: #e2f0ee;
        --dash-ref-gray-050: #eef1f5;
        --dash-ref-gray-100: #e0e5ec;
        --dash-ref-white: #ffffff;
        --dash-ref-ink-900: #1b2430;
        --dash-ref-ink-500: #616b78;

        /* ── SYS tier ─────────────────────────────────────────────────
           Semantic roles, named for the JOB they do. This is the ONLY tier
           components may read (the "firewall"). Re-skin = repoint these at
           different --dash-ref-* values; dark theme = redefine these below. */
        --dash-sys-surface-page: var(--dash-ref-gray-050);
        --dash-sys-surface-card: var(--dash-ref-white);
        --dash-sys-border-hairline: var(--dash-ref-gray-100);
        --dash-sys-text-strong: var(--dash-ref-ink-900);
        --dash-sys-text-dim: var(--dash-ref-ink-500);
        --dash-sys-accent: var(--dash-ref-teal-600);
        --dash-sys-accent-soft: var(--dash-ref-teal-050);
        /* Weather tiles (Sprint 9). The names and values are from the
           sprint's signed look. */
        --dash-sys-warning: #9a5b00;
        --dash-sys-plate: #e2eaed;
        --dash-sys-plate-bar-a: #73aaa6;
        --dash-sys-plate-bar-b: #99a1aa;
        --dash-sys-band-problem: #ebdecc;
        --dash-sys-band-unavailable: #dfe1e4;
        --dash-sys-band-leaving: var(--dash-sys-warning);
        --dash-sys-radius-card: 14px;
        --dash-sys-radius-control: 10px;
        --dash-sys-space-2: 8px;
        --dash-sys-space-3: 12px;
        --dash-sys-space-4: 16px;
        --dash-sys-space-5: 20px;
        --dash-sys-font-ui: 'Public Sans', system-ui, sans-serif;

        /* A full-viewport shell: fixed header on top, the body fills the rest
           and scrolls internally (DEC-17), so the header never scrolls away. */
        display: flex;
        flex-direction: column;
        height: 100vh;
        background: var(--dash-sys-surface-page);
        color: var(--dash-sys-text-strong);
        font-family: var(--dash-sys-font-ui);
        /* Chrome draws its own parts (scroll bars, form controls) in this
           scheme; the dark skin below sets dark. */
        color-scheme: light;
      }

      /* Dark skin — redefine ONLY the semantic tokens. The ⋯ menu's Dark mode
         toggle sets [data-theme="dark"] on the host.
         Later, to follow Chrome automatically, add:
           @media (prefers-color-scheme: dark) {
             :host(:not([data-theme="light"])) { ...same... }
           } */
      :host([data-theme='dark']) {
        color-scheme: dark;
        --dash-sys-surface-page: #0f1216;
        --dash-sys-surface-card: #171b21;
        --dash-sys-border-hairline: #242a32;
        --dash-sys-text-strong: #e6e9ee;
        --dash-sys-text-dim: #8b93a0;
        --dash-sys-accent: #5bb8ab;
        --dash-sys-accent-soft: #16302c;
        --dash-sys-warning: #e0a64a;
        --dash-sys-plate: #060909;
        --dash-sys-plate-bar-a: #2e5653;
        --dash-sys-plate-bar-b: #4b5058;
        --dash-sys-band-problem: #353027;
        --dash-sys-band-unavailable: #2c3138;
      }

      * {
        box-sizing: border-box;
      }

      /* header */
      .topbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--dash-sys-space-4);
        padding: var(--dash-sys-space-3) var(--dash-sys-space-5);
        background: var(--dash-sys-surface-card);
        border-bottom: 1px solid var(--dash-sys-border-hairline);
        position: relative;
        flex: none;   /* fixed header: never scrolls with the body (DEC-17) */
      }
      /* Groups the (narrow-only) hamburger with the brand at the left end, so
         the topbar's space-between still pushes the ⋯ menu to the right. */
      .topbar-left {
        display: flex;
        align-items: center;
        gap: var(--dash-sys-space-3);
      }
      /* Narrow-screen menu button. Deliberately hand-rolled to match the ⋯
         (.ov) control (no cr-icon-button/iconset dependency). Hidden by default
         so the wide look is unchanged (D-5); a tier's @media block below shows
         it once the rail has collapsed into the drawer. */
      .hamburger {
        width: 36px;
        height: 36px;
        border-radius: var(--dash-sys-radius-control);
        border: 1px solid var(--dash-sys-border-hairline);
        background: var(--dash-sys-surface-card);
        color: var(--dash-sys-text-dim);
        font-size: 1.15rem;
        line-height: 1;
        cursor: pointer;
        display: none;
        align-items: center;
        justify-content: center;
      }
      .hamburger:focus-visible {
        outline: 2px solid var(--dash-sys-accent);
        outline-offset: 2px;
      }
      .brand-container {
        display: flex;
        /* Dashboard on top, subtitle stacked underneath. */
        flex-direction: column;
      }
      .brand {
        margin: 0;
        font-size: 1.05rem;
        font-weight: 800;
        letter-spacing: -0.01em;
      }
      .last-visited {
        font-size: 0.7rem;
        color: var(--dash-sys-text-dim);
      }
      .ov {
        width: 36px;
        height: 36px;
        border-radius: var(--dash-sys-radius-control);
        border: 1px solid var(--dash-sys-border-hairline);
        background: var(--dash-sys-surface-card);
        color: var(--dash-sys-text-dim);
        font-size: 1.2rem;
        line-height: 1;
        cursor: pointer;
      }
      .ov[aria-expanded='true'] {
        border-color: var(--dash-sys-accent);
        color: var(--dash-sys-accent);
      }
      .ov:focus-visible {
        outline: 2px solid var(--dash-sys-accent);
        outline-offset: 2px;
      }
      .menu {
        position: absolute;
        top: 52px;
        right: var(--dash-sys-space-5);
        width: 264px;
        background: var(--dash-sys-surface-card);
        border: 1px solid var(--dash-sys-border-hairline);
        border-radius: 12px;
        padding: 6px;
        z-index: 6;
        box-shadow: 0 14px 34px -14px rgba(0, 0, 0, 0.4);
      }
      .mhead {
        font-size: 0.68rem;
        letter-spacing: 0.12em;
        text-transform: uppercase;
        color: var(--dash-sys-text-dim);
        font-weight: 700;
        padding: 9px 10px 5px;
      }
      .mrow {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--dash-sys-space-3);
        padding: 10px;
      }
      .mrow .ml {
        font-size: 0.92rem;
        font-weight: 600;
      }
      .mrow .ml small {
        display: block;
        color: var(--dash-sys-text-dim);
        font-weight: 400;
        font-size: 0.78rem;
        margin-top: 2px;
      }

      /* body = nav + content. Fills the space under the fixed header; the two
         panes scroll independently (DEC-17) so the header stays put. */
      .body {
        display: grid;
        grid-template-columns: 206px 1fr;
        flex: 1;
        min-height: 0;      /* let the grid children scroll, not overflow */
        overflow: hidden;
      }
      /* Wraps <dashboard-nav>. Wide: it IS the rail (the 206px grid column),
         scrolling on its own. Narrow (a tier's @media block below): it becomes
         an off-canvas drawer that slides in when .open. */
      .nav-host {
        overflow-y: auto;
      }
      /* The routed section/placeholder scrolls independently of the rail. */
      .content-pane {
        overflow-y: auto;
        min-width: 0;
      }
      /* The content pane is the skip link's focus target (tabindex=-1 in the
         markup): a script-focus destination, not a normal tab stop, so hide its
         focus ring. */
      .content-pane:focus {
        outline: none;
      }
      /* Skip link (a11y): the FIRST focusable element, parked off-screen until
         it's focused, then it appears at the top-left. Lets keyboard users jump
         past the nav straight to the content instead of tabbing through it
         every visit. */
      .skip-link {
        position: absolute;
        left: -9999px;
        top: 0;
        z-index: 30;
        margin: var(--dash-sys-space-2);
        padding: var(--dash-sys-space-2) var(--dash-sys-space-3);
        border: 1px solid var(--dash-sys-border-hairline);
        border-radius: var(--dash-sys-radius-control);
        background: var(--dash-sys-surface-card);
        color: var(--dash-sys-text-strong);
        font: inherit;
        font-weight: 600;
        cursor: pointer;
      }
      .skip-link:focus {
        left: 0;
      }
      /* Dim backdrop behind the open drawer; clicking it closes the drawer.
         Only in the DOM while the drawer is open. */
      .scrim {
        position: fixed;
        inset: 0;
        z-index: 15;
        background: rgba(0, 0, 0, 0.4);
      }
      /* .nav / .nav-item styles now live in dashboard_nav.ts (its own shadow
         root). */
      /* The section's content styles (.main, .cards, .page-head, the loading
         overlay, and the section's own .sw copy) moved to
         this_device_section.ts. The shell keeps its own .sw below for the ⋯
         menu's dark-mode toggle. */

      /* Placeholder shown for a "coming soon" section or an unknown route. */
      .placeholder {
        padding: var(--dash-sys-space-5);
        color: var(--dash-sys-text-dim);
        font-size: 0.95rem;
      }

      /* the on/off switch control */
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

      /* ── Responsive tier scale ────────────────────────────────────────────
         One @media block per tier, each gated by [data-active-size] so only the
         ACTIVE section's threshold applies. Below it: the grid collapses to one
         column, the rail becomes an off-canvas drawer (position:fixed, slides
         in on .open), and the hamburger appears. The rule bodies are identical
         by design — only the width differs per tier.

         Breakpoint scale (authoritative copy in the SECTION_TIER doc comment).
         Thresholds are literal px because a media query can't read a --token:
           tier       collapses below   what it protects
           compact        600px         one narrow column (phone)
           standard       840px         two cards side-by-side (this-device)
           wide          1200px         dense / multi-column sections */
      @media (max-width: 599.98px) {
        :host([data-active-size='compact']) .body {
          grid-template-columns: 1fr;
        }
        :host([data-active-size='compact']) .hamburger {
          display: inline-flex;
        }
        :host([data-active-size='compact']) .nav-host {
          position: fixed;
          top: 0;
          bottom: 0;
          left: 0;
          width: 240px;
          z-index: 20;
          background: var(--dash-sys-surface-card);
          border-right: 1px solid var(--dash-sys-border-hairline);
          transform: translateX(-100%);
          transition: transform 0.2s ease;
        }
        :host([data-active-size='compact']) .nav-host.open {
          transform: none;
        }
      }
      @media (max-width: 839.98px) {
        :host([data-active-size='standard']) .body {
          grid-template-columns: 1fr;
        }
        :host([data-active-size='standard']) .hamburger {
          display: inline-flex;
        }
        :host([data-active-size='standard']) .nav-host {
          position: fixed;
          top: 0;
          bottom: 0;
          left: 0;
          width: 240px;
          z-index: 20;
          background: var(--dash-sys-surface-card);
          border-right: 1px solid var(--dash-sys-border-hairline);
          transform: translateX(-100%);
          transition: transform 0.2s ease;
        }
        :host([data-active-size='standard']) .nav-host.open {
          transform: none;
        }
      }
      @media (max-width: 1199.98px) {
        :host([data-active-size='wide']) .body {
          grid-template-columns: 1fr;
        }
        :host([data-active-size='wide']) .hamburger {
          display: inline-flex;
        }
        :host([data-active-size='wide']) .nav-host {
          position: fixed;
          top: 0;
          bottom: 0;
          left: 0;
          width: 240px;
          z-index: 20;
          background: var(--dash-sys-surface-card);
          border-right: 1px solid var(--dash-sys-border-hairline);
          transform: translateX(-100%);
          transition: transform 0.2s ease;
        }
        :host([data-active-size='wide']) .nav-host.open {
          transform: none;
        }
      }
      /* Respect reduced-motion: the drawer appears without sliding. */
      @media (prefers-reduced-motion: reduce) {
        .nav-host {
          transition: none;
        }
      }
      /* Q25: while the window is actively resizing, don't animate the drawer —
         otherwise dragging across a tier threshold makes the rail slide. The
         [data-resizing] flag is set by a debounced resize listener and cleared
         ~150ms after resizing stops, so the click-to-open slide is
         unaffected. */
      :host([data-resizing]) .nav-host {
        transition: none;
      }
    `;
  }

  // Reactive state (state:true = internal, not an attribute).
  static override get properties() {
    return {
      platform_: {type: String, state: true},
      version_: {type: String, state: true},
      architecture_: {type: String, state: true},
      status_: {type: String, state: true},
      showSystemInfo_: {type: Boolean, state: true},
      menuOpen_: {type: Boolean, state: true},
      dark_: {type: Boolean, state: true},
      loading_: {type: Boolean, state: true},
      lastVisited_: {type: String, state: true},
      activeSection_: {type: String, state: true},
      drawerOpen_: {type: Boolean, state: true},
      weatherProviders_: {type: Array, state: true},
      disks_: {type: Array, state: true},
      waitingForDisks_: {type: Boolean, state: true},
      disksFailed_: {type: Boolean, state: true},
      disksSlow_: {type: Boolean, state: true},
    };
  }

  // L1 data (from BrowserProxy) — the values the cards render.
  protected accessor platform_: string = '';
  protected accessor version_: string = '';
  protected accessor architecture_: string = '';
  protected accessor status_: string = '';
  protected accessor lastVisited_: string = '';

  // Weather config (Sprint 6 T3): asked for the first time Weather is shown,
  // then kept for the page's lifetime. The weather section owns the cards and
  // works out the ticked cities from them (Sprint 9).
  protected accessor weatherProviders_: ProviderInfo[] = [];
  private weatherConfigRequested_: boolean = false;

  // The storage card's disks (Sprint 12): missing until the first answer; an
  // empty list is an answer. The shell keeps them so leaving the section and
  // coming back shows them again without a new call.
  protected accessor disks_: DiskInfo[]|undefined = undefined;
  // True while a getDisks call is out.
  protected accessor waitingForDisks_: boolean = false;
  // True when the last call was rejected; false when the next call goes out.
  protected accessor disksFailed_: boolean = false;
  // True once a call has been out for SHOW_REFRESHING_AFTER_MS, until its
  // answer: the card's refresh spinner. No time limit.
  protected accessor disksSlow_: boolean = false;
  private disksSlowTimer_: number|null = null;
  private disksRequested_: boolean = false;

  // Which section the URL says to show (kept in sync by router.ts). Defaults to
  // the first nav section until startRouter() reads the initial URL.
  protected accessor activeSection_: string = 'this-device';

  // UI state.
  protected accessor showSystemInfo_: boolean = true;
  protected accessor menuOpen_: boolean = false;
  // Narrow-screen nav drawer open/closed. Pure UI state (like menuOpen_); the
  // width-driven rail-hide is CSS — this only slides the drawer in/out.
  protected accessor drawerOpen_: boolean = false;
  protected accessor dark_: boolean = false;
  // True until the first data load resolves — drives the loading overlay.
  protected accessor loading_: boolean = true;

  // The element focus was on when the drawer opened (the hamburger), so we can
  // return focus there when it closes — the modal round-trip that keeps a
  // keyboard user oriented. Not reactive (no re-render needed).
  private drawerOpener_: HTMLElement|null = null;

  // Q25: suppress the drawer slide during an active window resize. A debounced
  // resize listener toggles [data-resizing]; the CSS zeroes the transition
  // while it's set. This is NOT a breakpoint decision (CSS still owns that) —
  // only a cosmetic transition guard.
  private resizeTimer_: number = 0;
  private onWindowResize_ = (): void => {
    this.setAttribute('data-resizing', '');
    clearTimeout(this.resizeTimer_);
    this.resizeTimer_ =
        setTimeout(() => this.removeAttribute('data-resizing'), 150);
  };

  override async connectedCallback(): Promise<void> {
    super.connectedCallback();
    window.addEventListener('resize', this.onWindowResize_);

    // Section routing: keep activeSection_ in sync with the URL, then start
    // (startRouter reads the URL we loaded with, so a deep-link to /weather
    // shows Weather on first paint). Client-side only — no server involvement.
    onRouteChange(id => {
      this.activeSection_ = id;
      if (id === 'weather') {
        this.loadWeatherConfig_();
      }
      this.loadDisksIfShown_();
    });
    startRouter();

    // Reflect the tier before first paint so a narrow deep-load doesn't flash
    // the wide rail for a frame (updated() keeps it in sync afterwards).
    this.setAttribute('data-active-size', this.activeTier_);

    this.status_ = this.i18n('statusInitializing');

    const [versionInfo, systemInfo, prefs] = await Promise.all([
      BrowserProxy.getVersion(),
      BrowserProxy.getSystemInfo(),
      BrowserProxy.getDashboardPrefs(),
    ]);
    this.version_ = versionInfo.version;
    this.platform_ = systemInfo.os;
    this.architecture_ = systemInfo.architecture;
    this.status_ = this.i18n('statusReady');
    this.loading_ = false;  // data is in — clear the loading overlay.
    this.lastVisited_ = prefs.lastVisited;

    this.showSystemInfo_ = prefs.showSystemInfo;
    this.loadDisksIfShown_();

    // record visit so next time we visit we get last vsited value.
    BrowserProxy.recordVisit();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener('resize', this.onWindowResize_);
    clearTimeout(this.resizeTimer_);
  }

  // At most one request per page load, however often Weather is shown.
  private loadWeatherConfig_(): void {
    if (this.weatherConfigRequested_) {
      return;
    }
    this.weatherConfigRequested_ = true;
    BrowserProxy.getWeatherConfig().then(
        providers => {
          this.weatherProviders_ = providers;
        },
        () => {
          // The list did not arrive. The weather section shows the saved
          // cards as they were saved, and the next showing asks again.
          this.weatherConfigRequested_ = false;
        });
  }

  // Asks for the disks the first time the storage card is shown: the section
  // is "This device", the saved settings have arrived, and "Show system info"
  // is on (F2). `showSystemInfo_` starts as true before the saved setting
  // arrives, so `loading_` is checked first.
  private loadDisksIfShown_(): void {
    if (this.disksRequested_ || this.loading_ || !this.showSystemInfo_ ||
        this.activeSection_ !== 'this-device') {
      return;
    }
    this.disksRequested_ = true;
    this.requestDisks_();
  }

  // Calls getDisks unless a call is out (F6, F7). Refresh and Retry run this.
  // The old rows stay until the answer replaces them all at once. If the call
  // is rejected, the old rows stay too, and the next showing or Refresh asks
  // again.
  protected requestDisks_(): void {
    if (this.waitingForDisks_) {
      return;
    }
    this.waitingForDisks_ = true;
    this.disksFailed_ = false;
    this.disksSlowTimer_ = setTimeout(() => {
      this.disksSlow_ = true;
    }, SHOW_REFRESHING_AFTER_MS);
    const answered = () => {
      clearTimeout(this.disksSlowTimer_!);
      this.disksSlowTimer_ = null;
      this.disksSlow_ = false;
      this.waitingForDisks_ = false;
    };
    BrowserProxy.getDisks().then(
        disks => {
          answered();
          this.disks_ = disks;
        },
        () => {
          answered();
          this.disksFailed_ = true;
          this.disksRequested_ = this.disks_ !== undefined;
        });
  }

  protected toggleSystemInfo_(): void {
    this.showSystemInfo_ = !this.showSystemInfo_;
    this.loadDisksIfShown_();

    BrowserProxy.setShowSystemInfo(this.showSystemInfo_);
  }

  protected toggleTheme_(): void {
    this.dark_ = !this.dark_;
    this.setAttribute('data-theme', this.dark_ ? 'dark' : 'light');
  }

  protected toggleMenu_(): void {
    this.menuOpen_ = !this.menuOpen_;
  }

  protected toggleDrawer_(): void {
    // Capture the opener (the hamburger) BEFORE the background goes inert —
    // inerting the topbar blurs it, so activeElement wouldn't still be it by
    // the time updated() restores focus on close.
    if (!this.drawerOpen_) {
      this.drawerOpener_ = this.shadowRoot!.activeElement as HTMLElement | null;
    }
    this.drawerOpen_ = !this.drawerOpen_;
  }

  protected closeDrawer_(): void {
    this.drawerOpen_ = false;
  }

  // Skip link: jump focus past the nav to the content region. The content pane
  // is tabindex="-1" so it can take programmatic focus; the next Tab then
  // continues from inside the content.
  protected skipToContent_(): void {
    this.shadowRoot!.querySelector<HTMLElement>('.content-pane')?.focus();
  }

  // Keyboard handling for the OPEN modal drawer: Escape closes it (TP-11), and
  // Tab / Shift+Tab wrap within it so focus can't reach the covered page behind
  // the scrim (TP-13). The nav buttons live in <dashboard-nav>'s shadow root,
  // but keyboard events are `composed`, so they bubble up to this handler.
  protected onNavHostKeydown_(e: KeyboardEvent): void {
    if (!this.drawerOpen_) {
      return;
    }
    if (e.key === 'Escape') {
      this.closeDrawer_();
      return;
    }
    if (e.key !== 'Tab') {
      return;
    }
    const nav = this.shadowRoot!.querySelector('dashboard-nav');
    const items = Array.from(
        nav?.shadowRoot?.querySelectorAll<HTMLElement>('.nav-item') ?? []);
    if (items.length === 0) {
      return;
    }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = nav!.shadowRoot!.activeElement;
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  // A nav item was clicked — tell the router to navigate. It updates the URL
  // and, via onRouteChange, our activeSection_ (which re-renders). Also close
  // the drawer, since on a narrow screen the user just made their choice.
  protected onNavigate_(id: string): void {
    goToSection(id);
    this.drawerOpen_ = false;
  }

  // Which breakpoint tier the active section wants (DEFAULT_TIER if unlisted).
  private get activeTier_(): Tier {
    return SECTION_TIER[this.activeSection_] ?? DEFAULT_TIER;
  }

  // Reflect the active section's tier onto the host so the CSS above can pick
  // the matching collapse threshold. Cheap + idempotent; data-active-size is
  // not a reactive attribute, so setting it here doesn't trigger another
  // update.
  override updated(changedProperties: PropertyValues<this>): void {
    super.updated(changedProperties);
    this.setAttribute('data-active-size', this.activeTier_);

    // Modal drawer focus round-trip: on open, move focus INTO the drawer (its
    // first nav item); on close, return it to whatever opened it (the
    // hamburger). The initial render has drawerOpen_ === false and no opener,
    // so it's a harmless no-op.
    if ((changedProperties as Map<PropertyKey, unknown>).has('drawerOpen_')) {
      if (this.drawerOpen_) {
        const nav = this.shadowRoot!.querySelector('dashboard-nav');
        nav?.shadowRoot?.querySelector<HTMLElement>('.nav-item')?.focus();
      } else {
        this.drawerOpener_?.focus();
        this.drawerOpener_ = null;
      }
    }
  }

  private get lastVisitedDisplay_(): string {
    return this.lastVisited_ ?
        this.i18n(
            'lastVisitedAt', new Date(this.lastVisited_).toLocaleString()) :
        this.i18n('firstVisit');
  }

  private renderMenu_() {
    return html`
      <div class="menu" role="menu">
        <div class="mhead">${this.i18n('settingsMenuHeading')}</div>
        <div class="mrow">
          <span class="ml">${this.i18n('darkMode')}<small>${
        this.i18n('darkModeDescription')}</small></span>
          <button
              class="sw ${this.dark_ ? '' : 'off'}"
              type="button"
              role="switch"
              aria-checked="${this.dark_}"
              aria-label="${this.i18n('darkMode')}"
              @click=${() => this.toggleTheme_()}></button>
        </div>
      </div>
    `;
  }

  // Map the active section id -> what to mount. NAV_SECTIONS is the list of
  // valid ids (our section "registry"): the real section for 'this-device', a
  // "coming soon" placeholder for a known-but-unbuilt section, and a generic
  // "not found" message for an unknown id (a typo'd URL) — never a blank page.
  private renderActiveSection_() {
    const known = NAV_SECTIONS.some(s => s.id === this.activeSection_);
    if (!known) {
      return html`<div class="placeholder">${
          this.i18n('sectionNotFound')}</div>`;
    }
    if (this.activeSection_ === 'this-device') {
      return html`
        <this-device-section
            .platform=${this.platform_}
            .version=${this.version_}
            .architecture=${this.architecture_}
            .status=${this.status_}
            .showSystemInfo=${this.showSystemInfo_}
            .loading=${this.loading_}
            .disks=${this.disks_}
            .waitingForDisks=${this.waitingForDisks_}
            .disksFailed=${this.disksFailed_}
            .disksSlow=${this.disksSlow_}
            @toggle-system-info=${() => this.toggleSystemInfo_()}
            @refresh-disks=${() => this.requestDisks_()}>
        </this-device-section>`;
    }
    if (this.activeSection_ === 'weather') {
      // The Weather page: its own section component, mounted for the /weather
      // route (T7). The shell hands it the browser's list; the section owns
      // the cards.
      return html`
        <weather-section .providers=${this.weatherProviders_}>
        </weather-section>`;
    }
    return html`<div class="placeholder">${this.i18n('comingSoon')}</div>`;
  }

  override render() {
    return html`
      <button
          class="skip-link"
          type="button"
          @click=${() => this.skipToContent_()}>${
        this.i18n('skipToContent')}</button>
      <div class="topbar" ?inert=${this.drawerOpen_}>
        <div class="topbar-left">
          <button
              class="hamburger"
              type="button"
              aria-label="${this.i18n('openNavigation')}"
              aria-controls="nav"
              aria-expanded="${this.drawerOpen_}"
              @click=${() => this.toggleDrawer_()}>☰</button>
          <div class="brand-container">
            <h1 class="brand" id="brand">${this.i18n('dashboardTitle')}</h1>
            <div data-testid="last-visited" class="last-visited">${
        this.lastVisitedDisplay_}</div>
          </div>
        </div>
        <button
            class="ov"
            type="button"
            aria-label="${this.i18n('settingsButtonLabel')}"
            aria-haspopup="menu"
            aria-expanded="${this.menuOpen_}"
            @click=${() => this.toggleMenu_()}>⋯</button>
        ${this.menuOpen_ ? this.renderMenu_() : ''}
      </div>

      <div class="body">
        <div
            class="nav-host ${this.drawerOpen_ ? 'open' : ''}"
            id="nav"
            role=${this.drawerOpen_ ? 'dialog' : nothing}
            aria-modal=${this.drawerOpen_ ? 'true' : nothing}
            aria-label=${
        this.drawerOpen_ ? this.i18n('navLandmarkLabel') : nothing}
            @keydown=${(e: KeyboardEvent) => this.onNavHostKeydown_(e)}>
          <dashboard-nav
              .sections=${NAV_SECTIONS}
              .activeId=${this.activeSection_}
              @navigate=${
        (e: CustomEvent<string>) => this.onNavigate_(e.detail)}>
          </dashboard-nav>
        </div>

        <div
            class="content-pane"
            tabindex="-1"
            ?inert=${this.drawerOpen_}>${this.renderActiveSection_()}</div>
      </div>
      ${
        this.drawerOpen_ ? html`
        <div class="scrim" @click=${() => this.closeDrawer_()}></div>
      ` :
                           ''}
    `;
  }
}

// Register the custom element
customElements.define(DashboardAppElement.is, DashboardAppElement);
