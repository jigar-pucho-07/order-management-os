// order_flows.test.mjs — node --test tests/order_flows.test.mjs
// 1. the rules library (app/src/custom/flows/order-flow-lib.js) with Website / Zomato / Swiggy payloads shaped as the n8n Code nodes expect;
// 2. the real flow JSON (workflows/ORDER_INTAKE, CALL_RESULT, DELIVERY) run by the kit's flow_sim with fakes that answer like the real
//    services: the app's /api/data door (numbering, the 409 on Channel + Channel_Order_Ref, the stage machine, 404, 403 without a token),
//    pucho-whatsapp (refuses an empty `to`, can fail), the Sarvam bridge.
// Failure model (new Pucho Studio, 30 Nov 2026): NO step runs with "continue on failure" — the new Studio draws such a step as a
// Success / Failure split whose Failure side is empty and ends the run. Instead every http step uses failureMode 'continue_all': every
// answer, 4xx / 5xx included, is the step's output {status, headers, body} and the routers read the status. The fake below answers
// exactly that way for a step whose failureMode is 'continue_all' and THROWS (the step fails, the run stops) for any other http step —
// so a flow that relies on continue-on-failure fails these tests. A pucho-whatsapp send that fails throws: the run stops there.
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
const DELIVERY = viaDoor(load('DELIVERY'));   // app_url / inbound_token / company_name come with the app's call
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
const OWNER = '+919822000111', KITCHEN = '+919822000222';

// ── a fake app + services that answer what the real ones answer ──
const IDS = { orders: ['Order_ID', 'ORD-'], calls: ['Call_ID', 'CALL-'], activity: ['Activity_ID', 'ACT-'], team: ['Member_ID', 'TM-'] };
const MOVES = { New: ['Calling', 'Confirmed - Preparing', 'Cancelled - Not Confirmed'], Calling: ['Confirmed - Preparing', 'Cancelled - Not Confirmed'],
  'Confirmed - Preparing': ['Ready', 'Cancelled - Not Confirmed'], Ready: ['Delivered'] };
const REQUIRES = { 'Cancelled - Not Confirmed': 'Cancel_Reason', Delivered: 'Delivered_By' };
function world({ team = TEAM, orders = [], calls = [], failWa = [], bridgeStatus = 200, insertStatus = 0, teamStatus = 0, ordersStatus = 0, orderPatchStatus = 0 } = {}) {
  const db = { orders: orders.map((o) => ({ ...o })), calls: calls.map((c) => ({ ...c })), activity: [], team: [...team] }; const n = { orders: orders.length, calls: 0, activity: 0 };
  const sent = [], bridge = [], denied = [], reads = [], writes = [], log = [], patches = [], insertCalls = [];
  const clean = (r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined));
  async function fake(piece, inputs, node) {
    if (piece.startsWith('pucho-whatsapp:')) {
      if (!inputs.to) throw new ServiceError(400, 'to is required');
      if (failWa.includes(inputs.to)) throw new ServiceError(500, 'WhatsApp provider refused the message');
      sent.push(piece === 'pucho-whatsapp:send_template_message' ? { to: inputs.to, template_id: inputs.template_id, variables: inputs.template_variables } : { to: inputs.to, message: inputs.message });
      log.push(`WA ${inputs.to}`); return { success: true, message_id: `wamid.${sent.length}` };
    }
    if (piece !== 'http:send_request') return undefined;
    // continue_all: every answer is the output {status, headers, body}; any other failure mode = a non-2xx FAILS the step (the run stops)
    const all = node?.settings?.input?.failureMode === 'continue_all';
    const answer = (status, body) => { if (status >= 400 && !all) throw new ServiceError(status, JSON.stringify(body)); return { status, headers: {}, body }; };
    const url = String(inputs.url || '');
    if (!url) throw new ServiceError(400, 'url is required');
    if (!url.includes('/api/door/')) {   // the Sarvam bridge
      bridge.push(inputs.body?.data); log.push('bridge');
      return bridgeStatus < 300 ? answer(bridgeStatus, { ok: true }) : answer(bridgeStatus, { error: 'bridge unavailable' });
    }
    assert.match(String(inputs.headers?.Authorization), /^Bearer /, 'every /api/data call carries an Authorization header');
    const entity = url.split('/api/door/')[1].split(/[?/]/)[0]; const [idc, prefix] = IDS[entity]; const m = String(inputs.method).toUpperCase();
    if (m === 'POST' && entity === 'orders') insertCalls.push(JSON.stringify(inputs));
    if (inputs.headers.Authorization !== `Bearer ${TOKEN}`) { denied.push(`${m} ${entity}`); return answer(403, { error: 'closed' }); }   // the app: a wrong or empty token is closed
    if (m === 'GET') {
      const forced = entity === 'team' ? teamStatus : entity === 'orders' ? ordersStatus : 0;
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
  return { db, sent, bridge, denied, reads, writes, log, patches, insertCalls, fake };
}
const byName = (flow) => { const out = {}; const walk = (x) => { if (!x) return; out[x.name] = x; (x.children || []).forEach(walk); walk(x.nextAction); }; walk(flow.template.trigger); return out; };
/** The HTTP status the run's Return answered with (flow_sim records only the body). */
const statusOf = (flow, trace) => { const last = [...trace].reverse().find((t) => t.endsWith('(webhook:return_response)')); return byName(flow)[last.split('(')[0]].settings.input.fields.status; };
const run = async (flow, body, w) => {
  const r = await simulate(flow, body, w.fake); assert.deepEqual(r.failures, [], r.failures.join('\n')); assert.equal(r.responses.length, 1);
  return { ...r, res: r.responses[0], status: statusOf(flow, r.trace) };
};
/** A run that must STOP at `step` (a failed send): no Return, exactly that failure. */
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

test('recipient: Role, Active Yes, Order_Alerts Yes and a number — from the team table, first match', () => {
  assert.deepEqual(L.recipient(TEAM, 'Kitchen'), { to: KITCHEN, name: 'Ramesh Pawar', count: 1 });
  assert.equal(L.recipient(TEAM, 'Delivery').to, '');
  assert.equal(L.recipient([], 'Owner').to, '');
  assert.equal(L.recipient([{ Role: 'owner', Active: 'yes', Order_Alerts: 'YES', WhatsApp: '9822000111' }], 'Owner').to, OWNER);
});

test('texts keep the n8n wording', () => {
  const r = { Order_ID: 'ORD-2026-0001', Channel_Order_Ref: 'WEB-1', Channel: 'Website', Customer_Name: 'A', Customer_Phone: '+919800000000', Items_Summary: '1x X', Total_INR: 10, Delivery_Address: 'Addr' };
  assert.match(L.ownerNewOrderText(r), /^New Order Received\nOrder ID: ORD-2026-0001 \(ref WEB-1\)\nSource: Website\n[\s\S]*Total: Rs 10\n[\s\S]*\n\nCalling customer now for order confirmation\.$/);
  assert.match(L.kitchenNewOrderText(r), /wait for Start Preparing message before cooking\.$/);
  assert.equal(L.kitchenConfirmedText(r), 'Order Confirmed — Start Preparing Now\nOrder ID: ORD-2026-0001\nItems: 1x X');
  assert.match(L.ownerNotConfirmedText(r), /^Order Not Confirmed by Customer\n[\s\S]*Order marked cancelled — please review\.$/);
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

test('intakeOutcome: the activity text is written BEFORE the sends ("WhatsApp alerts follow"); bridge failure → Failed call, order stays New, Error', () => {
  const base = { order: { Order_ID: 'ORD-2026-0007', Channel: 'Swiggy' }, bridge: { status: 200, body: { ok: true } }, alerts: 'yes' };
  const ok = L.intakeOutcome(base);
  assert.deepEqual([ok.Level, ok.call_outcome, ok.order_status, ok.Call_ID, ok.bridge], ['Info', 'Requested', 'Calling', 'CALL-ORD-2026-0007', 'requested']);
  assert.match(ok.Detail, /WhatsApp alerts follow/);
  const b = L.intakeOutcome({ ...base, bridge: { status: 502, body: { error: 'down' } } });
  assert.deepEqual([b.Level, b.call_outcome, b.order_status, b.bridge], ['Error', 'Failed', 'New', 'failed']); assert.match(b.Detail, /HTTP 502/);
  const nr = L.intakeOutcome({ ...base, alerts: 'no', alertNote: 'no active Kitchen with Order_Alerts Yes in Team' });
  assert.equal(nr.Level, 'Warning'); assert.match(nr.Detail, /WhatsApp alerts not sent — no active Kitchen/);
  const skip = L.intakeOutcome({ ...base, bridge: undefined, skip: 'the phone is not an Indian mobile number' });
  assert.deepEqual([skip.Level, skip.call_outcome, skip.order_status, skip.bridge], ['Warning', 'Failed', 'New', 'not requested']);
});

test('callResult: order_id required, confirmed boolean or "true"/"yes", malformed never cancels; activity text prepared before the send', () => {
  assert.deepEqual([true, 'true', 'yes', 'YES', 1].map(L.toConfirmed), [true, true, true, true, true]);
  assert.deepEqual([false, 'false', 'no', 0].map(L.toConfirmed), [false, false, false, false]);
  assert.equal(L.toConfirmed(undefined), null); assert.equal(L.toConfirmed('maybe'), null);
  const c = L.callResult(sample('CALL_RESULT', 'confirmed'), TEAM, 'T', [{ ...ORDER }]);
  assert.deepEqual([c.valid, c.Status, c.Confirmed_At, c.Cancel_Reason, c.Call_ID, c.Duration_Sec, c.kitchen_to, c.alert_to, c.act_level], [true, 'Confirmed - Preparing', 'T', '', 'CALL-ORD-2026-0413', 41, KITCHEN, KITCHEN, 'Info']);
  assert.match(c.act_detail, /WhatsApp kitchen follows/);
  const n = L.callResult(sample('CALL_RESULT', 'not_confirmed'), TEAM, 'T', [{ ...ORDER }]);
  assert.deepEqual([n.valid, n.Status, n.Cancel_Reason, n.outcome, n.alert_to, n.act_level], [true, 'Cancelled - Not Confirmed', 'Customer did not confirm on the call', 'Not Confirmed', OWNER, 'Warning']);
  const nobody = L.callResult(sample('CALL_RESULT', 'confirmed'), [], 'T', [{ ...ORDER }]);
  assert.deepEqual([nobody.alert_to, nobody.act_level], ['', 'Error']); assert.match(nobody.act_detail, /not sent — no active kitchen/);
  assert.deepEqual([L.callResult(sample('CALL_RESULT', 'invalid')).valid, L.callResult(sample('CALL_RESULT', 'invalid')).error], [false, 'order_id is required']);
  assert.equal(L.callResult({ order_id: 'ORD-1' }).error, 'confirmed must be true or false');
  assert.equal(L.callResult({ order_id: 'x; drop table', confirmed: true }).valid, false);
});

// ═════════════ 2. ORDER_INTAKE, run by flow_sim ═════════════
for (const ch of ['website', 'zomato', 'swiggy']) {
  test(`ORDER_INTAKE logged + call — ${ch}: order, bridge, call, Calling, activity saved FIRST; kitchen then owner WhatsApp LAST`, async () => {
    const w = world(); const { res, trace, status } = await run(INTAKE, keyed(ch, sample('ORDER_INTAKE', ch)), w);
    const o = w.db.orders[0];
    assert.equal(w.db.orders.length, 1); assert.equal(o.Order_ID, 'ORD-2026-0001'); assert.equal(o.Channel, ch[0].toUpperCase() + ch.slice(1));
    assert.equal(o.Status, 'Calling');
    assert.deepEqual(w.log, ['POST orders', 'bridge', 'POST calls', 'PATCH orders', 'POST activity', `WA ${KITCHEN}`, `WA ${OWNER}`]);
    assert.deepEqual(w.sent, [{ to: KITCHEN, message: L.kitchenNewOrderText(o) }, { to: OWNER, message: L.ownerNewOrderText(o) }]);
    assert.deepEqual(w.bridge[0], { order_id: 'ORD-2026-0001', customer_name: o.Customer_Name, customer_phone: o.Customer_Phone, items_summary: o.Items_Summary,
      total_amount: o.Total_INR, language: 'hi-IN',
      callback_url: `${CALLBACK_BASE}?ch=${o.Channel}&ref=${encodeURIComponent(o.Channel_Order_Ref)}&t=${L.callbackToken(SECRET, o.Channel, o.Channel_Order_Ref)}` });
    assert.deepEqual(w.db.calls.map((c) => [c.Call_ID, c.Order_ID, c.Outcome, c.Language]), [['CALL-ORD-2026-0001', 'ORD-2026-0001', 'Requested', 'hi-IN']]);
    assert.deepEqual(w.db.activity.map((a) => [a.Level, a.Source, a.Order_ID]), [['Info', 'ORDER_INTAKE', 'ORD-2026-0001']]);
    assert.match(w.db.activity[0].Detail, /WhatsApp alerts follow/);
    assert.ok(trace.includes('step_router→logged + call'));
    assert.equal(status, 200);
    assert.deepEqual([res.ok, res.Order_ID, res.Status, res.level, res.bridge, res.whatsapp_kitchen, res.whatsapp_owner], [true, 'ORD-2026-0001', 'Calling', 'Info', 'requested', 'sent', 'sent']);
  });
}

test('ORDER_INTAKE logged, no call (not an Indian mobile): no bridge request, call Failed, order stays New, Warning, alerts still sent', async () => {
  const w = world(); const { res, trace } = await run(INTAKE, keyed('website', { ...sample('ORDER_INTAKE', 'website'), customer_phone: '+447700900123' }), w);
  assert.ok(trace.includes('step_router→logged, no call'));
  assert.deepEqual(w.log, ['POST orders', 'POST calls', 'POST activity', `WA ${KITCHEN}`, `WA ${OWNER}`]);
  assert.equal(w.bridge.length, 0); assert.equal(w.db.orders[0].Status, 'New'); assert.equal(w.db.calls[0].Outcome, 'Failed');
  assert.deepEqual([w.db.activity[0].Level, /not an Indian mobile/.test(w.db.activity[0].Event)], ['Warning', true]);
  assert.deepEqual([res.ok, res.bridge, res.Status], [true, 'not requested', 'New']);
});

test('ORDER_INTAKE duplicate: a retry is a 409 from the app (an answer, not a failure) → Return ok duplicate, nothing re-sent', async () => {
  const w = world(); await run(INTAKE, keyed('website', sample('ORDER_INTAKE', 'website')), w);
  const { res, trace, status } = await run(INTAKE, keyed('website', sample('ORDER_INTAKE', 'website')), w);
  assert.deepEqual([res.ok, res.duplicate, status], [true, true, 200]);
  assert.equal(w.db.orders.length, 1); assert.equal(w.sent.length, 2); assert.equal(w.bridge.length, 1); assert.equal(w.db.calls.length, 1); assert.equal(w.db.activity.length, 1);
  assert.ok(trace.includes('step_router→duplicate (409)'));
});

test('ORDER_INTAKE unauthorised (bad key): the insert carries NO token, the app answers 403, the router reaches Return 401', async () => {
  const w = world(); const { res, trace, status } = await run(INTAKE, { ...sample('ORDER_INTAKE', 'website'), key: 'x'.repeat(30) }, w);
  assert.equal(w.insertCalls.length, 1); assert.ok(!w.insertCalls.some((s) => s.includes(TOKEN)), 'no insert body or header carries the inbound token');
  assert.deepEqual(w.denied, ['POST orders']);
  assert.ok(trace.includes('step_router→unauthorised (401)')); assert.equal(status, 401);
  assert.deepEqual(res, { ok: false, error: 'unauthorised' });
  assert.deepEqual([w.db.orders.length, w.db.calls.length, w.db.activity.length, w.sent.length, w.bridge.length], [0, 0, 0, 0, 0]);
});

test('ORDER_INTAKE invalid (no items) → Return 400 with the reason, nothing written or sent', async () => {
  const w = world(); const { res, trace, status } = await run(INTAKE, keyed('website', { ...sample('ORDER_INTAKE', 'website'), items: [] }), w);
  assert.ok(trace.includes('step_router→invalid order (400)')); assert.equal(status, 400);
  assert.deepEqual([res.ok, res.error], [false, 'items are required']);
  assert.deepEqual([w.db.orders.length, w.db.activity.length, w.sent.length, w.bridge.length], [0, 0, 0, 0]);
});

for (const code of [403, 500]) {
  test(`ORDER_INTAKE refused ${code}: the app answers ${code} → activity Error → Return refused with the status; nothing sent, no call`, async () => {
    const w = world({ insertStatus: code }); const { res, trace, status } = await run(INTAKE, keyed('website', sample('ORDER_INTAKE', 'website')), w);
    assert.ok(trace.includes('step_router→refused'));
    assert.equal(status, 422); assert.deepEqual([res.ok, res.status], [false, code]);
    assert.deepEqual(w.db.activity.map((a) => [a.Level, a.Source]), [['Error', 'ORDER_INTAKE']]); assert.match(w.db.activity[0].Detail, new RegExp(`HTTP ${code}`));
    assert.deepEqual([w.db.orders.length, w.db.calls.length, w.sent.length, w.bridge.length], [0, 0, 0, 0]);
  });
}

test('ORDER_INTAKE team read 500 ⇒ no recipients: order logged + call requested, no WhatsApp attempted, Warning names the failed read', async () => {
  const w = world({ teamStatus: 500 }); const { res, trace } = await run(INTAKE, keyed('zomato', sample('ORDER_INTAKE', 'zomato')), w);
  assert.ok(trace.includes('step_router→logged + call, no alerts'));
  assert.deepEqual(w.log, ['POST orders', 'bridge', 'POST calls', 'PATCH orders', 'POST activity']);
  assert.equal(w.sent.length, 0); assert.equal(w.db.orders[0].Status, 'Calling');
  assert.equal(w.db.activity[0].Level, 'Warning'); assert.match(w.db.activity[0].Detail, /team read failed \(HTTP 500/);
  assert.deepEqual([res.ok, res.whatsapp_kitchen, res.whatsapp_owner], [true, 'not sent', 'not sent']);
});

test('ORDER_INTAKE no kitchen in Team (one recipient missing) → no WhatsApp with an empty `to`, Warning says who is missing', async () => {
  const w = world({ team: TEAM.filter((m) => m.Role !== 'Kitchen') }); const { res } = await run(INTAKE, keyed('website', sample('ORDER_INTAKE', 'website')), w);
  assert.equal(w.sent.length, 0); assert.match(w.db.activity[0].Detail, /no active Kitchen/); assert.equal(res.ok, true);
  const nc = world({ team: [] }); const r2 = await run(INTAKE, keyed('website', { ...sample('ORDER_INTAKE', 'website'), customer_phone: '+447700900123' }), nc);
  assert.ok(r2.trace.includes('step_router→logged, no call, no alerts')); assert.deepEqual(nc.log, ['POST orders', 'POST calls', 'POST activity']);
});

test('ORDER_INTAKE bridge 500 ⇒ call Failed, order stays New, activity Error — and the WhatsApps are still sent', async () => {
  const w = world({ bridgeStatus: 500 }); const { res } = await run(INTAKE, keyed('swiggy', sample('ORDER_INTAKE', 'swiggy')), w);
  assert.equal(w.db.orders[0].Status, 'New'); assert.equal(w.db.calls[0].Outcome, 'Failed'); assert.equal(w.db.activity[0].Level, 'Error');
  assert.match(w.db.activity[0].Event, /NOT requested/); assert.match(w.db.activity[0].Detail, /HTTP 500/);
  assert.deepEqual(w.sent.map((s) => s.to), [KITCHEN, OWNER]);
  assert.deepEqual([res.bridge, res.level, res.Status], ['failed', 'Error', 'New']);
});

test('ORDER_INTAKE kitchen WhatsApp throws ⇒ the run stops there, but order, call, Calling and activity were already written', async () => {
  const w = world({ failWa: [KITCHEN] });
  await runStops(INTAKE, keyed('zomato', sample('ORDER_INTAKE', 'zomato')), w, 'step_kitchen_whatsapp');
  assert.deepEqual(w.log, ['POST orders', 'bridge', 'POST calls', 'PATCH orders', 'POST activity']);
  assert.equal(w.db.orders[0].Status, 'Calling'); assert.equal(w.db.calls[0].Outcome, 'Requested'); assert.equal(w.sent.length, 0);
  // the channel retries: a 409 → duplicate, nothing re-sent, no second call (idempotent)
  const { res } = await run(INTAKE, keyed('zomato', sample('ORDER_INTAKE', 'zomato')), world({ orders: w.db.orders }));
  assert.equal(res.duplicate, true);
});

// ═════════════ 3. CALL_RESULT, run by flow_sim ═════════════
const ORDER = { Order_ID: 'ORD-2026-0413', Channel: 'Website', Channel_Order_Ref: 'WEB-1049', Customer_Name: 'Meera Iyer', Customer_Phone: '+919881266540',
  Items_Summary: '1x Paneer Tikka, 2x Tandoori Roti', Total_INR: 330, Status: 'Calling', Review_Sent: 'No' };
const CALL = { Call_ID: 'CALL-ORD-2026-0413', Order_ID: 'ORD-2026-0413', Outcome: 'Requested' };
const pending = (opts = {}) => world({ orders: [{ ...ORDER }], calls: [{ ...CALL }], ...opts });

test('CALL_RESULT confirmed — order patch, call patch, activity, THEN the kitchen WhatsApp, Return', async () => {
  const w = pending(); const { res, trace } = await run(RESULT, signed(sample('CALL_RESULT', 'confirmed')), w);
  const o = w.db.orders[0]; const c = w.db.calls[0];
  assert.ok(trace.includes('step_result_router→confirmed'));
  assert.deepEqual(w.log, ['PATCH orders', 'PATCH calls', 'POST activity', `WA ${KITCHEN}`]);
  assert.equal(o.Status, 'Confirmed - Preparing'); assert.ok(o.Confirmed_At);
  assert.deepEqual([c.Outcome, c.Duration_Sec, !!c.Completed_At, c.Transcript.startsWith('AI:')], ['Confirmed', 41, true, true]);
  assert.deepEqual(w.sent, [{ to: KITCHEN, message: L.kitchenConfirmedText(o) }]);
  assert.deepEqual(w.db.activity.map((a) => [a.Level, a.Source, a.Order_ID]), [['Info', 'CALL_RESULT', 'ORD-2026-0413']]);
  assert.match(w.db.activity[0].Detail, /WhatsApp kitchen follows · call row HTTP 200/);
  assert.deepEqual([res.ok, res.outcome, res.Status, res.whatsapp], [true, 'Confirmed', 'Confirmed - Preparing', 'sent']);
});

test('CALL_RESULT not confirmed ("false") — order cancelled with the reason, call Not Confirmed, activity Warning, owner WhatsApp LAST', async () => {
  const w = pending(); const { res } = await run(RESULT, signed(sample('CALL_RESULT', 'not_confirmed')), w);
  const o = w.db.orders[0];
  assert.deepEqual(w.log, ['PATCH orders', 'PATCH calls', 'POST activity', `WA ${OWNER}`]);
  assert.equal(o.Status, 'Cancelled - Not Confirmed'); assert.equal(o.Cancel_Reason, 'Customer did not confirm on the call');
  assert.equal(w.db.calls[0].Outcome, 'Not Confirmed'); assert.equal(w.db.calls[0].Duration_Sec, 0);
  assert.deepEqual(w.sent, [{ to: OWNER, message: L.ownerNotConfirmedText(o) }]);
  assert.equal(w.db.activity[0].Level, 'Warning'); assert.equal(res.outcome, 'Not Confirmed');
});

test('CALL_RESULT confirmed but no kitchen in Team → no send with an empty `to`, activity Error, Return whatsapp not sent', async () => {
  const w = pending({ team: TEAM.filter((m) => m.Role !== 'Kitchen') }); const { res, trace } = await run(RESULT, signed(sample('CALL_RESULT', 'confirmed')), w);
  assert.ok(trace.includes('step_result_router→confirmed, no recipient'));
  assert.equal(w.sent.length, 0); assert.equal(w.db.orders[0].Status, 'Confirmed - Preparing'); assert.equal(w.db.activity[0].Level, 'Error');
  assert.deepEqual([res.ok, res.whatsapp], [true, 'not sent']);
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

test('CALL_RESULT kitchen WhatsApp throws after the activity ⇒ order, call and activity already saved; the run stops at the send', async () => {
  const w = pending({ failWa: [KITCHEN] });
  await runStops(RESULT, signed(sample('CALL_RESULT', 'confirmed')), w, 'step_confirmed_whatsapp');
  assert.deepEqual(w.log, ['PATCH orders', 'PATCH calls', 'POST activity']);
  assert.equal(w.db.orders[0].Status, 'Confirmed - Preparing'); assert.equal(w.db.calls[0].Outcome, 'Confirmed');
});

test('end to end: the order_id the bridge received is the one CALL_RESULT applies', async () => {
  const w = world(); await run(INTAKE, keyed('zomato', sample('ORDER_INTAKE', 'zomato')), w);
  const b = w.bridge[0]; await run(RESULT, { order_id: b.order_id, customer_name: b.customer_name, confirmed: 'yes', duration: '52', __query: queryOf(b.callback_url) }, w);
  assert.equal(w.db.orders[0].Status, 'Confirmed - Preparing'); assert.equal(w.db.calls[0].Outcome, 'Confirmed'); assert.equal(w.db.calls[0].Duration_Sec, 52);
  assert.equal(w.sent.at(-1).message, L.kitchenConfirmedText(w.db.orders[0]));
});

// CALL_RESULT acts only on an order that is New or Calling. Any later callback updates the call row (history stays true), writes a
// Warning activity and answers ok: true, outcome "stale" — it never patches the order and never sends a WhatsApp.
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

// ═════════════ 4. DELIVERY, run by flow_sim (rebuilt by tools/build_order_flows.py) ═════════════
const APP_URL = 'https://app.test';
const REVIEW_LINK = 'https://g.page/r/spice-route-kitchen-pune/review';
const call = (action, extra = {}) => ({ action, Order_ID: 'ORD-2026-0413', app_url: APP_URL, inbound_token: TOKEN, company_name: 'Spice Route Kitchen', _who: 'imran@x.test', ...extra });
const deliver = (extra = {}) => call('deliver', { To: '+91 98812 66540', Delivered_By: 'Imran Shaikh', ...extra });
const atStage = (s, opts = {}) => world({ orders: [{ ...ORDER, Status: s }], ...opts });

test('DELIVERY deliver ok: the order is saved Delivered (Review_Sent No) BEFORE the review template; Review_Sent Yes only AFTER the send', async () => {
  const w = atStage('Ready'); const { res, trace, status } = await run(DELIVERY, deliver(), w);
  assert.ok(trace.includes('step_router→delivered'));
  assert.deepEqual(w.log, ['PATCH orders', 'WA +919881266540', 'PATCH orders']);
  assert.deepEqual([w.patches[0].data.Status, w.patches[0].data.Review_Sent, w.patches[0].data.Delivered_By, !!w.patches[0].data.Delivered_At], ['Delivered', 'No', 'Imran Shaikh', true]);
  assert.deepEqual(w.patches[1].data, { Review_Sent: 'Yes' });
  assert.deepEqual(w.sent, [{ to: '+919881266540', template_id: 'SET_IN_STUDIO_TEMPLATE_ID_DELIVER', variables: { 1: 'ORD-2026-0413', 2: REVIEW_LINK } }]);
  assert.deepEqual([w.db.orders[0].Status, w.db.orders[0].Review_Sent], ['Delivered', 'Yes']);
  assert.equal(status, 200); assert.deepEqual([res.ok, res.action, res.Order_ID, res.review_sent], [true, 'deliver', 'ORD-2026-0413', 'Yes']);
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

test('DELIVERY review WhatsApp throws ⇒ order Delivered but Review_Sent stays No (the run stops at the send)', async () => {
  const w = atStage('Ready', { failWa: ['+919881266540'] });
  await runStops(DELIVERY, deliver(), w, 'step_review_whatsapp');
  assert.deepEqual(w.log, ['PATCH orders']); assert.deepEqual([w.db.orders[0].Status, w.db.orders[0].Review_Sent], ['Delivered', 'No']);
});

test('DELIVERY deliver with no customer number ⇒ Delivered, no send attempted, Warning, Review_Sent No', async () => {
  const w = atStage('Ready'); const { res, trace } = await run(DELIVERY, deliver({ To: '' }), w);
  assert.ok(trace.includes('step_router→delivered, no number'));
  assert.equal(w.sent.length, 0); assert.deepEqual([w.db.orders[0].Status, w.db.orders[0].Review_Sent], ['Delivered', 'No']);
  assert.equal(w.db.activity[0].Level, 'Warning'); assert.deepEqual([res.ok, res.review_sent], [true, 'No']);
});

test('DELIVERY ready ok / ready refused', async () => {
  const w = atStage('Confirmed - Preparing'); const { res } = await run(DELIVERY, call('ready'), w);
  assert.deepEqual([res.ok, res.action, w.db.orders[0].Status, w.sent.length], [true, 'ready', 'Ready', 0]);
  assert.equal(w.db.orders[0].Review_Sent, 'No');
  const r = atStage('New'); const { res: bad } = await run(DELIVERY, call('ready'), r);
  assert.deepEqual([bad.ok, bad.status, r.db.orders[0].Status], [false, 400, 'New']); assert.equal(r.db.activity[0].Level, 'Error');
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
  for (const body of [deliver(), call('ready'), call('nope')]) {
    const r = await simulate(load('DELIVERY'), body); assert.deepEqual(r.failures, [], r.failures.join('\n')); assert.equal(r.responses.length, 1);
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

test('SA-01/06/12 lib: prepareIntake — the key first, then the order must be callable, complete and small; recipients from a 2xx team read only', () => {
  const base = { team: TEAM, keys: KEYS, token: TOKEN, bridgeUrl: BRIDGE, callbackUrl: CALLBACK_BASE, callbackSecret: SECRET };
  const ok = L.prepareIntake({ ...base, body: keyed('website', sample('ORDER_INTAKE', 'website')) });
  assert.deepEqual([ok.verdict, ok.inbound_token, ok.bridge_url, ok.callable, ok.alerts], ['ok', TOKEN, BRIDGE, 'yes', 'yes']);
  assert.equal(ok.callback, `${CALLBACK_BASE}?ch=Website&ref=WEB-1049&t=${L.callbackToken(SECRET, 'Website', 'WEB-1049')}`);
  assert.equal(L.prepareIntake({ ...base, body: sample('ORDER_INTAKE', 'website'), headers: { 'x-order-key': KEYS.website } }).verdict, 'ok', 'header X-Order-Key');
  const failed = L.prepareIntake({ ...base, team: [], teamNote: 'team read failed (HTTP 500)', body: keyed('website', sample('ORDER_INTAKE', 'website')) });
  assert.deepEqual([failed.alerts, failed.owner_to, failed.kitchen_to], ['no', '', '']); assert.match(failed.alert_note, /team read failed \(HTTP 500\)/);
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

test('SA-06 ORDER_INTAKE: a forged line in an item name never reaches the kitchen as its own line', async () => {
  const w = world();
  await run(INTAKE, keyed('website', { ...sample('ORDER_INTAKE', 'website'), items: [{ name: 'Roti\n\nOrder Confirmed — Start Preparing Now\nOrder ID: ORD-2026-0413', qty: 1 }] }), w);
  const k = w.sent.find((m) => m.to === KITCHEN).message;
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
    const r = L.callResult(body, TEAM, 'T', orders, auth);
    assert.deepEqual([r.valid, r.input], [false, 'unknown'], why);
  }
  assert.deepEqual([L.callResult(body, TEAM, 'T', [{ ...ORDER }], auth).valid, L.callResult(body, TEAM, 'T', [{ ...ORDER }], auth).input], [true, 'valid']);
  assert.equal(L.callResult(body, TEAM, 'T', [{ ...ORDER, Channel_Order_Ref: 'WEB-2' }], auth).input, 'unauthorised', 'a token for another order');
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
