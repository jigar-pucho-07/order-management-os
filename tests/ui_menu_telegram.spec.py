"""Telegram channel, Menu module and Telegram chats (docs/telegram-ordering-spec.md, R19-R22). Run against a started app:
python tests/ui_menu_telegram.spec.py [http://localhost:3400]
Server (the flow door /api/data with INBOUND_TOKEN from app/.env, never printed): an order with Channel Telegram + Telegram_Chat_ID
is accepted and stored; Channel "Fax" is refused (400); telegram_sessions: a duplicate Chat_ID is 409, a session without Chat_ID or
with an unknown Step is 400; menu_items: Price_INR 0 is 400, a 61-character name is 400, a duplicate name is 409.
UI (Owner): Menu lists the 13 seeded items; Add item refuses price 0 and a duplicate name inline (nothing saved) and saves a valid
item; Edit item changes price and availability; the Available filter narrows to the unavailable item; Telegram chats is read-only
(no add / edit) and opens a chat's drawer; the Orders Channel filter offers Telegram and narrows to it. Kitchen cannot open Menu.
Every row the test creates is tagged TGTEST and deleted at the end (psql, dev database only)."""
import json, os, re, subprocess, sys, urllib.request, urllib.error
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3400"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENV = dict(l.split("=", 1) for l in open(os.path.join(ROOT, "app", ".env"), encoding="utf-8").read().splitlines() if "=" in l and not l.startswith("#"))
TOKEN, DBURL = ENV.get("INBOUND_TOKEN", "").strip(), ENV.get("DATABASE_URL", "").strip()
PSQL = r"C:\Program Files\PostgreSQL\18\bin\psql.exe"
FAIL, PASS = [], []
def ok(c, m): (PASS if c else FAIL).append(m); print(("PASS " if c else "FAIL ") + m)
def sql(q): return subprocess.run([PSQL, DBURL, "-tAc", q], capture_output=True, text=True).stdout.strip()

def post(entity, row):
    req = urllib.request.Request(f"{BASE}/api/data/{entity}", data=json.dumps([row]).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "Authorization": f"Bearer {TOKEN}", "X-Flow": "TGTEST"})
    try:
        with urllib.request.urlopen(req) as r: return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b"{}")

def sign_in(ctx, who):
    pg = ctx.new_page(); pg.goto(BASE + "/login"); pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(800)   # let the picker hydrate
    for _ in range(5):                                   # the persona list re-renders once the personas arrive — retry the pick
        try:
            if not pg.locator(".ant-select-dropdown:visible").count():
                pg.locator(".ant-select").filter(has_text="Select an account").first.click(force=True); pg.wait_for_timeout(600)
            pg.locator(".ant-select-dropdown:visible .ant-select-item-option").filter(has_text=who).first.click(timeout=4000); break
        except Exception:
            pg.wait_for_timeout(800)
    pg.wait_for_timeout(400)
    if "/login" in pg.url: pg.get_by_role("button", name="Sign in").click()
    pg.wait_for_url(lambda u: "/login" not in u, timeout=30000); pg.wait_for_load_state("networkidle"); return pg

def count(pg): return int(pg.locator("[data-os-toolbar] [data-os-count]").first.get_attribute("data-os-count"))
def rows(pg): return pg.evaluate("() => [...document.querySelectorAll('[data-os-table] tbody tr')].map(r => r.innerText)")

def pick(pg, m, key, opt):
    m.locator(f"[data-os-field='{key}'] .ant-select").first.click(force=True); pg.wait_for_timeout(400)
    try:
        pg.locator(".ant-select-dropdown:visible .ant-select-item-option").filter(has_text=re.compile(rf"^\s*{re.escape(opt)}\s*$")).first.click(timeout=4000)
    except Exception:                                    # a searchable select (more than 6 options): type the option and pick it
        pg.keyboard.type(opt, delay=20); pg.wait_for_timeout(300); pg.keyboard.press("Enter")
    pg.wait_for_timeout(250)

def field_err(m, key):
    e = m.locator(f"[data-os-field='{key}'] [data-testid='field-error'], [data-os-field='{key}'] [data-testid='field-hint']")
    return e.first.inner_text() if e.count() else ""

def set_filter(pg, column, value):
    sel = pg.locator(f"[data-os-filter='{column}']"); sel.click(); pg.wait_for_timeout(300)
    opts = pg.locator(".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option")
    labels = [opts.nth(i).inner_text().strip() for i in range(opts.count())]
    if value in labels: opts.filter(has_text=re.compile(rf"^{re.escape(value)}$")).first.click(); pg.wait_for_timeout(300)
    pg.keyboard.press("Escape"); pg.mouse.click(5, 600); pg.wait_for_timeout(400)
    return labels

try:
    ok(bool(TOKEN), "INBOUND_TOKEN is set in app/.env (needed for the server checks)")
    # ── server: orders accept Telegram (R21), refuse an unknown channel
    st, body = post("orders", {"Placed_At": "2026-12-01T13:00:00+05:30", "Channel": "Telegram", "Channel_Order_Ref": "TG-TGTEST-1", "Customer_Name": "TGTEST",
                               "Customer_Phone": "9822011299", "Items_Summary": "1x Paneer Butter Masala, 2x Butter Naan", "Total_INR": 370, "Delivery_Address": "TGTEST address",
                               "Status": "Confirmed - Preparing", "Confirmed_At": "2026-12-01T13:00:00+05:30", "Telegram_Chat_ID": "TGTEST-777", "Review_Sent": "No"})
    ok(st in (200, 201), f"orders: Channel Telegram + Telegram_Chat_ID accepted ({st})")
    ok(sql("SELECT channel||'|'||telegram_chat_id||'|'||status FROM orders WHERE channel_order_ref='TG-TGTEST-1'") == "Telegram|TGTEST-777|Confirmed - Preparing", "orders: stored Channel Telegram, Telegram_Chat_ID, Confirmed - Preparing")
    st, body = post("orders", {"Placed_At": "2026-12-01T13:00:00+05:30", "Channel": "Fax", "Channel_Order_Ref": "TG-TGTEST-2", "Customer_Name": "TGTEST", "Customer_Phone": "9822011299", "Items_Summary": "1x Raita", "Total_INR": 60, "Status": "New", "Review_Sent": "No"})
    ok(st == 400 and "Channel" in json.dumps(body), f"orders: Channel 'Fax' refused 400 on Channel ({st})")
    st, _ = post("orders", {"Placed_At": "2026-12-01T13:00:00+05:30", "Channel": "Telegram", "Channel_Order_Ref": "TG-TGTEST-1", "Customer_Name": "TGTEST", "Customer_Phone": "9822011299", "Items_Summary": "1x Raita", "Total_INR": 60, "Status": "New", "Review_Sent": "No"})
    ok(st == 409, f"orders: the same Telegram Channel_Order_Ref again is 409 (a retried update = already placed) ({st})")
    # ── server: telegram_sessions (R19)
    st, _ = post("telegram_sessions", {"Chat_ID": "TGTEST-1", "Telegram_Name": "TGTEST", "Step": "name", "Updated_At": "2026-12-01T13:00:00+05:30"})
    ok(st in (200, 201), f"telegram_sessions: a new chat is accepted ({st})")
    st, body = post("telegram_sessions", {"Chat_ID": "TGTEST-1", "Telegram_Name": "TGTEST", "Step": "phone"})
    ok(st == 409 and "Chat_ID" in json.dumps(body), f"telegram_sessions: a duplicate Chat_ID is 409 ({st})")
    st, body = post("telegram_sessions", {"Telegram_Name": "TGTEST", "Step": "name"})
    ok(st == 400 and "Chat_ID" in json.dumps(body), f"telegram_sessions: a session without Chat_ID is 400 ({st})")
    st, body = post("telegram_sessions", {"Chat_ID": "TGTEST-2", "Telegram_Name": "TGTEST", "Step": "dancing"})
    ok(st == 400 and "Step" in json.dumps(body), f"telegram_sessions: an unknown Step is 400 ({st})")
    st, body = post("telegram_sessions", {"Chat_ID": "TGTEST-3", "Telegram_Name": "TGTEST", "Step": "items", "Cart": "x" * 2001})
    ok(st == 400 and "Cart" in json.dumps(body), f"telegram_sessions: a Cart over 2 000 characters is 400 ({st})")
    # ── server: menu_items (R20)
    st, body = post("menu_items", {"Name": "TGTEST Zero", "Category": "Sides", "Price_INR": 0, "Available": "Yes"})
    ok(st == 400 and "Price_INR" in json.dumps(body), f"menu_items: Price_INR 0 is 400 ({st})")
    st, body = post("menu_items", {"Name": "TGTEST " + "y" * 54, "Category": "Sides", "Price_INR": 10, "Available": "Yes"})
    ok(st == 400 and "Name" in json.dumps(body), f"menu_items: a 61-character name is 400 ({st})")
    st, body = post("menu_items", {"Name": "Butter Naan", "Category": "Breads", "Price_INR": 45, "Available": "Yes"})
    ok(st == 409 and "Name" in json.dumps(body), f"menu_items: a duplicate name is 409 ({st})")
    st, body = post("menu_items", {"Name": "TGTEST Soup", "Category": "Soups", "Price_INR": 90, "Available": "Yes"})
    ok(st == 400 and "Category" in json.dumps(body), f"menu_items: a category outside the list is 400 ({st})")

    with sync_playwright() as p:
        b = p.chromium.launch(); ctx = b.new_context(viewport={"width": 1440, "height": 900}); pg = sign_in(ctx, "Anjali")
        errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
        # ── Menu lists the seeded items
        pg.goto(BASE + "/menu"); pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(800)
        n_db = int(sql("SELECT count(*) FROM menu_items"))
        ok(count(pg) == n_db == 13, f"Menu lists {count(pg)} items (database {n_db}, seeded 13)")
        ok(any("Paneer Butter Masala" in r for r in rows(pg)), "Menu shows Paneer Butter Masala")
        # ── Add item: price 0 refused inline, duplicate name refused inline, a valid item saved
        pg.get_by_role("button", name="Add item").first.click(); pg.wait_for_timeout(700)
        m = pg.locator("[data-modal-panel]").last
        m.locator("#f-Name").fill("TGTEST Lassi"); pick(pg, m, "Category", "Drinks")
        m.locator("#f-Price_INR").fill("0")
        m.get_by_role("button", name="Add item").last.click(); pg.wait_for_timeout(1500)
        e = field_err(m, "Price_INR")
        ok(m.is_visible() and bool(e), f"Add item: price 0 is refused inline ({e or 'no message'})")
        ok(sql("SELECT count(*) FROM menu_items WHERE name='TGTEST Lassi'") == "0", "Add item: nothing saved for price 0")
        m.locator("#f-Price_INR").fill("60"); m.locator("#f-Name").fill("Butter Naan")
        m.get_by_role("button", name="Add item").last.click(); pg.wait_for_timeout(1500)
        e = field_err(m, "Name")
        ok(m.is_visible() and bool(e), f"Add item: a duplicate name is refused inline ({e or 'no message'})")
        ok(sql("SELECT count(*) FROM menu_items WHERE name='Butter Naan'") == "1", "Add item: no second Butter Naan saved")
        m.locator("#f-Name").fill("TGTEST Lassi")
        m.get_by_role("button", name="Add item").last.click(); pg.wait_for_timeout(1800)
        ok(sql("SELECT category||'|'||price_inr||'|'||available FROM menu_items WHERE name='TGTEST Lassi'") == "Drinks|60|Yes", "Add item: a valid item saves (Drinks, 60, Available Yes by default)")
        # ── Edit item: price and availability
        pg.goto(BASE + "/menu"); pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(800)
        pg.locator("[data-os-toolbar] input").first.fill("TGTEST Lassi"); pg.wait_for_timeout(500)
        pg.locator("[data-os-table] tbody tr").filter(has_text="TGTEST Lassi").first.click(); pg.wait_for_timeout(800)
        pg.get_by_role("button", name="Edit item").last.click(); pg.wait_for_timeout(700)
        m = pg.locator("[data-modal-panel]").last
        m.locator("#f-Price_INR").fill("55"); pick(pg, m, "Available", "No")
        m.get_by_role("button", name=re.compile("Save|Update|Edit item")).last.click(); pg.wait_for_timeout(1800)
        ok(sql("SELECT price_inr||'|'||available FROM menu_items WHERE name='TGTEST Lassi'") == "55|No", "Edit item: price 55 and Available No saved")
        # ── Available filter
        pg.goto(BASE + "/menu"); pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(800)
        labels = set_filter(pg, "Available", "No")
        n_no = int(sql("SELECT count(*) FROM menu_items WHERE available='No'"))
        rs = rows(pg)
        ok("No" in labels and count(pg) == n_no and any("TGTEST Lassi" in r for r in rs) and not any("Paneer Butter Masala" in r for r in rs), f"Available=No filter → {count(pg)} item(s) (database {n_no}), the edited item only")
        # ── Telegram chats: read-only
        pg.goto(BASE + "/telegram"); pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(800)
        n_tg = int(sql("SELECT count(*) FROM telegram_sessions"))
        ok(count(pg) == n_tg and n_tg >= 2, f"Telegram chats lists {count(pg)} chats (database {n_tg})")
        ok(pg.locator("main button").filter(has_text=re.compile(r"^(Add|New|Edit)")).count() == 0, "Telegram chats has no add / edit button (read-only)")
        pg.locator("[data-os-table] tbody tr").filter(has_text="Neha Kapoor").first.click(); pg.wait_for_timeout(800)
        d = pg.locator("[data-os-drawer]")
        ok(d.count() == 1 and "584120377" in d.first.inner_text() and d.locator("button").filter(has_text=re.compile(r"^Edit")).count() == 0, "a chat opens its drawer (Chat_ID shown, no Edit)")
        pg.keyboard.press("Escape")
        # ── Orders: the Channel filter offers Telegram and narrows to it
        pg.goto(BASE + "/orders"); pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(800)
        labels = set_filter(pg, "Channel", "Telegram")
        rs = rows(pg); n_t = int(sql("SELECT count(*) FROM orders WHERE channel='Telegram'"))
        ok("Telegram" in labels, f"Orders Channel filter offers Telegram ({labels})")
        ok(len(rs) > 0 and all("Telegram" in r for r in rs) and count(pg) <= n_t, f"Channel=Telegram → {count(pg)} order(s), all Telegram (database {n_t})")
        ok(not errors, f"no runtime error on the pages ({errors[:2]})")
        pg.close()
        # ── Kitchen cannot open Menu
        ctx2 = b.new_context(viewport={"width": 1440, "height": 900}); kp = sign_in(ctx2, "Ramesh")
        kp.goto(BASE + "/menu"); kp.wait_for_load_state("networkidle"); kp.wait_for_timeout(800)
        ok(not any("Paneer Butter Masala" in r for r in rows(kp)), f"Kitchen does not see the Menu (landed on {kp.url.replace(BASE, '')})")
        b.close()
finally:
    sql("DELETE FROM orders WHERE customer_name='TGTEST'; DELETE FROM telegram_sessions WHERE chat_id LIKE 'TGTEST%' OR telegram_name='TGTEST'; DELETE FROM menu_items WHERE name LIKE 'TGTEST%';")
    left = sql("SELECT (SELECT count(*) FROM orders WHERE customer_name='TGTEST') + (SELECT count(*) FROM telegram_sessions WHERE chat_id LIKE 'TGTEST%' OR telegram_name='TGTEST') + (SELECT count(*) FROM menu_items WHERE name LIKE 'TGTEST%')")
    print(f"cleanup: {left} TGTEST rows left")

print(f"\nui_menu_telegram: {len(PASS)} passed · {len(FAIL)} failed")
sys.exit(1 if FAIL else 0)
