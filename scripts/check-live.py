"""Browser check of going live: the first run set up screen, Settings Import and Settings Go live, in Arabic and English.
Needs a server on an EMPTY database (no organisation), by default http://localhost:4380. One way, next to an existing test database:
  psql "$DATABASE_URL" -c "create schema live_browser"
  DH_DB_SCHEMA=live_browser PORT=4380 node server/dist/main.js
(drop the schema afterwards). The check sets up an invented clinic, imports an invented CSV of patients and an Excel price list
built here, undoes one import and opens the go live list. Screenshots go to DH_OUT (default /tmp/live-shots).
Ends with an error if any step fails, the browser logs an error, or an Arabic screen shows English that is not a name or a value."""
import os, re, sys, tempfile
from playwright.sync_api import sync_playwright
import openpyxl

BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4380"), os.environ.get("DH_OUT", "/tmp/live-shots")
os.makedirs(OUT, exist_ok=True)
errors, failed = [], []
tag = os.urandom(3).hex()
EMAIL, PASSWORD = f"it.{tag}@live-check.test", "Start2027x"
# English that may stay on an Arabic screen: names, codes, file names, emails and the values of the files below
KEEP = {"English", "Dental", "Hub", "IT", "CSV", "EGP", "Cairo", "Africa", "HEL", "Heliopolis", "Live", "Check", "Clinic", "First",
        "patients", "csv", "prices", "xlsx", "Scaling", "Composite", "filling", "Root", "canal", "Crown", "Zirconia", "Restoration", "Endodontics", "Prosthodontics",
        "DH_BACKUP_HOUR", "npm", "run", "backup", "check", "Newest", "live", "test", "Excel", "Standard"}
def english_left(page):
    txt = re.sub(r"\S*/\S*", " ", page.locator("main, .page, .login").first.inner_text()).replace(tag, " ")   # paths, addresses and the names made with this run's tag are values
    words = {w for w in re.findall(r"[A-Za-z][A-Za-z_]+", txt)}
    return sorted(w for w in words if w not in KEEP and not w.endswith("test"))

work = tempfile.mkdtemp()
csv_path = os.path.join(work, f"patients-{tag}.csv")
with open(csv_path, "w", encoding="utf-8-sig") as f:   # Arabic headings, as a clinic's own sheet would have them
    f.write("رقم الملف,الاسم,الموبايل,تاريخ الميلاد,النوع\n")
    f.write("1,منى سامي,01001234567,17/05/1990,انثى\n")
    f.write("2,كريم عادل,0111 222 3333,1985-02-01,ذكر\n")
    f.write("3,,01200000000,01/01/1970,ذكر\n")            # no name: an error row
    f.write("4,هبة فؤاد,12345,01/01/1999,انثى\n")          # a bad mobile: an error row
xlsx_path = os.path.join(work, f"prices-{tag}.xlsx")
wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Prices"
ws.append(["Code", "Procedure", "Category", "Price"])
ws.append(["SC1", "Scaling", "Prophylaxis", 400]); ws.append(["CF1", "Composite filling", "Restoration", 900]); ws.append(["ZC1", "Zirconia Crown", "Crown", 6500])
wb.save(xlsx_path)

def step(name, fn):
    try: fn(); print("ok  ", name)
    except Exception as e: failed.append(name); print("FAIL", name, "::", " | ".join(str(e).split("\n")[:4])[:330])

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_context(viewport={"width": 1440, "height": 1000}, accept_downloads=True).new_page()
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and "503" not in m.text else None)   # the 503 of an empty server is the expected answer
    pg.on("pageerror", lambda e: errors.append(str(e)))

    def setup_screen():
        r = pg.request.get(BASE + "/api/patients"); assert r.status == 503 and r.json()["code"] == "setup_required", f"an empty server should answer 503, got {r.status}"
        pg.goto(BASE + "/patients"); pg.wait_for_selector("text=Set up Dental Hub")
        pg.screenshot(path=f"{OUT}/setup-en.png", full_page=True)
        pg.click("button:has-text('العربية')"); pg.wait_for_selector("text=ظبط Dental Hub")
        left = english_left(pg); assert not left, f"English left on the Arabic set up screen: {left}"
        pg.fill("[name=name]", "Live Check Clinic"); pg.fill("[name=name_ar]", "عيادة الفحص")
        pg.fill("[name=branch_name]", "Heliopolis"); pg.fill("[name=branch_code]", "HEL"); pg.fill("[name=branch_address]", "١ شارع التجربة"); pg.fill("[name=branch_phone]", "+20 2 2222 3333")
        pg.fill("[name=admin_name]", "First IT"); pg.fill("[name=admin_email]", EMAIL); pg.fill("[name=admin_password]", PASSWORD); pg.fill("[name=admin_password2]", "Different1")
        pg.click("button.primary"); pg.wait_for_selector("text=كلمتين السر مش زي بعض")
        pg.fill("[name=admin_password2]", PASSWORD); pg.uncheck("[name=two_factor]")
        pg.screenshot(path=f"{OUT}/setup-ar.png", full_page=True)
        pg.click("button.primary"); pg.wait_for_selector("[data-testid=go-live]")
        assert "/settings" in pg.url and "tab=Go" in pg.url, pg.url
    step("an empty server shows the set up screen on every page, in English and Arabic, and sets up a clinic", setup_screen)

    def go_live_ar():
        pg.wait_for_selector("text=التشغيل الفعلي")
        state = pg.locator("[data-testid=go-live-state]").inner_text(); assert "البنود الباقية" in state, state
        left = english_left(pg); assert not left, f"English left on the Arabic go live list: {left}"
        pg.screenshot(path=f"{OUT}/golive-ar.png", full_page=True)
    step("the go live list opens after set up, in Arabic, with what is left", go_live_ar)

    def import_csv():
        pg.get_by_role("tab", name="استيراد", exact=True).click(); pg.wait_for_selector("input[name=import_file]")
        pg.set_input_files("input[name=import_file]", csv_path); pg.wait_for_selector("text=كل عمود فيه إيه")
        assert pg.locator("select[name=map_name]").input_value() == "1", "the Arabic heading الاسم was not matched to the name"
        pg.click("button:has-text('راجع الملف')"); pg.wait_for_selector("[data-testid=import-result]")
        res = pg.locator("[data-testid=import-result]").inner_text()
        assert "أخطاء: 2" in res and "هيتضاف: 2" in res, res
        assert "الاسم ناقص" in res and "رقم الموبايل مش صحيح" in res, "the row reasons are not in Arabic"
        left = english_left(pg); assert not left, f"English left on the Arabic import: {left}"
        pg.screenshot(path=f"{OUT}/import-check-ar.png", full_page=True)
        pg.click("button.primary:has-text('استيراد')"); pg.wait_for_selector(".banner.ok")
        pg.screenshot(path=f"{OUT}/import-done-ar.png", full_page=True)
    step("a CSV of patients with Arabic headings: checked with its error rows, then imported", import_csv)

    def import_xlsx():
        pg.locator("[data-testid=import-kinds] [role=tab]").nth(1).click(); pg.wait_for_selector("input[name=import_file]")
        pg.set_input_files("input[name=import_file]", xlsx_path); pg.wait_for_selector("text=كل عمود فيه إيه")
        pg.check("[name=on_existing] >> nth=1")   # set up already made the standard list at price 0: update those prices
        pg.click("button:has-text('راجع الملف')"); pg.wait_for_selector("[data-testid=import-result]")
        res = pg.locator("[data-testid=import-result]").inner_text()
        assert "أخطاء: 1" in res, res   # Prophylaxis is not a category of the list
        pg.screenshot(path=f"{OUT}/import-xlsx-check-ar.png", full_page=True)
        pg.click("button.primary:has-text('استيراد')"); pg.wait_for_selector(".banner.ok")
        pg.wait_for_function("document.querySelectorAll('[data-testid=import-batches] tbody tr').length === 2")
        assert "اتحدّث" in pg.locator(".banner.ok").inner_text()
    step("an Excel price list: one row refused, the rest imported", import_xlsx)

    def undo():
        row = pg.locator("[data-testid=import-batches] tbody tr").first
        row.locator("button:has-text('الغي الاستيراد ده')").click(); row.locator("button:has-text('أيوه، الغيه')").click()
        pg.wait_for_selector("[data-testid=import-batches] tbody tr >> nth=0 >> text=اتلغى")
        pg.screenshot(path=f"{OUT}/import-undone-ar.png", full_page=True)
        r = pg.evaluate("async () => (await (await fetch('/api/import/batches')).json())")
        assert r[0]["kind"] == "procedures" and r[0]["undone_at"] and not r[1]["undone_at"], r
    step("IT undoes the price list import", undo)

    def english():
        pg.click("button[aria-label='اللغة']"); pg.wait_for_selector("[role=tab]:has-text('Import')")
        pg.click("[role=tab]:has-text('Import')"); pg.wait_for_selector("text=Earlier imports")
        pg.screenshot(path=f"{OUT}/import-en.png", full_page=True)
        pg.click("[role=tab]:has-text('Go live')"); pg.wait_for_selector("[data-testid=go-live]")
        txt = pg.locator("[data-testid=go-live]").inner_text(); assert "Prices of the procedures" in txt and "Rooms" in txt, txt
        pg.locator("[data-testid=go-live] a:has-text('Open')").first.click(); pg.wait_for_selector("[role=tab][aria-selected=true]")
        pg.screenshot(path=f"{OUT}/golive-link-en.png", full_page=True)
        pg.goto(BASE + "/settings?tab=Go%20live"); pg.wait_for_selector("[data-testid=go-live]"); pg.screenshot(path=f"{OUT}/golive-en.png", full_page=True)
    step("the same screens in English, and a go live link opens its tab", english)

    def again_closed():
        r = pg.request.post(BASE + "/api/setup", data={"type": "clinic"}); assert r.status == 403, r.status
    step("set up cannot run a second time", again_closed)
    b.close()

if errors: print("browser errors:", *errors[:10], sep="\n  ")
print(f"screenshots in {OUT}")
sys.exit(1 if failed or errors else 0)
