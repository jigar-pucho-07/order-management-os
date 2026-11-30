// src/proxy.ts — Next 16's name for the request hook (`middleware.ts` is deprecated and warns on every build — Haresh review,
// Oct 2026). A convenience, not authorization (standards §19.3, CVE-2025-29927): signed-out visitors are sent to /login early
// and plain-http requests to an https origin are redirected. Every page and action still checks the
// session itself. Public pages (`public: true` in os.yaml) and the API pass through.
// v5.1 (LEAP log A4): HSTS is sent HERE, at runtime, when APP_ORIGIN is https — next.config.js used to decide it at build
// time, so an image built without APP_ORIGIN never sent it. Every answer that passes through the proxy carries it.
import { NextResponse, type NextRequest } from 'next/server';
import { isPublicPath } from '@/lib/routes';

const HSTS = 'max-age=63072000; includeSubDomains';   // §19.1: two years, once the domain serves HTTPS

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const origin = process.env.APP_ORIGIN || '';
  const https = origin.startsWith('https://');
  const out = (res: NextResponse) => { if (https) res.headers.set('Strict-Transport-Security', HSTS); return res; };
  if (https && req.headers.get('x-forwarded-proto') === 'http') {
    const url = req.nextUrl.clone(); url.protocol = 'https:'; return out(NextResponse.redirect(url, 308));
  }
  if (pathname.startsWith('/api/') || pathname === '/login' || isPublicPath(pathname)) return out(NextResponse.next());
  const cookie = https ? '__Host-session' : 'session';
  if (!req.cookies.get(cookie)?.value) {
    const url = req.nextUrl.clone(); url.pathname = '/login'; url.search = pathname !== '/' ? `?next=${encodeURIComponent(pathname)}` : '';
    return out(NextResponse.redirect(url));
  }
  return out(NextResponse.next());
}
// download.webp is the "Powered by" mark: a public page (and the sign-in page) shows it to signed-out visitors.
// v5.1.2 (G4): api/seed is left out — Next buffers a body that passes the proxy and hands the route only its first 10 MB
// (proxyClientMaxBodySize), and a 10 MB seed file is larger once JSON-escaped. That route caps its own body while it streams, and
// repeats the two things this proxy does (the http → https 308 and HSTS) itself (src/app/api/seed/route.ts — change one, change both).
// Anchored: exactly /api/seed skips the proxy; /api/seeds, /api/seed-x, /api/seed/… still pass through it.
export const config = { matcher: ['/((?!_next/|api/seed$|brand/|data/|manifest\\.webmanifest|sw\\.js|favicon|download\\.webp).*)'] };
