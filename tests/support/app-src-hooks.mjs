// app-src-hooks.mjs — lets `node --test` import plain-JS modules of app/src (written for the Next bundler) without a build:
// an extensionless relative import gets `.js`; the two .jsx modules the export helpers pull in (Toolbar: PERIODS, due: dueOf) are
// replaced by tiny stand-ins (no JSX in node). Test-only; registered by tests/export_csv.test.mjs.
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const STUBS = {
  Toolbar: "export const PERIODS = { today: 'Today', yesterday: 'Yesterday', '7d': '7 days', '30d': '30 days', month: 'This month', all: 'All' };",
  due: 'export const dueOf = () => null;',
};
export async function resolve(spec, ctx, next) {
  if (/^\.\.?\//.test(spec) && ctx.parentURL?.includes('/app/src/') && !/\.[cm]?jsx?$/.test(spec)) {
    const base = new URL(spec, ctx.parentURL);
    const name = base.pathname.split('/').pop();
    if (STUBS[name] && !fs.existsSync(fileURLToPath(base) + '.js')) return { url: `data:text/javascript,${encodeURIComponent(STUBS[name])}`, shortCircuit: true };
    for (const ext of ['.js', '/index.js']) { const f = fileURLToPath(base) + ext; if (fs.existsSync(f)) return { url: pathToFileURL(f).href, shortCircuit: true }; }
  }
  return next(spec, ctx);
}
