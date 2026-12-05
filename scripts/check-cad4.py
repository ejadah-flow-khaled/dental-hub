"""Browser check of the crown check (restoration design): mark the two neighbours, add the opposing jaw, choose the material, check, read the numbers, see the coloured spots, save with the design version.
Needs a running server (DH_BASE, default http://localhost:4300) with the demo data and the sample scan (the anatomy atlas, teeth-atlas.stl), and the outlines file written by
  node scripts/make-crown-library.mjs --outlines /tmp/cad3-outlines.json        (DH_OUTLINES, default /tmp/cad3-outlines.json)
The sample scan holds both jaws of an unprepared set of teeth, in units of about 100 mm, so the margin is the real cervical outline of tooth 36 and the opposing jaw is cut out of the same file
(the upper teeth) and added to the patient as a second scan. Neighbours are the real teeth 35 and 37: a point on each is taken from its own cervical outline.
Runs in English, then in Arabic (no English text left on screen). Ends with an error if any step fails or the browser logs an error. Pictures go to DH_OUT (default /tmp/cad4-shots)."""
import base64, json, os, struct, sys
from playwright.sync_api import sync_playwright

BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/cad4-shots")
OUTLINES, TOOTH = json.load(open(os.environ.get("DH_OUTLINES", "/tmp/cad3-outlines.json"))), "36"
ATLAS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server", "sample-media", "3d", "teeth-atlas.stl")
os.makedirs(OUT, exist_ok=True); errors, failed, seen = [], [], {}

def opposing_jaw():
    """The upper teeth of the atlas as their own STL: the file is split into connected pieces and each piece goes to the tooth whose cervical outline centre is nearest."""
    raw = open(ATLAS, "rb").read(); n = struct.unpack("<I", raw[80:84])[0]; tris = [struct.unpack("<9f", raw[84 + i * 50 + 12: 84 + i * 50 + 48]) for i in range(n)]
    key = lambda x, y, z: (round(x * 1e5), round(y * 1e5), round(z * 1e5)); up, idx = list(range(n)), {}
    def find(a):
        while up[a] != a: up[a] = up[up[a]]; a = up[a]
        return a
    for i, t in enumerate(tris):
        for k in range(3):
            v = key(*t[k * 3: k * 3 + 3]); j = idx.setdefault(v, i)
            if j != i: up[find(i)] = find(j)
    pieces = {}
    for i in range(n): pieces.setdefault(find(i), []).append(i)
    centres = {f: [sum(p[i] for p in o["margin"]) / len(o["margin"]) for i in range(3)] for f, o in OUTLINES.items()}; keep = []
    for ids in pieces.values():
        c = [sum(tris[i][k] + tris[i][k + 3] + tris[i][k + 6] for i in ids) / (3 * len(ids)) for k in range(3)]
        home = min(centres, key=lambda f: sum((centres[f][k] - c[k]) ** 2 for k in range(3)))
        if home[0] in "12": keep += ids
    out = bytearray(b"upper teeth of the anatomy atlas".ljust(80, b" ")) + struct.pack("<I", len(keep))
    for i in keep: out += struct.pack("<3f", 0, 0, 0) + struct.pack("<9f", *tris[i]) + b"\0\0"
    return bytes(out), len(keep)

with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    ctx = b.new_context(viewport={"width": 1440, "height": 1000}); pg = ctx.new_page()
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and not any(x in m.text for x in ("401", "403", "404", "400")) else None)
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(BASE); pg.fill("input[type=email]", "dr.hany@smilepoint.test"); pg.fill("input[type=password]", "Demo@2026"); pg.click("button.primary"); pg.wait_for_selector(".topbar")
    def js(path, method="GET", body=None):
        res = pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => null) }; }", [path, method, body])
        assert res["s"] < 300, f"{method} {path} gave {res['s']}: {res['d']}"; return res["d"]
    def step(name, fn):
        try: fn(); print("ok  ", name)
        except Exception as e: failed.append(name); print("FAIL", name, "::", " | ".join(str(e).split("\n")[:4])[:400])
    def shot(name): pg.wait_for_timeout(1200); pg.screenshot(path=os.path.join(OUT, name))
    tag, margin, direction = os.urandom(3).hex(), OUTLINES[TOOTH]["margin"], OUTLINES[TOOTH]["direction"]
    centre = [sum(q[i] for q in margin) / len(margin) for i in range(3)]
    # a point on each neighbour: the point of its cervical outline nearest to tooth 36 (it lies on that tooth's own surface)
    near = lambda f: min(OUTLINES[f]["margin"], key=lambda q: sum((q[i] - centre[i]) ** 2 for i in range(3)))
    neighbours = [near("35"), near("37")]

    def make():
        scans = js("/api/r/studies?f_kind=scan&limit=50")["rows"]; f = None
        for s in scans:
            f = next((x for x in js(f"/api/patients/{s['patient_id']}/pictures") if x["name"] == "teeth-atlas.stl"), None)
            if f: seen["patient"] = s["patient_id"]; break
        assert f, "no sample scan"; seen["file"] = f["id"]
        d = js("/api/r/designs", "POST", {"patient_id": seen["patient"], "kind": "cad", "title": f"Crown check {tag}", "file_id": f["id"], "data": {"margin": margin, "direction": direction}}); seen["id"] = d["id"]
        data, count = opposing_jaw(); assert count > 10000, f"only {count} triangles of upper teeth"
        st = js(f"/api/designs/{d['id']}/files-study", "POST")["study_id"]
        up = pg.evaluate("async ([s, b]) => { const bytes = Uint8Array.from(atob(b), (c) => c.charCodeAt(0)); const r = await fetch(`/api/studies/${s}/files`, { method: 'POST', headers: { 'content-type': 'model/stl', 'x-file-name': 'opposing-upper-jaw.stl' }, body: bytes }); return await r.json(); }", [st, base64.b64encode(data).decode()])
        assert up.get("id"), up; seen["opp"] = up["id"]; seen["opp_triangles"] = count
    step("a design on tooth 36 of the sample scan, and the upper jaw added as a second scan", make)

    def open_it(): pg.goto(BASE + "/design"); pg.click(f"tr:has-text('Crown check {tag}')"); pg.wait_for_selector(".studiobar"); pg.wait_for_function("document.querySelector('.vcaption')?.textContent.includes('×')", timeout=60000)
    def propose():
        open_it(); pg.select_option("[data-act=crown-tooth]", TOOTH); pg.click("[data-act=crown-propose]"); pg.wait_for_selector("[data-act=check-section]")
        assert "Checked by distances on the scan. Not a design. The lab or the dentist corrects the crown." in pg.inner_text("[data-act=check-note]")
    step("propose a crown: the check section shows with its honesty line", propose)

    def pick():
        before = js(f"/api/designs/{seen['id']}")["data"]["margin"]; n0 = pg.inner_text("aside small").split(" ")[0]
        pg.click("[data-act=check-nb1]"); pg.wait_for_selector("[data-act=check-picking]")
        box = pg.locator(".vstage canvas").bounding_box(); pg.mouse.dblclick(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2); pg.wait_for_timeout(500)
        assert "✓" in pg.inner_text("[data-act=check-nb1]"), "the double click did not mark neighbour 1"; assert pg.inner_text("aside small").split(" ")[0] == n0, "the double click added a margin point instead"
        assert pg.locator("[data-act=check-picking]").count() == 0; pg.click("[data-act=check-nb-clear]"); assert "✓" not in pg.inner_text("[data-act=check-nb1]")
    step("mark a neighbour with a double click: it does not become a margin point", pick)

    def run():
        # the real neighbours: the same as two double clicks on teeth 35 and 37, given to the screen through a saved check
        pg.click("[data-act=crown-save]"); pg.wait_for_selector("text=The crown was saved with the design")
        d = js(f"/api/designs/{seen['id']}"); crown = d["data"]["crown"]; crown["check"] = {"key": "", "neighbours": neighbours, "material": "lithium_disilicate", "mm_per_unit": 100, "typed": {}, "opposing_file_id": seen["opp"]}
        js(f"/api/r/designs/{seen['id']}", "PATCH", {"data": {**d["data"], "crown": crown}})
        open_it(); pg.wait_for_selector("[data-act=check-section]"); assert "✓" in pg.inner_text("[data-act=check-nb1]") and "✓" in pg.inner_text("[data-act=check-nb2]")
        assert pg.input_value("[data-act=check-mmu]") == "100" and pg.input_value("[data-act=check-opposing]") == seen["opp"] and pg.input_value("[data-act=check-material]") == "lithium_disilicate"
        pg.click("[data-act=check-run]"); pg.wait_for_selector("[data-act=check-result]", timeout=120000)
        seen["text"] = pg.inner_text("[data-act=check-result]"); seen["server"] = js("/api/cad/check", "POST", {"design_id": seen["id"], "library_tooth": crown["library_tooth"], "matrix": crown["matrix"], "neighbours": neighbours, "opposing_file_id": seen["opp"], "material": "lithium_disilicate", "mm_per_unit": 100})
        r = seen["server"]; assert all(c["checked"] for c in r["contacts"]), r["contacts"]; assert r["bite"]["checked"] and r["thickness"]["checked"] and r["undercut"]["checked"], r
        for c, k in zip(r["contacts"], ("1", "2")): assert f"{abs(c['signed_mm']):.2f} mm" in pg.inner_text(f"[data-act=check-contact{k}]")
        assert f"{abs(r['bite']['min_clearance_mm']):.2f} mm" in pg.inner_text("[data-act=check-bite]"); assert f"{r['thickness']['min_mm']:.2f} mm" in pg.inner_text("[data-act=check-thickness]")
        assert "Ivoclar" in pg.inner_text("[data-act=check-source]"); assert not r["warnings"], r["warnings"]
        pg.click("button:has-text('Zoom to the crown')"); shot("cad4-1-check-front.png"); pg.click("button:has-text('Top')"); pg.click("button:has-text('Zoom to the crown')"); shot("cad4-2-check-top.png")
        pg.click("button:has-text('Side')"); pg.click("button:has-text('Zoom to the crown')"); shot("cad4-3-check-side.png")
    step("check the crown with the real neighbours 35 and 37 and the upper jaw: numbers on the screen match the server", run)

    def save():
        v0 = js(f"/api/designs/{seen['id']}")["version"]; pg.click("[data-act=check-save]"); pg.wait_for_selector(f"text=Design version: {v0 + 1}")
        c = js(f"/api/designs/{seen['id']}")["data"]["crown"]; assert c["check"]["contacts"][0]["verdict"] == seen["server"]["contacts"][0]["verdict"] and c["checked"]["bite"] is True and c["checked"]["thickness"] is True
        assert "map" not in c["check"]["thickness"]; open_it(); pg.wait_for_selector("[data-act=check-result]"); assert pg.locator("[data-act=check-stale]").count() == 0, "a saved check must still match the saved crown"
        pg.select_option("[data-act=check-material]", "zirconia"); pg.wait_for_selector("[data-act=check-stale]")
    step("save the check with the design: a new version; opening again shows it; a change marks it out of date", save)

    def no_bite():
        pg.select_option("[data-act=check-opposing]", ""); pg.click("[data-act=check-run]"); pg.wait_for_selector("[data-act=check-result]", timeout=120000)
        assert "No scan of the opposing jaw was added, so the bite cannot be checked" in pg.inner_text("[data-act=check-bite]")
    step("without the opposing jaw the screen says the bite cannot be checked", no_bite)

    def arabic():
        pg.goto(BASE + "/design"); pg.wait_for_selector(".topbar"); pg.click(".topbar button:has-text('العربية')"); pg.wait_for_timeout(300)
        assert pg.evaluate("document.documentElement.dir") == "rtl", "the screen did not switch to Arabic"
        pg.click(f"tr:has-text('Crown check {tag}')"); pg.wait_for_selector(".studiobar"); pg.wait_for_function("document.querySelector('.vcaption')?.textContent.includes('×')", timeout=60000)
        pg.wait_for_selector("[data-act=check-section]"); pg.select_option("[data-act=check-opposing]", seen["opp"]); pg.click("[data-act=check-run]"); pg.wait_for_selector("[data-act=check-result]", timeout=120000)
        pg.evaluate("() => document.querySelectorAll('.crowncheck details').forEach((d) => d.open = true)")
        txt = pg.evaluate("() => { const c = document.querySelector('[data-act=check-section]').cloneNode(true); c.querySelectorAll('select').forEach((x) => x.remove()); document.body.appendChild(c); const s = c.innerText; c.remove(); return s; }"); import re   # file names in the lists are data, not screen text
        left = [w for w in re.findall(r"[A-Za-z]{3,}", txt) if w not in ("STL", "IPS", "max", "CAD", "Ivoclar", "Chairside", "Zirconia")]
        assert not left, f"English left on the Arabic screen: {sorted(set(left))[:20]}"; assert "مم" in txt
        missing = pg.evaluate("[...(globalThis.__missingArabic || [])]"); assert not missing, f"texts without Arabic: {missing[:10]}"
        pg.locator(".vtools button").nth(2).click(); shot("cad4-4-arabic.png")
    step("the same check in Arabic: no English left in the check section", arabic)
    b.close()
print("screen text:", (seen.get("text") or "").replace("\n", " | ")[:900])
r = seen.get("server") or {}
print("server:", json.dumps({"contacts": [{k: c.get(k) for k in ("signed_mm", "verdict", "triangles")} for c in r.get("contacts", [])], "bite": {k: r.get("bite", {}).get(k) for k in ("min_clearance_mm", "verdict", "points_measured", "points_high", "points_in_contact")}, "thickness": {k: r.get("thickness", {}).get(k) for k in ("min_mm", "points_measured", "points_below", "share_below", "through")}, "undercut": {k: r.get("undercut", {}).get(k) for k in ("share", "triangles")}, "units": r.get("units")}))
if errors: print("browser errors:", errors[:5])
sys.exit(1 if failed or errors else 0)
