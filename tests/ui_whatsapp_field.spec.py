"""WhatsApp / phone numbers are Indian mobiles everywhere: digits only, country code 91 + a 10-digit number starting 6-9,
stored as 91XXXXXXXXXX. Run against a started app:  python tests/ui_whatsapp_field.spec.py [http://localhost:3400]
Server (every door — here the flow door /api/data with INBOUND_TOKEN from app/.env, never printed): letters / symbols / wrong
length / wrong country code / landline refused with 400 on team.WhatsApp, orders.Customer_Phone, calls.Customer_Phone; the accepted
spellings (10 digits, 91+10, +91 with spaces, 0+10) are stored canonically as 91XXXXXXXXXX. Form (Team → Add / Edit team member):
typing letters and symbols leaves only digits, at most 12, numeric keyboard; an invalid number is refused inline and nothing is
saved; a valid one saves as 91XXXXXXXXXX. Rows the test creates are tagged WATEST and deleted at the end (psql, dev DB only)."""
import json, os, re, subprocess, sys, urllib.request, urllib.error
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3400"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENV = dict(l.split("=", 1) for l in open(os.path.join(ROOT, "app", ".env"), encoding="utf-8").read().splitlines() if "=" in l and not l.startswith("#"))
TOKEN, DBURL = ENV.get("INBOUND_TOKEN", "").strip(), ENV.get("DATABASE_URL", "").strip()
PSQL = r"C:\Program Files\PostgreSQL\18\bin\psql.exe"
FAIL, PASS = [], []
def ok(c, m): (PASS if c else FAIL).append(m); print(("PASS " if c else "FAIL ") + m)

def post(entity, row):
    req = urllib.request.Request(f"{BASE}/api/data/{entity}", data=json.dumps([row]).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "Authorization": f"Bearer {TOKEN}", "X-Flow": "WATEST"})
    try:
        with urllib.request.urlopen(req) as r: return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b"{}")

def sql(q):
    return subprocess.run([PSQL, DBURL, "-tAc", q], capture_output=True, text=True).stdout.strip()

BAD = ["98220abc45", "+1 555 123 4567", "12345", "98220112", "5822011245", "92 9822011245", "9198220112455", "02265432100", "98220-11245x", "९८२२०११२४५"]
GOOD = {"9822011245": "919822011245", "919822011246": "919822011246", "+91 98220 11247": "919822011247", "09822011248": "919822011248", "+91-98220-11249": "919822011249"}
ROWS = {
  "team": lambda v, i: {"Name": f"WATEST {i}", "Role": "Kitchen", "WhatsApp": v, "Order_Alerts": "No", "Active": "No"},
  "orders": lambda v, i: {"Placed_At": "2026-11-30T10:00:00+05:30", "Channel": "Website", "Channel_Order_Ref": f"WATEST-{i}", "Customer_Name": "WATEST", "Customer_Phone": v, "Items_Summary": "1x Test", "Total_INR": 1, "Status": "New", "Review_Sent": "No"},
  "calls": lambda v, i: {"Requested_At": "2026-11-30T10:00:00+05:30", "Order_ID": "WATEST", "Customer_Name": "WATEST", "Customer_Phone": v, "Language": "hi-IN", "Outcome": "Requested"},
}
COL = {"team": "WhatsApp", "orders": "Customer_Phone", "calls": "Customer_Phone"}

try:
    ok(bool(TOKEN), "INBOUND_TOKEN is set in app/.env (needed for the server checks)")
    n = 0
    for ent, mk in ROWS.items():
        for v in BAD:
            n += 1; st, body = post(ent, mk(v, n))
            ok(st == 400 and COL[ent] in json.dumps(body), f"server {ent}.{COL[ent]} refuses {v!r} (got {st})")
        for v, want in GOOD.items():
            n += 1; st, body = post(ent, mk(v, n))
            rows = body if isinstance(body, list) else (body.get("rows") or []) if isinstance(body, dict) else []
            stored = rows[0].get(COL[ent]) if rows and isinstance(rows[0], dict) else None
            ok(st in (200, 201) and stored == want, f"server {ent}.{COL[ent]} stores {v!r} as {want} (got {st}, {stored!r})")

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 1366, "height": 768}); pg = ctx.new_page()   # one demo sign-in, reused at every size
        pg.goto(BASE + "/login"); pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(800)
        pg.locator(".ant-select").filter(has_text="Select an account").first.click(force=True); pg.wait_for_timeout(400)
        pg.locator(".ant-select-dropdown:visible .ant-select-item-option").filter(has_text="Anjali").first.click(); pg.wait_for_timeout(400)
        if "/login" in pg.url: pg.get_by_role("button", name="Sign in").click()
        pg.wait_for_url(lambda u: "/login" not in u, timeout=30000); pg.close()
        for vw, vh in [(1366, 768), (390, 800)]:
            pg = ctx.new_page(); pg.set_viewport_size({"width": vw, "height": vh}); tag = f"{vw}px"
            pg.goto(BASE + "/team"); pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(600)
            pg.get_by_role("button", name="Add team member").first.click(); pg.wait_for_timeout(600)
            m = pg.locator("[data-modal-panel]").last; wa = m.locator("#f-WhatsApp")
            ok(wa.get_attribute("inputmode") == "numeric", f"{tag} add: WhatsApp box opens the numeric keyboard (inputmode={wa.get_attribute('inputmode')})")
            wa.click(); pg.keyboard.type("+91 98a2b-0(1)1 2#4x5 9 9 9")
            val = wa.input_value()
            ok(re.fullmatch(r"\d*", val or "") is not None and len(val) <= 12, f"{tag} add: typing letters/symbols leaves digits only, ≤12 ({val!r})")
            wa.fill(""); pg.keyboard.type("12345")
            m.locator("#f-Name").fill(f"WATEST UI {tag}")
            for key, opt in (("Role", "Kitchen"), ("Order_Alerts", "No"), ("Active", "No")):
                fld = m.locator(f"[data-os-field='{key}'] .ant-select")
                if fld.count() and not m.locator(f"[data-os-field='{key}'] .ant-select-selection-item").count():
                    fld.click(force=True); pg.wait_for_timeout(300); pg.locator(".ant-select-dropdown:visible .ant-select-item-option").filter(has_text=opt).first.click(); pg.wait_for_timeout(200)
            m.get_by_role("button", name="Add").last.click(); pg.wait_for_timeout(1200)
            err = m.locator("[data-os-field='WhatsApp'] [data-testid='field-error'], [data-os-field='WhatsApp'] [data-testid='field-hint']")
            ok(m.is_visible() and err.count() > 0, f"{tag} add: 12345 is refused inline ({err.first.inner_text() if err.count() else 'no message'})")
            ok(sql(f"SELECT count(*) FROM team WHERE name = 'WATEST UI {tag}'") == "0", f"{tag} add: nothing saved for an invalid number")
            wa.fill(""); pg.keyboard.type("98220 11250")
            m.get_by_role("button", name="Add").last.click(); pg.wait_for_timeout(1500)
            ok(sql(f"SELECT whatsapp FROM team WHERE name = 'WATEST UI {tag}'") == "919822011250", f"{tag} add: a valid number saves as 919822011250")
            # Edit: the same control and rule
            pg.goto(BASE + "/team"); pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(600)
            # row actions live in the record's drawer (kernel default): open the first member, then Edit team member
            row = pg.locator("[data-os-table] tbody tr, [data-os-table] [data-os-card]").first
            row.click(); pg.wait_for_timeout(700)
            pg.get_by_role("button", name="Edit team member").last.click(); pg.wait_for_timeout(700)
            m = pg.locator("[data-modal-panel]").last; wa = m.locator("#f-WhatsApp")
            wa.fill(""); pg.keyboard.type("abc+-()91 9xyz")
            ok(re.fullmatch(r"\d*", wa.input_value() or "") is not None, f"{tag} edit: digits only ({wa.input_value()!r})")
            ok(wa.get_attribute("inputmode") == "numeric", f"{tag} edit: numeric keyboard")
            pg.keyboard.press("Escape"); pg.close()
        ctx.close(); b.close()
finally:
    sql("DELETE FROM team WHERE name LIKE 'WATEST%'; DELETE FROM orders WHERE customer_name = 'WATEST'; DELETE FROM calls WHERE customer_name = 'WATEST';")
    left = sql("SELECT (SELECT count(*) FROM team WHERE name LIKE 'WATEST%') + (SELECT count(*) FROM orders WHERE customer_name='WATEST') + (SELECT count(*) FROM calls WHERE customer_name='WATEST')")
    print(f"cleanup: {left} WATEST rows left")

print(f"\nui_whatsapp_field: {len(PASS)} passed · {len(FAIL)} failed")
sys.exit(1 if FAIL else 0)
