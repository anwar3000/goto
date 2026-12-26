import { parseLocation, SHORT_LINK_HOSTS } from '@goto/shared';
import type { ParsedLocation } from '@goto/shared';

const FINAL = /(^|\.)(google\.(com|[a-z]{2}|com?\.[a-z]{2})|maps\.apple\.com|openstreetmap\.org)$/;

/** Only https, only map sites, default port, no credentials. Everything else is refused before any request is made. */
export function allowed(raw: string): URL | null {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol === 'http:') u.protocol = 'https:';
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return null;
  const h = u.hostname.replace(/^www\./, '');
  return SHORT_LINK_HOSTS.includes(h) || FINAL.test(h) ? u : null;
}

/** Follows a shared map link hop by hop, checking every hop, until it says where it points. */
export async function resolveLink(raw: string, get: typeof fetch = fetch): Promise<ParsedLocation & { approximate?: boolean }> {
  let url = allowed(raw), name: string | undefined, query: string | undefined;
  if (!url) return { kind: 'none' };
  for (let hop = 0; hop < 7; hop++) {
    const p = parseLocation(url.href);
    if (p.kind === 'coords') return p;
    if (p.kind === 'query') query = p.query;
    const res = await get(url, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; GoTo/1.0)', 'accept-language': 'en' } });
    const next = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && next) {
      await res.body?.cancel();
      const n = allowed(new URL(next, url).href);
      if (!n) break;
      url = n; continue;
    }
    const body = await readSome(res, 1_500_000);
    const pin = /!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/.exec(body);
    const centre = pin ?? /[?&;]center=(-?\d{1,2}\.\d+)(?:%2C|,)(-?\d{1,3}\.\d+)/i.exec(body);
    name = /<meta[^>]+property="og:title"[^>]+content="([^"]{1,120})"/.exec(body)?.[1]?.split(' · ')[0];
    if (centre) return { kind: 'coords', lat: +centre[1], lon: +centre[2], name: query ?? name, approximate: !pin };
    break;
  }
  return query ? { kind: 'query', query } : { kind: 'none' };
}

async function readSome(res: Response, max: number): Promise<string> {
  const rd = res.body?.getReader();
  if (!rd) return '';
  const chunks: Uint8Array[] = []; let n = 0;
  while (n < max) { const { done, value } = await rd.read(); if (done) break; chunks.push(value); n += value.length; }
  await rd.cancel().catch(() => {});
  return Buffer.concat(chunks).toString('utf8');
}
