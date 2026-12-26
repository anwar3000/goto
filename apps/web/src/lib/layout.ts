import { useSyncExternalStore } from 'react';

/** wide: unfolded, split screen. tall: folded, bottom sheet. short: a phone held sideways. */
export type Layout = 'wide' | 'tall' | 'short';
export const layoutFor = (w: number, h: number): Layout => (h < 480 ? 'short' : w >= 600 ? 'wide' : 'tall');

const typing = () => { const a = document.activeElement; return a instanceof HTMLTextAreaElement || (a instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'file', 'button'].includes(a.type)); };
let width = innerWidth, height = innerHeight, current = layoutFor(width, height);
const listeners = new Set<() => void>();
const mark = () => document.documentElement.classList.toggle('wide', current === 'wide');
mark();

function measure() {
  // The on-screen keyboard also makes the page shorter. That is not a different screen: switching layout then
  // would rebuild the page and throw away the field being typed in.
  if (innerWidth === width && innerHeight < height && typing()) return;
  width = innerWidth; height = innerHeight;
  const next = layoutFor(width, height);
  if (next !== current) { current = next; mark(); listeners.forEach((f) => f()); }
}
addEventListener('resize', measure);
document.addEventListener('focusout', () => setTimeout(measure, 400)); // once the keyboard has had time to close

export const useLayout = (): Layout => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => current);
