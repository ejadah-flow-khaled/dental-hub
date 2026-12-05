"""Sending from the system, in a real browser, with a stand in mail server on this machine (no real mailbox, no outside network).
Before running: start the stand in mail server (node scripts/fake-mail-server.mjs 2526 /tmp/fake-mail.jsonl) and a server with the demo data
(DH_BASE, default http://localhost:4300; DH_MSG_TICK_MS=1000 makes the outbox worker quick).
IT sets up email in Settings, sends a test, sees a clear error for a wrong port; the reception sends a reminder by email from the system,
sees it sent in the outbox, sees a refused address fail with the mail server's words, and a campaign goes to the outbox with the refusals listed.
Run with a language: en (default) or ar. Ends with an error if a step failed, a browser error happened, or (Arabic) a text had no Arabic."""
import sys, os, time, json
from playwright.sync_api import sync_playwright

LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/msg-shots")
MAILFILE, MAILPORT = os.environ.get("DH_MAILFILE", "/tmp/fake-mail.jsonl"), os.environ.get("DH_MAILPORT", "2526")
STAMP = int(time.time()); AR = LANG == "ar"; T = (lambda en, ar: ar if AR else en)
errors, failed, missing = [], [], set(); os.makedirs(OUT, exist_ok=True)
mails = lambda: [json.loads(l) for l in open(MAILFILE)] if os.path.exists(MAILFILE) else []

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
    def js(path, method="GET", body=None):
        r = pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => null) }; }", [path, method, body])
        assert r["s"] < 300, f"{method} {path} gave {r['s']}: {r['d']}"; return r["d"]
    def step(name, fn):
        try: fn(); print("ok  ", name)
        except Exception as e: failed.append(name); print("FAIL", name, "::", " | ".join(str(e).split("\n")[:4])[:500])
    def tab(en, ar): pg.click(f"[role=tab]:has-text('{T(en, ar)}')"); pg.wait_for_timeout(500)
    st = {}

    def settings():
        js("/api/messaging/settings", "PUT", {"public_url": "", "per_minute": 120, "email": {"on": False, "host": "", "user": ""}, "whatsapp": {"on": False}, "clear": {"smtp_pass": True, "wa_token": True}})   # a clean start
        pg.goto(BASE + "/settings"); tab("Messaging", "الرسائل"); pg.wait_for_selector("[data-box=email]")
        assert pg.locator("[data-box=whatsapp] .chip").first.inner_text() == T("Switched off", "مقفول"), "WhatsApp must be off at the start"
        assert pg.locator("[data-box=whatsapp] .banner.warn").count() == 1, "the cost note for WhatsApp is shown"
        snap("01-settings-both-off")
        g = pg.locator(".msgset .panel").first.locator("input.input"); g.nth(0).fill(BASE)
        e = pg.locator("[data-box=email]"); e.locator("input[type=checkbox]").check(); i = e.locator("input.input")
        i.nth(0).fill("127.0.0.1"); i.nth(1).fill(MAILPORT); e.locator("select").select_option("none"); i.nth(4).fill("Smile Point Clinics"); i.nth(5).fill("care@smilepoint.test"); i.nth(6).fill("reception@smilepoint.test")
        n = len(mails()); pg.click("[data-act=test-email]"); pg.wait_for_selector("[data-box=email] .banner.ok", timeout=15000)
        assert len(mails()) == n + 1 and mails()[-1]["to"] == ["it@smilepoint.test"], "the test email reached the stand in mail server"
        assert pg.locator("[data-box=email] .chip").first.inner_text() == T("Switched on", "شغال")
        snap("02-settings-email-test-ok")
    step("settings: both channels off at first, email set up, test email arrives", settings)

    def wrong_port():
        i = pg.locator("[data-box=email] input.input"); i.nth(1).fill("1"); pg.click("[data-act=test-email]"); pg.wait_for_selector("[data-box=email] .banner.err", timeout=40000)
        st["err"] = pg.locator("[data-box=email] .banner.err").inner_text(); assert T("Could not reach the mail server", "مقدرناش نوصل لسيرفر الإيميل") in st["err"], st["err"]
        snap("03-settings-wrong-port-clear-error")
        i.nth(1).fill(MAILPORT); pg.click("[data-act=save-messaging]"); pg.wait_for_selector(".msgset .chip.green:has-text('%s')" % T("Saved", "اتحفظ"))
        s = js("/api/messaging/settings"); assert s["email"]["port"] == int(MAILPORT) and "secrets" not in s and s["secrets_set"]["smtp_pass"] is False
    step("settings: a wrong port gives a plain sentence, not a code", wrong_port)

    def reminder():
        rows = js("/api/reminders?kind=balance")["rows"]; r = next(x for x in rows if not x["sent"] and x.get("patient_id")); st["pid"] = r["patient_id"]; st["mail"] = f"browser-{STAMP}@patients.test"
        js(f"/api/patients/{r['patient_id']}", "PATCH", {"email": st["mail"]})
        pg.goto(BASE + "/crm"); tab("Reminders", "التذكيرات"); pg.locator(".filterchips button").nth(3).click()   # the list of unpaid balances
        pg.wait_for_selector("table.data tbody tr"); row = pg.locator(f"table.data tbody tr:has(a[href='/patients/{r['patient_id']}'])").first; row.wait_for(); row.locator("[data-ch=email]").click()
        row.locator(".sysend .chip.teal").wait_for(); snap("04-reminder-sent-from-the-system")
        tab("Outbox", "صندوق الإرسال"); pg.wait_for_selector(".outboxbar"); deadline = time.time() + 30
        while time.time() < deadline and not any(st["mail"] in m["to"] for m in mails()): time.sleep(0.5)
        assert any(st["mail"] in m["to"] for m in mails()), "the worker sent the reminder to the stand in mail server"
        pg.click(".outboxbar button"); pg.wait_for_selector(f"table.data tbody tr:has-text('{st['mail']}') .chip.teal, table.data tbody tr:has-text('{st['mail']}') .chip.green"); snap("05-outbox-sent")
    step("reminder: sent by email from the system, the worker delivers it, the outbox shows it", reminder)

    def refused():
        bad = f"reject-{STAMP}@patients.test"; js(f"/api/patients/{st['pid']}", "PATCH", {"email": bad})
        pg.goto(f"{BASE}/patients/{st['pid']}"); pg.wait_for_selector("[data-act=patient-message]"); snap("06-patient-file-channels")
        pg.click("[data-act=patient-message]"); pg.fill(".modal textarea", T("Hello, please call the clinic about your appointment.", "أهلاً، من فضلك كلم العيادة بخصوص ميعادك.")); snap("07-patient-free-message"); pg.click(".modal .btn.primary"); pg.wait_for_selector(".patmsg .chip.teal")
        pg.goto(BASE + "/crm"); tab("Outbox", "صندوق الإرسال"); deadline = time.time() + 30
        while time.time() < deadline:
            pg.click(".outboxbar button"); pg.wait_for_timeout(700)
            if pg.locator(f"table.data tbody tr:has-text('{bad}') .chip.red").count(): break
        row = pg.locator(f"table.data tbody tr:has-text('{bad}')").first; assert row.locator(".chip.red").count() == 1, "the refused address shows as failed"
        assert "No such user here" in row.inner_text() and row.locator("[data-act=retry]").count() == 1, "with the mail server's own words and a button to send again"
        snap("08-outbox-failed-with-reason")
    step("a refused address: failed in the outbox with the reason, can be sent again by hand", refused)

    def campaign():
        c = js("/api/r/campaigns", "POST", {"name": f"Browser offer {STAMP}", "channel": "whatsapp", "body": T("Hello {name}, teeth whitening offer this week at {clinic}.", "أهلاً {name}، عرض تبييض الأسنان الأسبوع ده في {clinic}.")})
        js(f"/api/r/campaigns/{c['id']}", "PATCH", {"segment": {"gender": "female", "no_visit_months": 3}}); st["prepared"] = js(f"/api/campaigns/{c['id']}/build", "POST")["prepared"]
        for k, m in enumerate(js(f"/api/campaigns/{c['id']}/messages?status=pending")[:2]): js(f"/api/patients/{m['patient_id']}", "PATCH", {"email": f"offer{k}-{STAMP}@patients.test"})   # two of them get an address; the rest have none
        pg.goto(BASE + "/outreach"); tab("Campaigns", "الحملات"); pg.click(f"table tbody tr:has-text('Browser offer {STAMP}')"); pg.wait_for_selector("[data-act=send-all]"); snap("09-campaign-send-all-button")
        pg.click("[data-act=send-all]"); pg.wait_for_selector("[data-act=confirm-send-all]"); snap("10-campaign-confirm"); pg.click("[data-act=confirm-send-all]"); pg.wait_for_selector(".campsend .banner.ok", timeout=60000)
        st["result"] = pg.locator(".campsend .banner.ok").inner_text().replace("\n", " | "); snap("11-campaign-result-with-refusals")
        assert st["result"].startswith("2 "), "two messages were queued, the patients without an address were refused"
        pg.goto(BASE + "/crm"); tab("Outbox", "صندوق الإرسال"); pg.wait_for_selector(".outboxbar"); snap("12-outbox-after-campaign")
    step("campaign: all waiting messages go to the outbox after a count and a confirmation, refusals are listed", campaign)

    b.close()
print("prepared campaign messages:", st.get("prepared")); print("campaign result:", st.get("result")); print("wrong port sentence:", st.get("err"))
print("mails received by the stand in server:", len(mails()))
if AR: print("texts without Arabic:", sorted(missing) or "none")
print("browser errors:", errors or "none"); print("failed steps:", failed or "none")
sys.exit(1 if failed or errors or (AR and missing) else 0)
