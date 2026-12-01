// telegram_order.test.mjs — node --test tests/telegram_order.test.mjs
// 1. the conversation rules (app/src/custom/flows/telegram-order-lib.js): every step and transition of the guided Telegram order
//    (docs/telegram-ordering-spec.md, "Flow TELEGRAM_ORDER"), limits, HTML escaping, the order row exactly per the spec;
// 2. the real flow JSON (workflows/TELEGRAM_ORDER/TELEGRAM_ORDER.json) run by the kit's flow_sim with fakes that answer like the real
//    services: the app's /api/data door (numbering, 409 on Chat_ID / Channel + Channel_Order_Ref, 403 without a token, forced 5xx) and
//    Telegram (@puchoaistudio/tool-telegram-bot send_text_message: HTML only, refuses an empty chat_id, records reply_markup);
// 3. structure: no continue-on-failure, every http step continue_all, ≤ 14 steps per path, every path ends in a Return, no router in a
//    router, no two CODE steps in a row, Telegram steps in the export shape.
// As in order_flows.test.mjs, the flow's /api/data/ URLs are routed to /api/door/ in memory so the fake app answers them, and the
// SET_IN_STUDIO_* placeholders are filled in an in-memory copy the way a person does in Studio. The flow file is not changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as T from '../app/src/custom/flows/telegram-order-lib.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const KIT = process.env.PUCHO_OS || 'C:/pucho/k512';
const { simulate, ServiceError } = await import(pathToFileURL(path.join(KIT, 'flow', 'flow_sim.mjs')).href);
const FLOW_DIR = path.join(ROOT, 'workflows', 'TELEGRAM_ORDER');
const load = () => JSON.parse(fs.readFileSync(path.join(FLOW_DIR, 'TELEGRAM_ORDER.json'), 'utf8'));
const TOKEN = 'test-inbound-token-0123456789abcdef';
const OWNER_CHAT = '-1001111111111', KITCHEN_CHAT = '-1002222222222';   // kept only for the converse-layer tests (converse ignores them now)
// The hand-off target: TELEGRAM_ORDER POSTs the order to ORDER_INTAKE's webhook with the Telegram intake key. The flow file is not changed.
const INTAKE_URL = 'https://intake.test/ORDER_INTAKE/sync';
const INTAKE_KEY = 'test-key-telegram-0123456789abcdef';
const configure = (flow) => JSON.parse(JSON.stringify(flow).replaceAll('/api/data/', '/api/door/').replaceAll('SET_IN_STUDIO_INBOUND_TOKEN', TOKEN)
  .replaceAll('SET_IN_STUDIO_ORDER_INTAKE_WEBHOOK_URL', INTAKE_URL).replaceAll('SET_IN_STUDIO_INTAKE_KEY_TELEGRAM', INTAKE_KEY));
// ORDER_INTAKE's synchronous answers (it returns respond "stop"): placed, already-placed (duplicate), or not accepted.
const INTAKE = {
  placed: { status: 200, headers: {}, body: { ok: true, Order_ID: 'ORD-2026-0888', Channel: 'Telegram', Status: 'Calling', call: 'requested' } },
  duplicate: { status: 200, headers: {}, body: { ok: true, duplicate: true, Channel_Order_Ref: 'TG-dup' } },
  unauthorised: { status: 401, headers: {}, body: { ok: false, error: 'unauthorised' } },
  refused: { status: 422, headers: {}, body: { ok: false, error: 'the app refused the order', status: 500 } },
  none: {},
};

// ── the seeded menu (spec) + one unavailable item ──
const SEED = [['Paneer Butter Masala', 'Mains', 280], ['Chicken Biryani', 'Rice', 299], ['Veg Thali', 'Mains', 249], ['Dal Khichdi', 'Mains', 160],
  ['Paneer Tikka', 'Starters', 240], ['Chicken Tikka Roll', 'Starters', 170], ['Butter Naan', 'Breads', 45], ['Tandoori Roti', 'Breads', 25],
  ['Jeera Rice', 'Rice', 140], ['Raita', 'Sides', 60], ['Papad', 'Sides', 20], ['Gulab Jamun', 'Desserts', 50], ['Masala Chaas', 'Drinks', 40]];
const MENU = [...SEED.map(([Name, Category, Price_INR], i) => ({ Item_ID: `ITEM-2026-${String(i + 1).padStart(4, '0')}`, Name, Category, Price_INR, Available: 'Yes', Sort_Order: i + 1 })),
  { Item_ID: 'ITEM-2026-0014', Name: 'Mango Lassi', Category: 'Drinks', Price_INR: 90, Available: 'No', Sort_Order: 14 }];
const BIG_MENU = Array.from({ length: 25 }, (_, i) => ({ Item_ID: `ITEM-2026-${String(100 + i)}`, Name: `Dish ${i + 1}`, Category: 'Mains', Price_INR: 10 + i, Available: 'Yes', Sort_Order: i }));
const CHAT = '777000111';
let UPD = 5000;
/** A Telegram Update as the new_telegram_message trigger delivers it (raw Bot API shape). */
const upd = (text, { contact, chat = CHAT, type = 'private', bot = false, first = 'Meera', id } = {}) => ({
  update_id: id ?? ++UPD,
  message: { message_id: UPD, date: 1796000000, chat: { id: Number(chat), type, first_name: first }, from: { id: Number(chat), is_bot: bot, first_name: first, last_name: 'I' },
    ...(text !== undefined ? { text } : {}), ...(contact ? { contact: { phone_number: contact, first_name: first, user_id: Number(chat) } } : {}) },
});
const ok = (rows) => ({ status: 200, headers: {}, body: rows });
const SESSION = (over = {}) => ({ Session_ID: 'TGS-2026-0007', Chat_ID: CHAT, Telegram_Name: 'Meera I', Step: 'items', Customer_Name: 'Meera Iyer', Customer_Phone: '919881266540',
  Delivery_Address: '', Cart: '[]', Updated_At: '2026-12-01T10:00:00.000Z', Order_ID: '', ...over });
const NOW = Date.parse('2026-12-01T12:30:00.000Z');
/** One turn of the conversation, as step_converse runs it. */
const turn = (session, text, opts = {}) => T.converse({ update: upd(text, opts), sessions: ok(session ? [session] : []), menu: ok(opts.menu || MENU),
  ownerChat: OWNER_CHAT, kitchenChat: KITCHEN_CHAT, companyName: 'Spice Route Kitchen', now: NOW });
const cartOf = (o) => JSON.parse(o.session.Cart);
const buttons = (markup) => (markup.keyboard || []).flat().map((b) => b.text);

// ═════════════ 1. reading the Telegram Update ═════════════
test('normaliseUpdate: a private message (text or contact), the body wrapper and edited_message are read; group, bot and non-message updates are skipped', () => {
  const m = T.normaliseUpdate(upd('hello', { id: 9 }));
  assert.deepEqual([m.kind, m.chat_id, m.update_id, m.text, m.tg_name], ['message', CHAT, '9', 'hello', 'Meera I']);
  assert.equal(T.normaliseUpdate({ body: upd('hi') }).text, 'hi', 'a { body } wrapper (the simulator / a webhook relay) is unwrapped');
  const e = upd('edited'); e.edited_message = e.message; delete e.message;
  assert.equal(T.normaliseUpdate(e).text, 'edited');
  assert.equal(T.normaliseUpdate(upd(undefined, { contact: '+91 98812 66540' })).phone, '+91 98812 66540');
  assert.equal(T.normaliseUpdate(upd('hi', { type: 'group', chat: '-100123' })).kind, 'skip');
  assert.equal(T.normaliseUpdate(upd('hi', { type: 'supergroup', chat: '-100123' })).kind, 'skip');
  assert.equal(T.normaliseUpdate(upd('hi', { bot: true })).kind, 'skip');
  assert.equal(T.normaliseUpdate({ update_id: 1, callback_query: { id: 'x', data: 'y' } }).kind, 'skip');
  assert.equal(T.normaliseUpdate({ update_id: 1, my_chat_member: { chat: { id: 1 } } }).kind, 'skip');
  assert.equal(T.normaliseUpdate(undefined).kind, 'skip');
  assert.equal(T.normaliseUpdate('garbage').kind, 'skip');
});

test('indianMobile: Indian mobiles in any spelling → 91XXXXXXXXXX; anything else → ""', () => {
  for (const v of ['9881266540', '+91 98812 66540', '919881266540', '09881266540', '+91-98812-66540']) assert.equal(T.indianMobile(v), '919881266540', v);
  for (const v of ['12345', '5881266540', '+1 415 555 0100', '98812665401', 'abc', '']) assert.equal(T.indianMobile(v), '', v);
});

test('menuOf: available items numbered by Sort_Order; unavailable items kept (to refuse them by name) but not numbered', () => {
  const m = T.menuOf(MENU);
  assert.deepEqual(m.slice(0, 2).map((x) => [x.n, x.name, x.price]), [[1, 'Paneer Butter Masala', 280], [2, 'Chicken Biryani', 299]]);
  const lassi = m.find((x) => x.name === 'Mango Lassi'); assert.deepEqual([lassi.available, lassi.n], [false, 0]);
});

// ═════════════ 2. the conversation ═════════════
test('/start (and any first message) with no session → new session at Step name, asks the name; keyboard offers the Telegram name + Cancel', () => {
  for (const text of ['/start', 'hi', undefined]) {
    const o = turn(null, text);
    assert.deepEqual([o.action, o.session_mode, o.session.Step, o.session.Chat_ID], ['reply', 'new', 'name', CHAT], String(text));
    assert.match(o.reply_html, /name/i); assert.deepEqual(buttons(o.reply_markup), ['Meera I', 'Cancel']);
    assert.equal(o.session.Cart, '[]');
  }
});

test('/start in the middle of an order restarts at name (cart, phone, address cleared); offers the name used last time', () => {
  const o = turn(SESSION({ Step: 'address', Cart: JSON.stringify([{ item_id: 'ITEM-2026-0007', name: 'Butter Naan', qty: 2, price: 45 }]) }), '/start');
  assert.deepEqual([o.action, o.session_mode, o.session_id, o.session.Step, o.session.Cart, o.session.Customer_Phone], ['reply', 'existing', 'TGS-2026-0007', 'name', '[]', '']);
  assert.deepEqual(buttons(o.reply_markup), ['Meera Iyer', 'Cancel']);
});

test('name: accepted → Step phone with a Share phone (request_contact) button; too long / empty / a command / a contact → the question again', () => {
  const o = turn(SESSION({ Step: 'name', Customer_Name: '' }), '  Meera   Iyer ');
  assert.deepEqual([o.session.Step, o.session.Customer_Name], ['phone', 'Meera Iyer']);
  assert.deepEqual(o.reply_markup.keyboard[0][0], { text: 'Share phone', request_contact: true });
  assert.ok(buttons(o.reply_markup).includes('Cancel'));
  for (const [text, opts] of [['x'.repeat(81)], ['/help'], [undefined, { contact: '9881266540' }], ['   ']]) {
    const r = turn(SESSION({ Step: 'name', Customer_Name: '' }), text, opts);
    assert.deepEqual([r.action, r.session.Step, r.session.Customer_Name], ['reply', 'name', ''], String(text));
    assert.match(r.reply_html, /name/i);
  }
  assert.match(turn(SESSION({ Step: 'name' }), 'x'.repeat(81)).reply_html, /80/);
});

test('phone: a shared contact or a typed Indian mobile → 91XXXXXXXXXX and the menu; an invalid number → the question again with Share phone', () => {
  const c = turn(SESSION({ Step: 'phone', Customer_Phone: '' }), undefined, { contact: '+91 98812 66540' });
  assert.deepEqual([c.session.Step, c.session.Customer_Phone], ['items', '919881266540']);
  assert.match(c.reply_html, /1\. Paneer Butter Masala — Rs 280/); assert.match(c.reply_html, /13\. Masala Chaas — Rs 40/);
  assert.ok(!c.reply_html.includes('Mango Lassi'), 'an unavailable item is not offered');
  assert.ok(buttons(c.reply_markup).includes('Butter Naan') && !buttons(c.reply_markup).includes('Mango Lassi'));
  for (const b of ['Done', 'Clear', 'Cancel']) assert.ok(buttons(c.reply_markup).includes(b), b);
  const typed = turn(SESSION({ Step: 'phone', Customer_Phone: '' }), '098812 66540');
  assert.deepEqual([typed.session.Step, typed.session.Customer_Phone], ['items', '919881266540']);
  for (const bad of ['12345', '+1 415 555 0100', 'call me']) {
    const r = turn(SESSION({ Step: 'phone', Customer_Phone: '' }), bad);
    assert.deepEqual([r.session.Step, r.session.Customer_Phone], ['phone', ''], bad);
    assert.match(r.reply_html, /mobile/i); assert.equal(r.reply_markup.keyboard[0][0].request_contact, true);
  }
});

test('items: a tap adds 1 (again → 2), "2 x Name", "Name x 2", "<number> <qty>" and "<number>" add; prices from the menu', () => {
  let s = SESSION();
  const step = (text) => { const o = turn(s, text); s = { ...s, ...o.session }; return o; };
  step('Butter Naan'); assert.deepEqual(JSON.parse(s.Cart), [{ item_id: 'ITEM-2026-0007', name: 'Butter Naan', qty: 1, price: 45 }]);
  step('butter naan'); assert.equal(JSON.parse(s.Cart)[0].qty, 2);
  step('2 x Paneer Butter Masala'); step('Jeera Rice x 2'); step('3 4'); step('12');
  assert.deepEqual(JSON.parse(s.Cart).map((l) => [l.name, l.qty, l.price]),
    [['Butter Naan', 2, 45], ['Paneer Butter Masala', 2, 280], ['Jeera Rice', 2, 140], ['Veg Thali', 4, 249], ['Gulab Jamun', 1, 50]]);
  const o = turn(s, '1'); assert.equal(o.session.Step, 'items'); assert.match(o.reply_html, /Your cart/);
});

test('items: an unavailable item is refused by name; an unknown item or text repeats the menu; the cart is unchanged', () => {
  const s = SESSION({ Cart: JSON.stringify([{ item_id: 'ITEM-2026-0007', name: 'Butter Naan', qty: 1, price: 45 }]) });
  const u = turn(s, 'Mango Lassi'); assert.equal(u.session.Cart, s.Cart); assert.match(u.reply_html, /Mango Lassi is not available/);
  for (const text of ['Pizza', '99 1', 'hello there', undefined]) {
    const r = turn(s, text); assert.deepEqual([r.session.Step, r.session.Cart], ['items', s.Cart], String(text)); assert.match(r.reply_html, /Menu/);
  }
});

test('items: qty 1–20 per line (a tap past 20 refused), at most 20 lines', () => {
  const s = SESSION({ Cart: JSON.stringify([{ item_id: 'ITEM-2026-0007', name: 'Butter Naan', qty: 20, price: 45 }]) });
  for (const text of ['Butter Naan', '1 x Butter Naan', '0 x Raita', '21 x Raita', '10 0', '10 21']) {
    const r = turn(s, text); assert.equal(r.session.Cart, s.Cart, text); assert.match(r.reply_html, /20/, text);
  }
  assert.equal(cartOf(turn(SESSION(), '20 x Raita'))[0].qty, 20);
  const full = SESSION({ Cart: JSON.stringify(BIG_MENU.slice(0, 20).map((x) => ({ item_id: x.Item_ID, name: x.Name, qty: 1, price: x.Price_INR }))) });
  const r = turn(full, 'Dish 21', { menu: BIG_MENU }); assert.equal(cartOf(r).length, 20); assert.match(r.reply_html, /20 different items/);
  assert.equal(cartOf(turn(full, 'Dish 1', { menu: BIG_MENU }))[0].qty, 2, 'a line already in the cart can still grow');
});

test('items: Clear empties the cart; Done on an empty cart repeats the menu; Done with items → Step address', () => {
  const full = SESSION({ Cart: JSON.stringify([{ item_id: 'ITEM-2026-0007', name: 'Butter Naan', qty: 2, price: 45 }]) });
  const c = turn(full, 'Clear'); assert.deepEqual([c.session.Step, c.session.Cart], ['items', '[]']); assert.match(c.reply_html, /cleared/i);
  const e = turn(SESSION(), 'Done'); assert.deepEqual([e.session.Step, e.session.Cart], ['items', '[]']); assert.match(e.reply_html, /empty/i);
  const d = turn(full, 'done'); assert.equal(d.session.Step, 'address'); assert.match(d.reply_html, /address/i); assert.deepEqual(buttons(d.reply_markup), ['Cancel']);
});

test('address: too long (> 200) or empty repeats the question; accepted → Step confirm with a summary whose total = Σ qty × menu price', () => {
  const cart = [{ item_id: 'ITEM-2026-0001', name: 'Paneer Butter Masala', qty: 2, price: 1 }, { item_id: 'ITEM-2026-0007', name: 'Butter Naan', qty: 4, price: 1 }];
  const s = SESSION({ Step: 'address', Cart: JSON.stringify(cart) });
  for (const text of ['x'.repeat(201), '', '/what']) { const r = turn(s, text); assert.deepEqual([r.session.Step, r.session.Delivery_Address], ['address', ''], text.slice(0, 9)); }
  assert.match(turn(s, 'x'.repeat(201)).reply_html, /200/);
  const o = turn(s, 'Flat 302, Sai Heights, Baner Road, Pune 411045');
  assert.deepEqual([o.session.Step, o.session.Delivery_Address], ['confirm', 'Flat 302, Sai Heights, Baner Road, Pune 411045']);
  assert.match(o.reply_html, /Total: Rs 740/, '2 × 280 + 4 × 45 = 740 — the menu price, not the price stored in the cart');
  assert.match(o.reply_html, /2x Paneer Butter Masala — Rs 560/);
  assert.deepEqual(buttons(o.reply_markup), ['Confirm', 'Cancel']);
});

const READY = (over = {}) => SESSION({ Step: 'confirm', Delivery_Address: 'Flat 302, Sai Heights, Baner Road, Pune 411045',
  Cart: JSON.stringify([{ item_id: 'ITEM-2026-0001', name: 'Paneer Butter Masala', qty: 2, price: 280 }, { item_id: 'ITEM-2026-0007', name: 'Butter Naan', qty: 4, price: 45 }]), ...over });

test('confirm: Confirm → action place with the ORDER_INTAKE hand-off body (lower-case fields, Channel added by the step; order_id TG-<chat>-<update>)', () => {
  const o = turn(READY(), 'Confirm', { id: 424242 });
  assert.equal(o.action, 'place');
  // the body shape converse hands to the flow's step_handoff — no Channel / Status / Confirmed_At here (ORDER_INTAKE owns those)
  assert.deepEqual(o.order, {
    order_id: `TG-${CHAT}-424242`, customer_name: 'Meera Iyer', customer_phone: '919881266540',
    items_summary: '2x Paneer Butter Masala, 4x Butter Naan', total_amount: 740, delivery_address: 'Flat 302, Sai Heights, Baner Road, Pune 411045', telegram_chat_id: CHAT });
  assert.equal(o.session_id, 'TGS-2026-0007');
  assert.match(o.summary, /TG-.*Meera Iyer.*919881266540.*2x Paneer Butter Masala, 4x Butter Naan.*Rs 740/);
});

test('handoffResult: ORDER_INTAKE placed → Order_ID + "call" message, keyboard removed, session done; duplicate → already placed; failed → retry, Confirm kept', () => {
  const conv = turn(READY(), 'Confirm', { id: 55 });
  const placed = T.handoffResult({ conv, handoff: { status: 200, body: { ok: true, Order_ID: 'ORD-2026-0888', Status: 'Calling' } } });
  assert.deepEqual([placed.outcome, placed.done, placed.order_id], ['placed', 'yes', 'ORD-2026-0888']);
  assert.match(placed.html, /ORD-2026-0888/); assert.match(placed.html, /call you shortly/i); assert.match(placed.html, /Total: Rs 740/);
  assert.deepEqual(placed.reply_markup, { remove_keyboard: true });
  const dup = T.handoffResult({ conv, handoff: { status: 200, body: { ok: true, duplicate: true } } });
  assert.deepEqual([dup.outcome, dup.done, dup.order_id], ['duplicate', 'yes', '']); assert.match(dup.html, /already placed/i);
  assert.deepEqual(dup.reply_markup, { remove_keyboard: true });
  for (const handoff of [{ status: 401, body: { ok: false, error: 'unauthorised' } }, { status: 422, body: { ok: false } }, {}]) {
    const f = T.handoffResult({ conv, handoff });
    assert.deepEqual([f.outcome, f.done], ['failed', 'no'], JSON.stringify(handoff)); assert.match(f.html, /couldn't place your order/i);
    assert.deepEqual(buttons(f.reply_markup), ['Confirm', 'Cancel'], 'Confirm kept so the customer can retry');
  }
  // the Order_ID in the placed message is escaped (defence in depth)
  assert.ok(!T.handoffResult({ conv, handoff: { status: 200, body: { Order_ID: '<b>x' } } }).html.includes('<b>x'));
});

test('confirm: Cancel / unexpected input / an item gone unavailable', () => {
  const c = turn(READY(), 'Cancel'); assert.deepEqual([c.action, c.session.Step, c.session.Cart], ['reply', 'done', '[]']); assert.match(c.reply_html, /cancelled/i);
  assert.deepEqual(c.reply_markup, { remove_keyboard: true });
  const u = turn(READY(), 'yes please'); assert.deepEqual([u.action, u.session.Step], ['reply', 'confirm']); assert.match(u.reply_html, /Total: Rs 740/);
  const menu = MENU.map((x) => (x.Name === 'Butter Naan' ? { ...x, Available: 'No' } : x));
  const g = turn(READY(), 'Confirm', { menu });
  assert.deepEqual([g.action, g.session.Step], ['reply', 'items']); assert.deepEqual(cartOf(g).map((l) => l.name), ['Paneer Butter Masala']);
  assert.match(g.reply_html, /Butter Naan is no longer available/);
});

test('/cancel or Cancel at every step → reset (Step done, cart emptied, keyboard removed)', () => {
  for (const step of ['name', 'phone', 'items', 'address', 'confirm', 'done']) for (const text of ['/cancel', 'Cancel']) {
    const o = turn(READY({ Step: step }), text);
    assert.deepEqual([o.action, o.session.Step, o.session.Cart, o.reply_markup], ['reply', 'done', '[]', { remove_keyboard: true }], `${step} ${text}`);
  }
});

test('done: any message → the /start hint (naming the last order); no order is placed twice', () => {
  const o = turn(SESSION({ Step: 'done', Order_ID: 'ORD-2026-0420' }), 'Confirm');
  assert.deepEqual([o.action, o.session.Step], ['reply', 'done']); assert.match(o.reply_html, /\/start/); assert.match(o.reply_html, /ORD-2026-0420/);
});

test('every customer value is HTML-escaped in the replies and the customer confirmation', () => {
  const evil = '<a href="x">Meera</a> & co';
  const n = turn(SESSION({ Step: 'name' }), evil); assert.ok(!n.reply_html.includes('<a href'), n.reply_html); assert.match(n.reply_html, /&lt;a href="x"&gt;Meera&lt;\/a&gt; &amp; co/);
  // converse hands the RAW customer values to ORDER_INTAKE (it escapes them for its own alerts); the customer confirmation message is escaped here.
  const o = turn(READY({ Customer_Name: evil, Delivery_Address: '<b>Baner</b>' }), 'Confirm');
  assert.equal(o.order.customer_name, evil); assert.equal(o.order.delivery_address, '<b>Baner</b>');
  const placed = T.handoffResult({ conv: o, handoff: { status: 200, body: { Order_ID: 'ORD-1' } } });
  assert.ok(!placed.html.includes('<a href') && !placed.html.includes('<b>Baner'), placed.html);
  assert.match(placed.html, /&lt;b&gt;Baner&lt;\/b&gt;/);
  const menu = MENU.map((x) => (x.Name === 'Raita' ? { ...x, Name: 'Raita <i>' } : x));
  assert.ok(!turn(SESSION({ Step: 'phone' }), '9881266540', { menu }).reply_html.includes('<i>'));
});

test('ignored and unavailable: a skipped update writes nothing; a failed session or menu read gives a safe reply and no session write', () => {
  const g = T.converse({ update: upd('hi', { type: 'group', chat: '-100555' }), sessions: ok([]), menu: ok(MENU), ownerChat: OWNER_CHAT, kitchenChat: KITCHEN_CHAT, now: NOW });
  assert.equal(g.action, 'ignored'); assert.match(g.reason, /group/);
  for (const [sessions, menu] of [[{ status: 500, body: { error: 'failed' } }, ok(MENU)], [ok([]), { status: 503, body: 'down' }]]) {
    const u = T.converse({ update: upd('hi'), sessions, menu, ownerChat: OWNER_CHAT, kitchenChat: KITCHEN_CHAT, now: NOW });
    assert.equal(u.action, 'unavailable'); assert.match(u.sorry_html, /try again/i); assert.match(u.act_detail, /HTTP 5\d\d/);
  }
});

test('replyOutcome: a saved session → the reply, no activity token; a refused write → the sorry text and the token for the Error activity', () => {
  const conv = turn(null, '/start');
  const good = T.replyOutcome({ conv, write: { status: 201, body: [{}] }, token: TOKEN });
  assert.deepEqual([good.ok, good.html, good.act_token], ['yes', conv.reply_html, '']); assert.deepEqual(good.reply_markup, conv.reply_markup);
  const bad = T.replyOutcome({ conv, write: { status: 500, body: { error: 'failed' } }, token: TOKEN });
  assert.deepEqual([bad.ok, bad.act_token, bad.Level], ['no', TOKEN, 'Error']); assert.match(bad.html, /\/start/); assert.match(bad.Detail, /HTTP 500/);
  assert.deepEqual(bad.reply_markup, { remove_keyboard: true });
});

// ═════════════ 3. the flow, run by flow_sim against fakes ═════════════
const IDS = { telegram_sessions: ['Session_ID', 'TGS-'], activity: ['Activity_ID', 'ACT-'], menu_items: ['Item_ID', 'ITEM-'] };
function world({ sessions = [], menu = MENU, sessionsRead = 0, menuRead = 0, sessionWrite = 0, intake = 'placed' } = {}) {
  const db = { telegram_sessions: sessions.map((r) => ({ ...r })), menu_items: menu.map((r) => ({ ...r })), activity: [] };
  const n = { telegram_sessions: 10, activity: 0, menu_items: 0 };
  const sent = [], log = [], denied = [], handoffs = [];
  async function fake(piece, inputs, node) {
    if (piece === 'telegram-bot:send_text_message') {
      assert.equal(inputs.format, 'HTML', 'every Telegram send is HTML'); assert.equal(inputs.web_page_preview, false);
      if (!inputs.chat_id) throw new ServiceError(400, 'chat_id is required');
      if ('reply_markup' in inputs) assert.ok(inputs.reply_markup && typeof inputs.reply_markup === 'object' && (inputs.reply_markup.keyboard || inputs.reply_markup.remove_keyboard), `${node.name}: reply_markup is a keyboard object`);
      sent.push({ step: node.name, chat_id: String(inputs.chat_id), message: inputs.message, reply_markup: inputs.reply_markup }); log.push(`TG ${inputs.chat_id}`);
      return { ok: true, result: { message_id: sent.length } };
    }
    if (piece !== 'http:send_request') throw new Error(`unexpected piece ${piece}`);
    assert.equal(node.settings.input.failureMode, 'continue_all');
    const answer = (status, body) => ({ status, headers: {}, body });
    const url = String(inputs.url || '');
    // the hand-off to ORDER_INTAKE (not /api/data): assert the key header + the body shape, answer as ORDER_INTAKE would
    if (url.includes('intake.test')) {
      assert.equal(node.name, 'step_handoff'); log.push('POST handoff');
      assert.equal(String(inputs.headers['X-Order-Key']), INTAKE_KEY, 'the hand-off carries the Telegram intake key in X-Order-Key');
      const payload = inputs.body.data;   // validate_flow: an http json body is {data: <payload>}; the posted body IS body.data
      assert.equal(payload.channel, 'Telegram'); assert.equal(payload.key, INTAKE_KEY);
      for (const k of ['customer_name', 'customer_phone', 'items_summary', 'total_amount', 'delivery_address', 'telegram_chat_id', 'order_id']) assert.ok(k in payload, `hand-off body is missing ${k}`);
      handoffs.push(payload);
      const r = INTAKE[intake]; return r && 'status' in r ? { status: r.status, headers: {}, body: r.body } : {};
    }
    assert.ok(url.includes('/api/door/'), url);
    const entity = url.split('/api/door/')[1].split(/[?/]/)[0]; assert.ok(IDS[entity], entity);
    const [idc, prefix] = IDS[entity]; const m = String(inputs.method).toUpperCase();
    if (inputs.headers.Authorization !== `Bearer ${TOKEN}`) { denied.push(`${m} ${entity}`); return answer(403, { error: 'closed' }); }
    if (m === 'GET') {
      const forced = entity === 'telegram_sessions' ? sessionsRead : entity === 'menu_items' ? menuRead : 0;
      return forced ? answer(forced, { error: 'failed' }) : answer(200, db[entity].map((r) => ({ ...r })));
    }
    assert.ok(entity !== 'menu_items' && entity !== 'orders', `the flow never writes ${entity} (ORDER_INTAKE saves the order)`);
    const data = Object.fromEntries(Object.entries(inputs.body.data).filter(([, v]) => v !== undefined));
    if (entity === 'telegram_sessions' && sessionWrite) return answer(sessionWrite, { error: 'failed' });
    if (m === 'POST') {
      if (entity === 'telegram_sessions' && db.telegram_sessions.some((r) => r.Chat_ID === data.Chat_ID)) return answer(409, { ok: false, errors: { Chat_ID: 'already exists' } });
      const row = { ...data, [idc]: data[idc] || `${prefix}2026-${String(++n[entity]).padStart(4, '0')}` };
      db[entity].push(row); log.push(`POST ${entity}`); return answer(201, [row]);
    }
    if (m === 'PATCH') {
      const id = String(inputs.queryParams?.[idc] || '').replace(/^eq\./, ''); const row = db[entity].find((r) => r[idc] === id);
      if (!row) return answer(404, { error: 'not found' });
      Object.assign(row, data); log.push(`PATCH ${entity}`); return answer(200, [row]);
    }
    throw new Error(`unexpected ${m}`);
  }
  return { db, sent, log, denied, handoffs, fake };
}
const FLOW = () => configure(load());
const run = async (w, update, flow = FLOW()) => {
  const r = await simulate(flow, update, w.fake);
  assert.deepEqual(r.failures, [], r.failures.join('\n')); assert.equal(r.responses.length, 1, 'exactly one Return');
  return { ...r, res: r.responses[0] };
};

test('flow reply (new chat): POST the session, THEN send the reply with its keyboard; nothing else written', async () => {
  const w = world(); const { res } = await run(w, upd('/start'));
  assert.deepEqual(w.log, ['POST telegram_sessions', `TG ${CHAT}`]);
  assert.deepEqual(w.db.telegram_sessions.map((r) => [r.Chat_ID, r.Step, r.Telegram_Name]), [[CHAT, 'name', 'Meera I']]);
  assert.match(w.sent[0].message, /name/i); assert.deepEqual(buttons(w.sent[0].reply_markup), ['Meera I', 'Cancel']);
  assert.deepEqual(w.db.activity, []); assert.deepEqual(w.denied, ['POST activity'], 'the Error-only activity step carried no token: nothing written');
  assert.equal(res.ok, true);
});

test('flow reply (existing chat): PATCH the session by Session_ID, then reply', async () => {
  const w = world({ sessions: [SESSION({ Step: 'name', Customer_Name: '' })] });
  await run(w, upd('Meera Iyer'));
  assert.deepEqual(w.log, ['PATCH telegram_sessions', `TG ${CHAT}`]);
  assert.deepEqual([w.db.telegram_sessions[0].Step, w.db.telegram_sessions[0].Customer_Name], ['phone', 'Meera Iyer']);
  assert.equal(w.sent[0].reply_markup.keyboard[0][0].request_contact, true);
});

test('flow reply: the session write refused (500) → Error activity, then the customer is told to send /start', async () => {
  const w = world({ sessions: [SESSION({ Step: 'name' })], sessionWrite: 500 });
  const { res } = await run(w, upd('Meera'));
  assert.deepEqual(w.log, ['POST activity', `TG ${CHAT}`]);
  assert.deepEqual([w.db.activity[0].Level, w.db.activity[0].Source], ['Error', 'TELEGRAM_ORDER']); assert.match(w.db.activity[0].Detail, /HTTP 500/);
  assert.match(w.sent[0].message, /\/start/); assert.equal(res.ok, false);
});

test('flow: the session (or menu) read fails (500) → Error activity + a safe reply; no session written', async () => {
  for (const opts of [{ sessionsRead: 500 }, { menuRead: 500 }]) {
    const w = world({ sessions: [SESSION()], ...opts });
    const { res } = await run(w, upd('Butter Naan'));
    assert.deepEqual(w.log, ['POST activity', `TG ${CHAT}`], JSON.stringify(opts));
    assert.equal(w.db.activity[0].Level, 'Error'); assert.match(w.sent[0].message, /try again/i); assert.equal(w.db.telegram_sessions[0].Step, 'items');
    assert.equal(res.ok, false);
  }
});

test('flow place: hand off to ORDER_INTAKE (key header + body) → placed → session done (Order_ID) → tell the customer; NO order insert, NO group alert here', async () => {
  const w = world({ sessions: [READY({ Customer_Name: 'Meera <b>I</b>' })] });
  const { res } = await run(w, upd('Confirm', { id: 31337 }));
  assert.deepEqual(w.log, ['POST handoff', 'PATCH telegram_sessions', `TG ${CHAT}`], 'handoff → session done → customer; no orders / activity / group sends');
  assert.equal(w.handoffs.length, 1);
  assert.deepEqual([w.handoffs[0].channel, w.handoffs[0].order_id, w.handoffs[0].customer_phone, w.handoffs[0].total_amount, w.handoffs[0].telegram_chat_id],
    ['Telegram', `TG-${CHAT}-31337`, '919881266540', 740, CHAT]);
  assert.equal(w.handoffs[0].customer_name, 'Meera <b>I</b>', 'the raw name is handed to ORDER_INTAKE (it escapes for its own alerts)');
  assert.deepEqual([w.db.telegram_sessions[0].Step, w.db.telegram_sessions[0].Order_ID], ['done', 'ORD-2026-0888']);
  assert.equal(w.db.activity.length, 0, 'TELEGRAM_ORDER writes no activity on the place path');
  assert.deepEqual(w.sent.map((s) => s.chat_id), [CHAT], 'only the customer is messaged — no kitchen / owner send');
  assert.match(w.sent[0].message, /ORD-2026-0888/); assert.match(w.sent[0].message, /call you shortly/i); assert.deepEqual(w.sent[0].reply_markup, { remove_keyboard: true });
  assert.deepEqual([res.ok, res.outcome, res.Order_ID], [true, 'placed', 'ORD-2026-0888']);
});

test('flow place: ORDER_INTAKE answers duplicate (409 → ok duplicate) → session done, the customer told already placed; no retry', async () => {
  const w = world({ sessions: [READY()], intake: 'duplicate' });
  const { res } = await run(w, upd('Confirm', { id: 777 }));
  assert.deepEqual(w.log, ['POST handoff', 'PATCH telegram_sessions', `TG ${CHAT}`]);
  assert.equal(w.db.telegram_sessions[0].Step, 'done');
  assert.match(w.sent[0].message, /already placed/i); assert.deepEqual([res.ok, res.outcome], [true, 'duplicate']);
});

for (const intake of ['unauthorised', 'refused', 'none']) {
  test(`flow place: ORDER_INTAKE did not accept (${intake}) → the customer told to retry (Confirm kept); session NOT marked done; nothing written here`, async () => {
    const w = world({ sessions: [READY()], intake });
    const { res } = await run(w, upd('Confirm'));
    assert.deepEqual(w.log, ['POST handoff', `TG ${CHAT}`], 'no session write, no activity');
    assert.equal(w.db.telegram_sessions[0].Step, 'confirm', 'the session stays at confirm so the customer can retry');
    assert.match(w.sent[0].message, /couldn't place your order/i); assert.deepEqual(buttons(w.sent[0].reply_markup), ['Confirm', 'Cancel']);
    assert.equal(res.ok, false); assert.equal(res.outcome, 'failed');
  });
}

test('flow: ignored updates (group chat, bot sender, no message) → Return ignored; nothing read-dependent written, nothing sent', async () => {
  for (const u of [upd('hi', { type: 'group', chat: '-100555' }), upd('hi', { bot: true }), { update_id: 5, callback_query: { id: '1', data: 'x' } }]) {
    const w = world(); const { res } = await run(w, u);
    assert.deepEqual([w.log, w.sent, res.ignored], [[], [], true], JSON.stringify(u).slice(0, 60));
  }
});

test('flow: a whole conversation through the real flow — /start → name → Share phone → items → Done → address → Confirm → hand off', async () => {
  const w = world(); const flow = FLOW();
  for (const [text, opts] of [['/start'], ['Meera Iyer'], [undefined, { contact: '+919881266540' }], ['2 x Paneer Butter Masala'], ['Butter Naan'],
    ['7 3'], ['Done'], ['Royal Palms, Sus Road, Pune 411021'], ['Confirm']]) await run(w, upd(text, opts), flow);
  assert.equal(w.handoffs.length, 1);
  assert.deepEqual([w.handoffs[0].customer_name, w.handoffs[0].customer_phone, w.handoffs[0].items_summary, w.handoffs[0].total_amount, w.handoffs[0].delivery_address],
    ['Meera Iyer', '919881266540', '2x Paneer Butter Masala, 4x Butter Naan', 740, 'Royal Palms, Sus Road, Pune 411021']);
  assert.equal(w.db.telegram_sessions.length, 1); assert.equal(w.db.telegram_sessions[0].Step, 'done');
  assert.ok(w.sent.filter((s) => s.chat_id === CHAT).every((s) => s.reply_markup), 'every customer message carries a keyboard (or removes it)');
  assert.deepEqual(w.log.filter((l) => /orders|handoff/.test(l)), ['POST handoff'], 'exactly one hand-off, no order insert');
});

test('the unmodified flow runs on flow_sim\'s own /api/data door with every sample, no wiring failure', async () => {
  for (const f of fs.readdirSync(path.join(FLOW_DIR, 'samples'))) {
    const body = JSON.parse(fs.readFileSync(path.join(FLOW_DIR, 'samples', f), 'utf8'));
    const r = await simulate(load(), body); assert.deepEqual(r.failures, [], `${f}: ${r.failures.join('\n')}`); assert.equal(r.responses.length, 1, f);
  }
});

// ═════════════ 4. structure ═════════════
const byName = (flow) => { const out = {}; const walk = (x) => { if (!x) return; out[x.name] = x; (x.children || []).forEach(walk); walk(x.nextAction); }; walk(flow.template.trigger); return out; };
const allNodes = (flow) => Object.values(byName(flow));
/** Every path a run can take: a router child that is null continues with the router's nextAction (flow_sim and Studio). */
const pathsOf = (flow) => {
  const out = []; const walk = (node, acc) => {
    for (let x = node; x; x = x.nextAction) {
      acc = [...acc, x];
      if (x.type === 'ROUTER') { x.children.forEach((c) => { if (c) walk(c, acc); else if (x.nextAction) walk(x.nextAction, [...acc]); else out.push(acc); }); return; }
    }
    out.push(acc);
  };
  walk(flow.template.trigger, []); return out;
};

test('structure: the trigger is the owner export\'s Telegram trigger (portable auth); no continueOnFailure; retry off; every http step continue_all', () => {
  const f = load(); const t = f.template.trigger;
  assert.deepEqual([t.type, t.name, t.settings.pieceName, t.settings.pieceVersion, t.settings.triggerName], ['TOOL_TRIGGER', 'trigger', '@puchoaistudio/tool-telegram-bot', '2.0.1', 'new_telegram_message']);
  assert.deepEqual(t.settings.input, { auth: '' }); assert.deepEqual(t.settings.propertySettings, { auth: { type: 'MANUAL' } });
  assert.ok(!JSON.stringify(f).includes('"continueOnFailure":{"value":true}'));
  for (const x of allNodes(f)) {
    const h = x.settings?.errorHandlingOptions; if (!h) continue;
    assert.deepEqual([h.continueOnFailure?.value, h.retryOnFailure?.value], [false, false], x.name);
    if (String(x.settings.pieceName).endsWith('tool-http')) assert.deepEqual([x.settings.input.failureMode, x.settings.input.stopFlow], ['continue_all', false], x.name);
  }
});

test('structure: Telegram steps — HTML, portable auth, CODE-built message; customer sends carry reply_markup, group sends do not', () => {
  const tg = allNodes(load()).filter((x) => x.type === 'PIECE' && x.settings?.pieceName === '@puchoaistudio/tool-telegram-bot');
  assert.ok(tg.length >= 5, `${tg.length} Telegram steps`);
  assert.ok(!tg.some((x) => /kitchen|owner/.test(x.name)), 'no kitchen / owner send — ORDER_INTAKE alerts the groups now');
  for (const x of tg) {
    const i = x.settings.input;
    assert.deepEqual([x.settings.actionName, i.auth, i.format, i.web_page_preview], ['send_text_message', '', 'HTML', false], x.name);
    assert.match(i.message, /^(\{\{step_\w+(\['\w+'\]|\[\d+\])+\}\})+$/, `${x.name}: the message is only CODE output (and the app's Order_ID)`);
    for (const k of Object.keys(i)) assert.equal(x.settings.propertySettings[k]?.type, 'MANUAL', `${x.name}.${k}`);
    const group = /kitchen|owner/.test(x.name);
    if (group) { assert.ok(!('reply_markup' in i), x.name); assert.match(i.chat_id, /^\{\{step_converse\['(kitchen|owner)_chat'\]\}\}$/, x.name); }
    else { assert.match(i.reply_markup, /^\{\{step_\w+\['\w+'\]\}\}$/, x.name); assert.equal(i.chat_id, "{{step_converse['chat_id']}}", x.name); }
  }
});

test('structure: every path ends in a Return, ≤ 14 steps, no two CODE in a row, no router inside a router; Telegram after every write', () => {
  const ps = pathsOf(load()); assert.ok(ps.length >= 7, String(ps.length));
  for (const p of ps) {
    const names = p.map((x) => x.name).join(' → ');
    assert.equal(p.at(-1).settings?.actionName, 'return_response', names); assert.ok(p.length <= 14, `${p.length}: ${names}`);
    for (let i = 1; i < p.length; i++) assert.ok(!(p[i].type === 'CODE' && p[i - 1].type === 'CODE'), `two CODE in a row: ${names}`);
    const firstTg = p.findIndex((x) => x.type === 'PIECE' && x.settings?.pieceName === '@puchoaistudio/tool-telegram-bot');
    if (firstTg >= 0) assert.ok(p.slice(firstTg).every((x) => x.settings?.pieceName !== '@puchoaistudio/tool-http'), `a write after a send: ${names}`);
  }
  const inside = (node, depth) => { for (let x = node; x; x = x.nextAction) if (x.type === 'ROUTER') { assert.equal(depth, 0, `router ${x.name} inside a router`); x.children.forEach((c) => inside(c, depth + 1)); } };
  inside(load().template.trigger, 0);
});
