// order-flow-lib.js — the rules of the two custom flows ORDER_INTAKE and CALL_RESULT (method/ai-pipeline.md, the custom flow path).
// Plain JS, no imports, no I/O: tools/build_order_flows.py copies this file verbatim (between the lib-start and lib-end markers) into every
// CODE step that needs it, and tests/order_flows.test.mjs tests it directly. Rule zero: no AI anywhere — every mapping is code.
// The Website normaliser follows the n8n "Normalize Website Order" node; the Zomato and Swiggy field paths are the n8n's ASSUMED
// partner shapes (not verified against a live partner payload — gap G1 in os.yaml).

export const CHANNELS = ['Website', 'Zomato', 'Swiggy'];
export const REF_PREFIX = { Website: 'WEB-', Zomato: 'ZOM-', Swiggy: 'SWG-' };
export const CANCEL_REASON = 'Customer did not confirm on the call';
export const CALL_LANGUAGE = 'hi-IN';

const str = (v) => (v === undefined || v === null ? '' : String(v)).trim();
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

/** "+91 98220-11245", "09822011245", "919822011245", "9822011245" → "+919822011245"; anything else: "+<digits>" (8–15) or "". */
export function normalisePhone(raw) {
  const d = str(raw).replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
  const digits = d.replace(/^\+/, '');
  if (/^[6-9]\d{9}$/.test(digits)) return '+91' + digits;
  if (/^0[6-9]\d{9}$/.test(digits)) return '+91' + digits.slice(1);
  if (/^91[6-9]\d{9}$/.test(digits)) return '+' + digits;
  return /^\d{8,15}$/.test(digits) ? '+' + digits : '';
}

/** "₹1,234.50", "Rs 786", 459 → a number ≥ 0 (0 when not a number, as the n8n's `|| 0`). */
export function toAmount(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? raw : 0;
  const n = Number(str(raw).replace(/₹|rs\.?|inr/gi, '').replace(/,/g, '').trim());
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

/** The channel: body.channel (or body.source), else ?channel=, else the payload's shape (Zomato / Swiggy keys ASSUMED). */
export function detectChannel(body, query) {
  const b = obj(body);
  const said = str(b.channel || b.source || obj(query).channel).toLowerCase();
  const hit = CHANNELS.find((c) => said === c.toLowerCase() || said.startsWith(c.toLowerCase().slice(0, 3)));
  if (hit) return hit;
  const o = obj(b.order); const x = Object.keys(o).length ? o : b; const cu = obj(x.customer);
  if (x.order_items || x.grand_total !== undefined || cu.contact_number) return 'Swiggy';
  if (Object.keys(o).length || x.order_total !== undefined || cu.mobile) return 'Zomato';
  return 'Website';
}

const summary = (items, qtyKeys, nameKeys) => (Array.isArray(items) ? items : [])
  .map((i) => { const it = obj(i); const q = qtyKeys.map((k) => it[k]).find((v) => v) || 1; const n = nameKeys.map((k) => it[k]).find((v) => v) || 'Item'; return `${q}x ${n}`; })
  .join(', ');

/** The n8n's three Normalize Code nodes → {order_id, source, customer_name, customer_phone, items_summary, total_amount, delivery_address}. */
export function normaliseOrder(channel, body, now = Date.now()) {
  const b = obj(body);
  if (channel === 'Website') {
    return { order_id: str(b.order_id) || REF_PREFIX.Website + now, source: 'Website', customer_name: str(b.customer_name), customer_phone: str(b.customer_phone),
      items_summary: summary(b.items, ['qty', 'quantity'], ['name']), total_amount: b.total_amount || 0, delivery_address: str(b.delivery_address) };
  }
  const o = Object.keys(obj(b.order)).length ? obj(b.order) : b; const cu = obj(o.customer);
  if (channel === 'Zomato') {
    return { order_id: str(o.id || o.order_id) || REF_PREFIX.Zomato + now, source: 'Zomato', customer_name: str(cu.name), customer_phone: str(cu.phone || cu.mobile),
      items_summary: summary(o.items, ['quantity'], ['name', 'item_name']), total_amount: o.order_total || o.total || 0, delivery_address: str(o.delivery_address || cu.address) };
  }
  return { order_id: str(o.order_id || o.id) || REF_PREFIX.Swiggy + now, source: 'Swiggy', customer_name: str(cu.name), customer_phone: str(cu.phone || cu.contact_number),
    items_summary: summary(o.items || o.order_items, ['quantity'], ['name', 'item_name']), total_amount: o.total_amount || o.grand_total || 0, delivery_address: str(o.delivery_address || cu.address) };
}

/** The orders row (Title_Case columns). Order_ID is sent blank: the app numbers it (ORD-<year>-nnnn) and answers with it. */
export function orderRow(n, nowIso = new Date().toISOString()) {
  return { Order_ID: '', Placed_At: nowIso, Channel: n.source, Channel_Order_Ref: str(n.order_id).slice(0, 120), Customer_Name: n.customer_name,
    Customer_Phone: normalisePhone(n.customer_phone), Items_Summary: n.items_summary, Total_INR: toAmount(n.total_amount),
    Delivery_Address: n.delivery_address, Status: 'New', Review_Sent: 'No' };
}

/** Team rows (GET /api/data/team) → the alert recipient for a role: Active Yes, Order_Alerts Yes, a WhatsApp number. First match wins. */
export function recipient(team, role) {
  const rows = (Array.isArray(team) ? team : []).map(obj).filter((r) => str(r.Role).toLowerCase() === role.toLowerCase()
    && str(r.Active).toLowerCase() === 'yes' && str(r.Order_Alerts).toLowerCase() === 'yes' && normalisePhone(r.WhatsApp));
  return { to: rows.length ? normalisePhone(rows[0].WhatsApp) : '', name: rows.length ? str(rows[0].Name) : '', count: rows.length };
}

/** The rows of an http answer: the app answers GET / POST / PATCH with an array (POST with skip_invalid: {rows}). */
export function rowsOf(res) {
  const b = obj(res).body;
  return Array.isArray(b) ? b : Array.isArray(obj(b).rows) ? obj(b).rows : [];
}

/** Did a step that runs with "continue on failure" succeed? (pucho-whatsapp's and the bridge's failure shape is UNVERIFIED: any
 *  error / errorMessage key, success false, or a status ≥ 400 counts as failed; so does no answer at all.) */
export function stepOk(out) {
  if (out === undefined || out === null || out === '') return false;
  if (typeof out !== 'object') return true;
  const status = Number(out.status ?? out.statusCode);
  return !(out.error || out.errorMessage || out.success === false || (Number.isFinite(status) && status >= 400));
}
export function stepError(out) {
  if (stepOk(out)) return '';
  const o = obj(out); const e = o.error ?? o.errorMessage;
  const m = e && typeof e === 'object' ? (e.message || JSON.stringify(e)) : e;
  return str(m || (o.status || o.statusCode ? 'HTTP ' + (o.status || o.statusCode) : 'no answer')).slice(0, 300);
}

/** One call row per order, with an id the flows can both compute: CALL-ORD-2026-0412 is the call for ORD-2026-0412. A retry
 *  of the same call is a 409, never a second row; CALL_RESULT patches it without reading the calls table. */
export function callIdFor(orderId) { return str(orderId) ? 'CALL-' + str(orderId) : ''; }

// ── WhatsApp texts: the n8n's wording, filled from the row the app wrote (the builder writes the same text into the step's box;
// tests check the sent text equals these) ──
export function ownerNewOrderText(r) {
  return `New Order Received\nOrder ID: ${r.Order_ID} (ref ${r.Channel_Order_Ref})\nSource: ${r.Channel}\nCustomer: ${r.Customer_Name} (${r.Customer_Phone})\n`
    + `Items: ${r.Items_Summary}\nTotal: Rs ${r.Total_INR}\nAddress: ${r.Delivery_Address}\n\nCalling customer now for order confirmation.`;
}
export function kitchenNewOrderText(r) {
  return `New Order Incoming\nOrder ID: ${r.Order_ID} (ref ${r.Channel_Order_Ref})\nSource: ${r.Channel}\nItems: ${r.Items_Summary}\n\n`
    + 'Customer confirmation call in progress — wait for Start Preparing message before cooking.';
}
export function kitchenConfirmedText(r) { return `Order Confirmed — Start Preparing Now\nOrder ID: ${r.Order_ID}\nItems: ${r.Items_Summary}`; }
export function ownerNotConfirmedText(r) {
  return `Order Not Confirmed by Customer\nOrder ID: ${r.Order_ID}\nCustomer: ${r.Customer_Name}\n\nCustomer did not confirm on the call. Order marked cancelled — please review.`;
}

/** ORDER_INTAKE, after the sends and the bridge: what to write next and the one activity row that says what happened. */
export function intakeOutcome({ order, owner, kitchen, bridge, ownerTo, kitchenTo }) {
  const o = obj(order); const parts = []; let bad = 0;
  const send = (label, to, out) => { if (!to) { bad++; parts.push(`WhatsApp ${label}: not sent — no active ${label} with Order_Alerts Yes in Team`); return 'no recipient'; }
    if (stepOk(out)) { parts.push(`WhatsApp ${label}: sent`); return 'sent'; } bad++; parts.push(`WhatsApp ${label}: failed (${stepError(out)})`); return 'failed'; };
  const wa_owner = send('owner', ownerTo, owner); const wa_kitchen = send('kitchen', kitchenTo, kitchen);
  const bridgeOk = stepOk(bridge); if (!bridgeOk) bad++;
  parts.push(bridgeOk ? `Sarvam bridge: ${obj(bridge).status || 'ok'}` : `Sarvam bridge: failed (${stepError(bridge)})`);
  const ch = str(o.Channel) || 'channel';
  const event = bad === 0 ? `New ${ch} order — owner and kitchen alerted, confirmation call requested`
    : !bridgeOk ? `New ${ch} order logged — confirmation call NOT requested; confirm by hand` : `New ${ch} order — call requested, but an alert failed`;
  return { Call_ID: callIdFor(o.Order_ID), call_outcome: bridgeOk ? 'Requested' : 'Failed', order_status: bridgeOk ? 'Calling' : 'New',
    wa_owner, wa_kitchen, bridge: bridgeOk ? 'requested' : 'failed', Event: event, Detail: parts.join(' · '), Level: bad ? 'Error' : 'Info', At: new Date().toISOString() };
}

/** "true" / "yes" / 1 → true · "false" / "no" / 0 → false · anything else → null (refused: a malformed callback never cancels an order). */
export function toConfirmed(v) {
  if (v === true || v === false) return v;
  const s = str(v).toLowerCase();
  if (['true', 'yes', 'y', '1', 'confirmed'].includes(s)) return true;
  if (['false', 'no', 'n', '0', 'not confirmed'].includes(s)) return false;
  return null;
}

/** The order stages a call result may still move: only an order waiting on its confirmation call. */
export const CALLABLE = ['New', 'Calling'];

/** CALL_RESULT input check: {order_id (OUR Order_ID), confirmed, transcript?, duration?} → the writes, or valid false + error.
 *  `orders` (GET /api/data/orders rows) decides staleness: an order found in any stage but New / Calling is `input: 'stale'` — a
 *  late or duplicate callback that must not patch the order or send anything. An order not found stays 'valid' (the patch 404s). */
export function callResult(body, team, nowIso = new Date().toISOString(), orders = []) {
  const b = obj(body); const orderId = str(b.order_id || b.Order_ID); const confirmed = toConfirmed(b.confirmed);
  const error = !orderId ? 'order_id is required' : !/^[A-Za-z0-9][A-Za-z0-9/_-]{0,59}$/.test(orderId) ? 'order_id is not an order id'
    : confirmed === null ? 'confirmed must be true or false' : '';
  const dur = Number(b.duration ?? b.duration_sec ?? b.Duration_Sec);
  const current = (Array.isArray(orders) ? orders : []).map(obj).find((o) => str(o.Order_ID) === orderId);
  const currentStatus = current ? str(current.Status) : '';
  const stale = !error && !!current && !CALLABLE.includes(currentStatus);
  return { valid: !error, error, input: error ? 'invalid' : stale ? 'stale' : 'valid', current_status: currentStatus,
    stale_event: `Late call result ignored — order already ${currentStatus}`,
    stale_detail: `The bridge reported confirmed: ${confirmed} for ${orderId}, but the order is ${currentStatus} — order not changed, nothing sent; call row updated.`, order_id: orderId, Call_ID: callIdFor(orderId), outcome: confirmed ? 'Confirmed' : 'Not Confirmed',
    Status: confirmed ? 'Confirmed - Preparing' : 'Cancelled - Not Confirmed', Confirmed_At: confirmed ? nowIso : '', Cancel_Reason: confirmed ? '' : CANCEL_REASON,
    Transcript: str(b.transcript).slice(0, 20000), Duration_Sec: Number.isFinite(dur) && dur >= 0 ? Math.round(dur) : '', Completed_At: nowIso,
    kitchen_to: recipient(team, 'Kitchen').to, owner_to: recipient(team, 'Owner').to,
    unapplied: `The call result (confirmed: ${confirmed}) could not be applied to order ${orderId || '?'} — unknown Order_ID, or the order is in a stage it cannot move from. Nothing was sent.` };
}

/** CALL_RESULT, after the WhatsApp: the activity row. */
export function callResultActivity({ confirmed, to, send, call }) {
  const who = confirmed ? 'kitchen' : 'owner';
  const sent = !to ? `WhatsApp ${who}: not sent — no active ${who} with Order_Alerts Yes in Team` : stepOk(send) ? `WhatsApp ${who}: sent` : `WhatsApp ${who}: failed (${stepError(send)})`;
  const callNote = rowsOf(call).length ? 'call row updated' : `call row not updated (${stepError(call) || 'no row'})`;
  const failed = !to || !stepOk(send);
  return { Event: confirmed ? 'Customer confirmed — kitchen told to start preparing' : 'Customer did not confirm — order cancelled, owner alerted',
    Detail: `${sent} · ${callNote}`, Level: failed ? 'Error' : confirmed ? 'Info' : 'Warning', At: new Date().toISOString(), whatsapp: failed ? 'failed' : 'sent' };
}
