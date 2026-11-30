// PDF renderer — jsPDF + autotable, bundled (loaded on click only). A4, header + footer on every page, tables repeat their header,
// charts never split. The built-in Helvetica has no ₹ or Indic glyphs: ₹ is written "Rs." and anything outside Latin-1 / WinAnsi is "?".

const M = { l: 14, r: 14, top: 22, bottom: 16 };
const safe = (s) => String(s ?? '').replace(/₹\s?/g, 'Rs. ').replace(/[–—]/g, '-').replace(/[^ -~ -ÿ–—‘’“”•…]/g, '?');

export async function makePdf(rep) {
  const { jsPDF } = await import('jspdf'); const { default: autoTable } = await import('jspdf-autotable');
  const T = rep.tokens; const doc = new jsPDF({ orientation: rep.landscape ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
  doc.setProperties({ title: rep.title, subject: rep.company, creator: rep.company });
  const W = doc.internal.pageSize.getWidth(); const H = doc.internal.pageSize.getHeight(); const CW = W - M.l - M.r;
  const fill = (c) => doc.setFillColor(...c); const text = (c) => doc.setTextColor(...c); const draw = (c) => doc.setDrawColor(...c);
  let y = M.top;
  const room = (h) => { if (y + h > H - M.bottom) { doc.addPage(); y = M.top; } };
  const heading = (s, need = 30) => { room(need); doc.setFont('helvetica', 'bold'); doc.setFontSize(11); text(T.ink); doc.text(safe(s), M.l, y); y += 2; draw(T.line); doc.setLineWidth(0.2); doc.line(M.l, y, W - M.r, y); y += 5; };

  // Title block
  doc.setFont('helvetica', 'bold'); doc.setFontSize(20); text(T.ink); doc.text(safe(rep.title), M.l, y + 5); y += 11;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); text(T.ink3); doc.text(safe(rep.company), M.l, y); y += 7;
  doc.setFontSize(9);
  for (const [k, v] of rep.meta) {
    const lines = doc.splitTextToSize(safe(v), CW - 28); room(lines.length * 4.2 + 1);
    doc.setFont('helvetica', 'bold'); text(T.ink2); doc.text(safe(k), M.l, y); doc.setFont('helvetica', 'normal'); text(T.ink); doc.text(lines, M.l + 28, y); y += lines.length * 4.2 + 1;
  }
  y += 3;

  // KPI summary
  if (rep.kpis.length) {
    heading('Summary', 36); const per = Math.min(rep.kpis.length, rep.landscape ? 6 : 4); const gap = 2; const bw = (CW - gap * (per - 1)) / per; const bh = 19;
    rep.kpis.forEach((k, i) => {
      if (i % per === 0) room(bh + gap); const x = M.l + (i % per) * (bw + gap);
      draw(T.line); doc.setLineWidth(0.2); fill(T.wash); doc.roundedRect(x, y, bw, bh, 1, 1, 'FD');
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); text(T.ink3); doc.text(doc.splitTextToSize(safe(k.label), bw - 5).slice(0, 2), x + 2.5, y + 4.5);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(13); text(T.ink); doc.text(safe(k.value), x + 2.5, y + 12);
      if (k.sub) { doc.setFont('helvetica', 'normal'); doc.setFontSize(7); text(T.ink3); doc.text(doc.splitTextToSize(safe(k.sub), bw - 5).slice(0, 1), x + 2.5, y + 16.5); }
      if (i % per === per - 1 || i === rep.kpis.length - 1) y += bh + gap;
    });
    y += 4;
  }

  // Insights
  heading('Insights', 26);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); text(T.ink);
  if (!rep.insights.lines.length) { doc.text(safe(rep.insights.note ?? 'Not enough data for insights'), M.l, y); y += 6; }
  for (const l of rep.insights.lines) { const ls = doc.splitTextToSize(safe(l), CW - 5); room(ls.length * 4.4 + 1); fill(T.ink); doc.circle(M.l + 1, y - 1, 0.6, 'F'); doc.text(ls, M.l + 4, y); y += ls.length * 4.4 + 1.5; }
  y += 3;

  // Charts — each one whole on a page
  if (rep.charts.length) {
    heading('Charts', 60);
    for (const c of rep.charts) {
      const maxH = Math.min(75, H - M.top - M.bottom - 16); let w = CW; let h = (c.h / c.w) * w; if (h > maxH) { h = maxH; w = (c.w / c.h) * h; }
      room(h + 12 + (c.footer ? 6 : 0));
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10); text(T.ink); doc.text(safe(c.title), M.l, y);
      if (c.caption) { doc.setFont('helvetica', 'normal'); doc.setFontSize(8); text(T.ink3); doc.text(safe(c.caption), W - M.r, y, { align: 'right' }); }
      y += 3; doc.addImage(c.dataUrl, 'PNG', M.l, y, w, h, undefined, 'FAST'); y += h + 3;
      if (c.footer) { doc.setFont('helvetica', 'normal'); doc.setFontSize(8); text(T.ink3); doc.text(doc.splitTextToSize(safe(c.footer), CW), M.l, y + 1); y += 6; }
      y += 4;
    }
  }

  // Records
  for (const tb of rep.tables) {
    heading(`${tb.title} (${tb.count})`, 40);
    if (!tb.count) { doc.setFont('helvetica', 'normal'); doc.setFontSize(9); text(T.ink3); doc.text('No records match the current filters.', M.l, y); y += 8; continue; }
    const n = tb.columns.length; const fs = n > 10 ? 6.5 : n > 7 ? 7.5 : 8.5; const pad = { top: 1.8, right: 2, bottom: 1.8, left: 2 };
    autoTable(doc, {
      startY: y, margin: { left: M.l, right: M.r, top: M.top, bottom: M.bottom }, showHead: 'everyPage', rowPageBreak: 'avoid',
      head: [tb.columns.map((c) => safe(c.header))], body: tb.rows.map((r) => r.map((c) => safe(c.text))),
      styles: { font: 'helvetica', fontSize: fs, cellPadding: pad, textColor: T.ink, lineColor: T.line, lineWidth: 0, overflow: 'linebreak', valign: 'middle' },
      headStyles: { fillColor: T.ink, textColor: T.white, fontStyle: 'bold', fontSize: fs },
      alternateRowStyles: { fillColor: T.wash },
      columnStyles: Object.fromEntries(tb.columns.map((c, i) => [i, c.align === 'right' ? { halign: 'right', cellWidth: 'wrap' } : { halign: 'left' }])),
      didParseCell: (d) => { if (d.section === 'body' && tb.columns[d.column.index]?.status && tb.rows[d.row.index]?.[d.column.index]?.tone) d.cell.styles.cellPadding = { ...pad, left: 5.5 }; },
      didDrawCell: (d) => {
        if (d.section !== 'body' || !tb.columns[d.column.index]?.status) return; const tone = tb.rows[d.row.index]?.[d.column.index]?.tone; if (!tone) return;
        fill(T[tone === 'neutral' ? 'ink3' : tone] ?? T.ink3); doc.circle(d.cell.x + 3, d.cell.y + d.cell.height / 2, 0.9, 'F');
      },
    });
    y = doc.lastAutoTable.finalY + 8;
  }

  // Header + footer on every page (the page count is known now)
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i); doc.setFont('helvetica', 'normal'); doc.setFontSize(8); text(T.ink3);
    doc.text(safe(rep.title), M.l, 11); doc.text(safe(rep.company), W - M.r, 11, { align: 'right' });
    draw(T.line); doc.setLineWidth(0.2); doc.line(M.l, 14, W - M.r, 14); doc.line(M.l, H - 12, W - M.r, H - 12);
    doc.text(`Generated ${safe(rep.generated)}`, M.l, H - 7); doc.text(`Page ${i} of ${n}`, W - M.r, H - 7, { align: 'right' });
  }
  return doc;
}
export const downloadPdf = async (rep) => { const doc = await makePdf(rep); doc.save(rep.file); };
