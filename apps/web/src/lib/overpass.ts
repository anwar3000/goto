/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * The free servers that know every kind of place. They are shared by the whole world and shut out anyone who asks too
 * often or asks again right after being told they are busy, so answers are reused, requests are spaced out, and a busy
 * server is left alone for as long as it says.
 */
const KEEP = 3600000, GAP = 1500;
const known = new Map<string, { at: number; data: any }>(), rest = new Map<string, { until: number; n: number }>();
let line: Promise<unknown> = Promise.resolve();

const tired = (server: string, ms?: number) => { const n = (rest.get(server)?.n ?? 0) + 1; rest.set(server, { n, until: Date.now() + (ms ?? Math.min(1800000, 30000 * 2 ** n)) }); };
async function ask(server: string, query: string, ms: number): Promise<any> {
  let r: Response;
  try { r = await fetch(server, { method: 'POST', body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(ms) }); }
  catch (e) { if (navigator.onLine) tired(server); throw e; }
  const text = await r.text(), blocked = /blocked for (\d+) min/i.exec(text), after = Number(r.headers.get('retry-after'));
  if (r.ok && !blocked) try { const data = JSON.parse(text); rest.delete(server); return data; } catch { /* an error page */ }
  tired(server, blocked ? (Number(blocked[1]) + 1) * 60000 : after > 0 ? after * 1000 : undefined);
  throw new Error(`busy ${r.status}`);
}
export function overpass(servers: string[], query: string): Promise<any> {
  const hit = known.get(query); if (hit && Date.now() - hit.at < KEEP) return Promise.resolve(hit.data);
  const run = line.then(async () => {
    if (!navigator.onLine) throw new Error('You are offline. Saved places still work.');
    for (const [i, s] of servers.entries()) {
      if ((rest.get(s)?.until ?? 0) > Date.now()) continue;
      try { const data = await ask(s, query, i < servers.length - 1 ? 12000 : 30000); known.set(query, { at: Date.now(), data }); if (known.size > 60) known.delete(known.keys().next().value!); return data; } catch { /* the next one, if it is not resting */ }
    }
    const wait = Math.max(1, Math.ceil((Math.min(...servers.map((s) => rest.get(s)?.until ?? Date.now())) - Date.now()) / 60000));
    throw new Error(`The free places service is busy. Try again in ${wait === 1 ? 'a minute' : `${wait} minutes`}. Searching by name still works.`);
  });
  line = run.catch(() => {}).then(() => new Promise((r) => setTimeout(r, GAP)));
  return run;
}
