"""Global search across every module, on real data. Run against a started app:  python tests/ui_global_search.spec.py [http://localhost:3400]
Owner: an order id, a phone typed with spaces, an item keyword, two words together, a task, a team member, a call, an activity
event — each found in the right group with the counts the DATABASE gives (no cap), and clicking a result opens THAT record's drawer
on its page. Kitchen: only the groups of the pages Kitchen may open (no Orders / Calls / Team / Activity), and no order outside its
queue. Expected counts come from the dev database (psql, DATABASE_URL from app/.env — never printed)."""
import os, re, subprocess, sys
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3400"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENV = dict(l.split("=", 1) for l in open(os.path.join(ROOT, "app", ".env"), encoding="utf-8").read().splitlines() if "=" in l and not l.startswith("#"))
PSQL = r"C:\Program Files\PostgreSQL\18\bin\psql.exe"
def sql(q): return subprocess.run([PSQL, ENV["DATABASE_URL"].strip(), "-tAc", q], capture_output=True, text=True).stdout.strip()
FAIL, PASS = [], []
def ok(c, m): (PASS if c else FAIL).append(m); print(("PASS " if c else "FAIL ") + m)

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

def search(pg, text):
    for _ in range(3):                                   # a record drawer is modal: close it first, as a person would
        if not pg.locator("[data-os-drawer]").count(): break
        pg.keyboard.press("Escape"); pg.wait_for_timeout(400)
    box = pg.locator("input[data-os-global-search]")
    if not box.count() or not box.first.is_visible(): pg.locator("button[data-os-global-search]").first.click(); pg.wait_for_timeout(300)
    box = pg.locator("input[data-os-global-search]").first
    box.click(); box.fill(""); box.type(text, delay=15); pg.wait_for_timeout(500)
    groups = {}
    for g in pg.locator("[data-os-search-group]").all():
        name = g.get_attribute("data-os-search-group"); rows = g.locator("button[data-idx]")
        groups[name] = [r.inner_text().replace("\n", " · ") for r in rows.all()]
    return groups

def open_result(pg, group, contains):
    g = pg.locator(f"[data-os-search-group='{group}'] button[data-idx]").filter(has_text=contains)
    if not g.count(): pg.keyboard.press("Escape"); return pg.url, "", ""      # no such result — the caller's check fails
    g.first.click(); pg.wait_for_timeout(1500)
    d = pg.locator("[data-os-drawer] [data-os-drawer-title]")
    return pg.url, (d.first.inner_text() if d.count() else ""), (pg.locator("[data-os-drawer]").first.inner_text() if d.count() else "")

with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={"width": 1440, "height": 900}); pg = sign_in(ctx, "Anjali")
    # 1 · exact order id → Orders, ranked first; click opens that order's drawer on /orders
    oid, oname = sql("SELECT order_id||'|'||customer_name FROM orders ORDER BY placed_at DESC LIMIT 1").split("|")
    g = search(pg, oid)
    ok("Orders" in g and oid in (g["Orders"][0] if g.get("Orders") else ""), f"order id {oid} → Orders, first result ({(g.get('Orders') or ['-'])[0]})")
    url, title, body = open_result(pg, "Orders", oid)
    ok("/orders" in url and oid in body, f"click opens the order drawer on /orders (url {url.replace(BASE,'')}, drawer '{title}')")
    # 2 · phone typed with spaces / +91 → Orders and Customers (one customer row, not one per order)
    ph = sql(f"SELECT customer_phone FROM orders WHERE order_id='{oid}'"); typed = f"+91 {ph[2:7]} {ph[7:]}"
    n_orders = int(sql(f"SELECT count(*) FROM orders WHERE customer_phone='{ph}'"))
    g = search(pg, typed)
    ok(len(g.get("Orders", [])) == n_orders, f"phone typed '{typed}' → {len(g.get('Orders', []))} orders (database {n_orders})")
    ok(len([x for x in g.get("Customers", []) if oname in x]) == 1, f"phone → Customers shows {oname} once ({g.get('Customers')})")
    url, _, _ = open_result(pg, "Customers", oname)
    q_after = pg.locator("[data-os-table] input").first.input_value() if pg.locator("[data-os-table] input").count() else ""
    ok("/customers" in url and ph[2:] in q_after.replace(" ", "")[-10:] if q_after else "/customers" in url, f"Customers result opens /customers filtered to the phone (search box '{q_after}')")
    # 3 · item keyword → every matching order, no cap
    n = int(sql("SELECT count(*) FROM orders WHERE items_summary ILIKE '%biryani%' OR customer_name ILIKE '%biryani%' OR delivery_address ILIKE '%biryani%'"))
    g = search(pg, "biryani")
    ok(len(g.get("Orders", [])) == n and n > 0, f"'biryani' → {len(g.get('Orders', []))} orders (database {n})")
    # 4 · every order, no cap
    total = int(sql("SELECT count(*) FROM orders"))
    g = search(pg, "ORD-")
    ok(len(g.get("Orders", [])) == total, f"'ORD-' → all {len(g.get('Orders', []))} orders shown (database {total}) — no limit")
    # 5 · two words → both must match
    n2 = int(sql("SELECT count(*) FROM orders WHERE (items_summary||' '||customer_name||' '||delivery_address||' '||order_id) ILIKE '%paneer%' AND (items_summary||' '||customer_name||' '||delivery_address||' '||order_id) ILIKE '%naan%'"))
    g = search(pg, "paneer naan")
    ok(len(g.get("Orders", [])) == n2, f"'paneer naan' → {len(g.get('Orders', []))} orders (both words; database {n2})")
    # 6 · task / team / call / activity → right group, click opens the record
    for grp, q, key, expect_path in [
        ("Tasks", "chicken stock", "Confirm chicken stock", "/tasks"),
        ("Team", "Ramesh", "Ramesh Pawar", "/team"),
        ("Calls", "CALL-2026-0397", "Sneha Joshi", "/calls"),
        ("Activity", "whatsapp failed", "Kitchen WhatsApp failed", "/activity"),
    ]:
        g = search(pg, q)
        ok(any(key in x for x in g.get(grp, [])), f"'{q}' → {grp} contains '{key}' ({len(g.get(grp, []))} result(s))")
        if any(key in x for x in g.get(grp, [])):
            url, title, body = open_result(pg, grp, key)
            ok(expect_path in url and key.split()[0].lower() in body.lower(), f"{grp} result opens its drawer on {expect_path} ('{title}')")
    g = search(pg, "zzqqxx no such thing")
    ok(not g and pg.locator("[data-os-search-empty]").count() == 1, "nonsense → no groups, a plain 'No matches' line")
    pg.close()
    # 7 · Kitchen: only its own pages' groups, only its queue
    ctx2 = b.new_context(viewport={"width": 1440, "height": 900}); kp = sign_in(ctx2, "Ramesh")
    g = search(kp, "ORD-")
    ok(set(g) <= {"Kitchen", "Tasks"}, f"Kitchen sees only Kitchen / Tasks groups ({sorted(g)})")
    prep = int(sql("SELECT count(*) FROM orders WHERE status='Confirmed - Preparing'"))
    ok(len(g.get("Kitchen", [])) == prep, f"Kitchen 'ORD-' → {len(g.get('Kitchen', []))} (its queue in the database: {prep})")
    calling = sql("SELECT customer_name FROM orders WHERE status='Calling' LIMIT 1")
    g = search(kp, calling) if calling else {}
    ok(not any(calling in x for v in g.values() for x in v), f"Kitchen cannot find a Calling order's customer ({calling})")
    b.close()

print(f"\nui_global_search: {len(PASS)} passed · {len(FAIL)} failed")
sys.exit(1 if FAIL else 0)
