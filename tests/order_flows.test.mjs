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
const INTAKE = viaDoor(load('ORDER_INTAKE'));
const RESULT = viaDoor(load('CALL_RESULT'));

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
function world({ team = TEAM, orders = [], calls = [], failWa = [], bridgeFails = false, refuseOrders = false } = {}) {
  const db = { orders: [...orders], calls: [...calls], activity: [], team: [...team] }; const n = { orders: orders.length, calls: 0, activity: 0 };
  const sent = [], bridge = [];
  const clean = (r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined));
  async function fake(piece, inputs) {
    if (piece === 'pucho-whatsapp:send_text_message') {
      if (!inputs.to) throw new ServiceError(400, 'to is required');
      if (failWa.includes(inputs.to)) throw new ServiceError(500, 'WhatsApp provider refused the message');
      sent.push({ to: inputs.to, message: inputs.message }); return { success: true, message_id: `wamid.${sent.length}` };
    }
    if (piece !== 'http:send_request') return undefined;
    const url = String(inputs.url);
    if (!url.includes('/api/door/')) {   // the Sarvam bridge
      bridge.push(inputs.body?.data); if (bridgeFails) throw new ServiceError(502, 'bridge unavailable'); return { status: 200, headers: {}, body: { ok: true } };
    }
    assert.match(String(inputs.headers?.Authorization), /^Bearer /, 'every /api/data call carries the inbound token');
    const entity = url.split('/api/door/')[1]; const [idc, prefix] = IDS[entity]; const m = String(inputs.method).toUpperCase();
    if (m === 'GET') return { status: 200, headers: {}, body: db[entity] };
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
  return { db, sent, bridge, fake };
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
  const c = L.callResult(sample('CALL_RESULT', 'confirmed'), TEAM, 'T');
  assert.deepEqual([c.valid, c.Status, c.Confirmed_At, c.Cancel_Reason, c.Call_ID, c.Duration_Sec, c.kitchen_to], [true, 'Confirmed - Preparing', 'T', '', 'CALL-ORD-2026-0413', 41, '+919822000222']);
  const n = L.callResult(sample('CALL_RESULT', 'not_confirmed'), TEAM, 'T');
  assert.deepEqual([n.valid, n.Status, n.Cancel_Reason, n.outcome], [true, 'Cancelled - Not Confirmed', 'Customer did not confirm on the call', 'Not Confirmed']);
  assert.deepEqual([L.callResult(sample('CALL_RESULT', 'invalid')).valid, L.callResult(sample('CALL_RESULT', 'invalid')).error], [false, 'order_id is required']);
  assert.equal(L.callResult({ order_id: 'ORD-1' }).error, 'confirmed must be true or false');
  assert.equal(L.callResult({ order_id: 'x; drop table', confirmed: true }).valid, false);
});

// ═════════════ 2. ORDER_INTAKE, run by flow_sim ═════════════
for (const ch of ['website', 'zomato', 'swiggy']) {
  test(`ORDER_INTAKE happy path — ${ch}`, async () => {
    const w = world(); const { res } = await run(INTAKE, sample('ORDER_INTAKE', ch), w);
    const o = w.db.orders[0];
    assert.equal(w.db.orders.length, 1); assert.equal(o.Order_ID, 'ORD-2026-0001'); assert.equal(o.Channel, ch[0].toUpperCase() + ch.slice(1));
    assert.equal(o.Status, 'Calling');
    assert.deepEqual(w.sent, [{ to: '+919822000111', message: L.ownerNewOrderText(o) }, { to: '+919822000222', message: L.kitchenNewOrderText(o) }]);
    assert.equal(w.bridge.length, 1);
    assert.deepEqual(w.bridge[0], { order_id: 'ORD-2026-0001', customer_name: o.Customer_Name, customer_phone: o.Customer_Phone, items_summary: o.Items_Summary,
      total_amount: o.Total_INR, language: 'hi-IN', callback_url: 'SET_IN_STUDIO_CALL_RESULT_WEBHOOK_URL' });
    assert.deepEqual(w.db.calls.map((c) => [c.Call_ID, c.Order_ID, c.Outcome, c.Language]), [['CALL-ORD-2026-0001', 'ORD-2026-0001', 'Requested', 'hi-IN']]);
    assert.deepEqual(w.db.activity.map((a) => [a.Level, a.Source, a.Order_ID]), [['Info', 'ORDER_INTAKE', 'ORD-2026-0001']]);
    assert.equal(res.ok, true); assert.equal(res.Order_ID, 'ORD-2026-0001'); assert.equal(res.Status, 'Calling'); assert.equal(res.level, 'Info');
  });
}

test('ORDER_INTAKE: a retry (409 on Channel + Channel_Order_Ref) returns duplicate and re-sends nothing', async () => {
  const w = world(); await run(INTAKE, sample('ORDER_INTAKE', 'website'), w);
  const { res, trace } = await run(INTAKE, sample('ORDER_INTAKE', 'website'), w);
  assert.equal(res.duplicate, true); assert.equal(res.ok, true);
  assert.equal(w.db.orders.length, 1); assert.equal(w.sent.length, 2); assert.equal(w.bridge.length, 1); assert.equal(w.db.calls.length, 1); assert.equal(w.db.activity.length, 1);
  assert.ok(trace.includes('step_router→duplicate (409)'));
});

test('ORDER_INTAKE: a WhatsApp failure continues — call still requested, activity Level Error', async () => {
  const w = world({ failWa: ['+919822000222'] }); const { res } = await run(INTAKE, sample('ORDER_INTAKE', 'zomato'), w);
  assert.equal(w.sent.length, 1); assert.equal(w.bridge.length, 1); assert.equal(w.db.orders[0].Status, 'Calling');
  assert.equal(w.db.activity[0].Level, 'Error'); assert.match(w.db.activity[0].Detail, /WhatsApp kitchen: failed \(HTTP 500/);
  assert.equal(res.whatsapp_kitchen, 'failed'); assert.equal(res.level, 'Error');
});

test('ORDER_INTAKE: the Sarvam bridge fails — call Failed, order stays New, activity Error', async () => {
  const w = world({ bridgeFails: true }); const { res } = await run(INTAKE, sample('ORDER_INTAKE', 'swiggy'), w);
  assert.equal(w.db.orders[0].Status, 'New'); assert.equal(w.db.calls[0].Outcome, 'Failed'); assert.equal(w.db.activity[0].Level, 'Error');
  assert.match(w.db.activity[0].Event, /NOT requested/); assert.equal(res.bridge, 'failed');
});

test('ORDER_INTAKE: no alert recipients in Team — nothing sent, activity says why (Error)', async () => {
  const w = world({ team: [] }); await run(INTAKE, sample('ORDER_INTAKE', 'website'), w);
  assert.equal(w.sent.length, 0); assert.equal(w.db.activity[0].Level, 'Error'); assert.match(w.db.activity[0].Detail, /no active owner/);
});

test('ORDER_INTAKE: the app refuses the order (400) — no sends, no call, an Error activity, ok false', async () => {
  const w = world({ refuseOrders: true }); const { res } = await run(INTAKE, sample('ORDER_INTAKE', 'website'), w);
  assert.equal(res.ok, false); assert.equal(w.sent.length, 0); assert.equal(w.bridge.length, 0); assert.equal(w.db.calls.length, 0);
  assert.deepEqual(w.db.activity.map((a) => a.Level), ['Error']);
});

// ═════════════ 3. CALL_RESULT, run by flow_sim ═════════════
const ORDER = { Order_ID: 'ORD-2026-0413', Channel: 'Website', Channel_Order_Ref: 'WEB-1049', Customer_Name: 'Meera Iyer', Customer_Phone: '+919881266540',
  Items_Summary: '1x Paneer Tikka, 2x Tandoori Roti', Total_INR: 330, Status: 'Calling' };
const CALL = { Call_ID: 'CALL-ORD-2026-0413', Order_ID: 'ORD-2026-0413', Outcome: 'Requested' };
const pending = (opts = {}) => world({ orders: [{ ...ORDER }], calls: [{ ...CALL }], ...opts });

test('CALL_RESULT confirmed — order Confirmed - Preparing + Confirmed_At, call Confirmed, kitchen told to start', async () => {
  const w = pending(); const { res } = await run(RESULT, sample('CALL_RESULT', 'confirmed'), w);
  const o = w.db.orders[0]; const c = w.db.calls[0];
  assert.equal(o.Status, 'Confirmed - Preparing'); assert.ok(o.Confirmed_At);
  assert.deepEqual([c.Outcome, c.Duration_Sec, !!c.Completed_At, c.Transcript.startsWith('AI:')], ['Confirmed', 41, true, true]);
  assert.deepEqual(w.sent, [{ to: '+919822000222', message: L.kitchenConfirmedText(o) }]);
  assert.deepEqual(w.db.activity.map((a) => [a.Level, a.Source, a.Order_ID]), [['Info', 'CALL_RESULT', 'ORD-2026-0413']]);
  assert.deepEqual([res.ok, res.outcome, res.Status], [true, 'Confirmed', 'Confirmed - Preparing']);
});

test('CALL_RESULT not confirmed ("false") — order cancelled with the reason, call Not Confirmed, owner alerted', async () => {
  const w = pending(); const { res } = await run(RESULT, sample('CALL_RESULT', 'not_confirmed'), w);
  const o = w.db.orders[0];
  assert.equal(o.Status, 'Cancelled - Not Confirmed'); assert.equal(o.Cancel_Reason, 'Customer did not confirm on the call');
  assert.equal(w.db.calls[0].Outcome, 'Not Confirmed'); assert.equal(w.db.calls[0].Duration_Sec, 0);
  assert.deepEqual(w.sent, [{ to: '+919822000111', message: L.ownerNotConfirmedText(o) }]);
  assert.equal(w.db.activity[0].Level, 'Warning'); assert.equal(res.outcome, 'Not Confirmed');
});

test('CALL_RESULT invalid body (no order_id) — {ok:false}, nothing written or sent', async () => {
  const w = pending(); const { res, trace } = await run(RESULT, sample('CALL_RESULT', 'invalid'), w);
  assert.deepEqual(res, { ok: false, error: 'order_id is required', order_id: '' });
  assert.equal(w.db.orders[0].Status, 'Calling'); assert.equal(w.db.calls[0].Outcome, 'Requested'); assert.equal(w.sent.length, 0); assert.equal(w.db.activity.length, 0);
  assert.ok(!trace.some((t) => /PATCH|step_order_result/.test(t)));
});

test('CALL_RESULT for an unknown order or an illegal move — nothing sent, Error activity, ok false', async () => {
  const w = pending(); const { res } = await run(RESULT, { order_id: 'ORD-2026-9999', confirmed: true }, w);
  assert.equal(res.ok, false); assert.equal(w.sent.length, 0); assert.deepEqual(w.db.activity.map((a) => a.Level), ['Error']);
  const ready = world({ orders: [{ ...ORDER, Status: 'Ready' }], calls: [{ ...CALL }] }); await run(RESULT, { order_id: 'ORD-2026-0413', confirmed: false }, ready);
  assert.equal(ready.db.orders[0].Status, 'Ready'); assert.equal(ready.sent.length, 0);
});

test('CALL_RESULT: kitchen WhatsApp fails — order still confirmed, activity Level Error', async () => {
  const w = pending({ failWa: ['+919822000222'] }); const { res } = await run(RESULT, sample('CALL_RESULT', 'confirmed'), w);
  assert.equal(w.db.orders[0].Status, 'Confirmed - Preparing'); assert.equal(w.db.activity[0].Level, 'Error'); assert.equal(res.whatsapp, 'failed');
});

test('end to end: the order_id the bridge received is the one CALL_RESULT applies', async () => {
  const w = world(); await run(INTAKE, sample('ORDER_INTAKE', 'zomato'), w);
  const b = w.bridge[0]; await run(RESULT, { order_id: b.order_id, customer_name: b.customer_name, confirmed: 'yes', duration: '52' }, w);
  assert.equal(w.db.orders[0].Status, 'Confirmed - Preparing'); assert.equal(w.db.calls[0].Outcome, 'Confirmed'); assert.equal(w.db.calls[0].Duration_Sec, 52);
  assert.equal(w.sent.at(-1).message, L.kitchenConfirmedText(w.db.orders[0]));
});

test('the unmodified flows run on flow_sim\'s own /api/data door with every sample, no wiring failure', async () => {
  for (const [name, flow] of [['ORDER_INTAKE', load('ORDER_INTAKE')], ['CALL_RESULT', load('CALL_RESULT')]])
    for (const f of fs.readdirSync(path.join(ROOT, 'workflows', name, 'samples'))) {
      const r = await simulate(flow, sample(name, f.replace(/\.json$/, '')));
      assert.deepEqual(r.failures, [], `${name}/${f}: ${r.failures.join('\n')}`); assert.equal(r.responses.length, 1, `${name}/${f}`);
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
    const { res } = await run(RESULT, body, w);
    assert.equal(w.db.orders[0].Status, status); assert.equal(w.db.orders[0].Cancel_Reason, undefined);
    assert.equal(w.sent.length, 0);
    assert.equal(w.db.calls[0].Outcome, outcome);
    if (body.transcript) assert.equal(w.db.calls[0].Transcript, body.transcript);
    assert.deepEqual(w.db.activity.map((a) => [a.Level, a.Event, a.Order_ID]), [['Warning', `Late call result ignored — order already ${status}`, 'ORD-2026-0413']]);
    assert.deepEqual([res.ok, res.outcome], [true, 'stale']);
  });
}
