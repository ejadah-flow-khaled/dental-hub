"""Lab billing screens in a real browser, with the two sample organisations (Smile Point is the clinic, Delta Dental Lab, an organisation of type dental_lab, is the lab).
The lab sets a price for the clinic, the clinic writes an order from the lab's price list and sends it, the lab makes and issues an invoice,
the clinic sees it under Finances and pays it, the lab sees it paid, and the clinic cancels an early order while a milled one is refused.
Run with a language: en (default) or ar. Set DH_BASE to the server address. Ends with an error if a step or a browser error happened."""
import sys, os, time
from playwright.sync_api import sync_playwright

LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/lab2-shots")
STAMP = int(time.time()); PRODUCT, LABCARD = f"Browser crown {STAMP}", f"Browser lab {STAMP}"
AR = LANG == "ar"
T = (lambda en, ar: ar if AR else en)
errors, failed, missing = [], [], set()
os.makedirs(OUT, exist_ok=True)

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

    clinic, lab = page(), page(); enter(clinic, "it@smilepoint.test"); enter(lab, "it@deltalab.test"); st = {}

    def setup():   # a lab card of its own, linked with the lab's code, and one product
        st["card"] = js(clinic, "/api/r/associates", "POST", {"kind": "lab", "name": LABCARD})["id"]
        js(clinic, f"/api/associates/{st['card']}/hub-link", "POST", {"code": js(lab, "/api/labprod/link")["code"]})
        st["product"] = js(lab, "/api/r/lab-products", "POST", {"name": PRODUCT, "price": 1000, "days": 3})["id"]
        st["patient"] = next(r[0] for r in (js(clinic, f"/api/patients/quick-search?q={q}") for q in ("ال", "مح", "اح", "ah", "mo")) if r)   # the sample patients have Arabic names
    step("setup: lab card linked, product added", setup)

    def prices():
        lab.goto(BASE + "/labprod"); tab(lab, "Clinic prices", "أسعار العيادات"); lab.wait_for_selector(f"tr:has-text('{PRODUCT}')")
        row = lab.locator(f"tr:has-text('{PRODUCT}')"); row.locator("input").fill("900"); row.locator("button.primary").click()
        lab.wait_for_selector(f"tr:has-text('{PRODUCT}') .chip.teal"); snap(lab, "01-lab-clinic-prices")
    step("lab: sets a price for the clinic in Clinic prices", prices)

    def order():
        clinic.goto(BASE + "/lab"); clinic.wait_for_selector("table"); clinic.locator(".page .btn.primary:has-text('+')").last.click(); clinic.wait_for_selector(".modal")
        clinic.fill(".modal .searchbox input", st["patient"]["name"][:8]); clinic.wait_for_selector(".modal .searchbox .results button"); clinic.locator(".modal .searchbox .results button").first.click()
        selects = clinic.locator(".modal select"); selects.nth(0).select_option(st["card"]); clinic.wait_for_timeout(300)
        prod = clinic.locator(".modal select").nth(1); assert "900" in prod.inner_text(), "the price list of the lab is not in the form: " + prod.inner_text()[:120]
        prod.select_option(st["product"]); clinic.wait_for_timeout(200)
        vals = clinic.evaluate("[...document.querySelectorAll('.modal input')].map(i => i.value)")
        assert PRODUCT in vals, f"the item was not filled: {vals}"; assert "900" in vals, f"the expected cost was not filled: {vals}"; snap(clinic, "02-clinic-order-from-price-list")
        clinic.click(".modal .btn.primary:has-text('" + T("Save", "حفظ") + "')"); clinic.wait_for_selector(".modal", state="detached")
        o = next(r for r in js(clinic, "/api/r/lab-orders?pageSize=20")["rows"] if r["item"] == PRODUCT); st["order"] = o["id"]; assert float(o["cost"]) == 900
        clinic.click(f"tr:has-text('{PRODUCT}') td >> nth=0"); clinic.wait_for_selector(".modal .lablink"); clinic.click(".modal .lablink .btn.primary"); clinic.wait_for_selector(".modal .lablink .banner.ok"); snap(clinic, "03-clinic-order-sent")
        clinic.keyboard.press("Escape")
    step("clinic: lab order filled from the lab's price list (item and cost 900), sent to the lab", order)

    def invoice():
        c = next(r for r in js(lab, "/api/r/lab-cases?pageSize=20")["rows"] if r["product"] == PRODUCT); st["case"] = c["id"]; assert float(c["price"]) == 900
        js(lab, f"/api/r/lab-cases/{c['id']}", "PATCH", {"stage": "delivered", "qc": {"fit": True, "shade": True, "finish": True}})
        lab.goto(BASE + "/labprod"); tab(lab, "Invoices", "الفواتير"); lab.click(".card .btn.primary"); lab.wait_for_selector(".modal table"); lab.wait_for_selector(f".modal tr:has-text('{PRODUCT}')")
        for box in lab.locator(f".modal tbody tr:not(:has-text('{PRODUCT}')) input[type=checkbox]").all(): box.uncheck()   # older delivered cases of the same clinic stay out of this invoice
        snap(lab, "04-lab-new-invoice")
        lab.click(".modal .btn.primary"); lab.wait_for_selector(".invsheet"); lab.wait_for_selector(".invsheet header img"); snap(lab, "05-lab-invoice-draft")
        lab.click(".modal .row.noprint .btn.primary"); lab.wait_for_selector(".modal .banner.warn"); lab.click(".modal .banner.warn .btn.primary"); lab.wait_for_selector(".invsheet .chip.red"); snap(lab, "06-lab-invoice-issued")
        text = lab.inner_text(".invsheet"); assert "Delta" in text and "INV-" in text and PRODUCT in text and "900" in text, text[:200]
        assert st["patient"]["name"] not in lab.inner_text(".modal"), "a patient name is on the lab invoice"
        st["inv"] = next(i for i in js(lab, "/api/labprod/invoices") if i["status"] == "issued" and i["kind"] == "invoice" and float(i["total"]) == 900 and i["cases"] == 1 and float(i["paid"]) == 0)
        lab.keyboard.press("Escape")
    step("lab: new invoice from the delivered case, printable sheet with QR, issued and locked", invoice)

    def pay():
        clinic.goto(BASE + "/finances"); tab(clinic, "Lab invoices", "فواتير المعامل"); no = f"INV-{st['inv']['number']:04d}"; clinic.wait_for_selector(f"tr:has-text('{no}')")
        row = clinic.locator(f"tr.rowlink:has-text('{no}')"); assert row.locator(".chip.red").count() == 1, "the new lab invoice should be unpaid"; row.click(); clinic.wait_for_selector("tr.invlines"); snap(clinic, "07-clinic-lab-invoices")
        row.locator("button").click(); clinic.wait_for_selector(".modal select"); box = max(js(clinic, "/api/treasury/boxes"), key=lambda x: float(x["balance"]))
        clinic.locator(".modal input[type=number]").fill("400"); clinic.locator(".modal select").select_option(box["id"]); clinic.click(".modal .btn.primary"); clinic.wait_for_selector(".modal", state="detached")
        clinic.wait_for_selector(f"tr.rowlink:has-text('{no}') .chip.amber"); snap(clinic, "08-clinic-lab-invoice-part-paid")
        mine = next(i for i in js(lab, "/api/labprod/invoices") if i["id"] == st["inv"]["id"]); assert float(mine["paid"]) == 400 and mine["pay_status"] == "part_paid", mine
        lab.goto(BASE + "/labprod"); tab(lab, "Invoices", "الفواتير"); lab.wait_for_selector(f"tr:has-text('{no}') .chip.amber"); tab(lab, "Numbers", "الأرقام"); lab.wait_for_selector("table"); snap(lab, "09-lab-statement")
    step("clinic: sees the lab invoice under Finances and pays 400; the lab sees it part paid", pay)

    def cancel():
        def send(teeth):
            o = js(clinic, "/api/r/lab-orders", "POST", {"patient_id": st["patient"]["id"], "lab_id": st["card"], "lab_product_id": st["product"], "teeth": teeth}); js(clinic, f"/api/lab-orders/{o['id']}/send-to-hub", "POST"); return o["id"]
        early, late = send([14]), send([15]); cases = {tuple(r["teeth"]): r for r in js(lab, "/api/r/lab-cases?pageSize=20")["rows"] if r["product"] == PRODUCT}
        js(lab, f"/api/r/lab-cases/{cases[(15,)]['id']}", "PATCH", {"stage": "milling"})
        rows = {r["id"]: r for r in js(clinic, "/api/r/lab-orders?pageSize=20")["rows"]}
        clinic.goto(BASE + "/lab"); clinic.wait_for_selector("table"); clinic.click(f"tr:has-text('#{rows[late]['hub_case_number']} ·') td >> nth=0"); clinic.wait_for_selector(".modal .lablink")
        assert clinic.locator(".modal .lablink [data-act=ask-cancel]").count() == 1, "from milling on the clinic can only ASK the lab to cancel (a request the lab answers, see scripts/check-lab3.py)"
        snap(clinic, "10-clinic-cancel-is-a-request"); clinic.keyboard.press("Escape")
        js(clinic, f"/api/lab-orders/{late}/cancel-at-lab", "POST", {"reason": "x"}, ok=False)
        clinic.click(f"tr:has-text('#{rows[early]['hub_case_number']} ·') td >> nth=0"); clinic.wait_for_selector(".modal .lablink .btn.danger"); clinic.click(".modal .lablink .btn.danger")
        clinic.fill(".modal .lablink .banner.warn input", "Patient changed the plan"); snap(clinic, "11-clinic-cancel-ask"); clinic.click(".modal .lablink .banner.warn .btn.danger"); clinic.wait_for_selector(".modal .lablink .banner.ok >> nth=-1"); snap(clinic, "12-clinic-cancelled")
        lab.goto(BASE + "/labprod"); lab.wait_for_selector(".labboard"); lab.wait_for_timeout(600)
        board = lab.inner_text(".labboard"); assert f"#{cases[(14,)]['number']} ·" not in board, "the cancelled case is still on the board"; assert f"#{cases[(15,)]['number']} ·" in board
        tab(lab, "Cases", "الحالات"); lab.wait_for_selector(".chip.red"); assert T("Cancelled by the clinic", "العيادة لغتها") in lab.inner_text("table"); snap(lab, "13-lab-case-cancelled")
    step("cancel: from milling on only a request to the lab is offered and the direct cancel is refused; before milling it is cancelled and leaves the lab board", cancel)

    def cleanup():
        js(clinic, f"/api/associates/{st['card']}/hub-link", "DELETE"); js(lab, f"/api/r/lab-products/{st['product']}", "DELETE")
    step("cleanup: link ended", cleanup)
    b.close()

if AR: print("texts without Arabic:", sorted(missing) or "none")
print("browser errors:", errors or "none")
sys.exit(1 if failed or errors else 0)
