"""A radiology centre as its own organisation on the hub, in a real browser.
Smile Point is the clinic, Nile Scan is the centre (its own logins). This run owns its card, link and referrals.
The centre shows its link code; the clinic links the centre's card with it and reads the prices it pays; a dentist refers a patient from the patient file
and sees exactly what will be sent before confirming; the centre sees the referral with what the clinic sent, takes the pictures and delivers them;
the clinic sees the live state, the pictures, then the signed report and a corrected report as version 2; the clinic cancels another referral with a reason;
the centre makes and issues a monthly statement that becomes one bill in the clinic; the centre reads its numbers per clinic; the clinic ends the link.
Needs a running server with the demo data. Run with a language: en (default) or ar. Set DH_BASE to the server address (default http://localhost:4300)
and DH_OUT for the pictures (default /tmp/rad-shots). Ends with an error if a step failed, a browser error happened, or (Arabic) a text had no Arabic.
The small test picture is drawn by this script; nothing is read from the repository."""
import sys, os, time, struct, zlib, base64
from playwright.sync_api import sync_playwright

LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/rad-shots")
STAMP = int(time.time()); PRICE = 150 + STAMP % 60   # a price of this run, so the field really changes on a second run
CARD = f"Browser scan centre {STAMP}"; QUESTION = f"Pain lower left, rule out a lesion {STAMP}"
AR = LANG == "ar"
T = (lambda en, ar: ar if AR else en)
errors, failed, missing = [], [], set()
os.makedirs(OUT, exist_ok=True)

def png(w, h, rgb, rgb2):
    """A small real PNG that looks a little like a panoramic picture: a dark field with a lighter arch."""
    rows = b""
    for y in range(h):
        row = b"\x00"
        for x in range(w):
            dx, dy = (x - w / 2) / (w * 0.42), (y - h * 0.2) / (h * 0.6)
            arch = 0.75 < dx * dx + dy * dy < 1.0 and y > h * 0.25
            row += bytes(rgb2 if arch else rgb)
        rows += row
    def chunk(kind, data): return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b"")
PIC = base64.b64encode(png(360, 180, (18, 22, 26), (214, 218, 222))).decode()

with sync_playwright() as p:
    b = p.chromium.launch()
    def page():
        pg = b.new_context(viewport={"width": 1360, "height": 950}).new_page()
        pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and not any(x in m.text for x in ("401", "403", "404", "400")) else None)
        pg.on("pageerror", lambda e: errors.append(str(e))); return pg
    def enter(pg, email):
        pg.goto(BASE)
        if AR: pg.click("button:has-text('العربية')"); pg.wait_for_timeout(200)
        pg.fill("input[type=email]", email); pg.fill("input[type=password]", "Demo@2026"); pg.click("form button.primary"); pg.wait_for_selector(".topbar")
        if AR and pg.locator(".topbar button:has-text('العربية')").count(): pg.click(".topbar button:has-text('العربية')"); pg.wait_for_timeout(300)
    def snap(pg, name):
        pg.wait_for_timeout(400); pg.screenshot(path=f"{OUT}/{name}-{LANG}.png"); missing.update(pg.evaluate("[...(globalThis.__missingArabic || [])]") if AR else [])
    def js(pg, path, method="GET", body=None, ok=True):
        r = pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => null) }; }", [path, method, body])
        assert (r["s"] < 300) == ok, f"{method} {path} gave {r['s']}: {r['d']}"; return r["d"]
    def upload(pg, study, name):
        r = pg.evaluate("async ([s, n, b64]) => { const bin = atob(b64), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); const r = await fetch(`/api/studies/${s}/files`, { method: 'POST', headers: { 'content-type': 'image/png', 'x-file-name': encodeURIComponent(n) }, body: a }); return r.status; }", [study, name, PIC])
        assert r < 300, f"upload gave {r}"
    def step(name, fn):
        try: fn(); print("ok  ", name)
        except Exception as e: failed.append(name); print("FAIL", name, "::", " | ".join(str(e).split("\n")[:4])[:400])
    def tab(pg, en, ar): pg.click(f"[role=tab]:has-text('{T(en, ar)}')"); pg.wait_for_timeout(500)
    def close(pg):
        if pg.locator(".modal").count(): pg.keyboard.press("Escape"); pg.wait_for_timeout(250)

    clinic, it, centre, radio = page(), page(), page(), page()
    enter(clinic, "dr.hany@smilepoint.test"); enter(it, "it@smilepoint.test"); enter(centre, "it@nilescan.test"); enter(radio, "dr.radiology@nilescan.test")
    st = {}
    st["patient"] = [r for r in js(clinic, "/api/patients?pageSize=40&sort=file_no&dir=desc")["rows"] if r.get("phone")][STAMP % 20]
    month = time.strftime("%Y-%m")

    def link():
        centre.goto(BASE + "/radiology"); tab(centre, "Linked clinics", "العيادات المربوطة"); centre.wait_for_selector("[data-act=rad-code]"); st["code"] = centre.inner_text("[data-act=rad-code]").strip(); snap(centre, "01-centre-link-code")
        st["card"] = js(it, "/api/r/associates", "POST", {"kind": "radiology", "name": CARD})["id"]
        it.goto(BASE + "/associates"); tab(it, "Radiology centres", "مراكز الأشعة"); it.wait_for_selector(f"tr:has-text('{CARD}')"); it.click(f"tr:has-text('{CARD}') td >> nth=0"); it.wait_for_selector(".modal .radbox")
        it.fill(".modal .radbox input", "AAAA-BBBB"); it.click("[data-act=rad-link]"); it.wait_for_selector(".modal .radbox .banner.err"); snap(it, "02-clinic-wrong-code")
        it.fill(".modal .radbox input", st["code"]); it.click("[data-act=rad-link]"); it.wait_for_selector(f"tr:has-text('{CARD}')"); it.wait_for_timeout(500)
        if not it.locator(".modal .radbox").count(): it.click(f"tr:has-text('{CARD}') td >> nth=0")
        it.wait_for_selector(".modal .radbox .banner.ok"); it.wait_for_selector(".modal .radbox table.mini"); snap(it, "03-clinic-card-linked-with-prices"); close(it)
        centre.reload(); tab(centre, "Linked clinics", "العيادات المربوطة"); centre.wait_for_selector("[data-act=rad-clinics] tr:has-text('Smile Point')")
        st["link"] = next(c["id"] for c in js(centre, "/api/radiology/link")["clinics"] if "Smile" in c["clinic_name"] and not c["unlinked_at"])
    step("link: the centre shows its code; the clinic's wrong code is refused with a sentence; the right code links the card and shows the prices", link)

    def prices():
        tab(centre, "Prices for clinics", "أسعار العيادات"); centre.wait_for_selector("[data-act=rad-prices]"); centre.select_option("[data-act=rad-price-clinic]", st["link"]); centre.wait_for_selector("[data-act=rad-prices] th >> nth=2")
        centre.wait_for_timeout(600); centre.fill("[data-act=rad-prices] input[aria-label='Panoramic clinic']", ""); centre.fill("[data-act=rad-prices] input[aria-label='Panoramic clinic']", str(PRICE)); centre.click("[data-act=rad-price-save-Panoramic-c]"); centre.wait_for_timeout(600); snap(centre, "04-centre-price-for-one-clinic")
        mine = js(clinic, f"/api/associates/{st['card']}/rad-prices"); assert float(next(x for x in mine["types"] if x["image_type"] == "Panoramic")["price"]) == PRICE
    step("prices: the centre gives this clinic its own price for a panoramic picture, and the clinic reads it", prices)

    def refer():
        clinic.goto(f"{BASE}/patients/{st['patient']['id']}"); clinic.wait_for_selector("[data-act=rad-refer]"); clinic.click("[data-act=rad-refer]"); clinic.wait_for_selector(".modal .radform")
        clinic.select_option(".modal .radform select >> nth=0", st["card"]); clinic.fill("[data-act=rad-question]", QUESTION); clinic.select_option("[data-act=rad-payer]", "clinic")
        clinic.fill(".modal .radform input[placeholder='36, 37']", "36, 37"); clinic.wait_for_timeout(500); snap(clinic, "05-clinic-referral-form")
        clinic.click("[data-act=rad-next]"); clinic.wait_for_selector("[data-act=rad-crosses]"); facts = clinic.inner_text("[data-act=rad-crosses]"); assert st["patient"]["name"] in facts and QUESTION in facts, facts[:200]
        snap(clinic, "06-clinic-what-will-be-sent"); clinic.click("[data-act=rad-confirm]"); clinic.wait_for_selector("[data-act=rad-sent]"); snap(clinic, "07-clinic-referral-sent"); close(clinic)
        st["order"] = next(o for o in js(clinic, f"/api/rad-orders?patient={st['patient']['id']}") if o["question"] == QUESTION)
        clinic.goto(BASE + "/radiology"); tab(clinic, "Sent to a centre", "اتبعت لمركز"); clinic.wait_for_selector(f"[data-act=rad-orders] tr:has-text('{st['patient']['name']}')"); snap(clinic, "08-clinic-sent-list")
    step("refer: the dentist fills the referral on the patient file, checks exactly what will be sent, confirms, and finds it in the sent list", refer)

    def at_centre():
        rows = js(centre, "/api/r/rad-referrals?f_hub=yes&pageSize=50")["rows"]; st["ref"] = next(r for r in rows if r["source_order_number"] == st["order"]["number"] and r["question"] == QUESTION)
        assert st["ref"]["patient"] == st["patient"]["name"] and st["ref"]["status"] == "received"
        centre.goto(BASE + "/radiology"); centre.wait_for_selector(f"tr:has-text('{st['patient']['name']}')"); snap(centre, "09-centre-referral-list")
        centre.click(f"tr:has-text('{st['patient']['name']}') td >> nth=0"); centre.wait_for_selector("[data-act=rad-hubbox]"); box = centre.inner_text("[data-act=rad-hubbox]"); assert "Smile Point" in box and QUESTION in box
        centre.fill("[data-act=rad-book] input[type=datetime-local]", time.strftime("%Y-%m-%dT10:30", time.localtime(time.time() + 86400))); centre.click("[data-act=rad-book-go]"); centre.wait_for_selector("[data-act=rad-msg]")
        snap(centre, "10-centre-what-the-clinic-sent-and-booking")
        mine = lambda: next(o for o in js(clinic, f"/api/rad-orders?patient={st['patient']['id']}") if o["id"] == st["order"]["id"])
        assert mine()["state"] == "booked" and mine()["booked_for"], "the clinic sees the booking"
        centre.click("[data-act=rad-arrived]"); centre.wait_for_timeout(700); assert mine()["state"] == "arrived", "the clinic sees that the patient arrived"; close(centre)
        st["study"] = js(centre, "/api/r/studies", "POST", {"patient_id": st["ref"]["patient_id"], "kind": "panoramic", "title": f"Panoramic {STAMP}"})["id"]; upload(centre, st["study"], "panoramic.png")
        js(centre, f"/api/r/rad-referrals/{st['ref']['id']}", "PATCH", {"study_id": st["study"], "status": "acquired"})
        centre.reload(); centre.wait_for_selector(f"tr:has-text('{st['patient']['name']}')"); centre.click(f"tr:has-text('{st['patient']['name']}') td >> nth=0"); centre.wait_for_selector("[data-act=rad-deliver-pictures]")
        centre.click("[data-act=rad-deliver-pictures]"); centre.wait_for_selector("[data-act=rad-msg]"); snap(centre, "11-centre-pictures-delivered"); close(centre)
    step("centre: the referral arrives with what the clinic sent; booked, arrived, pictures taken, then 'Deliver pictures now'", at_centre)

    def result():
        alerts = [a for a in js(clinic, "/api/alerts") if a["kind"] == "rad_result" and a["id"] == st["order"]["id"]]; assert len(alerts) == 1, "the clinic gets an alert for the result"
        clinic.goto(BASE + "/radiology"); tab(clinic, "Sent to a centre", "اتبعت لمركز"); clinic.wait_for_selector(f"[data-act=rad-orders] tr:has-text('{st['patient']['name']}')"); clinic.click(f"[data-act=rad-orders] tr:has-text('{st['patient']['name']}') td >> nth=0")
        clinic.wait_for_selector("[data-act=rad-result] .photothumb img"); clinic.wait_for_timeout(600); assert clinic.evaluate("document.querySelector('[data-act=rad-result] .photothumb img').naturalWidth") == 360, "the delivered picture really shows"
        snap(clinic, "12-clinic-pictures-arrived-report-to-follow"); close(clinic)
        rep = js(radio, "/api/r/reports", "POST", {"patient_id": st["ref"]["patient_id"], "study_id": st["study"], "title": f"Panoramic report {STAMP}", "findings": "Periapical radiolucency at 36.", "impression": "Chronic apical periodontitis 36.", "recommendations": "Endodontic assessment."})
        js(radio, f"/api/reports/{rep['id']}/sign", "POST")
        fix = js(radio, "/api/r/reports", "POST", {"patient_id": st["ref"]["patient_id"], "study_id": st["study"], "title": f"Panoramic report {STAMP}", "findings": "Periapical radiolucency at 37, not 36.", "impression": "Chronic apical periodontitis 37."})
        js(radio, f"/api/reports/{fix['id']}/sign", "POST")
        clinic.reload(); tab(clinic, "Sent to a centre", "اتبعت لمركز"); clinic.wait_for_selector(f"[data-act=rad-orders] tr:has-text('{st['patient']['name']}')"); clinic.click(f"[data-act=rad-orders] tr:has-text('{st['patient']['name']}') td >> nth=0")
        clinic.wait_for_selector("[data-act=rad-reports] tbody tr >> nth=1"); assert clinic.locator("[data-act=rad-reports] tbody tr").count() == 2, "two versions of the report, both kept"
        clinic.click("[data-act=rad-reports] tbody tr >> nth=0 >> button"); clinic.wait_for_selector(".radtext"); assert "37" in clinic.inner_text(".radtext"); snap(clinic, "13-clinic-report-and-corrected-version"); close(clinic)
        mine = js(clinic, f"/api/r/studies?f_patient={st['patient']['id']}&pageSize=50")["rows"]; assert any("from Nile Scan" in (x.get("title") or "") for x in mine), "the delivered study is in the patient's imaging list"
    step("result: the clinic gets an alert, sees the delivered picture, then the signed report and the corrected report as version 2", result)

    def cancel():
        o = js(clinic, "/api/rad-orders", "POST", {"patient_id": st["patient"]["id"], "centre_id": st["card"], "image_type": "CBCT", "question": f"To cancel {STAMP}", "payer": "patient", "confirm": True})
        clinic.reload(); tab(clinic, "Sent to a centre", "اتبعت لمركز"); clinic.wait_for_selector(f"[data-act=rad-orders] tr:has-text('#') >> nth=0"); clinic.click(f"[data-act=rad-orders] tbody tr >> nth=0 >> td >> nth=0"); clinic.wait_for_selector("[data-act=rad-cancel]")
        snap(clinic, "14-clinic-referral-steps"); clinic.click("[data-act=rad-cancel]"); clinic.fill(".modal .banner.warn input", "The patient travelled"); clinic.click("[data-act=rad-cancel-go]"); clinic.wait_for_selector("[data-act=rad-cancelled]"); snap(clinic, "15-clinic-cancelled"); close(clinic)
        seen = next(r for r in js(centre, "/api/r/rad-referrals?f_hub=yes&pageSize=50")["rows"] if r["source_order_number"] == o["number"]); assert seen["status"] == "cancelled" and "The patient travelled" in seen["cancel_reason"]
        late = js(clinic, f"/api/rad-orders/{st['order']['id']}/cancel", "POST", {"reason": "too late"}, ok=False); assert "cancel" in (late.get("message") or "").lower()
    step("cancel: the clinic cancels a referral that is not booked yet with a reason the centre reads; a delivered one is refused", cancel)

    def statement():
        centre.goto(BASE + "/radiology"); tab(centre, "Statements", "كشوف الحساب"); centre.select_option("[data-act=rad-st-clinic]", st["link"]); centre.wait_for_selector(f"[data-act=rad-billable] tr:has-text('#{st['ref']['number']}')"); snap(centre, "16-centre-what-can-be-billed")
        centre.click("[data-act=rad-st-make]"); centre.wait_for_selector("[data-act=rad-statement]"); snap(centre, "17-centre-statement-draft"); centre.click("[data-act=rad-st-issue]"); centre.click("[data-act=rad-st-issue-go]"); centre.wait_for_timeout(900)
        assert T("Unpaid", "غير مدفوع") in centre.inner_text("[data-act=rad-statement]"); snap(centre, "18-centre-statement-issued"); close(centre)
        bills = [e for e in js(it, "/api/r/expenses?pageSize=30")["rows"] if (e.get("title") or "").startswith("Radiology statement") and e.get("associate_id") == st["card"]]; assert len(bills) == 1, f"one bill in the clinic, found {len(bills)}"
        it.goto(BASE + "/associates"); tab(it, "Radiology centres", "مراكز الأشعة"); it.wait_for_selector(f"tr:has-text('{CARD}')"); it.click(f"tr:has-text('{CARD}') td >> nth=0"); it.wait_for_selector(".modal .radbox tr.rowlink"); it.click(".modal .radbox tr.rowlink"); it.wait_for_selector(".modal .radbox tr.invlines"); snap(it, "19-clinic-statement-on-the-card"); close(it)
        tab(centre, "Numbers", "الأرقام"); centre.wait_for_selector("[data-act=rad-clinic-stats] tr:has-text('Smile Point')"); snap(centre, "20-centre-numbers-per-clinic")
    step("money: the centre bills the delivered referral on a monthly statement, issues it, and the clinic finds one bill and the statement on the card", statement)

    def unlink():
        it.goto(BASE + "/associates"); tab(it, "Radiology centres", "مراكز الأشعة"); it.wait_for_selector(f"tr:has-text('{CARD}')"); it.click(f"tr:has-text('{CARD}') td >> nth=0"); it.wait_for_selector("[data-act=rad-unlink]"); it.click("[data-act=rad-unlink]"); it.wait_for_timeout(700)
        if not it.locator(".modal .radbox").count(): it.click(f"tr:has-text('{CARD}') td >> nth=0")
        it.wait_for_selector("[data-act=rad-link]"); snap(it, "21-clinic-link-ended"); close(it)
        js(clinic, "/api/rad-orders", "POST", {"patient_id": st["patient"]["id"], "centre_id": st["card"], "image_type": "Panoramic", "question": "after the link ended", "confirm": True}, ok=False)
        kept = next(o for o in js(clinic, f"/api/rad-orders?patient={st['patient']['id']}") if o["id"] == st["order"]["id"]); assert kept["state"] == "delivered" and kept["study_id"], "what was delivered stays"
    step("unlink: the clinic ends the link; new referrals are refused and what was delivered stays", unlink)

    # leave no live link behind, whatever happened above, so the next run can link again
    if st.get("card"): it.evaluate("async (id) => { await fetch(`/api/associates/${id}/rad-link`, { method: 'DELETE' }); }", st["card"])
    b.close()

if AR: print("texts without Arabic:", sorted(missing) or "none")
print("browser errors:", errors or "none"); print("failed steps:", failed or "none")
sys.exit(1 if failed or errors or (AR and missing) else 0)
