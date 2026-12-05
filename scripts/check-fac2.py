"""The faculty's patient portal, CRM and lab orders to an outside lab, in a real browser (seventh round).
A student (Salma Yasser) asks for a lab order for the patient of her own case, from the lab's price list; the supervisor (phone sized window) sends it back
with a note; the student corrects it and asks again; the supervisor approves and the order goes to Delta Dental Lab at once; the dean reads it in the lab
order list and the lab sees the case. The student is refused the CRM, campaigns, the portal staff side and lab orders, with no menu entry for them.
The screening clinic keeps the waiting list in the CRM, opens campaigns (no insurance claims tab in a faculty) and makes a portal code for a new
patient of the student; the patient (phone sized window) activates, logs in and sees the treating student and supervisor.
Needs a running server with the demo data (DH_BASE, default http://localhost:4300). Run with a language: en (default) or ar.
Pictures go to DH_OUT (default /tmp/fac2-shots). Ends with an error if a step failed, a browser error happened, or (Arabic) a text had no Arabic."""
import sys, os, time
from playwright.sync_api import sync_playwright

LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/fac2-shots")
AR = LANG == "ar"; STAMP = int(time.time()); PATIENT = f"Portal Faculty {STAMP}"; PHONE = f"+2010{str(STAMP)[-8:]}"; LOCAL = "0" + PHONE[3:]; PW = f"Faculty-{STAMP}"
T = (lambda en, ar: ar if AR else en)
errors, failed, missing, notes = [], [], set(), []
os.makedirs(OUT, exist_ok=True)

with sync_playwright() as p:
    b = p.chromium.launch()
    def watch(pg, who):
        pg.on("console", lambda m: errors.append(f"{who}: {m.text}") if m.type == "error" and not any(x in m.text for x in ("401", "403", "404", "400")) else None)
        pg.on("pageerror", lambda e: errors.append(f"{who}: {e}"))
    def login(email, phone=False):
        pg = b.new_context(viewport={"width": 390, "height": 844} if phone else {"width": 1360, "height": 950}).new_page(); watch(pg, email)
        pg.goto(BASE); pg.fill("input[type=email]", email); pg.fill("input[type=password]", "Demo@2026"); pg.click("button.primary"); pg.wait_for_selector(".topbar")
        if AR: pg.click(".topbar button:has-text('العربية')"); pg.wait_for_timeout(300)
        return pg
    def js(pg, path, method="GET", body=None):
        return pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); const t = await r.text(); let d = t; try { d = JSON.parse(t); } catch {} return { status: r.status, data: d }; }", [path, method, body])
    def snap(pg, name):
        pg.wait_for_timeout(400); pg.screenshot(path=f"{OUT}/{name}-{LANG}.png", full_page=True)
        if AR: missing.update(pg.evaluate("[...(globalThis.__missingArabic || [])]"))
    def step(name, fn):
        try: fn(); print("ok  ", name)
        except Exception as e: failed.append(name); print("FAIL", name, "::", str(e).replace("\n", " | ")[:400])
    def faculty(pg): pg.goto(BASE + "/faculty"); pg.wait_for_selector(".facpage")

    it, screening, dean = login("it@nilefaculty.test"), login("screening@nilefaculty.test"), login("dean@nilefaculty.test")
    student, sup, lab = login("student2@nilefaculty.test"), login("sup.endo.a@nilefaculty.test", phone=True), login("it@deltalab.test")
    state = {}

    def s0():
        # a new patient of the screening clinic, given to Salma Yasser on the same requirement and supervisor as her open case
        br = js(screening, "/api/me")["data"]["branches"][0]["id"]
        pt = js(screening, "/api/patients", "POST", {"full_name": PATIENT, "branch_id": br, "phone": PHONE, "confirm_new": True}); assert pt["status"] == 201, pt
        state["patient"] = pt["data"]
        cases = js(it, "/api/r/fac-cases?q=Salma%20Yasser&pageSize=50")["data"]["rows"]; mine = [c for c in cases if c["student"] == "Salma Yasser" and c["status"] in ("assigned", "in_progress")]; assert mine, cases[:2]
        c = js(it, "/api/r/fac-cases", "POST", {"student_id": mine[0]["student_id"], "requirement_id": mine[0]["requirement_id"], "patient_id": pt["data"]["id"], "supervisor_id": mine[0]["supervisor_id"]}); assert c["status"] == 201, c
    step("set up: a new patient given to the student, on her requirement and supervisor", s0)

    def s1():
        faculty(student); student.wait_for_selector("[data-part=student-lab]"); assert student.locator("nav a[href='/crm'], nav a[href='/outreach'], nav a[href='/lab'], .side a[href='/crm'], .side a[href='/lab']").count() == 0, "no CRM, campaigns or lab menu for a student"
        for path in ["/api/r/leads", "/api/r/campaigns", "/api/portal-accounts", "/api/r/lab-orders", "/api/lab-price-lists"]:
            r = js(student, path); assert r["status"] == 403 and r["data"].get("code") == "not_for_students", (path, r)
        snap(student, "01-student-lab-orders")
    step("student: no menu entry and a refusal from the server for the CRM, campaigns, the portal staff side and lab orders", s1)

    def s2():
        student.click("[data-act=lab-ask]"); student.wait_for_selector(".modal"); m = student.locator(".modal"); sel = m.locator("select")
        sel.nth(0).select_option(label=next(o for o in sel.nth(0).locator("option").all_inner_texts() if PATIENT in o))
        sel.nth(1).select_option(label=next(o for o in sel.nth(1).locator("option").all_inner_texts() if "Delta Dental Lab" in o or "معمل دلتا" in o))
        m.locator("select").nth(2).wait_for(); prod = m.locator("select").nth(2).locator("option").all_inner_texts(); state["product"] = next(o for o in prod if "rown" in o or "تاج" in o) if any("rown" in o or "تاج" in o for o in prod) else prod[1]
        m.locator("select").nth(2).select_option(label=state["product"]); m.locator("input[placeholder='36, 37']").fill("36"); m.locator("input[placeholder='A2']").fill("A2")
        m.locator("textarea").fill(f"Browser run {STAMP}"); snap(student, "02-student-asks-for-lab-order"); student.click("[data-act=lab-send]"); student.wait_for_selector(".modal", state="detached")
        row = student.locator(f"[data-part=student-lab] tr:has-text('{PATIENT}')"); row.wait_for(); assert T("Waiting for the supervisor", "مستنية المشرف") in row.inner_text() or "upervisor" in row.inner_text() or "المشرف" in row.inner_text(), row.inner_text()
        state["number"] = js(student, "/api/faculty/lab-requests")["data"]; state["order"] = next(x for x in state["number"] if x.get("patient") == PATIENT or PATIENT in str(x))
        notes.append(f"lab order {state['order'].get('number')}: {state['product']}"); snap(student, "03-student-lab-order-waiting")
    step("student: asks for a lab order for her own case from the lab's price list; it waits for the supervisor", s2)

    def card(): return sup.locator(f"[data-part=supervisor-lab] .facq:has-text('{PATIENT}')")
    def s3():
        sup.goto(BASE + "/faculty"); sup.wait_for_selector(".facpage"); card().wait_for(); assert card().locator("[data-act=lab-return]").is_disabled(), "sending back needs a note"; snap(sup, "04-supervisor-phone-lab-order")
        card().locator("input.input").fill("Write the shade of the neighbouring tooth"); card().locator("[data-act=lab-return]").click(); sup.wait_for_function("n => ![...document.querySelectorAll('[data-part=supervisor-lab] .facq')].some((c) => c.textContent.includes(n))", arg=PATIENT)
    step("supervisor on a phone: the waiting lab order is at the top of the sign off screen and is sent back with a note", s3)

    def s4():
        student.reload(); student.wait_for_selector("[data-part=student-lab] .banner.warn"); assert "Write the shade of the neighbouring tooth" in student.inner_text("[data-part=student-lab]"); snap(student, "05-student-lab-order-sent-back")
        student.click("[data-act=lab-again]"); student.wait_for_selector(".modal"); student.locator(".modal input[placeholder='A2']").fill("A3"); student.click("[data-act=lab-send]"); student.wait_for_selector(".modal", state="detached")
    step("student: reads the note, corrects the shade and asks again", s4)

    def s5():
        sup.reload(); card().wait_for(); card().locator("[data-act=lab-approve]").click(); sup.wait_for_function("n => ![...document.querySelectorAll('[data-part=supervisor-lab] .facq')].some((c) => c.textContent.includes(n))", arg=PATIENT)
        o = next(x for x in js(student, "/api/faculty/lab-requests")["data"] if x["id"] == state["order"]["id"]); assert o["fac_approval"] == "approved" and o["status"] == "sent", o
        student.reload(); student.wait_for_selector("[data-part=student-lab]"); snap(student, "06-student-lab-order-at-lab")
        assert js(sup, "/api/r/leads")["status"] == 403, "a supervisor has no CRM"
    step("supervisor approves: the order goes to the lab at once", s5)

    def s6():
        dean.goto(BASE + "/lab"); dean.wait_for_selector("table tbody tr"); dean.wait_for_selector(f"tr:has-text('{state['order']['number']}')"); snap(dean, "07-dean-lab-orders")
        faculty(dean); dean.click(f".tabs button:has-text('{T('Lab orders', 'طلبات المعمل')}')"); dean.wait_for_selector(f"[data-part=supervisor-lab] .facq:has-text('{PATIENT}')"); snap(dean, "08-dean-faculty-lab-orders")
        cases = js(lab, f"/api/r/lab-cases?q={state['order']['number']}&pageSize=20")["data"]; rows = cases.get("rows", cases) if isinstance(cases, dict) else cases
        hit = [c for c in rows if c.get("client") == "Nile Dental Faculty"]; assert hit, f"the lab case: {str(cases)[:300]}"; assert PATIENT not in str(hit) and PHONE not in str(hit), "no patient name or phone at the lab"
        notes.append(f"at the lab: {hit[0].get('patient_ref')} · shade {hit[0].get('shade')}")
        lab.goto(BASE + "/"); lab.wait_for_selector(".topbar"); snap(lab, "09-lab-home")
        for path in ["/api/r/leads", "/api/portal-accounts"]: assert js(lab, path)["status"] == 403, f"the lab is refused {path}"
    step("dean reads the order in the lab list and in the faculty; the lab gets the case without the patient's name or phone", s6)

    def s7():
        screening.goto(BASE + "/crm"); screening.wait_for_selector(".page"); screening.wait_for_timeout(600); assert "Hoda Gamal Attia" in screening.inner_text("body") or "Karim Sayed Younes" in screening.inner_text("body"), "the waiting list"; snap(screening, "10-screening-crm-waiting-list")
        screening.goto(BASE + "/outreach"); screening.wait_for_selector(".tabs"); tabs = screening.inner_text(".tabs"); assert T("Insurance claims", "مطالبات التأمين") not in tabs, tabs; snap(screening, "11-screening-campaigns")
    step("screening clinic: the CRM waiting list and campaigns; no insurance claims tab in a faculty", s7)

    def s8():
        screening.goto(f"{BASE}/patients/{state['patient']['id']}"); screening.click(f".hubbar button:has-text('{T('Portal account', 'حساب البوابة')}')"); screening.wait_for_selector(".modal")
        screening.click(f".modal button.primary:has-text('{T('Make an activation code', 'اعمل كود تفعيل')}')"); screening.wait_for_selector(".slip .code")
        state["code"] = screening.locator(".slip .code").inner_text().strip(); state["addr"] = screening.locator(".slip .addr").inner_text().strip(); snap(screening, "12-screening-portal-slip")
    step("screening clinic: a portal activation code for the faculty patient", s8)

    def s9():
        pat = b.new_context(viewport={"width": 400, "height": 860}).new_page(); watch(pat, "patient")
        pat.goto(f"{state['addr']}/activate"); pat.wait_for_selector(".portalbox form")
        if not AR and pat.locator("header button:has-text('English')").count(): pat.click("header button:has-text('English')"); pat.wait_for_timeout(200)
        pat.fill("input[type=tel]", LOCAL); pat.fill("input[autocomplete=one-time-code]", state["code"]); boxes = pat.locator("input[autocomplete=new-password]"); boxes.nth(0).fill(PW); boxes.nth(1).fill(PW)
        pat.click(".portalbox form button.primary"); pat.wait_for_selector(".banner.ok")
        pat.fill("input[type=tel]", LOCAL); pat.fill("input[autocomplete=current-password]", PW); pat.click(".portalbox form button.primary"); pat.wait_for_selector(".portalbar"); pat.wait_for_selector("[data-part=care-team]")
        team = pat.inner_text("[data-part=care-team]"); assert T("Salma Yasser", "سلمى ياسر") in team and T("Dr. Rania Lotfy", "د. رانيا لطفي") in team, team
        assert T("Youssef Hany", "يوسف هاني") not in team; notes.append("care team: " + team.replace("\n", " · ")[:160]); pat.locator("[data-part=care-team]").scroll_into_view_if_needed(); snap(pat, "13-patient-portal-care-team")
    step("patient on a phone: activates, logs in and sees the treating student and supervisor", s9)
    b.close()

for nline in notes: print("  ", nline)
if AR: print("texts without Arabic:", sorted(missing) or "none")
print("browser errors:", errors or "none"); print("failed steps:", failed or "none")
sys.exit(1 if failed or errors or (AR and missing) else 0)
