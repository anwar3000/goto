const offsetNow = (t: number) => -new Date(t).getTimezoneOffset();
const at = (t: number, off?: number) => new Date(t + (off ?? offsetNow(t)) * 60000);
/** Times are shown in the timezone they were recorded in, not wherever you are reading them. */
export const clock = (t: number, off?: number) => at(t, off).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' }).toUpperCase();
export const dayName = (t: number, off?: number) => at(t, off).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
export const dateLabel = (k: string, o: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'long' }) => new Date(`${k}T12:00:00Z`).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });
export const speedText = (v: number | null, u: 'km' | 'mi') => (v === null ? '––' : String(Math.round(v * (u === 'mi' ? 2.23694 : 3.6))));
export const speedUnit = (u: 'km' | 'mi') => (u === 'mi' ? 'mph' : 'km/h');
export function ago(t: number | null): string {
  if (!t) return 'never';
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : dayName(t);
}
