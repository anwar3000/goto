import { useState } from 'react';
import { importInto } from '../lib/files.ts';
import { queueLookups } from '../lib/places.ts';
import { report, toast } from '../store/ui.ts';
import { useData } from '../store/data.ts';
import { folderPath } from '../lib/files.ts';
import { Modal } from './Dialogs.tsx';

export function ImportDialog({ close }: { close: () => void }) {
  const cats = useData((s) => s.category), [into, setInto] = useState(''), [busy, setBusy] = useState(false);
  async function take(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    try {
      const sum = { places: 0, duplicates: 0, journeys: 0, trips: 0, skipped: 0 };
      for (const f of files) { const r = await importInto(f, into || null); for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += r[k]; }
      const say = ([[sum.places, 'place'], [sum.trips, 'trip'], [sum.journeys, 'journey']] as const).filter(([n]) => n).map(([n, w]) => `${n} ${w}${n === 1 ? '' : 's'}`).join(', ') || 'nothing new';
      toast(`Imported ${say}.${sum.duplicates ? ` ${sum.duplicates} already saved.` : ''}${sum.skipped ? ` ${sum.skipped} entries had no usable position.` : ''}`);
      queueLookups(); close();
    } catch (e) { report(e); } finally { setBusy(false); }
  }
  return (
    <Modal title="Import from a file" onClose={close}>
      <p className="mb-3 text-muted">GPX, KML, GeoJSON or CSV. Places you already have are skipped. GPX recordings with times join your travel history.</p>
      <label className="mb-4 block"><span className="label">Put places in</span><select className="field" value={into} onChange={(e) => setInto(e.target.value)}><option value="">The folders named in the file</option>{Object.values(cats).map((c) => <option key={c.id} value={c.id}>{folderPath(c.id, cats)}</option>)}</select></label>
      <label className={`btn btn-go w-full ${busy ? 'opacity-50' : ''}`}>{busy ? 'Importing' : 'Choose files'}<input type="file" className="sr-only" multiple disabled={busy} accept=".gpx,.kml,.geojson,.json,.csv,application/gpx+xml,application/vnd.google-earth.kml+xml,application/geo+json,text/csv,*/*" onChange={(e) => void take(e.target.files)} /></label>
    </Modal>
  );
}
