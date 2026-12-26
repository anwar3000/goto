import { useMemo, useState } from 'react';
import { dayKey, formatDistance, formatDuration, travelStats } from '@goto/shared';
import { useData, useSettings } from '../store/data.ts';
import { dateLabel } from '../lib/format.ts';
import { Empty } from './Dialogs.tsx';

export function StatsPage() {
  const track = useData((s) => s.track), stop = useData((s) => s.stop), poi = useData((s) => s.poi), { units } = useSettings();
  const s = useMemo(() => travelStats(Object.values(track).filter((t) => t.status === 'done'), Object.values(stop)), [track, stop]);
  const years = Object.keys(s.byYear).sort().reverse(), [pick, setYear] = useState<string>(), year = pick ?? years[0], [tip, setTip] = useState('');
  if (!s.journeys) return <Empty title="Statistics appear after your first journey">They are added up from your recorded journeys only, nothing is estimated.</Empty>;
  const km = (m: number) => formatDistance(m, units), months = Array.from({ length: 12 }, (_, i) => ({ k: `${year}-${String(i + 1).padStart(2, '0')}`, v: s.byMonth[`${year}-${String(i + 1).padStart(2, '0')}`] })), top = Math.max(1, ...months.map((m) => m.v?.distance ?? 0));
  const n = (Date.UTC(+year + 1, 0, 1) - Date.UTC(+year, 0, 1)) / 86400000, lead = (new Date(Date.UTC(+year, 0, 1)).getUTCDay() + 6) % 7, days = Array.from({ length: n }, (_, i) => new Date(Date.UTC(+year, 0, 1 + i)).toISOString().slice(0, 10)), most = Math.max(1, ...days.map((d) => s.byDay[d] ?? 0));
  return (
    <div className="mx-auto max-w-2xl space-y-8 pb-10">
      <dl className="num grid grid-cols-2 gap-x-6 gap-y-3 wide:grid-cols-4">{[['Travelled', km(s.distance)], ['Journeys', s.journeys], ['Days travelling', s.days], ['Average per day', km(s.averagePerDay)], ['Time moving', formatDuration(s.movingMs)], ['Countries', s.countries.length], ['Cities', s.cities.length], ['Longest journey', km(s.longest!.distance)]].map(([k, v]) => <div key={k} className="border-t-2 border-ink pt-1"><dt className="text-sm text-muted">{k}</dt><dd className="text-xl font-extrabold">{v}</dd></div>)}</dl>
      <section><div className="mb-2 flex items-center gap-3"><h3 className="flex-1 text-lg">Distance by month</h3><select className="field !w-auto" aria-label="Year" value={year} onChange={(e) => setYear(e.target.value)}>{years.map((y) => <option key={y}>{y}</option>)}</select></div>
        <p className="num mb-2 min-h-5 text-sm text-muted" aria-live="polite">{tip || `${km(s.byYear[year].distance)} in ${s.byYear[year].journeys} ${s.byYear[year].journeys === 1 ? 'journey' : 'journeys'} in ${year}`}</p>
        <div className="flex h-36 items-end gap-0.5 border-b border-muted">{months.map(({ k, v }) => { const l = `${dateLabel(`${k}-01`, { month: 'long' })}: ${v ? `${km(v.distance)} in ${v.journeys} ${v.journeys === 1 ? 'journey' : 'journeys'}` : 'no journeys'}`; return <button key={k} className="flex h-full flex-1 items-end justify-center" aria-label={l} onClick={() => setTip(l)} onPointerEnter={() => setTip(l)} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setTip(''); }}><span className="block w-full max-w-6 rounded-t bg-go" style={{ height: v ? `max(3px, ${(v.distance / top) * 100}%)` : 0 }} /></button>; })}</div>
        <div className="flex gap-0.5 text-center text-xs text-muted" aria-hidden>{'JFMAMJJASOND'.split('').map((c, i) => <span key={i} className="flex-1 pt-1">{c}</span>)}</div></section>
      <section><h3 className="mb-2 text-lg">Travel calendar, {year}</h3><p className="mb-2 text-sm text-muted">Darker days had longer drives. Weeks run downwards from Monday.</p>
        <div className="overflow-x-auto pb-2" ref={(n) => { if (n && +year === new Date().getFullYear()) n.scrollLeft = (n.scrollWidth * (new Date().getMonth() + 1)) / 12 - n.clientWidth; }}><div className="grid w-max grid-flow-col grid-rows-7 gap-[2px]">{Array.from({ length: lead }, (_, i) => <span key={`l${i}`} />)}{days.map((d) => { const v = s.byDay[d]; return <span key={d} title={`${dateLabel(d)}: ${v ? km(v) : 'nothing recorded'}`} className="size-3 rounded-[3px]" style={{ background: v === undefined ? 'var(--raised)' : `color-mix(in oklab, var(--go) ${Math.round(35 + 65 * Math.sqrt(v / most))}%, var(--panel))` }} />; })}</div></div></section>
      <section><h3 className="mb-1 text-lg">Most visited</h3><ol className="divide-y divide-line">{s.mostVisited.map((v, i) => <li key={i} className="flex gap-3 py-2"><span className="min-w-0 flex-1 truncate">{(v.poiId && poi[v.poiId]?.name) || v.name.split(',').slice(0, 2).join(',') || `${v.lat.toFixed(4)}, ${v.lon.toFixed(4)}`}</span><span className="num text-muted">{v.count} {v.count === 1 ? 'visit' : 'visits'}</span></li>)}</ol></section>
      {years.length > 1 && <section><h3 className="mb-1 text-lg">By year</h3><table className="num w-full"><thead className="text-left text-sm text-muted"><tr><th>Year</th><th>Distance</th><th>Journeys</th></tr></thead><tbody>{years.map((y) => <tr key={y} className="border-t border-line"><td className="py-2">{y}</td><td>{km(s.byYear[y].distance)}</td><td>{s.byYear[y].journeys}</td></tr>)}</tbody></table></section>}
      {(s.countries.length > 0 || s.cities.length > 0) && <section><h3 className="mb-1 text-lg">Countries and cities</h3>{s.countries.length > 0 && <p>{s.countries.join(', ')}</p>}<p className="mt-1 text-muted">{s.cities.join(', ')}</p></section>}
      <p className="text-sm text-muted">Longest journey: {dateLabel(dayKey(s.longest!.startedAt, s.longest!.tzOffset), { day: 'numeric', month: 'long', year: 'numeric' })}. Countries and cities come from where you stopped.</p>
    </div>
  );
}
