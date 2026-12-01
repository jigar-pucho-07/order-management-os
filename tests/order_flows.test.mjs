// order_flows.test.mjs — node --test tests/order_flows.test.mjs
// 1. the rules library (app/src/custom/flows/order-flow-lib.js) with Website / Zomato / Swiggy payloads shaped as the n8n Code nodes expect;
// 2. the real flow JSON (workflows/ORDER_INTAKE, CALL_RESULT, DELIVERY) run by the kit's flow_sim with fakes that answer like the real
//    services: the app's /api/data door (numbering, the 409 on Channel + Channel_Order_Ref, the stage machine, 404, 403 without a token),
//    Telegram (@puchoaistudio/tool-telegram-bot send_text_message: refuses an empty chat_id, can fail) and the Pucho AI Calling Agent
//    (@puchoaistudio/tool-ai-voice-call voiceCall: records connectionDetails, can fail, answers {apiResponse: {data: {requestId}}}).
// Failure model (new Pucho Studio, 30 Nov 2026): NO step runs with "continue on failure" — the new Studio draws such a step as a
// Success / Failure split whose Failure side is empty and ends the run. Instead every http step uses failureMode 'continue_all': every
// answer, 4xx / 5xx included, is the step's output {status, headers, body} and the routers read the status. The fake below answers
// exactly that way for a step whose failureMode is 'continue_all' and THROWS (the step fails, the run stops) for any other http step —
// so a flow that relies on continue-on-failure fails these tests. Telegram and voiceCall have no failure-as-data option: when they
// fail they throw and the run stops there (the flows order them so that this does the least damage).
// flow_sim answers every /api/data URL itself (an empty table, every write accepted). To make the door refuse like the app does, the
// test routes the flow's /api/data/ URLs to /api/door/ in memory, so the fake app below answers them. The flow files are not changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as L from '../app/src/custom/flows/order-flow-lib.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const KIT = process.env.PUCHO_OS || 'C:/pucho/k512';
const { simulate, ServiceError } = await import(pathToFileURL(path.join(KIT, 'flow', 'flow_sim.mjs')).href);
const load = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'workflows', name, `${name}.json`), 'utf8'));
const sample = (name, s) => JSON.parse(fs.readFileSync(path.join(ROOT, 'workflows', name, 'samples', `${s}.json`), 'utf8'));
const viaDoor = (flow) => JSON.parse(JSON.stringify(flow).replaceAll('/api/data/', '/api/door/'));
// Security round 1 (SA-01/02/07): the flows hold SET_IN_STUDIO_* placeholders, and a placeholder key, secret or chat id is CLOSED. The
// tests configure an in-memory copy the way a person does in Studio's constants step, and - because flow_sim's trigger has no query
// string or headers - route `trigger['queryParams']` / `trigger['headers']` to body.__query / body.__headers. The flow files are not changed.
const TOKEN = 'test-inbound-token-0123456789abcdef';
const KEYS = { website: 'test-key-website-0123456789', zomato: 'test-key-zomato-0123456789', swiggy: 'test-key-swiggy-0123456789', telegram: 'test-key-telegram-0123456789' };
const SECRET = 'test-callback-secret-0123456789abcdef';
const OWNER_CHAT = '-1001111111111', KITCHEN_CHAT = '-1002222222222';   // the two Telegram group chats (flow constants)
const configure = (flow, { owner = true, kitchen = true, secret = true } = {}) => {
  let s = JSON.stringify(flow)
    .replaceAll('SET_IN_STUDIO_INBOUND_TOKEN', TOKEN).replaceAll('SET_IN_STUDIO_INTAKE_KEY_WEBSITE', KEYS.website)
    .replaceAll('SET_IN_STUDIO_INTAKE_KEY_ZOMATO', KEYS.zomato).replaceAll('SET_IN_STUDIO_INTAKE_KEY_SWIGGY', KEYS.swiggy).replaceAll('SET_IN_STUDIO_INTAKE_KEY_TELEGRAM', KEYS.telegram)
    .replaceAll("{{trigger['queryParams']}}", "{{trigger['body']['__query']}}").replaceAll("{{trigger['headers']}}", "{{trigger['body']['__headers']}}");
  if (secret) s = s.replaceAll('SET_IN_STUDIO_CALLBACK_SECRET', SECRET);
  if (owner) s = s.replaceAll('SET_IN_STUDIO_TELEGRAM_OWNER_CHAT_ID', OWNER_CHAT);
  if (kitchen) s = s.replaceAll('SET_IN_STUDIO_TELEGRAM_KITCHEN_CHAT_ID', KITCHEN_CHAT);
  return JSON.parse(s);
};
const INTAKE = configure(viaDoor(load('ORDER_INTAKE')));
const RESULT = configure(viaDoor(load('CALL_RESULT')));
const DELIVERY = configure(viaDoor(load('DELIVERY')));   // app_url / inbound_token / company_name come with the app's call
const CALLBACK_BASE = 'SET_IN_STUDIO_CALL_RESULT_WEBHOOK_URL';
/** An order body as a channel posts it: with its channel's key in the body (or, with header: true, in X-Order-Key). */
const keyed = (ch, body, { header = false } = {}) => (header ? { ...body, __headers: { 'X-Order-Key': KEYS[ch] } } : { ...body, key: KEYS[ch] });
/** A call result as the AI Calling Agent posts it to the signed callback_webhook ORDER_INTAKE gave it. */
const signed = (body, ch = 'Website', ref = 'WEB-1049') => ({ ...body, __query: { ch, ref, t: L.callbackToken(SECRET, ch, ref) } });
const queryOf = (url) => Object.fromEntries(new URL(url, 'https://x.test').searchParams);

// ── a fake app + services that answer what the real ones answer ──
const IDS = { orders: ['Order_ID', 'ORD-'], calls: ['Call_ID', 'CALL-'], activity: ['Activity_ID', 'ACT-'] };
const MOVES = { New: ['Calling', 'Confirmed - Preparing', 'Cancelled - Not Confirmed'], Calling: ['Confirmed - Preparing', 'Cancelled - Not Confirmed'],
  'Confirmed - Preparing': ['Ready', 'Cancelled - Not Confirmed'], Ready: ['Delivered'] };
const REQUIRES = { 'Cancelled - Not Confirmed': 'Cancel_Reason', Delivered: 'Delivered_By' };
function world({ orders = [], calls = [], failTg = [], voiceThrows = false, insertStatus = 0, ordersStatus = 0, orderPatchStatus = 0 } = {}) {
  const db = { orders: orders.map((o) => ({ ...o })), calls: calls.map((c) => ({ ...c })), activity: [] }; const n = { orders: orders.length, calls: 0, activity: 0 };
  const sent = [], voice = [], denied = [], reads = [], writes = [], log = [], patches = [], insertCalls = [];
  const clean = (r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined));
  async function fake(piece, inputs, node) {
    if (piece === 'telegram-bot:send_text_message') {
      assert.equal(inputs.format, 'HTML', 'every Telegram send is HTML'); assert.equal(inputs.web_page_preview, false);
      if (!inputs.chat_id) throw new ServiceError(400, 'chat_id is required');
      if (failTg.includes(inputs.chat_id)) throw new ServiceError(500, 'Telegram refused the message');
      sent.push({ chat_id: inputs.chat_id, message: inputs.message }); log.push(`TG ${inputs.chat_id}`);
      return { ok: true, result: { message_id: sent.length } };
    }
    if (piece === 'ai-voice-call:voiceCall') {
      voice.push(inputs.connectionDetails); log.push('voiceCall');
      if (voiceThrows) throw new ServiceError(502, 'AI Calling Agent unavailable');
      return { apiResponse: { data: { requestId: `req-${voice.length}` } } };
    }
    if (piece.startsWith('pucho-whatsapp:')) throw new Error('no WhatsApp step may remain');
    if (piece !== 'http:send_request') return undefined;
    // continue_all: every answer is the output {status, headers, body}; any other failure mode = a non-2xx FAILS the step (the run stops)
    const all = node?.settings?.input?.failureMode === 'continue_all';
    const answer = (status, body) => { if (status >= 400 && !all) throw new ServiceError(status, JSON.stringify(body)); return { status, headers: {}, body }; };
    const url = String(inputs.url || '');
    if (!url.includes('/api/door/')) throw new Error(`unexpected http call to ${url}`);
    assert.match(String(inputs.headers?.Authorization), /^Bearer /, 'every /api/data call carries an Authorization header');
    const entity = url.split('/api/door/')[1].split(/[?/]/)[0]; assert.ok(IDS[entity], `the flows touch only orders, calls, activity (not ${entity})`);
    const [idc, prefix] = IDS[entity]; const m = String(inputs.method).toUpperCase();
    if (m === 'POST' && entity === 'orders') insertCalls.push(JSON.stringify(inputs));
    if (inputs.headers.Authorization !== `Bearer ${TOKEN}`) { denied.push(`${m} ${entity}`); return answer(403, { error: 'closed' }); }   // the app: a wrong or empty token is closed
    if (m === 'GET') {
      const forced = entity === 'orders' ? ordersStatus : 0;
      if (forced) return answer(forced, { error: 'failed' });
      reads.push(entity); return answer(200, db[entity]);
    }
    assert.ok(inputs.body && 'data' in inputs.body, 'the JSON sits in body.data');
    const data = clean(inputs.body.data);
    if (m === 'POST') {
      if (entity === 'orders' && insertStatus) return answer(insertStatus, { ok: false, error: 'refused' });
      if (entity === 'orders' && db.orders.some((o) => o.Channel === data.Channel && o.Channel_Order_Ref === data.Channel_Order_Ref)) return answer(409, { ok: false, errors: { Channel: 'already exists' } });
      const id = data[idc] || `${prefix}2026-${String(++n[entity]).padStart(4, '0')}`;
      if (db[entity].some((r) => r[idc] === id)) return answer(409, { ok: false, errors: { [idc]: 'already exists' } });
      const row = { ...data, [idc]: id }; db[entity].push(row); writes.push(`POST ${entity}`); log.push(`POST ${entity}`); return answer(201, [row]);
    }
    if (m === 'PATCH') {
      const id = String(inputs.queryParams?.[idc] || '').replace(/^eq\./, ''); const row = db[entity].find((r) => r[idc] === id);
      if (entity === 'orders' && orderPatchStatus) return answer(orderPatchStatus, { ok: false, error: 'refused' });
      if (!row) return answer(404, { error: 'not found' });
      if (entity === 'orders' && data.Status && data.Status !== row.Status && !(MOVES[row.Status] || []).includes(data.Status)) return answer(400, { ok: false, errors: { Status: `cannot move from ${row.Status} to ${data.Status}` } });
      const need = REQUIRES[data.Status]; if (entity === 'orders' && need && data.Status !== row.Status && !data[need]) return answer(400, { ok: false, errors: { [need]: `required to move to ${data.Status}` } });
      Object.assign(row, data); writes.push(`PATCH ${entity}`); log.push(`PATCH ${entity}`); patches.push({ entity, data }); return answer(200, [row]);
    }
    throw new Error(`unexpected ${m}`);
  }
  return { db, sent, voice, denied, reads, writes, log, patches, insertCalls, fake };
}
const byName = (flow) => { const out = {}; const walk = (x) => { if (!x) return; out[x.name] = x; (x.children || []).forEach(walk); walk(x.nextAction); }; walk(flow.template.trigger); return out; };
/** The HTTP status the run's Return answered with (flow_sim records only the body). */
const statusOf = (flow, trace) => { const last = [...trace].reverse().find((t) => t.endsWith('(webhook:return_response)')); return byName(flow)[last.split('(')[0]].settings.input.fields.status; };
const run = async (flow, body, w) => {
  const r = await simulate(flow, body, w.fake); assert.deepEqual(r.failures, [], r.failures.join('\n')); assert.equal(r.responses.length, 1);
  return { ...r, res: r.responses[0], status: statusOf(flow, r.trace) };
};
/** A run that must STOP at `step` (a failed send or call): no Return, exactly that failure. */
const runStops = async (flow, body, w, step) => {
  const r = await simulate(flow, body, w.fake);
  assert.equal(r.failures.length, 1, r.failures.join('\n')); assert.match(r.failures[0], new RegExp(`^${step} `)); assert.equal(r.responses.length, 0);
  return r;
};

// ═════════════ 1. the library ═════════════
test('detectChannel: body.channel, ?channel=, then the payload shape', () => {
  assert.equal(L.detectChannel({ channel: 'ZOMATO' }), 'Zomato');
  assert.equal(L.detectChannel({}, { channel: 'swiggy' }), 'Swiggy');
  assert.equal(L.detectChannel({ channel: 'web' }), 'Website');
  assert.equal(L.detectChannel(sample('ORDER_INTAKE', 'swiggy')), 'Swiggy');
  assert.equal(L.detectChannel({ order: { id: 1, items: [] } }), 'Zomato');
  assert.equal(L.detectChannel({ order_id: 'WEB-1', items: [] }), 'Website');
  assert.equal(L.detectChannel({ channel: 'Telegram' }), 'Telegram');
  assert.equal(L.detectChannel({ channel: 'telegram', items_summary: '1x X' }), 'Telegram');
  assert.deepEqual([L.CHANNELS.includes('Telegram'), L.REF_PREFIX.Telegram], [true, 'TG-']);
});

test('normaliseOrder / itemsOf / channelRef: Telegram reads the hand-off body (items_summary string, telegram_chat_id); a missing order_id generates TG-<now>', () => {
  const body = { channel: 'Telegram', order_id: 'TG-584120377-900000007', customer_name: 'Neha K', customer_phone: '919822033456',
    items_summary: '2x Paneer Butter Masala, 4x Butter Naan', total_amount: 740, delivery_address: 'Flat 12, Baner, Pune 411045', telegram_chat_id: '584120377' };
  assert.deepEqual(L.normaliseOrder('Telegram', body), { order_id: 'TG-584120377-900000007', source: 'Telegram', customer_name: 'Neha K', customer_phone: '919822033456',
    items_summary: '2x Paneer Butter Masala, 4x Butter Naan', total_amount: 740, delivery_address: 'Flat 12, Baner, Pune 411045', telegram_chat_id: '584120377' });
  assert.equal(L.itemsOf('Telegram', body).length, 2, 'the items_summary string is counted by its comma-separated lines');
  assert.equal(L.itemsOf('Telegram', { items_summary: '' }).length, 0);
  assert.equal(L.channelRef('Telegram', body), 'TG-584120377-900000007');
  assert.equal(L.normaliseOrder('Telegram', {}, 5).order_id, 'TG-5');
  const r = L.orderRow(L.normaliseOrder('Telegram', body), '2026-12-01T12:30:00.000Z');
  assert.deepEqual([r.Channel, r.Channel_Order_Ref, r.Customer_Phone, r.Total_INR, r.Status], ['Telegram', 'TG-584120377-900000007', '+919822033456', 740, 'New']);
});

test('normaliseOrder reproduces the n8n Code nodes (Website, Zomato ASSUMED, Swiggy ASSUMED)', () => {
  assert.deepEqual(L.normaliseOrder('Website', sample('ORDER_INTAKE', 'website')), { order_id: 'WEB-1049', source: 'Website', customer_name: 'Meera Iyer',
    customer_phone: '98812 66540', items_summary: '1x Paneer Tikka, 2x Tandoori Roti', total_amount: 330, delivery_address: 'Royal Palms, Sus Road, Pune 411021' });
  assert.deepEqual(L.normaliseOrder('Zomato', sample('ORDER_INTAKE', 'zomato')), { order_id: '7781204', source: 'Zomato', customer_name: 'Rohan Deshpande',
    customer_phone: '+91 98220 11245', items_summary: '2x Paneer Butter Masala, 4x Butter Naan', total_amount: '786', delivery_address: 'Flat 302, Sai Heights, Baner Road, Pune 411045' });
  assert.deepEqual(L.normaliseOrder('Swiggy', sample('ORDER_INTAKE', 'swiggy')), { order_id: 'SWG-55120932', source: 'Swiggy', customer_name: 'Aditya Kale',
    customer_phone: '9765400318', items_summary: '1x Veg Thali, 1x Masala Chaas', total_amount: 289, delivery_address: 'Office 5, Baner IT Park, Pune 411045' });
  const z = L.normaliseOrder('Zomato', { items: [{}] }, 1700000000000);
  assert.equal(z.order_id, 'ZOM-1700000000000'); assert.equal(z.items_summary, '1x Item'); assert.equal(z.total_amount, 0);
  assert.equal(L.normaliseOrder('Swiggy', {}, 5).order_id, 'SWG-5');
  assert.equal(L.normaliseOrder('Website', {}, 5).order_id, 'WEB-5');
  assert.equal(L.normaliseOrder('Zomato', { order: { id: 'A', order_id: 'B' } }).order_id, 'A');
  assert.equal(L.normaliseOrder('Swiggy', { order: { id: 'A', order_id: 'B' } }).order_id, 'B');
});

test('orderRow maps to the orders columns: Channel, Channel_Order_Ref, Total_INR, Status New, Order_ID left to the app', () => {
  const r = L.orderRow(L.normaliseOrder('Zomato', sample('ORDER_INTAKE', 'zomato')), '2026-11-30T07:00:00.000Z');
  assert.deepEqual(r, { Order_ID: '', Placed_At: '2026-11-30T07:00:00.000Z', Channel: 'Zomato', Channel_Order_Ref: '7781204', Customer_Name: 'Rohan Deshpande',
    Customer_Phone: '+919822011245', Items_Summary: '2x Paneer Butter Masala, 4x Butter Naan', Total_INR: 786, Delivery_Address: 'Flat 302, Sai Heights, Baner Road, Pune 411045',
    Status: 'New', Review_Sent: 'No' });
});

test('normalisePhone and toAmount', () => {
  for (const [a, b] of [['98220 11245', '+919822011245'], ['09822011245', '+919822011245'], ['919822011245', '+919822011245'], ['+91-98220-11245', '+919822011245'], ['', ''], ['12', ''], ['+447700900123', '+447700900123']]) assert.equal(L.normalisePhone(a), b, a);
  for (const [a, b] of [['₹1,234.50', 1234.5], ['Rs 786', 786], [459, 459], ['abc', 0], [-5, 0], [undefined, 0]]) assert.equal(L.toAmount(a), b, String(a));
});

test('esc HTML-escapes & < > (Telegram HTML mode); alertChats: both chat ids or none, a placeholder counts as missing', () => {
  assert.equal(L.esc('a & b <i>x</i> > c'), 'a &amp; b &lt;i&gt;x&lt;/i&gt; &gt; c');
  assert.equal(L.esc('&amp;'), '&amp;amp;', 'escaped once, never trusted');
  assert.equal(L.esc(undefined), '');
  assert.deepEqual(L.alertChats(OWNER_CHAT, KITCHEN_CHAT), { owner_chat: OWNER_CHAT, kitchen_chat: KITCHEN_CHAT, alerts: 'yes', alert_note: '' });
  const k = L.alertChats(OWNER_CHAT, 'SET_IN_STUDIO_TELEGRAM_KITCHEN_CHAT_ID');
  assert.deepEqual([k.alerts, k.owner_chat, k.kitchen_chat], ['no', OWNER_CHAT, '']); assert.match(k.alert_note, /telegram_kitchen_chat_id/); assert.doesNotMatch(k.alert_note, /owner/);
  const b = L.alertChats('', ' '); assert.equal(b.alerts, 'no'); assert.match(b.alert_note, /telegram_kitchen_chat_id \/ telegram_owner_chat_id/);
});

test('texts keep the n8n wording, as Telegram HTML with every record value escaped', () => {
  const r = { Order_ID: 'ORD-2026-0001', Channel_Order_Ref: 'WEB-1', Channel: 'Website', Customer_Name: 'A <b>&</b>', Customer_Phone: '+919800000000', Items_Summary: '1x X<script>', Total_INR: 10, Delivery_Address: 'Addr' };
  const owner = L.ownerNewOrderText(r);
  assert.match(owner, /^<b>New Order Received<\/b>\nOrder ID: ORD-2026-0001 \(ref WEB-1\)\nSource: Website\n[\s\S]*Total: Rs 10\n[\s\S]*\n\nCalling customer now for order confirmation\.$/);
  assert.ok(owner.includes('Customer: A &lt;b&gt;&amp;&lt;/b&gt; (+919800000000)')); assert.ok(!owner.includes('<script>'));
  assert.match(L.kitchenNewOrderText(r), /^<b>New Order Incoming<\/b>\n[\s\S]*wait for Start Preparing message before cooking\.$/);
  assert.equal(L.kitchenConfirmedText(r), '<b>Order Confirmed — Start Preparing Now</b>\nOrder ID: ORD-2026-0001\nItems: 1x X&lt;script&gt;');
  assert.match(L.ownerNotConfirmedText(r), /^<b>Order Not Confirmed by Customer<\/b>\n[\s\S]*Customer: A &lt;b&gt;[\s\S]*Order marked cancelled — please review\.$/);
  assert.equal(L.deliveryNoteText({ Order_ID: 'ORD-1', Delivered_By: 'Imran <i>', Customer_Name: 'Meera & Co', phone: '+919881266540', review_link: 'https://g.page/r/x/review?a=1&b=2' }),
    'Order ORD-1 delivered by Imran &lt;i&gt; — please ask Meera &amp; Co (+919881266540) for a review: https://g.page/r/x/review?a=1&amp;b=2');
});

test('stepOk / rowsOf read the continue_all shape {status, headers, body}: 2xx is success, anything else is data, not rows', () => {
  assert.equal(L.stepOk({ status: 201, headers: {}, body: [{ a: 1 }] }), true);
  assert.equal(L.stepOk({ status: 200, body: { ok: true } }), true);
  for (const s of [301, 400, 401, 403, 404, 409, 500, 502]) assert.equal(L.stepOk({ status: s, body: { error: 'x' } }), false, String(s));
  assert.equal(L.stepOk({ success: true }), true); assert.equal(L.stepOk({ error: 'HTTP 500' }), false); assert.equal(L.stepOk(undefined), false);
  assert.deepEqual(L.rowsOf({ status: 200, body: [{ a: 1 }] }), [{ a: 1 }]);
  assert.deepEqual(L.rowsOf({ status: 500, body: [{ a: 1 }] }), [], 'a non-2xx answer has no rows');
  assert.deepEqual(L.rowsOf({ status: 200, body: { rows: [{ b: 2 }] } }), [{ b: 2 }]);
  assert.match(L.stepError({ status: 400, body: { ok: false, errors: { Status: 'cannot move from New to Delivered' } } }), /^HTTP 400: Status: cannot move from New to Delivered/);
  assert.equal(L.stepError({ status: 200, body: [] }), '');
});

test('intakeOutcome: written AFTER the call and BEFORE the Telegram sends; request id recorded when present; no-call reason; missing chat id', () => {
  const order = { Order_ID: 'ORD-2026-0007', Channel: 'Swiggy', Channel_Order_Ref: 'S-1', Customer_Name: 'A&B', Items_Summary: '1x <X>' };
  const base = { order, call: { apiResponse: { data: { requestId: 'req-77' } } }, alerts: 'yes' };
  const ok = L.intakeOutcome(base);
  assert.deepEqual([ok.Level, ok.call_outcome, ok.order_status, ok.Call_ID, ok.call], ['Info', 'Requested', 'Calling', 'CALL-ORD-2026-0007', 'requested']);
  assert.match(ok.Detail, /AI call requested \(request id req-77\)/); assert.match(ok.Detail, /Telegram alerts follow \(kitchen, then owner\)/);
  assert.equal(ok.kitchen_html, L.kitchenNewOrderText(order)); assert.equal(ok.owner_html, L.ownerNewOrderText(order)); assert.ok(ok.kitchen_html.includes('1x &lt;X&gt;'));
  const noId = L.intakeOutcome({ ...base, call: {} }); assert.equal(noId.call, 'requested'); assert.doesNotMatch(noId.Detail, /request id/);
  const err = L.intakeOutcome({ ...base, call: { error: 'agent busy' } });
  assert.deepEqual([err.Level, err.call_outcome, err.order_status, err.call], ['Error', 'Failed', 'New', 'failed']); assert.match(err.Detail, /agent busy/);
  const nr = L.intakeOutcome({ ...base, alerts: 'no', alertNote: 'telegram_kitchen_chat_id not set in the flow constants' });
  assert.equal(nr.Level, 'Warning'); assert.match(nr.Detail, /Telegram alerts not sent — telegram_kitchen_chat_id not set/); assert.equal(nr.telegram, 'not sent');
  const skip = L.intakeOutcome({ ...base, call: undefined, skip: 'the phone is not an Indian mobile number' });
  assert.deepEqual([skip.Level, skip.call_outcome, skip.order_status, skip.call], ['Warning', 'Failed', 'New', 'not requested']);
  assert.match(skip.Event, /no confirmation call/);
});

const CHATS = { owner: OWNER_CHAT, kitchen: KITCHEN_CHAT };
test('callResult: order_id required, confirmed boolean or "true"/"yes", malformed never cancels; Telegram text + chat prepared before the send', () => {
  assert.deepEqual([true, 'true', 'yes', 'YES', 1].map(L.toConfirmed), [true, true, true, true, true]);
  assert.deepEqual([false, 'false', 'no', 0].map(L.toConfirmed), [false, false, false, false]);
  assert.equal(L.toConfirmed(undefined), null); assert.equal(L.toConfirmed('maybe'), null);
  const c = L.callResult(sample('CALL_RESULT', 'confirmed'), CHATS, 'T', [{ ...ORDER }]);
  assert.deepEqual([c.valid, c.Status, c.Confirmed_At, c.Cancel_Reason, c.Call_ID, c.Duration_Sec, c.alert_to, c.act_level], [true, 'Confirmed - Preparing', 'T', '', 'CALL-ORD-2026-0413', 41, KITCHEN_CHAT, 'Info']);
  assert.equal(c.alert_html, L.kitchenConfirmedText(ORDER)); assert.match(c.act_detail, /Telegram kitchen follows/);
  const n = L.callResult(sample('CALL_RESULT', 'not_confirmed'), CHATS, 'T', [{ ...ORDER }]);
  assert.deepEqual([n.valid, n.Status, n.Cancel_Reason, n.outcome, n.alert_to, n.act_level], [true, 'Cancelled - Not Confirmed', 'Customer did not confirm on the call', 'Not Confirmed', OWNER_CHAT, 'Warning']);
  assert.equal(n.alert_html, L.ownerNotConfirmedText(ORDER));
  const nobody = L.callResult(sample('CALL_RESULT', 'confirmed'), { owner: OWNER_CHAT, kitchen: 'SET_IN_STUDIO_TELEGRAM_KITCHEN_CHAT_ID' }, 'T', [{ ...ORDER }]);
  assert.deepEqual([nobody.alert_to, nobody.act_level], ['', 'Error']); assert.match(nobody.act_detail, /not sent — telegram_kitchen_chat_id not set/);
  assert.deepEqual([L.callResult(sample('CALL_RESULT', 'invalid')).valid, L.callResult(sample('CALL_RESULT', 'invalid')).error], [false, 'order_id is required']);
  assert.equal(L.callResult({ order_id: 'ORD-1' }).error, 'confirmed must be true or false');
  assert.equal(L.callResult({ order_id: 'x; drop table', confirmed: true }).valid, false);
});

// ═════════════ 2. ORDER_INTAKE, run by flow_sim ═════════════
const NEW_LOG = ['POST orders', 'voiceCall', 'POST calls', 'PATCH orders', 'POST activity', `TG ${KITCHEN_CHAT}`, `TG ${OWNER_CHAT}`];
for (const ch of ['website', 'zomato', 'swiggy']) {
  test(`ORDER_INTAKE logged + call — ${ch}: order, AI call, call row, Calling, activity FIRST; Telegram kitchen then owner LAST`, async () => {
    const w = world(); const { res, trace, status } = await run(INTAKE, keyed(ch, sample('ORDER_INTAKE', ch)), w);
    const o = w.db.orders[0];
    assert.equal(w.db.orders.length, 1); assert.equal(o.Order_ID, 'ORD-2026-0001'); assert.equal(o.Channel, ch[0].toUpperCase() + ch.slice(1));
    assert.equal(o.Status, 'Calling');
    assert.deepEqual(w.log, NEW_LOG);
    assert.deepEqual(w.sent, [{ chat_id: KITCHEN_CHAT, message: L.kitchenNewOrderText(o) }, { chat_id: OWNER_CHAT, message: L.ownerNewOrderText(o) }]);
    assert.deepEqual(w.voice[0], { name: o.Customer_Name, phone_number: o.Customer_Phone, order_id: 'ORD-2026-0001', call_id: 'CALL-ORD-2026-0001',
      items_summary: o.Items_Summary, total_amount: o.Total_INR, language: 'hi-IN',
      callback_webhook: `${CALLBACK_BASE}?ch=${o.Channel}&ref=${encodeURIComponent(o.Channel_Order_Ref)}&t=${L.callbackToken(SECRET, o.Channel, o.Channel_Order_Ref)}` });
    assert.match(w.voice[0].phone_number, /^\+91[6-9]\d{9}$/, 'E.164 Indian mobile');
    assert.deepEqual(w.db.calls.map((c) => [c.Call_ID, c.Order_ID, c.Outcome, c.Language]), [['CALL-ORD-2026-0001', 'ORD-2026-0001', 'Requested', 'hi-IN']]);
    assert.deepEqual(w.db.activity.map((a) => [a.Level, a.Source, a.Order_ID]), [['Info', 'ORDER_INTAKE', 'ORD-2026-0001']]);
    assert.match(w.db.activity[0].Detail, /request id req-1/); assert.match(w.db.activity[0].Detail, /Telegram alerts follow/);
    assert.ok(trace.includes('step_router→logged + call'));
    assert.equal(status, 200);
    assert.deepEqual([res.ok, res.Order_ID, res.Status, res.level, res.call, res.telegram_kitchen, res.telegram_owner], [true, 'ORD-2026-0001', 'Calling', 'Info', 'requested', 'sent', 'sent']);
  });
}

test('ORDER_INTAKE: customer / item text is HTML-escaped in the Telegram message (no markup injection)', async () => {
  const w = world();
  await run(INTAKE, keyed('website', { ...sample('ORDER_INTAKE', 'website'), customer_name: 'Meera <b>VIP</b> & co', items: [{ name: '<a href="x">Roti</a>', qty: 1 }] }), w);
  const k = w.sent.find((m) => m.chat_id === KITCHEN_CHAT).message; const o = w.sent.find((m) => m.chat_id === OWNER_CHAT).message;
  assert.ok(k.includes('&lt;a href="x"&gt;Roti&lt;/a&gt;')); assert.ok(!k.includes('<a '));
  assert.ok(o.includes('Meera &lt;b&gt;VIP&lt;/b&gt; &amp; co')); assert.ok(!/<b>VIP/.test(o));
});

// ── Telegram as a 4th channel (TELEGRAM_ORDER hands its order off here; the customer is called like any other channel) ──
const TG_ORDER = { channel: 'Telegram', order_id: 'TG-584120377-900000007', customer_name: 'Neha K', customer_phone: '919822033456',
  items_summary: '2x Paneer Butter Masala, 4x Butter Naan', total_amount: 740, delivery_address: 'Flat 12, Baner Road, Pune 411045', telegram_chat_id: '584120377' };
test('ORDER_INTAKE Telegram channel: order row Channel Telegram + Telegram_Chat_ID + Status New→Calling; AI call with +91 and the signed callback; calls, activity, BOTH group alerts', async () => {
  const w = world(); const { res, trace, status } = await run(INTAKE, keyed('telegram', TG_ORDER), w);
  const o = w.db.orders[0];
  assert.deepEqual([o.Channel, o.Channel_Order_Ref, o.Telegram_Chat_ID, o.Status, o.Customer_Phone, o.Total_INR, o.Items_Summary],
    ['Telegram', 'TG-584120377-900000007', '584120377', 'Calling', '+919822033456', 740, '2x Paneer Butter Masala, 4x Butter Naan']);
  assert.deepEqual(w.log, NEW_LOG, 'order, AI call, call row, Calling, activity, kitchen then owner — exactly like the other channels');
  assert.match(w.voice[0].phone_number, /^\+91[6-9]\d{9}$/, 'E.164 Indian mobile');
  assert.equal(w.voice[0].order_id, o.Order_ID); assert.ok(w.voice[0].callback_webhook.includes(`ref=${encodeURIComponent(o.Channel_Order_Ref)}`));
  assert.ok(w.voice[0].callback_webhook.includes(`t=${L.callbackToken(SECRET, 'Telegram', o.Channel_Order_Ref)}`), 'signed callback for the Telegram order');
  assert.deepEqual(w.sent.map((s) => s.chat_id), [KITCHEN_CHAT, OWNER_CHAT], 'both group alerts');
  assert.ok(w.sent[0].message.includes('Telegram'), 'the kitchen alert names the Telegram source');
  assert.equal(w.db.activity[0].Level, 'Info'); assert.ok(trace.includes('step_router→logged + call')); assert.equal(status, 200);
  assert.deepEqual([res.ok, res.Status, res.call], [true, 'Calling', 'requested']);
});

test('ORDER_INTAKE Telegram channel: a wrong / missing Telegram key → 401, nothing written, sent or called; a retry of the same order → 409 duplicate, no second call', async () => {
  for (const [why, body] of [['no key', TG_ORDER], ['wrong key', { ...TG_ORDER, key: 'x'.repeat(30) }], ['the Website key on a Telegram order', { ...TG_ORDER, key: KEYS.website }]]) {
    const w = world(); const { res, status } = await run(INTAKE, body, w);
    assert.deepEqual([res.ok, res.error, status], [false, 'unauthorised', 401], why);
    assert.deepEqual([w.db.orders.length, w.sent.length, w.voice.length], [0, 0, 0], why);
    assert.deepEqual(w.denied, ['POST orders'], `${why}: the insert carried no token`);
  }
  const w = world(); await run(INTAKE, keyed('telegram', TG_ORDER), w);
  const { res } = await run(INTAKE, keyed('telegram', TG_ORDER), w);
  assert.deepEqual([res.ok, res.duplicate], [true, true]); assert.equal(w.db.orders.length, 1); assert.equal(w.voice.length, 1);
});

// behaviour of the 3 existing channels is UNCHANGED (the JSON differs — a new channel in the constants / normaliser — but the order row is not):
// a frozen snapshot of each row (the fields that were there before Telegram), plus Telegram_Chat_ID '' (an inert, blank column).
const SNAPSHOT = {
  website: { Order_ID: 'ORD-2026-0001', Channel: 'Website', Channel_Order_Ref: 'WEB-1049', Customer_Name: 'Meera Iyer', Customer_Phone: '+919881266540',
    Items_Summary: '1x Paneer Tikka, 2x Tandoori Roti', Total_INR: 330, Delivery_Address: 'Royal Palms, Sus Road, Pune 411021', Status: 'Calling', Review_Sent: 'No', Telegram_Chat_ID: '' },
  zomato: { Order_ID: 'ORD-2026-0001', Channel: 'Zomato', Channel_Order_Ref: '7781204', Customer_Name: 'Rohan Deshpande', Customer_Phone: '+919822011245',
    Items_Summary: '2x Paneer Butter Masala, 4x Butter Naan', Total_INR: 786, Delivery_Address: 'Flat 302, Sai Heights, Baner Road, Pune 411045', Status: 'Calling', Review_Sent: 'No', Telegram_Chat_ID: '' },
  swiggy: { Order_ID: 'ORD-2026-0001', Channel: 'Swiggy', Channel_Order_Ref: 'SWG-55120932', Customer_Name: 'Aditya Kale', Customer_Phone: '+919765400318',
    Items_Summary: '1x Veg Thali, 1x Masala Chaas', Total_INR: 289, Delivery_Address: 'Office 5, Baner IT Park, Pune 411045', Status: 'Calling', Review_Sent: 'No', Telegram_Chat_ID: '' },
};
for (const ch of ['website', 'zomato', 'swiggy']) {
  test(`ORDER_INTAKE ${ch}: the order row is unchanged by adding the Telegram channel (snapshot; Telegram_Chat_ID '' is inert)`, async () => {
    const w = world(); await run(INTAKE, keyed(ch, sample('ORDER_INTAKE', ch)), w);
    const o = { ...w.db.orders[0] }; delete o.Placed_At;   // the only time-dependent field
    assert.deepEqual(o, SNAPSHOT[ch]);
    assert.equal(o.Telegram_Chat_ID, '', 'the Telegram column is blank for a non-Telegram order — no behavioural effect');
  });
}

for (const [label, body, flow] of [
  ['not an Indian mobile', keyed('website', { ...sample('ORDER_INTAKE', 'website'), customer_phone: '+447700900123' }), INTAKE],
  ['callback secret unset', keyed('website', sample('ORDER_INTAKE', 'website')), configure(viaDoor(load('ORDER_INTAKE')), { secret: false })]]) {
  test(`ORDER_INTAKE logged, no call (${label}): no voiceCall, call Failed, order stays New, Warning, alerts still sent`, async () => {
    const w = world(); const { res, trace } = await run(flow, body, w);
    assert.ok(trace.includes('step_router→logged, no call'));
    assert.deepEqual(w.log, ['POST orders', 'POST calls', 'POST activity', `TG ${KITCHEN_CHAT}`, `TG ${OWNER_CHAT}`]);
    assert.equal(w.voice.length, 0); assert.equal(w.db.orders[0].Status, 'New'); assert.equal(w.db.calls[0].Outcome, 'Failed');
    assert.equal(w.db.activity[0].Level, 'Warning'); assert.match(w.db.activity[0].Event, label === 'not an Indian mobile' ? /not an Indian mobile/ : /callback_secret/);
    assert.deepEqual([res.ok, res.call, res.Status], [true, 'not requested', 'New']);
  });
}

for (const [label, opts, missing] of [['kitchen', { kitchen: false }, 'telegram_kitchen_chat_id'], ['owner', { owner: false }, 'telegram_owner_chat_id']]) {
  test(`ORDER_INTAKE ${label} chat id still a placeholder → both-or-none: no Telegram at all, Warning names ${missing}`, async () => {
    const w = world(); const { res, trace } = await run(configure(viaDoor(load('ORDER_INTAKE')), opts), keyed('zomato', sample('ORDER_INTAKE', 'zomato')), w);
    assert.ok(trace.includes('step_router→logged + call, no alerts'));
    assert.deepEqual(w.log, ['POST orders', 'voiceCall', 'POST calls', 'PATCH orders', 'POST activity']);
    assert.equal(w.sent.length, 0); assert.equal(w.db.orders[0].Status, 'Calling');
    assert.equal(w.db.activity[0].Level, 'Warning'); assert.match(w.db.activity[0].Detail, new RegExp(`Telegram alerts not sent — ${missing}`));
    assert.deepEqual([res.ok, res.telegram_kitchen, res.telegram_owner], [true, 'not sent', 'not sent']);
  });
}

test('ORDER_INTAKE no call AND no chat ids → order, call Failed, activity, Return (nothing sent)', async () => {
  const w = world(); const { trace } = await run(configure(viaDoor(load('ORDER_INTAKE')), { owner: false, kitchen: false }),
    keyed('website', { ...sample('ORDER_INTAKE', 'website'), customer_phone: '+447700900123' }), w);
  assert.ok(trace.includes('step_router→logged, no call, no alerts')); assert.deepEqual(w.log, ['POST orders', 'POST calls', 'POST activity']);
});

test('ORDER_INTAKE duplicate: a retry is a 409 from the app (an answer, not a failure) → Return ok duplicate, nothing re-sent, no second call', async () => {
  const w = world(); await run(INTAKE, keyed('website', sample('ORDER_INTAKE', 'website')), w);
  const { res, trace, status } = await run(INTAKE, keyed('website', sample('ORDER_INTAKE', 'website')), w);
  assert.deepEqual([res.ok, res.duplicate, status], [true, true, 200]);
  assert.equal(w.db.orders.length, 1); assert.equal(w.sent.length, 2); assert.equal(w.voice.length, 1); assert.equal(w.db.calls.length, 1); assert.equal(w.db.activity.length, 1);
  assert.ok(trace.includes('step_router→duplicate (409)'));
});

test('ORDER_INTAKE unauthorised (bad key): the insert carries NO token, the app answers 403, the router reaches Return 401', async () => {
  const w = world(); const { res, trace, status } = await run(INTAKE, { ...sample('ORDER_INTAKE', 'website'), key: 'x'.repeat(30) }, w);
  assert.equal(w.insertCalls.length, 1); assert.ok(!w.insertCalls.some((s) => s.includes(TOKEN)), 'no insert body or header carries the inbound token');
  assert.deepEqual(w.denied, ['POST orders']);
  assert.ok(trace.includes('step_router→unauthorised (401)')); assert.equal(status, 401);
  assert.deepEqual(res, { ok: false, error: 'unauthorised' });
  assert.deepEqual([w.db.orders.length, w.db.calls.length, w.db.activity.length, w.sent.length, w.voice.length], [0, 0, 0, 0, 0]);
});

test('ORDER_INTAKE invalid (no items) → Return 400 with the reason, nothing written, sent or called', async () => {
  const w = world(); const { res, trace, status } = await run(INTAKE, keyed('website', { ...sample('ORDER_INTAKE', 'website'), items: [] }), w);
  assert.ok(trace.includes('step_router→invalid order (400)')); assert.equal(status, 400);
  assert.deepEqual([res.ok, res.error], [false, 'items are required']);
  assert.deepEqual([w.db.orders.length, w.db.activity.length, w.sent.length, w.voice.length], [0, 0, 0, 0]);
});

for (const code of [403, 500]) {
  test(`ORDER_INTAKE refused ${code}: the app answers ${code} → activity Error → Return refused with the status; nothing sent, no call`, async () => {
    const w = world({ insertStatus: code }); const { res, trace, status } = await run(INTAKE, keyed('website', sample('ORDER_INTAKE', 'website')), w);
    assert.ok(trace.includes('step_router→refused'));
    assert.equal(status, 422); assert.deepEqual([res.ok, res.status], [false, code]);
    assert.deepEqual(w.db.activity.map((a) => [a.Level, a.Source]), [['Error', 'ORDER_INTAKE']]); assert.match(w.db.activity[0].Detail, new RegExp(`HTTP ${code}`));
    assert.deepEqual([w.db.orders.length, w.db.calls.length, w.sent.length, w.voice.length], [0, 0, 0, 0]);
  });
}

test('ORDER_INTAKE voiceCall throws ⇒ the run stops there: order saved as New, NOTHING else written or sent (no call row, no activity)', async () => {
  const w = world({ voiceThrows: true });
  await runStops(INTAKE, keyed('swiggy', sample('ORDER_INTAKE', 'swiggy')), w, 'step_voice_call');
  assert.deepEqual(w.log, ['POST orders', 'voiceCall']);
  assert.equal(w.db.orders[0].Status, 'New'); assert.deepEqual([w.db.calls.length, w.db.activity.length, w.sent.length], [0, 0, 0]);
  // the channel retries: a 409 → duplicate, no second call
  const r = world({ orders: w.db.orders }); const { res } = await run(INTAKE, keyed('swiggy', sample('ORDER_INTAKE', 'swiggy')), r);
  assert.equal(res.duplicate, true); assert.equal(r.voice.length, 0);
});

test('ORDER_INTAKE Telegram kitchen throws ⇒ the run stops there, but order, call, Calling and activity were already written; owner not sent', async () => {
  const w = world({ failTg: [KITCHEN_CHAT] });
  await runStops(INTAKE, keyed('zomato', sample('ORDER_INTAKE', 'zomato')), w, 'step_kitchen_telegram');
  assert.deepEqual(w.log, ['POST orders', 'voiceCall', 'POST calls', 'PATCH orders', 'POST activity']);
  assert.equal(w.db.orders[0].Status, 'Calling'); assert.equal(w.db.calls[0].Outcome, 'Requested'); assert.equal(w.db.activity.length, 1); assert.equal(w.sent.length, 0);
  const { res } = await run(INTAKE, keyed('zomato', sample('ORDER_INTAKE', 'zomato')), world({ orders: w.db.orders }));
  assert.equal(res.duplicate, true);
});

test('ORDER_INTAKE Telegram owner throws ⇒ kitchen already told; everything else saved', async () => {
  const w = world({ failTg: [OWNER_CHAT] });
  await runStops(INTAKE, keyed('website', sample('ORDER_INTAKE', 'website')), w, 'step_owner_telegram');
  assert.deepEqual(w.log, NEW_LOG.slice(0, -1)); assert.deepEqual(w.sent.map((s) => s.chat_id), [KITCHEN_CHAT]);
});

// ═════════════ 3. CALL_RESULT, run by flow_sim ═════════════
const ORDER = { Order_ID: 'ORD-2026-0413', Channel: 'Website', Channel_Order_Ref: 'WEB-1049', Customer_Name: 'Meera Iyer', Customer_Phone: '+919881266540',
  Items_Summary: '1x Paneer Tikka, 2x Tandoori Roti', Total_INR: 330, Status: 'Calling', Review_Sent: 'No' };
const CALL = { Call_ID: 'CALL-ORD-2026-0413', Order_ID: 'ORD-2026-0413', Outcome: 'Requested' };
const pending = (opts = {}) => world({ orders: [{ ...ORDER }], calls: [{ ...CALL }], ...opts });

test('CALL_RESULT confirmed — order patch, call patch, activity, THEN the kitchen Telegram, Return', async () => {
  const w = pending(); const { res, trace } = await run(RESULT, signed(sample('CALL_RESULT', 'confirmed')), w);
  const o = w.db.orders[0]; const c = w.db.calls[0];
  assert.ok(trace.includes('step_result_router→confirmed'));
  assert.deepEqual(w.reads, ['orders'], 'no team read any more');
  assert.deepEqual(w.log, ['PATCH orders', 'PATCH calls', 'POST activity', `TG ${KITCHEN_CHAT}`]);
  assert.equal(o.Status, 'Confirmed - Preparing'); assert.ok(o.Confirmed_At);
  assert.deepEqual([c.Outcome, c.Duration_Sec, !!c.Completed_At, c.Transcript.startsWith('AI:')], ['Confirmed', 41, true, true]);
  assert.deepEqual(w.sent, [{ chat_id: KITCHEN_CHAT, message: L.kitchenConfirmedText(o) }]);
  assert.deepEqual(w.db.activity.map((a) => [a.Level, a.Source, a.Order_ID]), [['Info', 'CALL_RESULT', 'ORD-2026-0413']]);
  assert.match(w.db.activity[0].Detail, /Telegram kitchen follows · call row HTTP 200/);
  assert.deepEqual([res.ok, res.outcome, res.Status, res.telegram], [true, 'Confirmed', 'Confirmed - Preparing', 'sent']);
});

test('CALL_RESULT not confirmed ("false") — order cancelled with the reason, call Not Confirmed, activity Warning, owner Telegram LAST', async () => {
  const w = pending(); const { res } = await run(RESULT, signed(sample('CALL_RESULT', 'not_confirmed')), w);
  const o = w.db.orders[0];
  assert.deepEqual(w.log, ['PATCH orders', 'PATCH calls', 'POST activity', `TG ${OWNER_CHAT}`]);
  assert.equal(o.Status, 'Cancelled - Not Confirmed'); assert.equal(o.Cancel_Reason, 'Customer did not confirm on the call');
  assert.equal(w.db.calls[0].Outcome, 'Not Confirmed'); assert.equal(w.db.calls[0].Duration_Sec, 0);
  assert.deepEqual(w.sent, [{ chat_id: OWNER_CHAT, message: L.ownerNotConfirmedText(o) }]);
  assert.equal(w.db.activity[0].Level, 'Warning'); assert.equal(res.outcome, 'Not Confirmed');
});

test('CALL_RESULT confirmed but the kitchen chat id is a placeholder → no send, activity Error, Return telegram not sent', async () => {
  const w = pending(); const { res, trace } = await run(configure(viaDoor(load('CALL_RESULT')), { kitchen: false }), signed(sample('CALL_RESULT', 'confirmed')), w);
  assert.ok(trace.includes('step_result_router→confirmed, no recipient'));
  assert.equal(w.sent.length, 0); assert.equal(w.db.orders[0].Status, 'Confirmed - Preparing'); assert.equal(w.db.activity[0].Level, 'Error');
  assert.match(w.db.activity[0].Detail, /telegram_kitchen_chat_id/);
  assert.deepEqual([res.ok, res.telegram], [true, 'not sent']);
});

test('CALL_RESULT invalid body (no order_id) — 400, nothing written or sent', async () => {
  const w = pending(); const { res, trace, status } = await run(RESULT, signed(sample('CALL_RESULT', 'invalid')), w);
  assert.deepEqual(res, { ok: false, error: 'order_id is required', order_id: '' }); assert.equal(status, 400);
  assert.equal(w.db.orders[0].Status, 'Calling'); assert.equal(w.db.calls[0].Outcome, 'Requested'); assert.equal(w.sent.length, 0); assert.equal(w.db.activity.length, 0);
  assert.ok(!trace.some((t) => /step_order_result/.test(t)));
});

test('CALL_RESULT patch refused (400, the stage machine) ⇒ activity Error → Return 422 with the status; call row untouched, nothing sent', async () => {
  const w = pending({ orderPatchStatus: 400 }); const { res, trace, status } = await run(RESULT, signed(sample('CALL_RESULT', 'confirmed')), w);
  assert.ok(trace.includes('step_result_router→order not updated'));
  assert.equal(status, 422); assert.deepEqual([res.ok, res.status], [false, 400]);
  assert.deepEqual(w.log, ['POST activity']); assert.equal(w.db.activity[0].Level, 'Error'); assert.match(w.db.activity[0].Detail, /HTTP 400/);
  assert.equal(w.db.calls[0].Outcome, 'Requested'); assert.equal(w.sent.length, 0);
});

for (const [label, sampleName, chat, step] of [['kitchen', 'confirmed', KITCHEN_CHAT, 'step_confirmed_telegram'], ['owner', 'not_confirmed', OWNER_CHAT, 'step_cancelled_telegram']]) {
  test(`CALL_RESULT ${label} Telegram throws after the activity ⇒ order, call and activity already saved; the run stops at the send`, async () => {
    const w = pending({ failTg: [chat] });
    await runStops(RESULT, signed(sample('CALL_RESULT', sampleName)), w, step);
    assert.deepEqual(w.log, ['PATCH orders', 'PATCH calls', 'POST activity']);
    assert.notEqual(w.db.orders[0].Status, 'Calling'); assert.notEqual(w.db.calls[0].Outcome, 'Requested'); assert.equal(w.db.activity.length, 1);
  });
}

test('end to end: the order_id + signed callback_webhook the AI Calling Agent received are what CALL_RESULT applies', async () => {
  const w = world(); await run(INTAKE, keyed('zomato', sample('ORDER_INTAKE', 'zomato')), w);
  const v = w.voice[0]; await run(RESULT, { order_id: v.order_id, confirmed: true, transcript: 'Haan', duration: '52', __query: queryOf(v.callback_webhook) }, w);
  assert.equal(w.db.orders[0].Status, 'Confirmed - Preparing'); assert.equal(w.db.calls[0].Outcome, 'Confirmed'); assert.equal(w.db.calls[0].Duration_Sec, 52);
  assert.deepEqual(w.sent.at(-1), { chat_id: KITCHEN_CHAT, message: L.kitchenConfirmedText(w.db.orders[0]) });
});

// CALL_RESULT acts only on an order that is New or Calling. Any later callback updates the call row (history stays true), writes a
// Warning activity and answers ok: true, outcome "stale" — it never patches the order and never sends a Telegram.
for (const [label, status, body, outcome] of [
  ['late "not confirmed" after a manual confirm', 'Confirmed - Preparing', { order_id: 'ORD-2026-0413', confirmed: false, transcript: 'Late: not answered', duration: 0 }, 'Not Confirmed'],
  ['duplicate "confirmed"', 'Confirmed - Preparing', { order_id: 'ORD-2026-0413', confirmed: true, transcript: 'Second callback', duration: 41 }, 'Confirmed'],
  ['late "confirmed" on a Ready order', 'Ready', { order_id: 'ORD-2026-0413', confirmed: true }, 'Confirmed'],
]) {
  test(`CALL_RESULT stale: ignores a ${label} — order untouched, nothing sent, call row updated, Warning, outcome stale`, async () => {
    const w = world({ orders: [{ ...ORDER, Status: status, Confirmed_At: '2026-11-30T07:00:00.000Z' }], calls: [{ ...CALL }] });
    const { res } = await run(RESULT, signed(body), w);
    assert.equal(w.db.orders[0].Status, status); assert.equal(w.db.orders[0].Cancel_Reason, undefined);
    assert.equal(w.sent.length, 0);
    assert.deepEqual(w.log, ['PATCH calls', 'POST activity']);
    assert.equal(w.db.calls[0].Outcome, outcome);
    if (body.transcript) assert.equal(w.db.calls[0].Transcript, body.transcript);
    assert.deepEqual(w.db.activity.map((a) => [a.Level, a.Event, a.Order_ID]), [['Warning', `Late call result ignored — order already ${status}`, 'ORD-2026-0413']]);
    assert.deepEqual([res.ok, res.outcome], [true, 'stale']);
    assert.equal(res.Status, undefined, "SA-02: the stale answer does not reveal the order's Status");
  });
}

// ═════════════ 4. DELIVERY, run by flow_sim (built by tools/build_order_flows.py) ═════════════
const APP_URL = 'https://app.test';
const REVIEW_LINK = 'https://g.page/r/spice-route-kitchen-pune/review';
const call = (action, extra = {}) => ({ action, Order_ID: 'ORD-2026-0413', app_url: APP_URL, inbound_token: TOKEN, company_name: 'Spice Route Kitchen', _who: 'imran@x.test', ...extra });
const deliver = (extra = {}) => call('deliver', { To: '+91 98812 66540', Delivered_By: 'Imran Shaikh', ...extra });
const atStage = (s, opts = {}) => world({ orders: [{ ...ORDER, Status: s }], ...opts });
const NOTE = L.deliveryNoteText({ Order_ID: 'ORD-2026-0413', Delivered_By: 'Imran Shaikh', Customer_Name: 'Meera Iyer', phone: '+919881266540', review_link: REVIEW_LINK });

test('DELIVERY deliver ok: saved Delivered (Review_Sent No) FIRST → owner Telegram note (name, phone, review link) → Review_Sent Yes only AFTER the send', async () => {
  const w = atStage('Ready'); const { res, trace, status } = await run(DELIVERY, deliver(), w);
  assert.ok(trace.includes('step_router→delivered'));
  assert.deepEqual(w.log, ['PATCH orders', `TG ${OWNER_CHAT}`, 'PATCH orders']);
  assert.deepEqual([w.patches[0].data.Status, w.patches[0].data.Review_Sent, w.patches[0].data.Delivered_By, !!w.patches[0].data.Delivered_At], ['Delivered', 'No', 'Imran Shaikh', true]);
  assert.deepEqual(w.patches[1].data, { Review_Sent: 'Yes' });
  assert.deepEqual(w.sent, [{ chat_id: OWNER_CHAT, message: NOTE }]);
  assert.equal(NOTE, `Order ORD-2026-0413 delivered by Imran Shaikh — please ask Meera Iyer (+919881266540) for a review: ${REVIEW_LINK}`);
  assert.deepEqual([w.db.orders[0].Status, w.db.orders[0].Review_Sent], ['Delivered', 'Yes']);
  assert.equal(status, 200); assert.deepEqual([res.ok, res.action, res.Order_ID, res.review_sent], [true, 'deliver', 'ORD-2026-0413', 'Yes']);
});

test('DELIVERY: the customer name in the owner note is HTML-escaped', async () => {
  const w = world({ orders: [{ ...ORDER, Status: 'Ready', Customer_Name: 'Meera <b>&</b>' }] }); await run(DELIVERY, deliver(), w);
  assert.ok(w.sent[0].message.includes('please ask Meera &lt;b&gt;&amp;&lt;/b&gt; (+919881266540)'));
});

test('DELIVERY deliver refused (400: the order is not Ready) ⇒ nothing sent, activity Error (Source DELIVERY), ok false with status + reason', async () => {
  const w = atStage('Confirmed - Preparing'); const { res, trace } = await run(DELIVERY, deliver(), w);
  assert.ok(trace.includes('step_router→refused'));
  assert.equal(w.sent.length, 0); assert.equal(w.db.orders[0].Status, 'Confirmed - Preparing');
  assert.deepEqual(w.db.activity.map((a) => [a.Level, a.Source, a.Order_ID]), [['Error', 'DELIVERY', 'ORD-2026-0413']]);
  assert.deepEqual([res.ok, res.status], [false, 400]); assert.match(res.error, /cannot move from Confirmed - Preparing to Delivered/);
});

test('DELIVERY deliver for an unknown order (404) or a 500 ⇒ refused, nothing sent', async () => {
  for (const w of [world({ orders: [] }), atStage('Ready', { orderPatchStatus: 500 })]) {
    const { res } = await run(DELIVERY, deliver(), w);
    assert.equal(res.ok, false); assert.equal(w.sent.length, 0); assert.ok([404, 500].includes(res.status));
  }
});

test('DELIVERY owner Telegram throws ⇒ order Delivered but Review_Sent stays No (the run stops at the send)', async () => {
  const w = atStage('Ready', { failTg: [OWNER_CHAT] });
  await runStops(DELIVERY, deliver(), w, 'step_review_telegram');
  assert.deepEqual(w.log, ['PATCH orders']); assert.deepEqual([w.db.orders[0].Status, w.db.orders[0].Review_Sent], ['Delivered', 'No']);
});

test('DELIVERY deliver with the owner chat id unset ⇒ Delivered, no send attempted, Warning, Review_Sent No', async () => {
  const w = atStage('Ready'); const { res, trace } = await run(viaDoor(load('DELIVERY')), deliver(), w);
  assert.ok(trace.includes('step_router→delivered, no owner chat'));
  assert.equal(w.sent.length, 0); assert.deepEqual([w.db.orders[0].Status, w.db.orders[0].Review_Sent], ['Delivered', 'No']);
  assert.equal(w.db.activity[0].Level, 'Warning'); assert.match(w.db.activity[0].Event, /telegram_owner_chat_id/);
  assert.deepEqual([res.ok, res.review_sent], [true, 'No']);
});

test('DELIVERY ready ok / ready refused — no Telegram either way', async () => {
  const w = atStage('Confirmed - Preparing'); const { res } = await run(DELIVERY, call('ready'), w);
  assert.deepEqual([res.ok, res.action, w.db.orders[0].Status, w.sent.length], [true, 'ready', 'Ready', 0]);
  assert.equal(w.db.orders[0].Review_Sent, 'No');
  const r = atStage('New'); const { res: bad } = await run(DELIVERY, call('ready'), r);
  assert.deepEqual([bad.ok, bad.status, r.db.orders[0].Status, r.sent.length], [false, 400, 'New', 0]); assert.equal(r.db.activity[0].Level, 'Error');
});

test('DELIVERY unknown action ⇒ Return 400; the patch carried no token (the app answered 403, nothing written)', async () => {
  const w = atStage('Ready'); const { res, status } = await run(DELIVERY, call('cancel'), w);
  assert.equal(status, 400); assert.deepEqual([res.ok, res.error], [false, 'unknown action']);
  assert.deepEqual(w.denied, ['PATCH orders']); assert.equal(w.db.orders[0].Status, 'Ready'); assert.equal(w.sent.length, 0);
});

// ═════════════ 5. structure: the new Studio draws no dangling Failure branch ═════════════
const FLOWS = ['ORDER_INTAKE', 'CALL_RESULT', 'DELIVERY'];
const allNodes = (flow) => Object.values(byName(flow));
const pathsOf = (flow) => {
  const out = []; const walk = (node, acc) => {
    for (let x = node; x; x = x.nextAction) {
      acc = [...acc, x];
      if (x.type === 'ROUTER') { x.children.forEach((c, i) => { if (c) walk(c, acc); else if (x.nextAction) walk(x.nextAction, [...acc]); else out.push(acc); }); return; }
    }
    out.push(acc);
  };
  walk(load(flow).template.trigger, []); return out;
};
test('structure: no step has continueOnFailure true; retry off; every http step is failureMode continue_all, stopFlow false', () => {
  for (const f of FLOWS) for (const x of allNodes(load(f))) {
    const h = x.settings?.errorHandlingOptions; if (!h) continue;
    assert.equal(h.continueOnFailure?.value, false, `${f}.${x.name}: continueOnFailure must be false (the new Studio draws an empty Failure branch)`);
    assert.equal(h.retryOnFailure?.value, false, `${f}.${x.name}: retry off (nothing sent twice)`);
    if (String(x.settings.pieceName).endsWith('tool-http')) assert.deepEqual([x.settings.input.failureMode, x.settings.input.stopFlow], ['continue_all', false], `${f}.${x.name}`);
  }
});
test('structure: no pucho-whatsapp, Sarvam or whatsapp_account left; Telegram steps in the export shape (HTML); voiceCall in the export shape', () => {
  for (const f of FLOWS) {
    const text = JSON.stringify(load(f)).toLowerCase();
    for (const bad of ['pucho-whatsapp', 'sarvam', 'whatsapp_account', 'whatsapp_template']) assert.ok(!text.includes(bad), `${f} still mentions ${bad}`);
    const tg = allNodes(load(f)).filter((x) => x.settings?.pieceName === '@puchoaistudio/tool-telegram-bot');
    assert.ok(tg.length >= 1, `${f} has a Telegram step`);
    for (const x of tg) {
      assert.deepEqual([x.settings.pieceVersion, x.settings.actionName], ['^2.0.1', 'send_text_message'], x.name);
      assert.deepEqual(Object.keys(x.settings.input), ['auth', 'format', 'chat_id', 'message', 'web_page_preview'], x.name);
      assert.deepEqual([x.settings.input.auth, x.settings.input.format, x.settings.input.web_page_preview], ['', 'HTML', false], x.name);
      assert.match(x.settings.input.chat_id, /^\{\{step_\w+\['\w+'\]\}\}$/, `${x.name}: chat_id is a constant / CODE output`);
      assert.match(x.settings.input.message, /^\{\{step_\w+\['\w+'\]\}\}$/, `${x.name}: the message is HTML built (and escaped) in CODE`);
    }
  }
  const voice = allNodes(load('ORDER_INTAKE')).filter((x) => x.settings?.pieceName === '@puchoaistudio/tool-ai-voice-call');
  assert.equal(voice.length, 2, 'one voiceCall per calling tail');
  for (const x of voice) {
    assert.deepEqual([x.settings.pieceVersion, x.settings.actionName, x.settings.input.aiVoiceCall], ['^2.4.4', 'voiceCall', ''], x.name);
    assert.deepEqual(Object.keys(x.settings.input.connectionDetails), ['name', 'phone_number', 'order_id', 'call_id', 'items_summary', 'total_amount', 'language', 'callback_webhook']);
  }
  assert.ok(!allNodes(load('CALL_RESULT')).some((x) => /team/.test(x.name)) && !allNodes(load('ORDER_INTAKE')).some((x) => /team/.test(x.name)), 'no team read');
});
test('structure: every path ends in a Return, ≤ 14 steps; every router decision reads a CODE output or an http status', () => {
  for (const f of FLOWS) {
    const ps = pathsOf(f); assert.ok(ps.length >= 4, f);
    for (const p of ps) {
      const last = p.at(-1); assert.equal(last.settings?.actionName, 'return_response', `${f}: ${p.map((x) => x.name).join(' → ')}`);
      assert.ok(p.length <= 14, `${f}: ${p.length} steps: ${p.map((x) => x.name).join(' → ')}`);
    }
    const nodes = byName(load(f));
    for (const r of allNodes(load(f)).filter((x) => x.type === 'ROUTER'))
      for (const b of r.settings.branches) for (const g of b.conditions || []) for (const c of g) {
        const step = (String(c.firstValue).match(/^\{\{(\w+)\[/) || [])[1]; const src = nodes[step];
        assert.ok(src && (src.type === 'CODE' || (String(src.settings.pieceName).endsWith('tool-http') && /\['status'\]\}\}$/.test(c.firstValue)) || /\['body'\]\[0\]/.test(c.firstValue)),
          `${f}.${r.name}/${b.branchName}: decides on ${c.firstValue}`);
      }
  }
});

test('the unmodified flows run on flow_sim\'s own /api/data door with every sample, no wiring failure', async () => {
  for (const [name, flow] of [['ORDER_INTAKE', load('ORDER_INTAKE')], ['CALL_RESULT', load('CALL_RESULT')]])
    for (const f of fs.readdirSync(path.join(ROOT, 'workflows', name, 'samples'))) {
      const r = await simulate(flow, sample(name, f.replace(/\.json$/, '')));
      assert.deepEqual(r.failures, [], `${name}/${f}: ${r.failures.join('\n')}`); assert.equal(r.responses.length, 1, `${name}/${f}`);
    }
  for (const [name, flow] of [['ORDER_INTAKE', configure(load('ORDER_INTAKE'))], ['CALL_RESULT', configure(load('CALL_RESULT'))]])
    for (const f of fs.readdirSync(path.join(ROOT, 'workflows', name, 'samples'))) {
      const s0 = sample(name, f.replace(/\.json$/, '')); const body = name === 'ORDER_INTAKE' ? keyed(L.detectChannel(s0).toLowerCase(), s0) : signed(s0);
      const r = await simulate(flow, body);
      assert.deepEqual(r.failures, [], `${name}/${f} (configured): ${r.failures.join('\n')}`); assert.equal(r.responses.length, 1, `${name}/${f}`);
    }
  for (const body of [deliver(), call('ready'), call('nope')]) for (const flow of [load('DELIVERY'), configure(load('DELIVERY'))]) {
    const r = await simulate(flow, body); assert.deepEqual(r.failures, [], r.failures.join('\n')); assert.equal(r.responses.length, 1);
  }
});

// ═════════════ 6. security rounds 1 + 2 (docs/security-audit.md) ═════════════
test('SA-02 lib: the pure-JS SHA-256 / HMAC-SHA256 (Studio CODE has no node:crypto) equals node:crypto', () => {
  const cases = ['', 'abc', 'Website|WEB-1049', 'ज़ोमैटो|ZOM-7781204 — ₹786', 'x'.repeat(55), 'y'.repeat(56), 'z'.repeat(64), 'q'.repeat(1000)];
  for (const m of cases) assert.equal(L.sha256Hex(m), crypto.createHash('sha256').update(m, 'utf8').digest('hex'), `sha256 ${m.length}`);
  for (const key of ['k', SECRET, 'K'.repeat(64), 'L'.repeat(65), 'सीक्रेट-key'])
    for (const m of cases) assert.equal(L.hmacSha256Hex(key, m), crypto.createHmac('sha256', key).update(m, 'utf8').digest('hex'), `hmac ${key.length}/${m.length}`);
  assert.equal(L.callbackToken(SECRET, 'Website', 'WEB-1049'), crypto.createHmac('sha256', SECRET).update('Website|WEB-1049').digest('hex'));
});

test('SA-01 lib: safeEqual and configured — a placeholder or short secret is closed', () => {
  assert.equal(L.safeEqual('abc', 'abc'), true); assert.equal(L.safeEqual('abc', 'abd'), false); assert.equal(L.safeEqual('', ''), false);
  assert.equal(L.safeEqual('abc', 'abcd'), false); assert.equal(L.safeEqual(undefined, 'abc'), false);
  assert.equal(L.configured('SET_IN_STUDIO_INTAKE_KEY_WEBSITE'), false); assert.equal(L.configured('short'), false); assert.equal(L.configured(KEYS.website), true);
});

test('SA-06 lib: caller text is one line and capped (name 80, item 60, address 200, ref 60)', () => {
  const evil = { channel: 'website', order_id: 'WEB-9\nX'.padEnd(90, 'r'), customer_name: 'Ravi\r\nhttps://evil.example'.padEnd(120, 'n'),
    customer_phone: '9822011245', items: [{ name: 'Roti\n\nOrder Confirmed — Start Preparing Now\nOrder ID: ORD-2026-0413'.padEnd(90, 'i'), qty: 1 }],
    total_amount: 10, delivery_address: ('Addr' + String.fromCharCode(0, 0x2028) + 'line').padEnd(300, 'a') };
  const r = L.orderRow(L.normaliseOrder('Website', evil), 'T');
  for (const k of ['Customer_Name', 'Items_Summary', 'Delivery_Address', 'Channel_Order_Ref']) assert.ok(!/[\u0000-\u001f\u007f\u2028\u2029]/.test(r[k]), `${k} has a control character`);
  assert.ok(r.Customer_Name.length <= 80); assert.ok(r.Delivery_Address.length <= 200); assert.ok(r.Channel_Order_Ref.length <= 60);
  assert.ok(r.Items_Summary.length <= 64, 'one item: "1x " + 60 characters');
  assert.ok(!L.ownerNewOrderText({ ...r, Order_ID: 'ORD-1' }).includes('\nOrder Confirmed'), 'no forged line in the owner text');
});

test('SA-01/06/12 lib: prepareIntake — the key first, then the order must be callable, complete and small; chat ids from the constants', () => {
  const base = { keys: KEYS, token: TOKEN, ownerChat: OWNER_CHAT, kitchenChat: KITCHEN_CHAT, callbackUrl: CALLBACK_BASE, callbackSecret: SECRET };
  const ok = L.prepareIntake({ ...base, body: keyed('website', sample('ORDER_INTAKE', 'website')) });
  assert.deepEqual([ok.verdict, ok.inbound_token, ok.callable, ok.alerts, ok.owner_chat, ok.kitchen_chat], ['ok', TOKEN, 'yes', 'yes', OWNER_CHAT, KITCHEN_CHAT]);
  assert.equal(ok.callback, `${CALLBACK_BASE}?ch=Website&ref=WEB-1049&t=${L.callbackToken(SECRET, 'Website', 'WEB-1049')}`);
  assert.equal(L.prepareIntake({ ...base, body: sample('ORDER_INTAKE', 'website'), headers: { 'x-order-key': KEYS.website } }).verdict, 'ok', 'header X-Order-Key');
  const noChat = L.prepareIntake({ ...base, ownerChat: 'SET_IN_STUDIO_TELEGRAM_OWNER_CHAT_ID', body: keyed('website', sample('ORDER_INTAKE', 'website')) });
  assert.deepEqual([noChat.alerts, noChat.owner_chat], ['no', '']); assert.match(noChat.alert_note, /telegram_owner_chat_id/);
  for (const [why, body, keys] of [['no key', sample('ORDER_INTAKE', 'website'), KEYS], ['wrong key', { ...sample('ORDER_INTAKE', 'website'), key: 'nope-nope-nope-nope-nope' }, KEYS],
    ['the Zomato key on a Website order', { ...sample('ORDER_INTAKE', 'website'), key: KEYS.zomato }, KEYS],
    ['a placeholder key', { ...sample('ORDER_INTAKE', 'website'), key: 'SET_IN_STUDIO_INTAKE_KEY_WEBSITE' }, { ...KEYS, website: 'SET_IN_STUDIO_INTAKE_KEY_WEBSITE' }]]) {
    const u = L.prepareIntake({ ...base, keys, body });
    assert.deepEqual([u.verdict, u.inbound_token, u.callable, u.Customer_Phone, u.owner_chat], ['unauthorised', '', 'no', '', ''], why);
  }
  const bad = (body) => L.prepareIntake({ ...base, body });
  assert.match(bad(keyed('zomato', { channel: 'zomato', order: { customer: { name: 'A', mobile: '9822011245' }, items: [{ name: 'X', quantity: 1 }] } })).error, /order id/);
  assert.match(bad(keyed('swiggy', { channel: 'swiggy', order: { customer: { name: 'A', contact_number: '9822011245' }, order_items: [{ name: 'X' }] } })).error, /order id/);
  assert.match(bad(keyed('website', { ...sample('ORDER_INTAKE', 'website'), customer_phone: '' })).error, /phone/);
  assert.match(bad(keyed('website', { ...sample('ORDER_INTAKE', 'website'), items: [] })).error, /items/);
  assert.match(bad(keyed('website', { ...sample('ORDER_INTAKE', 'website'), items: Array.from({ length: 31 }, () => ({ name: 'Roti', qty: 1 })) })).error, /30 items/);
  assert.match(bad(keyed('website', { ...sample('ORDER_INTAKE', 'website'), notes: 'x'.repeat(20000) })).error, /too large/);
  for (const b of [bad(keyed('website', { ...sample('ORDER_INTAKE', 'website'), items: [] }))]) assert.deepEqual([b.verdict, b.inbound_token], ['invalid', '']);
  for (const [p, c] of [['+919822011245', 'yes'], ['9822011245', 'yes'], ['+447700900123', 'no'], ['+915822011245', 'no']]) {
    const r = bad(keyed('website', { ...sample('ORDER_INTAKE', 'website'), customer_phone: p }));
    assert.deepEqual([r.verdict, r.callable, !!r.callback], ['ok', c, c === 'yes'], p);
  }
  const noSecret = L.prepareIntake({ ...base, callbackSecret: 'SET_IN_STUDIO_CALLBACK_SECRET', body: keyed('website', sample('ORDER_INTAKE', 'website')) });
  assert.deepEqual([noSecret.verdict, noSecret.callable, noSecret.callback], ['ok', 'no', ''], 'no call without a callback secret');
});

test('SA-01 ORDER_INTAKE: no key, a wrong key or another channel\'s key → 401, nothing written, nothing sent, no call', async () => {
  for (const [why, body] of [['no key', sample('ORDER_INTAKE', 'website')], ['wrong key', { ...sample('ORDER_INTAKE', 'website'), key: 'x'.repeat(30) }],
    ['the Website key on a Zomato order', { ...sample('ORDER_INTAKE', 'zomato'), key: KEYS.website }]]) {
    const w = world(); const { res } = await run(INTAKE, body, w);
    assert.deepEqual(res, { ok: false, error: 'unauthorised' }, why);
    assert.deepEqual([w.db.orders.length, w.db.calls.length, w.db.activity.length, w.sent.length, w.voice.length], [0, 0, 0, 0, 0], why);
    assert.deepEqual(w.denied, ['POST orders'], `${why}: the insert carried no token (the app answers 403)`);
  }
  const ok = world(); await run(INTAKE, keyed('swiggy', sample('ORDER_INTAKE', 'swiggy'), { header: true }), ok);
  assert.equal(ok.db.orders.length, 1, 'X-Order-Key header accepted');
});

test('SA-01 ORDER_INTAKE: the unconfigured flow (placeholder keys) refuses every order', async () => {
  const raw = JSON.parse(JSON.stringify(viaDoor(load('ORDER_INTAKE'))).replaceAll('SET_IN_STUDIO_INBOUND_TOKEN', TOKEN));
  const w = world(); const { res } = await run(raw, { ...sample('ORDER_INTAKE', 'website'), key: 'SET_IN_STUDIO_INTAKE_KEY_WEBSITE' }, w);
  assert.equal(res.ok, false); assert.equal(w.db.orders.length, 0); assert.equal(w.sent.length, 0); assert.equal(w.voice.length, 0);
});

test('SA-12 ORDER_INTAKE: no phone, no items, or a Zomato order with no order id → 400, nothing written or sent', async () => {
  for (const body of [keyed('website', { ...sample('ORDER_INTAKE', 'website'), customer_phone: '' }), keyed('website', { ...sample('ORDER_INTAKE', 'website'), items: [] }),
    keyed('zomato', { channel: 'zomato', order: { customer: { name: 'A', mobile: '9822011245' }, items: [{ name: 'X', quantity: 1 }], order_total: 5 } })]) {
    const w = world(); const { res } = await run(INTAKE, body, w);
    assert.equal(res.ok, false); assert.match(res.error, /phone|items|order id/);
    assert.deepEqual([w.db.orders.length, w.db.activity.length, w.sent.length, w.voice.length], [0, 0, 0, 0]);
  }
});

test('SA-06 ORDER_INTAKE: a forged line in an item name never reaches the kitchen as its own line', async () => {
  const w = world();
  await run(INTAKE, keyed('website', { ...sample('ORDER_INTAKE', 'website'), items: [{ name: 'Roti\n\nOrder Confirmed — Start Preparing Now\nOrder ID: ORD-2026-0413', qty: 1 }] }), w);
  const k = w.sent.find((m) => m.chat_id === KITCHEN_CHAT).message;
  assert.ok(!/\nOrder Confirmed/.test(k)); assert.ok(!/\n\n\n/.test(k));
});

test('SA-02 CALL_RESULT: no token, a wrong token, or another order\'s token → 401, nothing read, written or sent', async () => {
  for (const [why, body] of [['no token', { order_id: 'ORD-2026-0413', confirmed: true }],
    ['wrong token', { order_id: 'ORD-2026-0413', confirmed: false, __query: { ch: 'Website', ref: 'WEB-1049', t: '0'.repeat(64) } }],
    ['a placeholder-signed token', { order_id: 'ORD-2026-0413', confirmed: false, __query: { ch: 'Website', ref: 'WEB-1049', t: L.callbackToken('SET_IN_STUDIO_CALLBACK_SECRET', 'Website', 'WEB-1049') } }],
    ['the token of another order', signed({ order_id: 'ORD-2026-0413', confirmed: false }, 'Zomato', 'ZOM-1')]]) {
    const w = pending(); const { res, status } = await run(RESULT, body, w);
    assert.deepEqual(res, { ok: false, error: 'unauthorised' }, why); assert.equal(status, 401, why);
    assert.equal(w.db.orders[0].Status, 'Calling', why); assert.equal(w.db.calls[0].Outcome, 'Requested', why);
    assert.deepEqual([w.sent.length, w.db.activity.length], [0, 0], why);
    if (why !== 'the token of another order') assert.deepEqual(w.reads, [], `${why}: nothing read (the reads carried no token)`);
  }
});

test('SA-02 CALL_RESULT: the unconfigured flow (placeholder secret) refuses every callback', async () => {
  const raw = JSON.parse(JSON.stringify(viaDoor(load('CALL_RESULT'))).replaceAll('SET_IN_STUDIO_INBOUND_TOKEN', TOKEN)
    .replaceAll("{{trigger['queryParams']}}", "{{trigger['body']['__query']}}"));
  const w = pending(); const body = { order_id: 'ORD-2026-0413', confirmed: false, __query: { ch: 'Website', ref: 'WEB-1049', t: L.callbackToken('SET_IN_STUDIO_CALLBACK_SECRET', 'Website', 'WEB-1049') } };
  const { res } = await run(raw, body, w);
  assert.equal(res.ok, false); assert.equal(w.db.orders[0].Status, 'Calling'); assert.equal(w.sent.length, 0);
});

test('SA-20 lib: callResult fails closed — a verified token but no orders row for the Order_ID is refused (unknown order)', () => {
  const auth = L.verifyCallback({ query: { ch: 'Website', ref: 'WEB-1049', t: L.callbackToken(SECRET, 'Website', 'WEB-1049') }, secret: SECRET, token: TOKEN });
  const body = { order_id: 'ORD-2026-0413', confirmed: true };
  for (const [why, orders] of [['the read errored (no rows)', []], ['no row for this Order_ID', [{ ...ORDER, Order_ID: 'ORD-2026-0001' }]]]) {
    const r = L.callResult(body, CHATS, 'T', orders, auth);
    assert.deepEqual([r.valid, r.input], [false, 'unknown'], why);
  }
  assert.deepEqual([L.callResult(body, CHATS, 'T', [{ ...ORDER }], auth).valid, L.callResult(body, CHATS, 'T', [{ ...ORDER }], auth).input], [true, 'valid']);
  assert.equal(L.callResult(body, CHATS, 'T', [{ ...ORDER, Channel_Order_Ref: 'WEB-2' }], auth).input, 'unauthorised', 'a token for another order');
});

for (const [label, opts, orderId] of [['the orders read answers 500', { ordersStatus: 500 }, 'ORD-2026-0413'],
  ['the Order_ID is not in the orders table', {}, 'ORD-2026-9999']]) {
  test(`SA-20 CALL_RESULT unknown: fails closed when ${label} — no patch, nothing sent, Error activity, Return 404`, async () => {
    const w = pending(opts); const { res, status } = await run(RESULT, signed({ order_id: orderId, confirmed: true, transcript: 'x', duration: 3 }), w);
    assert.deepEqual(w.log, ['POST activity'], 'no PATCH on orders or calls');
    assert.equal(w.db.orders[0].Status, 'Calling'); assert.equal(w.db.calls[0].Outcome, 'Requested'); assert.equal(w.sent.length, 0);
    assert.deepEqual(w.db.activity.map((a) => [a.Level, a.Source]), [['Error', 'CALL_RESULT']]);
    assert.deepEqual([res.ok, res.error, status], [false, 'unknown order', 404]);
  });
}
