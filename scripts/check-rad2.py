"""The last part of the radiology centre link, in a real browser: cancellation after the patient arrived, and credit notes.
Smile Point is the clinic, Nile Scan is the centre. This run owns its card, link, referrals and statement, and ends its link at the end.
After the patient arrived, the clinic asks the centre to cancel (the button to cancel at once is gone); the centre sees the request with its count,
refuses it with a reason the clinic reads; the clinic asks again and the centre accepts with an amount and a note, which the clinic reads with the history;
a patient who pays at the centre: the clinic is told nothing about money; the centre bills the charge and a delivered referral on a statement, the clinic
pays part, the centre makes a credit note larger than what is owed and must keep the rest as credit; the statement, the balances and the clinic's card show it.
The next statement takes the credit kept, so the run leaves no credit waiting for the next run of check-rad.py.
Needs a running server with the demo data. Run with a language: en (default) or ar. Set DH_BASE to the server address (default http://localhost:4300)
and DH_OUT for the pictures (default /tmp/rad2-shots). Ends with an error if a step failed, a browser error happened, or (Arabic) a text had no Arabic.
The small test picture is drawn by this script; nothing is read from the repository."""
import sys, os, time, struct, zlib, base64
from playwright.sync_api import sync_playwright

LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/rad2-shots")
STAMP = int(time.time()); PRICE = 400
CARD = f"Browser scan centre B {STAMP}"
AR = LANG == "ar"
T = (lambda en, ar: ar if AR else en)
errors, failed, missing = [], [], set()
os.makedirs(OUT, exist_ok=True)

def png(w, h):
    """A small real PNG: a checked pattern."""
    rows = b""
    for y in range(h): rows += b"\x00" + b"".join(bytes((200, 205, 210) if (x // 12 + y // 12) % 2 else (25, 28, 32)) for x in range(w))
    def chunk(kind, data): return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b"")
PIC = base64.b64encode(png(240, 120)).decode()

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
    def upload(pg, study):
        r = pg.evaluate("async ([s, b64]) => { const bin = atob(b64), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); const r = await fetch(`/api/studies/${s}/files`, { method: 'POST', headers: { 'content-type': 'image/png', 'x-file-name': 'pano.png' }, body: a }); return r.status; }", [study, PIC])
        assert r < 300, f"upload gave {r}"
    def step(name, fn):
        try: fn(); print("ok  ", name)
        except Exception as e: failed.append(name); print("FAIL", name, "::", " | ".join(str(e).split("\n")[:4])[:400])
    def tab(pg, en, ar): pg.click(f"[role=tab]:has-text('{T(en, ar)}')"); pg.wait_for_timeout(500)
    def close(pg):
        if pg.locator(".modal").count(): pg.keyboard.press("Escape"); pg.wait_for_timeout(250)
    def row(pg, table, n): return pg.locator(f"xpath=//table[@data-act='{table}']//tbody/tr[td[1][normalize-space()='{n}']]")

    clinic, it, centre = page(), page(), page()
    enter(clinic, "dr.hany@smilepoint.test"); enter(it, "it@smilepoint.test"); enter(centre, "it@nilescan.test")
    st = {}
    pats = [r for r in js(clinic, "/api/patients?pageSize=60&sort=file_no&dir=desc")["rows"] if r.get("phone")]
    month = time.strftime("%Y-%m")

    def send(i, payer="clinic", kind="Panoramic"):
        o = js(clinic, "/api/rad-orders", "POST", {"patient_id": pats[(STAMP + i) % len(pats)]["id"], "centre_id": st["card"], "image_type": kind, "question": f"Check {STAMP}-{i}", "payer": payer, "confirm": True})
        o = js(clinic, f"/api/rad-orders/{o['id']}"); r = next(x for x in js(centre, "/api/r/rad-referrals?f_hub=yes&pageSize=100")["rows"] if x["source_order_number"] == o["number"] and x["question"] == f"Check {STAMP}-{i}")
        js(centre, f"/api/r/rad-referrals/{r['id']}", "PATCH", {"status": "checked_in"}); return o, r
    def open_order(o):
        clinic.goto(BASE + "/radiology"); tab(clinic, "Sent to a centre", "اتبعت لمركز"); row(clinic, "rad-orders", o["number"]).wait_for(); row(clinic, "rad-orders", o["number"]).locator("td >> nth=0").click(); clinic.wait_for_selector(".modal [data-act=rad-steps], .modal [data-act=rad-cancelled]")

    def setup():
        st["card"] = js(it, "/api/r/associates", "POST", {"kind": "radiology", "name": CARD})["id"]
        js(it, f"/api/associates/{st['card']}/rad-link", "POST", {"code": js(centre, "/api/radiology/link")["code"]})
        st["link"] = next(c["id"] for c in js(centre, "/api/radiology/link")["clinics"] if "Smile" in c["clinic_name"] and not c["unlinked_at"])
        js(centre, "/api/radiology/prices", "PUT", {"image_type": "Panoramic", "price": PRICE, "link_id": st["link"]})
    step("setup: this run's card is linked to Nile Scan with its own panoramic price", setup)

    def ask():
        st["a"] = send(1); open_order(st["a"][0])
        assert not clinic.locator("[data-act=rad-cancel]").count(), "no 'cancel at once' after the patient arrived"
        clinic.click("[data-act=rad-ask-cancel]"); snap(clinic, "01-clinic-ask-the-centre")
        clinic.fill("[data-act=rad-cancel-box] .banner.warn input", "The patient wants the picture at a hospital"); clinic.click("[data-act=rad-ask-cancel-go]"); clinic.wait_for_selector("[data-cancel=asked]")
        snap(clinic, "02-clinic-request-waiting"); close(clinic)
    step("ask: after the patient arrived, the clinic asks the centre to cancel, with a reason, and sees that it waits", ask)

    def refuse():
        centre.goto(BASE + "/radiology"); centre.wait_for_selector("[data-act=rad-cancel-bar]"); assert int(centre.get_attribute("[data-act=rad-cancel-bar]", "data-waiting")) >= 1
        centre.wait_for_selector(f"[data-act=rad-cancel-bar] tr:has-text('#{st['a'][1]['number']}')"); centre.wait_for_selector("[data-mark=rad-cancel-asked]"); snap(centre, "03-centre-requests-waiting")
        centre.click(f"[data-act=rad-cancel-bar] tr:has-text('#{st['a'][1]['number']}') [data-act=rad-answer]"); centre.wait_for_selector("[data-act=rad-answer-facts]")
        m = centre.locator(".modal:has([data-act=rad-answer-facts])").last
        m.locator(".lab3mode label").nth(1).click(); m.locator("input.input").last.fill("The picture was already taken this morning"); snap(centre, "04-centre-refuse-with-reason")
        centre.click("[data-act=rad-refuse-go]"); centre.wait_for_timeout(700)
        open_order(st["a"][0]); clinic.wait_for_selector("[data-cancel=refused]"); assert "already taken" in clinic.inner_text("[data-cancel=refused]"); snap(clinic, "05-clinic-reads-the-refusal"); close(clinic)
    step("refuse: the centre sees the count and the mark on the referral, refuses with a reason, and the clinic reads it", refuse)

    def accept():
        js(clinic, f"/api/rad-orders/{st['a'][0]['id']}/cancel-request", "POST", {"reason": "Please cancel, the patient travelled"})
        centre.goto(BASE + "/radiology"); centre.wait_for_selector("[data-act=rad-cancel-bar]")
        centre.locator(f"xpath=//tbody/tr[td[1][normalize-space()='{st['a'][1]['number']}']]").first.locator("td >> nth=0").click(); centre.wait_for_selector("[data-act=rad-hubbox] [data-act=rad-requests]")
        snap(centre, "06-centre-request-inside-the-referral")
        centre.click("[data-act=rad-hubbox] [data-act=rad-answer]"); centre.wait_for_selector("[data-act=rad-answer-facts]")
        m = centre.locator(".modal:has([data-act=rad-answer-facts])").last
        m.locator("input[name=charge]").nth(2).check(); m.locator("input[type=number]").fill("120"); m.locator(".grid2 input").nth(1).fill("One picture was taken before the patient left"); snap(centre, "07-centre-accept-with-an-amount")
        centre.click("[data-act=rad-accept-go]"); centre.wait_for_timeout(800); close(centre)
        open_order(st["a"][0]); clinic.wait_for_selector("[data-cancel=accepted]"); txt = clinic.inner_text("[data-cancel=accepted]"); assert "120" in txt, txt
        clinic.wait_for_selector("[data-act=rad-cancel-log] li >> nth=3"); assert clinic.locator("[data-act=rad-cancel-log] li").count() == 4; snap(clinic, "08-clinic-accepted-with-charge-and-history"); close(clinic)
    step("accept: the clinic asks again; the centre answers from inside the referral with an amount and a note; the clinic reads the charge and the history", accept)

    def patient_pays():
        o, r = send(2, "patient"); js(clinic, f"/api/rad-orders/{o['id']}/cancel-request", "POST", {"reason": "The patient changed the plan"})
        req = js(centre, f"/api/radiology/cancel-requests?referral={r['id']}")["rows"][0]; js(centre, f"/api/radiology/cancel-requests/{req['id']}/accept", "POST", {"charge": "full"})
        open_order(o); clinic.wait_for_selector("[data-cancel=accepted]"); txt = clinic.inner_text("[data-cancel=accepted]"); assert str(PRICE) not in txt, txt; snap(clinic, "09-clinic-patient-pays-no-amount"); close(clinic)
    step("patient pays: the centre accepts with the full price, and the clinic reads no amount", patient_pays)

    def deliver(r):
        study = js(centre, "/api/r/studies", "POST", {"patient_id": r["patient_id"], "kind": "panoramic", "title": f"Picture {STAMP}"})["id"]; upload(centre, study)
        js(centre, f"/api/r/rad-referrals/{r['id']}", "PATCH", {"study_id": study, "status": "acquired"}); js(centre, f"/api/rad-referrals/{r['id']}/deliver-pictures", "POST")

    def credit():
        o, r = send(3); st["study"] = js(centre, "/api/r/studies", "POST", {"patient_id": r["patient_id"], "kind": "panoramic", "title": f"Panoramic {STAMP}"})["id"]; upload(centre, st["study"])
        js(centre, f"/api/r/rad-referrals/{r['id']}", "PATCH", {"study_id": st["study"], "status": "acquired"}); js(centre, f"/api/rad-referrals/{r['id']}/deliver-pictures", "POST")
        s = js(centre, "/api/radiology/statements", "POST", {"link_id": st["link"], "month": month}); js(centre, f"/api/radiology/statements/{s['id']}/issue", "POST"); st["st"] = s
        assert float(s["total"]) == PRICE + 120, s["total"]
        bill = next(e for e in js(it, "/api/r/expenses?pageSize=50")["rows"] if e.get("associate_id") == st["card"])
        box = js(it, "/api/r/treasuries", "POST", {"name": f"Radiology box {STAMP}", "kind": "cash", "opening": 1000}); st["box"] = box["id"]
        st["paid"] = round(float(bill["amount"]) / 2); js(it, f"/api/expenses/{bill['id']}/pay", "POST", {"amount": st["paid"], "treasury_id": box["id"]})   # a credit left by an earlier run may already have lowered this bill
        centre.goto(BASE + "/radiology"); tab(centre, "Statements", "كشوف الحساب"); row(centre, "rad-statements", s["number"]).wait_for(); row(centre, "rad-statements", s["number"]).locator("td >> nth=0").click(); centre.wait_for_selector("[data-act=rad-statement]")
        assert T("Cancellation charge", "تكلفة إلغاء") in centre.inner_text("[data-act=rad-statement]")
        centre.click("[data-act=rad-credit]"); centre.wait_for_selector("[data-act=rad-credit-form]")
        for i in range(centre.locator("[data-act=rad-credit-form] tbody tr").count()): centre.locator("[data-act=rad-credit-form] tbody tr").nth(i).locator("button").click()
        centre.fill("[data-act=rad-credit-form] .field input", "The whole month is credited after a complaint")
        centre.wait_for_selector("[data-act=rad-credit-carry]"); assert centre.is_disabled("[data-act=rad-credit-go]"), "the rest needs a clear choice"; snap(centre, "10-centre-credit-note-larger-than-owed")
        centre.check("[data-act=rad-credit-carry] input"); centre.click("[data-act=rad-credit-go]"); centre.wait_for_selector("[data-act=rad-credits] table"); snap(centre, "11-centre-statement-with-credit-note")
        close(centre); centre.wait_for_selector("[data-act=rad-balances]"); centre.reload(); tab(centre, "Statements", "كشوف الحساب"); centre.wait_for_selector("[data-act=rad-balances]"); centre.locator("[data-act=rad-balances]").scroll_into_view_if_needed(); snap(centre, "12-centre-statements-and-balances")
        bill = next(e for e in js(it, "/api/r/expenses?pageSize=50")["rows"] if e["id"] == bill["id"]); assert float(bill["amount"]) == st["paid"] and float(bill["paid"]) == st["paid"], bill
        it.goto(BASE + "/associates"); tab(it, "Radiology centres", "مراكز الأشعة"); it.wait_for_selector(f"tr:has-text('{CARD}')"); it.click(f"tr:has-text('{CARD}') td >> nth=0"); it.wait_for_selector(".modal .radbox tr.rowlink")
        assert it.locator(".modal .radbox tr.rowlink").count() == 2; it.locator(".modal .radbox tr.rowlink").nth(0).click(); it.wait_for_selector(".modal .radbox tr.invlines"); snap(it, "13-clinic-card-credit-note"); close(it)
    step("credit: a statement with the charge and a delivered referral; the clinic pays part; a credit note above what is owed needs the 'keep the rest' choice; both sides see it", credit)
    def next_statement():
        o, r = send(4, kind="CBCT"); deliver(r)
        s = js(centre, "/api/radiology/statements", "POST", {"link_id": st["link"], "month": month}); i = js(centre, f"/api/radiology/statements/{s['id']}/issue", "POST")
        assert float(i["credit_applied"]) > 0 and float(i["bill"]) == float(s["total"]) - float(i["credit_applied"]), i
        assert all(float(x["credit_waiting"]) == 0 for x in js(centre, "/api/radiology/balances") if "Smile" in x["clinic_name"]), "the credit is used up"
        centre.goto(BASE + "/radiology"); tab(centre, "Statements", "كشوف الحساب"); row(centre, "rad-statements", s["number"]).wait_for(); row(centre, "rad-statements", s["number"]).locator("td >> nth=0").click(); centre.wait_for_selector("[data-act=rad-statement]")
        assert T("Credit from earlier credit notes", "رصيد من إشعارات خصم") in centre.inner_text("[data-act=rad-statement]"); snap(centre, "14-centre-next-statement-takes-the-credit"); close(centre)
    step("next statement: the credit kept from the credit note comes off the next statement's bill, once", next_statement)


    if st.get("card"): it.evaluate("async (id) => { await fetch(`/api/associates/${id}/rad-link`, { method: 'DELETE' }); }", st["card"])
    b.close()

if AR: print("texts without Arabic:", sorted(missing) or "none")
print("browser errors:", errors or "none"); print("failed steps:", failed or "none")
sys.exit(1 if failed or errors or (AR and missing) else 0)
