import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { dismiss, useMsg } from '../store/ui.ts';

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}
      className={`m-auto max-h-[92dvh] w-[calc(100vw-24px)] ${wide ? 'max-w-xl' : 'max-w-md'} overflow-hidden rounded-2xl bg-panel p-0 text-ink backdrop:bg-black/50`} aria-label={title}>
      <div className="flex max-h-[92dvh] flex-col">
        <header className="flex items-center gap-2 pt-2 pr-2 pl-4"><h2 className="flex-1 pt-1 text-lg">{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><X /></button></header>
        <div className="overflow-y-auto px-4 pb-4">{children}</div>
      </div>
    </dialog>
  );
}

function AskDialog() {
  const a = useMsg((s) => s.ask)!, [v, setV] = useState(a.input?.value ?? '');
  return (
    <Modal title={a.title} onClose={() => a.done(null)}>
      <form onSubmit={(e) => { e.preventDefault(); a.done(v.trim()); }}>
        {a.body && <p className="mb-4 text-muted">{a.body}</p>}
        {a.input && <label className="mb-4 block"><span className="label">{a.input.label}</span><input className="field" type={a.input.type ?? 'text'} value={v} autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setV(e.target.value)} /></label>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn" onClick={() => a.done(null)}>{a.cancel ?? 'Cancel'}</button>
          <button className={`btn ${a.danger ? 'btn-danger' : 'btn-go'}`} disabled={!!a.input && !v.trim()}>{a.confirm}</button>
        </div>
      </form>
    </Modal>
  );
}
export function Messages() {
  const { toasts, ask } = useMsg();
  return (
    <>
      {ask && <AskDialog key={ask.title} />}
      <div className="pointer-events-none fixed inset-x-3 top-[calc(var(--sat)+70px)] z-50 flex flex-col items-center gap-2" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`pointer-events-auto flex max-w-md items-center gap-3 rounded-xl py-1 pr-1 pl-4 shadow-lg ${t.tone === 'error' ? 'bg-rec text-white dark:text-black' : 'bg-ink text-panel'}`}>
            <span className="py-1.5 pt-2">{t.text}</span>
            {t.action && <button className="min-h-10 shrink-0 rounded-lg px-2 font-bold underline" onClick={() => { t.action!.run(); dismiss(t.id); }}>{t.action.label}</button>}
            <button className="flex size-10 shrink-0 items-center justify-center" onClick={() => dismiss(t.id)} aria-label="Dismiss"><X size={18} /></button>
          </div>
        ))}
      </div>
    </>
  );
}
export const Empty = ({ title, children }: { title: string; children: ReactNode }) => <div className="px-4 py-8 text-center"><p className="font-semibold">{title}</p><div className="mt-1 text-muted">{children}</div></div>;
export function Switch({ on, set, label, note }: { on: boolean; set: (v: boolean) => void; label: string; note?: string }) {
  return (
    <button role="switch" aria-checked={on} onClick={() => set(!on)} className="flex min-h-12 w-full items-center gap-3 py-1.5 text-left">
      <span className="flex-1"><span className="block font-semibold">{label}</span>{note && <span className="block text-sm text-muted">{note}</span>}</span>
      <span className={`flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors ${on ? 'bg-go' : 'bg-muted'}`}><span className={`size-6 rounded-full bg-white transition-transform ${on ? 'translate-x-5' : ''}`} /></span>
    </button>
  );
}
