"""Automatic messages and the inbox in a real browser.
Before running: build, then start the stand in mail server (node scripts/fake-mail-server.mjs 2526 /tmp/fake-mail.jsonl), the stand in mailbox
(node scripts/fake-imap-server.mjs 2143 /tmp/fake-imap-drop) and a server with the demo data whose worker is quick:
DH_MSG_TICK_MS=1000 DH_AUTO_EVERY_SEC=2 DH_IMAP_EVERY_SEC=3600 PORT=4370 node server/dist/main.js   (DH_BASE, default http://localhost:4300).
IT looks at the automatic rules (all off), reads the dry run, switches the first reminder on and sees the email leave; the reminder list of the CRM
says the system sent it. IT then sets up reading the mailbox (a wrong password gives a clear sentence), a reply and a mail from an unknown
address arrive, the reply is answered from the inbox, the unknown mail is linked to the patient, and a mail that came back flags the address
in the patient file. Everything is switched off again at the end.
Run with a language: en (default) or ar. Ends with an error if a step failed, a browser error happened, or (Arabic) a text had no Arabic."""
import sys, os, time, json
from datetime import datetime, timedelta, timezone
from playwright.sync_api import sync_playwright
LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/auto-shots")
MAILFILE, MAILPORT = os.environ.get("DH_MAILFILE", "/tmp/fake-mail.jsonl"), os.environ.get("DH_MAILPORT", "2526")
DROP, IMAPPORT, IMAPPASS = os.environ.get("DH_IMAPDROP", "/tmp/fake-imap-drop"), os.environ.get("DH_IMAPPORT", "2143"), os.environ.get("DH_IMAPPASS", "imap-test")
STAMP = int(time.time()); AR = LANG == "ar"; T = (lambda en, ar: ar if AR else en)
errors, failed, missing = [], [], set(); os.makedirs(OUT, exist_ok=True); os.makedirs(DROP, exist_ok=True)
mails = lambda: [json.loads(l) for l in open(MAILFILE)] if os.path.exists(MAILFILE) else []
def wait_mail(to, pred=lambda m: True, secs=25):
    for _ in range(secs * 2):
        got = [m for m in mails() if to in m["to"] and pred(m)]
        if got: return got[-1]
        time.sleep(0.5)
    raise AssertionError(f"no email reached {to}")
def drop(name, text):
    open(os.path.join(DROP, f"{STAMP}-{LANG}-{name}.eml"), "w", encoding="utf-8").write(text); time.sleep(0.8)

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_context(viewport={"width": 1360, "height": 1000}).new_page()
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and not any(x in m.text for x in ("401", "403", "404", "400")) else None)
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
    def all_off():
        for k in ["reminder_1", "reminder_2", "after_visit", "recall", "birthday", "balance"]: js(f"/api/messaging/auto/{k}", "PUT", {"is_on": False, "send_from": "09:00", "send_to": "21:00"})
        js("/api/messaging/auto/reminder_1", "PUT", {"amount": 24})
        js("/api/messaging/inbox/settings", "PUT", {"on": False, "host": "", "user": "", "clear_password": True, "mark_seen": False})
    st = {}

    def setup():
        js("/api/messaging/settings", "PUT", {"public_url": "", "per_minute": 120, "email": {"on": True, "host": "127.0.0.1", "port": int(MAILPORT), "security": "none", "user": "", "from_name": "Smile Point Clinics", "from_addr": "care@smilepoint.test"}, "whatsapp": {"on": False}, "clear": {"smtp_pass": True, "wa_token": True}})
        all_off(); me = js("/api/me"); br = me["branches"][0]["id"]
        t0 = (datetime.now(timezone.utc) + timedelta(days=1)).replace(hour=10, minute=0, second=0, microsecond=0)   # 12:00 or 13:00 in Cairo, tomorrow
        def patient(tag, name):
            email = f"{tag}-{STAMP}-{LANG}@patients.test"
            pid = js("/api/patients", "POST", {"full_name": f"{name} {STAMP % 100000}", "branch_id": br, "phone": f"+2012{str(STAMP + len(st) * 13)[-8:]}", "email": email, "confirm_new": True})["id"]
            return {"id": pid, "email": email, "name": f"{name} {STAMP % 100000}"}
        st["a"] = patient("auto", T("Farida Auto", "فريدة التذكير")); st["b"] = patient("bounce", T("Karim Bounce", "كريم الراجع"))
        st["ap"] = js("/api/appointments", "POST", {"branch_id": br, "patient_id": st["a"]["id"], "starts_at": t0.isoformat(), "ends_at": (t0 + timedelta(minutes=30)).isoformat()})["id"]
    step("setup: email through the stand in mail server, WhatsApp off, every rule off, two patients and an appointment tomorrow", setup)

    def rules_off():
        pg.goto(BASE + "/settings"); tab("Messaging", "الرسائل"); pg.wait_for_selector("[data-box=auto-rules] [data-rule=balance]")
        assert pg.locator("[data-rule]").count() == 6
        chips = pg.locator("[data-rule] .row .chip").all_inner_texts(); assert all(c == T("Switched off", "مقفولة") for c in chips), chips
        assert pg.locator("[data-rule=reminder_1] select option[value=whatsapp]").count() == 0, "WhatsApp cannot be chosen while that channel is off"
        pg.locator("[data-box=auto-rules]").scroll_into_view_if_needed(); snap("01-rules-all-off")
    step("settings: six automatic rules, all switched off, WhatsApp not on offer", rules_off)

    def dry_run():
        r = pg.locator("[data-rule=reminder_1]"); r.locator("input[type=number]").fill("47"); r.locator("input[type=time]").nth(0).fill("00:00"); r.locator("input[type=time]").nth(1).fill("23:59")
        r.locator("[data-act=preview]").click(); pg.wait_for_selector(".modal table"); row = pg.locator(f".modal tr:has-text('{st['a']['name']}')"); assert row.count() == 1, "the patient with an appointment tomorrow is in the dry run"
        assert st["a"]["email"] in row.inner_text(); assert pg.locator(".modal .chip.green").inner_text().split()[0].isdigit()
        snap("02-dry-run-next-48-hours"); pg.keyboard.press("Escape"); pg.wait_for_selector(".modal", state="detached")
        assert not [m for m in mails() if st["a"]["email"] in m["to"]], "a dry run sends nothing"
    step("dry run: what the first reminder would send in the next 48 hours, with the numbers on the screen, and nothing leaves", dry_run)

    def switch_on():
        r = pg.locator("[data-rule=reminder_1]"); r.locator("[data-act=rule-on]").click(); pg.wait_for_selector("[data-rule=reminder_1] .chip.green")
        assert r.locator(".row .chip").first.inner_text() == T("Switched on", "شغالة")
        m = wait_mail(st["a"]["email"]); st["subject"] = m.get("subject") or ""
        r.scroll_into_view_if_needed(); snap("03-first-reminder-switched-on")
    step("switch the first reminder on: the worker creates the reminder and the email reaches the stand in mail server", switch_on)

    def crm_list():
        pg.goto(BASE + "/crm"); tab("Reminders", "التذكيرات"); pg.wait_for_selector("table.data tbody tr")
        row = pg.locator(f"table.data tr:has-text('{st['a']['name']}')"); row.wait_for(); chip = row.locator(".chip.green[data-auto='1']"); chip.wait_for()
        assert chip.inner_text() == T("Sent by the system", "السيستم بعتها"); row.scroll_into_view_if_needed(); snap("04-reminder-list-sent-by-the-system")
    step("CRM reminder list: tomorrow's appointment is marked as sent by the system", crm_list)

    def mailbox():
        pg.goto(BASE + "/settings"); tab("Messaging", "الرسائل"); box = pg.locator("[data-box=mailbox]"); box.wait_for()
        ins = box.locator("input.input"); ins.nth(0).fill("127.0.0.1"); ins.nth(1).fill(IMAPPORT); box.locator("select").select_option("none"); ins.nth(2).fill("clinic-mailbox"); ins.nth(3).fill("not-the-password")
        box.locator("[data-act=test-mailbox]").click(); box.locator(".banner.err").wait_for(); assert T("refused the user name or the password", "رفض اسم المستخدم أو كلمة سر") in box.locator(".banner.err").inner_text()
        snap("05-mailbox-wrong-password-clear-sentence")
        box.locator("input[type=password]").fill(IMAPPASS); box.locator("[data-act=test-mailbox]").click(); box.locator(".banner.ok").wait_for(); assert T("The mailbox opened", "صندوق البريد اتفتح") in box.locator(".banner.ok").inner_text()
        box.locator("input[type=checkbox]").first.check(); box.locator("[data-act=save-mailbox]").click(); box.locator(".chip.green").first.wait_for()
        box.locator("[data-act=fetch-mailbox]").click(); pg.wait_for_timeout(1500)   # the first visit only notes where the mailbox stands: older mail is not brought in
        assert js("/api/messaging/inbox/settings")["started"] is True; box.scroll_into_view_if_needed(); snap("06-mailbox-switched-on")
    step("settings: reading the mailbox, a wrong password gives a clear sentence, the right one opens it, the first visit takes nothing old", mailbox)

    def arrive():
        a, bq = st["a"], st["b"]; js("/api/messages/send", "POST", {"patient_id": bq["id"], "channel": "email", "text": T("Hello, your next visit is on Sunday.", "أهلاً، زيارتك الجاية يوم الحد."), "purpose": "free_text"}); wait_mail(bq["email"])
        drop("1-reply", f"From: {a['name']} <{a['email']}>\nTo: care@smilepoint.test\nSubject: Re: reminder\nMessage-ID: <reply-{STAMP}-{LANG}@patients.test>\nMIME-Version: 1.0\nContent-Type: text/plain; charset=utf-8\n\n{T('Thank you. Can we make it one hour later?', 'شكراً. ممكن نخليها ساعة بعد كده؟')}\n")
        st["other"] = f"other-{STAMP}-{LANG}@elsewhere.example"
        drop("2-unknown", f"From: {st['other']}\nTo: care@smilepoint.test\nSubject: {T('From my other address', 'From my other address')}\nMessage-ID: <unknown-{STAMP}-{LANG}@elsewhere.example>\nContent-Type: text/plain; charset=utf-8\n\n{T('This is Farida, writing from my other mail.', 'أنا فريدة، بكتب من إيميلي التاني.')}\n")
        drop("3-bounce", f"From: MAILER-DAEMON@mx.example (Mail Delivery System)\nTo: care@smilepoint.test\nSubject: Undelivered Mail Returned to Sender\nMessage-ID: <dsn-{STAMP}-{LANG}@mx.example>\nAuto-Submitted: auto-replied\nMIME-Version: 1.0\nContent-Type: multipart/report; report-type=delivery-status; boundary=\"B1\"\n\n--B1\nContent-Type: text/plain; charset=us-ascii\n\nYour message could not be delivered.\n\n--B1\nContent-Type: message/delivery-status\n\nReporting-MTA: dns; mx.example\n\nFinal-Recipient: rfc822; {bq['email']}\nAction: failed\nStatus: 5.1.1\nDiagnostic-Code: smtp; 550 5.1.1 No such user here\n\n--B1--\n")
        pg.goto(BASE + "/crm"); tab("Inbox", "الوارد"); pg.wait_for_selector("[data-box=inbox]"); pg.click("[data-act=fetch-inbox]")
        row = pg.locator(f"[data-thread='{a['id']}']"); row.wait_for(timeout=15000); assert row.locator(".badge").inner_text() == "1", "one unread message"
        row.click(); pg.wait_for_selector(f"[data-open-thread='{a['id']}'] .bubble.in.new"); assert T("one hour later", "ساعة بعد كده") in pg.locator(".bubble.in").last.inner_text()
        assert pg.locator(".bubble.out").count() >= 1, "the reminder the system sent is in the same conversation"; snap("07-inbox-conversation-with-the-reply")
    step("inbox: the reply arrives in the patient's conversation, unread, under the reminder the system sent", arrive)

    def answer():
        a = st["a"]; pg.fill("[data-open-thread] textarea", T("Yes, one hour later is fine. See you then.", "تمام، ساعة بعد كده مناسبة. مستنيينك.")); pg.click("[data-act=reply]"); pg.locator("[data-open-thread] .chip.teal").wait_for()
        m = wait_mail(a["email"], lambda m: (m.get("subject") or "").lower().startswith("re:")); assert m
        sel = pg.locator("[data-open-thread] select"); me_opt = sel.locator("option", has_text=T("(me)", "(أنا)")).first.get_attribute("value"); sel.select_option(me_opt); pg.wait_for_timeout(700)
        assert pg.locator(f"[data-thread='{a['id']}'] .badge").count() == 0, "answering marks the conversation as read"
        pg.click("[data-filter=mine]"); pg.locator(f"[data-thread='{a['id']}']").wait_for(); snap("08-inbox-answered-and-given-to-me")
    step("inbox: answer by email through the outbox, give the conversation to me, it counts as read", answer)

    def link():
        a = st["a"]; pg.click("[data-filter=unmatched]"); card = pg.locator(f"[data-unmatched]:has-text('{st['other']}')"); card.wait_for(); snap("09-inbox-mail-from-an-unknown-address")
        card.locator("[data-act=link]").click(); card.locator(".searchbox input").fill(a["name"]); card.locator(".results button").first.click()
        pg.wait_for_selector(f"[data-open-thread='{a['id']}']"); assert pg.locator(".bubble.in").count() == 2, "the linked mail joined the conversation"; snap("10-inbox-linked-to-the-patient")
    step("inbox: mail from an unknown address is linked to the patient and joins the conversation", link)

    def bounced():
        bq = st["b"]; pg.goto(f"{BASE}/patients/{bq['id']}"); warn = pg.locator("[data-box=patient-auto] .banner.warn"); warn.wait_for(timeout=15000); assert "5.1.1" in warn.inner_text()
        r = js("/api/messages/send", "POST", {"patient_id": bq["id"], "channel": "email", "text": "x", "purpose": "free_text"}, ok=False); assert "came back" in (r or {}).get("message", ""), r
        warn.scroll_into_view_if_needed(); snap("11-patient-file-address-came-back")
        pg.goto(BASE + "/crm"); tab("Outbox", "صندوق الإرسال"); pg.wait_for_selector("table.data tbody tr"); pg.locator(f"table.data tr:has-text('{bq['email']}') .chip.red").first.wait_for(); snap("12-outbox-failed-because-the-mail-came-back")
        # confirming the address is now a step with a tick (the list "Addresses to fix" and the patient file use the same actions)
        pg.goto(f"{BASE}/patients/{bq['id']}"); pg.click("[data-act=fix-confirm]"); pg.check("[data-box=patient-email-fix] input[type=checkbox]"); pg.click("[data-act=fix-confirm-save]")
        pg.wait_for_selector("[data-box=patient-email-fix].banner.ok"); pg.goto(f"{BASE}/patients/{bq['id']}"); pg.wait_for_timeout(800); assert pg.locator("[data-box=patient-email-fix]").count() == 0
    step("a mail that came back: the patient file says so, sending is refused in a sentence, the outbox shows the failure, staff confirm the address", bounced)

    def clean():
        all_off(); pg.goto(BASE + "/settings"); tab("Messaging", "الرسائل"); pg.wait_for_selector("[data-rule=reminder_1]"); assert all(c == T("Switched off", "مقفولة") for c in pg.locator("[data-rule] .row .chip").all_inner_texts())
    step("clean up: every rule and the mailbox reader switched off again", clean)
    b.close()
if AR: print("texts without Arabic:", sorted(missing) or "none")
print("browser errors:", errors or "none"); print("failed steps:", failed or "none")
sys.exit(1 if failed or errors or (AR and missing) else 0)
