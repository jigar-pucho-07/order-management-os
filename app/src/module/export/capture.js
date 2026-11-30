// Capture — what the report takes from the live page: the KPI bar as shown, the colour tokens (resolved at runtime, always the LIGHT
// values so a dark-mode user still gets a white page), and every chart card rendered to a PNG exactly as it looks on screen.
const TOKENS = { ink: '--ink', ink2: '--ink-2', ink3: '--ink-3', line: '--line', wash: '--surface-2', surface: '--surface', ok: '--ok', warn: '--warn', bad: '--bad', info: '--info' };

/** Run `fn` with the page forced to its light theme behind a cover, then put the theme back. */
export async function withLightTheme(fn) {
  const el = document.documentElement; const prev = el.getAttribute('data-theme');
  if (prev !== 'dark') return fn();
  const cover = document.createElement('div');
  cover.setAttribute('data-os-export-cover', ''); cover.setAttribute('role', 'status'); cover.setAttribute('aria-live', 'polite');
  cover.style.cssText = 'position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;background:var(--bg,#111);color:var(--ink,#fff);font:500 14px system-ui,sans-serif';
  cover.textContent = 'Preparing report…'; document.body.appendChild(cover);
  el.setAttribute('data-theme', 'light');
  try { await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return await fn(); }
  finally { el.setAttribute('data-theme', prev); cover.remove(); }
}

/** A CSS colour (any syntax) to [r, g, b]. */
function rgbOf(css) {
  const c = document.createElement('canvas'); c.width = c.height = 1; const x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = '#000'; x.fillStyle = css; x.fillRect(0, 0, 1, 1); const d = x.getImageData(0, 0, 1, 1).data; const a = d[3] / 255; return [0, 1, 2].map((i) => Math.round(d[i] * a + 255 * (1 - a)));   // a hairline token is translucent: show it over the white page
}
export function readTokens() {
  const cs = getComputedStyle(document.documentElement); const out = {};
  for (const [k, v] of Object.entries(TOKENS)) { const raw = cs.getPropertyValue(v).trim(); out[k] = rgbOf(raw || 'rgb(0,0,0)'); }
  out.white = rgbOf('white');
  return out;
}
export const css = (rgb) => `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;

/** The KPI bar as the user sees it: label, value, sub-line. */
export function readKpis() {
  return [...document.querySelectorAll('[data-os-kpis] [data-os-kpi-item]')].map((e) => ({
    label: e.querySelector('.os-kpibar__label')?.textContent?.trim() ?? '', value: e.querySelector('.os-kpibar__value')?.textContent?.trim() ?? '', sub: e.querySelector('.os-kpibar__sub')?.textContent?.trim() ?? '',
  })).filter((k) => k.label);
}

/** Every chart card on the page, rendered to a PNG with its real data, colours, labels and legend. Must run inside withLightTheme. */
export async function captureCharts() {
  const { toPng } = await import('html-to-image');
  const out = [];
  for (const card of document.querySelectorAll('[data-os-chart-card]')) {
    const h3 = card.querySelector('h3'); const body = h3?.closest('div')?.nextElementSibling; if (!h3 || !body) continue;
    const r = body.getBoundingClientRect(); if (r.width < 10 || r.height < 10) continue;
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--surface').trim() || '#fff';
    const dataUrl = await toPng(body, { pixelRatio: 3, backgroundColor: bg, cacheBust: false, width: Math.ceil(r.width), height: Math.ceil(r.height) });
    const foot = card.lastElementChild; const footer = foot && foot.tagName === 'P' ? foot.textContent.trim() : '';
    out.push({ title: h3.textContent.trim(), caption: h3.nextElementSibling?.textContent?.trim() ?? '', footer, dataUrl, w: r.width, h: r.height });
  }
  return out;
}
