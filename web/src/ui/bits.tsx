import { ReactNode, useEffect, useRef, useState } from 'react';
import { api, useApp } from '../lib';

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const { t } = useApp();
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="row"><h2 className="grow">{title}</h2><button className="btn ghost small" onClick={onClose}>{t('Close')}</button></div>
        {children}
      </div>
    </div>
  );
}

const STATUS_COLOR: Record<string, string> = { open: 'line', confirmed: '', checked_in: 'amber', in_progress: 'blue', completed: 'green', delayed: 'red', canceled: '', no_show: '', waiting_list: 'amber', note: 'purple' };
export const StatusChip = ({ status }: { status: string }) => { const { t } = useApp(); return <span className={`chip ${STATUS_COLOR[status] ?? ''}`}>{t(status)}</span>; };
export const VisitChip = ({ a }: { a: any }) => { const { lang } = useApp(); return a.visit_type ? <span className={`chip ${a.visit_color === 'grey' ? '' : a.visit_color}`}>{(lang === 'ar' && a.visit_type_ar) || a.visit_type}</span> : null; };

export function Field({ label, children }: { label: string; children: ReactNode }) { return <label className="field">{label}{children}</label>; }
export function Err({ msg }: { msg?: string }) { const { t } = useApp(); return msg ? <div className="banner err" role="alert">{t(msg)}</div> : null; }

/** Type a name, phone or file number, pick a patient. Used by the top bar and by appointment forms. */
export function PatientPicker({ onPick, placeholder, autoFocus }: { onPick: (p: any) => void; placeholder?: string; autoFocus?: boolean }) {
  const { t } = useApp();
  const [q, setQ] = useState(''), [rows, setRows] = useState<any[]>([]), [open, setOpen] = useState(false);
  const timer = useRef<any>(null);
  useEffect(() => {
    clearTimeout(timer.current);
    if (q.trim().length < 2) { setRows([]); return; }
    timer.current = setTimeout(() => api(`/api/patients/quick-search?q=${encodeURIComponent(q)}`).then((r) => { setRows(r); setOpen(true); }).catch(() => setRows([])), 180);
  }, [q]);
  return (
    <div className="searchbox" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOpen(false)}>
      <input className="input" autoFocus={autoFocus} value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => rows.length && setOpen(true)} placeholder={placeholder ?? t('Search patient: name, phone, file number')} aria-label={t('Search patient: name, phone, file number')} />
      {open && rows.length > 0 && (
        <div className="results">
          {rows.map((p) => (
            <button key={p.id} onClick={() => { onPick(p); setOpen(false); setQ(''); }}>
              <b className="grow">{p.name}</b><span className="num muted">{p.phone}</span><span className="num muted">#{p.file_no}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
