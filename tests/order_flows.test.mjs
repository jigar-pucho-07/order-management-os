// order_flows.test.mjs — node --test tests/order_flows.test.mjs
// 1. the rules library (app/src/custom/flows/order-flow-lib.js) with Website / Zomato / Swiggy payloads shaped as the n8n Code nodes expect;
// 2. the real flow JSON (workflows/ORDER_INTAKE, workflows/CALL_RESULT) run by the kit's flow_sim with fakes that fail like the real
//    services: the app's /api/data door (numbering, the 409 on Channel + Channel_Order_Ref, the stage machine, 404), pucho-whatsapp
//    (refuses an empty `to`), the Sarvam bridge.
// flow_sim answers every /api/data URL itself (an empty table, every write accepted). To make the door refuse like the app does, the
// test routes the flow's /api/data/ URLs to /api/door/ in memory, so the fake app below answers them. The flow files are not changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as L from '../app/src/custom/flows/order-flow-lib.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const KIT = process.env.PUCHO_OS || 'C:/pucho/k512';
const { simulate, ServiceError } = await import(pathToFileURL(path.join(KIT, 'flow', 'flow_sim.mjs')).href);
const load = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'workflows', name, `${name}.json`), 'utf8'));
const sample = (name, s) => JSON.parse(fs.readFileSync(path.join(ROOT, 'workflows', name, 'samples', `${s}.json`), 'utf8'));
const viaDoor = (flow) => JSON.parse(JSON.stringify(flow).replaceAll('/api/data/', '/api/door/'));
// Security round 1 (SA-01/02/07): the flows hold SET_IN_STUDIO_* placeholders, and a placeholder key or secret is CLOSED. The tests
// configure an in-memory copy the way a person does in Studio's constants step, and - because flow_sim's trigger has no query string
// or headers - route `trigger['queryParams']` / `trigger['headers']` to body.__query / body.__headers. The flow files are not changed.
const TOKEN = 'test-inbound-token-0123456789abcdef';
const KEYS = { website: 'test-key-website-0123456789', zomato: 'test-key-zomato-0123456789', swiggy: 'test-key-swiggy-0123456789' };
const SECRET = 'test-callback-secret-0123456789abcdef';
const BRIDGE = 'https://bridge.test/api/sarvam/initiate-call';
const configure = (flow) => JSON.parse(JSON.stringify(flow)
  .replaceAll('SET_IN_STUDIO_INBOUND_TOKEN', TOKEN).replaceAll('SET_IN_STUDIO_INTAKE_KEY_WEBSITE', KEYS.website)
  .replaceAll('SET_IN_STUDIO_INTAKE_KEY_ZOMATO', KEYS.zomato).replaceAll('SET_IN_STUDIO_INTAKE_KEY_SWIGGY', KEYS.swiggy)
  .replaceAll('SET_IN_STUDIO_CALLBACK_SECRET', SECRET).replaceAll('SET_IN_STUDIO_SARVAM_BRIDGE_URL', BRIDGE)
  .replaceAll("{{trigger['queryParams']}}", "{{trigger['body']['__query']}}").replaceAll("{{trigger['headers']}}", "{{trigger['body']['__headers']}}"));
const INTAKE = configure(viaDoor(load('ORDER_INTAKE')));
const RESULT = configure(viaDoor(load('CALL_RESULT')));
const CALLBACK_BASE = 'SET_IN_STUDIO_CALL_RESULT_WEBHOOK_URL';
/** An order body as a channel posts it: with its channel's key in the body (or, with header: true, in X-Order-Key). */
const keyed = (ch, body, { header = false } = {}) => (header ? { ...body, __headers: { 'X-Order-Key': KEYS[ch] } } : { ...body, key: KEYS[ch] });
/** A call result as the bridge posts it to the signed callback URL ORDER_INTAKE gave it. */
const signed = (body, ch = 'Website', ref = 'WEB-1049') => ({ ...body, __query: { ch, ref, t: L.callbackToken(SECRET, ch, ref) } });
const queryOf = (url) => Object.fromEntries(new URL(url, 'https://x.test').searchParams);

const TEAM = [
  { Member_ID: 'TM-2026-0001', Name: 'Anjali Kulkarni', Role: 'Owner', WhatsApp: '+919822000111', Order_Alerts: 'Yes', Active: 'Yes' },
  { Member_ID: 'TM-2026-0002', Name: 'Ramesh Pawar', Role: 'Kitchen', WhatsApp: '+919822000222', Order_Alerts: 'Yes', Active: 'Yes' },
  { Member_ID: 'TM-2026-0005', Name: 'Old Cook', Role: 'Kitchen', WhatsApp: '+919822000999', Order_Alerts: 'Yes', Active: 'No' },
  { Member_ID: 'TM-2026-0003', Name: 'Imran Shaikh', Role: 'Delivery', WhatsApp: '+919822000333', Order_Alerts: 'No', Active: 'Yes' },
];

// ── a fake app + services that refuse what the real ones refuse ──
const IDS = { orders: ['Order_ID', 'ORD-'], calls: ['Call_ID', 'CALL-'], activity: ['Activity_ID', 'ACT-'], team: ['Member_ID', 'TM-'] };
const MOVES = { New: ['Calling', 'Confirmed - Preparing', 'Cancelled - Not Confirmed'], Calling: ['Confirmed - Preparing', 'Cancelled - Not Confirmed'],
  'Confirmed - Preparing': ['Ready', 'Cancelled - Not Confirmed'], Ready: ['Delivered'] };
function world({ team = TEAM, orders = [], calls = [], failWa = [], bridgeFails = false, refuseOrders = false, failOrdersRead = false } = {}) {
  const db = { orders: [...orders], calls: [...calls], activity: [], team: [...team] }; const n = { orders: orders.length, calls: 0, activity: 0 };
  const sent = [], bridge = [], denied = [], reads = [], writes = [];
  const clean = (r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined));
  async function fake(piece, inputs) {
    if (piece === 'pucho-whatsapp:send_text_message') {
      if (!inputs.to) throw new ServiceError(400, 'to is required');
      if (failWa.includes(inputs.to)) throw new ServiceError(500, 'WhatsApp provider refused the message');
      sent.push({ to: inputs.to, message: inputs.message }); return { success: true, message_id: `wamid.${sent.length}` };
    }
    if (piece !== 'http:send_request') return undefined;
    const url = String(inputs.url || '');
    if (!url) throw new ServiceError(400, 'url is required');   // the http piece sends nothing without a URL (how ORDER_INTAKE skips the bridge)
    if (!url.includes('/api/door/')) {   // the Sarvam bridge
      bridge.push(inputs.body?.data); if (bridgeFails) throw new ServiceError(502, 'bridge unavailable'); return { status: 200, headers: {}, body: { ok: true } };
    }
    assert.match(String(inputs.headers?.Authorization), /^Bearer /, 'every /api/data call carries the inbound token');
    const entity = url.split('/api/door/')[1]; const [idc, prefix] = IDS[entity]; const m = String(inputs.method).toUpperCase();
    if (inputs.headers.Authorization !== `Bearer ${TOKEN}`) { denied.push(`${m} ${entity}`); throw new ServiceError(403, '{"error":"closed"}'); }   // the app: a wrong or empty token is closed
    if (m === 'GET') {
      if (entity === 'orders' && failOrdersRead) throw new ServiceError(504, '{"error":"timeout"}');   // SA-20: the orders read fails
      reads.push(entity); return { status: 200, headers: {}, body: db[entity] };
    }
    writes.push(`${m} ${entity}`);
    assert.ok(inputs.body && 'data' in inputs.body, 'the JSON sits in body.data');
    const data = clean(inputs.body.data);
    if (m === 'POST') {
      if (entity === 'orders' && refuseOrders) throw new ServiceError(400, '{"ok":false,"errors":{"Customer_Phone":"must be a phone number"}}');
      if (entity === 'orders' && db.orders.some((o) => o.Channel === data.Channel && o.Channel_Order_Ref === data.Channel_Order_Ref)) throw new ServiceError(409, '{"ok":false,"errors":{"Channel":"already exists"}}');
      const id = data[idc] || `${prefix}2026-${String(++n[entity]).padStart(4, '0')}`;
      if (db[entity].some((r) => r[idc] === id)) throw new ServiceError(409, `{"ok":false,"errors":{"${idc}":"already exists"}}`);
      const row = { ...data, [idc]: id }; db[entity].push(row); return { status: 201, headers: {}, body: [row] };
    }
    if (m === 'PATCH') {
      const id = String(inputs.queryParams?.[idc] || '').replace(/^eq\./, ''); const row = db[entity].find((r) => r[idc] === id);
      if (!row) throw new ServiceError(404, '{"error":"not found"}');
      if (entity === 'orders' && data.Status && data.Status !== row.Status && !(MOVES[row.Status] || []).includes(data.Status)) throw new ServiceError(400, `{"ok":false,"errors":{"Status":"cannot move from ${row.Status} to ${data.Status}"}}`);
      if (data.Status === 'Cancelled - Not Confirmed' && !data.Cancel_Reason) throw new ServiceError(400, '{"ok":false,"errors":{"Cancel_Reason":"required"}}');
      Object.assign(row, data); return { status: 200, headers: {}, body: [row] };
    }
    throw new Error(`unexpected ${m}`);
  }
  return { db, sent, bridge, denied, reads, writes, fake };
}
const run = async (flow, body, w) => { const r = await simulate(flow, body, w.fake); assert.deepEqual(r.failures, [], r.failures.join('\n')); assert.equal(r.responses.length, 1); return { ...r, res: r.responses[0] }; };

// ═════════════ 1. the library ═════════════
test('detectChannel: body.channel, ?channel=, then the payload shape', () => {
  assert.equal(L.detectChannel({ channel: 'ZOMATO' }), 'Zomato');
  assert.equal(L.detectChannel({}, { channel: 'swiggy' }), 'Swiggy');
  assert.equal(L.detectChannel({ channel: 'web' }), 'Website');
  assert.equal(L.detectChannel(sample('ORDER_INTAKE', 'swiggy')), 'Swiggy');
  assert.equal(L.detectChannel({ order: { id: 1, items: [] } }), 'Zomato');
  assert.equal(L.detectChannel({ order_id: 'WEB-1', items: [] }), 'Website');
});

test('normaliseOrder reproduces the n8n Code nodes (Website, Zomato ASSUMED, Swiggy ASSUMED)', () => {
  assert.deepEqual(L.normaliseOrder('Website', sample('ORDER_INTAKE', 'website')), { order_id: 'WEB-1049', source: 'Website', customer_name: 'Meera Iyer',
    customer_phone: '98812 66540', items_summary: '1x Paneer Tikka, 2x Tandoori Roti', total_amount: 330, delivery_address: 'Royal Palms, Sus Road, Pune 411021' });
  assert.deepEqual(L.normaliseOrder('Zomato', sample('ORDER_INTAKE', 'zomato')), { order_id: '7781204', source: 'Zomato', customer_name: 'Rohan Deshpande',
    customer_phone: '+91 98220 11245', items_summary: '2x Paneer Butter Masala, 4x Butter Naan', total_amount: '786', delivery_address: 'Flat 302, Sai Heights, Baner Road, Pune 411045' });
  assert.deepEqual(L.normaliseOrder('Swiggy', sample('ORDER_INTAKE', 'swiggy')), { order_id: 'SWG-55120932', source: 'Swiggy', customer_name: 'Aditya Kale',
    customer_phone: '9765400318', items_summary: '1x Veg Thali, 1x Masala Chaas', total_amount: 289, delivery_address: 'Office 5, Baner IT Park, Pune 411045' });
  // the n8n defaults: generated ids, "1x Item", 0 total
  const z = L.normaliseOrder('Zomato', { items: [{}] }, 1700000000000);
  assert.equal(z.order_id, 'ZOM-1700000000000'); assert.equal(z.items_summary, '1x Item'); assert.equal(z.total_amount, 0);
  assert.equal(L.normaliseOrder('Swiggy', {}, 5).order_id, 'SWG-5');
  assert.equal(L.normaliseOrder('Website', {}, 5).order_id, 'WEB-5');
  // Zomato prefers order.id, Swiggy prefers order.order_id (as the n8n)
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

test('recipient: Role, Active Yes, Order_Alerts Yes and a number — from the team table, first match', () => {
  assert.deepEqual(L.recipient(TEAM, 'Kitchen'), { to: '+919822000222', name: 'Ramesh Pawar', count: 1 });
  assert.equal(L.recipient(TEAM, 'Delivery').to, '');
  assert.equal(L.recipient([], 'Owner').to, '');
  assert.equal(L.recipient([{ Role: 'owner', Active: 'yes', Order_Alerts: 'YES', WhatsApp: '9822000111' }], 'Owner').to, '+919822000111');
});

test('texts keep the n8n wording', () => {
  const r = { Order_ID: 'ORD-2026-0001', Channel_Order_Ref: 'WEB-1', Channel: 'Website', Customer_Name: 'A', Customer_Phone: '+919800000000', Items_Summary: '1x X', Total_INR: 10, Delivery_Address: 'Addr' };
  assert.match(L.ownerNewOrderText(r), /^New Order Received\nOrder ID: ORD-2026-0001 \(ref WEB-1\)\nSource: Website\n[\s\S]*Total: Rs 10\n[\s\S]*\n\nCalling customer now for order confirmation\.$/);
  assert.match(L.kitchenNewOrderText(r), /wait for Start Preparing message before cooking\.$/);
  assert.equal(L.kitchenConfirmedText(r), 'Order Confirmed — Start Preparing Now\nOrder ID: ORD-2026-0001\nItems: 1x X');
  assert.match(L.ownerNotConfirmedText(r), /^Order Not Confirmed by Customer\n[\s\S]*Order marked cancelled — please review\.$/);
});

test('stepOk / intakeOutcome: any failed send or bridge → Level Error, bridge failure → Failed call, order stays New', () => {
  assert.equal(L.stepOk({ success: true }), true); assert.equal(L.stepOk({ error: 'HTTP 500' }), false); assert.equal(L.stepOk({ status: 502 }), false); assert.equal(L.stepOk(undefined), false);
  const base = { order: { Order_ID: 'ORD-2026-0007', Channel: 'Swiggy' }, owner: {}, kitchen: {}, bridge: { status: 200 }, ownerTo: '+91', kitchenTo: '+91' };
  const ok = L.intakeOutcome(base);
  assert.deepEqual([ok.Level, ok.call_outcome, ok.order_status, ok.Call_ID], ['Info', 'Requested', 'Calling', 'CALL-ORD-2026-0007']);
  const k = L.intakeOutcome({ ...base, kitchen: { error: 'HTTP 500: x' } }); assert.equal(k.Level, 'Error'); assert.match(k.Detail, /WhatsApp kitchen: failed/);
  const b = L.intakeOutcome({ ...base, bridge: { error: 'HTTP 502' } }); assert.deepEqual([b.Level, b.call_outcome, b.order_status], ['Error', 'Failed', 'New']);
  const nr = L.intakeOutcome({ ...base, ownerTo: '' }); assert.equal(nr.Level, 'Error'); assert.match(nr.Detail, /no active owner/);
});

test('callResult: order_id required, confirmed boolean or "true"/"yes", malformed never cancels', () => {
  assert.deepEqual([true, 'true', 'yes', 'YES', 1].map(L.toConfirmed), [true, true, true, true, true]);
  assert.deepEqual([false, 'false', 'no', 0].map(L.toConfirmed), [false, false, false, false]);
  assert.equal(L.toConfirmed(undefined), null); assert.equal(L.toConfirmed('maybe'), null);
  const c = L.callResult(sample('CALL_RESULT', 'confirmed'), TEAM, 'T', [{ ...ORDER }]);   // SA-20: the order must be found
  assert.deepEqual([c.valid, c.Status, c.Confirmed_At, c.Cancel_Reason, c.Call_ID, c.Duration_Sec, c.kitchen_to], [true, 'Confirmed - Preparing', 'T', '', 'CALL-ORD-2026-0413', 41, '+919822000222']);
  const n = L.callResult(sample('CALL_RESULT', 'not_confirmed'), TEAM, 'T', [{ ...ORDER }]);
  assert.deepEqual([n.valid, n.Status, n.Cancel_Reason, n.outcome], [true, 'Cancelled - Not Confirmed', 'Customer did not confirm on the call', 'Not Confirmed']);
  assert.deepEqual([L.callResult(sample('CALL_RESULT', 'invalid')).valid, L.callResult(sample('CALL_RESULT', 'invalid')).error], [false, 'order_id is required']);
  assert.equal(L.callResult({ order_id: 'ORD-1' }).error, 'confirmed must be true or false');
  assert.equal(L.callResult({ order_id: 'x; drop table', confirmed: true }).valid, false);
});

// ═════════════ 2. ORDER_INTAKE, run by flow_sim ═════════════
for (const ch of ['website', 'zomato', 'swiggy']) {
  test(`ORDER_INTAKE happy path — ${ch}`, async () => {
    const w = world(); const { res } = await run(INTAKE, keyed(ch, sample('ORDER_INTAKE', ch)), w);
    const o = w.db.orders[0];
    assert.equal(w.db.orders.length, 1); assert.equal(o.Order_ID, 'ORD-2026-0001'); assert.equal(o.Channel, ch[0].toUpperCase() + ch.slice(1));
    assert.equal(o.Status, 'Calling');
    assert.deepEqual(w.sent, [{ to: '+919822000111', message: L.ownerNewOrderText(o) }, { to: '+919822000222', message: L.kitchenNewOrderText(o) }]);
    assert.equal(w.bridge.length, 1);
    assert.deepEqual(w.bridge[0], { order_id: 'ORD-2026-0001', customer_name: o.Customer_Name, customer_phone: o.Customer_Phone, items_summary: o.Items_Summary,
      total_amount: o.Total_INR, language: 'hi-IN',
      callback_url: `${CALLBACK_BASE}?ch=${o.Channel}&ref=${encodeURIComponent(o.Channel_Order_Ref)}&t=${L.callbackToken(SECRET, o.Channel, o.Channel_Order_Ref)}` });
    assert.deepEqual(w.db.calls.map((c) => [c.Call_ID, c.Order_ID, c.Outcome, c.Language]), [['CALL-ORD-2026-0001', 'ORD-2026-0001', 'Requested', 'hi-IN']]);
    assert.deepEqual(w.db.activity.map((a) => [a.Level, a.Source, a.Order_ID]), [['Info', 'ORDER_INTAKE', 'ORD-2026-0001']]);
    assert.equal(res.ok, true); assert.equal(res.Order_ID, 'ORD-2026-0001'); assert.equal(res.Status, 'Calling'); assert.equal(res.level, 'Info');
  });
}

test('ORDER_INTAKE: a retry (409 on Channel + Channel_Order_Ref) returns duplicate and re-sends nothing', async () => {
  const w = world(); await run(INTAKE, keyed('website', sample('ORDER_INTAKE', 'website')), w);
  const { res, trace } = await run(INTAKE, keyed('website', sample('ORDER_INTAKE', 'website')), w);
  assert.equal(res.duplicate, true); assert.equal(res.ok, true);
  assert.equal(w.db.orders.length, 1); assert.equal(w.sent.length, 2); assert.equal(w.bridge.length, 1); assert.equal(w.db.calls.length, 1); assert.equal(w.db.activity.length, 1);
  assert.ok(trace.includes('step_router→duplicate (409)'));
});

test('ORDER_INTAKE: a WhatsApp failure continues — call still requested, activity Level Error', async () => {
  const w = world({ failWa: ['+919822000222'] }); const { res } = await run(INTAKE, keyed('zomato', sample('ORDER_INTAKE', 'zomato')), w);
  assert.equal(w.sent.length, 1); assert.equal(w.bridge.length, 1); assert.equal(w.db.orders[0].Status, 'Calling');
  assert.equal(w.db.activity[0].Level, 'Error'); assert.match(w.db.activity[0].Detail, /WhatsApp kitchen: failed \(HTTP 500/);
  assert.equal(res.whatsapp_kitchen, 'failed'); assert.equal(res.level, 'Error');
});

test('ORDER_INTAKE: the Sarvam bridge fails — call Failed, order stays New, activity Error', async () => {
  const w = world({ bridgeFails: true }); const { res } = await run(INTAKE, keyed('swiggy', sample('ORDER_INTAKE', 'swiggy')), w);
  assert.equal(w.db.orders[0].Status, 'New'); assert.equal(w.db.calls[0].Outcome, 'Failed'); assert.equal(w.db.activity[0].Level, 'Error');
  assert.match(w.db.activity[0].Event, /NOT requested/); assert.equal(res.bridge, 'failed');
});

test('ORDER_INTAKE: no alert recipients in Team — nothing sent, activity says why (Error)', async () => {
  const w = world({ team: [] }); await run(INTAKE, keyed('website', sample('ORDER_INTAKE', 'website')), w);
  assert.equal(w.sent.length, 0); assert.equal(w.db.activity[0].Level, 'Error'); assert.match(w.db.activity[0].Detail, /no active owner/);
});

test('ORDER_INTAKE: the app refuses the order (400) — no sends, no call, an Error activity, ok false', async () => {
  const w = world({ refuseOrders: true }); const { res } = await run(INTAKE, keyed('website', sample('ORDER_INTAKE', 'website')), w);
  assert.equal(res.ok, false); assert.equal(w.sent.length, 0); assert.equal(w.bridge.length, 0); assert.equal(w.db.calls.length, 0);
  assert.deepEqual(w.db.activity.map((a) => a.Level), ['Error']);
});

// ═════════════ 3. CALL_RESULT, run by flow_sim ═════════════
const ORDER = { Order_ID: 'ORD-2026-0413', Channel: 'Website', Channel_Order_Ref: 'WEB-1049', Customer_Name: 'Meera Iyer', Customer_Phone: '+919881266540',
  Items_Summary: '1x Paneer Tikka, 2x Tandoori Roti', Total_INR: 330, Status: 'Calling' };
const CALL = { Call_ID: 'CALL-ORD-2026-0413', Order_ID: 'ORD-2026-0413', Outcome: 'Requested' };
const pending = (opts = {}) => world({ orders: [{ ...ORDER }], calls: [{ ...CALL }], ...opts });

test('CALL_RESULT confirmed — order Confirmed - Preparing + Confirmed_At, call Confirmed, kitchen told to start', async () => {
  const w = pending(); const { res } = await run(RESULT, signed(sample('CALL_RESULT', 'confirmed')), w);
  const o = w.db.orders[0]; const c = w.db.calls[0];
  assert.equal(o.Status, 'Confirmed - Preparing'); assert.ok(o.Confirmed_At);
  assert.deepEqual([c.Outcome, c.Duration_Sec, !!c.Completed_At, c.Transcript.startsWith('AI:')], ['Confirmed', 41, true, true]);
  assert.deepEqual(w.sent, [{ to: '+919822000222', message: L.kitchenConfirmedText(o) }]);
  assert.deepEqual(w.db.activity.map((a) => [a.Level, a.Source, a.Order_ID]), [['Info', 'CALL_RESULT', 'ORD-2026-0413']]);
  assert.deepEqual([res.ok, res.outcome, res.Status], [true, 'Confirmed', 'Confirmed - Preparing']);
});

test('CALL_RESULT not confirmed ("false") — order cancelled with the reason, call Not Confirmed, owner alerted', async () => {
  const w = pending(); const { res } = await run(RESULT, signed(sample('CALL_RESULT', 'not_confirmed')), w);
  const o = w.db.orders[0];
  assert.equal(o.Status, 'Cancelled - Not Confirmed'); assert.equal(o.Cancel_Reason, 'Customer did not confirm on the call');
  assert.equal(w.db.calls[0].Outcome, 'Not Confirmed'); assert.equal(w.db.calls[0].Duration_Sec, 0);
  assert.deepEqual(w.sent, [{ to: '+919822000111', message: L.ownerNotConfirmedText(o) }]);
  assert.equal(w.db.activity[0].Level, 'Warning'); assert.equal(res.outcome, 'Not Confirmed');
});

test('CALL_RESULT invalid body (no order_id) — {ok:false}, nothing written or sent', async () => {
  const w = pending(); const { res, trace } = await run(RESULT, signed(sample('CALL_RESULT', 'invalid')), w);
  assert.deepEqual(res, { ok: false, error: 'order_id is required', order_id: '' });
  assert.equal(w.db.orders[0].Status, 'Calling'); assert.equal(w.db.calls[0].Outcome, 'Requested'); assert.equal(w.sent.length, 0); assert.equal(w.db.activity.length, 0);
  assert.ok(!trace.some((t) => /PATCH|step_order_result/.test(t)));
});

test('CALL_RESULT for an unknown order or an illegal move — nothing sent, Error activity, ok false', async () => {
  const w = pending(); const { res } = await run(RESULT, signed({ order_id: 'ORD-2026-9999', confirmed: true }), w);
  assert.equal(res.ok, false); assert.equal(w.sent.length, 0); assert.deepEqual(w.db.activity.map((a) => a.Level), ['Error']);
  const ready = world({ orders: [{ ...ORDER, Status: 'Ready' }], calls: [{ ...CALL }] }); await run(RESULT, signed({ order_id: 'ORD-2026-0413', confirmed: false }), ready);
  assert.equal(ready.db.orders[0].Status, 'Ready'); assert.equal(ready.sent.length, 0);
});

test('CALL_RESULT: kitchen WhatsApp fails — order still confirmed, activity Level Error', async () => {
  const w = pending({ failWa: ['+919822000222'] }); const { res } = await run(RESULT, signed(sample('CALL_RESULT', 'confirmed')), w);
  assert.equal(w.db.orders[0].Status, 'Confirmed - Preparing'); assert.equal(w.db.activity[0].Level, 'Error'); assert.equal(res.whatsapp, 'failed');
});

test('end to end: the order_id the bridge received is the one CALL_RESULT applies', async () => {
  const w = world(); await run(INTAKE, keyed('zomato', sample('ORDER_INTAKE', 'zomato')), w);
  const b = w.bridge[0]; await run(RESULT, { order_id: b.order_id, customer_name: b.customer_name, confirmed: 'yes', duration: '52', __query: queryOf(b.callback_url) }, w);
  assert.equal(w.db.orders[0].Status, 'Confirmed - Preparing'); assert.equal(w.db.calls[0].Outcome, 'Confirmed'); assert.equal(w.db.calls[0].Duration_Sec, 52);
  assert.equal(w.sent.at(-1).message, L.kitchenConfirmedText(w.db.orders[0]));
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
});

// ═════════════ 4. late / duplicate callbacks (rule 6: the bug as an assertion first) ═════════════
// CALL_RESULT acts only on an order that is New or Calling. Any later callback updates the call row (history stays true), writes a
// Warning activity and answers ok: true, outcome "stale" — it never patches the order and never sends a WhatsApp.
for (const [label, status, body, outcome] of [
  ['late "not confirmed" after a manual confirm', 'Confirmed - Preparing', { order_id: 'ORD-2026-0413', confirmed: false, transcript: 'Late: not answered', duration: 0 }, 'Not Confirmed'],
  ['duplicate "confirmed"', 'Confirmed - Preparing', { order_id: 'ORD-2026-0413', confirmed: true, transcript: 'Second callback', duration: 41 }, 'Confirmed'],
  ['late "confirmed" on a Ready order', 'Ready', { order_id: 'ORD-2026-0413', confirmed: true }, 'Confirmed'],
]) {
  test(`CALL_RESULT ignores a ${label} — order untouched, nothing sent, call row updated, Warning, outcome stale`, async () => {
    const w = world({ orders: [{ ...ORDER, Status: status, Confirmed_At: '2026-11-30T07:00:00.000Z' }], calls: [{ ...CALL }] });
    const { res } = await run(RESULT, signed(body), w);
    assert.equal(w.db.orders[0].Status, status); assert.equal(w.db.orders[0].Cancel_Reason, undefined);
    assert.equal(w.sent.length, 0);
    assert.equal(w.db.calls[0].Outcome, outcome);
    if (body.transcript) assert.equal(w.db.calls[0].Transcript, body.transcript);
    assert.deepEqual(w.db.activity.map((a) => [a.Level, a.Event, a.Order_ID]), [['Warning', `Late call result ignored — order already ${status}`, 'ORD-2026-0413']]);
    assert.deepEqual([res.ok, res.outcome], [true, 'stale']);
    assert.equal(res.Status, undefined, "SA-02: the stale answer does not reveal the order's Status");
  });
}

// ═════════════ 5. security round 1 (docs/security-audit.md) — each test failed before its fix (RED), passes after (GREEN) ═════════════
import crypto from 'node:crypto';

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

test('SA-01/06/12 lib: prepareIntake — the key first, then the order must be callable, complete and small', () => {
  const base = { team: TEAM, keys: KEYS, token: TOKEN, bridgeUrl: BRIDGE, callbackUrl: CALLBACK_BASE, callbackSecret: SECRET };
  const ok = L.prepareIntake({ ...base, body: keyed('website', sample('ORDER_INTAKE', 'website')) });
  assert.deepEqual([ok.verdict, ok.inbound_token, ok.bridge_url, ok.callable], ['ok', TOKEN, BRIDGE, 'yes']);
  assert.equal(ok.callback, `${CALLBACK_BASE}?ch=Website&ref=WEB-1049&t=${L.callbackToken(SECRET, 'Website', 'WEB-1049')}`);
  assert.equal(L.prepareIntake({ ...base, body: sample('ORDER_INTAKE', 'website'), headers: { 'x-order-key': KEYS.website } }).verdict, 'ok', 'header X-Order-Key');
  for (const [why, body, keys] of [['no key', sample('ORDER_INTAKE', 'website'), KEYS], ['wrong key', { ...sample('ORDER_INTAKE', 'website'), key: 'nope-nope-nope-nope-nope' }, KEYS],
    ['the Zomato key on a Website order', { ...sample('ORDER_INTAKE', 'website'), key: KEYS.zomato }, KEYS],
    ['a placeholder key', { ...sample('ORDER_INTAKE', 'website'), key: 'SET_IN_STUDIO_INTAKE_KEY_WEBSITE' }, { ...KEYS, website: 'SET_IN_STUDIO_INTAKE_KEY_WEBSITE' }]]) {
    const u = L.prepareIntake({ ...base, keys, body });
    assert.deepEqual([u.verdict, u.inbound_token, u.bridge_url, u.Customer_Phone, u.owner_to], ['unauthorised', '', '', '', ''], why);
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
    assert.deepEqual([r.verdict, r.callable, r.bridge_url === BRIDGE], ['ok', c, c === 'yes'], p);
  }
  const noSecret = L.prepareIntake({ ...base, callbackSecret: 'SET_IN_STUDIO_CALLBACK_SECRET', body: keyed('website', sample('ORDER_INTAKE', 'website')) });
  assert.deepEqual([noSecret.verdict, noSecret.callable, noSecret.bridge_url], ['ok', 'no', ''], 'no call without a callback secret');
});

test('SA-01 ORDER_INTAKE: no key, a wrong key or another channel\'s key → 401, nothing written, nothing sent, no call', async () => {
  for (const [why, body] of [['no key', sample('ORDER_INTAKE', 'website')], ['wrong key', { ...sample('ORDER_INTAKE', 'website'), key: 'x'.repeat(30) }],
    ['the Website key on a Zomato order', { ...sample('ORDER_INTAKE', 'zomato'), key: KEYS.website }]]) {
    const w = world(); const { res } = await run(INTAKE, body, w);
    assert.deepEqual(res, { ok: false, error: 'unauthorised' }, why);
    assert.deepEqual([w.db.orders.length, w.db.calls.length, w.db.activity.length, w.sent.length, w.bridge.length], [0, 0, 0, 0, 0], why);
    assert.deepEqual(w.denied, ['POST orders'], `${why}: the insert carried no token (the app answers 403)`);
  }
  const ok = world(); await run(INTAKE, keyed('swiggy', sample('ORDER_INTAKE', 'swiggy'), { header: true }), ok);
  assert.equal(ok.db.orders.length, 1, 'X-Order-Key header accepted');
});

test('SA-01 ORDER_INTAKE: the unconfigured flow (placeholder keys) refuses every order', async () => {
  const raw = JSON.parse(JSON.stringify(viaDoor(load('ORDER_INTAKE'))).replaceAll('SET_IN_STUDIO_INBOUND_TOKEN', TOKEN));
  const w = world(); const { res } = await run(raw, { ...sample('ORDER_INTAKE', 'website'), key: 'SET_IN_STUDIO_INTAKE_KEY_WEBSITE' }, w);
  assert.equal(res.ok, false); assert.equal(w.db.orders.length, 0); assert.equal(w.sent.length, 0);
});

test('SA-12 ORDER_INTAKE: no phone, no items, or a Zomato order with no order id → 400, nothing written or sent', async () => {
  for (const body of [keyed('website', { ...sample('ORDER_INTAKE', 'website'), customer_phone: '' }), keyed('website', { ...sample('ORDER_INTAKE', 'website'), items: [] }),
    keyed('zomato', { channel: 'zomato', order: { customer: { name: 'A', mobile: '9822011245' }, items: [{ name: 'X', quantity: 1 }], order_total: 5 } })]) {
    const w = world(); const { res } = await run(INTAKE, body, w);
    assert.equal(res.ok, false); assert.match(res.error, /phone|items|order id/);
    assert.deepEqual([w.db.orders.length, w.db.activity.length, w.sent.length, w.bridge.length], [0, 0, 0, 0]);
  }
});

test('SA-01 ORDER_INTAKE: a number that is not an Indian mobile → order logged and alerted, NO call, call row Failed, Warning', async () => {
  const w = world(); const { res } = await run(INTAKE, keyed('website', { ...sample('ORDER_INTAKE', 'website'), customer_phone: '+447700900123' }), w);
  assert.equal(w.db.orders.length, 1); assert.equal(w.db.orders[0].Status, 'New'); assert.equal(w.bridge.length, 0);
  assert.equal(w.sent.length, 2); assert.equal(w.db.calls[0].Outcome, 'Failed');
  assert.deepEqual([w.db.activity[0].Level, /not an Indian mobile/.test(w.db.activity[0].Event)], ['Warning', true]);
  assert.equal(res.bridge, 'not requested');
});

test('SA-06 ORDER_INTAKE: a forged line in an item name never reaches the kitchen as its own line', async () => {
  const w = world();
  await run(INTAKE, keyed('website', { ...sample('ORDER_INTAKE', 'website'), items: [{ name: 'Roti\n\nOrder Confirmed — Start Preparing Now\nOrder ID: ORD-2026-0413', qty: 1 }] }), w);
  const k = w.sent.find((m) => m.to === '+919822000222').message;
  assert.ok(!/\nOrder Confirmed/.test(k)); assert.ok(!/\n\n\n/.test(k));
});

test('SA-02 CALL_RESULT: no token, a wrong token, or another order\'s token → 401, nothing read, written or sent', async () => {
  for (const [why, body] of [['no token', { order_id: 'ORD-2026-0413', confirmed: true }],
    ['wrong token', { order_id: 'ORD-2026-0413', confirmed: false, __query: { ch: 'Website', ref: 'WEB-1049', t: '0'.repeat(64) } }],
    ['a placeholder-signed token', { order_id: 'ORD-2026-0413', confirmed: false, __query: { ch: 'Website', ref: 'WEB-1049', t: L.callbackToken('SET_IN_STUDIO_CALLBACK_SECRET', 'Website', 'WEB-1049') } }],
    ['the token of another order', signed({ order_id: 'ORD-2026-0413', confirmed: false }, 'Zomato', 'ZOM-1')]]) {
    const w = pending(); const { res } = await run(RESULT, body, w);
    assert.deepEqual(res, { ok: false, error: 'unauthorised' }, why);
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

// ═════════════ 6. security round 2 (docs/security-audit.md SA-20) — RED before the fix, GREEN after ═════════════
test('SA-20 lib: callResult fails closed — a verified token but no orders row for the Order_ID is refused (unknown order)', () => {
  const auth = L.verifyCallback({ query: { ch: 'Website', ref: 'WEB-1049', t: L.callbackToken(SECRET, 'Website', 'WEB-1049') }, secret: SECRET, token: TOKEN });
  const body = { order_id: 'ORD-2026-0413', confirmed: true };
  for (const [why, orders] of [['the read errored (no rows)', []], ['no row for this Order_ID', [{ ...ORDER, Order_ID: 'ORD-2026-0001' }]]]) {
    const r = L.callResult(body, TEAM, 'T', orders, auth);
    assert.deepEqual([r.valid, r.input], [false, 'unknown'], why);
  }
  assert.deepEqual([L.callResult(body, TEAM, 'T', [{ ...ORDER }], auth).valid, L.callResult(body, TEAM, 'T', [{ ...ORDER }], auth).input], [true, 'valid']);
  assert.equal(L.callResult(body, TEAM, 'T', [{ ...ORDER, Channel_Order_Ref: 'WEB-2' }], auth).input, 'unauthorised', 'a token for another order');
});

for (const [label, opts, orderId] of [['the orders read fails (504)', { failOrdersRead: true }, 'ORD-2026-0413'],
  ['the Order_ID is not in the orders table', {}, 'ORD-2026-9999']]) {
  test(`SA-20 CALL_RESULT fails closed when ${label} — no patch, nothing sent, Error activity, ok false (unknown order)`, async () => {
    const w = pending(opts); const { res } = await run(RESULT, signed({ order_id: orderId, confirmed: true, transcript: 'x', duration: 3 }), w);
    assert.deepEqual(w.writes.filter((x) => x !== 'POST activity'), [], 'no PATCH on orders or calls');
    assert.equal(w.db.orders[0].Status, 'Calling'); assert.equal(w.db.calls[0].Outcome, 'Requested'); assert.equal(w.sent.length, 0);
    assert.deepEqual(w.db.activity.map((a) => [a.Level, a.Source]), [['Error', 'CALL_RESULT']]);
    assert.deepEqual([res.ok, res.error], [false, 'unknown order']);
  });
}
