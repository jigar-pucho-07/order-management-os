// Pager — the one pagination footer (page size, "Showing a to b of N entries", previous / next, n / m).
// DataTable and the card grid both render it, so every list in the OS pages the same way.
//   <Pager total pageIndex pageSize onPageIndex onPageSize />   +   usePager(rows, initialSize) for non-table lists.
// Page-size options always include the list's own initial size, so the selector shows the real value.
import { useEffect, useMemo, useState } from 'react';
import { Select, Tooltip } from 'antd';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { selectProps } from '../config/popup';
import { useT } from '../i18n';
import { fillT } from '../utils/labels';

export const PAGE_SIZE_OPTIONS = [10, 50, 100, 200];
export const sizeOptions = (...extra) => [...new Set([...PAGE_SIZE_OPTIONS, ...extra.filter((n) => Number.isInteger(n) && n > 0)])].sort((a, b) => a - b);

/** Page state for a plain array: slice, index, size. Resets to page 1 when the rows or the size change; never past the end. */
export function usePager(rows, initialSize = 12) {
  const [pageSize, setPageSize] = useState(initialSize);
  const [pageIndex, setPageIndex] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  useEffect(() => { setPageIndex(0); }, [rows, pageSize]);
  const safe = Math.min(pageIndex, pages - 1);
  const pageRows = useMemo(() => rows.slice(safe * pageSize, (safe + 1) * pageSize), [rows, safe, pageSize]);
  return { pageRows, pagerProps: { total: rows.length, pageIndex: safe, pageSize, onPageIndex: setPageIndex, onPageSize: setPageSize, initialSize } };
}

export default function Pager({ total, pageIndex, pageSize, onPageIndex, onPageSize, initialSize }) {
  const t = useT();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const btn = 'w-11 h-11 shrink-0 sm:w-auto sm:h-auto sm:p-2 flex items-center justify-center rounded-lg border border-surface-border hover:border-primary-300 hover:bg-primary-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all';
  return (
    <div className="px-4 py-3 border-t border-surface-border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3" data-os-pager>
      <span className="text-xs text-text-tertiary" data-os-pager-info>
        {fillT(t('Showing {from} to {to} of {total} entries'), { from: Math.min(pageIndex * pageSize + 1, total), to: Math.min((pageIndex + 1) * pageSize, total), total })}
      </span>
      <div className="flex items-center flex-wrap gap-2 w-full sm:w-auto justify-end">
        <div className="flex items-center gap-2 text-xs font-medium text-text-secondary shrink-0">
          <Select
            {...selectProps}
            value={pageSize}
            onChange={(value) => onPageSize(Number(value))}
            options={sizeOptions(initialSize, pageSize).map((size) => ({ value: size, label: String(size) }))}
            aria-label={t('Rows per page')}
            className="w-[76px] shrink-0"
            popupMatchSelectWidth={false}
          />
          <span className="text-text-tertiary whitespace-nowrap">{t('per page')}</span>
        </div>
        <Tooltip title={t('Previous page')}><span className="inline-flex"><button onClick={() => onPageIndex(Math.max(0, pageIndex - 1))} aria-label={t('Previous page')} disabled={pageIndex <= 0} className={btn}><ChevronLeft className="w-4 h-4 text-text-secondary" /></button></span></Tooltip>
        <span className="text-xs font-medium text-ink tabular whitespace-nowrap" data-os-pager-pages>{pageIndex + 1} / {pages}</span>
        <Tooltip title={t('Next page')}><span className="inline-flex"><button onClick={() => onPageIndex(Math.min(pages - 1, pageIndex + 1))} aria-label={t('Next page')} disabled={pageIndex >= pages - 1} className={btn}><ChevronRight className="w-4 h-4 text-text-secondary" /></button></span></Tooltip>
      </div>
    </div>
  );
}

/** A preview capped at `limit` with an in-place "Show all N" toggle: every record stays reachable without leaving the page. */
export function ShowAll({ total, limit, expanded, onToggle, className = '' }) {
  const t = useT();
  if (total <= limit) return null;
  return <button type="button" onClick={onToggle} data-os-show-all aria-expanded={expanded} className={`no-pill text-[12px] font-medium text-primary-600 hover:underline min-h-8 ${className}`}>{expanded ? t('Show fewer') : fillT(t('Show all {n}'), { n: total })}</button>;
}
