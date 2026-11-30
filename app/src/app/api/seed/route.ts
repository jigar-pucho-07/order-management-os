// /api/seed — an administrator's bulk data, as an SQL file, in ONE transaction (v5.1.2, G4). Called by the SEED_DATA Studio
// workflow (writes go through the app, never Studio's read-only Postgres connection). Two locks, both required:
//   1. the inbound token (Authorization: Bearer …, exactly the rules of /api/data — lib/auth.ts inboundToken), else 401;
//   2. a live one-time seed key in the body — an admin clicks "Allow a seed load" in Settings (actions.ts issueSeedKey): 32+
//      random characters, stored as its SHA-256, valid 30 minutes, used by the FIRST attempt that passes validation. Else 403.
//      Default: no key = no loads.
// Body: {"data": {"sql": "<the file>", "key": "<seed key>", "file_name": "…"}}. Answers: 401 · 403 · 413 (file over 10 MB, or the
// request over BODY_MAX) · 422 the validator's problems, nothing ran, the key NOT used · 200 {ok, run_id, statements, skipped,
// rows: {table: count}} · 500 rolled back {ok: false, error, statement} · 503 SEED_ROLE_MISSING_MESSAGE (the role is missing or this
// login is not a member: a database role admin runs GRANT pucho_seed TO <app login>; docs/SOP.md § 12; the key is NOT used). Every outcome after the token check writes a seed_runs
// row (ok · failed · refused); a call without a valid token writes nothing (no unauthenticated database writes).
// The validator (lib/seedSql.mjs parseSeedSql) decides BEFORE anything runs; the load itself is lib/seedSql.mjs runSeed — the
// ONE loader, shared with `node scripts/db.mjs seed-sql` (SESSION_SQL, lock / statement timeouts, each statement as ONE
// extended-protocol query, COPY rows as parameterized INSERTs, a 240 s deadline for the whole load). This file keeps only the
// request, the key and the record. Nothing here logs the key, the token or the file's text.
import { createHash, randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { inboundToken, readJson, sha256 } from '@/lib/auth';
import { pool, query, dbConfig } from '@/lib/db';
import { writeAudit } from '@/lib/dal';
import { ENTITIES } from '@/config/os.config';
import { parseSeedSql, seedCatalogue, runSeed, seedTestDeadlineMs, seedRoleReady, SeedRunError, SEED_ROLE, SEED_ROLE_MISSING_MESSAGE, MAX_SEED_BYTES } from '@/lib/seedSql.mjs';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
/** The request: the 10 MB file JSON-escaped (\n, \", \uXXXX roughly doubles a worst-case file) plus its envelope. */
const BODY_MAX = 3 * MAX_SEED_BYTES + 64 * 1024;
const KEY_RE = /^[A-Za-z0-9_-]{32,256}$/;
const MB = (n: number) => +(n / 1048576).toFixed(2);
const Body = z.object({ data: z.object({ sql: z.string(), key: z.string().max(512).optional(), file_name: z.string().max(500).optional() }) });

type Run = { id: string; key_id: string | null; armed_by: string | null; file_sha256: string | null; bytes: number | null; statements: number | null;
  skipped: number | null; rows: Record<string, number> | null; file_name: string | null };
type Q = { query: PoolClient['query'] };

const runId = () => `SR-${Date.now().toString(36).toUpperCase()}${randomBytes(3).toString('hex').toUpperCase()}`;

/** one seed_runs row (+ an audit_log row when the OS keeps one). Never fails the answer: a database not migrated to v5.1.2 has
 *  no seed_runs table — said in the log (without any file text), the caller still gets its status. */
async function record(run: Run, status: 'ok' | 'failed' | 'refused', error: string | null, errorStatement: number | null, client?: Q) {
  const sql = `INSERT INTO seed_runs (id, key_id, armed_by, file_sha256, bytes, statements, skipped, rows, status, error, error_statement, file_name)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`;
  const vals = [run.id, run.key_id, run.armed_by, run.file_sha256, run.bytes, run.statements, run.skipped, run.rows ? JSON.stringify(run.rows) : null, status,
    error ? error.slice(0, 2000) : null, errorStatement, run.file_name];
  const audit = () => writeAudit({ kind: 'flow', name: `seed load${run.armed_by ? ` (key of ${run.armed_by})` : ''}`.slice(0, 80) }, 'SEED_DATA', `seed ${status}`, 'seed_runs', run.id,
    { file: run.file_name ?? '', bytes: run.bytes ?? 0, statements: run.statements ?? 0, rows: run.rows ? Object.values(run.rows).reduce((a, b) => a + b, 0) : 0 }, client);
  if (client) { await client.query(sql, vals); await audit(); return; }   // inside the load transaction: commits with the rows
  try { await query(sql, vals); await audit(); }
  catch (e) { console.error(`api/seed: could not record run ${run.id} (${(e as { code?: string }).code ?? 'error'}) — run npm run db:migrate`); }
}
async function refuse(run: Run, status: number, error: string, extra: Record<string, unknown> = {}) {
  await record(run, 'refused', error, null);
  return Response.json({ ok: false, error, run_id: run.id, ...extra }, { status });
}

/** parseSeedSql's schema from the live catalogue + os.yaml's encrypted columns (lib/seedSql.mjs seedCatalogue, shared with db.mjs) */
const catalogue = () => seedCatalogue((text: string) => query(text), ENTITIES as unknown as Record<string, { encrypted?: string[] }>);

// src/proxy.ts does not run for this path (its matcher leaves api/seed out: the proxy would cut the body at 10 MB), so the two
// things it does for every other path are done here, the same way — change one, change both: a plain-http request to an https
// origin is answered 308 to its https address before anything else, and every answer carries HSTS when the origin is https.
const HSTS = 'max-age=63072000; includeSubDomains';
const httpsOrigin = () => (process.env.APP_ORIGIN || '').startsWith('https://');
const out = (res: Response) => { if (httpsOrigin()) res.headers.set('Strict-Transport-Security', HSTS); return res; };

export async function POST(req: Request) {
  if (httpsOrigin() && req.headers.get('x-forwarded-proto') === 'http') {
    const url = new URL(req.url); url.protocol = 'https:';
    return out(new Response(null, { status: 308, headers: { Location: url.toString() } }));
  }
  const startedAt = Date.now();   // the whole-load deadline counts from here: body, validation and load all fit under it (N4)
  try { return out(await load(req, startedAt)); }
  catch (e) {   // the database failed outside the load transaction (key lookup, catalogue, connect): nothing was loaded
    console.error(`api/seed: could not run (${(e as { code?: string }).code ?? 'error'})`);
    return out(Response.json({ ok: false, error: 'the seed load could not run — the database did not answer; nothing was loaded' }, { status: 500 }));
  }
}

async function load(req: Request, startedAt: number): Promise<Response> {
  if (!inboundToken(req)) return Response.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  const run: Run = { id: runId(), key_id: null, armed_by: null, file_sha256: null, bytes: null, statements: null, skipped: null, rows: null, file_name: null };
  if (Number(req.headers.get('content-length') || 0) > BODY_MAX) return refuse(run, 413, `the request is over ${MB(BODY_MAX)} MB — a seed file may be at most ${MB(MAX_SEED_BYTES)} MB`);
  const rd = await readJson(req, BODY_MAX);
  if (!rd.ok) {
    const s = rd.res.status;
    return refuse(run, s, s === 413 ? `the request is over ${MB(BODY_MAX)} MB — a seed file may be at most ${MB(MAX_SEED_BYTES)} MB` : s === 415 ? 'Content-Type must be application/json' : 'the body must be JSON');
  }
  const p = Body.safeParse(rd.body);
  if (!p.success) return refuse(run, 400, 'the body must be {"data": {"sql": "<the SQL file>", "key": "<seed key>", "file_name": "…"}}');
  const { sql, key = '' } = p.data.data;
  run.file_name = (p.data.data.file_name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200) || null;
  run.bytes = Buffer.byteLength(sql, 'utf8'); run.file_sha256 = createHash('sha256').update(sql, 'utf8').digest('hex');

  // the one-time key (hash lookup: the key itself is never stored, logged or echoed)
  const k = KEY_RE.test(key) ? (await query<{ id: string; armed_by: string; used: boolean; expired: boolean }>(
    'SELECT id, armed_by, used_at IS NOT NULL AS used, expires_at <= now() AS expired FROM seed_keys WHERE key_hash = $1', [sha256(key)]))[0] : undefined;
  if (k) { run.key_id = k.id; run.armed_by = k.armed_by; }
  if (!k || k.used || k.expired) {
    const why = !key ? 'no seed key was sent' : !k ? 'that seed key is not known' : k.used ? 'that seed key was already used' : 'that seed key has expired';
    return refuse(run, 403, `${why} — an administrator clicks "Allow a seed load" in Settings for a new one (valid 30 minutes, one load)`);
  }
  if (run.bytes > MAX_SEED_BYTES) return refuse(run, 413, `the file is ${MB(run.bytes)} MB — the limit is ${MB(MAX_SEED_BYTES)} MB per file`);
  if (dbConfig.schema !== 'public') return refuse(run, 422, `seed loads need this OS's tables in schema public (DB_SCHEMA is ${dbConfig.schema})`);

  // validate: nothing runs, and the key stays unused, unless the whole file is row CRUD on this OS's own tables
  const r = parseSeedSql(sql, await catalogue());
  run.statements = r.statements.length; run.skipped = r.skipped.length;
  if (!r.ok) {
    const first = r.problems.slice(0, 5).map((x) => `statement ${x.n}${x.line ? ` (line ${x.line})` : ''}: ${x.message}`).join(' · ');
    return refuse(run, 422, `${r.problems.length} problem(s), nothing was run — ${first}`.slice(0, 2000), { problems: r.problems.slice(0, 100) });
  }
  // fail closed: the statements run as the seed role (Postgres limits them to entity rows); no role → no load, the key stays unused
  if (!(await seedRoleReady((text: string) => query(text))))
    return refuse(run, 503, SEED_ROLE_MISSING_MESSAGE);
  // the first attempt that passes validation uses the key — atomically, before the load (two calls cannot both win)
  const claimed = await query('UPDATE seed_keys SET used_at = now() WHERE id = $1 AND used_at IS NULL AND expires_at > now() RETURNING id', [k.id]);
  if (!claimed.length) return refuse(run, 403, 'that seed key was used or expired a moment ago — ask an administrator for a new one');

  let client: PoolClient;
  try { client = await pool.connect(); }
  catch {   // the key is used (it passed validation) — the failure is recorded like any other
    await record(run, 'failed', 'the database did not accept a connection — nothing was loaded', null);
    return Response.json({ ok: false, error: 'the database did not accept a connection — nothing was loaded; ask an administrator for a new seed key', statement: null, run_id: run.id }, { status: 500 });
  }
  // the one transaction — lib/seedSql.mjs runSeed (shared with db.mjs): SESSION_SQL, lock / statement timeouts, the RLS context,
  // one extended-protocol query per statement, COPY rows as parameterized INSERTs, the whole-load deadline (SEED_DEADLINE_MS,
  // below the SEED_DATA flow's 300 s HTTP timeout); the 'ok' seed_runs + audit rows commit with the data
  let rows: Record<string, number>; let broken = false;
  try {
    rows = await runSeed(client, r.statements, {
      deadlineMs: seedTestDeadlineMs(process.env.SEED_DEADLINE_TEST_MS, process.env.NODE_ENV),   // tests only (never in production): may SHORTEN it, never lengthen
      startedAt,                                                        // …counted from the start of the request, not of the load
      role: SEED_ROLE,                                                  // always: checked above, never skipped here
      beforeCommit: async (counts: Record<string, number>) => { run.rows = counts; await record(run, 'ok', null, null, client); },
    });
  } catch (e) {
    const err = e instanceof SeedRunError ? e : new SeedRunError(String((e as Error)?.message ?? 'the load failed'));
    broken = err.broken; run.rows = null;
    console.error(`api/seed: run ${run.id} rolled back${err.statement ? ` at statement ${err.statement}` : ''} (${err.code ?? 'error'})`);   // never the message: it can quote the file
    const msg = err.message.slice(0, 1000);
    await record(run, 'failed', msg, err.statement);
    return Response.json({ ok: false, error: msg, statement: err.statement, line: err.line, code: err.code, run_id: run.id }, { status: 500 });
  } finally { client.release(broken); }
  return Response.json({ ok: true, run_id: run.id, statements: run.statements, skipped: run.skipped, rows,
    skipped_statements: r.skipped.slice(0, 100) });
}
