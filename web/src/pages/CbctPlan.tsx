import { Suspense, lazy, useEffect, useState } from 'react';
import { api, useApp } from '../lib';

const VolumeViewer = lazy(() => import('./VolumeViewer'));
/** Opens an implant plan that was made on a CBCT scan, from the list of designs: the scan's slice viewer with the planning panel and that plan loaded. */
export function CbctPlan({ design, onClose }: { design: any; onClose: (saved?: boolean) => void }) {
  const { t, can } = useApp(), [study, setStudy] = useState<any>(null), [err, setErr] = useState('');
  useEffect(() => { let live = true; (async () => { try { const d = design.data?.cbct ? design : await api(`/api/designs/${design.id}`), id = d.data?.cbct?.study_id; if (!id) throw new Error('This plan is not tied to a CBCT study'); const s = await api(`/api/studies/${id}`); if (live) setStudy(s); } catch (e: any) { if (live) setErr(e.message); } })(); return () => { live = false; }; }, [design.id]);
  if (err) return <div className="viewer" role="dialog" style={{ zIndex: 80 }}><div className="vbar"><b>{design.title}</b><span className="grow" /><button className="vbtn wide" onClick={() => onClose()}>{t('Close')} ✕</button></div><div className="vmsg" style={{ flex: 1 }}>{t(err)}</div></div>;
  if (!study) return null;
  return <Suspense fallback={null}><VolumeViewer title={`${study.patient} · ${study.title || t('cbct')}`} files={study.files} urlFor={(f) => `/api/files/${f.id}`} t={t} onClose={() => onClose(true)} studyId={study.id} canRun={can('ai.run')} patientId={study.patient_id} canPlan={can('designs.manage')} canSeePlans={can('designs.view')} openPlanId={design.id} /></Suspense>;
}
