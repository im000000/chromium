// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import {PageCallbackRouter, PageHandlerFactory, PageHandlerRemote} from './dashboard.mojom-webui.js';
import type {DashboardPrefs, DiskInfo, FetchOptions, ProviderInfo, SystemInfo, VersionInfo, WeatherLocation} from './dashboard.mojom-webui.js';

export interface BrowserProxyInterface {
  getVersion(): Promise<VersionInfo>;
  getSystemInfo(): Promise<SystemInfo>;
  getDashboardPrefs(): Promise<DashboardPrefs>;
  setShowSystemInfo(showSystemInfo: boolean): void;
  recordVisit(): void;
  getWeatherConfig(): Promise<ProviderInfo[]>;

  // The machine's disks, one per mount point, read by the browser off the
  // main thread. A disk whose numbers could not be read has `space: null`.
  getDisks(): Promise<DiskInfo[]>;

  // Asks the browser for weather. There is no reply to this call: the answer
  // is pushed later through callbackRouter.onWeatherResults.
  requestWeather(
      requestId: number, providerId: string, locations: WeatherLocation[],
      options: FetchOptions): void;

  // The listening end for what the browser pushes to the page.
  callbackRouter: PageCallbackRouter;
}

export class BrowserProxy implements BrowserProxyInterface {
  handler: PageHandlerRemote;
  callbackRouter: PageCallbackRouter;

  constructor() {
    this.handler = new PageHandlerRemote();
    this.callbackRouter = new PageCallbackRouter();

    PageHandlerFactory.getRemote().createPageHandler(
        this.callbackRouter.$.bindNewPipeAndPassRemote(),
        this.handler.$.bindNewPipeAndPassReceiver());
  }

  getVersion(): Promise<VersionInfo> {
    return this.handler.getVersion().then(
        (result: {info: VersionInfo}) => result.info);
  }

  getSystemInfo(): Promise<SystemInfo> {
    return this.handler.getSystemInfo().then(
        (result: {info: SystemInfo}) => result.info);
  }

  getDashboardPrefs(): Promise<DashboardPrefs> {
    return this.handler.getDashboardPrefs().then(
        (result: {prefs: DashboardPrefs}) => result.prefs);
  }

  setShowSystemInfo(showSystemInfo: boolean): void {
    this.handler.setShowSystemInfo(showSystemInfo);
  }

  recordVisit(): void {
    this.handler.recordVisit();
  }

  getWeatherConfig(): Promise<ProviderInfo[]> {
    return this.handler.getWeatherConfig().then(
        (result: {providers: ProviderInfo[]}) => result.providers);
  }

  requestWeather(
      requestId: number, providerId: string, locations: WeatherLocation[],
      options: FetchOptions): void {
    this.handler.requestWeather(requestId, providerId, locations, options);
  }

  getDisks(): Promise<DiskInfo[]> {
    return this.handler.getDisks().then(
        (result: {disks: DiskInfo[]}) => result.disks);
  }

  static getInstance(): BrowserProxyInterface {
    return proxyInstance || (proxyInstance = new BrowserProxy());
  }

  static setInstance(obj: BrowserProxyInterface|null): void {
    proxyInstance = obj;
  }

  static getVersion(): Promise<VersionInfo> {
    return this.getInstance().getVersion();
  }

  static getSystemInfo(): Promise<SystemInfo> {
    return this.getInstance().getSystemInfo();
  }

  static getDashboardPrefs(): Promise<DashboardPrefs> {
    return this.getInstance().getDashboardPrefs();
  }

  static setShowSystemInfo(showSystemInfo: boolean): void {
    this.getInstance().setShowSystemInfo(showSystemInfo);
  }

  static recordVisit(): void {
    this.getInstance().recordVisit();
  }

  static getWeatherConfig(): Promise<ProviderInfo[]> {
    return this.getInstance().getWeatherConfig();
  }

  static getDisks(): Promise<DiskInfo[]> {
    return this.getInstance().getDisks();
  }
}

let proxyInstance: BrowserProxyInterface|null = null;
