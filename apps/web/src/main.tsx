import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/overpass';
import './styles.css';
import { App } from './App.tsx';
import { openDb } from './lib/db/index.ts';
import { loadAll, seed } from './store/data.ts';
import { initSync } from './lib/sync.ts';
import { initPower } from './lib/power.ts';
import { autoRecord, initRecorder } from './lib/recorder.ts';
import { startLocation } from './lib/location.ts';
import { queueLookups } from './lib/places.ts';
import { isNative, native } from './lib/native.ts';
import { report } from './store/ui.ts';
import { takeLocation } from './components/Search.tsx';

const root = createRoot(document.getElementById('root')!);
try {
  await openDb(); await loadAll(); await seed();
  root.render(<StrictMode><App /></StrictMode>);
  initPower();
  const located = startLocation();
  await initRecorder(); void located.then(autoRecord).catch(report); await initSync(); queueLookups();
  window.addEventListener('online', queueLookups);
  if (!isNative && location.hostname === 'localhost') (window as unknown as { __share: typeof takeLocation }).__share = takeLocation; // for the tests
  if (isNative) {
    const shared = async () => { const { text } = await native.takeShared(); if (text) await takeLocation(text).catch(report); };
    await native.addListener('shared', () => void shared()); await shared();
  } else {
    const q = new URLSearchParams(location.search), text = [q.get('title'), q.get('text'), q.get('url')].filter(Boolean).join('\n');
    if (text) { history.replaceState(null, '', '/'); await takeLocation(text).catch(report); }
    void navigator.storage?.persist?.();
    if (import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js');
  }
} catch (e) {
  root.render(<div style={{ padding: 24 }}><h1>GoTo could not open its storage</h1><p>{(e as Error).message}</p><p>Your data has not been touched. Close other GoTo windows and reload. In a private window, storage may be blocked.</p></div>);
}
