// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// router.ts — client-side section routing for chrome://dashboard.
//
// The URL is the SINGLE SOURCE OF TRUTH for "which section is showing." This
// module only reads/writes the URL and announces changes; it does NOT decide
// which ids are valid — the shell does that (known id -> show it, unknown ->
// "not found"). There is no server involvement: the WebUIDataSource already
// serves the shell for any sub-path, so all routing is client-side (the browser
// History API).

// The section id shown for "/" (matches NAV_SECTIONS[0].id in dashboard.ts).
const DEFAULT_SECTION = 'this-device';

// The shell's "the route changed" callback. A no-op until the shell registers
// one via onRouteChange(), so the module is safe to call before wiring.
let routeChangeCallback: (id: string) => void = () => {};

/**
 * Read the current URL and return the section id.
 * "/weather" -> "weather";  "/" (or empty) -> DEFAULT_SECTION.
 */
export function currentSection(): string {
  // location.pathname looks like "/weather"; drop the leading slash.
  const id = location.pathname.replace(/^\//, '');
  return id || DEFAULT_SECTION;
}

/**
 * Navigate to a section: change the URL WITHOUT reloading the page, then tell
 * the shell. pushState is silent (it does NOT fire a popstate event), so we
 * announce the change ourselves.
 */
export function goToSection(id: string): void {
  history.pushState({}, '', '/' + id);
  notifyRouteChange();
}

/**
 * Register the shell's callback. The router invokes it with the new section id
 * on every route change (navigate, Back/Forward, and the initial load).
 */
export function onRouteChange(callback: (id: string) => void): void {
  routeChangeCallback = callback;
}

/**
 * Start routing: listen for Back/Forward, and fire once for the URL we loaded
 * with (the cold-load / deep-link case, where neither pushState nor popstate
 * fires — we have to read the URL ourselves at boot).
 */
export function startRouter(): void {
  window.addEventListener('popstate', () => notifyRouteChange());
  notifyRouteChange();
}

// Hand the shell the current section (always derived from the URL).
function notifyRouteChange(): void {
  routeChangeCallback(currentSection());
}
