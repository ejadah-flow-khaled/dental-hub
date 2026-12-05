"""Browser check of restoration design, stage 3: propose a crown from the tooth library, adjust it, save it, download it as STL and send it to the lab.
Needs a running server (DH_BASE, default http://localhost:4300) with the demo data, and the outlines file written by
  node scripts/make-crown-library.mjs --outlines /tmp/cad3-outlines.json        (DH_OUTLINES, default /tmp/cad3-outlines.json)
The margin line used here is the real cervical outline of one tooth of the sample scan (the anatomy atlas), so the proposed crown must land on the real crown of that tooth.
Ends with an error if any step fails or the browser logs an error. Pictures go to DH_OUT (default /tmp/cad3-shots)."""
import json, os, struct, sys
from playwright.sync_api import sync_playwright

BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/cad3-shots")
OUTLINES, TOOTH = json.load(open(os.environ.get("DH_OUTLINES", "/tmp/cad3-outlines.json"))), os.environ.get("DH_TOOTH", "36")
os.makedirs(OUT, exist_ok=True); errors, failed, seen = [], [], {}
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    pg = b.new_context(viewport={"width": 1440, "height": 1000}, accept_downloads=True).new_page()
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and not any(x in m.text for x in ("401", "403", "404", "400")) else None)
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(BASE); pg.fill("input[type=email]", "dr.hany@smilepoint.test"); pg.fill("input[type=password]", "Demo@2026"); pg.click("button.primary"); pg.wait_for_selector(".topbar")
    def js(path, method="GET", body=None):
        res = pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => null) }; }", [path, method, body])
        assert res["s"] < 300, f"{method} {path} gave {res['s']}: {res['d']}"; return res["d"]
    def step(name, fn):
        try: fn(); print("ok  ", name)
        except Exception as e: failed.append(name); print("FAIL", name, "::", " | ".join(str(e).split("\n")[:4])[:400])
    def slide(k, v): pg.evaluate("([k, v]) => { const el = document.querySelector(`[data-act=crown-${k}]`); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(v)); el.dispatchEvent(new Event('input', { bubbles: true })); }", [k, v])
    def shot(name): pg.wait_for_timeout(900); pg.screenshot(path=os.path.join(OUT, name))
    def read_stl(path):
        raw = open(path, "rb").read(); n = struct.unpack("<I", raw[80:84])[0]; assert len(raw) == 84 + n * 50, f"not a whole binary STL: {len(raw)} bytes for {n} triangles"
        pts = [struct.unpack("<3f", raw[84 + t * 50 + 12 + v * 12: 84 + t * 50 + 24 + v * 12]) for t in range(n) for v in range(3)]
        lo, hi = [min(q[i] for q in pts) for i in range(3)], [max(q[i] for q in pts) for i in range(3)]; return n, lo, hi
    tag, margin, direction = os.urandom(3).hex(), OUTLINES[TOOTH]["margin"], OUTLINES[TOOTH]["direction"]
    centre = [sum(q[i] for q in margin) / len(margin) for i in range(3)]

    def make():
        scans = js("/api/r/studies?f_kind=scan&limit=50")["rows"]; f = None
        for s in scans:
            f = next((x for x in js(f"/api/patients/{s['patient_id']}/pictures") if x["name"] == "teeth-atlas.stl"), None)
            if f: seen["patient"] = s["patient_id"]; break
        assert f, "no sample scan"; seen["file"] = f["id"]
        d = js("/api/r/designs", "POST", {"patient_id": seen["patient"], "kind": "cad", "title": f"Crown check {tag}", "file_id": f["id"], "data": {"margin": margin, "direction": direction, "notes": "Zirconia, A2"}}); seen["id"] = d["id"]
        seen["server"] = js("/api/cad/propose", "POST", {"design_id": d["id"], "tooth": TOOTH})
    step("a restoration design with a margin around a real tooth of the sample scan", make)

    def open_it(): pg.goto(BASE + "/design"); pg.click(f"tr:has-text('Crown check {tag}')"); pg.wait_for_selector(".studiobar"); pg.wait_for_function("document.querySelector('.vcaption')?.textContent.includes('×')", timeout=60000)
    def propose():
        open_it(); assert "Contacts, bite and thickness are not checked" in pg.inner_text("[data-act=crown-note]")
        pg.click("[data-act=crown-propose]"); pg.wait_for_selector("text=Choose the tooth number first")
        pg.select_option("[data-act=crown-tooth]", TOOTH); pg.click("[data-act=crown-propose]"); pg.wait_for_selector("[data-act=crown-fit]"); seen["fit"] = pg.inner_text("[data-act=crown-fit]"); seen["warnings"] = pg.locator("[data-act=crown-warning]").all_inner_texts()
        assert any("0.6 to 1.6" in w for w in seen["warnings"]), "the sample scan is not in millimetres, so the scale warning must show"
        shot("cad3-1-proposal-whole-scan.png"); pg.click("button:has-text('Zoom to the crown')"); shot("cad3-2-proposal-zoom.png")
        # the margin is the real outline of this tooth, so the crown lies exactly in the surface of the scan: mesh lines on the scan let it show through, and 6 percent larger it wraps the real crown
        pg.click("button:has-text('Side')"); pg.click("button:has-text('Zoom to the crown')"); pg.click("button:has-text('Mesh lines')"); shot("cad3-3-proposal-side-mesh-lines.png"); pg.click("button:has-text('Mesh lines')")
        slide("scale", 1.06); shot("cad3-3b-six-percent-larger.png"); slide("scale", 1)
    step("propose a crown: note, fit numbers and warnings on the screen", propose)

    def exact():
        pg.click("[data-act=crown-save]"); pg.wait_for_selector("text=The crown was saved with the design"); d = js(f"/api/designs/{seen['id']}"); c = d["data"]["crown"]
        assert c["matrix"] == seen["server"]["transform"]["matrix"], "the matrix built on the screen is not the matrix of the server"; assert c["checked"]["contacts"] is False and c["method"] == "rules"; seen["v1"] = d["version"]
    step("without adjustment the screen builds exactly the matrix of the server, and saving raises the design version", exact)

    def stl_first():
        with pg.expect_download() as dl: pg.click("[data-act=crown-stl]")
        path = os.path.join(OUT, "crown-proposal.stl"); dl.value.save_as(path); n, lo, hi = read_stl(path); seen["stl"] = (n, lo, hi)
        lib = json.load(open(os.path.join(os.path.dirname(__file__), "..", "web", "public", "crowns", "index.json")))["teeth"][TOOTH]; assert n == lib["triangles"], f"{n} triangles, the library crown has {lib['triangles']}"
        mid = [(lo[i] + hi[i]) / 2 for i in range(3)]; size = max(hi[i] - lo[i] for i in range(3)); far = sum((mid[i] - centre[i]) ** 2 for i in range(3)) ** 0.5
        assert 0.05 < size < 0.2, f"crown size {size} in scan units"; assert far < size, f"the crown is {far} away from the margin"
        # the biting side of the crown must be on the side the insertion direction points to
        assert sum((mid[i] - centre[i]) * direction[i] for i in range(3)) > 0, "the crown is upside down"
    step("download the crown as STL: a whole binary STL, as many triangles as the library crown, at the margin, the right way up", stl_first)

    def adjust():
        w = seen["server"]["fit"]["width"]; slide("dz", round(w * 0.3, 5)); slide("rot", 40); slide("scale", 1.2); slide("height", 0.8); shot("cad3-4-adjusted.png")
        with pg.expect_download() as dl: pg.click("[data-act=crown-stl]")
        path = os.path.join(OUT, "crown-adjusted.stl"); dl.value.save_as(path); n, lo, hi = read_stl(path); n0, lo0, hi0 = seen["stl"]; assert n == n0
        m0, m1 = [(lo0[i] + hi0[i]) / 2 for i in range(3)], [(lo[i] + hi[i]) / 2 for i in range(3)]; lift = sum((m1[i] - m0[i]) * direction[i] for i in range(3)); assert lift > w * 0.1, f"moving along the insertion direction lifted the crown by {lift}"
        pg.click("[data-act=crown-save]"); pg.wait_for_selector(f"text=Design version: {seen['v1'] + 1}"); c = js(f"/api/designs/{seen['id']}")["data"]["crown"]; assert c["adjust"]["rot"] == 40 and c["adjust"]["scale"] == 1.2 and c["matrix"] != seen["server"]["transform"]["matrix"]
        pg.click("[data-act=crown-reset]"); slide("dz", 0); shot("cad3-5-back-to-proposal.png")
    step("adjust with the sliders, download again, save as the next version, go back to the proposal", adjust)

    def lab():
        pg.click("[data-act=crown-lab]"); pg.wait_for_selector("text=The crown file was added as a design file version", timeout=30000); d = js(f"/api/designs/{seen['id']}"); v = d["data"]["versions"]
        assert len(v) == 1 and v[0]["name"] == f"crown-{TOOTH}-shape-proposal.stl" and "not checked" in v[0]["note"]; assert pg.locator(".cadversions li").count() == 1
        orders = js(f"/api/r/lab-orders?q=Crown check {tag}")["rows"]; assert len(orders) == 1 and int(TOOTH) in orders[0]["teeth"] and "not checked" in orders[0]["note"], orders
        pg.click(".cadversions button:has-text('Open in 3D')"); pg.wait_for_function("document.querySelector('.vcaption')?.textContent.includes('crown-')", timeout=30000); pg.wait_for_function("document.querySelector('.vcaption')?.textContent.includes('×')", timeout=30000); shot("cad3-6-file-version.png")
    step("send the crown file to the lab: a numbered design file version and a lab order", lab)

    def again():
        open_it(); pg.wait_for_selector("[data-act=crown-fit]"); assert pg.input_value("[data-act=crown-tooth]") == TOOTH; assert pg.locator(".cadversions li").count() == 1
    step("open the design again: the saved crown and the file version are there", again)
    b.close()
print("fit line:", seen.get("fit")); print("warnings:", seen.get("warnings")); print("server fit:", json.dumps(seen.get("server", {}).get("fit"))); print("first STL (triangles, low corner, high corner):", seen.get("stl"))
if errors: print("browser errors:", errors[:5])
sys.exit(1 if failed or errors else 0)
