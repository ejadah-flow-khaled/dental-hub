import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';

/** 3D viewer for intraoral scans and models: STL, PLY, OBJ and glTF. Uses three.js (free, MIT licence). Loaded only when a 3D file is opened. */
/** Optional marking mode (restoration design, stage 1): double click the scan to drop points of the margin line; the insertion direction is taken from the current view. */
export type Marks = { margin: number[][]; direction?: number[] };
/** Optional crown (restoration design, stage 3): a library crown file shown in another colour, placed by a 4 by 4 matrix (column order) in the coordinates of the scan. `stlOut` receives a function that returns the placed crown as a binary STL. */
export type Crown = { url: string; matrix: number[] };
/** Optional extra surfaces shown together with the main file, each in its own colour and with its own on and off button (CBCT segmentation: one surface per structure). STL files only. */
export type Layer = { url: string; name: string; color: string };
/** Optional coloured spots drawn over everything (restoration design, crown check: contacts, bite, thin places, undercuts). */
export type Spot = { p: number[]; color: string; big?: boolean };
export default function Viewer3D({ url, mime, name, t, marks, onMarks, crown, stlOut, color, layers, spots }: { url: string; mime: string; name: string; t: (k: string) => string; marks?: Marks; onMarks?: (m: Marks) => void; crown?: Crown | null; stlOut?: { current: (() => ArrayBuffer | null) | null }; color?: string; layers?: Layer[]; spots?: Spot[] }) {
  const mk = useRef({ marks, onMarks, crown, spots }); mk.current = { marks, onMarks, crown, spots };
  const host = useRef<HTMLDivElement>(null), api = useRef<{ view: (v: string) => void; wire: (on: boolean) => void; draw: (m?: Marks) => void; dir: () => number[]; crown: (c?: Crown | null) => void; stl: () => ArrayBuffer | null; zoom: () => void; show: (n: number, on: boolean) => void; spots: (s?: Spot[]) => void } | null>(null);
  const [info, setInfo] = useState(''), [err, setErr] = useState(''), [wire, setWire] = useState(false), [off, setOff] = useState<number[]>([]);
  useEffect(() => { api.current?.draw(marks); }, [marks]);
  useEffect(() => { api.current?.crown(crown); }, [crown?.url, crown?.matrix.join(',')]);
  useEffect(() => { api.current?.spots(spots); }, [spots]);
  useEffect(() => { if (stlOut) stlOut.current = () => api.current?.stl() ?? null; return () => { if (stlOut) stlOut.current = null; }; }, [stlOut]);
  useEffect(() => {
    const el = host.current!; let live = true, frame = 0;
    let renderer: THREE.WebGLRenderer; try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { setErr('This computer cannot show 3D here. Download the file instead'); return; } renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); renderer.outputColorSpace = THREE.SRGBColorSpace; el.appendChild(renderer.domElement);
    const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(32, 1, 0.01, 5000), controls = new OrbitControls(cam, renderer.domElement); controls.enableDamping = true;
    const key = new THREE.DirectionalLight(0xffffff, 2.2), fill = new THREE.DirectionalLight(0xdfe8ff, 0.9); cam.add(key, fill); key.position.set(-0.6, 0.9, 1); fill.position.set(1, -0.2, 0.6); scene.add(cam, new THREE.HemisphereLight(0xffffff, 0x6b7785, 0.9));
    const mat = (colors: boolean, own?: string) => new THREE.MeshStandardMaterial({ color: colors ? 0xffffff : own ? new THREE.Color(own) : 0xece4d2, vertexColors: colors, roughness: 0.55, metalness: 0.02, side: THREE.DoubleSide });
    const root = new THREE.Group(); scene.add(root); let radius = 1; const centre = new THREE.Vector3();
    const size = () => { const w = el.clientWidth || 1, h = el.clientHeight || 1; renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); };
    const view = (v: string) => { const d = v === 'top' ? new THREE.Vector3(0, 1, 0.001) : v === 'side' ? new THREE.Vector3(1, 0.15, 0) : new THREE.Vector3(0.25, 0.3, 1); cam.position.copy(centre).addScaledVector(d.normalize(), radius * 3.4); cam.up.set(0, 1, 0); controls.target.copy(centre); controls.update(); };
    const pins = new THREE.Group(); scene.add(pins);
    const draw = (m?: Marks) => { pins.clear(); if (!m) return; const pts = m.margin.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
      for (const p of pts) { const b = new THREE.Mesh(new THREE.SphereGeometry(radius / 70, 12, 12), new THREE.MeshBasicMaterial({ color: 0x0f9d8f })); b.position.copy(p); pins.add(b); }
      if (pts.length > 1) pins.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.length > 2 ? [...pts, pts[0]] : pts), new THREE.LineBasicMaterial({ color: 0x0f9d8f })));
      if (m.direction) pins.add(new THREE.ArrowHelper(new THREE.Vector3(...(m.direction as [number, number, number])).normalize(), (pts.length ? pts.reduce((a, b) => a.add(b), new THREE.Vector3()).divideScalar(pts.length) : centre.clone()), radius * 0.9, 0xd97706, radius * 0.18, radius * 0.1)); };
    const ray = new THREE.Raycaster(), onDbl = (e: MouseEvent) => { const { marks: m, onMarks: cb } = mk.current; if (!cb) return; const r = renderer.domElement.getBoundingClientRect(); ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), cam);
      const hit = ray.intersectObject(root, true)[0]; if (hit) cb({ ...(m ?? { margin: [] }), margin: [...(m?.margin ?? []), [hit.point.x, hit.point.y, hit.point.z].map((v) => Math.round(v * 1000) / 1000)] }); };
    renderer.domElement.addEventListener('dblclick', onDbl);
    // the proposed crown: its own group, so that double clicks still land on the scan and not on the crown
    const crownGroup = new THREE.Group(); scene.add(crownGroup); const shapes = new Map<string, Promise<THREE.BufferGeometry>>(); let crownMesh: THREE.Mesh | null = null, crownUrl = '', want: Crown | null = null;
    const place = () => { if (crownMesh && want) { crownMesh.matrix.fromArray(want.matrix); crownMesh.updateMatrixWorld(true); } };
    const setCrown = (c?: Crown | null) => { want = c ?? null; if (!c) { crownGroup.clear(); crownMesh = null; crownUrl = ''; return; } if (c.url === crownUrl) { place(); return; } crownUrl = c.url; const u = c.url;
      if (!shapes.has(u)) shapes.set(u, fetch(u, { credentials: 'same-origin' }).then((r) => { if (!r.ok) throw new Error('The crown file could not be loaded'); return r.arrayBuffer(); }).then((b) => { let g: THREE.BufferGeometry = new STLLoader().parse(b); g.deleteAttribute('normal'); g = mergeVertices(g, 1e-4); g.computeVertexNormals(); return g; }));
      shapes.get(u)!.then((g) => { if (!live || crownUrl !== u) return; crownGroup.clear(); crownMesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x2f7fe0, roughness: 0.4, metalness: 0.05, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })); crownMesh.matrixAutoUpdate = false; crownGroup.add(crownMesh); place(); }).catch((e) => { shapes.delete(u); crownUrl = ''; if (live) setErr(e.message); }); };
    const crownStl = () => { if (!crownMesh) return null; place(); const out = new STLExporter().parse(crownMesh, { binary: true }) as unknown as DataView; return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer; };
    const zoom = () => { if (!crownMesh) return; const b = new THREE.Box3().setFromObject(crownMesh), c = b.getCenter(new THREE.Vector3()), d = new THREE.Vector3().subVectors(cam.position, controls.target).normalize(); controls.target.copy(c); cam.position.copy(c).addScaledVector(d, b.getSize(new THREE.Vector3()).length() * 2.4); controls.update(); };
    const dots = new THREE.Group(); scene.add(dots);
    const spotsOn = (l?: Spot[]) => { dots.clear(); for (const d of l ?? []) { const b = new THREE.Mesh(new THREE.SphereGeometry(radius / (d.big ? 40 : 90), 10, 10), new THREE.MeshBasicMaterial({ color: new THREE.Color(d.color), depthTest: false })); b.renderOrder = 9; b.position.set(d.p[0], d.p[1], d.p[2]); dots.add(b); } };
    api.current = { spots: spotsOn, view, wire: (on) => root.traverse((o: any) => { if (o.isMesh) o.material.wireframe = on; }), draw, dir: () => { const d = new THREE.Vector3().subVectors(cam.position, controls.target).normalize(); return [d.x, d.y, d.z].map((v) => Math.round(v * 1000) / 1000); }, crown: setCrown, stl: crownStl, zoom, show: (n, on) => root.traverse((o: any) => { if (o.isMesh && (o.userData.layer ?? 0) === n) o.visible = on; }) };
    const ro = new ResizeObserver(size); ro.observe(el); size();
    (async () => {
      try {
        const r = await fetch(url, { credentials: 'same-origin' }); if (!r.ok) throw new Error('The file could not be loaded'); const buf = await r.arrayBuffer(); if (!live) return;
        const ext = (name.split('.').pop() || '').toLowerCase(), kind = mime.includes('gltf') || ext === 'glb' ? 'glb' : mime.includes('obj') || ext === 'obj' ? 'obj' : mime.includes('ply') || ext === 'ply' ? 'ply' : 'stl';
        if (kind === 'stl') { let g: THREE.BufferGeometry = new STLLoader().parse(buf); g.deleteAttribute('normal'); g = mergeVertices(g, 1e-6); g.computeVertexNormals(); root.add(new THREE.Mesh(g, mat(false, color))); }   // STL has no shared corners, so they are joined to get a smooth surface instead of flat facets
        else if (kind === 'ply') { const g = new PLYLoader().parse(buf); root.add(new THREE.Mesh(g, mat(!!g.getAttribute('color')))); }
        else if (kind === 'obj') { const o = new OBJLoader().parse(new TextDecoder().decode(buf)); o.traverse((m: any) => { if (m.isMesh) m.material = mat(!!m.geometry.getAttribute('color')); }); root.add(o); }
        else { const g: any = await new Promise((ok, bad) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parse(buf, '', ok, bad)); g.scene.traverse((m: any) => { if (m.isMesh) m.material = mat(false); }); root.add(g.scene); }
        for (const [n, L] of (layers ?? []).entries()) { const lr = await fetch(L.url, { credentials: 'same-origin' }); if (!lr.ok) throw new Error('The file could not be loaded'); let g: THREE.BufferGeometry = new STLLoader().parse(await lr.arrayBuffer()); if (!live) return; g.deleteAttribute('normal'); g = mergeVertices(g, 1e-6); g.computeVertexNormals(); const mesh = new THREE.Mesh(g, mat(false, L.color)); mesh.userData.layer = n + 1; root.add(mesh); }
        let tris = 0; root.traverse((o: any) => { if (o.isMesh) { if (!o.geometry.getAttribute('normal')) o.geometry.computeVertexNormals(); tris += (o.geometry.index ? o.geometry.index.count : o.geometry.getAttribute('position').count) / 3; } });
        const box = new THREE.Box3().setFromObject(root), dim = box.getSize(new THREE.Vector3()); box.getCenter(centre); radius = Math.max(dim.x, dim.y, dim.z) / 2 || 1; cam.near = radius / 100; cam.far = radius * 100; cam.updateProjectionMatrix(); view('front');
        draw(mk.current.marks); setCrown(mk.current.crown); spotsOn(mk.current.spots);
        setInfo(`${Math.round(tris).toLocaleString('en-US')} ${t('triangles')} · ${dim.x.toFixed(1)} × ${dim.y.toFixed(1)} × ${dim.z.toFixed(1)}`);
      } catch (e: any) { if (live) setErr(e.message || 'This 3D file could not be opened'); }
    })();
    const loop = () => { controls.update(); renderer.render(scene, cam); frame = requestAnimationFrame(loop); }; loop();
    return () => { live = false; cancelAnimationFrame(frame); ro.disconnect(); controls.dispose(); renderer.dispose(); el.innerHTML = ''; };
  }, [url]);
  const B = ({ k, on, active }: { k: string; on: () => void; active?: boolean }) => <button className="vbtn wide" data-tool={k} aria-pressed={active} onClick={on}>{t(k)}</button>;
  return (
    <div className="vpane">
      <div className="vtools">{layers && [{ name, color: color ?? '#ece4d2' }, ...layers].map((L, n) => <button key={n} className="vbtn wide" data-layer={n} aria-pressed={!off.includes(n)} onClick={() => { const on = off.includes(n); api.current?.show(n, on); setOff(on ? off.filter((x) => x !== n) : [...off, n]); }}><span style={{ width: 10, height: 10, borderRadius: 2, background: L.color, display: 'inline-block', marginInlineEnd: 6 }} />{L.name}</button>)}{onMarks && <><B k="Set insertion direction from this view" on={() => onMarks({ ...(marks ?? { margin: [] }), direction: api.current?.dir() })} /><B k="Undo last point" on={() => onMarks({ ...(marks ?? { margin: [] }), margin: (marks?.margin ?? []).slice(0, -1) })} /></>}{crown && <B k="Zoom to the crown" on={() => api.current?.zoom()} />}<B k="Front" on={() => api.current?.view('front')} /><B k="Top" on={() => api.current?.view('top')} /><B k="Side" on={() => api.current?.view('side')} /><B k="Mesh lines" active={wire} on={() => { api.current?.wire(!wire); setWire(!wire); }} /><span className="vslider">{t('Drag to turn, scroll to zoom, right button to move')}</span></div>
      <div className="vstage" ref={host} style={{ cursor: 'grab' }}>{err && <div className="vmsg">{t(err)}</div>}</div>
      <div className="vcaption"><span>{name}</span><span>{info || t('Loading')}</span></div>
    </div>
  );
}
