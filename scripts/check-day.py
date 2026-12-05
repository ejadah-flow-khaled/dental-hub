"""What blocks a real clinic day on the patient side, in a real browser: attachments of incoming mail, the list "Addresses to fix",
and the switch "two factor login for everyone in this clinic".
Before running: build, then start the stand in mail server (node scripts/fake-mail-server.mjs 2526 /tmp/fake-mail.jsonl), the stand in mailbox
(node scripts/fake-imap-server.mjs 2143 /tmp/fake-imap-drop) and a server with the demo data whose worker is quick:
DH_MSG_TICK_MS=1000 DH_IMAP_EVERY_SEC=3600 PORT=4370 node server/dist/main.js   (DH_BASE, default http://localhost:4300).
IT opens the attachments of a patient's email (a picture is shown and saved to the patient file, a program disguised as a picture is refused),
looks at the attachment rules, a mail comes back so the address goes on the list "Addresses to fix" and is corrected there, and the switch for
two factor login of the whole clinic is shown (it stays off: IT of the sample clinic has no two factor). Everything is switched off at the end.
Run with a language: en (default) or ar. Ends with an error if a step failed, a browser error happened, or (Arabic) a text had no Arabic."""
import sys, os, time, json, base64
from playwright.sync_api import sync_playwright
LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/day-shots")
MAILPORT, DROP, IMAPPORT, IMAPPASS = os.environ.get("DH_MAILPORT", "2526"), os.environ.get("DH_IMAPDROP", "/tmp/fake-imap-drop"), os.environ.get("DH_IMAPPORT", "2143"), os.environ.get("DH_IMAPPASS", "imap-test")
STAMP = int(time.time()); AR = LANG == "ar"; T = (lambda en, ar: ar if AR else en)
errors, failed, missing = [], [], set(); os.makedirs(OUT, exist_ok=True); os.makedirs(DROP, exist_ok=True)
def drop(name, text): open(os.path.join(DROP, f"{STAMP}-{LANG}-{name}.eml"), "w", encoding="utf-8").write(text); time.sleep(0.8)
b64 = lambda b: base64.encodebytes(b).decode()
JPEG = bytes.fromhex("ffd8ffe000104a46494600010100000100010000") + bytes([7]) * 600 + bytes.fromhex("ffd9")
PDF = b"%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n"
EXE = b"MZ" + bytes(300) + b"This program cannot be run in DOS mode"
AR_NAME = "تقرير الأشعة.pdf"
from urllib.parse import quote

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_context(viewport={"width": 1360, "height": 1000}, accept_downloads=True).new_page()
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and not any(x in m.text for x in ("401", "403", "404", "400", "410")) else None)
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(BASE)
    if AR: pg.click("button:has-text('العربية')"); pg.wait_for_timeout(200)
    pg.fill("input[type=email]", "it@smilepoint.test"); pg.fill("input[type=password]", "Demo@2026"); pg.click("form button.primary"); pg.wait_for_selector(".topbar")
    if AR and pg.locator(".topbar button:has-text('العربية')").count(): pg.click(".topbar button:has-text('العربية')"); pg.wait_for_timeout(300)
    def snap(name): pg.wait_for_timeout(400); pg.screenshot(path=f"{OUT}/{name}-{LANG}.png", full_page=True); missing.update(pg.evaluate("[...(globalThis.__missingArabic || [])]") if AR else [])
    def js(path, method="GET", body=None, ok=True):
        r = pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => null) }; }", [path, method, body])
        assert (not ok) or r["s"] < 300, f"{method} {path} gave {r['s']}: {r['d']}"; return r["d"]
    def step(name, fn):
        try: fn(); print("ok  ", name)
        except Exception as e: failed.append(name); print("FAIL", name, "::", " | ".join(str(e).split("\n")[:4])[:500])
    def tab(en, ar): pg.click(f"[role=tab]:has-text('{T(en, ar)}')"); pg.wait_for_timeout(500)
    def fetch_now(): js("/api/messaging/inbox/fetch", "POST"); pg.wait_for_timeout(600)
    st = {}

    def setup():
        js("/api/messaging/settings", "PUT", {"public_url": "", "per_minute": 120, "email": {"on": True, "host": "127.0.0.1", "port": int(MAILPORT), "security": "none", "user": "", "from_name": "Smile Point Clinics", "from_addr": "care@smilepoint.test"}, "whatsapp": {"on": False}, "clear": {"smtp_pass": True, "wa_token": True}})
        js("/api/messaging/inbox/settings", "PUT", {"on": True, "host": "127.0.0.1", "port": int(IMAPPORT), "security": "none", "user": "clinic-mailbox", "password": IMAPPASS, "mark_seen": False})
        fetch_now()   # the first visit notes where the mailbox stands
        me = js("/api/me"); br = me["branches"][0]["id"]
        def patient(tag, name):
            email = f"{tag}-{STAMP}-{LANG}@patients.test"
            pid = js("/api/patients", "POST", {"full_name": f"{name} {STAMP % 100000}", "branch_id": br, "phone": f"+2012{str(STAMP + len(st) * 17)[-8:]}", "email": email, "confirm_new": True})["id"]
            return {"id": pid, "email": email, "name": f"{name} {STAMP % 100000}"}
        st["a"] = patient("att", T("Mona Files", "منى المرفقات")); st["b"] = patient("fix", T("Hala Address", "هالة العنوان"))
    step("set up: email to the stand in mail server, the mailbox read from the stand in mailbox, two invented patients", setup)

    def attachments():
        a = st["a"]
        drop("att", f"From: {a['name']} <{a['email']}>\nTo: care@smilepoint.test\nSubject: {T('My x-ray and the report', 'الأشعة والتقرير')}\nMessage-ID: <att-{STAMP}-{LANG}@patients.test>\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary=\"outer\"\n\n--outer\nContent-Type: text/plain; charset=utf-8\n\n{T('Here are my x-ray and the report from the other clinic.', 'دي الأشعة والتقرير من العيادة التانية.')}\n--outer\nContent-Type: image/jpeg; name=\"xray.jpg\"\nContent-Disposition: attachment; filename=\"xray.jpg\"\nContent-Transfer-Encoding: base64\n\n{b64(JPEG)}\n--outer\nContent-Type: application/pdf\nContent-Disposition: attachment; filename*=utf-8''{quote(AR_NAME)}\nContent-Transfer-Encoding: base64\n\n{b64(PDF)}\n--outer\nContent-Type: image/jpeg; name=\"photo.jpg\"\nContent-Disposition: attachment; filename=\"photo.jpg\"\nContent-Transfer-Encoding: base64\n\n{b64(EXE)}\n--outer--\n")
        fetch_now(); pg.goto(BASE + "/crm"); tab("Inbox", "الوارد"); pg.wait_for_selector("[data-box=inbox]")
        row = pg.locator(f"[data-thread='{a['id']}']"); row.wait_for(timeout=15000); row.click(); box = pg.locator("[data-box=mail-attachments]"); box.wait_for()
        names = box.locator("[data-att]").all_inner_texts(); assert any("xray.jpg" in x for x in names) and any(AR_NAME in x for x in names), names
        snap("01-inbox-attachments-listed")
        xray = box.locator("[data-att]", has_text="xray.jpg"); xray.locator("[data-act=att-open]").click(); xray.locator("[data-act=att-show]").wait_for()
        href = xray.locator("[data-act=att-show]").get_attribute("href"); r = pg.evaluate("async (h) => { const r = await fetch(h); return { s: r.status, t: r.headers.get('content-type') }; }", href); assert r == {"s": 200, "t": "image/jpeg"}, r
        with pg.expect_download() as d: xray.locator("[data-act=att-download]").click()
        assert d.value.suggested_filename == "xray.jpg", d.value.suggested_filename
        rep = box.locator("[data-att]", has_text=AR_NAME); rep.locator("[data-act=att-open]").click(); rep.locator("[data-act=att-download]").wait_for()
        with pg.expect_download() as d2: rep.locator("[data-act=att-download]").click()
        assert d2.value.suggested_filename == AR_NAME, d2.value.suggested_filename
        bad = box.locator("[data-att]", has_text="photo.jpg"); bad.locator("[data-act=att-open]").click(); bad.locator(".bad").wait_for()
        assert T("never opened or downloaded", "عمرها ما بتتفتح") in bad.inner_text(), bad.inner_text(); assert bad.locator("[data-act=att-download]").count() == 0
        xray.locator("[data-act=att-save]").click(); xray.locator(".chip.teal").wait_for(); snap("02-inbox-attachments-opened-refused-saved")
        studies = js(f"/api/r/studies?f_patient={a['id']}")["rows"]; assert any("xray.jpg" in (s.get("title") or "") for s in studies), studies
    step("attachments: listed with an Arabic name, a picture shown and downloaded, the PDF downloaded with its Arabic name, a disguised program refused, the picture saved to the patient file", attachments)

    def rules():
        pg.goto(BASE + "/settings"); tab("Messaging", "الرسائل"); box = pg.locator("[data-box=attachment-rules]"); box.wait_for(); box.scroll_into_view_if_needed(); snap("03-settings-attachment-rules")
    step("settings: IT's limits for attachments beside the mailbox settings", rules)

    def fix():
        bq = st["b"]; js("/api/messages/send", "POST", {"patient_id": bq["id"], "channel": "email", "text": T("Your appointment is tomorrow.", "ميعادك بكرة."), "purpose": "free_text"}); pg.wait_for_timeout(2500)
        drop("dsn", f"From: MAILER-DAEMON@mx.example (Mail Delivery System)\nTo: care@smilepoint.test\nSubject: Undelivered Mail Returned to Sender\nMessage-ID: <dsn-{STAMP}-{LANG}@mx.example>\nAuto-Submitted: auto-replied\nMIME-Version: 1.0\nContent-Type: multipart/report; report-type=delivery-status; boundary=\"B1\"\n\n--B1\nContent-Type: text/plain\n\nYour message could not be delivered.\n\n--B1\nContent-Type: message/delivery-status\n\nReporting-MTA: dns; mx.example\n\nFinal-Recipient: rfc822; {bq['email']}\nAction: failed\nStatus: 5.1.1\nDiagnostic-Code: smtp; 550 5.1.1 The email account that you tried to reach does not exist\n\n--B1--\n")
        fetch_now(); pg.goto(BASE + "/crm"); tab("Addresses to fix", "عناوين محتاجة تصليح"); pg.wait_for_selector("[data-box=email-fix]")
        row = pg.locator("[data-fix]", has_text=bq["email"]); row.wait_for(timeout=15000); snap("04-addresses-to-fix-list")
        pg.goto(f"{BASE}/patients/{bq['id']}"); bar = pg.locator("[data-box=patient-email-fix]"); bar.wait_for(timeout=15000); assert "5.1.1" in bar.inner_text(); bar.scroll_into_view_if_needed(); snap("05-patient-file-address-to-fix")
        pg.goto(BASE + "/crm"); tab("Addresses to fix", "عناوين محتاجة تصليح"); pg.locator("[data-fix]", has_text=bq["email"]).click(); pg.click("[data-act=fix-correct]")
        pg.fill("[data-box=email-fix] input[type=email]", f"fixed-{STAMP}-{LANG}@patients.test"); pg.locator("[data-box=resend] input[type=checkbox]").first.wait_for(); snap("06-correct-and-send-again")
        pg.click("[data-act=fix-correct-save]"); pg.locator("[data-box=email-fix] .banner.ok").wait_for(); snap("07-address-corrected")
        assert js(f"/api/patients/{bq['id']}/email-fix") is None
    step("a mail that came back: the address is on the list and in the patient file, corrected with the failed message sent again", fix)

    def twofa():
        pg.goto(BASE + "/settings"); tab("Permission groups", "مجموعات الصلاحيات"); box = pg.locator("[data-box=clinic-2fa]"); box.wait_for()
        assert T("your own account first", "لحسابك إنت الأول") in box.inner_text(); assert js("/api/security/two-factor-clinic")["on"] is False; snap("08-clinic-two-factor-switch")
    step("two factor for everyone in the clinic: the switch, its count, and the guard for an IT user without two factor (left off)", twofa)

    def clean():
        js("/api/messaging/inbox/settings", "PUT", {"on": False, "host": "", "user": "", "clear_password": True, "mark_seen": False}); js("/api/messaging/attachment-rules", "PUT", {"attach_max_mb": 15, "message_max_mb": 40, "allow_archives": False})
    step("clean up: the mailbox reader switched off again", clean)
    b.close()

if AR: print("texts without Arabic:", sorted(missing) or "none")
print("browser errors:", errors or "none"); print("failed steps:", failed or "none")
sys.exit(1 if failed or errors or (AR and missing) else 0)
