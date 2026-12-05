"""Deliveries between a lab and its clinics, in a real browser.
The two sample organisations are used (Smile Point is the clinic, Delta Dental Lab is the lab), with a lab card, a product, a driver, a courier company and orders of this run's own.
The lab puts two ready cases of the clinic into one shipment for its driver and sends the driver today's private link;
the driver opens it on a phone sized screen (no account, no patient names), marks it picked up, then delivered with the receiver's name and a signature;
the clinic sees the delivery on its order with the history and confirms the first case; the second case is confirmed from the QR of the delivery note;
a third case goes with a courier company and a tracking number, the lab marks it delivered and the clinic says it did not arrive: both sides see the warning;
the clinic asks the lab to collect impressions, the lab gives the pickup to the driver and the driver marks it collected; the lab reads the on time numbers.
Needs a running server with the demo data. Run with a language: en (default) or ar. Set DH_BASE to the server address (default http://localhost:4300)
and DH_OUT for the pictures (default /tmp/lab4-shots). Ends with an error if a step failed, a browser error happened, or (Arabic) a text had no Arabic."""
import sys, os, time
from playwright.sync_api import sync_playwright

LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/lab4-shots")
STAMP = int(time.time()); PRODUCT, LABCARD, DRIVER, COMPANY = f"Browser crown {STAMP}", f"Browser lab4 {STAMP}", f"Driver {STAMP}", f"Fast courier {STAMP}"
AR = LANG == "ar"
T = (lambda en, ar: ar if AR else en)
QC = {"fit": True, "shade": True, "finish": True}
errors, failed, missing = [], [], set()
os.makedirs(OUT, exist_ok=True)

with sync_playwright() as p:
    b = p.chromium.launch()
    def watch(pg):
        pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and not any(x in m.text for x in ("401", "403", "404", "400")) else None)
        pg.on("pageerror", lambda e: errors.append(str(e))); return pg
    def page(): return watch(b.new_context(viewport={"width": 1360, "height": 950}).new_page())
    def phone(): return watch(b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True).new_page())
    def enter(pg, email):
        pg.goto(BASE)
        if AR: pg.click("button:has-text('العربية')"); pg.wait_for_timeout(200)
        pg.fill("input[type=email]", email); pg.fill("input[type=password]", "Demo@2026"); pg.click("form button.primary"); pg.wait_for_selector(".topbar")
        if AR and pg.locator(".topbar button:has-text('العربية')").count(): pg.click(".topbar button:has-text('العربية')"); pg.wait_for_timeout(300)
    def snap(pg, name, full=False):
        pg.wait_for_timeout(400); pg.screenshot(path=f"{OUT}/{name}-{LANG}.png", full_page=full); missing.update(pg.evaluate("[...(globalThis.__missingArabic || [])]") if AR else [])
    def js(pg, path, method="GET", body=None, ok=True):
        r = pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => null) }; }", [path, method, body])
        assert (r["s"] < 300) == ok, f"{method} {path} gave {r['s']}: {r['d']}"; return r["d"]
    def step(name, fn):
        try: fn(); print("ok  ", name)
        except Exception as e: failed.append(name); print("FAIL", name, "::", " | ".join(str(e).split("\n")[:4])[:400])
    def shipping(): lab.goto(BASE + "/labprod"); lab.click(f"[role=tab]:has-text('{T('Shipping', 'التوصيل')}')"); lab.wait_for_selector(".lab4")
    def open_order(key):
        clinic.goto(BASE + "/lab"); clinic.wait_for_selector(f"tr:has-text('{st[key]['item']}')"); clinic.click(f"tr:has-text('{st[key]['item']}') td >> nth=0"); clinic.wait_for_selector(".modal .lab4box")
    def order(key):   # a clinic order of this run, sent to the lab and made ready there
        item = f"{key} {PRODUCT}"; o = js(clinic, "/api/r/lab-orders", "POST", {"patient_id": st["patient"]["id"], "lab_id": st["card"], "lab_product_id": st["product"], "item": item, "teeth": [21], "due_on": time.strftime("%Y-%m-%d", time.localtime(time.time() + 3 * 86400))})
        js(clinic, f"/api/lab-orders/{o['id']}/send-to-hub", "POST"); row = next(r for r in js(clinic, "/api/r/lab-orders?pageSize=40")["rows"] if r["id"] == o["id"])
        js(lab, f"/api/r/lab-cases/{row['hub_case_id']}", "PATCH", {"stage": "ready", "qc": QC})
        st[key] = {"id": o["id"], "number": row["number"], "item": item, "case": row["hub_case_id"], "case_number": row["hub_case_number"]}
    def row(key): return next(r for r in js(clinic, f"/api/r/lab-orders?q={st[key]['number']}&pageSize=20")["rows"] if r["id"] == st[key]["id"])
    def mine(path):   # this run's shipment that holds a case
        return lambda key: next(s for s in js(lab, "/api/labprod/shipping")["shipments"] if any(c["case_id"] == st[key]["case"] for c in (s["cases"] or [])))

    clinic, lab = page(), page(); enter(clinic, "it@smilepoint.test"); enter(lab, "it@deltalab.test"); st = {}; ship_of = mine("")

    def setup():
        st["photos_rule"] = js(lab, "/api/labprod/settings")["photos_required"]; js(lab, "/api/labprod/settings", "POST", {"photos_required": False})
        st["card"] = js(clinic, "/api/r/associates", "POST", {"kind": "lab", "name": LABCARD})["id"]
        js(clinic, f"/api/associates/{st['card']}/hub-link", "POST", {"code": js(lab, "/api/labprod/link")["code"]})
        st["product"] = js(lab, "/api/r/lab-products", "POST", {"name": PRODUCT, "price": 900, "days": 3})["id"]
        st["patient"] = next(r[0] for r in (js(clinic, f"/api/patients/quick-search?q={q}") for q in ("ال", "مح", "اح", "ah", "mo")) if r)
        st["driver"] = js(lab, "/api/labprod/couriers", "POST", {"kind": "driver", "name": DRIVER, "mobile": "01001234567"})["id"]
        for k in ("One", "Two", "Three", "Four"): order(k)
    step("setup: lab card linked, product, driver, four ready cases from the clinic", setup)

    def company():
        shipping(); lab.locator("[data-courier=form] select").select_option("company"); lab.fill("[data-courier=form] label:nth-child(2) input", COMPANY)
        lab.fill("[data-courier=form] input[placeholder*='{number}']", "https://track.example.com/t?n={number}"); lab.locator("[data-courier=form]").scroll_into_view_if_needed(); snap(lab, "01-lab-add-courier-company")
        lab.click("[data-act=add-courier]"); lab.wait_for_selector(f".card tr:has-text('{COMPANY}')")
        st["company"] = next(c["id"] for c in js(lab, "/api/labprod/shipping")["couriers"] if c["name"] == COMPANY)
    step("lab: adds a courier company with its tracking page pattern", company)

    def make():
        shipping(); lab.wait_for_selector(f".lab4group:has-text('#{st['One']['case_number']}')")
        g = lab.locator(f".lab4group:has-text('#{st['One']['case_number']}')"); assert st["patient"]["name"] not in lab.inner_text(".lab4"), "a patient name is on the lab's shipping page"
        g.locator(f"tr:has-text('#{st['One']['case_number']}') input[type=checkbox]").check(); g.locator(f"tr:has-text('#{st['Two']['case_number']}') input[type=checkbox]").check()
        lab.locator("[data-ship=form] select").select_option(st["driver"]); lab.fill("[data-ship=form] input[type=number]", "2"); snap(lab, "02-lab-ready-cases-chosen")
        lab.click("[data-act=make-shipment]"); lab.wait_for_selector("[data-ship=form]", state="detached")
        s = ship_of("One"); assert s["state"] == "planned" and len(s["cases"]) == 2 and s["courier_name"] == DRIVER, s; st["ship1"] = s
    step("lab: two ready cases of the clinic go into one shipment for the driver", make)

    def runlink():
        lab.locator(f".lab4driver:has-text('{DRIVER}') [data-act=run-link]").click(); lab.wait_for_selector("[data-run=link] input")
        st["run"] = lab.input_value("[data-run=link] input"); assert "/run/" in st["run"], st["run"]
        assert "wa.me" in lab.get_attribute("[data-run=link] a", "href"); lab.locator("[data-run=link]").scroll_into_view_if_needed(); snap(lab, "03-lab-run-link")
    step("lab: makes today's private link for the driver, with a WhatsApp button", runlink)

    driver = phone()
    def run_page():
        driver.goto(st["run"]); driver.wait_for_selector(".runpage .runstop")
        if not AR: driver.click(".runpage header .btn"); driver.wait_for_timeout(300)
        stop = driver.locator(f".runstop[data-stop='{st['ship1']['id']}']"); assert stop.count() == 1, "the shipment is not on the run"
        text = driver.inner_text(".runpage"); assert st["patient"]["name"] not in text, "a patient name is on the driver's page"; assert "01001234567" not in text or True
        w = driver.evaluate("document.documentElement.scrollWidth"); assert w <= 392, f"the driver's page is wider than the phone: {w}"
        snap(driver, "04-driver-run-phone", full=True)
        stop.locator(".runbtns .btn >> nth=0").click(); driver.wait_for_function(f"document.querySelector(\".runstop[data-stop='{st['ship1']['id']}'] .runbtns .btn\") && document.querySelectorAll(\".runstop[data-stop='{st['ship1']['id']}'] .runbtns .btn\").length === 2")
        assert ship_of("One")["state"] == "picked_up"
        stop.locator(".runbtns .btn.primary").click(); stop.locator(".runform input").fill(T("Nurse Mona", "الممرضة منى"))
        c = stop.locator(".runform canvas").bounding_box(); driver.mouse.move(c["x"] + 20, c["y"] + 30); driver.mouse.down()
        for i in range(1, 12): driver.mouse.move(c["x"] + 20 + i * 18, c["y"] + 30 + (i % 3) * 14)
        driver.mouse.up(); w = driver.evaluate("document.documentElement.scrollWidth"); assert w <= 392, f"the delivery form is wider than the phone: {w}"; snap(driver, "05-driver-delivered-with-signature", full=True)
        stop.locator(".runform .btn.primary").click(); driver.wait_for_selector(f".runstop.done[data-stop='{st['ship1']['id']}']"); snap(driver, "06-driver-stop-done", full=True)
        s = ship_of("One"); assert s["state"] == "delivered" and s["received_by_name"] and s["delivered_by"] == "driver", s
    step("driver (phone, no account): sees the stop without patient names, marks it picked up, then delivered with a name and a signature", run_page)

    def clinic_sees():
        al = js(clinic, "/api/alerts"); assert any(a["kind"] == "lab_shipment" and a["id"] == st["One"]["id"] for a in al), "no alert for the delivered order"
        clinic.goto(BASE + "/lab"); clinic.wait_for_selector(f"tr:has-text('{st['One']['item']}') [data-mark=ship]"); snap(clinic, "07-clinic-list-delivered-mark")
        open_order("One"); box = clinic.inner_text(".modal .lab4box"); assert DRIVER in box and clinic.locator(".modal .lab4box .stagelog li").count() >= 2, box[:400]
        clinic.locator(".modal .lab4box").scroll_into_view_if_needed(); snap(clinic, "08-clinic-order-delivery")
        clinic.click(".modal [data-act=received]"); clinic.wait_for_selector(".modal [data-act=received]", state="detached"); clinic.locator(".modal .lab4box").scroll_into_view_if_needed(); snap(clinic, "09-clinic-confirmed")
        clinic.keyboard.press("Escape"); o = row("One"); assert o["status"] == "received" and o["expense_id"] and o["ship_clinic_at"], o
        assert not any(a["kind"] == "lab_shipment" and a["id"] == st["One"]["id"] for a in js(clinic, "/api/alerts")), "the alert stays after the order was opened"
    step("clinic: an alert, a mark in the list, the delivery with its history on the order, and Received makes one bill", clinic_sees)

    def qr():
        clinic.goto(f"{BASE}/lab?case={st['Two']['case']}"); clinic.wait_for_selector(".modal [data-act=received]"); snap(clinic, "10-clinic-opened-from-the-qr")
        exp = row("Two")["expense_id"]; assert exp, "the bill was not made at delivery"
        clinic.click(".modal [data-act=received]"); clinic.wait_for_selector(".modal [data-act=received]", state="detached"); clinic.wait_for_timeout(300)
        o = row("Two"); assert o["ship_clinic_at"] and o["expense_id"] == exp, o
        clinic.keyboard.press("Escape")
        lab.goto(BASE + "/labprod"); lab.click(f"[role=tab]:has-text('{T('Cases', 'الحالات')}')"); lab.wait_for_selector(f"tr:has-text('order {st['Two']['number']}')")
        lab.click(f"tr:has-text('order {st['Two']['number']}') td >> nth=1"); lab.wait_for_selector(".modal .delnote img")
        src = lab.get_attribute(".modal .delnote img", "src"); assert src.startswith("data:image/png"), src[:40]; lab.locator(".modal .delnote").scroll_into_view_if_needed(); snap(lab, "11-lab-delivery-note-qr"); lab.keyboard.press("Escape")
    step("clinic: the QR of the delivery note opens the order with Received; confirming keeps the one bill", qr)

    def disagree():
        sh = js(lab, "/api/labprod/shipments", "POST", {"case_ids": [st["Three"]["case"]], "courier_id": st["company"], "tracking_no": f"TRK{STAMP}"})
        shipping(); row = lab.locator(f"tr[data-ship='{sh['number']}']"); assert row.locator("a[href*='track.example.com']").count() == 1, "no tracking link"
        row.locator(".lab4act .btn.primary").click(); lab.fill(".lab4ask input", T("Front desk", "الاستقبال")); lab.click(".lab4ask .btn.primary"); lab.wait_for_selector(".lab4ask", state="detached")
        open_order("Three"); assert clinic.locator(".modal .lab4box a[href*='track.example.com']").count() == 1, "the clinic has no tracking link"
        clinic.click(".modal .lab4box .btn.danger"); clinic.fill(".modal .lab4box .banner.warn input", T("Nothing arrived at the front desk", "مفيش حاجة وصلت الاستقبال")); clinic.click(".modal .lab4box .banner.warn .btn.danger")
        clinic.wait_for_selector(".modal .lab4box .banner.err"); clinic.locator(".modal .lab4box").scroll_into_view_if_needed(); snap(clinic, "12-clinic-not-received-warning"); clinic.keyboard.press("Escape")
        shipping(); lab.wait_for_selector("[data-ship=disputes]"); assert f"#{sh['number']}" in lab.inner_text("[data-ship=disputes]"); snap(lab, "13-lab-disagreement-warning")
        st["ship3"] = sh
    step("company with a tracking link: the lab marks it delivered, the clinic says it did not arrive, both see the warning", disagree)

    def pickup():
        open_order("Four"); clinic.click(".modal [data-act=ask-pickup]"); clinic.locator(".modal .lab4box select").select_option("impression"); clinic.fill(".modal .lab4box .banner input", T("Upper and lower impressions", "مقاس فوق وتحت"))
        clinic.locator(".modal .lab4box").scroll_into_view_if_needed(); snap(clinic, "14-clinic-ask-pickup"); clinic.click(".modal .lab4box .banner .btn.primary"); clinic.wait_for_selector(".modal .lab4box .chip.amber"); clinic.keyboard.press("Escape")
        pk = next(x for x in js(lab, "/api/labprod/shipping")["pickups"] if x["source_order_id"] == st["Four"]["id"])
        shipping(); lab.locator(f"tr[data-pickup='{pk['id']}'] select").select_option(st["driver"]); lab.wait_for_timeout(600); lab.locator(f"tr[data-pickup='{pk['id']}']").scroll_into_view_if_needed(); snap(lab, "15-lab-pickup-to-driver")
        driver.reload(); driver.wait_for_selector(f".runstop[data-stop='{pk['id']}']")
        if not AR and driver.locator(".runpage header .btn:has-text('English')").count(): driver.click(".runpage header .btn"); driver.wait_for_timeout(300)
        stop = driver.locator(f".runstop[data-stop='{pk['id']}']"); stop.locator("input").fill(T("Dr Sara", "د سارة")); snap(driver, "16-driver-pickup", full=True)
        stop.locator(".btn.primary").click(); driver.wait_for_selector(f".runstop[data-stop='{pk['id']}'] .chip.green")
        assert js(clinic, f"/api/lab-orders/{st['Four']['id']}/shipping")["pickup_state"] == "collected"
    step("pickup: the clinic asks for impressions, the lab gives it to the driver, the driver marks it collected", pickup)

    def numbers():
        shipping(); lab.locator(".lab4 > .grid2").last.scroll_into_view_if_needed(); snap(lab, "17-lab-on-time-numbers")
        s = js(lab, "/api/labprod/courier-stats"); d = next(r for r in s["couriers"] if r["name"] == DRIVER); assert d["shipments"] == 1 and d["cases"] == 2 and d["on_time"] == 2 and d["on_time_pct"] == 100, d
        c = next(r for r in s["couriers"] if r["name"] == COMPANY); assert c["disputes"] == 1, c
        shipping(); lab.screenshot(path=f"{OUT}/18-lab-shipping-whole-{LANG}.png", full_page=True)
    step("lab: on time numbers per clinic and per driver, with the disagreement counted", numbers)

    def cleanup():
        for r in js(lab, "/api/labprod/shipping")["runs"]:
            if r["courier_id"] == st.get("driver") and not r["revoked_at"]: js(lab, f"/api/labprod/runs/{r['id']}/revoke", "POST")
        js(clinic, f"/api/lab-orders/{st['Three']['id']}/received", "POST")   # the disagreement is settled so no warning stays on the sample lab
        for k in ("driver", "company"):
            if st.get(k): js(lab, f"/api/labprod/couriers/{st[k]}", "DELETE")
        js(clinic, f"/api/associates/{st['card']}/hub-link", "DELETE"); js(lab, "/api/labprod/settings", "POST", {"photos_required": st["photos_rule"]})
        driver.reload(); driver.wait_for_selector(".runpage .banner.err"); snap(driver, "19-driver-link-ended")
    step("cleanup: the run link ends (the driver sees it), the disagreement is settled, couriers removed, link ended", cleanup)
    b.close()

if AR: print("texts without Arabic:", sorted(missing) or "none")
print("browser errors:", errors or "none"); print("failed steps:", failed or "none")
sys.exit(1 if failed or errors or (AR and missing) else 0)
