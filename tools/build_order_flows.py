#!/usr/bin/env python3
"""build_order_flows.py — the two custom-pipeline flows of the Pucho Order OS (pucho-os 5.1.2, method/ai-pipeline.md "the custom flow path").

  python tools/build_order_flows.py            (PUCHO_OS = the kit, default C:\\pucho\\k512; set PYTHONUTF8=1 on Windows)

Writes workflows/ORDER_INTAKE/* and workflows/CALL_RESULT/*: <FLOW>.json (importable), <FLOW>.contract.json (every write, send and
http call is a required capability, pinned to its step), <FLOW>.CHECKLIST.md and samples/. Then gates each flow with
validate_flow.py --contract and proves the contract bites with one mutation (a required step removed → the gate must fail).

Rule zero: no AI step. Every mapping is code — app/src/custom/flows/order-flow-lib.js, copied verbatim into each CODE step between
`// lib:` and `// end lib` (exempt from the 40-line budget; the step's own logic after `// end lib` stays short).
Both flows are started by someone other than the app (the order channels; the Sarvam bridge), so app_url / inbound_token /
company_name are written in as SET_IN_STUDIO_* placeholders — a real token never goes into workflows/ (committed to git)."""
import copy, json, os, re, subprocess, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KIT = os.environ.get("PUCHO_OS", r"C:\pucho\k512")
sys.path.insert(0, os.path.join(KIT, "flow"))
from flowkit import webhook_trigger, constants, code, step, router, chain, respond, flow, save, EXISTS, TEXT_IS  # noqa: E402

LIB_PATH = os.path.join(ROOT, "app", "src", "custom", "flows", "order-flow-lib.js")
WF = os.path.join(ROOT, "workflows")
K = "step_constants"
def ref(s, *keys): return "{{" + s + "".join(f"['{k}']" if isinstance(k, str) else f"[{k}]" for k in keys) + "}}"
C = lambda k: ref(K, k)
APP = C("app_url")
TOKEN_PLACEHOLDER = "SET_IN_STUDIO_INBOUND_TOKEN"

# ── the library, inlined ──
with open(LIB_PATH, encoding="utf-8") as fh:
    LIB = re.sub(r"^export ", "", fh.read(), flags=re.M)
def lib_node(n, body, inputs, disp):
    """A CODE step: the library verbatim, then the step's own logic (which alone counts against the 40-line budget)."""
    src = f"// lib: app/src/custom/flows/order-flow-lib.js (copied verbatim by tools/build_order_flows.py — edit the library, never this copy)\n{LIB}\n// end lib\n{body.strip()}\n"
    return code(n, src, inputs, disp)

# ── the app's /api/data door (the same shape build_flows.py emits: body.data with NAMED fields) ──
def headers(): return {"Content-Type": "application/json", "Authorization": f"Bearer {C('inbound_token')}", "X-Flow": C("flow")}
def http(n, method, url, data=None, query=None, disp="", cont=True, hdr=None, timeout=None):
    inp = {"method": method, "url": url, "headers": hdr or headers(), "queryParams": query or {}, "authType": "NONE"}
    if data is not None: inp.update({"body_type": "json", "body": {"data": data}})
    if timeout: inp["timeout"] = timeout
    return step(n, "http", "send_request", inp, disp, retry=False, cont=cont)
def read(n, entity, disp): return http(n, "GET", f"{APP}/api/data/{entity}", query={"select": "*"}, disp=disp,
                                       hdr={"Accept": "application/json", "Authorization": f"Bearer {C('inbound_token')}", "X-Flow": C("flow")})
def insert(n, entity, data, disp): return http(n, "POST", f"{APP}/api/data/{entity}", data, disp=disp)
def patch(n, entity, idcol, id_ref, data, disp): return http(n, "PATCH", f"{APP}/api/data/{entity}", data, {idcol: f"eq.{id_ref}"}, disp)
def whatsapp(n, to_ref, text, disp):
    """pucho-whatsapp send_text_message (as build_flows emits it); continue on failure — the next CODE step records the outcome."""
    return step(n, "pucho-whatsapp", "send_text_message", {"account_id": C("whatsapp_account_id"), "to": to_ref, "message": text}, disp, retry=False, cont=True)
def any_of(*conds):
    """Conditions as OR groups ([[a], [b], …]) — the router's condition list is a list of groups; any group that holds matches."""
    return [[dict(c, caseSensitive=c.get("caseSensitive", False))] for c in conds]

COMMON_CONSTS = {"app_url": "SET_IN_STUDIO_APP_URL", "inbound_token": TOKEN_PLACEHOLDER, "company_name": "SET_IN_STUDIO_COMPANY_NAME",
                 "whatsapp_account_id": "SET_IN_STUDIO_WHATSAPP_ACCOUNT_ID"}

# ═════════════════════════════════════════════ ORDER_INTAKE ═════════════════════════════════════════════
def order_intake():
    O = lambda k: ref("step_order_insert", "body", 0, k)      # the row the app wrote (numbered) — every later step reads it
    P = lambda k: ref("step_prepare", k)
    X = lambda k: ref("step_outcome", k)
    t = webhook_trigger("Order arrives — Website, Zomato or Swiggy (channel in body.channel or ?channel=)")
    consts = constants(K, {**COMMON_CONSTS, "flow": "ORDER_INTAKE",
                           "sarvam_bridge_url": "SET_IN_STUDIO_SARVAM_BRIDGE_URL",            # https://<bridge>/api/sarvam/initiate-call
                           "sarvam_bridge_token": "SET_IN_STUDIO_SARVAM_BRIDGE_TOKEN",        # the bridge's own Bearer token (n8n: Header Auth)
                           "callback_url": "SET_IN_STUDIO_CALL_RESULT_WEBHOOK_URL",           # CALL_RESULT's webhook URL + /sync
                           "call_language": "hi-IN"}, "Constants — app URL, token, WhatsApp account, Sarvam bridge, callback URL")
    team = read("step_team_read", "team", "Read the team (who gets order alerts)")
    prep = lib_node("step_prepare", """
export const code = async (inputs) => {
  const channel = detectChannel(inputs.body, inputs.query);
  const row = orderRow(normaliseOrder(channel, inputs.body));
  const team = rowsOf(inputs.team);
  const owner = recipient(team, 'Owner');
  const kitchen = recipient(team, 'Kitchen');
  const summary = `${row.Channel} ${row.Channel_Order_Ref} · ${row.Customer_Name || 'no name'} · ${row.Customer_Phone || 'no phone'} · Rs ${row.Total_INR}`;
  return { ...row, owner_to: owner.to, kitchen_to: kitchen.to, summary };
};""", {"body": "{{trigger['body']}}", "query": "{{trigger['queryParams']}}", "team": "{{step_team_read}}"},
        "Normalise the order (Website / Zomato / Swiggy) and pick the owner + kitchen numbers (CODE)")
    cols = ["Placed_At", "Channel", "Channel_Order_Ref", "Customer_Name", "Customer_Phone", "Items_Summary", "Total_INR", "Delivery_Address", "Status", "Review_Sent"]
    ins = insert("step_order_insert", "orders", {"Order_ID": "", **{c: P(c) for c in cols}},
                 "Log the order: Channel, Channel_Order_Ref, Customer, Items, Total_INR, Status New (Order_ID numbered by the app; a retry is a 409)")
    dup_done = respond("step_duplicate_done", {"ok": True, "duplicate": True, "message": "Order already logged — nothing re-sent, no new call",
                                               "Channel": P("Channel"), "Channel_Order_Ref": P("Channel_Order_Ref")}, "Return: duplicate, already logged")
    ref_act = insert("step_refused_activity", "activity", {"Activity_ID": "", "At": P("Placed_At"), "Order_ID": "", "Event": "Order refused by the app — not logged, nothing sent",
                                                           "Detail": P("summary"), "Source": "ORDER_INTAKE", "Level": "Error"}, "Log the refusal (activity, Level Error)")
    ref_done = respond("step_refused_done", {"ok": False, "error": "the app refused the order — see step_order_insert in the run log", "Channel": P("Channel"),
                                             "Channel_Order_Ref": P("Channel_Order_Ref")}, "Return: refused", status=422)
    ins_err = ref("step_order_insert", "error")
    rt = router("step_router", "Logged, duplicate or refused?", [
        ("logged", EXISTS(O("Order_ID")), None),
        ("duplicate (409)", {"operator": "TEXT_CONTAINS", "firstValue": ins_err, "secondValue": "409"}, dup_done),
        ("refused", None, chain(ref_act, ref_done))])
    rt["settings"]["branches"][1]["conditions"] = any_of(
        {"operator": "TEXT_CONTAINS", "firstValue": ins_err, "secondValue": "409"},
        {"operator": "NUMBER_IS_EQUAL_TO", "firstValue": ref("step_order_insert", "status"), "secondValue": "409"},
        {"operator": "TEXT_CONTAINS", "firstValue": ref("step_order_insert", "message"), "secondValue": "409"})
    owner_text = (f"New Order Received\nOrder ID: {O('Order_ID')} (ref {O('Channel_Order_Ref')})\nSource: {O('Channel')}\n"
                  f"Customer: {O('Customer_Name')} ({O('Customer_Phone')})\nItems: {O('Items_Summary')}\nTotal: Rs {O('Total_INR')}\n"
                  f"Address: {O('Delivery_Address')}\n\nCalling customer now for order confirmation.")
    kitchen_text = (f"New Order Incoming\nOrder ID: {O('Order_ID')} (ref {O('Channel_Order_Ref')})\nSource: {O('Channel')}\nItems: {O('Items_Summary')}\n\n"
                    "Customer confirmation call in progress — wait for Start Preparing message before cooking.")
    wa_owner = whatsapp("step_owner_whatsapp", P("owner_to"), owner_text, "WhatsApp the owner: New Order Received")
    wa_kitchen = whatsapp("step_kitchen_whatsapp", P("kitchen_to"), kitchen_text, "WhatsApp the kitchen: New Order Incoming — wait for Start Preparing")
    bridge = http("step_bridge_call", "POST", C("sarvam_bridge_url"),
                  {"order_id": O("Order_ID"), "customer_name": O("Customer_Name"), "customer_phone": O("Customer_Phone"), "items_summary": O("Items_Summary"),
                   "total_amount": O("Total_INR"), "language": C("call_language"), "callback_url": C("callback_url")},
                  disp="Ask the Sarvam bridge to call the customer (order_id = our Order_ID; failure continues)",
                  hdr={"Content-Type": "application/json", "Authorization": f"Bearer {C('sarvam_bridge_token')}"}, timeout=30)
    outcome = lib_node("step_outcome", """
export const code = async (inputs) => intakeOutcome({ order: inputs.order, owner: inputs.owner, kitchen: inputs.kitchen,
  bridge: inputs.bridge, ownerTo: inputs.owner_to, kitchenTo: inputs.kitchen_to });""",
        {"order": ref("step_order_insert", "body", 0), "owner": "{{step_owner_whatsapp}}", "kitchen": "{{step_kitchen_whatsapp}}",
         "bridge": "{{step_bridge_call}}", "owner_to": P("owner_to"), "kitchen_to": P("kitchen_to")},
        "What happened: call outcome, order status, activity summary (CODE)")
    call = insert("step_call_insert", "calls", {"Call_ID": X("Call_ID"), "Requested_At": X("At"), "Order_ID": O("Order_ID"), "Customer_Name": O("Customer_Name"),
                                                "Customer_Phone": O("Customer_Phone"), "Language": C("call_language"), "Outcome": X("call_outcome")},
                  "Log the call: Call_ID CALL-<Order_ID>, Outcome Requested (Failed when the bridge refused)")
    calling = patch("step_order_calling", "orders", "Order_ID", O("Order_ID"), {"Status": X("order_status")}, "Order → Calling (stays New when the bridge failed)")
    act = insert("step_activity_insert", "activity", {"Activity_ID": "", "At": X("At"), "Order_ID": O("Order_ID"), "Event": X("Event"), "Detail": X("Detail"),
                                                      "Source": "ORDER_INTAKE", "Level": X("Level")}, "Log what happened (activity: Info, or Error when a send or the bridge failed)")
    done = respond("step_done", {"ok": True, "Order_ID": O("Order_ID"), "Channel": O("Channel"), "Channel_Order_Ref": O("Channel_Order_Ref"),
                                 "Status": ref("step_order_calling", "body", 0, "Status"), "Call_ID": X("Call_ID"), "whatsapp_owner": X("wa_owner"),
                                 "whatsapp_kitchen": X("wa_kitchen"), "bridge": X("bridge"), "level": X("Level")}, "Return: order logged, alerts and call")
    chain(t, consts, team, prep, ins, rt)
    rt["nextAction"] = chain(wa_owner, wa_kitchen, bridge, outcome, call, calling, act, done)
    return flow("ORDER_INTAKE", "Order intake: one webhook for Website / Zomato / Swiggy → normalise (code) → log the order → WhatsApp owner + kitchen → "
                "Sarvam confirmation call → calls row, order Calling, activity row. No AI step. Built by tools/build_order_flows.py.", t, ["webhook", "http", "pucho-whatsapp"])

# ═════════════════════════════════════════════ CALL_RESULT ═════════════════════════════════════════════
def call_result():
    H = lambda k: ref("step_check", k)
    R = lambda k: ref("step_order_result", "body", 0, k)        # the order row after the patch (the app answers with it)
    t = webhook_trigger("Sarvam bridge posts the call result {order_id, confirmed, transcript?, duration?}")
    consts = constants(K, {**COMMON_CONSTS, "flow": "CALL_RESULT"}, "Constants — app URL, token, WhatsApp account")
    team = read("step_team_read", "team", "Read the team (who gets order alerts)")
    orders = read("step_order_read", "orders", "Read the orders (is this order still waiting on its call?)")
    check = lib_node("step_check", """
export const code = async (inputs) => callResult(inputs.body, rowsOf(inputs.team), new Date().toISOString(), rowsOf(inputs.orders));""",
        {"body": "{{trigger['body']}}", "team": "{{step_team_read}}", "orders": "{{step_order_read}}"},
        "Check the call result: order_id, confirmed true/false, transcript, duration; stale when the order is past New / Calling (CODE)")
    bad = respond("step_invalid_done", {"ok": False, "error": H("error"), "order_id": H("order_id")}, "Return 400: invalid call result (nothing written)", status=400)
    stale_call = patch("step_call_stale", "calls", "Call_ID", H("Call_ID"), {"Outcome": H("outcome"), "Completed_At": H("Completed_At"), "Duration_Sec": H("Duration_Sec"),
                       "Transcript": H("Transcript")}, "Call result on the call row only (history stays true): Outcome, Transcript, Duration_Sec, Completed_At")
    stale_act = insert("step_stale_activity", "activity", {"Activity_ID": "", "At": H("Completed_At"), "Order_ID": H("order_id"), "Event": H("stale_event"),
                       "Detail": H("stale_detail"), "Source": "CALL_RESULT", "Level": "Warning"}, "Log the ignored late callback (activity, Level Warning)")
    stale_done = respond("step_stale_done", {"ok": True, "outcome": "stale", "order_id": H("order_id"), "Status": H("current_status"), "Call_ID": H("Call_ID"),
                         "call_outcome": H("outcome")}, "Return: late callback ignored (order not changed, nothing sent)")
    r1 = router("step_router", "Valid, late or invalid call result?", [("invalid body", TEXT_IS(H("input"), "invalid"), bad),
                ("stale (order past New / Calling)", TEXT_IS(H("input"), "stale"), chain(stale_call, stale_act, stale_done)), ("valid", None, None)])
    order = patch("step_order_result", "orders", "Order_ID", H("order_id"), {"Status": H("Status"), "Confirmed_At": H("Confirmed_At"), "Cancel_Reason": H("Cancel_Reason")},
                  "Order → Confirmed - Preparing (+ Confirmed_At) or Cancelled - Not Confirmed (+ Cancel_Reason)")
    def branch(tag, confirmed):
        outcome = "Confirmed" if confirmed else "Not Confirmed"
        callp = patch(f"step_call_{tag}", "calls", "Call_ID", H("Call_ID"), {"Outcome": outcome, "Completed_At": H("Completed_At"), "Duration_Sec": H("Duration_Sec"),
                      "Transcript": H("Transcript")}, f"Call result: Outcome {outcome}, Transcript, Duration_Sec, Completed_At")
        if confirmed:
            to, text, disp = H("kitchen_to"), f"Order Confirmed — Start Preparing Now\nOrder ID: {R('Order_ID')}\nItems: {R('Items_Summary')}", "WhatsApp the kitchen: Order Confirmed — Start Preparing Now"
        else:
            to = H("owner_to")
            text = (f"Order Not Confirmed by Customer\nOrder ID: {R('Order_ID')}\nCustomer: {R('Customer_Name')}\n\n"
                    "Customer did not confirm on the call. Order marked cancelled — please review.")
            disp = "WhatsApp the owner: Order Not Confirmed by Customer"
        wa = whatsapp(f"step_{tag}_whatsapp", to, text, disp)
        note = lib_node(f"step_{tag}_note", f"""
export const code = async (inputs) => callResultActivity({{ confirmed: {'true' if confirmed else 'false'}, to: inputs.to, send: inputs.send, call: inputs.call }});""",
            {"to": to, "send": "{{" + f"step_{tag}_whatsapp" + "}}", "call": "{{" + f"step_call_{tag}" + "}}"}, "What happened: activity summary (CODE)")
        N = lambda k: ref(f"step_{tag}_note", k)
        act = insert(f"step_{tag}_activity", "activity", {"Activity_ID": "", "At": N("At"), "Order_ID": R("Order_ID"), "Event": N("Event"), "Detail": N("Detail"),
                                                          "Source": "CALL_RESULT", "Level": N("Level")}, "Log what happened (activity)")
        done = respond(f"step_{tag}_done", {"ok": True, "Order_ID": R("Order_ID"), "Status": R("Status"), "Call_ID": H("Call_ID"), "outcome": outcome,
                                            "whatsapp": N("whatsapp"), "level": N("Level")}, f"Return: {outcome.lower()}")
        return chain(callp, wa, note, act, done)
    un_act = insert("step_unapplied_activity", "activity", {"Activity_ID": "", "At": H("Completed_At"), "Order_ID": H("order_id"),
                    "Event": "Call result could not be applied — nothing sent", "Detail": H("unapplied"), "Source": "CALL_RESULT", "Level": "Error"},
                    "Log the unapplied result (activity, Level Error)")
    un_done = respond("step_unapplied_done", {"ok": False, "error": "order not updated (unknown Order_ID or a stage it cannot move from)", "order_id": H("order_id")},
                      "Return 422: order not updated", status=422)
    patched = EXISTS(R("Order_ID"))
    r2 = router("step_result_router", "Order updated — confirmed or not?", [
        ("confirmed", [patched, TEXT_IS(H("outcome"), "Confirmed")], branch("confirmed", True)),
        ("not confirmed", [patched, TEXT_IS(H("outcome"), "Not Confirmed")], branch("cancelled", False)),
        ("order not updated", None, chain(un_act, un_done))])
    chain(t, consts, team, orders, check, r1)
    r1["nextAction"] = chain(order, r2)
    return flow("CALL_RESULT", "Sarvam call result: check (code) → order Confirmed - Preparing / Cancelled - Not Confirmed → call row → WhatsApp kitchen / owner → "
                "activity row. Invalid body → 400, nothing written. No AI step. Built by tools/build_order_flows.py.", t, ["webhook", "http", "pucho-whatsapp"])

# ═════════════════════════════════════════════ contracts, checklists, samples ═════════════════════════════════════════════
UNVERIFIED = {
    "ORDER_INTAKE": ["Zomato / Swiggy payload field paths — the n8n's ASSUMED partner shapes (os.yaml gap G1)",
                     "pucho-whatsapp send_text_message output on success and on failure (continue-on-failure) — read defensively by stepOk()",
                     "the http piece's output when a request fails under continue-on-failure (the 409 duplicate is matched on error / status / message containing 409; anything else unmatched = 'refused', nothing sent)",
                     "the Sarvam bridge contract: endpoint, Bearer auth, answer shape; the bridge must echo our Order_ID as order_id on the callback",
                     "trigger['queryParams'] as the path of ?channel= on catch_webhook"],
    "CALL_RESULT": ["the Sarvam bridge callback body: order_id, confirmed (boolean or 'true'/'yes'), transcript, duration (seconds) — duration / transcript keys ASSUMED",
                    "pucho-whatsapp send_text_message output on success and on failure (continue-on-failure)",
                    "the http piece's output when a PATCH fails under continue-on-failure (a failed order patch routes to 'order not updated')",
                    "GET /api/data/orders answers the whole table (the door has no filter): the staleness check reads every order — fine at today's volume, a filtered read is an app change"],
}
CAPS = {
    "ORDER_INTAKE": ["receive_order=webhook:trigger", "read_team=step_team_read:http:read", "normalise=step_prepare:code:transform",
                     "persist_order=step_order_insert:http:write", "route_duplicate=step_router:router:route",
                     "answer_duplicate=step_duplicate_done:webhook:respond", "log_refused=step_refused_activity:http:write", "answer_refused=step_refused_done:webhook:respond",
                     "alert_owner=step_owner_whatsapp:pucho-whatsapp:write", "alert_kitchen=step_kitchen_whatsapp:pucho-whatsapp:write",
                     "request_call=step_bridge_call:http:write", "summarise=step_outcome:code:transform", "log_call=step_call_insert:http:write",
                     "order_calling=step_order_calling:http:write", "log_activity=step_activity_insert:http:write", "answer_done=step_done:webhook:respond"],
    "CALL_RESULT": ["receive_result=webhook:trigger", "read_team=step_team_read:http:read", "read_orders=step_order_read:http:read",
                    "call_stale=step_call_stale:http:write", "log_stale=step_stale_activity:http:write", "answer_stale=step_stale_done:webhook:respond", "check=step_check:code:transform", "route_valid=step_router:router:route",
                    "answer_invalid=step_invalid_done:webhook:respond", "order_result=step_order_result:http:write", "route_result=step_result_router:router:route",
                    "call_confirmed=step_call_confirmed:http:write", "kitchen_start=step_confirmed_whatsapp:pucho-whatsapp:write",
                    "log_confirmed=step_confirmed_activity:http:write", "answer_confirmed=step_confirmed_done:webhook:respond",
                    "call_not_confirmed=step_call_cancelled:http:write", "owner_cancelled=step_cancelled_whatsapp:pucho-whatsapp:write",
                    "log_cancelled=step_cancelled_activity:http:write", "answer_cancelled=step_cancelled_done:webhook:respond",
                    "log_unapplied=step_unapplied_activity:http:write", "answer_unapplied=step_unapplied_done:webhook:respond"],
}
COVERS = {"ORDER_INTAKE": ["R1", "R2", "R3", "R4", "R5", "R6", "R17"], "CALL_RESULT": ["R7", "R8", "R13", "R17"]}

def contract(name):
    return {"flow": name, "covers": COVERS[name], "connections": "portable", "fire_and_forget": False,
            "allow_pieces": ["http", "pucho-whatsapp", "webhook"], "allow_names": ["catch_webhook", "return_response", "send_request", "send_text_message"],
            "require_capabilities": CAPS[name], "unverified_outputs": UNVERIFIED[name],
            "note": "Stricter than build_flows' generic contract: every write, send and http call is pinned to its step (outcome=node:tool:capability)."}

SAMPLES = {
    "ORDER_INTAKE": {
        "website": {"channel": "website", "order_id": "WEB-1049", "customer_name": "Meera Iyer", "customer_phone": "98812 66540",
                    "items": [{"name": "Paneer Tikka", "qty": 1}, {"name": "Tandoori Roti", "qty": 2}], "total_amount": 330,
                    "delivery_address": "Royal Palms, Sus Road, Pune 411021"},
        "zomato": {"channel": "zomato", "order": {"id": "7781204", "customer": {"name": "Rohan Deshpande", "mobile": "+91 98220 11245", "address": "Flat 302, Sai Heights, Baner Road, Pune 411045"},
                   "items": [{"item_name": "Paneer Butter Masala", "quantity": 2}, {"name": "Butter Naan", "quantity": 4}], "order_total": "786"}},
        "swiggy": {"order": {"order_id": "SWG-55120932", "customer": {"name": "Aditya Kale", "contact_number": "9765400318"},
                   "order_items": [{"name": "Veg Thali", "quantity": 1}, {"name": "Masala Chaas", "quantity": 1}], "grand_total": 289,
                   "delivery_address": "Office 5, Baner IT Park, Pune 411045"}},
    },
    "CALL_RESULT": {
        "confirmed": {"order_id": "ORD-2026-0413", "customer_name": "Meera Iyer", "customer_phone": "+919881266540", "items_summary": "1x Paneer Tikka, 2x Tandoori Roti",
                      "confirmed": True, "transcript": "AI: Namaste Meera ji … confirm kar dein?\nCustomer: Haan, confirm hai.", "duration": 41},
        "not_confirmed": {"order_id": "ORD-2026-0413", "customer_name": "Meera Iyer", "confirmed": "false", "transcript": "Call not answered after 2 attempts.", "duration": 0},
        "invalid": {"customer_name": "Meera Iyer", "confirmed": True},
    },
}

def checklist(name):
    s = SAMPLES[name]
    common = """## Before import
- Never commit a real token: `SET_IN_STUDIO_INBOUND_TOKEN` stays a placeholder in `workflows/`. This flow is not in os.yaml's `flows:`, so
  `build_deploy.py` does **not** fill it — paste the values below in Studio's constants step after import.

## Studio-side values to set (step `step_constants`)
| constant | set to |
|---|---|
| `app_url` | the app's public URL, no trailing slash (Settings › App URL) |
| `inbound_token` | the app's INBOUND_TOKEN (same value as the app's env / Settings) |
| `company_name` | the restaurant's name (not used in the texts today; kept for the house shape) |
| `whatsapp_account_id` | the pucho-whatsapp sending account — pick it in each WhatsApp step's **Account** dropdown, then copy the value here (ƒ rule: the dropdown keeps a reference) |
"""
    if name == "ORDER_INTAKE":
        extra = """| `sarvam_bridge_url` | the bridge's full endpoint, e.g. `https://<bridge>/api/sarvam/initiate-call` |
| `sarvam_bridge_token` | the bridge's Bearer token (the n8n used a Header Auth credential) — never commit it |
| `callback_url` | CALL_RESULT's webhook URL **+ `/sync`** (import CALL_RESULT first, publish it, copy its URL) |
| `call_language` | `hi-IN` (the n8n's value) — `en-IN` / `mr-IN` are the other values the calls table accepts |

## Steps
1. Import `ORDER_INTAKE.json`. Open each WhatsApp step (`step_owner_whatsapp`, `step_kitchen_whatsapp`): pick the account; re-check `to` and `message` (Studio can blank boxes when a dropdown changes).
2. Set the constants above. **Publish.**
3. Point every channel at the one webhook URL. Channel = `body.channel` (`website` / `zomato` / `swiggy`) or `?channel=` on the URL; without either the payload shape decides (Swiggy: `order_items` / `grand_total`; Zomato: a nested `order`; else Website).
4. In the app's **Team** page: one active **Owner** and one active **Kitchen** member with *Gets new-order alerts = Yes* and a WhatsApp number — the flow never has numbers typed into it. Without them the alert is not sent and the activity row says why (Level Error).
5. Self-check: `step_prepare` and `step_outcome` start with `// @ts-nocheck`; the code after `// end lib` is under 15 lines.

## Behaviour to expect
- A retry of the same order (same Channel + Channel_Order_Ref) is a 409 from the app → Return `{ok: true, duplicate: true}`; nothing re-sent, no new call.
- A missing channel order id is generated (`WEB-` / `ZOM-` / `SWG-` + timestamp) as the n8n did — such an order cannot be de-duplicated on a retry.
- The bridge gets **our** Order_ID (`ORD-2026-nnnn`) as `order_id`; the call row is `CALL-<Order_ID>` so CALL_RESULT can update it without a table read.
- A failed WhatsApp or bridge call does not stop the flow: the activity row is Level Error and names the step; when the bridge failed the order stays New and the call row says Failed (confirm by hand from the Orders page).

## Test payloads (POST to the webhook URL + `/sync`, JSON)
"""
    else:
        extra = """
## Steps
1. Import `CALL_RESULT.json`. Open each WhatsApp step (`step_confirmed_whatsapp`, `step_cancelled_whatsapp`): pick the account; re-check `to` and `message`.
2. Set the constants above. **Publish.** Copy the webhook URL, add `/sync`, and paste it into ORDER_INTAKE's `callback_url` constant.
3. Give the Sarvam bridge the contract: POST JSON `{order_id, confirmed, transcript?, duration?}` where `order_id` is the `order_id` ORDER_INTAKE sent it (our Order_ID) and `confirmed` is `true`/`false` (or `"true"`/`"yes"`/`"false"`/`"no"`).
4. Self-check: `step_check`, `step_confirmed_note`, `step_cancelled_note` start with `// @ts-nocheck`.

## Behaviour to expect
- No order_id, or `confirmed` neither true nor false → 400 `{ok: false, error}`; nothing is written or sent (a malformed callback never cancels an order).
- The order is updated first; only when the app accepted the move is the kitchen (confirmed) or owner (not confirmed) told. An unknown Order_ID or a stage the order cannot move from (e.g. already Ready) → 422, an Error activity row, nothing sent.
- Only an order that is **New** or **Calling** is acted on. A late or duplicate callback (the order is already Confirmed - Preparing, Ready,
  Delivered or Cancelled — e.g. the owner confirmed by hand) does not touch the order and sends nothing: the call row gets the outcome +
  transcript, an activity row says "Late call result ignored — order already <Status>" (Level Warning), and the answer is `{ok: true, outcome: "stale"}`.

## Test payloads (POST to the webhook URL + `/sync`, JSON)
"""
    body = "\n".join(f"### {k}\n```json\n{json.dumps(v, indent=2, ensure_ascii=False)}\n```\n" for k, v in s.items())
    if name == "ORDER_INTAKE": body += "\nSend the Website sample twice: the second answer is `duplicate: true`.\n"
    unv = "\n".join(f"- {u}" for u in UNVERIFIED[name])
    return f"# {name} — Studio checklist (pucho-os 5.1.2 custom flow, tools/build_order_flows.py)\n\n{common}{extra}{body}\n## UNVERIFIED (not seen live)\n{unv}\n"

def walk(node, out):
    if isinstance(node, dict) and node.get("type"):
        out.append(node)
        if node.get("nextAction"): walk(node["nextAction"], out)
        for c in node.get("children") or []:
            if c: walk(c, out)
    return out

def validate(flow_path, contract_path):
    p = subprocess.run([sys.executable, os.path.join(KIT, "flow", "validate_flow.py"), flow_path, "--contract", contract_path],
                       capture_output=True, text=True, encoding="utf-8", env={**os.environ, "PYTHONUTF8": "1"})
    return p.returncode, p.stdout.strip().splitlines()[-1] if p.stdout.strip() else p.stderr.strip()

def mutation(fl, contract_path, victim):
    """Remove one required step (relink its parent to its child) → the contract gate must FAIL."""
    m = copy.deepcopy(fl)
    for n in walk(m["template"]["trigger"], []):
        nx = n.get("nextAction")
        if nx and nx.get("name") == victim: n["nextAction"] = nx.get("nextAction"); break
    else: raise SystemExit(f"mutation: {victim} not found")
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, "mutant.json"); json.dump(m, open(p, "w", encoding="utf-8"))
        return validate(p, contract_path)

def main():
    failed = False
    for name, build, victim in (("ORDER_INTAKE", order_intake, "step_bridge_call"), ("CALL_RESULT", call_result, "step_order_result")):
        d = os.path.join(WF, name); fl = build()
        fp = save(fl, os.path.join(d, f"{name}.json"))
        cp = os.path.join(d, f"{name}.contract.json")
        with open(cp, "w", encoding="utf-8", newline="\n") as fh: json.dump(contract(name), fh, indent=2, ensure_ascii=False); fh.write("\n")
        with open(os.path.join(d, f"{name}.CHECKLIST.md"), "w", encoding="utf-8", newline="\n") as fh: fh.write(checklist(name))
        os.makedirs(os.path.join(d, "samples"), exist_ok=True)
        for k, v in SAMPLES[name].items():
            with open(os.path.join(d, "samples", f"{k}.json"), "w", encoding="utf-8", newline="\n") as fh: json.dump(v, fh, indent=2, ensure_ascii=False); fh.write("\n")
        rc, line = validate(fp, cp)
        mrc, mline = mutation(json.load(open(fp, encoding="utf-8")), cp, victim)
        print(f"{name}: validate_flow --contract → exit {rc}: {line}")
        print(f"{name}: mutation (remove {victim}) → exit {mrc}: {mline} {'(caught)' if mrc == 1 else '(NOT CAUGHT)'}")
        failed |= rc != 0 or mrc != 1
    sys.exit(1 if failed else 0)

if __name__ == "__main__": main()
