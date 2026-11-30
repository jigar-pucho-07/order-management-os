// buildReport — ONE report model from the page's real state, rendered twice (print.js, pdf.js).
//   { title, company, generated, file, meta[[k,v]], kpis[], insights{lines,note}, charts[], tables[{title,columns,rows,count,empty}], landscape, tokens }
import { OS, DEFAULTS, ENTITIES } from '../../config/os.config';
import { toneOf } from '../../components/ui/primitives';
import { exportTables } from './registry';
import { cellText, filterWords, periodWords, reportColumns } from './describe';
import { buildInsights } from './insights';
import { captureCharts, readKpis, readTokens, withLightTheme } from './capture';
import { where, toDate } from '../formula';

const IST = 'Asia/Kolkata';
export const istStamp = (d = new Date()) => `${new Intl.DateTimeFormat('en-GB', { timeZone: IST, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(d).replace(',', '')} IST`;
export const istDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: IST }).format(d);
const CAT_TYPES = new Set(['tag', 'source']);
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function tableModel(s, t, kpiLabel, tableTitle) {
  const columns = reportColumns(s, t);
  const statusKey = s.ent?.status?.column;
  const cats = [...new Set([...(s.filters ?? []).map((f) => (typeof f === 'string' ? f : f.column)), ...columns.filter((c) => CAT_TYPES.has(c.type) || /^(lead_)?(source|channel)$/i.test(c.key)).map((c) => c.key)])].filter((k) => k !== statusKey);
  const rows = s.rows.map((r) => columns.map((c) => ({ text: cellText(c, r, s.ent, t), tone: c.type === 'badge' ? toneOf(r[c.key]) : null })));
  return {
    title: tableTitle ?? t(s.label), columns: columns.map((c) => ({ header: c.header, align: c.type === 'money' || c.type === 'number' ? 'right' : 'left', status: c.type === 'badge' })), rows, count: s.rows.length,
    filters: filterWords(s, t, kpiLabel), period: periodWords(s.period ?? 'all', t),
    insights: buildInsights(s.rows, s.ent, columns, cats, t, String(t(s.label)).toLowerCase()),
  };
}

/**
 * ctx: { t, pageId, label, kpi (the KPI chip filter, if any), extra: [[k, v]], overview?: { entity, spec, data, user } }
 * Must be called from a click handler (it reads the live page).
 */
export async function buildReport(ctx) {
  const { t } = ctx; const now = new Date();
  const company = DEFAULTS?.company_name ?? OS.name;
  const live = exportTables();
  let tables = live.map((s) => tableModel(s, t, ctx.kpi?.label));
  if (ctx.overview) {
    const { entity, spec, data, user } = ctx.overview; const ent = ENTITIES[entity];
    const rows = where(data[entity] ?? [], spec.where, user); const dc = spec.date ?? ent?.created;
    const sorted = [...rows].sort((a, b) => (toDate(b[dc])?.getTime() ?? 0) - (toDate(a[dc])?.getTime() ?? 0));
    const columns = (spec.columns ?? []).map((c) => (typeof c === 'string' ? { key: c } : c));
    tables = [tableModel({ rows: sorted, ent, columns, filters: [], search: [], label: spec.title ?? t('Recent'), period: 'all' }, t, null, `${t(spec.title ?? 'Recent')} — ${t('all matching records')}`)];
  }
  const withInsights = tables[0]?.insights ?? { lines: [], note: 'Not enough data for insights' };
  const meta = [[t('Generated'), istStamp(now)]];
  const first = tables[0];
  meta.push([t('Period'), ctx.period ?? first?.period ?? periodWords('all', t)]);
  for (const [k, v] of ctx.extra ?? []) meta.push([k, v]);
  meta.push([t('Filters'), tables.length ? (tables.map((x) => (tables.length > 1 ? `${x.title}: ` : '') + (x.filters.join('; ') || t('None'))).join(' | ')) : t('None')]);
  if (first) meta.push([t('Records'), tables.map((x) => `${x.count}`).join(' / ')]);
  const rep = await withLightTheme(async () => ({ tokens: readTokens(), charts: await captureCharts() }));
  const maxCols = Math.max(0, ...tables.map((x) => x.columns.length));
  return {
    title: `${ctx.label} ${t('report')}`, company, generated: istStamp(now), file: `${slug(ctx.pageId || ctx.label)}-report-${istDay(now)}.pdf`,
    meta, kpis: readKpis(), insights: withInsights, charts: rep.charts, tables, landscape: maxCols > 7, tokens: rep.tokens,
  };
}
