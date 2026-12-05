import { useEffect, useRef, useState } from 'react';
import { api, nm, useApp } from '../lib';
import { Err, Field, Modal } from '../ui/bits';
import { ar_stt } from '../ar_stt';
import { ClinicWord, Correction, Piece, Recorder, SpeechInfo, sendSpeech, speechInfo } from '../speech';

type TFn = (k: string) => string;
/** New texts of this screen are in their own Arabic file; everything else goes through the app's dictionary. */
const useT = () => { const { t, lang } = useApp(); const tt: TFn = (k) => (lang === 'ar' && ar_stt[k]) || t(k); return { tt, t: t as TFn, lang }; };
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/**
 * Dictate a visit note. The sound is recorded here and turned into text on the clinic's own server by the speech model installed there.
 * The server then splits the text into the note fields, and the dentist checks every field before saving.
 * When the server has no speech model, the screen says so; the browser's own speech recognition is offered only if IT allows it, with its privacy warning.
 */
export function DictateNote({ patientId, onSaved }: { patientId: string; onSaved: () => void }) {
  const heardRef = useRef<string[]>([]), heardMeta = useRef<{ model?: string; language?: string; corrections?: unknown[] }>({});
  const { tt, t, lang } = useT(), [open, setOpen] = useState(false), [text, setText] = useState(''), [f, setF] = useState<any>(null), [procs, setProcs] = useState<any[]>([]), [err, setErr] = useState('');
  const [info, setInfo] = useState<SpeechInfo | null>(null), [on, setOn] = useState(false), [level, setLevel] = useState(0), [secs, setSecs] = useState(0), [waiting, setWaiting] = useState(0), [language, setLanguage] = useState('auto'), [last, setLast] = useState<{ ms: number; seconds: number } | null>(null), [viaBrowser, setViaBrowser] = useState(false), [fixes, setFixes] = useState<Correction[]>([]);
  const rec = useRef<Recorder | null>(null), queue = useRef<Piece[]>([]), busy = useRef(false), started = useRef(0), sr = useRef<any>(null), langRef = useRef('auto'); langRef.current = language;
  const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  useEffect(() => { if (!open) return; let live = true; speechInfo().then((i) => { if (live) setInfo(i); }).catch(() => { if (live) setInfo(null); }); return () => { live = false; }; }, [open]);
  useEffect(() => { if (!on) return; const id = setInterval(() => setSecs((Date.now() - started.current) / 1000), 250); return () => clearInterval(id); }, [on]);
  /** Pieces are sent one after the other, so the text stays in the order it was spoken. */
  const pump = async () => {
    if (busy.current) return; busy.current = true;
    while (queue.current.length) {
      const p = queue.current.shift()!;
      try { const r = await sendSpeech(p, langRef.current); if (r.text) setText((x) => (x ? `${x} ${r.text}` : r.text)); if (r.raw_text ?? r.text) { heardRef.current.push(r.raw_text ?? r.text); heardMeta.current = { model: r.model?.name, language: r.language, corrections: [...(heardMeta.current.corrections ?? []), ...(r.corrections ?? [])] }; } if (r.corrections?.length) setFixes((x) => [...x, ...r.corrections!]); setLast({ ms: r.ms, seconds: r.seconds }); }
      catch (e: any) { setErr(e.message); queue.current = []; }
      setWaiting(queue.current.length);
    }
    busy.current = false; setWaiting(0);
  };
  const start = async () => {
    setErr('');
    const r = new Recorder((p) => { queue.current.push(p); setWaiting((n) => n + 1); void pump(); }, setLevel);
    try { await r.start(); rec.current = r; started.current = Date.now(); setSecs(0); setOn(true); }
    catch (e: any) { setErr(e?.name === 'NotAllowedError' ? 'The microphone is blocked for this page' : e?.name === 'NotFoundError' ? tt('No microphone was found on this computer') : String(e?.message ?? e)); }
  };
  const stop = async () => { setOn(false); await rec.current?.stop(); rec.current = null; };
  // the old way, only as a fallback: the browser's own speech recognition
  const startBrowser = () => { const r = new SR(); r.lang = lang === 'ar' ? 'ar-EG' : 'en-US'; r.continuous = true; r.interimResults = false; r.onresult = (e: any) => { let s = ''; for (let i = e.resultIndex; i < e.results.length; i++) s += e.results[i][0].transcript + ' '; setText((x) => (x + ' ' + s).trim()); }; r.onend = () => setOn(false); r.onerror = (e: any) => { setErr(e.error === 'not-allowed' ? 'The microphone is blocked for this page' : 'Speech recognition stopped'); setOn(false); }; r.start(); sr.current = r; setOn(true); };
  const close = () => { void rec.current?.stop(); rec.current = null; sr.current?.stop(); queue.current = []; setOn(false); setViaBrowser(false); setFixes([]); setOpen(false); };
  const split = async () => { setErr(''); try { const r = await api('/api/notes/structure', { method: 'POST', body: { text } }); setF(r.fields); setProcs(r.procedures); } catch (e: any) { setErr(e.message); } };
  // the model's own words go with the note, unchanged, so the dentist (or anyone checking later) can compare them with the corrected text
  const save = async () => { setErr(''); try { const heard = heardRef.current.join(' ').trim(); await api('/api/r/encounters', { method: 'POST', body: { patient_id: patientId, ...f, ...(heard ? { dictation_original: heard, dictation_meta: heardMeta.current } : {}) } }); close(); setText(''); setF(null); heardRef.current = []; heardMeta.current = {}; onSaved(); } catch (e: any) { setErr(e.message); } };
  const FIELDS: [string, string][] = [['complaint', 'Chief complaint'], ['symptoms', 'Symptoms'], ['findings', 'Findings'], ['diagnosis', 'Diagnosis'], ['treatment', 'Treatment done'], ['next_plan', 'Next visit plan']];
  const server = !!info?.installed, fallback = !server && !!info?.browser_fallback && !!SR, e = info?.engine;
  return <><button className="btn" data-act="dictate" onClick={() => setOpen(true)}>{t('Dictate a note')}</button>{open && <Modal title={t('Dictate a note')} onClose={close} wide>
    {server && <div className="banner ok" data-speech="server">{tt('Your voice goes to this clinic\'s own server and is turned into text there. The sound is not stored and is not sent anywhere else.')}</div>}
    {info && !server && <div className="banner warn" data-speech="missing">{tt('The speech model is not installed on this server, so speech cannot be turned into text here yet. Type or paste the note, the rest works the same.')} <span className="muted">{tt('For IT: run this once in the Dental Hub folder, then restart the server:')} <code>{info.install}</code></span></div>}
    {!info && <div className="banner warn">{tt('Type or paste the note. The speech service of this server did not answer.')}</div>}
    {fallback && !viaBrowser && <div className="row"><button className="btn" data-act="browser-speech" onClick={() => setViaBrowser(true)}>{tt('Use the browser\'s own speech recognition instead')}</button></div>}
    {fallback && viaBrowser && <div className="banner warn" data-speech="browser">{tt('Fallback: your browser sends the sound to its maker to turn it into text (in Chrome, to Google). Use it only if that is acceptable for this patient. IT can switch this fallback off in Settings.')}</div>}
    <p className="muted">{t('Say the headings as you speak: complaint, findings, diagnosis, treatment, next visit.')}</p>
    <textarea className="input" rows={5} aria-label={t('Dictated text')} value={text} onChange={(ev) => setText(ev.target.value)} />
    {fixes.length > 0 && <div className="banner" data-speech="corrections"><b>{tt('Corrected words')}</b> <span className="muted">{tt('The dental word list changed these words in the draft. Press a word to put back what the model wrote.')}</span>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 6 }}>{fixes.map((c, i) => <button key={i} type="button" className="chip" title={tt(WHY[c.why] ?? c.why)} data-fix={i} onClick={() => { setText((x) => x.replace(c.to, c.from)); setFixes((x) => x.filter((_, j) => j !== i)); }}><s>{c.from}</s> {lang === 'ar' ? '←' : '→'} <b>{c.to}</b></button>)}</div></div>}
    <div className="row">
      {server && (on ? <button className="btn" data-act="speech-stop" onClick={stop}>■ {t('Stop')}</button> : <button className="btn" data-act="speech-start" onClick={start}>● {t('Start speaking')}</button>)}
      {fallback && viaBrowser && (on ? <button className="btn" onClick={() => sr.current?.stop()}>■ {t('Stop')}</button> : <button className="btn" onClick={startBrowser}>● {t('Start speaking')}</button>)}
      {server && <select className="input" style={{ width: 'auto' }} aria-label={tt('Language spoken')} value={language} disabled={on} onChange={(ev) => setLanguage(ev.target.value)}><option value="auto">{tt('English or Arabic (the model chooses)')}</option><option value="en">{tt('English')}</option><option value="ar">{tt('Arabic')}</option></select>}
      {server && on && <><span className="chip red" data-speech="recording">{tt('Recording')} {clock(secs)}</span><span aria-label={tt('Microphone level')} style={{ display: 'inline-block', width: 90, height: 8, borderRadius: 4, background: 'var(--line)', overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: `${Math.min(100, Math.round(level * 700))}%`, background: 'var(--accent)' }} /></span></>}
      {waiting > 0 && <span className="chip" data-speech="writing">{tt('Writing what you said')}{waiting > 1 ? ` (${waiting})` : ''}</span>}
      <span className="grow" /><button className="btn primary" disabled={text.trim().length < 3 || on || waiting > 0} onClick={split}>{t('Split into the note fields')}</button>
    </div>
    {server && e && <small className="muted" data-speech="model">{tt('Speech model')}: {e.name}{e.version ? ` · ${e.version}` : ''} · {tt('runs on this server, on the processor')}{last ? ` · ${tt('last piece')}: ${last.seconds.toFixed(0)} ${tt('s of speech written in')} ${(last.ms / 1000).toFixed(1)} ${tt('s')}` : ''}. {tt('A general speech model, not trained on dental speech and not a medical device: it mishears names, numbers and dental words. Read the text before you go on.')} {tt('Licence')}: {e.licence}</small>}
    {f && <><div className="grid2">{FIELDS.map(([k, l]) => <Field key={k} label={t(l)}><textarea className="input" rows={2} value={f[k] ?? ''} onChange={(ev) => setF({ ...f, [k]: ev.target.value })} /></Field>)}</div>
      {procs.length > 0 && <small className="muted">{t('Procedures heard in the note')}: {procs.map((p) => nm(p, lang)).join(', ')}. {t('They are not added to the chart automatically.')}</small>}
      <div className="banner warn">{t('Read every field before saving. The split is done by simple rules and can be wrong.')}</div><div className="row"><span className="grow" /><button className="btn primary" onClick={save}>{t('Save as a visit note')}</button></div></>}<Err msg={err} /></Modal>}</>;
}

const WHY: Record<string, string> = { sound: 'Sounds like a dental word', context: 'Next to a tooth number or a dental word', split: 'Two dental words heard as one', joined: 'A letter slid onto the next word', 'heard as': 'A known way the model mishears this word', 'tooth number': 'Tooth number written as the FDI number', 'clinic word': 'One of the clinic\'s own words' };

/** For IT, in Settings: what speech model this server has, and whether the browser's own speech recognition may be offered when there is none. */
export function SpeechSettings() {
  const { tt } = useT(), [info, setInfo] = useState<SpeechInfo | null>(null), [err, setErr] = useState(''), [msg, setMsg] = useState('');
  useEffect(() => { speechInfo().then(setInfo).catch((e) => setErr(e.message)); }, []);
  if (!info) return err ? <Err msg={err} /> : null;
  const save = async (body: Partial<Pick<SpeechInfo, 'browser_fallback' | 'correct' | 'hints' | 'words'>>) => { try { const r = await api('/api/ai/transcribe/settings', { method: 'PUT', body }); setInfo({ ...info, ...r }); setErr(''); setMsg('Saved'); } catch (e: any) { setErr(e.message); } };
  const set = (allow: boolean) => save({ browser_fallback: allow });
  return <div className="panel pad col" style={{ maxWidth: 860, marginTop: 16 }} data-speech="settings">
    <b>{tt('Dictation (speech to text)')}</b>
    {info.installed && info.engine ? <div className="banner ok">{tt('Installed on this server')}: {info.engine.name}{info.engine.version ? ` · ${info.engine.version}` : ''}. {tt('The sound is turned into text here and is not stored.')} <span className="muted">{tt('Licence')}: {info.engine.licence}</span></div>
      : <div className="banner warn">{tt('No speech model is installed on this server.')} {tt('For IT: run this once in the Dental Hub folder, then restart the server:')} <code>{info.install}</code> <span className="muted">{tt('It downloads about 250 MB once. Nothing is bought and no outside service is used afterwards.')}</span></div>}
    <label className="row"><input type="checkbox" data-speech="fallback" checked={info.browser_fallback} onChange={(ev) => set(ev.target.checked)} /> {tt('When the server has no speech model, allow the browser\'s own speech recognition as a fallback')}</label>
    <small className="muted">{tt('With the fallback, the browser sends the sound to its maker (in Chrome, to Google). Switch it off if patient speech must never leave the clinic.')}</small>
    <label className="row"><input type="checkbox" data-speech="hints" checked={info.hints} onChange={(ev) => save({ hints: ev.target.checked })} /> {tt('Give the model a list of dental words before it listens (hint words)')}</label>
    <label className="row"><input type="checkbox" data-speech="correct" checked={info.correct} onChange={(ev) => save({ correct: ev.target.checked })} /> {tt('Correct dental words after the model writes, and show every corrected word to the dentist')}</label>
    <ClinicWords words={info.words} onSave={(words) => save({ words })} />
    <div className="row"><span className="grow" />{msg && <span className="chip green">{tt(msg)}</span>}</div><Err msg={err} />
  </div>;
}

/** The clinic's own dental words (brands, names of procedures, doctors' names), one per line: "word = how the model mishears it, another way". */
function ClinicWords({ words, onSave }: { words: ClinicWord[]; onSave: (w: ClinicWord[]) => void }) {
  const { tt } = useT(), [text, setText] = useState(() => words.map((w) => (w.heard_as?.length ? `${w.word} = ${w.heard_as.join(', ')}` : w.word)).join('\n'));
  const parse = (): ClinicWord[] => text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [w, h] = l.split('='); return { word: w.trim(), heard_as: (h ?? '').split(/[,،]/).map((x) => x.trim()).filter(Boolean) }; });
  return <div className="col" data-speech="words"><b>{tt('The clinic\'s own words')}</b>
    <small className="muted">{tt('One word per line. They are added to the hint words, and the correction uses them. To teach how the model mishears a word, write it after an equals sign, for example: إيماكس = ايماكص, اي ماكس')}</small>
    <textarea className="input" rows={4} dir="auto" aria-label={tt('The clinic\'s own words')} value={text} onChange={(ev) => setText(ev.target.value)} />
    <div className="row"><span className="grow" /><button type="button" className="btn" data-act="save-words" onClick={() => onSave(parse())}>{tt('Save the words')}</button></div></div>;
}
