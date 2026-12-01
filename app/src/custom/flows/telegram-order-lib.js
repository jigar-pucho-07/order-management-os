// telegram-order-lib.js — the rules of the custom flow TELEGRAM_ORDER (docs/telegram-ordering-spec.md, owner-approved 1 Dec 2026).
// Plain JS, no imports, no I/O: tools/build_order_flows.py copies this file verbatim (between the lib-start and lib-end markers) into
// TELEGRAM_ORDER's CODE steps, and tests/telegram_order.test.mjs tests it directly. Rule zero: no AI — the conversation is a state
// machine over telegram_sessions.Step: name → phone → items → address → confirm → done; the customer's Confirm is the confirmation.
// COLLECT + HAND OFF (owner-approved 1 Dec 2026): this flow only converses and relays. On Confirm it HANDS THE ORDER to ORDER_INTAKE
// (one webhook POST, Channel Telegram) — ORDER_INTAKE saves it (Status New), numbers it, de-duplicates it, asks the Pucho AI Calling
// Agent to call the customer (the owner reversed "no call for Telegram") and alerts the kitchen + owner groups. No order insert, no
// Status write, no group alert happens here any more — handoffResult() only reads ORDER_INTAKE's answer and tells the customer.
// Buttons are a REPLY keyboard (ReplyKeyboardMarkup: a tapped button sends its label as an ordinary text message; KeyboardButton
// request_contact for "Share phone"). Inline buttons (callback_query) are not used: they are not verified on the new_telegram_message
// trigger. Every customer or menu value in a reply is HTML-escaped (esc) — Telegram's HTML parse mode.
// Helpers copied from order-flow-lib.js (esc, clean, chatSet, rowsOf, stepOk, stepError) — that file is not changed. This flow no longer
// alerts the kitchen / owner groups (ORDER_INTAKE does, on the hand-off), so there is no alertChats / group-chat handling here any more.

const str = (v) => (v === undefined || v === null ? '' : String(v)).trim();
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

/** Limits (spec): ≤ 20 cart lines, qty 1–20 per line, name ≤ 80, address ≤ 200; the Cart column holds ≤ 2000 characters. */
export const TG_LIMITS = { lines: 20, qty: 20, name: 80, address: 200, cart: 2000, item: 60 };
export const STEPS = ['name', 'phone', 'items', 'address', 'confirm', 'done'];
export const BTN = { share: 'Share phone', done: 'Done', clear: 'Clear', cancel: 'Cancel', confirm: 'Confirm' };

/** HTML-escape for Telegram's HTML parse mode: & < > (quotes are safe outside attributes). */
export function esc(v) { return str(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
/** Customer text → one line: control characters and line / paragraph separators become one space; capped. */
export function clean(v, max) {
  return str(v).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);
}
/** Whether a value is set (not empty, not a SET_IN_STUDIO_* placeholder) — used only for the "Welcome to <company>" line. */
export function chatSet(v) { const s = str(v); return !!s && !/^SET_IN_STUDIO/i.test(s); }
const hasStatus = (o) => !!o && typeof o === 'object' && ('status' in o || 'statusCode' in o);
const is2xx = (o) => { const n = Number(o.status ?? o.statusCode); return Number.isFinite(n) && n >= 200 && n < 300; };
/** The rows of an http answer {status, headers, body} (failureMode continue_all). A non-2xx answer has no rows. */
export function rowsOf(res) {
  if (hasStatus(res) && !is2xx(res)) return [];
  const b = obj(res).body;
  return Array.isArray(b) ? b : Array.isArray(obj(b).rows) ? obj(b).rows : [];
}
/** Did a step succeed? An http answer succeeded when its status is 2xx; no answer at all is a failure. */
export function stepOk(out) {
  if (out === undefined || out === null || out === '') return false;
  if (typeof out !== 'object') return true;
  if (out.error || out.errorMessage || out.success === false) return false;
  return hasStatus(out) ? is2xx(out) : true;
}
/** Why a step failed, in one short line ('' when it succeeded). */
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

/** An Indian mobile in any spelling (9881266540 · +91 98812 66540 · 919881266540 · 09881266540) → 91XXXXXXXXXX (the app's stored
 *  form, lib/validate.ts); anything else → ''. */
export function indianMobile(raw) {
  const m = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(str(raw).replace(/[\s\-().]/g, ''));
  return m ? '91' + m[1] : '';
}

/** The raw Telegram Update the new_telegram_message trigger delivers → one customer message, or a skip (nothing is written).
 *  Read defensively: a { body } wrapper is unwrapped; edited_message is read like message. Private chats only (a group or channel is
 *  never a customer); a bot sender is skipped; any other update (callback_query, my_chat_member …) is skipped. */
export function normaliseUpdate(update) {
  const skip = (reason) => ({ kind: 'skip', reason });
  let u = obj(update);
  if (!u.message && !u.edited_message && u.update_id === undefined && Object.keys(obj(u.body)).length) u = obj(u.body);
  const m = obj(u.message || u.edited_message);
  if (!Object.keys(m).length) return skip('not a message update');
  const chat = obj(m.chat); const chatId = str(chat.id);
  if (!chatId) return skip('no chat id');
  if ((chat.type && chat.type !== 'private') || chatId.startsWith('-')) return skip(`a ${str(chat.type) || 'group'} chat, not a customer`);
  const from = obj(m.from);
  if (from.is_bot === true) return skip('sent by a bot');
  const contact = obj(m.contact);
  return { kind: 'message', chat_id: chatId, update_id: str(u.update_id) || 'm' + str(m.message_id), text: str(m.text), phone: str(contact.phone_number),
    tg_name: clean([from.first_name, from.last_name].map(str).filter(Boolean).join(' '), TG_LIMITS.name) };
}

/** The menu_items rows → every item (sorted by Sort_Order, then Name); only Available ones carry a number n (1, 2, …). */
export function menuOf(rows) {
  const all = (Array.isArray(rows) ? rows : []).map((r) => ({ item_id: str(r.Item_ID), name: clean(r.Name, TG_LIMITS.item), price: Number(r.Price_INR),
    available: /^yes$/i.test(str(r.Available)), sort: Number(r.Sort_Order) }))
    .filter((x) => x.item_id && x.name && Number.isFinite(x.price) && x.price > 0);
  const key = (x) => (Number.isFinite(x.sort) ? x.sort : 1e9);
  all.sort((a, b) => key(a) - key(b) || a.name.localeCompare(b.name));
  let n = 0; return all.map((x) => ({ ...x, n: x.available ? ++n : 0 }));
}
const norm = (s) => str(s).toLowerCase().replace(/\s+/g, ' ');
const findItem = (menu, key) => (/^\d+$/.test(str(key)) ? menu.find((x) => x.n && x.n === Number(key)) : menu.find((x) => norm(x.name) === norm(key)));

/** The Cart column (JSON [{item_id, name, qty, price}]) → a clean array (anything malformed is dropped). */
export function parseCart(text) {
  let a; try { a = JSON.parse(str(text) || '[]'); } catch { a = []; }
  return (Array.isArray(a) ? a : []).map((l) => ({ item_id: str(obj(l).item_id), name: clean(obj(l).name, TG_LIMITS.item), qty: Math.trunc(Number(obj(l).qty)), price: Number(obj(l).price) }))
    .filter((l) => l.item_id && l.qty > 0 && Number.isFinite(l.price));
}

/** What the customer typed in the items step: a tapped / typed item name (+1), "2 x Butter Naan", "Butter Naan x 2", "<number> <qty>"
 *  or "<number>" (the item's number in the menu list). */
export function parseItemInput(text, menu) {
  const t = clean(text, 200); if (!t) return { kind: 'unknown' };
  let key = t, qty = 1, m;
  if ((m = /^(\d{1,3})\s*[x×*]\s*(.+)$/i.exec(t))) { qty = Number(m[1]); key = m[2]; }
  else if ((m = /^(.+?)\s*[x×*]\s*(\d{1,3})$/i.exec(t))) { key = m[1]; qty = Number(m[2]); }
  else if ((m = /^(\d{1,3})\s+(\d{1,3})$/.exec(t))) { key = m[1]; qty = Number(m[2]); }
  const item = findItem(menu, key);
  if (!item) return { kind: 'unknown' };
  if (!item.available) return { kind: 'unavailable', item };
  return { kind: 'add', item, qty };
}

/** Add qty of an item: qty 1–lim.qty per line (a line already in the cart grows, up to lim.qty), at most lim.lines lines. */
export function addToCart(cart, item, qty, lim = TG_LIMITS) {
  if (!Number.isInteger(qty) || qty < 1 || qty > lim.qty) return { cart, error: `Please choose a quantity from 1 to ${lim.qty}.` };
  const i = cart.findIndex((l) => l.item_id === item.item_id);
  if (i >= 0) {
    if (cart[i].qty + qty > lim.qty) return { cart, error: `You can order at most ${lim.qty} of ${esc(item.name)} (you have ${cart[i].qty}).` };
    const next = cart.map((l, j) => (j === i ? { ...l, qty: l.qty + qty, price: item.price } : l));
    return { cart: next };
  }
  if (cart.length >= lim.lines) return { cart, error: `Your cart already has ${lim.lines} different items — the most one order can hold.` };
  const next = [...cart, { item_id: item.item_id, name: item.name, qty, price: item.price }];
  if (JSON.stringify(next).length > lim.cart) return { cart, error: `Your cart is full (${lim.lines} different items at most).` };
  return { cart: next };
}

/** Price the cart from the CURRENT menu (the total is code: Σ qty × menu price). Lines whose item is gone or unavailable are listed
 *  in `missing` and left out. */
export function priceCart(cart, menu) {
  const lines = [], missing = [];
  for (const l of cart) {
    const it = menu.find((x) => x.item_id === l.item_id);
    if (!it || !it.available) { missing.push(l.name); continue; }
    lines.push({ item_id: it.item_id, name: it.name, qty: l.qty, price: it.price });
  }
  return { lines, missing, total: lines.reduce((s, l) => s + l.qty * l.price, 0) };
}
/** "2x Paneer Butter Masala, 4x Butter Naan" — the Items_Summary of the order. */
export const itemsSummary = (lines) => lines.map((l) => `${l.qty}x ${l.name}`).join(', ');

// ── reply keyboards (ReplyKeyboardMarkup) ──
const kb = (rows, oneTime = true) => ({ keyboard: rows.map((r) => r.map((b) => (typeof b === 'string' ? { text: b } : b))), resize_keyboard: true, one_time_keyboard: oneTime });
const pairs = (a) => a.reduce((rows, x, i) => (i % 2 ? rows[rows.length - 1].push(x) : rows.push([x]), rows), []);
export const KB = {
  name: (suggest) => kb([...(str(suggest) ? [[clean(suggest, 60)]] : []), [BTN.cancel]]),
  phone: () => kb([[{ text: BTN.share, request_contact: true }], [BTN.cancel]]),
  items: (menu) => kb([...pairs(menu.filter((x) => x.available).map((x) => x.name)), [BTN.done, BTN.clear], [BTN.cancel]], false),
  address: () => kb([[BTN.cancel]]),
  confirm: () => kb([[BTN.confirm], [BTN.cancel]]),
  remove: () => ({ remove_keyboard: true }),
};

// ── the texts (HTML; every customer / menu value through esc) ──
const rs = (n) => `Rs ${Number(n) || 0}`;
const cartText = (cart) => (cart.length ? cart.map((l) => `• ${l.qty}x ${esc(l.name)}`).join('\n') : '(empty)');
export const TXT = {
  askName: (company, again) => (again ? 'Please type the name for the order.' : `Welcome${chatSet(company) ? ' to <b>' + esc(company) + '</b>' : ''}! Let's place your order.\n\nWhat name should we put on the order?`),
  nameTooLong: (max) => `That name is too long — please keep it under ${max} characters.`,
  askPhone: (name) => `Thanks, ${esc(name)}. Please share your phone number — tap <b>${BTN.share}</b> below, or type your 10-digit mobile number.`,
  badPhone: () => `That doesn't look like an Indian mobile number. Tap <b>${BTN.share}</b>, or type a 10-digit mobile number (starting 6–9).`,
  menu: (menu, cart, note) => {
    const av = menu.filter((x) => x.available);
    const list = av.length ? av.map((x) => `${x.n}. ${esc(x.name)} — ${rs(x.price)}`).join('\n') : 'Sorry, nothing is available right now.';
    return `${note ? note + '\n\n' : ''}<b>Menu</b>\n${list}\n\nTap an item to add 1, or type <code>2 x Butter Naan</code> or <code>3 4</code> (item number, quantity).\n\n`
      + `<b>Your cart</b>\n${cartText(cart)}\n\nTap <b>${BTN.done}</b> when you have everything, <b>${BTN.clear}</b> to empty the cart.`;
  },
  askAddress: (max) => `Where should we deliver? Please send the full delivery address (up to ${max} characters).`,
  addressTooLong: (max) => `That address is too long — please keep it under ${max} characters.`,
  summary: (s, priced) => `<b>Please check your order</b>\nName: ${esc(s.Customer_Name)}\nPhone: ${esc(s.Customer_Phone)}\n\n`
    + priced.lines.map((l) => `${l.qty}x ${esc(l.name)} — ${rs(l.qty * l.price)}`).join('\n')
    + `\n<b>Total: ${rs(priced.total)}</b>\nDeliver to: ${esc(s.Delivery_Address)}\n\nTap <b>${BTN.confirm}</b> to place the order, or <b>${BTN.cancel}</b>.`,
  gone: (names) => `Sorry, ${names.map(esc).join(', ')} ${names.length > 1 ? 'are' : 'is'} no longer available — removed from your cart.`,
  cancelled: () => 'Your order was cancelled. Send /start whenever you want to order again.',
  doneHint: (orderId) => `${str(orderId) ? `Your order ${esc(orderId)} is confirmed. ` : ''}Send /start to place a new order.`,
  sorry: () => 'Sorry, something went wrong on our side. Please send /start to begin again.',
  unavailable: () => 'Sorry, we cannot take orders right now. Please try again in a few minutes.',
};

/** One step of the conversation (pure). s = the stored session (null when this chat has none), m = the customer message. Returns the
 *  next session state, the reply (HTML + keyboard), or place: true with the priced cart. */
export function nextTurn(s, m, menu, lim = TG_LIMITS, company = '') {
  const t = m.text;
  const st = s ? { ...s, Cart: [...s.Cart] } : { Step: '', Customer_Name: '', Customer_Phone: '', Delivery_Address: '', Cart: [], Order_ID: '' };
  const say = (html, markup) => ({ st, html, markup });
  const cmd = (c) => new RegExp(`^/${c}(@\\w+)?(\\s|$)`, 'i').test(t);
  const is = (label) => norm(t) === label.toLowerCase();
  const items = (note) => say(TXT.menu(menu, st.Cart, note), KB.items(menu));
  const toConfirm = () => {
    const priced = priceCart(st.Cart, menu);
    if (priced.missing.length) { st.Cart = priced.lines; st.Step = 'items'; return items(TXT.gone(priced.missing)); }
    st.Step = 'confirm'; return say(TXT.summary(st, priced), KB.confirm());
  };
  if (!s || !STEPS.includes(s.Step) || cmd('start')) {
    Object.assign(st, { Step: 'name', Cart: [], Customer_Name: '', Customer_Phone: '', Delivery_Address: '' });
    return say(TXT.askName(company), KB.name((s && s.Customer_Name) || m.tg_name));
  }
  if (cmd('cancel') || is(BTN.cancel)) { Object.assign(st, { Step: 'done', Cart: [] }); return say(TXT.cancelled(), KB.remove()); }
  switch (s.Step) {
    case 'name': {
      const name = clean(t, 1000);
      if (!name || t.startsWith('/')) return say(TXT.askName(company, true), KB.name(m.tg_name));
      if (name.length > lim.name) return say(TXT.nameTooLong(lim.name), KB.name(m.tg_name));
      st.Customer_Name = name; st.Step = 'phone'; return say(TXT.askPhone(name), KB.phone());
    }
    case 'phone': {
      const p = indianMobile(m.phone || t);
      if (!p) return say(TXT.badPhone(), KB.phone());
      st.Customer_Phone = p; st.Step = 'items'; return items('Thank you.');
    }
    case 'items': {
      if (is(BTN.done)) { if (!st.Cart.length) return items('Your cart is empty — add at least one item first.'); st.Step = 'address'; return say(TXT.askAddress(lim.address), KB.address()); }
      if (is(BTN.clear)) { st.Cart = []; return items('Cart cleared.'); }
      const p = parseItemInput(t, menu);
      if (p.kind === 'unavailable') return items(`Sorry, ${esc(p.item.name)} is not available right now.`);
      if (p.kind !== 'add') return items("Sorry, I couldn't find that item.");
      const r = addToCart(st.Cart, p.item, p.qty, lim);
      if (r.error) return items(r.error);
      st.Cart = r.cart; return items(`Added ${p.qty}x ${esc(p.item.name)}.`);
    }
    case 'address': {
      const a = clean(t, 1000);
      if (!a || t.startsWith('/')) return say(TXT.askAddress(lim.address), KB.address());
      if (a.length > lim.address) return say(TXT.addressTooLong(lim.address), KB.address());
      st.Delivery_Address = a; return toConfirm();
    }
    case 'confirm': {
      const priced = priceCart(st.Cart, menu);
      if (priced.missing.length || !priced.lines.length) { st.Cart = priced.lines; st.Step = 'items'; return items(TXT.gone(priced.missing)); }
      if (is(BTN.confirm)) return { st, place: true, priced };
      return say(TXT.summary(st, priced), KB.confirm());
    }
    default: return say(TXT.doneHint(s.Order_ID), KB.remove());   // done
  }
}

/** step_converse: the whole turn. Inputs are the trigger's Update, the two reads (http answers, continue_all) and the constants.
 *  Output (every key always present — the later steps read them on every path):
 *    action   ignored (nothing written or sent) · unavailable (a read failed: Error activity + a safe reply, no session write) ·
 *             reply (save the session — POST when session_mode is new, else PATCH by session_id — then send reply_html / reply_markup) ·
 *             place (save `order`; then the session done, activity, Telegram customer / kitchen / owner)
 *    the texts for every outcome the flow can reach after the order save (confirm_*, kitchen_*, owner_* are split around the app's
 *    Order_ID, which the flow puts between head and tail), the group chats (both or none) and the activity text. */
export function converse({ update, sessions, menu, companyName = '', limits, now = Date.now() }) {
  const lim = { ...TG_LIMITS, ...obj(limits) };
  const at = new Date(now).toISOString();
  const msg = normaliseUpdate(update);
  const out = { action: 'ignored', reason: '', chat_id: '', update_id: '', session_mode: 'existing', session_id: '',
    session: { Chat_ID: '', Telegram_Name: '', Step: '', Customer_Name: '', Customer_Phone: '', Delivery_Address: '', Cart: '[]', Updated_At: at, Order_ID: '' },
    reply_html: '', reply_markup: KB.remove(),
    // the order handed off to ORDER_INTAKE (its webhook body shape: lower-case fields, Channel + key added by the flow step). The bot
    // built items_summary + total from the menu; order_id = TG-<chat>-<update>, the idempotency key ORDER_INTAKE de-duplicates on.
    order: { order_id: '', customer_name: '', customer_phone: '', items_summary: '', total_amount: 0, delivery_address: '', telegram_chat_id: '' },
    At: at, summary: '', act_detail: '', sorry_html: TXT.unavailable(), sorry_markup: KB.remove() };
  if (msg.kind !== 'message') return { ...out, reason: msg.reason };
  Object.assign(out, { chat_id: msg.chat_id, update_id: msg.update_id });
  if (!stepOk(sessions) || !stepOk(menu)) {
    return { ...out, action: 'unavailable', reason: 'a read failed',
      act_detail: clean(`chat ${msg.chat_id} · telegram_sessions read: ${stepError(sessions) || 'ok'} · menu_items read: ${stepError(menu) || 'ok'}`, 500) };
  }
  const row = rowsOf(sessions).find((r) => str(r.Chat_ID) === msg.chat_id);
  const items = menuOf(rowsOf(menu));
  const s = row ? { Step: str(row.Step), Customer_Name: str(row.Customer_Name), Customer_Phone: str(row.Customer_Phone), Delivery_Address: str(row.Delivery_Address),
    Cart: parseCart(row.Cart), Order_ID: str(row.Order_ID) } : null;
  const r = nextTurn(s, msg, items, lim, companyName);
  const st = r.st;
  Object.assign(out, { session_mode: row ? 'existing' : 'new', session_id: row ? str(row.Session_ID) : '', sorry_html: TXT.sorry(),
    session: { Chat_ID: msg.chat_id, Telegram_Name: msg.tg_name, Step: st.Step, Customer_Name: st.Customer_Name, Customer_Phone: st.Customer_Phone,
      Delivery_Address: st.Delivery_Address, Cart: JSON.stringify(st.Cart), Updated_At: at, Order_ID: st.Order_ID || '' } });
  if (!r.place) return { ...out, action: 'reply', reply_html: r.html, reply_markup: r.markup };
  const p = r.priced; const summary = itemsSummary(p.lines);
  const order = { order_id: `TG-${msg.chat_id}-${msg.update_id}`.slice(0, 60), customer_name: st.Customer_Name, customer_phone: st.Customer_Phone,
    items_summary: summary, total_amount: p.total, delivery_address: st.Delivery_Address, telegram_chat_id: msg.chat_id };
  return { ...out, action: 'place', order,
    summary: clean(`${order.order_id} · ${order.customer_name} · ${order.customer_phone} · ${summary} · Rs ${p.total}`, 500) };
}

/** step_handoff_outcome: read ORDER_INTAKE's synchronous answer to the handoff POST (it returns respond "stop", so the http step's
 *  {status, body} IS ORDER_INTAKE's Return). Decide what the customer is told and whether the chat is finished:
 *    2xx with an Order_ID              -> placed    : "Order <id> placed. We'll call you shortly to confirm." (keyboard removed, session done)
 *    2xx {ok:true, duplicate:true}     -> duplicate  : "Your order is already placed." (keyboard removed, session done)
 *    401 / 400 / 422 / 5xx / no answer -> failed    : "Sorry, we couldn't place your order..." (Confirm kept, session NOT marked done — they can retry) */
export function handoffResult({ conv, handoff }) {
  const c = obj(conv); const order = obj(c.order); const resp = obj(handoff);
  const n = Number(resp.status ?? resp.statusCode); const ok2xx = Number.isFinite(n) && n >= 200 && n < 300;
  const body = obj(resp.body); const orderId = str(body.Order_ID);
  const dup = ok2xx && body.duplicate === true; const placed = ok2xx && !dup && !!orderId;
  const outcome = placed ? 'placed' : dup ? 'duplicate' : 'failed';
  const html = placed
    ? `<b>Order placed</b>\nOrder ID: ${esc(orderId)}\nItems: ${esc(order.items_summary)}\nTotal: ${rs(order.total_amount)}\nDeliver to: ${esc(order.delivery_address)}\n\nWe'll call you shortly to confirm. Thank you, ${esc(order.customer_name)}!`
    : dup ? 'Your order is already placed.'
      : "Sorry, we couldn't place your order — please try /start again or call us.";
  return { outcome, done: placed || dup ? 'yes' : 'no', order_id: placed ? orderId : '', html,
    reply_markup: placed || dup ? KB.remove() : KB.confirm() };
}

/** After the session write (reply path): the reply when the app saved the session; otherwise the "send /start" apology, and — only
 *  then — the inbound token for the Error activity insert (without it the app answers 403 and writes nothing: the activity table
 *  gets a row only when something went wrong). */
export function replyOutcome({ conv, write, token, now = Date.now() }) {
  const c = obj(conv); const ok = stepOk(write);
  return { ok: ok ? 'yes' : 'no', saved: ok, html: ok ? c.reply_html : TXT.sorry(), reply_markup: ok ? c.reply_markup : KB.remove(), act_token: ok ? '' : str(token),
    At: new Date(now).toISOString(), Level: ok ? 'Info' : 'Error',
    Event: ok ? 'Telegram chat saved' : 'Telegram chat not saved — customer asked to send /start',
    Detail: ok ? '' : clean(`${stepError(write)} · chat ${str(c.chat_id)} · step ${str(obj(c.session).Step)}`, 500) };
}
