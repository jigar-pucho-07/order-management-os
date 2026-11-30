'use client';
// ExportMenu — the ONE Export control of a page: Print · Download PDF (· Download CSV where the page has always had it).
import { useState } from 'react';
import { Button, Dropdown } from 'antd';
import { ChevronDown, Download, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { useT } from '../../i18n';
import { buildReport } from './report';

export default function ExportMenu({ pageId, label, kpi, extra, period, overview, onCsv, disabled }) {
  const t = useT(); const [busy, setBusy] = useState(false);
  const run = async (kind) => {
    if (busy) return; setBusy(true);
    try {
      const rep = await buildReport({ t, pageId, label: t(label), kpi, extra, period, overview });
      if (kind === 'print') (await import('./print')).openPrint(rep);
      else { await (await import('./pdf')).downloadPdf(rep); toast.success(t('PDF downloaded')); }
    } catch (e) { console.error(e); toast.error(t('Could not build the report')); }
    finally { setBusy(false); }
  };
  const items = [
    { key: 'print', icon: <Printer className="w-4 h-4" />, label: t('Print'), onClick: () => run('print') },
    { key: 'pdf', icon: <FileText className="w-4 h-4" />, label: t('Download PDF'), onClick: () => run('pdf') },
    ...(onCsv ? [{ key: 'csv', icon: <FileSpreadsheet className="w-4 h-4" />, label: t('Download CSV'), onClick: onCsv }] : []),
  ];
  return (
    <Dropdown menu={{ items }} trigger={['click']} placement="bottomRight" disabled={disabled}>
      <Button data-os-export loading={busy} disabled={disabled} icon={<Download className="w-4 h-4" />} aria-haspopup="menu">{t('Export')}<ChevronDown className="w-3.5 h-3.5 ml-1" aria-hidden /></Button>
    </Dropdown>
  );
}
