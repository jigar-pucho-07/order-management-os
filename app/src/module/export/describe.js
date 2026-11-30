// Words and text for a report: the active filters, the period, a cell as plain text, the columns of the records table.
import { format, startOfDay, subDays, startOfMonth } from 'date-fns';
import { toDate, toNum } from '../formula';
import { dueOf } from '../due';
import { labelOf } from '../../utils/labels';
import { PERIODS } from '../Toolbar';

const LONG = 400;
export const dash = '—';

/** The period as words plus the real range it covers (mirrors TableBlock's own presets). */
export function periodWords(preset, t) {
  const fmt = (d) => format(d, 'd MMM yyyy'); const today = startOfDay(new Date());
  if (!preset || preset === 'all') return `${t('All')} time`;
  const name = t(PERIODS[preset] ?? preset); const end = new Date();
  const from = { today, yesterday: subDays(today, 1), '7d': subDays(today, 7), '30d': subDays(today, 30), month: startOfMonth(today) }[preset];
  if (!from) return name;
  const to = preset === 'yesterday' ? subDays(today, 1) : end;
  return `${name} (${fmt(from)}${fmt(from) === fmt(to) ? '' : ` – ${fmt(to)}`})`;
}

/** Active segments, column filters, search and KPI filter, in words. */
export function filterWords(s, t, kpiLabel) {
  const out = [];
  if (s.segments?.length) out.push(`${labelOf(t, s.segCol)}: ${s.segments.join(', ')}`);
  const specs = (s.filters ?? []).map((f) => (typeof f === 'string' ? { column: f } : f));
  for (const [k, v] of Object.entries(s.active ?? {})) if (v?.length) { const f = specs.find((x) => x.column === k); out.push(`${labelOf(t, k, f?.label)}: ${v.join(', ')}`); }
  if (s.q) out.push(`${t('Search')}: "${s.q}"`);
  if (s.extraWhere) out.push(`${t('Filter')}: ${kpiLabel ?? s.extraWhere}`);
  return out;
}

const clip = (s) => (s.length > LONG ? `${s.slice(0, LONG - 1)}…` : s);
/** One cell as plain text — the same value the screen shows, without the markup. */
export function cellText(col, row, ent, t) {
  const v = row[col.key]; const raw = v === null || v === undefined ? '' : String(v);
  switch (col.type) {
    case 'money': return raw === '' ? dash : `₹${toNum(raw).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
    case 'date': case 'overdue': { const d = toDate(raw); return d ? format(d, col.type === 'overdue' ? 'dd MMM yyyy' : (col.time || ent?.types?.[col.key] === 'timestamptz') ? 'dd MMM yyyy, HH:mm' : 'dd MMM yyyy') : dash; }
    case 'due': { const s = ent ? dueOf(row, ent) : null; return s && s.kind !== 'closed' && s.kind !== 'none' ? s.label : dash; }
    case 'owner': return raw || t('Unassigned');
    default: return raw === '' ? dash : clip(raw);
  }
}

/** The page's columns, led by the grouping column and followed by the details a reader needs (search / filter / status / date / amount columns). */
export function reportColumns(s, t) {
  const ent = s.ent; const seen = new Set(); const out = [];
  const add = (c) => { if (!c?.key || seen.has(c.key)) return; seen.add(c.key); out.push({ ...c, header: labelOf(t, c.key, c.header ?? c.label) }); };
  if (s.group?.by) add({ key: s.group.by });
  for (const c of s.columns ?? []) add(c);
  const want = new Set([...(s.search ?? []), ...(s.filters ?? []).map((f) => (typeof f === 'string' ? f : f.column)), ent?.status?.column, ent?.created].filter(Boolean));
  for (const k of ent?.columns ?? []) if (want.has(k) && !seen.has(k)) add({ key: k, type: k === ent.status?.column ? 'badge' : ent.types?.[k] === 'numeric' ? 'number' : ent.types?.[k] === 'timestamptz' || ent.types?.[k] === 'date' ? 'date' : undefined });
  return out;
}
