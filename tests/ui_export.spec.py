"""Functional check of Export -> Print / Download PDF (brief 8).
Run against a started app:  python tests/ui_export.spec.py [http://localhost:3200]
Signs in as the Owner through the demo persona picker; Orders (segments New+Calling, Channel=Zomato, period All), Orders unfiltered
(every row, many pages), Overview, and the menu at 390px. Reads the downloaded PDFs back with pypdf and compares them to the screen."""
import os, re, sys
from pypdf import PdfReader
import pymupdf
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3200"
OUT = os.path.join(os.path.dirname(__file__), "..", "evidence", "ui-export")
os.makedirs(OUT, exist_ok=True)
fails = []


def ok(c, m):
    print(("PASS " if c else "FAIL ") + m)
    if not c:
        fails.append(m)


def norm(s):
    return re.sub(r"\s+", " ", s.replace("₹", "Rs. ").replace(" ", " ")).strip()


def login(browser, **ctx):
    c = browser.new_context(accept_downloads=True, **ctx)
    c.add_init_script("window.__printed = 0; window.print = () => { window.__printed++; };")
    page = c.new_page()
    page.goto(BASE + "/login")
    page.wait_for_selector("[data-os-demo-logins] .ant-select")
    page.click("[data-os-demo-logins] .ant-select")
    page.locator(".ant-select-item-option", has_text="Anjali").first.click()
    page.wait_for_url(lambda u: "/login" not in u, timeout=20000)
    return page


def export(page, item):
    page.click("[data-os-export]")
    page.locator(".ant-dropdown-menu-item", has_text=item).first.wait_for()


def download_pdf(page, name):
    export(page, "Download PDF")
    with page.expect_download(timeout=60000) as d:
        page.locator(".ant-dropdown-menu-item", has_text="Download PDF").first.click()
    dl = d.value
    path = os.path.join(OUT, name)
    dl.save_as(path)
    return dl.suggested_filename, path


def pdf_text(path):
    r = PdfReader(path)
    return r, [p.extract_text() for p in r.pages]


def png(path, out):
    doc = pymupdf.open(path)
    doc[0].get_pixmap(dpi=70).save(os.path.join(OUT, out))
    if len(doc) > 1:
        doc[1].get_pixmap(dpi=70).save(os.path.join(OUT, out.replace(".png", "-p2.png")))


def kpis(page):
    return page.evaluate("() => [...document.querySelectorAll('[data-os-kpi-item]')].map(e => [e.querySelector('.os-kpibar__label').textContent.trim(), e.querySelector('.os-kpibar__value').textContent.trim()])")


def ids_on_screen(page):
    ids = []
    page.locator("[data-os-table] .ant-select", has=page.locator("[title='10']")).first.click() if False else None
    while True:
        ids += [t.strip() for t in page.locator("[data-os-table] tbody tr td:nth-child(1)").all_inner_texts()]
        nxt = page.get_by_role("button", name="Next page")
        if nxt.count() == 0 or nxt.is_disabled():
            break
        nxt.click()
        page.wait_for_timeout(250)
    return ids


with sync_playwright() as p:
    b = p.chromium.launch()
    page = login(b, viewport={"width": 1440, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

    # ---- Orders: New + Calling, Channel = Zomato, period All ---------------------------------------------------------
    page.goto(BASE + "/orders")
    page.wait_for_selector("[data-os-segments]")
    page.wait_for_timeout(900)
    for lab in ("New", "Calling"):
        page.locator("[data-os-segments] .chip", has=page.locator("span", has_text=re.compile(rf"^{lab}$"))).first.click()
    page.locator("[data-os-period] .chip", has=page.locator("span", has_text=re.compile(r"^All$"))).first.click()
    page.click("[data-os-filter='Channel']")
    page.locator(".ant-select-item-option", has_text="Zomato").first.click()
    page.keyboard.press("Escape")
    page.wait_for_timeout(500)
    n = int(page.locator("[data-os-toolbar] [data-os-count]").first.get_attribute("data-os-count"))
    ids = ids_on_screen(page)
    ok(n > 0 and len(ids) == n, f"filtered Orders on screen: {n} rows (read {len(ids)} ids across pages)")
    bar = kpis(page)
    print("KPI bar:", bar)
    # SA-22 (round 2): the CSV is the filtered rows and the report's columns only, formulas neutralised
    export(page, "Download CSV")
    with page.expect_download(timeout=60000) as d:
        page.locator(".ant-dropdown-menu-item", has_text="Download CSV").first.click()
    csv_text = open(d.value.path(), encoding="utf-8-sig").read()
    import csv as _csv, io as _io
    crow = list(_csv.reader(_io.StringIO(csv_text)))
    ok(len(crow) - 1 == n, f"CSV has the {n} filtered rows (got {len(crow) - 1}), not the whole orders table")
    ok(not ({"Delivery address", "Delivery Address", "Notes", "Cancel reason", "Review sent"} & set(crow[0])), f"CSV header is the page's columns only: {crow[0]}")
    ok(all(not re.match(r"[=+\-@\t\r]", c) for r in crow[1:] for c in r), "no CSV cell starts with a formula character")
    name, path = download_pdf(page, "orders-filtered.pdf")
    ok(re.fullmatch(r"orders-report-\d{4}-\d{2}-\d{2}\.pdf", name) is not None, f"file name {name}")
    raw = open(path, "rb").read()
    ok(raw[:5] == b"%PDF-", "download is a real PDF")
    r, pages = pdf_text(path)
    full = norm("\n".join(pages))
    ok(len(r.pages) >= 1, f"PDF pages: {len(r.pages)}")
    for w in ("Orders report", "Pucho Order OS", "IST", "Status: New, Calling", "Channel: Zomato", "All time", "Insights", "Summary"):
        ok(w in full, f"PDF has '{w}'")
    for lab, val in bar:
        ok(norm(lab) in full and norm(val) in full, f"PDF KPI '{lab}' = '{val}'")
    m = re.search(r"Records (\d+)", full)
    ok(m and int(m.group(1)) == n, f"PDF record count {m and m.group(1)} == screen {n}")
    ok(all(i in full.replace(" ", "") or i in full for i in ids), f"every filtered Order_ID is in the PDF ({len(ids)})")
    ok(all(f"Page {i + 1} of {len(r.pages)}" in pages[i] for i in range(len(r.pages))), "footer 'Page n of m' on every page")
    ok("Insights" in full and (re.search(r"(Most|Average|Share) ", full.split("Insights", 1)[-1]) or "Not enough data for insights" in full), "insights section is computed or says not enough data")
    png(path, "orders-filtered.png")

    # ---- Orders: unfiltered, every row, paginates -----------------------------------------------------------------------
    page.goto(BASE + "/orders")
    page.wait_for_selector("[data-os-segments]")
    page.wait_for_timeout(900)
    total = int(page.locator("[data-os-toolbar] [data-os-count]").first.get_attribute("data-os-count"))
    name, path = download_pdf(page, "orders-all.pdf")
    r, pages = pdf_text(path)
    full = norm("\n".join(pages))
    m = re.search(r"Records (\d+)", full)
    ok(m and int(m.group(1)) == total, f"all-rows PDF record count {m and m.group(1)} == {total}")
    ok(len(r.pages) > 1 or total <= 25, f"all-rows PDF paginates: {len(r.pages)} pages for {total} rows")
    ids_all = re.findall(r"ORD-\d{4}-\d+", full)
    ok(len(set(ids_all)) == total, f"every Order_ID once ({len(set(ids_all))} unique of {total})")
    ok(all(f"Page {i + 1} of {len(r.pages)}" in pages[i] for i in range(len(r.pages))), "footer on every page (all rows)")
    ok(all(len(t.strip()) > 80 for t in pages), "no blank page")
    ok(sum(1 for t in pages[1:] if "Order" in t.splitlines()[2] or "Order ID" in t) >= (len(pages) - 1) // 2 or len(pages) == 1, "table header repeats on later pages")
    png(path, "orders-all.png")

    # ---- Print view (same content) --------------------------------------------------------------------------------------
    page.goto(BASE + "/orders")
    page.wait_for_selector("[data-os-segments]")
    page.wait_for_timeout(900)
    for lab in ("New", "Calling"):
        page.locator("[data-os-segments] .chip", has=page.locator("span", has_text=re.compile(rf"^{lab}$"))).first.click()
    page.click("[data-os-filter='Channel']")
    page.locator(".ant-select-item-option", has_text="Zomato").first.click()
    page.keyboard.press("Escape")
    page.wait_for_timeout(500)
    nn = int(page.locator("[data-os-toolbar] [data-os-count]").first.get_attribute("data-os-count"))
    export(page, "Print")
    page.locator(".ant-dropdown-menu-item", has_text="Print").first.click()
    page.wait_for_selector("[data-os-print-view]")
    page.wait_for_timeout(500)
    ok(page.evaluate("window.__printed") >= 1, "window.print() was called")
    ptxt = norm(page.locator("[data-os-print-view]").inner_text())
    ok("Status: New" in ptxt and "Channel: Zomato" in ptxt and "Orders report" in ptxt, "print view shows title and the filters in words")
    ok(nn > 0 and page.locator("[data-os-print-view] tbody tr").count() == nn, f"print view lists all {nn} filtered rows")
    page.emulate_media(media="print")
    ok(page.evaluate("getComputedStyle(document.querySelector('[data-os-print-view] .bar')).display") == "none", "print media hides the preview bar")
    pdfp = os.path.join(OUT, "orders-print-view.pdf")
    page.pdf(path=pdfp, prefer_css_page_size=True, print_background=True)
    rp, pgs = pdf_text(pdfp)
    ok(abs(rp.pages[0].mediabox.width - 595) < 3 or abs(rp.pages[0].mediabox.width - 842) < 3, f"print output is A4 ({rp.pages[0].mediabox.width:.0f}x{rp.pages[0].mediabox.height:.0f}pt)")
    ok(all(f"Page {i + 1} of {len(rp.pages)}" in pgs[i] for i in range(len(rp.pages))), "print footer 'Page n of m'")
    page.emulate_media(media="screen")
    page.wait_for_timeout(300)
    if page.locator("[data-os-print-view]").count():
        page.click("[data-os-print-close]")
    ok(page.locator("[data-os-print-view]").count() == 0, "print view is removed after printing / Close")

    # ---- Overview ---------------------------------------------------------------------------------------------------------
    page.goto(BASE + "/")
    page.wait_for_selector("[data-os-kpis]")
    page.wait_for_timeout(1500)
    bar = kpis(page)
    titles = [t.strip() for t in page.locator("[data-os-chart-card] h3").all_inner_texts()]
    name, path = download_pdf(page, "overview.pdf")
    r, pages = pdf_text(path)
    full = norm("\n".join(pages))
    ok(re.fullmatch(r"overview-report-\d{4}-\d{2}-\d{2}\.pdf", name) is not None, f"overview file name {name}")
    for lab, val in bar:
        ok(norm(lab) in full and norm(val) in full, f"Overview PDF KPI '{lab}' = '{val}'")
    ok(len(titles) > 0 and all(norm(t).lower() in full.lower() for t in titles), f"every chart title is in the PDF {titles}")
    ok(len(PdfReader(path).pages[0].images) + sum(len(pg.images) for pg in PdfReader(path).pages[1:]) >= len(titles), "charts are embedded as images")
    ok("Insights" in full and "Page 1 of" in full, "Overview has insights + footer")
    png(path, "overview.png")
    export(page, "Print")
    page.locator(".ant-dropdown-menu-item", has_text="Print").first.click()
    page.wait_for_selector("[data-os-print-view]")
    pt = norm(page.locator("[data-os-print-view]").inner_text())
    ok(all(norm(lab) in pt for lab, _ in bar) and all(norm(t).lower() in pt.lower() for t in titles), "Overview print view has the KPIs and chart titles")
    ok(page.locator("[data-os-print-view] img").count() >= len(titles), "Overview print view has the chart images")
    page.click("[data-os-print-close]")
    ok(page.locator("[data-os-print-view]").count() == 0, "Close removes the Overview print view")

    # ---- other pages have the menu -------------------------------------------------------------------------------------------
    for route in ("/kitchen", "/delivery", "/calls", "/customers", "/tasks", "/team", "/activity"):
        page.goto(BASE + route)
        page.wait_for_selector("[data-os-table]")
        page.wait_for_timeout(500)
        _, pth = download_pdf(page, f"{route.strip('/')}.pdf")
        t = norm("\n".join(pdf_text(pth)[1]))
        shown = int(page.locator("[data-os-toolbar] [data-os-count]").first.get_attribute("data-os-count"))
        m = re.search(r"Records (\d+)", t)
        ok(m and int(m.group(1)) == shown and "Page 1 of" in t, f"{route}: PDF has {m and m.group(1)} records == screen {shown}")
        if route == "/kitchen":   # SA-24 (round 2): the Kitchen page shows no customer, so neither does its report
            ok(not re.search(r"Oldest open item: \S+ \(", t) and "Customer" not in t, "/kitchen: report names no customer (insights use the page's columns only)")

    ok(not [e for e in errors if "Failed to load resource" not in e], f"no console/runtime errors {errors[:2]}")
    page.context.close()

    # ---- dark mode: the report is still a white page with real charts, and the app goes back to dark -----------------------
    dp = login(b, viewport={"width": 1440, "height": 900}, color_scheme="dark")
    dp.evaluate("localStorage.setItem('pucho-theme', 'dark')")
    for route, nm in (("/orders", "orders-dark.pdf"), ("/", "overview-dark.pdf")):
        dp.goto(BASE + route)
        dp.wait_for_selector("[data-os-kpis]")
        dp.wait_for_timeout(1500)
        ok(dp.evaluate("document.documentElement.getAttribute('data-theme')") == "dark", f"{route}: page is dark before export")
        titles = [t.strip() for t in dp.locator("[data-os-chart-card] h3").all_inner_texts()]
        _, pth = download_pdf(dp, nm)
        ok(open(pth, "rb").read(5) == b"%PDF-", f"{route} dark: valid PDF")
        rd = PdfReader(pth)
        nimg = sum(len(pg.images) for pg in rd.pages)
        ok(nimg >= len(titles), f"{route} dark: chart images in the PDF ({nimg} >= {len(titles)})")
        dtxt = norm(" ".join(pg.extract_text() for pg in rd.pages)).lower()
        ok(all(norm(t).lower() in dtxt for t in titles), f"{route} dark: chart titles in the PDF")
        dp.wait_for_timeout(300)
        ok(dp.evaluate("document.documentElement.getAttribute('data-theme')") == "dark", f"{route}: back in dark mode after the PDF")
        ok(dp.locator("[data-os-export-cover]").count() == 0, f"{route}: 'Preparing report' cover is gone")
        export(dp, "Print")
        dp.locator(".ant-dropdown-menu-item", has_text="Print").first.click()
        dp.wait_for_selector("[data-os-print-view]")
        bg = dp.evaluate("getComputedStyle(document.querySelector('[data-os-print-view]')).backgroundColor")
        ok(bg in ("rgb(255, 255, 255)", "rgba(255, 255, 255, 1)") and dp.locator("[data-os-print-view] img").count() >= len(titles), f"{route} dark: print view is white with charts ({bg})")
        ok(dp.evaluate("document.documentElement.getAttribute('data-theme')") == "dark", f"{route}: still dark with the print view open")
        dp.click("[data-os-print-close]")
    dp.context.close()

    # ---- mobile -------------------------------------------------------------------------------------------------------------
    mp = login(b, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    mp.goto(BASE + "/orders")
    mp.wait_for_selector("[data-os-table]")
    mp.wait_for_timeout(800)
    export(mp, "Print")
    box = mp.locator(".ant-dropdown").first.bounding_box()
    ok(box and box["x"] >= 0 and box["x"] + box["width"] <= 390, f"mobile Export menu fits the 390px screen {box}")
    ok(mp.evaluate("document.documentElement.scrollWidth <= 390"), "no horizontal page overflow with the menu open")
    mp.locator(".ant-dropdown-menu-item", has_text="Download PDF").first.hover()
    with mp.expect_download(timeout=60000) as d:
        mp.locator(".ant-dropdown-menu-item", has_text="Download PDF").first.click()
    d.value.save_as(os.path.join(OUT, "orders-mobile.pdf"))
    ok(open(os.path.join(OUT, "orders-mobile.pdf"), "rb").read(5) == b"%PDF-", "mobile Download PDF gives a PDF")
    b.close()

print(f"\n{len(fails)} failed")
sys.exit(1 if fails else 0)
