import { create } from 'zustand';
import { isNative, native } from './native.ts';
import { setPrefs, useUi } from '../store/ui.ts';

/** Battery saver as it stands now: chosen, or because the battery is low. */
export const usePower = create<{ saving: boolean; battery: number | null }>(() => ({ saving: false, battery: null }));
interface Battery { level: number; charging: boolean }

export async function checkPower(): Promise<void> {
  const mode = useUi.getState().prefs.saver;
  if (isNative) { const s = await native.configurePower({ saver: mode }); usePower.setState({ saving: s.saving, battery: s.battery >= 0 ? s.battery : null }); return; }
  const b = await (navigator as unknown as { getBattery?: () => Promise<Battery> }).getBattery?.().catch(() => null) ?? null, battery = b ? Math.round(b.level * 100) : null;
  usePower.setState({ battery, saving: mode === 'on' || (mode === 'low' && battery !== null && battery <= 20 && !b!.charging) });
}
export async function setSaver(saver: 'off' | 'low' | 'on'): Promise<void> { setPrefs({ saver }); await checkPower(); }
export function initPower(): void {
  void checkPower().catch(() => {});
  setInterval(() => { if (!document.hidden && useUi.getState().prefs.saver === 'low') void checkPower().catch(() => {}); }, 300000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void checkPower().catch(() => {}); });
}
