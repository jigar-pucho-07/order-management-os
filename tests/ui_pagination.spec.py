"""Pagination / page-size check across every list (owner requirement, 2026-11-30).
Run against a started app:  python tests/ui_pagination.spec.py [http://localhost:3300]
Seeds clearly-marked test rows (ORD-PGTEST-*, ACT-PGTEST-*, CALL-PGTEST-*) so a drawer list and the card grid span several pages,
and removes exactly those rows at the end. Totals come from psql (DATABASE_URL read from app/.env, never printed)."""
import math, os, re, subprocess, sys
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3300"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PSQL = r"C:\Program Files\PostgreSQL\18\bin\psql.exe"
fails = []


def ok(c, m):
    print(("PASS " if c else "FAIL ") + m)
    if not c:
        fails.append(m)


def dburl():
    for ln in open(os.path.join(ROOT, "app", ".env"), encoding="utf-8"):
        if ln.startswith("DATABASE_URL="):
            return ln.split("=", 1)[1].strip().strip('"').strip("'")


def sql(q):
    r = subprocess.run([PSQL, dburl(), "-Atc", q], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError("psql failed: " + (r.stderr.splitlines()[0][:160] if r.stderr else ""))
    return r.stdout.strip()


def n(q):
    return int(sql(q))


def seed():
    cols = sql("select column_name from information_schema.columns where table_name='orders' and column_name<>'_seq' order by ordinal_position").split("\n")
    over = {"order_id": "'ORD-PGTEST-'||g", "channel_order_ref": "'PGTEST-'||g", "status": "'Ready'"}
    sel = ", ".join(over.get(c, f'o."{c}"') for c in cols)
    ins = ", ".join(f'"{c}"' for c in cols)
    sql(f"insert into orders ({ins}) select {sel} from (select * from orders where status='Ready' limit 1) o, generate_series(1,20) g")
    sql("insert into activity (activity_id, at, order_id, event, detail, source, level) select 'ACT-PGTEST-'||g, now() - (g||' minutes')::interval, 'ORD-2026-0412', 'PG test event '||g, 'pagination test', 'App', 'Info' from generate_series(1,23) g")
    sql("insert into calls (call_id, requested_at, order_id, customer_name, outcome) select 'CALL-PGTEST-'||g, now() - (g||' minutes')::interval, 'ORD-2026-0412', 'Pg Test', 'Confirmed' from generate_series(1,14) g")


def unseed():
    sql("delete from orders where order_id like 'ORD-PGTEST-%'")
    sql("delete from activity where activity_id like 'ACT-PGTEST-%'")
    sql("delete from calls where call_id like 'CALL-PGTEST-%'")


def login(browser, **ctx):
    page = browser.new_context(**ctx).new_page()
    page.goto(BASE + "/login")
    page.wait_for_selector("[data-os-demo-logins] .ant-select")
    page.click("[data-os-demo-logins] .ant-select", force=True)
    page.locator(".ant-select-item-option", has_text="Anjali").first.click()
    page.wait_for_url(lambda u: "/login" not in u, timeout=20000)
    return page


def info_total(pager):
    m = re.search(r"of (\d+) entries", pager.locator("[data-os-pager-info]").inner_text())
    return int(m.group(1)) if m else -1


DD = ".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option"


def sizes_of(page, pager):
    pager.locator(".ant-select").first.click(force=True)
    page.wait_for_selector(DD)
    out = [int(x) for x in page.locator(DD).all_inner_texts()]
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)
    return out


def set_size(page, pager, size):
    pager.locator(".ant-select").first.click(force=True)
    page.locator(DD, has_text=re.compile(rf"^{size}$")).first.click()
    page.wait_for_timeout(450)


def check(page, name, scope, rows_sel, expected=None):
    """Every size shows min(size,total); next/prev walk every page and the union of rows is the whole list."""
    pager = scope.locator("[data-os-pager]").first
    pager.wait_for(timeout=8000)
    total = info_total(pager)
    ok(total > 0 and (expected is None or total == expected), f"{name}: 'of N entries' = {total}" + (f" == DB {expected}" if expected is not None else ""))
    sizes = sizes_of(page, pager)
    ok(sizes == sorted(sizes) and {10, 50, 100, 200} <= set(sizes), f"{name}: size options {sizes}")
    for s in sizes:
        set_size(page, pager, s)
        got = scope.locator(rows_sel).count()
        pages = math.ceil(total / s)
        ok(got == min(s, total) and info_total(pager) == total and pager.locator("[data-os-pager-pages]").inner_text().strip() == f"1 / {pages}",
           f"{name}: size {s} -> {got} rows (want {min(s, total)}), 1 / {pages}")
        nxt = pager.get_by_role("button", name="Next page")
        prv = pager.get_by_role("button", name="Previous page")
        ok(prv.is_disabled() and nxt.is_disabled() == (pages == 1), f"{name}: size {s} prev disabled on p1, next disabled only when one page")
    s = sizes[0]
    set_size(page, pager, s)
    seen, steps = [], 0
    nxt = pager.get_by_role("button", name="Next page")
    prv = pager.get_by_role("button", name="Previous page")
    while True:
        seen += scope.locator(rows_sel).all_inner_texts()
        if nxt.is_disabled():
            break
        nxt.click()
        steps += 1
        page.wait_for_timeout(350)
        if steps > 200:
            break
    ok(len(seen) == total, f"{name}: next walk (size {s}, {steps + 1} pages) visited {len(seen)} rows == {total}")
    ok(len(set(seen)) == len(seen), f"{name}: no row appears on two pages ({len(set(seen))} distinct)")
    back = 0
    while not prv.is_disabled() and back < 200:
        prv.click()
        back += 1
        page.wait_for_timeout(250)
    ok(back == steps and pager.locator("[data-os-pager-pages]").inner_text().startswith("1 /"), f"{name}: previous walk returns to page 1 in {back} steps")
    return total


def to_view(page, view):
    t = page.locator(f"[data-os-view-toggle] [data-view={view}]").first
    if t.count() and t.get_attribute("aria-selected") != "true":
        t.click()
        page.wait_for_timeout(500)


def open_page(page, route, sel="[data-os-table]"):
    page.goto(BASE + route)
    page.wait_for_selector(sel, timeout=20000)
    page.wait_for_timeout(600)


def run(page, tag, mobile):
    rows = "[data-os-card]" if mobile else "tbody tr"
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    for route, label, q in [("/orders", "Orders", "select count(*) from orders"), ("/calls", "Calls", "select count(*) from calls"),
                            ("/activity", "Activity", "select count(*) from activity"), ("/team", "Team", "select count(*) from team")]:
        open_page(page, route)
        if page.locator("[data-os-view-toggle]").count():
            to_view(page, "table")
        check(page, f"{tag} {label}", page.locator("[data-os-table]").first, rows, n(q))
    # a filter change returns to page 1 (never an empty page past the end)
    open_page(page, "/orders")
    pager = page.locator("[data-os-pager]").first
    set_size(page, pager, 10)
    pager.get_by_role("button", name="Next page").click()
    page.wait_for_timeout(400)
    page.locator("[data-os-toolbar] input").first.fill("Rohan")
    page.wait_for_timeout(700)
    cnt = page.locator("[data-os-table] " + rows).count()
    inf = page.locator("[data-os-pager-info]").inner_text() if page.locator("[data-os-pager-info]").count() else ""
    ok(cnt > 0 and (not inf or inf.startswith("Showing 1 to")), f"{tag} filter resets to page 1 (rows {cnt}; '{inf}')")
    open_page(page, "/customers")
    to_view(page, "table")
    check(page, f"{tag} Customers", page.locator("[data-os-table]").first, rows, None)
    open_page(page, "/tasks")
    to_view(page, "table")
    check(page, f"{tag} Tasks", page.locator("[data-os-table]").first, rows, n("select count(*) from tasks"))
    for route, label, status in [("/kitchen", "Kitchen", "status='Confirmed - Preparing'"), ("/delivery", "Delivery", "status='Ready'")]:
        want = n(f"select count(*) from orders where {status}")
        open_page(page, route)
        to_view(page, "cards")
        check(page, f"{tag} {label} cards", page.locator("[data-os-table]").first, "[data-os-card-item]", want)
        to_view(page, "table")
        check(page, f"{tag} {label} table", page.locator("[data-os-table]").first, rows, want)
    # the order drawer's Calls / Activity tabs (23 activity + 14 calls seeded on ORD-2026-0412)
    open_page(page, "/orders")
    page.locator("[data-os-toolbar] input").first.fill("Rohan Deshpande")
    page.wait_for_timeout(600)
    page.locator("[data-os-table] " + rows).filter(has_text="ORD-2026-0412").first.click()
    page.wait_for_selector("[data-os-drawer]", timeout=8000)
    dr = page.locator("[data-os-drawer]").last
    for tab, q in [("Calls", "select count(*) from calls where order_id='ORD-2026-0412'"), ("Activity", "select count(*) from activity where order_id='ORD-2026-0412'")]:
        dr.get_by_role("tab", name=tab).first.click()
        page.wait_for_timeout(500)
        check(page, f"{tag} drawer {tab}", dr, "[data-os-card]", n(q))
    # Overview queues: Show all reveals every row of every group
    open_page(page, "/", "[data-os-kpis]")
    page.wait_for_timeout(800)
    for g in page.locator("[data-os-queue-group]").all():
        want = int(g.get_attribute("data-os-queue-count"))
        before = g.locator("[data-os-queue-row]").count()
        if want > before:
            g.locator("[data-os-show-all]").first.click()
            page.wait_for_timeout(300)
        after = g.locator("[data-os-queue-row]").count()
        ok(after == want, f"{tag} queue '{g.get_attribute('data-os-queue-group')}': {before} -> {after} rows after Show all (count {want})")
    ok(not errors, f"{tag}: no runtime error {errors[:1]}")


with sync_playwright() as p:
    b = p.chromium.launch()
    try:
        unseed()
        seed()
        ok(n("select count(*) from orders where status='Ready'") > 12, "seed: >12 Ready orders so Delivery cards span two pages")
        for tag, ctx, mobile in [("desktop", dict(viewport={"width": 1440, "height": 900}), False), ("390px", dict(viewport={"width": 390, "height": 844}), True)]:
            run(login(b, **ctx), tag, mobile)
    finally:
        unseed()
        b.close()
print(f"\n{'FAILED' if fails else 'OK'}: {len(fails)} failure(s)")
sys.exit(1 if fails else 0)
