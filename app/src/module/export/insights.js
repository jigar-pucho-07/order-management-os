// Insights — a few plain facts computed from the filtered records. Deterministic: counts, sums, shares, ages. Nothing is estimated
// or invented; when the set is too small (or a fact does not apply to this entity) the line is simply not written.
import { toDate, toNum } from '../formula';
import { labelOf } from '../../utils/labels';
import { format } from 'date-fns';

const MIN_ROWS = 3;
const BAD = /cancel|lost|reject|fail|error|not confirmed|declin|expired/i;
const CLOSED = /^(done|delivered|closed|completed|resolved|cancel|lost|rejected|expired|failed|paid)/i;
const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : '0%');
const inr = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const tally = (rows, key, w) => { const m = new Map(); for (const r of rows) { const k = r[key]; if (k === undefined || k === null || k === '') continue; const e = m.get(k) ?? { n: 0, v: 0 }; e.n += 1; e.v += w ? toNum(r[w]) : 0; m.set(k, e); } return m; };
const top = (m, by) => [...m.entries()].sort((a, b) => b[1][by] - a[1][by] || String(a[0]).localeCompare(String(b[0])))[0];

/** The only columns an insight may read or print (SA-24): the report table's columns — the page's own columns plus the detail
 *  columns reportColumns adds. A column the page does not show (Customer_Name on Kitchen) never reaches the paper through an insight. */
export const allowedColumns = (cols) => new Set((cols ?? []).map((c) => c?.key).filter(Boolean));

/** { lines: string[], note?: string } — `cols` are the report columns (key, type, header), `catCols` the categorical keys to try. */
export function buildInsights(rows, ent, cols, catCols, t, noun = 'records') {
  if (rows.length < MIN_ROWS) return { lines: [], note: 'Not enough data for insights' };
  const lines = []; const n = rows.length; const shown = allowedColumns(cols); const may = (k) => !!k && shown.has(k);
  const money = cols.find((c) => c.type === 'money') ?? null;
  const num = money ?? cols.find((c) => c.type === 'number') ?? null;
  const fmtNum = (v) => (money ? inr(v) : (Math.round(v * 10) / 10).toLocaleString('en-IN'));
  const cat = catCols.find((k) => may(k) && tally(rows, k).size > 1) ?? null;
  if (cat) {
    const label = labelOf(t, cat).toLowerCase(); const m = tally(rows, cat, money?.key);
    const [kc, vc] = top(m, 'n');
    let s = `Most ${noun} by ${label}: ${kc} (${vc.n} of ${n}, ${pct(vc.n, n)})`;
    if (money) { const [kv, vv] = top(m, 'v'); const tot = [...m.values()].reduce((a, x) => a + x.v, 0); s += `; highest ${money.header.toLowerCase()}: ${kv} (${inr(vv.v)}, ${pct(vv.v, tot)} of ${inr(tot)})`; }
    lines.push(`${s}.`);
  }
  const sc = may(ent?.status?.column) ? ent.status.column : null;
  if (sc) {
    const m = tally(rows, sc); const bad = [...m.entries()].filter(([k]) => BAD.test(k)); const bn = bad.reduce((a, [, x]) => a + x.n, 0);
    if (bad.length) lines.push(`${bad.map(([k]) => k).join(' / ')}: ${pct(bn, n)} of records (${bn} of ${n}).`);
    else { const [k, v] = top(m, 'n'); lines.push(`Most common ${labelOf(t, sc).toLowerCase()}: ${k} (${v.n} of ${n}, ${pct(v.n, n)}).`); }
  }
  if (num) { const vals = rows.map((r) => toNum(r[num.key])); const sum = vals.reduce((a, b) => a + b, 0); lines.push(`Average ${num.header.toLowerCase()}: ${fmtNum(sum / n)}${money ? ` across ${n} ${noun} (total ${inr(sum)})` : ` across ${n} ${noun}`}.`); }
  const closedApplies = sc && (ent.status.values ?? []).some((v) => CLOSED.test(v)); const dc = may(ent?.created) ? ent.created : null;
  if (closedApplies && dc) {
    const open = rows.filter((r) => !CLOSED.test(String(r[sc] ?? '')) && toDate(r[dc]));
    if (open.length) {
      const o = open.reduce((a, r) => (toDate(r[dc]) < toDate(a[dc]) ? r : a)); const d = toDate(o[dc]); const days = Math.max(0, Math.floor((Date.now() - d.getTime()) / 864e5));
      const id = may(ent.id?.column) ? o[ent.id.column] : null; const title = may(ent.title) ? o[ent.title] : null;
      lines.push(`Oldest open item: ${id ?? title ?? 'record'}${title && id ? ` (${title})` : ''} — ${o[sc]}, since ${format(d, 'd MMM yyyy, HH:mm')} (${days === 0 ? 'today' : `${days} day${days === 1 ? '' : 's'} ago`}). ${open.length} of ${n} ${noun} are open.`);
    }
  }
  return lines.length ? { lines: lines.slice(0, 4) } : { lines: [], note: 'Not enough data for insights' };
}
