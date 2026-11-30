"""Functional check of the multi-select filters (brief 5) and the unified KPI bar (brief 4).
Run against a started app:  python tests/ui_filters.spec.py [http://localhost:3200]
Signs in as the Owner through the demo persona picker, then asserts on Overview and Orders (desktop + 390px)."""
import re, sys
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3200"
fails = []


def ok(c, m):
    print(("PASS " if c else "FAIL ") + m)
    if not c:
        fails.append(m)


def count(page):
    return int(page.locator("[data-os-toolbar] [data-os-count]").first.get_attribute("data-os-count"))


def chip(page, label):
    return page.locator("[data-os-segments] .chip", has=page.locator("span", has_text=re.compile(rf"^{re.escape(label)}$"))).first


def chip_count(page, label):
    return int(chip(page, label).locator(".chip-count").inner_text())


def pressed(page, label):
    return chip(page, label).get_attribute("aria-pressed") == "true"


def login(browser, **ctx):
    page = browser.new_context(**ctx).new_page()
    page.goto(BASE + "/login")
    page.wait_for_selector("[data-os-demo-logins] .ant-select")
    page.click("[data-os-demo-logins] .ant-select")
    page.locator(".ant-select-item-option", has_text="Anjali").first.click()
    page.wait_for_url(lambda u: "/login" not in u, timeout=20000)
    return page


with sync_playwright() as p:
    b = p.chromium.launch()
    page = login(b, viewport={"width": 1440, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

    # Overview: welcome line without a name, then the KPI bar, then charts
    page.goto(BASE + "/")
    page.wait_for_selector("[data-os-kpis]")
    page.wait_for_timeout(800)
    ok(page.locator("text=This page hit a problem").count() == 0 and not errors, f"overview renders with no runtime/console error {errors[:2]}")
    w = page.locator("[data-os-welcome]").inner_text()
    ok(w.startswith("Welcome back.") and "Anjali" not in w, f"overview welcome has no user name: {w!r}")
    ok(page.locator("[data-os-kpis]").count() == 1 and page.locator("[data-os-kpi-item]").count() >= 3, "overview KPIs sit in ONE container")
    tops = page.evaluate("() => [...document.querySelectorAll('[data-os-kpi-item]')].map(e => Math.round(e.getBoundingClientRect().top))")
    ok(len(set(tops)) == 1, f"desktop KPI bar is a single row {tops}")
    ok(page.locator("[data-os-kpis] svg").count() == 0, "KPI bar has no icons")
    kp = page.evaluate("() => { const k = document.querySelector('[data-os-kpis]').getBoundingClientRect(), c = document.querySelector('[data-os-charts]'); return { kb: k.bottom, ct: c ? c.getBoundingClientRect().top : null } }")
    ok(kp["ct"] is None or kp["ct"] >= kp["kb"], "charts sit below the KPIs")
    hs = page.evaluate("() => { const rows = {}; document.querySelectorAll('[data-os-chart-card]').forEach(e => { const r = e.getBoundingClientRect(); (rows[Math.round(r.top)] ||= []).push(Math.round(r.height)); }); return Object.values(rows); }")
    ok(all(len(set(r)) == 1 for r in hs), f"chart cards in a row share one height {hs}")
    first = page.locator("[data-os-kpi-link]").first
    if first.count():
        first.click()
        page.wait_for_selector("[data-os-table]")
        page.wait_for_timeout(600)
        ok(page.locator("[data-os-kpi-filter-chip]").count() == 1, "KPI click opens its list with the filter chip (where= link)")

    page.goto(BASE + "/orders")
    page.wait_for_selector("[data-os-segments]")
    page.wait_for_timeout(800)
    total = count(page)
    seg_sum = sum(int(c.inner_text()) for c in page.locator("[data-os-segments] .chip:not(:first-child) .chip-count").all())
    ok(total == seg_sum and total > 0, f"All orders = {total} equals the sum of the segment counts ({seg_sum})")
    allchip = page.locator("[data-os-segments] .chip").first
    ok(allchip.get_attribute("aria-pressed") == "true", "All chip selected initially")
    n_new, n_call = chip_count(page, "New"), chip_count(page, "Calling")
    chip(page, "New").click(); page.wait_for_timeout(300)
    ok(count(page) == n_new, f"New -> {count(page)} (= {n_new})")
    chip(page, "Calling").click(); page.wait_for_timeout(300)
    ok(count(page) == n_new + n_call and pressed(page, "New") and pressed(page, "Calling"), f"New + Calling -> {count(page)} (= {n_new}+{n_call}); both pressed")
    ok(allchip.get_attribute("aria-pressed") == "false", "All not pressed while segments are selected")

    # Channel filter (multi): Zomato only among those statuses
    sel = page.locator("[data-os-filter='Channel']")
    sel.click(); page.wait_for_timeout(300)
    page.locator(".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option", has_text="Zomato").first.click(); page.wait_for_timeout(300)
    page.keyboard.press("Escape"); page.mouse.click(5, 600); page.wait_for_timeout(300)
    rows_ch = page.evaluate("() => [...document.querySelectorAll('[data-os-table] tbody tr')].map(r => r.innerText)")
    z = count(page)
    ok(z <= n_new + n_call and len(rows_ch) > 0 and all("Zomato" in r for r in rows_ch), f"Channel=Zomato AND New|Calling -> {z} rows, all Zomato")
    sel.click(); page.wait_for_timeout(300)
    opts = page.locator(".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option")
    other = [opts.nth(i).inner_text() for i in range(opts.count()) if "Zomato" not in opts.nth(i).inner_text()]
    opts.filter(has_text=other[0]).first.click(); page.wait_for_timeout(300)
    page.keyboard.press("Escape"); page.mouse.click(5, 600); page.wait_for_timeout(300)
    z2 = count(page)
    ok(z2 >= z, f"adding channel {other[0]!r} widens within the group ({z} -> {z2})")
    sel.hover(); sel.locator(".ant-select-clear").click(force=True); page.wait_for_timeout(300)
    ok(count(page) == n_new + n_call, f"clearing Channel -> back to {count(page)}")
    chip(page, "New").click(); page.wait_for_timeout(300)
    ok(not pressed(page, "New") and count(page) == n_call, f"click New again deselects -> {count(page)} (= Calling {n_call})")
    q = page.locator("[data-os-toolbar] input").first
    q.fill("zzzz-no-such"); page.wait_for_timeout(300)
    ok(count(page) == 0, "search narrows (no match -> 0)")
    q.fill(""); page.wait_for_timeout(300)
    ok(count(page) == n_call, "clearing search restores")
    allchip.click(); page.wait_for_timeout(300)
    ok(count(page) == total and allchip.get_attribute("aria-pressed") == "true", f"All -> back to {count(page)}")
    ps = page.locator("[data-os-period] .chip")
    ps.filter(has_text="Today").first.click(); page.wait_for_timeout(300)
    c_today = count(page)
    ok(c_today <= total and ps.filter(has_text="Today").first.get_attribute("aria-pressed") == "true", f"period Today applies ({c_today})")
    ps.filter(has_text="7 days").first.click(); page.wait_for_timeout(300)
    ok(ps.filter(has_text="Today").first.get_attribute("aria-pressed") == "false" and ps.filter(has_text="7 days").first.get_attribute("aria-pressed") == "true", "period presets stay single-select")
    ps.filter(has_text="All").last.click(); page.wait_for_timeout(300)
    ok(count(page) == total, "period All restores")
    chip(page, "New").click(); ps.filter(has_text="Today").first.click(); page.wait_for_timeout(300)
    ok(count(page) <= n_new, f"segment AND period -> {count(page)} (<= {n_new})")
    ps.filter(has_text="All").last.click(); allchip.click(); page.wait_for_timeout(300)
    ov = page.evaluate("() => document.documentElement.scrollWidth - innerWidth")
    ok(ov <= 1, f"orders: no page overflow on desktop ({ov})")
    ok(not errors, f"no console/page errors across overview + orders {errors[:2]}")
    b.close()

    # mobile
    b = p.chromium.launch()
    page = login(b, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    page.goto(BASE + "/")
    page.wait_for_selector("[data-os-kpis]")
    page.wait_for_timeout(800)
    cols = page.evaluate("() => [...new Set([...document.querySelectorAll('[data-os-kpi-item]')].map(e => Math.round(e.getBoundingClientRect().left)))].length")
    ok(cols == 2, f"mobile KPI bar wraps into 2 columns ({cols})")
    for r in ["/", "/orders"]:
        page.goto(BASE + r)
        page.wait_for_timeout(1200)
        ov = page.evaluate("() => document.documentElement.scrollWidth - innerWidth")
        ok(ov <= 1, f"{r}: no page overflow at 390px ({ov})")
    b.close()

print("\nRESULT:", "ALL PASSED" if not fails else f"{len(fails)} FAILED")
sys.exit(1 if fails else 0)
