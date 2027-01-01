import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

/** The Android half of GoTo. Implemented in android/app/src/main/java/cc/thepetals/goto_/GotoPlugin.java */
export interface NativeFix { t: number; lat: number; lon: number; speed: number | null; heading: number | null; acc: number | null; alt: number | null }
export interface TrackingStatus { battery: number; saving: boolean; on: boolean; trackId: string | null; background: boolean; batteryExempt: boolean }
export interface GotoNative {
  dbExec(o: { statements: { sql: string; args?: unknown[] }[] }): Promise<void>;
  dbQuery(o: { sql: string; args?: unknown[] }): Promise<{ rows: Record<string, string | number | null>[] }>;
  mediaWrite(o: { id: string; base64: string }): Promise<void>;
  mediaRead(o: { id: string }): Promise<{ base64: string | null }>;
  mediaDelete(o: { id: string }): Promise<void>;
  requestLocation(): Promise<{ granted: boolean; precise: boolean }>;
  requestBackground(): Promise<{ granted: boolean }>;
  startLocation(): Promise<void>;
  stopLocation(): Promise<void>;
  startTracking(o: { auto: boolean; immediately: boolean; splitMinutes: number; intervalMs: number }): Promise<TrackingStatus>;
  stopTracking(): Promise<TrackingStatus>;
  trackingStatus(): Promise<TrackingStatus>;
  configurePower(o: { saver: 'off' | 'low' | 'on' }): Promise<TrackingStatus>;
  batterySettings(): Promise<void>;
  configureSync(o: { url: string; token: string; deviceId: string }): Promise<void>;
  resolveRedirect(o: { url: string }): Promise<{ url: string; body: string }>;
  speak(o: { text: string }): Promise<void>;
  voiceSettings(): Promise<void>;
  /** During directions: screen on, voice ready, and the position kept coming when another app is in front. */
  keepAwake(o: { on: boolean }): Promise<void>;
  openUrl(o: { url: string }): Promise<{ opened: boolean }>;
  shareText(o: { title: string; text: string }): Promise<void>;
  shareFile(o: { name: string; mime: string; text: string }): Promise<void>;
  takeShared(): Promise<{ text: string | null }>;
  appInfo(): Promise<{ version: string; build: number }>;
  addListener(e: 'location', f: (x: NativeFix) => void): Promise<PluginListenerHandle>;
  addListener(e: 'track', f: (x: { trackId: string | null; ended: string | null }) => void): Promise<PluginListenerHandle>;
  addListener(e: 'voice', f: (x: { problem: 'volume' | 'engine' }) => void): Promise<PluginListenerHandle>;
  addListener(e: 'shared', f: () => void): Promise<PluginListenerHandle>;
}
export const isNative = Capacitor.isNativePlatform();
export const native = registerPlugin<GotoNative>('Goto');
