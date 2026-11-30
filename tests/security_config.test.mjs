// security_config.test.mjs — node --test tests/security_config.test.mjs
// Security round 1 (docs/security-audit.md SA-03, SA-04): what the scaffold generates from os.yaml must give each role only the writes
// its pages need, and the review WhatsApp must take its recipient and words from the stored order, never from the browser.
// Reads the GENERATED config (app/src/config/*.js) as text — the scaffold's output is what the server enforces (lib/roles.ts,
// actions.ts runAction / resolveSend, lib/flows.ts applyEffect).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const constOf = (file, name) => {
  const src = fs.readFileSync(path.join(ROOT, 'app', 'src', 'config', file), 'utf8');
  const m = src.match(new RegExp(`export const ${name} = (\\{.*?\\});`, 's'));
  assert.ok(m, `${file}: ${name} not found`); return JSON.parse(m[1]);
};
const ACTIONS = constOf('access.js', 'ACTIONS');
const PAGE_ACTIONS = constOf('access.js', 'PAGE_ACTIONS');
const FLOW_ACTIONS = constOf('os.config.js', 'FLOW_ACTIONS');

test('SA-04: the Kitchen role holds no direct patch of orders — "Mark ready" is a flow action that can only set Status Ready', () => {
  assert.ok(!ACTIONS.kitchen.includes('direct:patch:orders'), `kitchen still holds direct:patch:orders: ${ACTIONS.kitchen}`);
  assert.ok(ACTIONS.kitchen.includes('flow:DELIVERY.ready'));
  assert.deepEqual(PAGE_ACTIONS.kitchen, ['flow:DELIVERY.ready']);
  const ready = FLOW_ACTIONS['DELIVERY.ready'];
  assert.equal(ready.effect.patch, 'orders'); assert.deepEqual(ready.effect.only, [], 'no payload column is written'); assert.deepEqual(ready.effect.fill, { Status: 'Ready' });
  assert.ok(!ready.send, 'ready sends nothing');
});

test('SA-04: Delivery holds no direct patch of orders; only the Owner may confirm / cancel by hand', () => {
  assert.ok(!ACTIONS.delivery.includes('direct:patch:orders'));
  assert.ok(ACTIONS.admin.includes('direct:patch:orders'));
  for (const [role, keys] of Object.entries(ACTIONS)) if (role !== 'admin') assert.ok(!keys.some((k) => k.startsWith('direct:patch:orders')), role);
});

test('SA-03: the review WhatsApp goes to the stored order\'s phone, with words from the record, and the effect writes only Delivered_By', () => {
  const d = FLOW_ACTIONS['DELIVERY.deliver'];
  assert.deepEqual(d.send.to, { entity: 'orders', match: 'Order_ID', by: 'Order_ID', column: 'Customer_Phone' }, 'recipient is a server-side lookup (resolveSend → payload.To)');
  const vars = Object.values(d.send.template.variables).join(' ');
  assert.ok(!/Customer_Name|Customer_Phone/.test(vars), `template variables must not use payload-overridable customer fields: ${vars}`);
  assert.deepEqual(d.effect.only, ['Delivered_By'], 'the simulated effect writes only Delivered_By from the payload');
  assert.deepEqual(d.effect.fill, { Status: 'Delivered', Delivered_At: 'now', Review_Sent: 'Yes' });
});

test('SA-03: the Mark delivered modal passes only the Order_ID from the row', () => {
  const pages = fs.readFileSync(path.join(ROOT, 'app', 'src', 'config', 'pages.js'), 'utf8');
  const i = pages.indexOf('"action": "deliver"'); assert.ok(i > 0);
  const near = pages.slice(Math.max(0, i - 1500), i + 1500);
  const m = near.match(/"pass": (\[[^\]]*\])/); assert.ok(m, 'pass: not found near the deliver modal');
  assert.deepEqual(JSON.parse(m[1]), ['Order_ID']);
});
