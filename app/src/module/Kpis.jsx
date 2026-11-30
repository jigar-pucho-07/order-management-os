import { useT } from '../i18n';
import { useNarrow } from '../hooks/useNarrow';
import * as Icons from 'lucide-react';
import { evalFormula, formatValue } from './formula';
import { toneOf, Progress } from '../components/ui/primitives';
import { cn } from '../utils/cn';
import { PAGES } from '../config/pages';
import { accessOf } from '../context/AuthContext';
import { useNavigate } from '../lib/router';

// Every number opens the list behind it (Haresh review Oct 2026, UI 7). A KPI that narrows nothing on its own page — the
// overview's tiles, a strip with no table for that entity — links to the page that lists its entity, carrying the clause as
// `?where=…&label=…&entity=…`; Page.jsx reads it on arrival and selects it like a clicked strip item (one clause, one filter).
function listPageFor(entity, user) {
  const acc = accessOf(user); const can = (p) => acc.shows(p.id);   // v5.1: the pages the signed-in person's menu lists (user.pages; Administrator: its os.yaml pages), not the static role map
  const hasTable = (bs) => (bs ?? []).some((b) => b.type === 'table' || hasTable(b.blocks) || (b.tabs ?? []).some((t) => hasTable(t.blocks)));
  return PAGES.find((p) => !p.public && !p.hidden && !['overview', 'settings', 'users', 'system'].includes(p.kind ?? 'page') && p.entity === entity && hasTable(p.blocks) && can(p)) ?? null;
}
export function kpiLink(k, user) {
  if (k.filter === false) return null;   // the author opted this number out of filtering (a date-relative clause the list cannot show as a chip)
  const clause = k.filter ?? (/^(count|sum \w+) where (.+)$/.exec(k.formula ?? '') ?? [])[2];
  if (!clause || !k.entity) return null;
  const pg = listPageFor(k.entity, user); if (!pg) return null;
  return `${pg.route}?where=${encodeURIComponent(clause)}&label=${encodeURIComponent(k.label ?? '')}&entity=${encodeURIComponent(k.entity)}`;
}

// Motion acknowledges a change; it does not perform. A short fade-up, a small stagger, no spring
// and no scale — eight cards bouncing into place reads as a loading screen, not a dashboard.
const EASE = [0.25, 0.1, 0.25, 1];
export const containerVariants = { animate: { transition: { staggerChildren: 0.03 } } };
export const itemVariants = { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0, transition: { duration: 0.28, ease: EASE } } };
export const pageVariants = { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0, transition: { duration: 0.3, ease: EASE } } };

export function icon(name) { return Icons[name] || Icons.Circle; }

// A KPI extra is either a literal or a formula over the same entity: `sub: "7 pending"` or
// `sub: { formula: "count where Status=Pending", suffix: " pending today" }`.
function extra(spec, rows, user) {
  if (spec === undefined || spec === null) return undefined;
  if (typeof spec !== 'object') return spec;
  const v = spec.formula ? evalFormula(spec.formula, rows, user) : spec.value;
  return `${spec.prefix ?? ''}${formatValue(v, spec.format)}${spec.suffix ?? ''}`;
}
function num(spec, rows, user) { return typeof spec === 'object' && spec?.formula ? evalFormula(spec.formula, rows, user) : Number(spec); }

export function kpiValue(k, data, user) {
  const rows = data[k.entity] ?? [];
  return evalFormula(k.formula, rows, user);
}

// The KPI bar (brief 4): ONE horizontal container, equal sections, hairline vertical separators, no icons, no per-item borders or
// shadows. A single row on desktop; a two-column grid on phones. Every number that has a list behind it is a button that opens
// or filters it. `layout` ('strip' above a list, 'tiles' on a page without one) only decides whether the tone colours every live
// state (strip) or just the declared alerts (tiles) — the markup is the same on every page.
function KpiBar({ kpis, data, loading, user, selected, onSelect, layout, narrowVp }) {
  const t = useT(); const navigate = useNavigate();
  return (
    <div className="os-kpibar" style={{ '--kpi-n': Math.min(kpis.length, 6) }} data-os-kpis data-os-kpi-layout={layout}>
      {kpis.map((k) => {
        const rows = data[k.entity] ?? []; const raw = loading ? null : evalFormula(k.formula, rows, user);
        const semantic = k.tone === 'auto' || layout === 'tiles' ? toneOf(k.label) : (k.tone ?? 'neutral');
        const live = raw !== null && Number(raw) !== 0 && (semantic === 'bad' || semantic === 'warn' || semantic === 'ok') && (layout === 'strip' || !!k.alert);
        const on = selected !== undefined && selected === k.label; const link = onSelect && k.filter ? null : kpiLink(k, user); const click = (onSelect && k.filter) || !!link;
        const label = t(k.label);
        const sub = loading ? undefined : extra(k.sub ?? k.subtitle, rows, user);
        const progress = !loading && k.progress ? { value: num(k.progress.value ?? k.formula, rows, user), of: num(k.progress.of, rows, user), tone: k.progress.tone } : undefined;
        const fmt = k.format === 'money' && raw >= 100000 && (layout === 'strip' || narrowVp) ? 'money_l' : k.format;
        const shown = loading ? '…' : formatValue(raw, fmt);
        const props = {
          'data-os-metric': k.metric, 'data-os-kpi-label': label, 'data-kpi-value': raw ?? '', 'data-os-kpi-link': link ?? undefined, 'data-os-kpi-item': '',
          title: link ? `Open ${label}` : undefined,
          className: cn('os-kpibar__item no-pill', click && 'is-click', on && 'is-on'),
        };
        const body = (
          <>
            <span className="os-kpibar__label" title={label}>{label}</span>
            <span className={cn('os-kpibar__value tabular', live && { bad: 'text-bad-text', warn: 'text-warn-text', ok: 'text-ok-text' }[semantic])} title={typeof shown === 'string' ? shown : undefined}>{shown}</span>
            {sub && <span className="os-kpibar__sub" title={String(sub)}>{sub}</span>}
            {progress && <span className="os-kpibar__progress"><Progress compact value={progress.value} of={progress.of} tone={progress.tone ?? 'brand'} /></span>}
          </>
        );
        return click
          ? <button key={k.label} type="button" aria-pressed={onSelect && k.filter ? (on ? 'true' : 'false') : undefined} {...props}
              onClick={link ? () => navigate(link) : () => onSelect(on ? null : k)}>{body}</button>
          : <div key={k.label} {...props}>{body}</div>;
      })}
    </div>
  );
}

export default function Kpis({ kpis, data, loading, user, selected, onSelect, layout = 'tiles' }) {
  const narrowVp = useNarrow();
  if (!kpis?.length) return null;
  return <KpiBar kpis={kpis} data={data} loading={loading} user={user} selected={selected} onSelect={onSelect} layout={layout === 'strip' ? 'strip' : 'tiles'} narrowVp={narrowVp} />;
}
