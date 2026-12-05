"""Two things in a real browser.
A. The rule "two factor login required for a group": IT switches it on for a group in Settings, a member logs in and sees only the set up screen,
   sets it up with an authenticator code and continues without logging in again; the account window no longer offers "turn off"; a member of a group
   with grace days sees the reminder with the days left.
B. The email side of the patient portal login: the clinic also emails the activation code, the patient uses "I forgot my password" with the code
   from the email, and with the clinic's second step on the login asks for a 6 digit code from the email.
Before running, from the project folder: start the stand in mail server (node scripts/sec2-mail-server.mjs 2527 /tmp/sec2-mail.jsonl) and a server with
the demo data (DH_BASE, default http://localhost:4300) started with DH_PORTAL_TRIES=1000 DH_MSG_TICK_MS=1000.
The check makes its own group, users and patient in the sample clinic, switches the clinic's email on for the stand in server and off again at the end.
Run with a language: en (default) or ar. Ends with an error if a step failed, a browser error happened, or (Arabic) a text had no Arabic."""
import sys, os, time, json, re, hmac, hashlib, struct, base64
from playwright.sync_api import sync_playwright

LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/sec2-shots")
MAILFILE, MAILPORT = os.environ.get("DH_MAILFILE", "/tmp/sec2-mail.jsonl"), int(os.environ.get("DH_MAILPORT", "2527"))
STAMP = str(int(time.time()))[-6:]; AR = LANG == "ar"; T = (lambda en, ar: ar if AR else en)
PW, STAFF_PW = f"Quiet-garden-{STAMP}", f"Rule@{STAMP}x"
LOCAL = f"016{STAMP}{'1' if AR else '0'}0"; PHONE = "+2" + LOCAL; MAILBOX = f"portal.{STAMP}.{LANG}@patients.test"
errors, failed, missing, facts = [], [], set(), {}
os.makedirs(OUT, exist_ok=True)
mails = lambda to: [m for m in (json.loads(l) for l in open(MAILFILE)) if to in m["to"]] if os.path.exists(MAILFILE) else []
def wait_mail(to, count):
    for _ in range(60):
        if len(mails(to)) >= count: return mails(to)[count - 1]
        time.sleep(0.25)
    raise AssertionError(f"no message number {count} for {to}")
def totp(key_b32, shift=0):
    key = base64.b32decode(key_b32.replace(" ", "") + "=" * (-len(key_b32.replace(" ", "")) % 8)); h = hmac.new(key, struct.pack(">Q", int(time.time()) // 30 + shift), hashlib.sha1).digest(); o = h[-1] & 15
    return str((struct.unpack(">I", h[o:o + 4])[0] & 0x7fffffff) % 1000000).zfill(6)

with sync_playwright() as p:
    b = p.chromium.launch()
    def page(w=1360, h=950):
        pg = b.new_context(viewport={"width": w, "height": h}).new_page()
        pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and not any(x in m.text for x in ("401", "403", "404", "400", "429")) else None)
        pg.on("pageerror", lambda e: errors.append(str(e))); return pg
    def snap(pg, name):
        pg.wait_for_timeout(400); pg.screenshot(path=f"{OUT}/{name}-{LANG}.png", full_page=True); missing.update(pg.evaluate("[...(globalThis.__missingArabic || [])]") if AR else [])
    def js(pg, path, method="GET", body=None, ok=True):
        r = pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => null) }; }", [path, method, body])
        assert (r["s"] < 300) == ok, f"{method} {path} gave {r['s']}: {r['d']}"; return r["d"]
    def step(name, fn):
        try: fn(); print("ok  ", name)
        except Exception as e: failed.append(name); print("FAIL", name, "::", " | ".join(str(e).split("\n")[:4])[:500])
    def staff_login(pg, email, password, wait=".topbar"):
        pg.goto(BASE)
        if AR and pg.locator("button:has-text('العربية')").count(): pg.click("button:has-text('العربية')"); pg.wait_for_timeout(200)
        pg.fill("input[type=email]", email); pg.fill("input[type=password]", password); pg.click("form button.primary"); pg.wait_for_selector(wait)
        if AR and wait == ".topbar" and pg.locator(".topbar button:has-text('العربية')").count(): pg.click(".topbar button:has-text('العربية')"); pg.wait_for_timeout(300)

    it = page(); staff_login(it, "it@smilepoint.test", "Demo@2026")
    st = {}

    # ---------- A. the group rule
    def make():
        st["g0"] = js(it, "/api/permission-groups", "POST", {"name": f"Check rule {STAMP}{LANG}", "permissions": ["patients.view", "dashboard.view"]})["id"]
        st["g5"] = js(it, "/api/permission-groups", "POST", {"name": f"Check grace {STAMP}{LANG}", "permissions": ["patients.view", "dashboard.view"]})["id"]
        for n, g in (("now", st["g0"]), ("grace", st["g5"])): js(it, "/api/users", "POST", {"email": f"check.{n}.{STAMP}{LANG}@rulecheck.test", "name": f"Check {n} {STAMP}", "password": STAFF_PW, "group_ids": [g]})
        it.goto(BASE + "/settings"); it.click(f"[role=tab]:has-text('{T('Permission groups', 'مجموعات الصلاحيات')}')"); it.click(f"table.data tr:has-text('Check rule {STAMP}{LANG}')"); it.wait_for_selector("[data-box=group-2fa]")
        box = it.locator("[data-box=group-2fa]"); assert box.locator("button[data-act=rule-save]").is_disabled(), "nothing to save before a change"
        box.locator("input[type=checkbox]").check(); snap(it, "A1-group-rule-box"); box.locator("button[data-act=rule-save]").click()
        it.wait_for_selector("[data-box=group-2fa] [role=alertdialog]"); st["ask"] = it.locator("[data-box=group-2fa] [role=alertdialog]").inner_text().replace("\n", " "); assert st["ask"].startswith("1"), st["ask"]; snap(it, "A2-group-rule-confirm")
        it.click("[data-act=rule-confirm]"); it.wait_for_selector("[data-box=group-2fa] .banner.ok"); facts["confirm text"] = st["ask"]
        it.click(f".modal button:has-text('{T('Cancel', 'إلغاء')}') >> nth=-1"); it.wait_for_selector(f"table.data tr:has-text('Check rule {STAMP}{LANG}') .chip"); snap(it, "A3-groups-list-with-chip")
        js(it, f"/api/permission-groups/{st['g5']}/two-factor", "POST", {"required": True, "grace_days": 5})
    step("IT: the rule box in a permission group, the count of members before confirming, the chip in the list", make)

    member = page()
    def forced():
        staff_login(member, f"check.now.{STAMP}{LANG}@rulecheck.test", STAFF_PW, wait="[data-screen=forced-2fa]")
        if AR and member.locator("[data-screen=forced-2fa] button:has-text('العربية')").count(): member.click("[data-screen=forced-2fa] button:has-text('العربية')"); member.wait_for_timeout(200)
        assert member.locator(".topbar").count() == 0 and member.locator("nav.nav").count() == 0, "no menu and no top bar in a limited session"; snap(member, "A4-forced-set-up")
        member.goto(BASE + "/patients"); member.wait_for_selector("[data-screen=forced-2fa]"); assert member.locator("table").count() == 0, "another address shows the same screen"
        r = member.evaluate("async () => { const r = await fetch('/api/patients'); return { s: r.status, d: await r.json() }; }"); assert r["s"] == 403 and r["d"]["code"] == "two_factor_setup_required", r
        member.fill("input[type=password]", "wrong-password"); member.click("[data-screen=forced-2fa] form button.primary"); member.wait_for_selector(".banner.err")
        member.fill("input[type=password]", STAFF_PW); member.click("[data-screen=forced-2fa] form button.primary"); member.wait_for_selector("[data-key]"); member.wait_for_selector("[data-screen=forced-2fa] img")
        key = member.locator("[data-key]").inner_text(); snap(member, "A5-forced-scan")
        member.fill("input[name=code]", totp(key)); member.click("[data-screen=forced-2fa] form button.primary"); member.wait_for_selector("pre.codes"); assert len(member.locator("pre.codes").inner_text().split()) == 10; snap(member, "A6-forced-recovery-codes")
        member.click("[data-act=continue]"); member.wait_for_selector(".topbar"); assert member.locator("nav.nav").count() == 1, "the same session is a normal one now"
        member.goto(BASE + "/patients"); member.wait_for_selector("table"); snap(member, "A7-after-set-up")
    step("member: only the set up screen until two factor is on, then the same session works", forced)

    def no_off():
        member.click("[data-act=account]"); member.wait_for_selector("[data-note='2fa-required']"); assert member.locator("[data-act='2fa-off']").count() == 0, "no turn off button while the group requires it"; snap(member, "A8-account-cannot-turn-off")
        r = member.evaluate("async () => { const r = await fetch('/api/auth/2fa/disable', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'x', code: '000000' }) }); return r.status; }"); assert r == 403, r
    step("member: the account window says it cannot be turned off, and the server refuses it", no_off)

    def grace():
        g = page(); staff_login(g, f"check.grace.{STAMP}{LANG}@rulecheck.test", STAFF_PW); g.wait_for_selector("[data-banner='2fa']")
        txt = g.locator("[data-banner='2fa']").inner_text().replace("\n", " "); assert "5" in txt, txt; facts["grace banner"] = txt; snap(g, "A9-grace-banner")
        g.click("[data-banner='2fa'] button"); g.wait_for_selector("[data-act='2fa-on']")
    step("member of a group with grace days: full access, with the reminder and the days left", grace)

    # ---------- B. the portal and email
    def mail_on():
        js(it, "/api/messaging/settings", "PUT", {"public_url": BASE, "per_minute": 120, "quiet_from": "00:00", "quiet_to": "00:00", "email": {"on": True, "host": "127.0.0.1", "port": MAILPORT, "security": "none", "user": "", "from_name": "Smile Point Clinics", "from_addr": "care@smilepoint.test", "reply_to": ""}})
        brs = [x["id"] for x in js(it, "/api/me")["branches"]]
        st["pat"] = js(it, "/api/patients", "POST", {"full_name": f"Portal Mail {STAMP}", "branch_id": brs[0], "phone": PHONE, "email": MAILBOX, "confirm_new": True})
        it.goto(f"{BASE}/patients/{st['pat']['id']}"); it.click(f".hubbar button:has-text('{T('Portal account', 'حساب البوابة')}')"); it.wait_for_selector(".modal [data-act=code-email]")
        it.check(".modal [data-act=code-email]"); it.click(f".modal button.primary:has-text('{T('Make an activation code', 'اعمل كود تفعيل')}')"); it.wait_for_selector(".slip .code"); it.wait_for_selector("[data-note=code-email].ok"); it.wait_for_selector(".slip img")
        st["code"] = it.locator(".slip .code").inner_text().strip(); st["addr"] = it.locator(".slip .addr").inner_text().strip(); st["clinic"] = st["addr"].rsplit("/", 1)[1]
        m = wait_mail(MAILBOX, 1); assert st["code"] in m["text"], "the email carries the code on the slip"; assert f"/p/{st['clinic']}/activate" in m["text"]; facts["activation email subject"] = m["subject"]; snap(it, "B1-slip-also-by-email")
    step("staff: the activation code on the slip is also sent by email (stand in mail server)", mail_on)

    pat = page(400, 860)
    def lang_btn():
        if not AR and pat.locator("header button:has-text('English')").count(): pat.click("header button:has-text('English')"); pat.wait_for_timeout(200)
    def forgot():
        pat.goto(f"{st['addr']}/activate"); pat.wait_for_selector(".portalbox form"); lang_btn()
        pat.fill("input[type=tel]", LOCAL); pat.fill("input[autocomplete=one-time-code]", st["code"]); boxes = pat.locator("input[autocomplete=new-password]"); boxes.nth(0).fill(PW); boxes.nth(1).fill(PW); pat.click(".portalbox form button.primary"); pat.wait_for_selector(".banner.ok")
        pat.wait_for_selector("[data-act=forgot]"); snap(pat, "B2-login-with-forgot-link"); pat.click("[data-act=forgot]"); pat.wait_for_selector(".portalbox form"); assert pat.url.endswith("/forgot"), pat.url
        pat.fill("input[type=tel]", LOCAL); pat.click(".portalbox form button.primary"); pat.wait_for_selector("input[name=mailcode]"); facts["forgot answer"] = pat.locator(".banner.ok").inner_text(); snap(pat, "B3-forgot-code-sent")
        m = wait_mail(MAILBOX, 2); code = re.search(r"[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}", m["text"]).group(0)
        pat.fill("input[name=mailcode]", "AAAA-BBBB"); boxes = pat.locator("input[autocomplete=new-password]"); boxes.nth(0).fill(PW + "2"); boxes.nth(1).fill(PW + "2"); pat.click(".portalbox form button.primary"); pat.wait_for_selector(".banner.err"); facts["wrong code answer"] = pat.locator(".banner.err").inner_text()
        pat.fill("input[name=mailcode]", code); snap(pat, "B4-forgot-new-password"); pat.click(".portalbox form button.primary"); pat.wait_for_selector("input[autocomplete=current-password]"); pat.wait_for_selector(".banner.ok"); assert pat.url.rstrip("/").endswith(f"/p/{st['clinic']}"), pat.url; snap(pat, "B5-password-changed")
        pat.fill("input[type=tel]", LOCAL); pat.fill("input[autocomplete=current-password]", PW); pat.click(".portalbox form button.primary"); pat.wait_for_selector(".banner.err")   # the old password is dead
        pat.fill("input[type=tel]", LOCAL); pat.fill("input[autocomplete=current-password]", PW + "2"); pat.click(".portalbox form button.primary"); pat.wait_for_selector(".portalbar")
        assert "was just changed" in wait_mail(MAILBOX, 3)["text"], "the patient is told that the password changed"
        # the same sentence for a number nobody has
        other = page(400, 860); other.goto(f"{st['addr']}/forgot"); other.wait_for_selector(".portalbox form")
        if not AR and other.locator("header button:has-text('English')").count(): other.click("header button:has-text('English')"); other.wait_for_timeout(200)
        other.fill("input[type=tel]", "01000000009"); other.click(".portalbox form button.primary"); other.wait_for_selector("input[name=mailcode]"); assert other.locator(".banner.ok").inner_text() == facts["forgot answer"], "an unknown number gets the same answer"
    step("patient: I forgot my password, code from the email, new password, old one dead; an unknown number gets the same answer", forgot)

    def second():
        it.goto(f"{BASE}/outreach"); it.click(f"[role=tab]:has-text('{T('Portal accounts', 'حسابات البوابة')}')"); it.wait_for_selector("[data-box=portal-options]")
        assert not it.is_checked("[data-act=second-step]"), "off unless the clinic switches it on"; it.click("[data-act=second-step]"); it.wait_for_selector("[data-box=portal-options] .chip.green"); assert it.is_checked("[data-act=second-step]"); snap(it, "B6-portal-login-options")
        pat.click(f".portalbar button:has-text('{T('Log out', 'تسجيل الخروج')}') >> nth=-1"); pat.wait_for_selector(".portalbox form")
        pat.fill("input[type=tel]", LOCAL); pat.fill("input[autocomplete=current-password]", PW + "2"); pat.click(".portalbox form button.primary"); pat.wait_for_selector("input[name=otp]")
        hint = pat.locator(".banner.ok b").inner_text(); assert hint.startswith("p***@") and MAILBOX not in pat.content(), hint; facts["second step hint"] = hint; snap(pat, "B7-second-step")
        code = re.search(r": (\d{6})\b", wait_mail(MAILBOX, 4)["text"]).group(1)
        pat.fill("input[name=otp]", "000000" if code != "000000" else "111111"); pat.click(".portalbox form button.primary"); pat.wait_for_selector(".banner.err"); facts["wrong second step answer"] = pat.locator(".banner.err").inner_text()
        pat.fill("input[name=otp]", code); pat.click(".portalbox form button.primary"); pat.wait_for_selector(".portalbar"); snap(pat, "B8-logged-in-after-second-step")
    step("second step: the clinic switches it on, the login asks for the 6 digit code from the email", second)

    def clean():
        js(it, "/api/portal-settings", "POST", {"second_step": False})
        js(it, "/api/messaging/settings", "PUT", {"public_url": "", "email": {"on": False, "host": "", "user": ""}})
        for g in (st.get("g0"), st.get("g5")):
            if g: js(it, f"/api/permission-groups/{g}/two-factor", "POST", {"required": False})
    step("cleanup: second step off, email off, both rules off", clean)

    b.close()
for k, v in facts.items(): print(f"   {k}: {v}")
if AR: print("texts without Arabic:", sorted(missing) or "none")
print("browser errors:", errors or "none"); print("failed steps:", failed or "none")
sys.exit(1 if errors or failed or (AR and missing) else 0)
