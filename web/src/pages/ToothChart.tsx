/**
 * The tooth chart.
 * The teeth are pictures rendered from a real 3D anatomy atlas (BodyParts3D, CC BY 4.0, see SOURCES.md), not drawings.
 * Layout: the patient's right is on the left of the screen, as when facing the patient. It never mirrors in Arabic.
 * Each tooth is shown twice: from the cheek side with its roots, and from the biting surface with 5 clickable surfaces.
 * Treatments are shown as colour laid over the real shape of the tooth: crown, root, surface.
 */
export const ADULT_UP = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28], ADULT_LOW = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];
export const CHILD_UP = [55, 54, 53, 52, 51, 61, 62, 63, 64, 65], CHILD_LOW = [85, 84, 83, 82, 81, 71, 72, 73, 74, 75];
export const STATUS_COLOR: Record<string, string> = { planned: '#B26A00', in_progress: '#1D4ED8', completed: '#0F766E', old: '#6B7785', condition: '#B42318' };
export type Mark = { id: string; tooth: number | null; surfaces: string[]; glyph: string; color: string; dashed?: boolean; label?: string; title: string };

/** Size of each rendered tooth in picture pixels: full length and crown length. Written by scripts/render-teeth.py. */
export const TOOTH_META: Record<string, { len: number; crown: number }> = {"11":{"len":256,"crown":108},"12":{"len":273,"crown":115},"13":{"len":289,"crown":113},"14":{"len":258,"crown":96},"15":{"len":236,"crown":87},"16":{"len":221,"crown":80},"17":{"len":209,"crown":75},"21":{"len":256,"crown":108},"22":{"len":274,"crown":115},"23":{"len":288,"crown":112},"24":{"len":259,"crown":96},"25":{"len":236,"crown":87},"26":{"len":221,"crown":80},"27":{"len":208,"crown":75},"31":{"len":277,"crown":116},"32":{"len":268,"crown":113},"33":{"len":271,"crown":106},"34":{"len":226,"crown":84},"35":{"len":229,"crown":85},"36":{"len":199,"crown":72},"37":{"len":176,"crown":63},"41":{"len":277,"crown":116},"42":{"len":269,"crown":113},"43":{"len":271,"crown":106},"44":{"len":226,"crown":84},"45":{"len":228,"crown":84},"46":{"len":197,"crown":71},"47":{"len":176,"crown":63}};
export const SPRITE = { w: 150, h: 290, occ: 130, pad: 8, pxPerMm: 8.26 };
/** Which picture stands for a tooth. The atlas has no wisdom teeth and no milk teeth, so the nearest tooth is shown a little smaller. */
export const spriteOf = (t: number) => { const q = Math.floor(t / 10), d = t % 10; if (q >= 5) return { n: (q - 4) * 10 + (d <= 3 ? d : d + 2), k: 0.8 }; return d === 8 ? { n: q * 10 + 7, k: 0.94 } : { n: t, k: 1 }; };
const isUpper = (t: number) => [1, 2, 5, 6].includes(Math.floor(t / 10)), onLeft = (t: number) => [1, 4, 5, 8].includes(Math.floor(t / 10));
const SLOT = 52, SIDE_H = 92, OCC = 41, K = SIDE_H / SPRITE.h;

function Side({ t, marks, uid }: { t: number; marks: Mark[]; uid: string }) {
  const { n, k } = spriteOf(t), up = isUpper(t), m = TOOTH_META[n], w = SPRITE.w * K * k, h = SIDE_H * k, x = (SLOT - w) / 2, y = up ? SIDE_H - h : 0, s = K * k;
  const tip = up ? SIDE_H - SPRITE.pad * s : SPRITE.pad * s, cej = up ? tip - m.crown * s : tip + m.crown * s, apex = up ? tip - m.len * s : tip + m.len * s;
  const crownBox = { x: 0, y: Math.min(tip, cej) - 1, width: SLOT, height: Math.abs(cej - tip) + 2 }, rootBox = { x: 0, y: Math.min(cej, apex) - 1, width: SLOT, height: Math.abs(apex - cej) + 2 };
  const has = (g: string) => marks.find((x) => x.glyph === g), href = `/teeth/b${n}.png`, mask = `tm${uid}${t}`;
  const gone = has('missing') || marks.find((x) => x.glyph === 'extract' && !x.dashed), implant = has('implant'), ext = has('extract'), crown = has('crown') ?? has('bridge'), veneer = has('veneer'), endo = has('endo'), frac = has('fracture'), cx = SLOT / 2, dir = up ? -1 : 1;
  return (
    <g>
      <mask id={mask} style={{ maskType: 'alpha' }}><image href={href} x={x} y={y} width={w} height={h} /></mask>
      {implant ? <>
        {/* the fixture stands where the root was; the crown of the real tooth is kept on top */}
        <g opacity={implant.dashed ? 0.6 : 1}><path d={`M${cx - 4.6} ${cej} L${cx - 3} ${apex - dir * 3} Q${cx} ${apex} ${cx + 3} ${apex - dir * 3} L${cx + 4.6} ${cej} Z`} fill="#AEB7C0" stroke={implant.color} strokeWidth="1.2" strokeDasharray={implant.dashed ? '3 2' : undefined} />
          {[0.18, 0.34, 0.5, 0.66, 0.82].map((f) => <line key={f} x1={cx - 4.4 + f * 1.4} x2={cx + 4.4 - f * 1.4} y1={cej + (apex - cej) * f} y2={cej + (apex - cej) * f - dir * 1.6} stroke="#6B7785" strokeWidth="0.9" />)}</g>
        <image href={href} x={x} y={y} width={w} height={h} clipPath={`inset(${up ? (cej - y) / h * 100 : 0}% 0 ${up ? 0 : (y + h - cej) / h * 100}% 0)`} style={{ clipPath: `inset(${up ? ((cej - y) / h) * 100 : 0}% 0 ${up ? 0 : ((y + h - cej) / h) * 100}% 0)` }} opacity={implant.dashed ? 0.55 : 1} />
      </> : <image href={href} x={x} y={y} width={w} height={h} opacity={gone ? 0.14 : 1} />}
      {!gone && endo && <rect {...rootBox} mask={`url(#${mask})`} fill={endo.color} opacity={endo.dashed ? 0.38 : 0.72}><title>{endo.title}</title></rect>}
      {!gone && crown && <rect {...crownBox} mask={`url(#${mask})`} fill={crown.color} opacity={crown.dashed ? 0.36 : 0.7}><title>{crown.title}</title></rect>}
      {!gone && veneer && <rect {...crownBox} mask={`url(#${mask})`} fill={veneer.color} opacity={veneer.dashed ? 0.22 : 0.42}><title>{veneer.title}</title></rect>}
      {has('bridge') && <rect x={-1} y={(tip + cej) / 2 - 2.5} width={SLOT + 2} height={5} rx="2.5" fill={has('bridge')!.color} opacity={has('bridge')!.dashed ? 0.45 : 0.9} />}
      {frac && <polyline points={`${cx - 7},${tip + dir * 3} ${cx - 1},${(tip + cej) / 2} ${cx - 6},${(tip + cej) / 2 + dir * 3} ${cx + 3},${cej + dir * 6}`} fill="none" stroke={frac.color} strokeWidth="1.8" strokeLinejoin="round"><title>{frac.title}</title></polyline>}
      {ext && <g stroke={ext.color} strokeWidth="2.2" strokeLinecap="round" strokeDasharray={ext.dashed ? '5 3' : undefined}><line x1={cx - 13} y1={Math.min(tip, apex) + 8} x2={cx + 13} y2={Math.max(tip, apex) - 8} /><line x1={cx + 13} y1={Math.min(tip, apex) + 8} x2={cx - 13} y2={Math.max(tip, apex) - 8} /><title>{ext.title}</title></g>}
    </g>
  );
}

function Occlusal({ t, marks, picked, onSurface, faded }: { t: number; marks: Mark[]; picked: string[]; onSurface?: (s: string) => void; faded: boolean }) {
  const { n, k } = spriteOf(t), up = isUpper(t), left = onLeft(t), a = 2, b = OCC - 2, i0 = 13.5, i1 = OCC - 13.5, w = OCC * k;
  // which surface sits on which side of the picture, for this quadrant
  const top = up ? 'B' : 'L', bottom = up ? 'L' : 'B', l = left ? 'D' : 'M', r = left ? 'M' : 'D';
  const zones: [string, string][] = [[top, `${a},${a} ${b},${a} ${i1},${i0} ${i0},${i0}`], [bottom, `${a},${b} ${b},${b} ${i1},${i1} ${i0},${i1}`], [l, `${a},${a} ${i0},${i0} ${i0},${i1} ${a},${b}`], [r, `${b},${a} ${i1},${i0} ${i1},${i1} ${b},${b}`], ['O', `${i0},${i0} ${i1},${i0} ${i1},${i1} ${i0},${i1}`]];
  const fill = (s: string) => { if (picked.includes(s)) return { fill: '#0F766E', fillOpacity: 0.5 }; const m = marks.find((x) => x.glyph === 'fill' && x.surfaces.includes(s)); return m ? { fill: m.color, fillOpacity: m.dashed ? 0.42 : 0.8 } : { fill: '#ffffff', fillOpacity: 0 }; };
  return (
    <g>
      <image href={`/teeth/o${n}.png`} x={(OCC - w) / 2} y={(OCC - w) / 2} width={w} height={w} opacity={faded ? 0.14 : 1} />
      {zones.map(([s, pts]) => <polygon key={s} data-surface={`${t}-${s}`} points={pts} {...fill(s)} stroke={picked.includes(s) ? '#0F766E' : '#5E6B78'} strokeOpacity={picked.includes(s) ? 1 : 0.28} strokeWidth={picked.includes(s) ? 1.8 : 0.7} strokeLinejoin="round" style={{ cursor: onSurface ? 'pointer' : undefined }}
        onClick={onSurface ? (e) => { e.stopPropagation(); onSurface(s); } : undefined}><title>{`${t} ${s}`}</title></polygon>)}
    </g>
  );
}

export function ToothChart({ dentition, marks, selected, picked, armed, onTooth, onSurface }: {
  dentition: 'adult' | 'child'; marks: Mark[]; selected: number | null; picked: Record<number, string[]>; armed: boolean; onTooth: (t: number) => void; onSurface?: (t: number, s: string) => void;
}) {
  const upper = dentition === 'adult' ? ADULT_UP : CHILD_UP, lower = dentition === 'adult' ? ADULT_LOW : CHILD_LOW, uid = dentition[0];
  const ROW = SIDE_H + OCC + 30, W = upper.length * SLOT + 16, H = 2 * ROW + 14;
  const of = (t: number) => marks.filter((m) => m.tooth === t);
  const tooth = (t: number, i: number, up: boolean) => {
    const ms = of(t), faded = ms.some((m) => m.glyph === 'missing' || (m.glyph === 'extract' && !m.dashed)), x = 8 + i * SLOT, badges = ms.filter((m) => m.glyph === 'badge');
    const top = up ? 0 : ROW + 14, ySide = up ? top + 18 : top + OCC + 12, yOcc = up ? top + 18 + SIDE_H + 4 : top + 6, yNum = up ? top + 12 : top + ROW - 4;
    return (
      <g key={t} data-tooth={t} role="button" tabIndex={0} aria-label={`Tooth ${t}`} aria-pressed={selected === t} onClick={() => onTooth(t)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onTooth(t)} style={{ cursor: 'pointer', outline: 'none' }}>
        <rect x={x + 1} y={top + 1} width={SLOT - 2} height={ROW - 2} rx="9" fill={selected === t ? '#E3F3F1' : 'transparent'} stroke={selected === t ? '#0F766E' : 'transparent'} strokeWidth="1.5" className="toothbg" />
        <text x={x + SLOT / 2} y={yNum} textAnchor="middle" fontSize="12" fontWeight="600" fill={selected === t ? '#0B5750' : '#55616E'}>{t}</text>
        <g transform={`translate(${x} ${ySide})`}><Side t={t} marks={ms} uid={uid} /></g>
        <g transform={`translate(${x + (SLOT - OCC) / 2} ${yOcc})`}><Occlusal t={t} marks={ms} faded={faded} picked={picked[t] ?? []} onSurface={onSurface ? (s) => onSurface(t, s) : undefined} /></g>
        {badges.slice(0, 3).map((m, bi) => <g key={m.id} transform={`translate(${x + 9 + bi * 15} ${up ? top + 26 : top + ROW - 26})`}><circle r="7" fill={m.dashed ? '#fff' : m.color} stroke={m.color} strokeWidth="1.5" strokeDasharray={m.dashed ? '2.5 2' : undefined} /><text y="3.5" textAnchor="middle" fontSize="9" fontWeight="700" fill={m.dashed ? m.color : '#fff'}>{m.label}</text><title>{m.title}</title></g>)}
      </g>
    );
  };
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', maxWidth: W * 1.25, direction: 'ltr', display: 'block', margin: '0 auto' }} role="group" aria-label="Tooth chart" className={armed ? 'chart armed' : 'chart'}>
      <line x1={W / 2} x2={W / 2} y1="4" y2={H - 4} stroke="#DDE3E8" strokeDasharray="4 4" />
      <line x1="8" x2={W - 8} y1={ROW + 7} y2={ROW + 7} stroke="#DDE3E8" />
      {upper.map((t, i) => tooth(t, i, true))}
      {lower.map((t, i) => tooth(t, i, false))}
    </svg>
  );
}
