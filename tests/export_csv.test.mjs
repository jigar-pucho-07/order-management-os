// export_csv.test.mjs — node --test tests/export_csv.test.mjs
// Security round 2 (docs/security-audit.md): SA-22 (CSV formula injection; the page CSV is the page's columns + the PDF's detail
// columns for the FILTERED rows, not the whole entity) and SA-24 (an insight uses only columns the page / report table shows —
// the Kitchen "Oldest open item" never names the customer). Driven by the real page config (app/src/config/pages.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./support/app-src-hooks.mjs', import.meta.url);
const { PAGES } = await import('../app/src/config/pages.js');
const { ENTITIES } = await import('../app/src/config/os.config.js');
const { reportColumns } = await import('../app/src/module/export/describe.js');
const { buildInsights } = await import('../app/src/module/export/insights.js');
const csv = () => import('../app/src/module/export/csv.js');   // per test: before SA-22 the module did not exist (RED)

const t = (s) => s;
const block = (pageId, type = 'table') => PAGES.find((p) => p.id === pageId).blocks.find((b) => b.type === type);
/** A table's export snapshot as TableBlock registers it (useExportTable), for these filtered rows. */
const snap = (pageId, rows) => { const b = block(pageId); return { label: b.label, ent: ENTITIES[b.entity ?? PAGES.find((p) => p.id === pageId).entity], rows,
  columns: b.columns, filters: b.filters, search: b.search, group: b.group, q: '', segments: [], active: {}, period: 'all' }; };
const ago = (h) => new Date(Date.now() - h * 36e5).toISOString();
const order = (i, extra = {}) => ({ Order_ID: `ORD-2026-000${i}`, Placed_At: ago(10 - i), Channel: ['Website', 'Zomato', 'Swiggy'][i % 3], Channel_Order_Ref: `REF-${i}`,
  Customer_Name: `Secret Customer ${i}`, Customer_Phone: `+91982200011${i}`, Items_Summary: `${i}x Roti`, Total_INR: 100 * i, Delivery_Address: `Flat ${i}, Hidden Road`,
  Status: 'Confirmed - Preparing', Confirmed_At: ago(5 - i), ...extra });
const KITCHEN_ROWS = [1, 2, 3, 4].map((i) => order(i));

// ── SA-24 ──
test('SA-24: the Kitchen report insights use only the page / report-table columns — no Customer_Name, phone or address', () => {
  const s = snap('kitchen', KITCHEN_ROWS); const cols = reportColumns(s, t);
  const keys = cols.map((c) => c.key);
  assert.ok(!keys.includes('Customer_Name'), 'the Kitchen report table has no customer column');
  const ins = buildInsights(s.rows, s.ent, cols, ['Channel'], t, 'to cook');
  const text = ins.lines.join('\n');
  assert.ok(ins.lines.length > 0, 'insights are still written');
  assert.ok(!/Secret Customer|\+91982200011|Hidden Road/.test(text), `an insight leaked a column the Kitchen page does not show:\n${text}`);
  assert.match(text, /Oldest open item: ORD-2026-0001 —/, 'the oldest open item is named by the column the page shows (Order_ID)');
});

test('SA-24: a categorical column the page does not show is never used for an insight', () => {
  const s = snap('kitchen', KITCHEN_ROWS.map((r, i) => ({ ...r, Delivered_By: i % 2 ? 'Imran' : 'Sameer' })));
  const ins = buildInsights(s.rows, s.ent, reportColumns(s, t), ['Delivered_By', 'Channel'], t, 'to cook');
  assert.ok(!/Imran|Sameer|delivered by/i.test(ins.lines.join('\n')), ins.lines.join('\n'));
});

// ── SA-22 ──
test('SA-22: a cell starting with = + - @ tab or CR is neutralised with a leading quote (OWASP CSV injection)', async () => {
  const { csvCell } = await csv();
  for (const [v, want] of [['=HYPERLINK("https://evil.example","Refund")', `"'=HYPERLINK(""https://evil.example"",""Refund"")"`], ['+91 98220', `"'+91 98220"`],
    ['-2+3', `"'-2+3"`], ['@SUM(A1)', `"'@SUM(A1)"`], ['\tcmd', `"'\tcmd"`], ['\rcmd', `"'\rcmd"`], ['Meera', '"Meera"'], ['', '""'], [null, '""'], [330, '"330"'], ['a "q"', '"a ""q"""']])
    assert.equal(csvCell(v), want, JSON.stringify(v));
});

test('SA-22: the Kitchen CSV is the report columns (page columns + PDF detail columns) of the filtered rows only', async () => {
  const { pageCsv } = await csv();
  const s = snap('kitchen', KITCHEN_ROWS.slice(0, 2).map((r, i) => (i ? r : { ...r, Items_Summary: '=HYPERLINK("https://evil.example","x")' })));
  const out = pageCsv([s], t); const lines = out.trim().split('\n');
  const want = reportColumns(s, t).map((c) => `"${c.header}"`).join(',');
  assert.equal(lines[0], want, 'header = the PDF table columns');
  assert.equal(lines.length, 3, 'header + the 2 filtered rows (not every order)');
  assert.ok(!/Secret Customer|\+91982200011|Hidden Road|Customer|Phone|Address/.test(out), out);
  assert.ok(out.includes(`"'=HYPERLINK(""https://evil.example"",""x"")"`), 'formula neutralised');
});

test('SA-22: the bulk "Export selected" CSV goes through the same neutralising writer', async () => {
  const { tableCsv } = await csv();
  const s = snap('kitchen', []); const out = tableCsv(s, [order(1, { Items_Summary: '@cmd' })], t);
  assert.equal(out.split('\n').length, 2); assert.ok(out.includes(`"'@cmd"`)); assert.ok(!out.includes('Secret Customer'));
});
