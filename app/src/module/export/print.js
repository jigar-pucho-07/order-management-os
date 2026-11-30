// Print renderer — the same report model as an A4 document in a full-screen layer (screen: a preview with Print / Close; print: only
// this layer, with the title in the page header and "Page n of m" in the footer). Colours are the resolved light tokens of the report.
import { css } from './capture';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const q = (s) => String(s ?? '').replace(/["\\\n]/g, ' ');

function html(rep) {
  const T = rep.tokens; const tone = (k) => css(T[k === 'neutral' ? 'ink3' : k] ?? T.ink3);
  const kpis = rep.kpis.length ? `<h2>Summary</h2><div class="kpis">${rep.kpis.map((k) => `<div class="kpi"><span class="kl">${esc(k.label)}</span><b>${esc(k.value)}</b>${k.sub ? `<span class="ks">${esc(k.sub)}</span>` : ''}</div>`).join('')}</div>` : '';
  const ins = `<h2>Insights</h2>${rep.insights.lines.length ? `<ul>${rep.insights.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : `<p class="mut">${esc(rep.insights.note ?? 'Not enough data for insights')}</p>`}`;
  const charts = rep.charts.length ? `<h2>Charts</h2>${rep.charts.map((c) => `<figure><figcaption><b>${esc(c.title)}</b>${c.caption ? `<span>${esc(c.caption)}</span>` : ''}</figcaption><img alt="${esc(c.title)}" src="${c.dataUrl}">${c.footer ? `<p class="mut">${esc(c.footer)}</p>` : ''}</figure>`).join('')}` : '';
  const tables = rep.tables.map((tb) => `<h2>${esc(tb.title)} (${tb.count})</h2>${tb.count ? `<div class="tw"><table><thead><tr>${tb.columns.map((c) => `<th class="${c.align}">${esc(c.header)}</th>`).join('')}</tr></thead><tbody>${tb.rows.map((r) => `<tr>${r.map((c, i) => `<td class="${tb.columns[i].align}">${c.tone && tb.columns[i].status ? `<i class="dot" style="background:${tone(c.tone)}"></i>` : ''}${esc(c.text)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="mut">No records match the current filters.</p>'}`).join('');
  return `<div class="bar"><span>${esc(rep.title)}</span><span><button type="button" data-os-print-go>Print</button> <button type="button" data-os-print-close>Close</button></span></div>
<main class="sheet"><h1>${esc(rep.title)}</h1><p class="co">${esc(rep.company)}</p>
<dl>${rep.meta.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>${kpis}${ins}${charts}${tables}</main>`;
}

function styles(rep) {
  const T = rep.tokens; const ink = css(T.ink); const m = css(T.ink3); const line = css(T.line); const wash = css(T.wash);
  return `
#os-print-root{--ink:${ink};--mut:${m};--line:${line};--wash:${wash};color:${ink};font:12px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;background:#fff}
#os-print-root *{box-sizing:border-box}
#os-print-root h1{font-size:22px;margin:0}#os-print-root .co{margin:2px 0 12px;color:var(--mut)}
#os-print-root h2{font-size:13px;margin:18px 0 8px;padding-bottom:4px;border-bottom:1px solid var(--line);break-after:avoid}
#os-print-root dl{display:grid;grid-template-columns:110px 1fr;gap:3px 12px;margin:0}#os-print-root dt{font-weight:600}#os-print-root dd{margin:0}
#os-print-root .kpis{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px}
#os-print-root .kpi{border:1px solid var(--line);background:var(--wash);border-radius:6px;padding:8px 10px;break-inside:avoid;display:flex;flex-direction:column}
#os-print-root .kl,#os-print-root .ks,#os-print-root .mut{color:var(--mut);font-size:10.5px}#os-print-root .kpi b{font-size:17px}
#os-print-root ul{margin:0;padding-left:18px}#os-print-root li{margin:2px 0}
#os-print-root figure{margin:0 0 12px;break-inside:avoid}#os-print-root figcaption{display:flex;justify-content:space-between;gap:12px;margin-bottom:4px}#os-print-root figcaption span{color:var(--mut)}
#os-print-root img{max-width:100%;max-height:95mm;display:block}
#os-print-root table{border-collapse:collapse;width:100%;font-size:10.5px}#os-print-root thead{display:table-header-group}
#os-print-root th{background:var(--ink);color:#fff;text-align:left;padding:5px 6px;font-weight:600}#os-print-root td{padding:4px 6px;border-bottom:1px solid var(--line);vertical-align:top;overflow-wrap:anywhere}
#os-print-root tr{break-inside:avoid}#os-print-root tbody tr:nth-child(even){background:var(--wash)}#os-print-root .right{text-align:right}
#os-print-root .dot{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:5px}
@media screen{#os-print-root{position:fixed;inset:0;z-index:2147483000;overflow:auto;padding:0 0 24px}
#os-print-root .bar{position:sticky;top:0;display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 14px;background:#fff;border-bottom:1px solid var(--line);font-weight:600}
#os-print-root .bar button{min-height:36px;padding:0 14px;border:1px solid var(--line);border-radius:6px;background:#fff;color:var(--ink);cursor:pointer}
#os-print-root .bar button[data-os-print-go]{background:var(--ink);color:#fff}
#os-print-root .sheet{max-width:210mm;margin:16px auto;padding:0 14px}#os-print-root .tw{overflow-x:auto}}
@media print{@page{size:A4 ${rep.landscape ? 'landscape' : 'portrait'};margin:20mm 12mm 18mm;
@top-left{content:"${q(rep.title)}";font:9px system-ui,sans-serif;color:${m}}@top-right{content:"${q(rep.company)}";font:9px system-ui,sans-serif;color:${m}}
@bottom-left{content:"Generated ${q(rep.generated)}";font:9px system-ui,sans-serif;color:${m}}@bottom-right{content:"Page " counter(page) " of " counter(pages);font:9px system-ui,sans-serif;color:${m}}}
body>*:not(#os-print-root){display:none!important}html,body{background:#fff!important;height:auto!important;overflow:visible!important}
#os-print-root{position:static;-webkit-print-color-adjust:exact;print-color-adjust:exact}#os-print-root .bar{display:none}}`;
}

export function closePrint() { document.getElementById('os-print-root')?.remove(); document.getElementById('os-print-style')?.remove(); }

/** Show the print layout and open the browser's print dialog (A4). */
export function openPrint(rep) {
  closePrint();
  const st = document.createElement('style'); st.id = 'os-print-style'; st.textContent = styles(rep); document.head.appendChild(st);
  const root = document.createElement('div'); root.id = 'os-print-root'; root.setAttribute('data-os-print-view', ''); root.innerHTML = html(rep); document.body.appendChild(root);
  const go = () => window.print();
  root.querySelector('[data-os-print-go]').addEventListener('click', go);
  root.querySelector('[data-os-print-close]').addEventListener('click', closePrint);
  window.addEventListener('afterprint', closePrint, { once: true });
  const imgs = [...root.querySelectorAll('img')];
  Promise.all(imgs.map((i) => (i.decode ? i.decode().catch(() => {}) : null))).then(() => setTimeout(go, 50));
}
