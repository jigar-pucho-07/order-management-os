// order-flow-lib.js — the rules of the three custom flows ORDER_INTAKE, CALL_RESULT and DELIVERY (method/ai-pipeline.md, the custom flow path).
// Plain JS, no imports, no I/O: tools/build_order_flows.py copies this file verbatim (between the lib-start and lib-end markers) into every
// CODE step that needs it, and tests/order_flows.test.mjs tests it directly. Rule zero: every mapping is code (the only AI is the Pucho AI Calling Agent the flow asks to phone the customer).
// Failure model (new Pucho Studio, 30 Nov 2026): no step runs with "continue on failure" (the new Studio draws it as a Success /
// Failure split with an EMPTY Failure side that ends the run). Every http step uses failureMode 'continue_all' instead: every answer,
// 4xx / 5xx included, is the step's output {status, headers, body} — stepOk / rowsOf below read that shape (2xx = success).
// The Website normaliser follows the n8n "Normalize Website Order" node; the Zomato and Swiggy field paths are the n8n's ASSUMED
// partner shapes (not verified against a live partner payload — gap G1 in os.yaml).

// Telegram (owner-approved 1 Dec 2026): TELEGRAM_ORDER collects the order in a Telegram chat and HANDS IT OFF to this flow, so the
// order is saved, numbered, de-duplicated, called (the customer tapped Confirm AND is called) and group-alerted ONCE, here — exactly
// like Website / Zomato / Swiggy. Its body is {customer_name, customer_phone (already 91XXXXXXXXXX), items_summary (a string
// "2x Paneer Butter Masala, 4x Butter Naan", built by the bot), total_amount (a number), delivery_address, telegram_chat_id, order_id}.
export const CHANNELS = ['Website', 'Zomato', 'Swiggy', 'Telegram'];
export const REF_PREFIX = { Website: 'WEB-', Zomato: 'ZOM-', Swiggy: 'SWG-', Telegram: 'TG-' };
export const CANCEL_REASON = 'Customer did not confirm on the call';
export const CALL_LANGUAGE = 'hi-IN';

const str = (v) => (v === undefined || v === null ? '' : String(v)).trim();
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

// ── security round 1 (docs/security-audit.md SA-01, SA-02, SA-06, SA-12) ──
/** Caps on caller text (SA-06): a message line or an order cell never carries more than this. More than `items` lines, or a body
 *  over `body` characters, is refused. */
export const LIMITS = { name: 80, item: 60, items: 30, address: 200, ref: 60, body: 16384 };
/** Only an Indian mobile number is called (SA-01): +91 / 91 / nothing, then 10 digits starting 6-9. */
export const INDIAN_MOBILE = /^(\+?91)?[6-9]\d{9}$/;
/** Caller text -> one line: control characters, newlines and the Unicode line / paragraph separators become one space; capped. */
export function clean(v, max) {
  return str(v).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);
}
/** Compare a presented secret with the expected one without stopping at the first different character (constant-time-ish). */
export function safeEqual(given, expected) {
  const a = String(given ?? ''), b = String(expected ?? '');
  let d = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) d |= (a.charCodeAt(i) || 0) ^ b.charCodeAt(i);
  return d === 0 && b.length > 0;
}
/** A key or secret counts only when someone set it: a SET_IN_STUDIO_* placeholder or anything under 16 characters is CLOSED. */
export function configured(secret) { const v = str(secret); return v.length >= 16 && !/^SET_IN_STUDIO/i.test(v); }
const headerOf = (h, name) => { const o = obj(h); const k = Object.keys(o).find((x) => x.toLowerCase() === name); return k ? str(o[k]) : ''; };

/** SHA-256 and HMAC-SHA256 in plain JS (FIPS 180-4, RFC 2104): Studio's CODE step has no `node:crypto` import (packageJson is {}),
 *  so the callback token is computed here; tests/order_flows.test.mjs checks both against node:crypto. Input: a string (UTF-8). */
const utf8 = (s) => {
  const out = [];
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
};
const SHA_K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
function sha256Bytes(bytes) {
  const m = bytes.slice(); const bits = bytes.length * 8;
  m.push(0x80); while (m.length % 64 !== 56) m.push(0);
  for (let i = 7; i >= 0; i--) m.push(Math.floor(bits / 2 ** (8 * i)) & 0xff);
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const rotr = (x, n) => (x >>> n) | (x << (32 - n)); const W = new Array(64);
  for (let o = 0; o < m.length; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = ((m[o + 4 * i] << 24) | (m[o + 4 * i + 1] << 16) | (m[o + 4 * i + 2] << 8) | m[o + 4 * i + 3]) | 0;
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3); const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + SHA_K[i] + W[i]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  const out = []; for (const x of H) out.push((x >>> 24) & 0xff, (x >>> 16) & 0xff, (x >>> 8) & 0xff, x & 0xff); return out;
}
const hex = (bytes) => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
export function sha256Hex(message) { return hex(sha256Bytes(utf8(message))); }
export function hmacSha256Hex(key, message) {
  let k = utf8(key); if (k.length > 64) k = sha256Bytes(k);
  while (k.length < 64) k.push(0);
  const inner = sha256Bytes(k.map((b) => b ^ 0x36).concat(utf8(message)));
  return hex(sha256Bytes(k.map((b) => b ^ 0x5c).concat(inner)));
}
/** SA-02: the per-order callback token. Over Channel|Channel_Order_Ref - unique per order (the app's unique_together) and known
 *  before the app numbers the order, so ORDER_INTAKE needs no extra step between the insert and the voiceCall (<= 14 steps). */
export function callbackToken(secret, channel, ref) { return hmacSha256Hex(str(secret), `${str(channel)}|${str(ref)}`); }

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
  .map((i) => { const it = obj(i); const q = clean(qtyKeys.map((k) => it[k]).find((v) => v) || 1, 6); const n = clean(nameKeys.map((k) => it[k]).find((v) => v) || 'Item', LIMITS.item) || 'Item'; return `${q}x ${n}`; })
  .join(', ');
/** The raw item lines of a channel's payload (counted by prepareIntake: none, or more than LIMITS.items, is refused). */
export function itemsOf(channel, body) {
  const b = obj(body); if (channel === 'Website') return Array.isArray(b.items) ? b.items : [];
  // Telegram hands over a ready-made items_summary string ("2x A, 3x B"), not an array: count its comma-separated lines.
  if (channel === 'Telegram') return str(b.items_summary) ? str(b.items_summary).split(',').map((s) => s.trim()).filter(Boolean) : [];
  const o = Object.keys(obj(b.order)).length ? obj(b.order) : b; const it = channel === 'Zomato' ? o.items : (o.items || o.order_items);
  return Array.isArray(it) ? it : [];
}
/** The channel's own order id as sent ('' when missing - a Zomato / Swiggy order without one is refused: SA-12). Website and Telegram
 *  read a top-level order_id (TELEGRAM_ORDER sends TG-<chat>-<update>, its own idempotency key); a missing one is generated downstream. */
export function channelRef(channel, body) {
  const b = obj(body); if (channel === 'Website' || channel === 'Telegram') return clean(b.order_id, LIMITS.ref);
  const o = Object.keys(obj(b.order)).length ? obj(b.order) : b;
  return clean(channel === 'Zomato' ? (o.id || o.order_id) : (o.order_id || o.id), LIMITS.ref);
}

/** The n8n's three Normalize Code nodes → {order_id, source, customer_name, customer_phone, items_summary, total_amount, delivery_address}. */
export function normaliseOrder(channel, body, now = Date.now()) {
  const b = obj(body);
  if (channel === 'Website') {
    return { order_id: clean(b.order_id, LIMITS.ref) || REF_PREFIX.Website + now, source: 'Website', customer_name: clean(b.customer_name, LIMITS.name), customer_phone: clean(b.customer_phone, 40),
      items_summary: summary(b.items, ['qty', 'quantity'], ['name']), total_amount: b.total_amount || 0, delivery_address: clean(b.delivery_address, LIMITS.address) };
  }
  if (channel === 'Telegram') {
    // the bot already built items_summary + total from the menu; read them straight through (cleaned to one line), and carry the chat id.
    return { order_id: clean(b.order_id, LIMITS.ref) || REF_PREFIX.Telegram + now, source: 'Telegram', customer_name: clean(b.customer_name, LIMITS.name), customer_phone: clean(b.customer_phone, 40),
      items_summary: clean(b.items_summary, 2000), total_amount: b.total_amount || 0, delivery_address: clean(b.delivery_address, LIMITS.address), telegram_chat_id: clean(b.telegram_chat_id, 40) };
  }
  const o = Object.keys(obj(b.order)).length ? obj(b.order) : b; const cu = obj(o.customer);
  if (channel === 'Zomato') {
    return { order_id: clean(o.id || o.order_id, LIMITS.ref) || REF_PREFIX.Zomato + now, source: 'Zomato', customer_name: clean(cu.name, LIMITS.name), customer_phone: clean(cu.phone || cu.mobile, 40),
      items_summary: summary(o.items, ['quantity'], ['name', 'item_name']), total_amount: o.order_total || o.total || 0, delivery_address: clean(o.delivery_address || cu.address, LIMITS.address) };
  }
  return { order_id: clean(o.order_id || o.id, LIMITS.ref) || REF_PREFIX.Swiggy + now, source: 'Swiggy', customer_name: clean(cu.name, LIMITS.name), customer_phone: clean(cu.phone || cu.contact_number, 40),
    items_summary: summary(o.items || o.order_items, ['quantity'], ['name', 'item_name']), total_amount: o.total_amount || o.grand_total || 0, delivery_address: clean(o.delivery_address || cu.address, LIMITS.address) };
}

/** The orders row (Title_Case columns). Order_ID is sent blank: the app numbers it (ORD-<year>-nnnn) and answers with it. */
export function orderRow(n, nowIso = new Date().toISOString()) {
  return { Order_ID: '', Placed_At: nowIso, Channel: n.source, Channel_Order_Ref: clean(n.order_id, LIMITS.ref), Customer_Name: clean(n.customer_name, LIMITS.name),
    Customer_Phone: normalisePhone(n.customer_phone), Items_Summary: n.items_summary, Total_INR: toAmount(n.total_amount),
    Delivery_Address: clean(n.delivery_address, LIMITS.address), Status: 'New', Review_Sent: 'No' };
}

// Telegram_Chat_ID rides on every prepare output (the order insert sends one column set for all channels): '' for Website / Zomato /
// Swiggy (inert — a blank Telegram-only column), the chat id for a Telegram order. The other channels' insert is unchanged in effect.
const BLANK_ORDER = { Order_ID: '', Placed_At: '', Channel: '', Channel_Order_Ref: '', Customer_Name: '', Customer_Phone: '', Items_Summary: '', Total_INR: 0,
  Delivery_Address: '', Status: '', Review_Sent: '', Telegram_Chat_ID: '' };
/** ORDER_INTAKE step_prepare. The channel's shared key is checked FIRST (header X-Order-Key or body.key, against constants
 *  intake_keys.<channel>; a placeholder key is closed): on a mismatch it returns at once - verdict 'unauthorised', every field blank and
 *  NO inbound token, so the order insert reaches the app without a token (403, nothing written) and the router answers 401. Then the
 *  order must be small, have a phone and items, and (Zomato / Swiggy) the channel's order id - else verdict 'invalid' (400, nothing
 *  written). The two Telegram group chats come from the flow constants (both or none: `alerts`). Only an Indian mobile is called, and
 *  only when the callback secret is set: otherwise `callable` is 'no' and `call_note` says why. `callback` is the CALL_RESULT URL
 *  signed for this order (SA-02) - the AI Calling Agent's callback_webhook. */
export function prepareIntake({ body, query, headers, keys, token, ownerChat, kitchenChat, callbackUrl, callbackSecret, now = Date.now() }) {
  const channel = detectChannel(body, query);
  const expected = str(obj(keys)[channel.toLowerCase()]); const given = headerOf(headers, 'x-order-key') || str(obj(body).key);
  const out = (verdict, error, row = {}, extra = {}) => ({ verdict, error, ...BLANK_ORDER, ...row, inbound_token: verdict === 'ok' ? str(token) : '',
    owner_chat: '', kitchen_chat: '', alerts: 'no', alert_note: '', summary: '', callable: 'no', call_note: '', callback: '', ...extra });
  if (!configured(expected) || !safeEqual(given, expected)) return out('unauthorised', 'unauthorised');
  let size = Infinity; try { size = JSON.stringify(body ?? {}).length; } catch { /* unserialisable: refused */ }
  if (size > LIMITS.body) return out('invalid', `order body too large (over ${LIMITS.body} characters)`);
  const norm = normaliseOrder(channel, body, now); const row = orderRow(norm, new Date(now).toISOString()); const count = itemsOf(channel, body).length;
  // Website and Telegram generate an order id when none is sent; Zomato / Swiggy must carry theirs (SA-12).
  const error = !row.Customer_Phone ? 'customer phone is required' : !count ? 'items are required' : count > LIMITS.items ? `more than ${LIMITS.items} items`
    : !['Website', 'Telegram'].includes(channel) && !channelRef(channel, body) ? `the ${channel} order id is required` : '';
  if (error) return out('invalid', error);
  const call_note = !INDIAN_MOBILE.test(row.Customer_Phone) ? 'the phone is not an Indian mobile number'
    : !configured(callbackSecret) ? 'callback_secret is not set in the flow constants' : '';
  const base = str(callbackUrl);
  const callback = `${base}${base.includes('?') ? '&' : '?'}ch=${encodeURIComponent(row.Channel)}&ref=${encodeURIComponent(row.Channel_Order_Ref)}&t=${callbackToken(callbackSecret, row.Channel, row.Channel_Order_Ref)}`;
  const summaryText = `${row.Channel} ${row.Channel_Order_Ref} · ${row.Customer_Name || 'no name'} · ${row.Customer_Phone} · Rs ${row.Total_INR}`;
  return out('ok', '', row, { ...alertChats(ownerChat, kitchenChat), summary: summaryText, callable: call_note ? 'no' : 'yes', call_note, callback: call_note ? '' : callback,
    Telegram_Chat_ID: clean(norm.telegram_chat_id, 40) });
}

/** A Telegram chat id counts only when someone set it: not empty and not a SET_IN_STUDIO_* placeholder. */
export function chatSet(v) { const s = str(v); return !!s && !/^SET_IN_STUDIO/i.test(s); }
/** The two alert group chats (flow constants telegram_owner_chat_id / telegram_kitchen_chat_id). Both or none (owner decision): one
 *  missing means no alert at all, and `alert_note` names the missing constant(s) for the Warning activity row. */
export function alertChats(owner, kitchen) {
  const missing = [chatSet(kitchen) ? '' : 'telegram_kitchen_chat_id', chatSet(owner) ? '' : 'telegram_owner_chat_id'].filter(Boolean);
  return { owner_chat: chatSet(owner) ? str(owner) : '', kitchen_chat: chatSet(kitchen) ? str(kitchen) : '', alerts: missing.length ? 'no' : 'yes',
    alert_note: missing.length ? `${missing.join(' / ')} not set in the flow constants` : '' };
}

const hasStatus = (o) => !!o && typeof o === 'object' && ('status' in o || 'statusCode' in o);
const is2xx = (o) => { const n = Number(o.status ?? o.statusCode); return Number.isFinite(n) && n >= 200 && n < 300; };
/** The rows of an http answer {status, headers, body} (failureMode continue_all): the app answers GET / POST / PATCH with an array
 *  (POST with skip_invalid: {rows}). A non-2xx answer has NO rows - its body is an error, never data (a failed
 *  orders read = order unknown). */
export function rowsOf(res) {
  if (hasStatus(res) && !is2xx(res)) return [];
  const b = obj(res).body;
  return Array.isArray(b) ? b : Array.isArray(obj(b).rows) ? obj(b).rows : [];
}

/** Did a step succeed? An http answer (continue_all) succeeded when its status is 2xx; a piece output without a status (a piece answer)
 *  succeeded unless it carries error / errorMessage / success false. No answer at all is a failure. */
export function stepOk(out) {
  if (out === undefined || out === null || out === '') return false;
  if (typeof out !== 'object') return true;
  if (out.error || out.errorMessage || out.success === false) return false;
  return hasStatus(out) ? is2xx(out) : true;
}
/** Why a step failed, in one short line: "HTTP 400: Status: cannot move from New to Delivered" ('' when it succeeded). */
export function stepError(out) {
  if (stepOk(out)) return '';
  const o = obj(out); const e = o.error ?? o.errorMessage;
  if (e) return str(typeof e === 'object' ? (e.message || JSON.stringify(e)) : e).slice(0, 300);
  if (!hasStatus(o)) return 'no answer';
  const b = o.body; const bo = obj(b);
  const why = Object.keys(obj(bo.errors)).length ? Object.entries(bo.errors).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join(' · ')
    : str(bo.error || bo.message || (typeof b === 'string' ? b : ''));
  return clean(`HTTP ${o.status ?? o.statusCode}${why ? ': ' + why : ''}`, 300);
}

/** One call row per order, with an id the flows can both compute: CALL-ORD-2026-0412 is the call for ORD-2026-0412. A retry
 *  of the same call is a 409, never a second row; CALL_RESULT patches it without reading the calls table. */
export function callIdFor(orderId) { return str(orderId) ? 'CALL-' + str(orderId) : ''; }

// ── Telegram texts (format HTML): the n8n's wording, filled from the row the app wrote. EVERY record value goes through esc() - a
// customer name or item line can never add markup (<a>, <b> …) to the message. Built here, in CODE; the step's message box only
// references the result. ──
/** HTML-escape for Telegram's HTML parse mode: & < > (quotes are safe outside attributes). */
export function esc(v) { return str(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
export function ownerNewOrderText(r) {
  return `<b>New Order Received</b>\nOrder ID: ${esc(r.Order_ID)} (ref ${esc(r.Channel_Order_Ref)})\nSource: ${esc(r.Channel)}\nCustomer: ${esc(r.Customer_Name)} (${esc(r.Customer_Phone)})\n`
    + `Items: ${esc(r.Items_Summary)}\nTotal: Rs ${esc(r.Total_INR)}\nAddress: ${esc(r.Delivery_Address)}\n\nCalling customer now for order confirmation.`;
}
export function kitchenNewOrderText(r) {
  return `<b>New Order Incoming</b>\nOrder ID: ${esc(r.Order_ID)} (ref ${esc(r.Channel_Order_Ref)})\nSource: ${esc(r.Channel)}\nItems: ${esc(r.Items_Summary)}\n\n`
    + 'Customer confirmation call in progress — wait for Start Preparing message before cooking.';
}
export function kitchenConfirmedText(r) { return `<b>Order Confirmed — Start Preparing Now</b>\nOrder ID: ${esc(r.Order_ID)}\nItems: ${esc(r.Items_Summary)}`; }
export function ownerNotConfirmedText(r) {
  return `<b>Order Not Confirmed by Customer</b>\nOrder ID: ${esc(r.Order_ID)}\nCustomer: ${esc(r.Customer_Name)}\n\nCustomer did not confirm on the call. Order marked cancelled — please review.`;
}
/** DELIVERY: the owner group's note (Telegram cannot reach a customer by phone, so the owner asks for the review). */
export function deliveryNoteText({ Order_ID, Delivered_By, Customer_Name, phone, review_link }) {
  return `Order ${esc(Order_ID)} delivered by ${esc(Delivered_By)} — please ask ${esc(Customer_Name)} (${esc(phone)}) for a review: ${esc(review_link)}`;
}

/** The request id the AI Calling Agent answered with (UNVERIFIED path apiResponse.data.requestId) - recorded, never depended on. */
export function requestIdOf(call) { return str(obj(obj(obj(call).apiResponse).data).requestId); }
/** ORDER_INTAKE, after the voiceCall (or with no call) and BEFORE the Telegram sends: what to write next, the one activity row that
 *  says what happened, and the two HTML texts. voiceCall has no failure-as-data option: a failed call ends the run BEFORE this step (the
 *  order stays New, nothing else written); an answer that still carries error / success false counts as Failed. The sends are the
 *  flow's last steps, so the activity says "Telegram alerts follow". */
export function intakeOutcome({ order, call, skip = '', alerts = 'yes', alertNote = '' }) {
  const o = obj(order); const ch = str(o.Channel) || 'channel'; const parts = []; const alertsOn = str(alerts) === 'yes';
  let res;
  if (str(skip)) {   // SA-01: no call was asked for (not an Indian mobile / no callback secret) - the order waits for a manual confirm
    parts.push(`AI call: not requested - ${str(skip)}`);
    res = { call_outcome: 'Failed', order_status: 'New', call: 'not requested', Level: 'Warning',
      Event: `New ${ch} order logged - no confirmation call (${str(skip)}); confirm by hand` };
  } else {
    const ok = stepOk(call); const rid = requestIdOf(call);
    parts.push(ok ? `AI call requested${rid ? ` (request id ${rid})` : ''}` : `AI call failed (${stepError(call)})`);
    res = { call_outcome: ok ? 'Requested' : 'Failed', order_status: ok ? 'Calling' : 'New', call: ok ? 'requested' : 'failed', Level: ok ? 'Info' : 'Error',
      Event: ok ? `New ${ch} order — confirmation call requested` : `New ${ch} order logged — confirmation call NOT requested; confirm by hand` };
  }
  parts.push(alertsOn ? 'Telegram alerts follow (kitchen, then owner)' : `Telegram alerts not sent — ${str(alertNote) || 'no chat ids'}`);
  if (!alertsOn && res.Level === 'Info') res.Level = 'Warning';
  return { Call_ID: callIdFor(o.Order_ID), ...res, telegram: alertsOn ? 'sent' : 'not sent', Detail: parts.join(' · '), At: new Date().toISOString(),
    kitchen_html: kitchenNewOrderText(o), owner_html: ownerNewOrderText(o) };
}


/** "true" / "yes" / 1 → true · "false" / "no" / 0 → false · anything else → null (refused: a malformed callback never cancels an order). */
export function toConfirmed(v) {
  if (v === true || v === false) return v;
  const s = str(v).toLowerCase();
  if (['true', 'yes', 'y', '1', 'confirmed'].includes(s)) return true;
  if (['false', 'no', 'n', '0', 'not confirmed'].includes(s)) return false;
  return null;
}

/** CALL_RESULT step_verify (SA-02), before any read: the callback URL ORDER_INTAKE gave the AI Calling Agent (callback_webhook) carries ?ch=&ref=&t= with
 *  t = callbackToken(callback_secret, ch, ref). Wrong, missing or unconfigured -> verdict 'unauthorised' and NO inbound token, so the
 *  orders read reaches the app without one (403, nothing read) and the router answers 401. */
export function verifyCallback({ query, headers, secret, token }) {
  const q = obj(query); const ch = clean(q.ch, 20); const ref = clean(q.ref, LIMITS.ref); const t = (str(q.t) || headerOf(headers, 'x-callback-token')).toLowerCase();
  const ok = configured(secret) && !!ch && !!ref && safeEqual(t, callbackToken(secret, ch, ref));
  return { verdict: ok ? 'ok' : 'unauthorised', inbound_token: ok ? str(token) : '', ch: ok ? ch : '', ref: ok ? ref : '' };
}

/** The order stages a call result may still move: only an order waiting on its confirmation call. */
export const CALLABLE = ['New', 'Calling'];

/** CALL_RESULT input check: {order_id (OUR Order_ID), confirmed, transcript?, duration?} → the writes, or valid false + error.
 *  `chats` = {owner, kitchen}: the Telegram group chat ids (flow constants). `orders` (GET /api/data/orders rows) decides staleness: an
 *  order found in any stage but New / Calling is `input: 'stale'` — a late or duplicate callback that must not patch the order or send.
 *  SA-20 fail closed: an order NOT found in the read (unknown Order_ID, or the read errored / timed out, so no rows) is
 *  `input: 'unknown'` — never patched, nothing sent; the verified token is bound only to an order that was found and matches ch / ref. */
export function callResult(body, chats = {}, nowIso = new Date().toISOString(), orders = [], auth = undefined) {
  const b = obj(body); const orderId = str(b.order_id || b.Order_ID); const confirmed = toConfirmed(b.confirmed);
  const error = !orderId ? 'order_id is required' : !/^[A-Za-z0-9][A-Za-z0-9/_-]{0,59}$/.test(orderId) ? 'order_id is not an order id'
    : confirmed === null ? 'confirmed must be true or false' : '';
  const dur = Number(b.duration ?? b.duration_sec ?? b.Duration_Sec);
  const current = (Array.isArray(orders) ? orders : []).map(obj).find((o) => str(o.Order_ID) === orderId);
  const currentStatus = current ? str(current.Status) : '';
  // SA-02: `auth` is step_verify's answer. Unverified -> unauthorised; a token for another order (its Channel / ref differ) -> unauthorised.
  const a = obj(auth);
  const unverified = auth !== undefined && a.verdict !== 'ok';
  const unknown = !unverified && !error && !current;
  const denied = unverified || (auth !== undefined && !unknown && !error && (str(current.Channel) !== str(a.ch) || str(current.Channel_Order_Ref) !== str(a.ref)));
  const stale = !error && !!current && !CALLABLE.includes(currentStatus);
  // the activity row is written BEFORE the Telegram (the send is the last step), so its text is decided here
  const c = obj(chats); const who = confirmed ? 'kitchen' : 'owner'; const chat = confirmed ? c.kitchen : c.owner;
  const alert_to = chatSet(chat) ? str(chat) : '';
  const alert_html = current ? (confirmed ? kitchenConfirmedText(current) : ownerNotConfirmedText(current)) : '';
  const act_event = confirmed ? (alert_to ? 'Customer confirmed — kitchen told to start preparing' : 'Customer confirmed — kitchen NOT alerted (no chat id)')
    : (alert_to ? 'Customer did not confirm — order cancelled, owner alerted' : 'Customer did not confirm — order cancelled, owner NOT alerted (no chat id)');
  const act_detail = alert_to ? `Telegram ${who} follows` : `Telegram ${who}: not sent — telegram_${who}_chat_id not set in the flow constants`;
  return { valid: !error && !denied && !unknown, error: error || (unknown ? 'unknown order' : ''),
    input: denied ? 'unauthorised' : error ? 'invalid' : unknown ? 'unknown' : stale ? 'stale' : 'valid', current_status: currentStatus,
    unknown_detail: `The call result (confirmed: ${confirmed}) names order ${orderId}, which the orders read did not return (unknown Order_ID, or the read failed) — order not changed, call row not changed, nothing sent.`,
    stale_event: `Late call result ignored — order already ${currentStatus}`,
    stale_detail: `The AI Calling Agent reported confirmed: ${confirmed} for ${orderId}, but the order is ${currentStatus} — order not changed, nothing sent; call row updated.`, order_id: orderId, Call_ID: callIdFor(orderId), outcome: confirmed ? 'Confirmed' : 'Not Confirmed',
    Status: confirmed ? 'Confirmed - Preparing' : 'Cancelled - Not Confirmed', Confirmed_At: confirmed ? nowIso : '', Cancel_Reason: confirmed ? '' : CANCEL_REASON,
    Transcript: str(b.transcript).slice(0, 20000), Duration_Sec: Number.isFinite(dur) && dur >= 0 ? Math.round(dur) : '', Completed_At: nowIso,
    alert_to, alert_html, act_event, act_detail, act_level: !alert_to ? 'Error' : confirmed ? 'Info' : 'Warning',
    unapplied: `The call result (confirmed: ${confirmed}) could not be applied to order ${orderId || '?'} — the app refused the order update. Nothing was sent; the call row was not changed.` };
}

// ── DELIVERY (called by the app: Mark ready / Mark delivered; payload {action, Order_ID, To?, Delivered_By?} + app_url, inbound_token,
// company_name set by the app). The order is saved FIRST; the owner group's Telegram review note goes out only after the app accepted
// Delivered, and Review_Sent becomes Yes only after that send succeeded — meaning "the review request was handed to the owner"
// (Telegram cannot reach a customer by phone). SA-03 remainder: never "send before save". ──
export const DELIVERY_ACTIONS = ['deliver', 'ready'];
/** DELIVERY step_constants: the call's app_url / token / company, the action's order patch, the owner chat, the E.164 number.
 *  An unknown action or a missing Order_ID -> verdict not 'ok' and NO token for the patch (the app answers 403, nothing written). The
 *  patch always names the same four fields (named fields under body.data): for `ready` the delivery columns are blank (stored as
 *  empty / null - they are empty at that stage) and Review_Sent stays No. */
export function deliveryPrepare({ body, appUrl, token, companyName, reviewLink, ownerChat, nowIso = new Date().toISOString() }) {
  const b = obj(body); const action = str(b.action).toLowerCase(); const orderId = str(b.Order_ID); const deliver = action === 'deliver';
  const verdict = !DELIVERY_ACTIONS.includes(action) ? 'unknown_action' : !/^[A-Za-z0-9][A-Za-z0-9/_-]{0,59}$/.test(orderId) ? 'invalid' : 'ok';
  return { verdict, action, error: verdict === 'unknown_action' ? 'unknown action' : verdict === 'invalid' ? 'Order_ID is required' : '',
    flow: 'DELIVERY', app_url: str(appUrl).replace(/\/+$/, ''), inbound_token: str(token), company_name: str(companyName),
    patch_token: verdict === 'ok' ? str(token) : '', Order_ID: orderId,
    Status: verdict !== 'ok' ? '' : deliver ? 'Delivered' : 'Ready', Delivered_At: deliver ? nowIso : '', Delivered_By: deliver ? clean(b.Delivered_By, 1000) : '',
    Review_Sent: 'No', to_e164: deliver ? normalisePhone(b.To) : '', owner_chat: chatSet(ownerChat) ? str(ownerChat) : '', review_link: str(reviewLink) };
}
/** DELIVERY step_decide, after the order patch: which branch, the owner note (HTML, from the PATCHED row the app returned; the
 *  number falls back to the call's To), and the activity text when something is not right. */
export function deliveryDecide({ prep, patch, nowIso = new Date().toISOString() }) {
  const p = obj(prep); const ok = stepOk(patch); const status = Number(obj(patch).status ?? obj(patch).statusCode) || 0;
  const route = p.verdict !== 'ok' ? 'unknown' : !ok ? 'refused' : p.action === 'ready' ? 'ready' : p.owner_chat ? 'delivered' : 'delivered_no_chat';
  const reason = ok ? '' : stepError(patch); const what = p.action === 'deliver' ? 'Mark delivered' : 'Mark ready';
  const row = obj(rowsOf(patch)[0]);
  const note_html = deliveryNoteText({ Order_ID: str(row.Order_ID) || p.Order_ID, Delivered_By: str(row.Delivered_By) || p.Delivered_By,
    Customer_Name: str(row.Customer_Name) || 'the customer', phone: normalisePhone(row.Customer_Phone) || p.to_e164 || 'no number on the order', review_link: p.review_link });
  return { route, status, reason, note_html,
    error: route === 'refused' ? `Not updated — ${reason || 'the app refused the change'}. Nothing was sent.` : '',
    Event: route === 'refused' ? `${what} refused by the app — order not changed, nothing sent`
      : route === 'delivered_no_chat' ? 'Order delivered — review request not handed over (telegram_owner_chat_id not set)' : '',
    Detail: route === 'refused' ? `${p.Order_ID}: ${reason}` : route === 'delivered_no_chat' ? `${p.Order_ID}: no Telegram note to the owner — Review_Sent stays No` : '',
    Level: route === 'refused' ? 'Error' : 'Warning', At: nowIso };
}
