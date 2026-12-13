// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// TestBrowserProxy: the shared stand-in for BrowserProxy in the dashboard's
// page tests. A test installs one with BrowserProxy.setInstance().
//
// Two sides:
//  - Calls from the page. Each get*() hands back a promise that resolves only
//    when the test calls the matching resolve*(), so one test can check the
//    loading state and then the ready state. Calls with no reply are recorded.
//  - Pushes to the page. The proxy owns a callback router, as the real proxy
//    does, and keeps the sending end of it. pushWeatherResults() sends through
//    that end, so the answer reaches the page the same way the browser's does.

import type {BrowserProxyInterface} from 'chrome://dashboard/browser_proxy.js';
import {PageCallbackRouter} from 'chrome://dashboard/dashboard.mojom-webui.js';
import type {DashboardPrefs, DiskInfo, FetchOptions, PageRemote, ProviderInfo, SystemInfo, VersionInfo, WeatherLocation, WeatherResultGroup} from 'chrome://dashboard/dashboard.mojom-webui.js';

// One recorded requestWeather() call.
export interface RequestWeatherCall {
  requestId: number;
  providerId: string;
  locations: WeatherLocation[];
  options: FetchOptions;
}

export class TestBrowserProxy implements BrowserProxyInterface {
  private versionResolve_: (info: VersionInfo) => void = () => {};
  private systemInfoResolve_: (info: SystemInfo) => void = () => {};
  private prefsResolve_: (prefs: DashboardPrefs) => void = () => {};

  versionPromise: Promise<VersionInfo> = new Promise(resolve => {
    this.versionResolve_ = resolve;
  });
  systemInfoPromise: Promise<SystemInfo> = new Promise(resolve => {
    this.systemInfoResolve_ = resolve;
  });
  prefsPromise: Promise<DashboardPrefs> = new Promise(resolve => {
    this.prefsResolve_ = resolve;
  });

  showSystemInfoCalls: boolean[] = [];
  recordVisitCalls: number = 0;

  getVersion(): Promise<VersionInfo> {
    return this.versionPromise;
  }

  getSystemInfo(): Promise<SystemInfo> {
    return this.systemInfoPromise;
  }

  getDashboardPrefs(): Promise<DashboardPrefs> {
    return this.prefsPromise;
  }

  setShowSystemInfo(showSystemInfo: boolean): void {
    this.showSystemInfoCalls.push(showSystemInfo);
  }

  recordVisit(): void {
    this.recordVisitCalls++;
  }

  resolveVersion(info: VersionInfo): void {
    this.versionResolve_(info);
  }

  resolveSystemInfo(info: SystemInfo): void {
    this.systemInfoResolve_(info);
  }
  resolveDashboardPrefs(prefs: DashboardPrefs): void {
    this.prefsResolve_(prefs);
  }

  // Weather config (Sprint 6 T3): counts calls so a test can prove the page
  // asks only once, and resolves only when the test says so.
  private weatherConfigResolve_: (providers: ProviderInfo[]) => void = () => {};
  weatherConfigPromise: Promise<ProviderInfo[]> = new Promise(resolve => {
    this.weatherConfigResolve_ = resolve;
  });
  getWeatherConfigCalls: number = 0;

  getWeatherConfig(): Promise<ProviderInfo[]> {
    this.getWeatherConfigCalls++;
    return this.weatherConfigPromise;
  }

  resolveWeatherConfig(providers: ProviderInfo[]): void {
    this.weatherConfigResolve_(providers);
  }

  // Disks (Sprint 12). Each getDisks() call gets its own promise, kept in
  // call order, so a test can answer a first load and then a refresh. The
  // oldest unanswered call is the one resolveGetDisks() or rejectGetDisks()
  // settles.
  getDisksCalls: number = 0;
  private pendingGetDisks_: Array<{
    resolve: (disks: DiskInfo[]) => void,
    reject: (reason: Error) => void,
  }> = [];

  getDisks(): Promise<DiskInfo[]> {
    this.getDisksCalls++;
    return new Promise((resolve, reject) => {
      this.pendingGetDisks_.push({resolve, reject});
    });
  }

  // Answers the oldest unanswered getDisks() call with `disks`.
  resolveGetDisks(disks: DiskInfo[]): void {
    this.takeOldestGetDisks_().resolve(disks);
  }

  // Fails the oldest unanswered getDisks() call, as a dropped pipe would.
  rejectGetDisks(): void {
    this.takeOldestGetDisks_().reject(new Error('getDisks rejected by test'));
  }

  private takeOldestGetDisks_() {
    const call = this.pendingGetDisks_.shift();
    if (!call) {
      throw new Error('no getDisks() call is waiting for an answer');
    }
    return call;
  }

  // Weather requests and answers (Sprint 9).

  // Every requestWeather() call, in the order it was made.
  requestWeatherCalls: RequestWeatherCall[] = [];

  requestWeather(
      requestId: number, providerId: string, locations: WeatherLocation[],
      options: FetchOptions): void {
    this.requestWeatherCalls.push({requestId, providerId, locations, options});
  }

  // The listening end: the page adds its onWeatherResults listener here.
  callbackRouter: PageCallbackRouter = new PageCallbackRouter();

  // The sending end of the same pipe. Tests use pushWeatherResults().
  private callbackRouterRemote_: PageRemote =
      this.callbackRouter.$.bindNewPipeAndPassRemote();

  // Sends weather answers to the page, as the browser does, and resolves once
  // the page's listeners have run.
  async pushWeatherResults(groups: WeatherResultGroup[]): Promise<void> {
    this.callbackRouterRemote_.onWeatherResults(groups);
    await this.callbackRouterRemote_.$.flushForTesting();
  }
}
