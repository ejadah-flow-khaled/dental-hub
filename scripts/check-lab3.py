"""Cancelling a case that reached the lab, and the lab's photos of the finished work, in a real browser.
The two sample organisations are used (Smile Point is the clinic, Delta Dental Lab, an organisation of type dental_lab, is the lab), with a lab card, product and orders of this run's own.
The clinic asks the lab to cancel an order that is already at milling; the lab sees the request on its board with a count and accepts it with an amount;
the clinic reads the answer and the history; a second request is refused with a reason; a third is withdrawn by the clinic;
the lab adds two photos to a ready case and the clinic sees them on its order; the lab's rule "photos before shipping" is switched on and off;
the new invoice dialog offers the cancelled case with its charge.
Needs a running server with the demo data. Run with a language: en (default) or ar. Set DH_BASE to the server address (default http://localhost:4300)
and DH_OUT for the pictures (default /tmp/lab3-shots). Ends with an error if a step failed, a browser error happened, or (Arabic) a text had no Arabic.
The two small test pictures are drawn by this script; nothing is read from the repository."""
import sys, os, time, struct, zlib
from playwright.sync_api import sync_playwright

LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/lab3-shots")
STAMP = int(time.time()); PRODUCT, LABCARD = f"Browser bridge {STAMP}", f"Browser lab3 {STAMP}"
AR = LANG == "ar"
T = (lambda en, ar: ar if AR else en)
QC = {"fit": True, "shade": True, "finish": True}
errors, failed, missing = [], [], set()
os.makedirs(OUT, exist_ok=True)

def png(path, w, h, rgb, rgb2):
    """A small real PNG: a block of one colour with a lighter tooth shaped block in the middle, so the thumbnails are easy to tell apart."""
    rows = b""
    for y in range(h):
        row = b"\x00"
        for x in range(w):
            inside = w * 0.3 < x < w * 0.7 and h * 0.2 < y < h * 0.8
            row += bytes(rgb2 if inside else rgb)
        rows += row
    def chunk(kind, data): return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xffffffff)
    open(path, "wb").write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b""))
    return path
PICS = [png(f"{OUT}/work-front-{STAMP}.png", 320, 240, (40, 110, 110), (236, 232, 220)), png(f"{OUT}/work-side-{STAMP}.png", 320, 240, (70, 70, 90), (240, 236, 224))]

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
    def step(name, fn):
        try: fn(); print("ok  ", name)
        except Exception as e: failed.append(name); print("FAIL", name, "::", " | ".join(str(e).split("\n")[:4])[:400])
    def tab(pg, en, ar): pg.click(f"[role=tab]:has-text('{T(en, ar)}')"); pg.wait_for_timeout(500)
    def open_order(key):   # the clinic opens one of its lab orders from the list
        clinic.goto(BASE + "/lab"); clinic.wait_for_selector(f"tr:has-text('{st[key]['item']}')"); clinic.click(f"tr:has-text('{st[key]['item']}') td >> nth=0"); clinic.wait_for_selector(".modal .lablink"); clinic.wait_for_selector(".modal .lab3box")
    def order(key, stage):   # a clinic order of this run, sent to the lab, moved by the lab to a stage
        item = f"{key} {PRODUCT}"; o = js(clinic, "/api/r/lab-orders", "POST", {"patient_id": st["patient"]["id"], "lab_id": st["card"], "lab_product_id": st["product"], "item": item, "teeth": [36]})
        js(clinic, f"/api/lab-orders/{o['id']}/send-to-hub", "POST"); row = next(r for r in js(clinic, "/api/r/lab-orders?pageSize=30")["rows"] if r["id"] == o["id"])
        js(lab, f"/api/r/lab-cases/{row['hub_case_id']}", "PATCH", {"stage": stage, **({"qc": QC} if stage in ("ready", "shipped", "delivered") else {})})
        st[key] = {"id": o["id"], "number": row["number"], "item": item, "case": row["hub_case_id"], "case_number": row["hub_case_number"]}

    clinic, lab = page(), page(); enter(clinic, "it@smilepoint.test"); enter(lab, "it@deltalab.test"); st = {}

    def setup():
        st["card"] = js(clinic, "/api/r/associates", "POST", {"kind": "lab", "name": LABCARD})["id"]
        js(clinic, f"/api/associates/{st['card']}/hub-link", "POST", {"code": js(lab, "/api/labprod/link")["code"]})
        st["product"] = js(lab, "/api/r/lab-products", "POST", {"name": PRODUCT, "price": 1000, "days": 3})["id"]
        st["patient"] = next(r[0] for r in (js(clinic, f"/api/patients/quick-search?q={q}") for q in ("ال", "مح", "اح", "ah", "mo")) if r)   # the sample patients have Arabic names
        order("Accept", "milling"); order("Refuse", "finishing"); order("Withdraw", "sintering"); order("Photos", "ready")
    step("setup: lab card linked, product added, four orders at the lab (milling, finishing, sintering, ready)", setup)

    def ask():
        open_order("Accept"); clinic.click(".modal [data-act=ask-cancel]"); clinic.wait_for_selector(".modal .lab3box .banner.warn input"); snap(clinic, "01-clinic-ask-form")
        clinic.fill(".modal .lab3box .banner.warn input", T("The patient moved abroad", "المريض سافر بره")); clinic.click(".modal .lab3box .banner.warn .btn.danger"); clinic.wait_for_selector(".modal [data-cancel=asked]"); snap(clinic, "02-clinic-waiting-for-the-lab")
        assert clinic.locator(".modal [data-act=ask-cancel]").count() == 0, "a second request can be sent while one is waiting"
        clinic.click(".modal [data-act=close-order]"); clinic.wait_for_selector(".modal", state="detached"); clinic.wait_for_selector(f"tr:has-text('{st['Accept']['item']}') [data-mark=cancel-asked]"); snap(clinic, "03-clinic-list-mark")
        o = js(clinic, f"/api/lab-orders/{st['Accept']['id']}/at-lab"); assert o["cancel"]["state"] == "asked" and o["status"] == "in_lab", o
    step("clinic: asks the lab to cancel an order that is at milling; the order waits and the list shows it", ask)

    def board():
        lab.goto(BASE + "/labprod"); lab.wait_for_selector(".lab3bar.has"); n = int(lab.get_attribute(".lab3bar", "data-waiting")); assert n >= 1, n
        lab.wait_for_selector(f".lab3bar tr:has-text('#{st['Accept']['case_number']}')"); assert lab.locator(f".labcard:has-text('#{st['Accept']['case_number']}') [data-mark=cancel-asked]").count() == 1, "the board card has no mark"
        assert st["patient"]["name"] not in lab.inner_text(".lab3bar"), "a patient name crossed to the lab"; snap(lab, "04-lab-board-requests")
        moved = js(lab, f"/api/r/lab-cases/{st['Accept']['case']}", "PATCH", {"stage": "sintering"}, ok=False); assert "Answer the cancellation request" in moved["message"], moved
    step("lab: the board shows the request with a count and a mark on the card; the case does not move until it is answered", board)

    def accept():
        lab.click(f".lab3bar tr:has-text('#{st['Accept']['case_number']}') .btn.primary"); lab.wait_for_selector(".modal .lab3facts"); snap(lab, "05-lab-answer-dialog")
        assert lab.locator(".modal .btn.danger").is_disabled(), "the accept button works before a charge is chosen"
        lab.locator(".modal input[name=charge]").nth(2).check(); lab.fill(".modal input[type=number]", "350"); lab.locator(".modal .grid2 input").nth(1).fill(T("Milling was already done", "الخراطة كانت خلصت")); snap(lab, "06-lab-accept-with-amount")
        lab.click(".modal .btn.danger"); lab.wait_for_selector(".modal", state="detached"); lab.wait_for_timeout(500)
        assert lab.locator(f".lab3bar tr[data-request=open]:has-text('#{st['Accept']['case_number']}')").count() == 0, "the answered request is still waiting"
        assert lab.locator(f".labcard:has-text('#{st['Accept']['case_number']}')").count() == 0, "the cancelled case is still on the board"
        c = next(r for r in js(lab, f"/api/r/lab-cases?f_cancelled=true&pageSize=50")["rows"] if r["id"] == st["Accept"]["case"]); assert float(c["price"]) == 350 and float(c["cancel_charge"]) == 350, c
    step("lab: accepts with an amount of 350 and a note; the case is cancelled and leaves the board", accept)

    def answer_seen():
        open_order("Accept"); clinic.wait_for_selector(".modal [data-cancel=accepted]"); text = clinic.inner_text(".modal .lab3box"); assert "350" in text, text[:300]
        assert clinic.locator(".modal .lab3box .stagelog li").count() == 2, "the history does not have its two lines"; snap(clinic, "07-clinic-accepted-with-charge"); clinic.keyboard.press("Escape")
        o = next(r for r in js(clinic, f"/api/r/lab-orders?q={st['Accept']['number']}&pageSize=20")["rows"] if r["id"] == st["Accept"]["id"]); assert o["status"] == "canceled" and float(o["cost"]) == 350, o
    step("clinic: reads the acceptance, the charge of 350 and the history; the order is canceled", answer_seen)

    def refuse():
        js(clinic, f"/api/lab-orders/{st['Refuse']['id']}/cancel-request", "POST", {"reason": T("Wrong shade ordered", "اللون المطلوب غلط")})
        lab.goto(BASE + "/labprod"); lab.wait_for_selector(f".lab3bar tr:has-text('#{st['Refuse']['case_number']}')"); lab.click(f".lab3bar tr:has-text('#{st['Refuse']['case_number']}') .btn.primary"); lab.wait_for_selector(".modal .lab3facts")
        lab.locator(".modal input[name=mode]").nth(1).check(); lab.fill(".modal label.field input", T("The bridge is finished, we can still change the shade", "الكوبري خلص، ونقدر نغير اللون")); snap(lab, "08-lab-refuse-with-reason")
        lab.click(".modal .btn.primary"); lab.wait_for_selector(".modal", state="detached")
        open_order("Refuse"); clinic.wait_for_selector(".modal [data-cancel=refused]"); snap(clinic, "09-clinic-refused-with-reason")
        assert clinic.locator(".modal [data-act=ask-cancel]").count() == 1, "after a refusal the clinic cannot ask again"; clinic.keyboard.press("Escape")
        o = js(clinic, f"/api/lab-orders/{st['Refuse']['id']}/at-lab"); assert o["cancel"]["state"] == "refused" and o["status"] == "in_lab" and o["stage"] == "finishing", o
    step("lab: refuses a second request with a reason; the clinic reads the reason and the order goes on", refuse)

    def withdraw():
        js(clinic, f"/api/lab-orders/{st['Withdraw']['id']}/cancel-request", "POST", {"reason": T("Asked by mistake", "اتطلب بالغلط")})
        open_order("Withdraw"); clinic.wait_for_selector(".modal [data-cancel=asked]"); clinic.click(".modal [data-cancel=asked] .btn"); clinic.wait_for_selector(".modal [data-cancel=asked]", state="detached"); clinic.wait_for_selector(".modal .lab3box .stagelog li >> nth=1"); snap(clinic, "10-clinic-withdrawn")
        clinic.keyboard.press("Escape"); assert js(clinic, f"/api/lab-orders/{st['Withdraw']['id']}/at-lab")["cancel"]["state"] == "withdrawn"
        lab.goto(BASE + "/labprod"); lab.wait_for_selector(".lab3bar"); lab.click(".lab3bar > div > .btn.small"); lab.wait_for_selector(".lab3bar tr[data-request=withdrawn]"); snap(lab, "11-lab-answered-requests")
    step("clinic: withdraws a third request before the lab answers; the lab keeps it in the answered list", withdraw)

    def photos():
        lab.goto(BASE + "/labprod"); tab(lab, "Cases", "الحالات"); lab.wait_for_selector(f"tr:has-text('order {st['Photos']['number']}')"); lab.click(f"tr:has-text('order {st['Photos']['number']}') td >> nth=1"); lab.wait_for_selector(".modal [data-act=add-photo]")
        lab.set_input_files(".modal .lab3box input[type=file]", PICS); lab.wait_for_selector(".modal .photogrid .photocell >> nth=1"); lab.wait_for_function("[...document.querySelectorAll('.modal .photothumb img')].every(i => i.complete && i.naturalWidth > 0)")
        lab.locator(".modal .lab3box").scroll_into_view_if_needed(); snap(lab, "12-lab-case-photos"); lab.keyboard.press("Escape")
        assert js(lab, f"/api/labprod/cases/{st['Photos']['case']}/photos")["photos"].__len__() == 2
    step("lab: adds two photos of the finished work to a ready case", photos)

    def photos_seen():
        open_order("Photos"); clinic.wait_for_selector(".modal .photogrid .photothumb >> nth=1"); clinic.wait_for_function("[...document.querySelectorAll('.modal .photothumb img')].every(i => i.complete && i.naturalWidth > 0)")
        clinic.locator(".modal .photogrid").scroll_into_view_if_needed(); snap(clinic, "13-clinic-order-photos")
        clinic.locator(".modal .photothumb").first.click(); clinic.wait_for_selector(".photobig"); clinic.wait_for_function("document.querySelector('.photobig').naturalWidth > 0"); snap(clinic, "14-clinic-photo-open"); clinic.keyboard.press("Escape")
        clinic.goto(BASE + "/lab"); clinic.wait_for_selector(f"tr:has-text('{st['Photos']['item']}') .chip.teal >> nth=1")
    step("clinic: sees the two photos on its order and opens one", photos_seen)

    def rule():
        lab.goto(BASE + "/labprod"); tab(lab, "Linked clinics", "العيادات المربوطة"); lab.wait_for_selector("[data-act=photos-required]"); was = js(lab, "/api/labprod/settings")["photos_required"]
        try:
            if was: lab.uncheck("[data-act=photos-required]"); lab.wait_for_timeout(400)
            lab.check("[data-act=photos-required]"); lab.wait_for_timeout(500); assert js(lab, "/api/labprod/settings")["photos_required"] is True; lab.locator("[data-act=photos-required]").scroll_into_view_if_needed(); snap(lab, "15-lab-shipping-rule")
            lab.uncheck("[data-act=photos-required]"); lab.wait_for_timeout(500); assert js(lab, "/api/labprod/settings")["photos_required"] is False
        finally: js(lab, "/api/labprod/settings", "POST", {"photos_required": was})   # whatever happened, the lab's rule is left as it was found
    step("lab: the rule 'photos before shipping' for new cases is switched on and back off", rule)

    def invoice():
        lab.goto(BASE + "/labprod"); tab(lab, "Invoices", "الفواتير"); lab.click(".card .btn.primary"); lab.wait_for_selector(".modal table"); lab.wait_for_selector(f".modal tr:has-text('#{st['Accept']['case_number']}')")
        row = lab.inner_text(f".modal tr:has-text('#{st['Accept']['case_number']}')"); assert "Cancellation charge" in row and "350" in row, row
        lab.locator(f".modal tr:has-text('#{st['Accept']['case_number']}')").scroll_into_view_if_needed(); snap(lab, "16-lab-invoice-offers-the-charge"); lab.keyboard.press("Escape")
    step("lab: the new invoice dialog offers the cancelled case with its charge of 350", invoice)

    def cleanup():
        js(clinic, f"/api/associates/{st['card']}/hub-link", "DELETE"); js(lab, f"/api/r/lab-products/{st['product']}", "DELETE")
    step("cleanup: link ended", cleanup)
    b.close()

for f in PICS:
    try: os.remove(f)
    except OSError: pass
if AR: print("texts without Arabic:", sorted(missing) or "none")
print("browser errors:", errors or "none"); print("failed steps:", failed or "none")
sys.exit(1 if failed or errors or (AR and missing) else 0)
