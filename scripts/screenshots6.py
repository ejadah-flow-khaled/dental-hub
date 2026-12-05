"""Lab organisation linked to a clinic, in a real browser: the lab shows its code, the clinic links the lab card and sends an order, the lab moves the case, the clinic sees the stage."""
import os, sys, time
from playwright.sync_api import sync_playwright
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), "docs/screenshots/lablink"
errors, facts = [], {}
with sync_playwright() as p:
    b = p.chromium.launch()
    def login(email):
        pg = b.new_context(viewport={"width": 1440, "height": 950}).new_page(); pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and not any(x in m.text for x in ("400", "401", "403", "404")) else None)
        pg.goto(BASE); pg.fill("input[type=email]", email); pg.fill("input[type=password]", "Demo@2026"); pg.click("button.primary"); pg.wait_for_selector(".topbar"); return pg
    def js(pg, path, method="GET", body=None):
        r = pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => null) }; }", [path, method, body]); assert r["s"] < 300, f"{method} {path}: {r}"; return r["d"]
    lab, clinic = login("it@deltadental.test"), login("it@smilepoint.test"); stamp = time.strftime("%H%M%S")
    lab.goto(BASE + "/labprod"); lab.click(".page > .tabs button >> nth=4"); lab.wait_for_selector(".linkcode"); code = lab.inner_text(".linkcode").strip(); lab.screenshot(path=f"{OUT}/01-lab-link-code.png")
    card = js(clinic, "/api/r/associates", "POST", {"kind": "lab", "name": f"Browser hub lab {stamp}"})
    clinic.goto(BASE + "/associates"); clinic.wait_for_selector("table tbody tr"); clinic.fill("input[placeholder=Search]", f"Browser hub lab {stamp}"); clinic.wait_for_timeout(900)
    clinic.click(f"table tbody tr:has-text('Browser hub lab {stamp}')"); clinic.wait_for_selector(".lablink input"); clinic.fill(".lablink input", code); clinic.screenshot(path=f"{OUT}/02-clinic-types-code.png"); clinic.click(".lablink button.primary"); clinic.wait_for_timeout(900)
    facts["lab card linked"] = js(clinic, f"/api/r/associates?f_kind=lab&q=Browser%20hub%20lab%20{stamp}")["rows"][0]["hub_linked"]
    pid = js(clinic, "/api/patients?pageSize=1")["rows"][0]["id"]; order = js(clinic, "/api/r/lab-orders", "POST", {"patient_id": pid, "lab_id": card["id"], "item": f"Browser crown {stamp}", "teeth": [36], "shade": "A3"})
    clinic.goto(BASE + "/lab"); clinic.wait_for_selector("table tbody tr"); clinic.click(f"table tbody tr:has-text('Browser crown {stamp}')"); clinic.wait_for_selector(".lablink button.primary"); clinic.click(".lablink button.primary"); clinic.wait_for_selector(".lablink .banner.ok"); clinic.screenshot(path=f"{OUT}/03-order-sent.png")
    case = [c for c in js(lab, "/api/r/lab-cases?pageSize=50")["rows"] if c["note"] == f"Browser crown {stamp}"][0]; facts["lab case"] = {"client": case["client"], "patient_ref": case["patient_ref"], "from_hub": case["from_hub"]}
    lab.goto(BASE + "/labprod"); lab.wait_for_selector(".labcard"); lab.click(f".labcard:has-text('#{case['number']}') button"); lab.wait_for_timeout(900); lab.click(".page > .tabs button >> nth=1"); lab.wait_for_selector("table tbody tr"); lab.screenshot(path=f"{OUT}/04-lab-cases.png")
    clinic.goto(BASE + "/lab"); clinic.wait_for_selector("table tbody tr"); clinic.wait_for_timeout(700); clinic.screenshot(path=f"{OUT}/05-clinic-sees-stage.png")
    row = [o for o in js(clinic, f"/api/r/lab-orders?q=Browser%20crown%20{stamp}")["rows"]][0]; facts["clinic order"] = {"status": row["status"], "lab stage": row["hub_stage"], "their case": row["hub_case_number"]}
    js(clinic, f"/api/associates/{card['id']}/hub-link", "DELETE"); b.close()
for k, v in facts.items(): print(f"{k}: {v}")
if errors: print("BROWSER ERRORS:", errors[:5]); sys.exit(1)
