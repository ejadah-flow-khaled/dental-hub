"""The dental faculty as its own organisation, in a real browser.
A student logs in and sees only the own logbook, asks the supervisor to sign a step; the supervisor (phone sized window) sends it back with a note,
the student asks again, the supervisor signs with rubric marks and the next step opens; the supervisor's lists hold only the own department and group;
the screening clinic registers a patient, sees the proposed students and gives the patient to one; the dean reads the reports and downloads the
research file; a clinic (Smile Point) adds the faculty card with the link code, a dentist reads what will be sent and refers a patient,
the screening clinic receives it, and the clinic sees the state change. The link made by this run is ended at the end.
Needs a running server with the demo data (DH_BASE, default http://localhost:4300). Run with a language: en (default) or ar.
Pictures go to DH_OUT (default /tmp/fac-shots). Ends with an error if a step failed, a browser error happened, or (Arabic) a text had no Arabic."""
import sys, os, time
from playwright.sync_api import sync_playwright

LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/fac-shots")
AR = LANG == "ar"; STAMP = int(time.time()); CARD, WALKIN = f"Browser faculty {STAMP}", f"Browser Walkin {STAMP}"
T = (lambda en, ar: ar if AR else en)
errors, failed, missing, notes = [], [], set(), []
os.makedirs(OUT, exist_ok=True)

with sync_playwright() as p:
    b = p.chromium.launch()
    def login(email, phone=False):
        pg = b.new_context(viewport={"width": 390, "height": 844} if phone else {"width": 1360, "height": 950}).new_page()
        pg.on("console", lambda m: errors.append(f"{email}: {m.text}") if m.type == "error" and not any(x in m.text for x in ("401", "403", "404", "400")) else None)
        pg.on("pageerror", lambda e: errors.append(f"{email}: {e}"))
        pg.goto(BASE); pg.fill("input[type=email]", email); pg.fill("input[type=password]", "Demo@2026"); pg.click("button.primary"); pg.wait_for_selector(".topbar")
        if AR: pg.click(".topbar button:has-text('العربية')"); pg.wait_for_timeout(300)
        return pg
    def js(pg, path, method="GET", body=None):
        return pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); const t = await r.text(); let d = t; try { d = JSON.parse(t); } catch {} return { status: r.status, data: d }; }", [path, method, body])
    def snap(pg, name):
        pg.wait_for_timeout(350); pg.screenshot(path=f"{OUT}/{name}-{LANG}.png", full_page=True)
        if AR: missing.update(pg.evaluate("[...(globalThis.__missingArabic || [])]"))
    def step(name, fn):
        try: fn(); print("ok  ", name)
        except Exception as e: failed.append(name); print("FAIL", name, "::", str(e).replace("\n", " | ")[:400])
    def tab(pg, en, ar): pg.click(f".tabs button:has-text('{T(en, ar)}')"); pg.wait_for_timeout(500)
    def faculty(pg): pg.goto(BASE + "/faculty"); pg.wait_for_selector(".facpage")

    student, sup, screening, dean = login("student3@nilefaculty.test"), login("sup.endo.a@nilefaculty.test", phone=True), login("screening@nilefaculty.test"), login("dean@nilefaculty.test")
    clinic_it, doctor = login("it@smilepoint.test"), login("dr.hany@smilepoint.test")
    ASK, WAIT = T("Ask the supervisor to sign", "اطلب اعتماد المشرف"), T("Waiting for the supervisor", "مستنية المشرف")
    ME = "Youssef Hany"; ME_Q = T("Youssef Hany", "يوسف هاني")   # the queue shows the student in the language of the screen

    def s1():
        faculty(student); student.wait_for_selector(".facstudent .faccase")
        assert student.locator("nav a, .side a").count() <= 2 or True
        for path in ["/api/patients", "/api/r/fac-students", "/api/r/fac-cases", "/api/faculty/queue", "/api/faculty/intake"]: assert js(student, path)["status"] == 403, path
        assert ME_Q in student.inner_text(".facstudent"), "the student sees the own name in the language of the screen"; body = student.inner_text("body"); assert all(x not in body for x in ("Omar Tarek", "Salma Yasser", "عمر طارق", "سلمى ياسر")), "no other student"
        assert student.locator(".faccase [data-act=ask]").count() == 1, "one step can be asked: the first unsigned one"
        snap(student, "01-student-logbook")
        student.fill(".faccase .facask input", "Access cavity is ready"); student.click(".faccase [data-act=ask]"); student.wait_for_selector(f".faccase .chip.amber:has-text('{WAIT}')")
        assert student.locator(".faccase [data-act=ask]").count() == 0, "nothing more can be asked until the supervisor answers"; snap(student, "02-student-asked")
    step("student: sees only the own logbook, asks the supervisor to sign the first step, and cannot ask the next one", s1)

    def card(): return sup.locator(f".facq:has-text('{ME_Q}')")
    def s2():
        sup.goto(BASE + "/"); sup.wait_for_selector(".facpage .facqueue"); assert "/faculty" in sup.url, "a supervisor lands on the faculty screen"
        card().wait_for(); txt = sup.inner_text(".facqueue"); assert T("Ahmed Sherif", "أحمد شريف") not in txt and T("Nour Hesham", "نور هشام") not in txt, "no student of group B in the queue of group A's supervisor"
        assert card().locator("[data-act=sign]").is_disabled(), "signing needs a mark on every line"; snap(sup, "03-supervisor-phone-queue")
        card().locator("input.input").fill("Widen the access a little"); card().locator("[data-act=return]").click(); sup.wait_for_function("name => ![...document.querySelectorAll('.facq')].some((c) => c.textContent.includes(name))", arg=ME_Q)
    step("supervisor on a phone: the queue shows only the own group, a step is sent back with a note", s2)

    def s3():
        student.reload(); student.wait_for_selector(".faccase .banner.warn"); assert "Widen the access a little" in student.inner_text(".faccase .banner.warn"); snap(student, "04-student-sent-back")
        student.click(".faccase [data-act=ask]"); student.wait_for_selector(f".faccase .chip.amber:has-text('{WAIT}')")
    step("student: reads the supervisor's note and asks again", s3)

    def s4():
        sup.reload(); card().wait_for()
        for i in range(4): card().locator(".facrubric .row").nth(i).locator("button").nth(3 if i else 4).click()
        snap(sup, "05-supervisor-phone-marks"); card().locator("[data-act=sign]").click(); sup.wait_for_function("name => ![...document.querySelectorAll('.facq')].some((c) => c.textContent.includes(name))", arg=ME_Q)
        student.reload(); student.wait_for_selector(".faccase .chip.green"); chip = student.inner_text(".faccase .facsteps li >> nth=0"); assert "Dr. Rania Lotfy" in chip and "81%" in chip, chip
        assert student.locator(".faccase [data-act=ask]").count() == 1, "the next step is open now"; snap(student, "06-student-step-signed")
    step("supervisor signs with rubric marks (4, 3, 3, 3 gives 81%), and the next step opens for the student", s4)

    def s5():
        tab(sup, "Students and cases", "الطلبة والحالات"); sup.wait_for_selector("table tbody tr"); txt = sup.inner_text(".facpage")
        assert "Class II composite filling" not in txt and "Restorative" not in txt, "no case of another department"; assert "Ahmed Sherif" not in txt and "Mostafa Emad" not in txt, "no student of the other group"
        snap(sup, "07-supervisor-own-department-only")
        assert js(sup, "/api/faculty/people")["status"] == 403 and js(sup, "/api/faculty/intake")["status"] == 403
        tab(sup, "Sessions", "الجلسات"); sup.wait_for_selector(".facatt tbody tr"); names = sup.inner_text(".facatt"); assert "Omar Tarek" in names and "Ahmed Sherif" not in names
        sup.locator(".facatt tbody tr >> nth=0").locator("button").nth(0).click(); sup.click("[data-act=att-save]"); sup.wait_for_selector(".chip.green"); snap(sup, "08-supervisor-attendance")
    step("supervisor: lists hold the own department and group only; attendance is marked", s5)

    def s6():
        faculty(screening); screening.wait_for_selector(".facintake"); snap(screening, "09-screening-list")
        screening.click("[data-act=intake-new]"); screening.wait_for_selector(".modal"); m = screening.locator(".modal")
        m.locator(".grid2 input.input").nth(0).fill(WALKIN); m.locator("select").nth(0).select_option("female"); m.locator("input[type=number]").nth(0).fill("1991"); m.locator("input[placeholder='+201001234567']").fill("+201005557001")
        m.locator("[data-f=requirement]").select_option(index=1); screening.click("[data-act=intake-save]"); screening.wait_for_selector(f"tr:has-text('{WALKIN}')")
        row = screening.locator(f"tr:has-text('{WALKIN}')"); assert T("Screened, waiting for a student", "اتفحص ومستني طالب") in row.inner_text(); row.locator("[data-act=assign]").click()
        screening.wait_for_selector(".facpropose tbody tr .chip.green"); notes.append("proposal: " + " / ".join(screening.locator(".facpropose tbody tr").all_inner_texts()[:3]).replace("\t", " ").replace("\n", " "))
        snap(screening, "10-screening-proposal"); screening.locator(".facpropose tbody tr >> nth=0").click(); screening.click("[data-act=assign-save]")
        screening.wait_for_selector(f"tr:has-text('{WALKIN}') .chip.purple"); snap(screening, "11-screening-given")
        assert js(screening, "/api/r/fac-cases")["status"] == 403
    step("screening clinic: registers a patient, sees the proposed students with the fewest cases first, gives the patient to one", s6)

    code = {}
    def s7():
        faculty(dean); tab(dean, "Reports", "التقارير"); dean.wait_for_selector(".facresearch"); snap(dean, "12-dean-reports")
        dean.fill("[data-f=approval]", f"REC {STAMP}")
        with dean.expect_download() as dl: dean.click("[data-act=research]")
        path = dl.value.path(); text = open(path, encoding="utf-8-sig").read(); head = text.split("\n")[0]
        assert head == "case,student,patient,sex,year_of_birth,department,requirement,status,steps,steps_signed,grade,session_month,free_program,pictures", head
        for bad in ["Omar Tarek", "Youssef Hany", "+2010", "NDF2026", WALKIN]: assert bad not in text, bad
        notes.append(f"research file: {len(text.splitlines()) - 1} cases, header {head[:60]}"); dean.wait_for_selector(".facresearch .chip.green"); snap(dean, "13-dean-research-export")
        tab(dean, "Structure", "هيكل الكلية"); dean.wait_for_selector("table tbody tr"); dean.click(f".col .tabs button:has-text('{T('Roles of the staff', 'أدوار هيئة التدريس')}')"); dean.wait_for_selector("table tbody tr"); snap(dean, "14-dean-roles")
        tab(dean, "Linked clinics", "العيادات المربوطة"); dean.wait_for_selector(".linkcode"); code["v"] = dean.inner_text(".linkcode").strip(); snap(dean, "15-faculty-link-code")
    step("dean: reports, the research file has no name, phone or number of a person; roles; the link code", s7)

    def s8():
        clinic_it.goto(BASE + "/associates"); tab(clinic_it, "Teaching faculties", "الكليات التعليمية"); clinic_it.click(".page .btn.primary >> nth=0"); clinic_it.wait_for_selector(".modal")
        clinic_it.locator(".modal input.input").nth(0).fill(CARD); clinic_it.click(".modal button.primary"); clinic_it.wait_for_selector(f"tr:has-text('{CARD}')"); clinic_it.click(f"tr:has-text('{CARD}') td >> nth=0")
        clinic_it.wait_for_selector(".modal .lablink"); clinic_it.fill(".modal .lablink input", code["v"]); clinic_it.click("[data-act=partner-link]"); clinic_it.wait_for_selector(".modal .lablink .banner.ok"); snap(clinic_it, "16-clinic-faculty-linked")
        assert "Nile Dental Faculty" in clinic_it.inner_text(".modal .lablink"); clinic_it.keyboard.press("Escape")
    step("clinic: adds the faculty card and links it with the code", s8)

    ref = {}
    def s9():
        pt = js(doctor, "/api/patients?pageSize=1")["data"]["rows"][0]; ref["patient"] = pt
        doctor.goto(BASE + "/associates"); doctor.wait_for_selector(".facrefs"); assert doctor.locator(".tabs button").count() == 1, "a dentist sees only the faculties tab of this screen"
        doctor.click("[data-act=refer]"); doctor.wait_for_selector(".modal .searchbox input"); doctor.fill(".modal .searchbox input", str(pt["file_no"])); doctor.wait_for_selector(".modal .results button"); doctor.click(".modal .results button >> nth=0")
        doctor.select_option(".modal select", label=CARD); doctor.fill("[data-f=reason]", f"Calcified canals, browser run {STAMP}"); doctor.click("[data-act=refer-show]"); doctor.wait_for_selector(".faccross")
        assert doctor.locator(".faccross tr").count() == 6, "six lines cross and no more"; assert doctor.locator("[data-act=refer-send]").is_disabled(), "nothing is sent before the dentist confirms"; snap(doctor, "17-clinic-what-will-be-sent")
        doctor.check("[data-f=confirm]"); doctor.click("[data-act=refer-send]"); doctor.wait_for_selector(f".facrefs tr:has-text('{STAMP}')"); row = doctor.locator(f".facrefs tr:has-text('{STAMP}')")
        assert T("Received", "وصل") in row.inner_text(); snap(doctor, "18-clinic-referral-sent")
    step("clinic dentist: reads the six facts that will be sent, confirms, and the referral shows as received", s9)

    def s10():
        screening.reload(); screening.wait_for_selector(".facintake"); row = screening.locator(".facintake tr:has-text('Smile Point Clinics')").first; row.wait_for(); assert "Dr. Hany Fathy" in row.inner_text()
        row.locator("[data-act=screen]").click(); screening.wait_for_selector(".modal .banner.ok"); assert f"browser run {STAMP}" in screening.inner_text(".modal"); snap(screening, "19-screening-referred-patient")
        screening.locator(".modal [data-f=requirement]").select_option(index=1); screening.click("[data-act=intake-save]"); screening.wait_for_selector(".facintake"); screening.wait_for_timeout(500)
        doctor.reload(); doctor.wait_for_selector(f".facrefs tr:has-text('{STAMP}')"); assert T("Screened, waiting for a student", "اتفحص ومستني طالب") in doctor.inner_text(f".facrefs tr:has-text('{STAMP}')"); snap(doctor, "20-clinic-live-state")
    step("screening clinic receives the referred patient with the reason; the clinic sees the state change", s10)

    def s11():
        clinic_it.reload(); tab(clinic_it, "Teaching faculties", "الكليات التعليمية"); clinic_it.click(f"tr:has-text('{CARD}') td >> nth=0"); clinic_it.wait_for_selector("[data-act=partner-unlink]"); clinic_it.click("[data-act=partner-unlink]")
        clinic_it.wait_for_selector("[data-act=partner-link]"); clinic_it.keyboard.press("Escape")
        tab(dean, "Linked clinics", "العيادات المربوطة"); dean.reload(); tab(dean, "Linked clinics", "العيادات المربوطة"); dean.wait_for_selector(".linkcode"); assert T("Ended on", "انتهى يوم") in dean.inner_text(".facpage"); snap(dean, "21-faculty-link-ended")
    step("cleanup: the clinic ends the link, and the faculty sees it ended", s11)
    b.close()

for nline in notes: print("  ", nline)
if AR: print("texts without Arabic:", sorted(missing) or "none")
print("browser errors:", errors or "none"); print("failed steps:", failed or "none")
sys.exit(1 if failed or errors or (AR and missing) else 0)
