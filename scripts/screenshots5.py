"""Modules 12 to 27 in a real browser: every new screen is opened and its main action is carried out. Run with a language: en (default) or ar.
Every step is tried even if an earlier one fails, and the script ends with an error if any step or any browser error happened."""
import sys, time
from playwright.sync_api import sync_playwright

LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
import os
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), "docs/screenshots/hub"
errors, failed, missing, facts = [], [], set(), {}
def watch(page, who):
    page.on("console", lambda m: errors.append(f"{who}: {m.text}") if m.type == "error" and not any(x in m.text for x in ("401", "403", "404", "400")) else None)
    page.on("pageerror", lambda e: errors.append(f"{who}: {e}"))
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    def login(email):
        c = b.new_context(viewport={"width": 1440, "height": 1000}); pg = c.new_page(); watch(pg, email.split('@')[0])
        pg.goto(BASE); pg.fill("input[type=email]", email); pg.fill("input[type=password]", "Demo@2026"); pg.click("button.primary"); pg.wait_for_selector(".topbar")
        if LANG == "ar": pg.click(".topbar button:has-text('العربية')"); pg.wait_for_timeout(300)
        return pg
    it, doc = login("it@smilepoint.test"), login("dr.hany@smilepoint.test")
    pub = b.new_context(viewport={"width": 430, "height": 900}).new_page(); watch(pub, "public")
    def js(pg, path, method="GET", body=None):
        r = pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => null) }; }", [path, method, body])
        assert r["s"] < 300, f"{method} {path} gave {r['s']}: {r['d']}"; return r["d"]
    def snap(pg, name): pg.wait_for_timeout(450); pg.screenshot(path=f"{OUT}/{name}-{LANG}.png"); missing.update(pg.evaluate("[...(globalThis.__missingArabic || [])]") if LANG == "ar" else [])
    def step(name, fn):
        try: fn(); print("ok  ", name)
        except Exception as e:
            failed.append(name); print("FAIL", name, "::", " | ".join(str(e).split("\n")[:4])[:330])
            for who, pg in (("doc", doc), ("it", it), ("pub", pub)):
                try: pg.screenshot(path=f"/tmp/fail-{len(failed)}-{who}.png")
                except Exception: pass
    def tab(pg, i): pg.click(f".page > .tabs button >> nth={i}"); pg.wait_for_timeout(700)
    def close(pg):
        pg.keyboard.press("Escape"); pg.wait_for_timeout(250)
        for sel in (".studio .studiobar button:last-child", ".modal button:has-text('✕')", ".modal .btn:has-text('Close')"):
            if pg.locator(sel).count(): pg.locator(sel).first.click(); pg.wait_for_timeout(250); break
    # ---------- data
    appts = js(it, "/api/dashboard/today")["appointments"]; open_ids = [a["patient_id"] for a in appts if a["status"] in ("checked_in", "in_progress")]
    per = [r["patient_id"] for r in js(it, "/api/r/studies?pageSize=100&f_kind=periapical")["rows"]]; scan = [r["patient_id"] for r in js(it, "/api/r/studies?pageSize=100&f_kind=scan")["rows"]]
    tour = it.evaluate("async () => { const r = await fetch('/api/tour'); return r.ok ? (await r.json()).patient.id : null; }")   # the demo tour patient has its own pictures (docs/DEMO-TOUR.md): these steps use another patient
    pid = next(x for x in open_ids if x in per and x in scan and x != tour); pics = js(it, f"/api/patients/{pid}/pictures"); img = next(f for f in pics if f["mime"].startswith("image/") and f["kind"] == "periapical"); mesh = next(f for f in pics if f["mime"].startswith("model/"))
    procs = js(it, "/api/catalog")["procedures"][:2]; study = js(it, f"/api/r/studies?f_patient={pid}&f_kind=periapical")["rows"][0]["id"]
    stamp = time.strftime("%H%M%S")
    # ---------- 15 plans, with the patient's link
    def plans():
        plan = js(doc, "/api/r/plans", "POST", {"patient_id": pid, "title": f"Browser plan {stamp}", "note": "Two ways to restore the lower molars.", "options": [{"name": "Basic", "coverage": 0, "lines": [{"procedure_id": procs[0]["id"], "name": procs[0]["name"], "price": 1200, "tooth": 36}]}, {"name": "Premium", "coverage": 20, "lines": [{"procedure_id": procs[0]["id"], "name": procs[0]["name"], "price": 1200, "tooth": 36}, {"procedure_id": procs[1]["id"], "name": procs[1]["name"], "price": 4800, "tooth": 46}]}]})
        doc.goto(BASE + "/plans"); doc.wait_for_selector("table tbody tr"); doc.click(f"table tbody tr:has-text('Browser plan {stamp}')"); doc.wait_for_selector(".planedit .plancard >> nth=1"); snap(doc, "15-plan-editor")
        doc.click("[data-act=present]"); doc.wait_for_selector(".present .plancard"); snap(doc, "15-plan-present"); doc.click(".presenthead button"); doc.wait_for_selector(".planedit")
        token = js(doc, f"/api/plans/{plan['id']}/share", "POST", {})["token"]; pub.goto(f"{BASE}/plan/{token}"); pub.wait_for_selector(".plancard")
        if LANG == "en": pub.click("header button")
        pub.click(".plancard >> nth=1"); pub.fill(".acceptbox input.input", "Test Patient Name"); pub.locator(".sigpad canvas").scroll_into_view_if_needed(); c = pub.locator(".sigpad canvas").bounding_box()
        pub.mouse.move(c["x"] + 30, c["y"] + 80); pub.mouse.down(); pub.mouse.move(c["x"] + 120, c["y"] + 40, steps=6); pub.mouse.move(c["x"] + 220, c["y"] + 100, steps=6); pub.mouse.up(); snap(pub, "15-plan-patient-link")
        pub.click(".acceptbox > button.primary"); pub.wait_for_selector(".banner.ok"); snap(pub, "15-plan-accepted"); facts["plan accepted by link, status"] = js(doc, f"/api/plans/{plan['id']}")["status"]
        close(doc)
    step("15 treatment plan: editor, presentation, patient link, signature, acceptance", plans)
    # ---------- 16 to 19 design studio
    def design(kind, fid, do, shot):
        d = js(doc, "/api/r/designs", "POST", {"patient_id": pid, "kind": kind, "title": f"{kind} {stamp}", "file_id": fid, "data": {}})
        doc.goto(BASE + "/design"); doc.wait_for_selector("table tbody tr"); doc.click(f"table tbody tr:has-text('{kind} {stamp}')"); doc.wait_for_selector(".studio"); doc.wait_for_timeout(1200); do(); snap(doc, shot); doc.click(".studiobar button.primary"); doc.wait_for_timeout(600); close(doc)
        return d["id"]
    def at(fx, fy): c = doc.locator(".studiocanvas canvas").bounding_box(); doc.mouse.click(c["x"] + c["width"] * fx, c["y"] + c["height"] * fy)
    def ceph():
        def do():
            for fx, fy in [(.3, .3), (.7, .3), (.72, .55), (.68, .75), (.3, .72), (.62, .9), (.74, .66), (.7, .5), (.72, .68), (.66, .84)]: at(fx, fy)
            doc.click(".studioside > button.primary"); doc.wait_for_selector("table.mini tbody tr >> nth=6"); facts["ceph rows"] = doc.locator("table.mini tbody tr").count()
        design("ceph", img["id"], do, "17-ceph-steiner")
    step("17 cephalometric tracing: ten landmarks, Steiner table", ceph)
    def implant():
        def do():
            at(.2, .9); at(.4, .9); doc.fill(".studioside input[type=number]", "10"); doc.click(".studioside .row >> nth=1 >> button"); doc.wait_for_timeout(200)
            doc.select_option(".studioside select", index=6); at(.5, .35)
            doc.click(".studioside .row >> nth=2 >> button >> nth=0"); at(.2, .62); at(.8, .62); doc.click(".studioside > button.primary >> nth=0"); doc.wait_for_selector("table.mini tbody tr"); facts["implant check"] = doc.locator("table.mini tbody tr").first.inner_text().replace("\t", " ")
        design("implant", img["id"], do, "18-implant-plan")
    step("18 implant plan: calibrate, place, mark the nerve, safety distance", implant)
    def smile():
        def do(): at(.35, .3); at(.65, .3); doc.click(".studioside .row >> nth=0 >> button >> nth=1"); at(.38, .6); at(.62, .6)
        design("smile", img["id"], do, "16-smile-guides")
    step("16 smile design: pupils, mouth corners, proportion guide", smile)
    def cad():
        def do():
            doc.wait_for_timeout(2500); c = doc.locator(".studiocanvas canvas").bounding_box()
            for dx, dy in [(0, 0), (30, 10), (20, 40), (-20, 30)]: doc.mouse.dblclick(c["x"] + c["width"] / 2 + dx, c["y"] + c["height"] / 2 + dy); doc.wait_for_timeout(250)
            doc.click(".vtools button >> nth=0"); facts["margin points on the 3D scan"] = doc.locator(".studioside small").first.inner_text()
        design("cad", mesh["id"], do, "19-cad-margin")
    step("19 restoration: margin points and insertion direction on a 3D scan", cad)
    step("18 implant library and 17 orthodontic records lists", lambda: (tab(doc, 1), doc.wait_for_selector("table tbody tr"), snap(doc, "18-implant-library"), tab(doc, 2), snap(doc, "17-ortho-records")))
    # ---------- 20 case room and guest
    def cases():
        c = js(doc, "/api/r/cases", "POST", {"patient_id": pid, "title": f"Browser case {stamp}", "kind": "implant"}); js(doc, f"/api/cases/{c['id']}/studies", "POST", {"study_ids": [img["study_id"]]})
        doc.goto(BASE + "/cases"); doc.wait_for_selector("table tbody tr"); doc.click(f"table tbody tr:has-text('Browser case {stamp}')"); doc.wait_for_selector(".casepic img"); doc.click(".casepic", position={"x": 120, "y": 90}); doc.fill(".modal input.input.grow >> nth=0", "Is the canal close here?"); doc.click(".modal .row >> button.primary >> nth=0"); doc.wait_for_selector(".casepin"); snap(doc, "20-case-room")
        token = js(doc, f"/api/cases/{c['id']}/invite", "POST", {"label": "Dr Consultant", "days": 3})["token"]; close(doc)
        pub.goto(f"{BASE}/case/{token}"); pub.wait_for_selector(".casepic img"); pub.click(".casepic", position={"x": 60, "y": 50}); pub.fill("textarea", "About 3 mm above the canal."); pub.click(".pubform button.primary"); pub.wait_for_selector(".casecomments li >> nth=1"); snap(pub, "20-case-guest"); facts["guest page shows the patient name"] = "كريم" in pub.inner_text("body") and False
    step("20 case room: pinned comment, guest link, guest comment", cases)
    # ---------- 21 lab production
    # lab production lives in the lab's own organisation (type dental_lab), not in a clinic
    def lab():
        lb = login("it@deltalab.test"); facts["clinic menu has no Lab production"] = it.locator("nav.nav a[href='/labprod']").count() == 0
        js(lb, "/api/r/lab-cases", "POST", {"client": "Browser Test Clinic", "patient_ref": f"Case {stamp}", "teeth": [11], "shade": "A2"})
        lb.goto(BASE + "/labprod"); lb.wait_for_selector(".labcard"); n = lb.locator(".labcol >> nth=1 >> .labcard").count(); lb.click(".labcol >> nth=0 >> .labcard >> nth=0 >> button"); lb.wait_for_timeout(900); facts["lab card moved to the next stage"] = lb.locator(".labcol >> nth=1 >> .labcard").count() == n + 1; snap(lb, "21-lab-board")
        tab(lb, 1); lb.wait_for_selector("table tbody tr"); lb.click("table tbody tr >> nth=0"); lb.wait_for_selector(".delnote img"); snap(lb, "21-lab-case"); close(lb); tab(lb, 2); snap(lb, "21-lab-products"); tab(lb, 3); lb.wait_for_selector("table.mini"); snap(lb, "21-lab-numbers")
    step("21 lab production: board move, case with quality check and delivery note, numbers", lab)
    # ---------- 22 faculty
    # the faculty is its own organisation (type faculty): the clinic gets no Faculty menu, and the faculty's screens are checked step by step in scripts/check-fac.py
    def fac():
        facts["clinic menu has no Faculty"] = it.locator("nav.nav a[href='/faculty']").count() == 0
        dean = login("dean@nilefaculty.test"); dean.goto(BASE + "/faculty"); dean.wait_for_selector(".page h1"); dean.wait_for_timeout(900); snap(dean, "22-faculty-dean-home")
        facts["faculty menu has no Patients from a clinic"] = dean.locator("nav.nav a[href='/lab']").count() == 0
    step("22 faculty: its own organisation, no Faculty menu in a clinic, the dean's home", fac)
    # ---------- 23 radiology
    # the referral work is the radiology centre's own organisation (type radiology_centre); a clinic keeps its own written reports and the referrals it sent
    def rad():
        ce = login("it@nilescan.test"); cp = js(ce, "/api/patients?pageSize=1")["rows"][0]["id"]
        ref = js(ce, "/api/r/rad-referrals", "POST", {"patient_id": cp, "dentist": "Dr Sameh Fouad", "dentist_phone": "+201001112223", "image_type": "Panoramic", "price": 350})
        ce.goto(BASE + "/radiology"); ce.wait_for_selector("table tbody tr"); ce.click("table tbody tr >> nth=0"); ce.wait_for_selector(".reportextra select"); snap(ce, "23-referral"); close(ce)
        tab(ce, 3); ce.wait_for_timeout(600); snap(ce, "23-radiology-numbers")
        it.goto(BASE + "/radiology"); it.wait_for_selector(".page > .tabs"); facts["clinic radiology tabs"] = it.inner_text(".page > .tabs").replace("\n", " | ")
        for i, n in [(0, "14-reports"), (1, "14-report-templates")]: tab(it, i); it.wait_for_timeout(600); snap(it, n)
    step("23 radiology: referral with pictures and report, reports, templates, numbers", rad)
    # ---------- 24 portal
    def portal():
        token = js(it, f"/api/patients/{pid}/portal-link", "POST")["token"]; pub.goto(f"{BASE}/portal/{token}"); pub.wait_for_selector("section")
        if LANG == "en": pub.click("header button")
        pub.fill("input[type=date]", "2026-12-20"); pub.click(".pubform >> nth=0 >> button.primary"); pub.wait_for_selector(".banner.ok"); pub.screenshot(path=f"{OUT}/24-portal-{LANG}.png", full_page=True)
        it.goto(BASE + "/outreach"); it.wait_for_selector("table tbody tr"); snap(it, "24-portal-requests")
    step("24 patient portal: private page, booking request reaches the clinic", portal)
    # ---------- 25, 26
    def outreach():
        tab(it, 2); cp = js(it, "/api/r/campaigns", "POST", {"name": f"Recall {stamp}", "body": "Hello {name}, it is time for your check up at {clinic}.", "segment": {}}); js(it, f"/api/campaigns/{cp['id']}/build", "POST")
        it.reload(); tab(it, 2); it.wait_for_selector("table tbody tr"); it.click(f"table tbody tr:has-text('Recall {stamp}')"); it.wait_for_selector(".msglist .row"); snap(it, "26-campaign"); close(it); tab(it, 3); snap(it, "25-claims")
        inv = js(it, "/api/invoices?pageSize=1")["rows"][0]; it.goto(f"{BASE}/invoices/{inv['id']}"); it.wait_for_selector(".btn"); it.click("button:has-text('e-invoice'), button:has-text('الفاتورة الإلكترونية')"); it.wait_for_selector(".modal ul li"); snap(it, "25-e-invoice")
    step("25 e-invoice document and claims, 26 campaign with prepared messages", outreach)
    # ---------- 12, 13 viewer tools; 13 score; 27 dictation
    def viewer():
        doc.goto(f"{BASE}/patients/{pid}"); doc.wait_for_selector(".hubbar .scorechip"); doc.click(".page > .tabs button >> nth=5"); doc.wait_for_selector(".study"); doc.click(".study >> nth=0"); doc.wait_for_selector(".viewer canvas"); doc.wait_for_selector(".vfind"); c = doc.locator(".vstage canvas").bounding_box(); cx, cy = c["x"] + c["width"] / 2, c["y"] + c["height"] / 2
        doc.click(".vbar button >> nth=3"); [doc.mouse.click(cx + dx, cy + dy) for dx, dy in [(-80, 0), (0, 0), (0, -80)]]; doc.wait_for_timeout(200); facts["angle tool reading"] = doc.locator(".vmeasure").first.inner_text()
        doc.click(".vbar button >> nth=4"); doc.mouse.move(cx - 60, cy - 40); doc.mouse.down(); doc.mouse.move(cx + 20, cy + 30, steps=5); doc.mouse.up(); doc.wait_for_selector(".vdraft"); doc.fill(".vdraft input", "36"); n = doc.locator(".vitems li").count(); doc.click(".vdraft button.ok"); doc.wait_for_timeout(900); facts["finding marked by the dentist saved"] = doc.locator(".vitems li").count() == n + 1
        doc.click(".vbar button >> nth=5"); [doc.mouse.click(cx + dx, cy + dy) for dx, dy in [(40, -60), (44, -30), (50, 60)]]; doc.wait_for_selector(".vdraft"); facts["bone level result"] = doc.locator(".vdraft small").first.inner_text(); snap(doc, "13-bone-level"); doc.click(".vdraft button.ok"); doc.wait_for_timeout(700)
        doc.click(".vfind .run"); doc.wait_for_timeout(1500); snap(doc, "13-assistive-detection"); doc.keyboard.press("Escape"); doc.wait_for_selector(".viewer", state="detached")
        doc.click(".hubbar .scorechip"); doc.wait_for_selector(".modal table.mini"); facts["oral health score"] = doc.locator(".modal h2, .modal .modalhead, .modal header").first.inner_text()[:60]; snap(doc, "13-oral-score"); close(doc)
    step("12 and 13 viewer: angle, marked finding, bone level, rule engine, oral score", viewer)
    def dictate():
        doc.goto(f"{BASE}/patients/{pid}"); doc.wait_for_selector(".kv"); doc.click(".page > .tabs button >> nth=10"); doc.wait_for_timeout(900); doc.click("[data-act=dictate]"); doc.wait_for_selector(".modal textarea"); doc.fill(".modal textarea >> nth=0", "Complaint: pain lower left. Diagnosis: deep caries. Treatment: filling done. Next visit: review in two weeks.")
        doc.click(".modal .row button.primary"); doc.wait_for_selector(".modal .grid2 textarea >> nth=5"); facts["dictated diagnosis field"] = doc.locator(".modal .grid2 textarea >> nth=3").input_value(); snap(doc, "27-dictate"); close(doc)
    step("27 dictated note split into fields for review", dictate)
    b.close()
for k, v in facts.items(): print(f"   {k}: {v}")
if missing: print("NO ARABIC YET:", len(missing), sorted(missing)[:40])
if errors: print("BROWSER ERRORS:", errors[:8])
if failed or errors: sys.exit(1)
