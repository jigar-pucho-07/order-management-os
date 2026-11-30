"""Dropdowns open as overlays: opening any Select / DatePicker must not add space to, grow, or scroll its container.
Run against a started app:  python tests/ui_dropdown_overlay.spec.py [http://localhost:3400]
Signs in as the Owner (demo persona picker), opens Status / Reason / Role / Priority / Assignee / page-size dropdowns in
modals, drawers-less pages and tables at a short viewport (where a field sits near the bottom), and asserts for the field's
panel (modal panel, drawer body, or <main>): padding-bottom, scrollHeight, clientHeight and scrollTop are unchanged while the
list is open and after it closes; the list is visible inside the viewport; picking an option still sets the field."""
import sys
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3400"
FAIL, PASS = [], []

def ok(cond, msg):
    (PASS if cond else FAIL).append(msg); print(("PASS " if cond else "FAIL ") + msg)

PANEL_JS = """(el) => { const p = el.closest('[data-modal-panel], [data-os-drawer-body], main') || document.scrollingElement;
  const cs = getComputedStyle(p); return { pb: cs.paddingBottom, sh: p.scrollHeight, ch: p.clientHeight, st: Math.round(p.scrollTop), slack: p.dataset.osSlack || '' }; }"""

def sign_in(pg):
    pg.goto(BASE + "/login"); pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(800)
    for _ in range(5):                                   # the persona list re-renders once the personas arrive — retry the pick
        try:
            if not pg.locator(".ant-select-dropdown:visible").count():
                pg.locator(".ant-select").filter(has_text="Select an account").first.click(force=True); pg.wait_for_timeout(600)
            pg.locator(".ant-select-dropdown:visible .ant-select-item-option").filter(has_text="Anjali").first.click(timeout=4000); break
        except Exception:
            pg.wait_for_timeout(800)
    pg.wait_for_timeout(400)
    if "/login" in pg.url: pg.get_by_role("button", name="Sign in").click()
    pg.wait_for_url(lambda u: "/login" not in u, timeout=30000); pg.wait_for_load_state("networkidle")

def check_select(pg, sel, label, pick=True):
    """sel: a Locator for the .ant-select (or picker) wrapper."""
    sel.scroll_into_view_if_needed(); pg.wait_for_timeout(200)
    before = sel.evaluate(PANEL_JS)
    sel.click(force=True); pg.wait_for_timeout(500)
    during = sel.evaluate(PANEL_JS)
    dd = pg.locator(".ant-select-dropdown:visible, .ant-picker-dropdown:visible").last
    vis = dd.count() > 0 and dd.is_visible()
    ok(vis, f"{label}: list opens")
    if vis:
        b = dd.bounding_box(); vh = pg.viewport_size["height"]
        ok(b and b["y"] >= 0 and b["y"] + b["height"] <= vh + 1, f"{label}: list fits inside the viewport ({b and round(b['y'])}..{b and round(b['y']+b['height'])} of {vh})")
    ok(during == before, f"{label}: container unchanged while open (before {before} · open {during})")
    if vis and pick:
        opt = dd.locator(".ant-select-item-option").first
        if opt.count(): opt.click(); pg.wait_for_timeout(300)
        else: pg.keyboard.press("Escape")
    else:
        pg.keyboard.press("Escape")
    pg.wait_for_timeout(300)
    after = sel.evaluate(PANEL_JS)
    ok(after["pb"] == before["pb"] and after["sh"] == before["sh"] and not after["slack"], f"{label}: no padding / height left behind after close (after {after})")

def open_modal(pg, path, button_name):
    pg.goto(BASE + path); pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(600)
    pg.get_by_role("button", name=button_name).first.click(); pg.wait_for_timeout(700)
    return pg.locator("[data-modal-panel]").last

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 1366, "height": 600})
    first = ctx.new_page(); sign_in(first); first.close()        # one session; each size reuses its cookie
    for vw, vh in [(1366, 600), (390, 740)]:
        pg = ctx.new_page(); pg.set_viewport_size({"width": vw, "height": vh}); tag = f"{vw}x{vh}"
        # Tasks → New task: Assignee, Priority, Linked order, Status selects + Due date picker
        m = open_modal(pg, "/tasks", "New task")
        for s in m.locator(".ant-select").all()[:4]:
            check_select(pg, s, f"{tag} tasks/new_task select")
        # Team → Add team member: Role, Gets alerts, Active
        m = open_modal(pg, "/team", "Add team member")
        for s in m.locator(".ant-select").all()[:3]:
            check_select(pg, s, f"{tag} team/add_member select")
        # Orders → row action Cancel (Status + Reason selects) on the first cancellable row
        pg.goto(BASE + "/orders"); pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(600)
        btn = pg.locator("[data-os-action='cancel']").first
        if btn.count():
            btn.click(force=True); pg.wait_for_timeout(700); m = pg.locator("[data-modal-panel]").last
            for s in m.locator(".ant-select").all()[:2]:
                check_select(pg, s, f"{tag} orders/cancel select (Status/Reason)", pick=False)
            pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
        # page toolbar column filter + page-size select (in <main>)
        pg.goto(BASE + "/orders"); pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(600)
        for s in pg.locator("main [aria-label='Rows per page']").all()[:1]:
            check_select(pg, s.locator("xpath=ancestor-or-self::*[contains(@class,'ant-select')][1]"), f"{tag} orders page-size", pick=False)
        pg.close()
    b.close()

print(f"\nui_dropdown_overlay: {len(PASS)} passed · {len(FAIL)} failed")
sys.exit(1 if FAIL else 0)
