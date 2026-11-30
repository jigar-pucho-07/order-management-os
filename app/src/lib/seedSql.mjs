// src/lib/seedSql.mjs — the seed-SQL validator (v5.1.2, G4). Decides, BEFORE anything runs, whether an admin's SQL file is row
// CRUD against this OS's own tables: INSERT (incl. ON CONFLICT), UPDATE, DELETE, SELECT, `COPY t (cols) FROM stdin` data blocks
// and `setval` on the OS's own sequences. Harmless boilerplate (SET <setting>, BEGIN/COMMIT, the pg_dump preamble
// `SELECT pg_catalog.set_config('search_path', '', false)`, pg_dump's `\restrict` lines) is skipped and listed. Everything else is
// refused with its statement number. Pure JS, no dependencies: the /api/seed route and `node scripts/db.mjs seed-sql` share it.
//
// How it stays strict (a hand-written lexer that splits exactly where PostgreSQL does, then a whitelist over every token):
//  · lexer — '…' (standard_conforming_strings ON), E'…', B'…', X'…', N'…', U&'…', $tag$…$tag$, "quoted" identifiers (63-byte
//    truncation like PG), nested /* */ and -- comments, PG operator rules. Unterminated string/comment, $1 parameters, U&"…",
//    a stray backslash → refused. A statement's `sql` is the exact source slice, never re-assembled text.
//  · every relation position (FROM, JOIN, a FROM-list comma, USING, UPDATE, INSERT INTO, DELETE FROM, COPY) must name a table of
//    `schema` (bare or `public.`) or a top-level CTE; other schemas, catalogue tables, table functions, LATERAL → refused.
//  · every `name(` is a function and must be in FUNCTION_ALLOWLIST (bare or `pg_catalog.`); casts (`::`, CAST … AS, typed
//    literals) only to TYPE_ALLOWLIST; operators only from OPERATOR_ALLOWLIST (no OPERATOR(), no =>).
//  · every other word is a keyword of the CRUD grammar below, a known column (of a table the statement names), a table / alias /
//    label the statement itself defines, or it is refused by name. PG reserved words outside that grammar (TABLE, COLLATE,
//    LATERAL, current_user, …) are refused. `x.y` needs y to be a column of x (attribute-notation function calls are refused).
//  · writes (INSERT column list, UPDATE SET, ON CONFLICT DO UPDATE SET, COPY columns) are checked per target table: unknown
//    column, `encrypted:` column or its `_bidx` blind index → refused; an INSERT with no column list into a table that has
//    encrypted or refused columns → refused (name the columns). REFUSED_TABLES are refused in any position; READ_ONLY_TABLES
//    (users, app_roles, files, jobs) are never a write target (INSERT / UPDATE / DELETE / COPY, incl. CTEs and ON CONFLICT); REFUSED_COLUMNS are refused
//    wherever they are named; a statement that reads `users` may not use `*` or a whole-row `users` reference.
//  · whole rows (fix round 5): an alias of a read-only table or a table with encrypted columns may not be a column name of
//    this OS (nor its bare name, without an alias), and takes no column-alias list; a join alias `( a JOIN b ) j` is never a
//    whole row (`j`, `j.*`); an SQL keyword is never an alias; `t *` is refused.
//  · names it defines are accepted back only where PG resolves them: an implicit alias only after a FROM item or a select-list
//    / RETURNING expression; a select-list label only in ORDER BY / GROUP BY (or as an output column of its subquery / CTE);
//    `alias.c` only when c is a column that FROM item really has.
//  · `SELECT … INTO`, WITH anywhere but the start, data-modifying CTE targets are checked like any write.
//
// The loader (Task 3) MUST: refuse the whole file unless `ok`; run SESSION_SQL first inside its one transaction (the lexer
// assumes standard_conforming_strings = on and resolves bare names in `public`); send each statement's `sql` as ONE query on
// the extended protocol (pg: `client.query({ text: s.sql, values: [] , queryMode: 'extended' })` or with a `name`) so a
// statement can never carry a second one; apply `copy` statements as parameterized INSERTs of `rows` into `columns`; never run
// `skipped`. Postgres roles / RLS of the app connection still apply. runSeed() (end of this file) is that loader — both callers
// use it, with seedCatalogue() for the schema (v5.1.2 Task 3 fix round 1: one implementation, plus lock / statement timeouts and
// a deadline for the whole load, SEED_DEADLINE_MS).
//
// The `schema` argument: { tables: { <table>: { columns: [...], encrypted: [...] } }, sequences: [...] } — names in lower case as
// Postgres stores them; `columns` = EVERY physical column (incl. `_seq` and `<col>_bidx`); `encrypted` = the os.yaml
// `encrypted:` column names lower-cased. seedSchema() builds it from the live catalogue + ENTITIES (see its comment).

/** @typedef {{ columns: string[], encrypted: string[] }} SeedTable */
/** @typedef {{ tables: Record<string, SeedTable>, sequences: string[] }} SeedSchema */
/** @typedef {{ n: number, line: number, kind: 'insert'|'update'|'delete'|'select'|'copy'|'setval', table: string|null, sql: string,
 *    columns?: string[], rows?: (string|null)[][], sequence?: string }} SeedStatement */
/** @typedef {{ ok: boolean, statements: SeedStatement[], skipped: { n: number, line: number, text: string }[],
 *    problems: { n: number, line: number, message: string }[] }} SeedParseResult */

export const MAX_SEED_BYTES = 10 * 1024 * 1024;   // owner: 10 MB per file
/** One statement may hold this many tokens (~ thousands of VALUES rows); a larger one is refused — split it or use COPY. Bounds
 *  the validator's memory/CPU on the server (a single 10 MB VALUES list would be ~2.6 M tokens, ~1 GB). */
export const MAX_STATEMENT_TOKENS = 250000;
/** Parentheses may nest this deep in one statement (a seed never needs more; deeper is refused before PG's stack limit). */
export const MAX_PAREN_DEPTH = 100;

/** Kernel / security tables a seed file may not name in ANY position (read or write). app_settings holds the inbound token
 *  and webhook URLs (a seed could exfiltrate or redirect them) — added by the builder (v5.1.2 Task 2, see report). */
export const REFUSED_TABLES = ['sessions', 'otp_codes', 'signin_attempts', 'seed_runs', 'seed_keys', 'audit_log', 'app_settings'];
/** Kernel tables a seed file may READ (named columns) but never write — no INSERT / UPDATE / DELETE / COPY in any form (ONLY,
 *  CTE, ON CONFLICT; TRUNCATE / MERGE are refused as statements anyway). A seed loads BUSINESS rows; these are managed by the
 *  app (controller rulings, v5.1.2 Task 2 review rounds 1 and 3):
 *    users      accounts — Users & roles (argon2id hashing, roles, sessions); a seed must not create accounts or change
 *               role / is_active / email (reads of users also may not use `*` or a whole-row reference: password columns)
 *    app_roles  roles — Users & roles; a seed could otherwise give a role every page
 *    files      file records — the upload path (bytes, size cap, links to records)
 *    jobs       queued flow jobs — the flow runner
 *  Fixed here: the `schema` argument / seedSchema / ENTITIES cannot make one of them writable. */
export const READ_ONLY_TABLES = ['users', 'app_roles', 'files', 'jobs'];
const READ_ONLY_WHY = { users: 'accounts are managed in Users & roles', app_roles: 'roles are managed in Users & roles',
  files: 'file records are managed by the app (uploads)', jobs: 'queued jobs are managed by the app (flow runner)' };
/** Columns a seed file may not name anywhere (sign-in security: the password hash and the forced-change flags). */
export const REFUSED_COLUMNS = { users: ['password_hash', 'must_setup', 'must_change_password', 'must_change_email'] };

/** Functions a seed statement may call (bare or pg_catalog.-qualified). Everything else — pg_read_file, lo_*, dblink,
 *  set_config, current_setting, pg_sleep, nextval, … — is refused. */
export const FUNCTION_ALLOWLIST = [
  'now', 'current_date', 'current_time', 'current_timestamp', 'localtime', 'localtimestamp', 'clock_timestamp', 'statement_timestamp',
  'transaction_timestamp', 'gen_random_uuid', 'coalesce', 'nullif', 'greatest', 'least', 'cast',
  'lower', 'upper', 'initcap', 'trim', 'ltrim', 'rtrim', 'btrim', 'concat', 'concat_ws', 'length', 'char_length', 'substring', 'substr',
  'replace', 'left', 'right', 'lpad', 'rpad', 'split_part', 'position', 'strpos',
  'to_char', 'to_date', 'to_timestamp', 'to_number', 'date_trunc', 'date_part', 'extract', 'make_date',
  'round', 'trunc', 'abs', 'ceil', 'ceiling', 'floor', 'mod', 'count', 'sum', 'min', 'max', 'avg',
  'jsonb_build_object', 'json_build_object', 'jsonb_build_array', 'json_build_array',
];
/** Plain types a value may be cast to (`::t`, CAST(x AS t), t '…'). Also: double precision, character varying, timestamp/time
 *  [with|without time zone], an optional (n[,m]) and [] suffix. regclass / regproc / xml / … are refused. */
export const TYPE_ALLOWLIST = ['text', 'varchar', 'char', 'character', 'bpchar', 'int', 'integer', 'int2', 'int4', 'int8', 'smallint', 'bigint',
  'numeric', 'decimal', 'dec', 'real', 'float', 'float4', 'float8', 'double precision', 'boolean', 'bool', 'date', 'time', 'timestamp',
  'timestamptz', 'timetz', 'interval', 'json', 'jsonb', 'uuid', 'bytea'];
export const OPERATOR_ALLOWLIST = ['=', '<>', '!=', '<', '>', '<=', '>=', '+', '-', '*', '/', '%', '^', '||', '->', '->>', '#>', '#>>', '@>', '<@',
  '~~', '!~~', '~~*', '!~~*'];
/** Run these first, inside the load transaction, so Postgres reads the file exactly as this validator did. */
export const SESSION_SQL = ['SET LOCAL standard_conforming_strings = on', 'SET LOCAL search_path = public'];

const FUNCS = new Set(FUNCTION_ALLOWLIST), OPS = new Set(OPERATOR_ALLOWLIST);
const REFUSED_T = new Set(REFUSED_TABLES), READ_ONLY_T = new Set(READ_ONLY_TABLES);
const readOnlyMsg = (t) => `table ${t} is read-only for a seed file — ${READ_ONLY_WHY[t] || 'it is managed by the app'} (no INSERT, UPDATE, DELETE or COPY)`;
const REFUSED_C = new Map(Object.entries(REFUSED_COLUMNS).flatMap(([t, cs]) => cs.map((c) => [c, t])));
const W = (s) => new Set(s.split(/\s+/).filter(Boolean));
// The CRUD grammar's keywords (unquoted). A keyword is never taken as a name.
const KW = W(`select from where and or not in is null true false unknown as on using join inner left right full outer cross natural
  group by having order asc desc nulls first last limit offset fetch next row rows only ties distinct all any some exists union intersect
  except case when then else end between symmetric asymmetric like ilike escape isnull notnull insert into values default update set
  delete returning conflict do nothing constraint with recursive materialized at time zone for share nowait skip locked key no of both
  leading trailing array current_date current_time current_timestamp localtime localtimestamp overriding`);
// Keywords that may be followed by "(" without being a function call.
const STRUCT_PAREN = W(`in exists any some all array row values as materialized join from using on where and or not select set by when
  then else case distinct returning conflict between like ilike having limit offset union intersect except escape only first next for
  is do`);
// PostgreSQL reserved words (incl. "reserved, can be function or type"); outside KW they are refused.
const PG_RESERVED = W(`all analyse analyze and any array as asc asymmetric authorization binary both case cast check collate collation column
  concurrently constraint create cross current_catalog current_date current_role current_schema current_time current_timestamp
  current_user default deferrable desc distinct do else end except false fetch for foreign freeze from full grant group having ilike in
  initially inner intersect into is isnull join lateral leading left like limit localtime localtimestamp natural not notnull null offset
  on only or order outer overlaps placing primary references returning right select session_user similar some symmetric system_user
  table tablesample then to trailing true union unique user using variadic verbose when where window with`);
const EXPR_END_KW = W('end null true false current_date current_time current_timestamp localtime localtimestamp');
const FROM_END_KW = W('where group having order limit offset fetch for union intersect except returning window select set');
const EXPR_FROM_FUNCS = W('extract substring trim position');
// the clause a keyword opens at its own parenthesis level (labels without AS are only taken in 'select': select list / RETURNING)
const CLAUSE_KW = new Map([['select', 'select'], ['returning', 'select'], ['where', 'where'], ['group', 'group'], ['having', 'having'],
  ['order', 'order'], ['limit', 'limit'], ['offset', 'limit'], ['fetch', 'limit'], ['for', 'for'], ['set', 'set'], ['values', 'values'],
  ['on', 'on'], ['conflict', 'conflict'], ['do', 'do'], ['union', null], ['intersect', null], ['except', null], ['using', 'from'], ['into', 'into']]);
const DATE_FIELDS = W(`year month day hour minute second epoch dow doy isodow isoyear week quarter decade century millennium milliseconds
  microseconds timezone timezone_hour timezone_minute julian`);
const SIMPLE_TYPES = new Set(TYPE_ALLOWLIST.filter((t) => !t.includes(' ')));

// ----------------------------------------------------------------------------- lexer
class SqlError extends Error { constructor(msg, pos) { super(msg); this.pos = pos; } }
const isIdStart = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_' || c >= '\u0080';
const isIdCont = (c) => isIdStart(c) || (c >= '0' && c <= '9') || c === '$';
const isDigit = (c) => c >= '0' && c <= '9';
const OPCH = '+-*/<>=~!@#%^&|`?';
// sticky (y): matched in place at lastIndex — no per-token slice of the source
const HI = String.fromCharCode(0x80) + '-' + String.fromCharCode(0xffff);   // any non-ASCII character (PG: identifier / dollar-tag letter)
const DOLLAR_RE = new RegExp(`\\$([A-Za-z_${HI}][A-Za-z0-9_${HI}]*)?\\$`, 'y');
const NUMBER_RE = /0[xX](_?[0-9A-Fa-f])+|0[oO](_?[0-7])+|0[bB](_?[01])+|(\d(_?\d)*(\.(\d(_?\d)*)?)?|\.\d(_?\d)*)([eE][-+]?\d(_?\d)*)?/y;
const lowerAscii = (s) => s.replace(/[A-Z]+/g, (m) => m.toLowerCase());
function utf8Len(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1; else if (c < 0x800) n += 2; else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; } else n += 3;
  }
  return n;
}
function truncIdent(s) {   // NAMEDATALEN-1 = 63 bytes, cut on a character boundary (PG truncates longer identifiers)
  if (s.length <= 15 || utf8Len(s) <= 63) return s;
  let out = ''; for (const ch of s) { if (utf8Len(out + ch) > 63) break; out += ch; } return out;
}

function lexer(src) {
  let pos = 0;
  const L = src.length;
  function skipSpaceAndComments() {
    for (;;) {
      const c = src[pos];
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v') { pos++; continue; }
      if (c === '-' && src[pos + 1] === '-') { while (pos < L && src[pos] !== '\n' && src[pos] !== '\r') pos++; continue; }
      if (c === '/' && src[pos + 1] === '*') {
        const start = pos; let depth = 0;
        while (pos < L) {
          if (src[pos] === '/' && src[pos + 1] === '*') { depth++; pos += 2; }
          else if (src[pos] === '*' && src[pos + 1] === '/') { depth--; pos += 2; if (depth === 0) break; }
          else pos++;
        }
        if (depth !== 0) throw new SqlError('unterminated /* comment', start);
        continue;
      }
      return;
    }
  }
  function quoted(start, from, backslash) {   // '…' with '' (and \x when backslash) — returns [endPos, value]
    let p = from, v = '';
    for (;;) {
      if (p >= L) throw new SqlError('unterminated quoted string', start);
      const c = src[p];
      if (backslash && c === '\\') { v += src[p + 1] ?? ''; p += 2; continue; }
      if (c === "'") { if (src[p + 1] === "'") { v += "'"; p += 2; continue; } return [p + 1, v]; }
      v += c; p++;
    }
  }
  /** next token, or null at end. atStart: no token yet in this statement (a psql meta-command line is possible). */
  function next(atStart) {
    skipSpaceAndComments();
    if (pos >= L) return null;
    const s = pos, c = src[pos], c1 = src[pos + 1];
    if (c === "'") { const [e, v] = quoted(s, pos + 1, false); pos = e; return { t: 'str', p: '', v, s, e }; }
    if ((c === 'e' || c === 'E') && c1 === "'") { const [e, v] = quoted(s, pos + 2, true); pos = e; return { t: 'str', p: 'e', v, s, e }; }
    if ('bBxXnN'.includes(c) && c1 === "'") { const [e, v] = quoted(s, pos + 2, false); pos = e; return { t: 'str', p: c.toLowerCase(), v, s, e }; }
    if ((c === 'u' || c === 'U') && c1 === '&') {
      if (src[pos + 2] === "'") { const [e, v] = quoted(s, pos + 3, false); pos = e; return { t: 'str', p: 'u&', v, s, e }; }
      if (src[pos + 2] === '"') throw new SqlError('U&"…" identifiers are not accepted — write the name plainly', s);
    }
    if (c === '"') {
      let p = pos + 1, v = '';
      for (;;) {
        if (p >= L) throw new SqlError('unterminated quoted identifier', s);
        if (src[p] === '"') { if (src[p + 1] === '"') { v += '"'; p += 2; continue; } break; }
        v += src[p++];
      }
      if (!v) throw new SqlError('zero-length quoted identifier', s);
      pos = p + 1; return { t: 'word', q: true, v: truncIdent(v), s, e: pos };
    }
    if (c === '$') {
      DOLLAR_RE.lastIndex = pos; const m = DOLLAR_RE.exec(src);
      if (m) {
        const tag = m[0], close = src.indexOf(tag, pos + tag.length);
        if (close < 0) throw new SqlError(`unterminated dollar-quoted string ${tag}`, s);
        const v = src.slice(pos + tag.length, close); pos = close + tag.length; return { t: 'str', p: '$', v, s, e: pos };
      }
      if (isDigit(c1)) throw new SqlError('parameters ($1, $2, …) are not accepted — write the values in the file', s);
      throw new SqlError('unexpected "$"', s);
    }
    if (isDigit(c) || (c === '.' && isDigit(c1))) {
      NUMBER_RE.lastIndex = pos; const m = NUMBER_RE.exec(src);
      pos += m[0].length;
      if (pos < L && isIdCont(src[pos])) throw new SqlError(`trailing junk after number ${src.slice(s, pos + 1)}`, s);
      return { t: 'num', v: src.slice(s, pos), s, e: pos };
    }
    if (isIdStart(c)) {
      let p = pos + 1; while (p < L && isIdCont(src[p])) p++;
      const raw = src.slice(pos, p); pos = p; return { t: 'word', q: false, v: truncIdent(lowerAscii(raw)), s, e: p };
    }
    if (c === ':') {
      if (c1 === ':') { pos += 2; return { t: 'punct', v: '::', s, e: pos }; }
      if (c1 === '=') throw new SqlError('":=" is not accepted', s);
      pos++; return { t: 'punct', v: ':', s, e: pos };
    }
    if ('(),;[].'.includes(c)) { pos++; return { t: 'punct', v: c, s, e: pos }; }
    if (OPCH.includes(c)) {
      let p = pos;
      while (p < L && OPCH.includes(src[p]) && !(src[p] === '-' && src[p + 1] === '-') && !(src[p] === '/' && src[p + 1] === '*')) p++;
      let op = src.slice(pos, p);
      if (op.length > 1 && !/[~!@#%^&|`?]/.test(op)) while (op.length > 1 && (op.endsWith('+') || op.endsWith('-'))) op = op.slice(0, -1);
      pos += op.length; return { t: 'op', v: op, s, e: pos };
    }
    if (c === '\\' && atStart) {
      let p = pos; while (p < L && src[p] !== '\n' && src[p] !== '\r') p++;
      const v = src.slice(pos, p); pos = p; return { t: 'meta', v, s, e: p };
    }
    throw new SqlError(`unexpected character ${JSON.stringify(c)}`, s);
  }
  return { next, get pos() { return pos; }, set pos(v) { pos = v; } };
}

// ----------------------------------------------------------------------------- COPY text-format data
const UTF8_ENC = new TextEncoder();
const COPY_SIMPLE = { b: 8, f: 12, n: 10, r: 13, t: 9, v: 11 };
function decodeCopyField(f, lineNo) {
  if (f === '\\N') return null;
  if (!f.includes('\\')) return f;
  const bytes = [];
  const push = (s) => { for (const b of UTF8_ENC.encode(s)) bytes.push(b); };
  for (let i = 0; i < f.length; i++) {
    const c = f[i];
    if (c !== '\\') { let j = i; while (j < f.length && f[j] !== '\\') j++; push(f.slice(i, j)); i = j - 1; continue; }
    const d = f[i + 1];
    if (d === undefined) throw new SqlError(`COPY data line ${lineNo}: a field ends in a lone backslash`);
    if (Object.hasOwn(COPY_SIMPLE, d)) { bytes.push(COPY_SIMPLE[d]); i++; continue; }
    if (d >= '0' && d <= '7') { const m = /^[0-7]{1,3}/.exec(f.slice(i + 1)); bytes.push(parseInt(m[0], 8) & 0xff); i += m[0].length; continue; }
    if (d === 'x' && /[0-9A-Fa-f]/.test(f[i + 2] || '')) { const m = /^[0-9A-Fa-f]{1,2}/.exec(f.slice(i + 2)); bytes.push(parseInt(m[0], 16)); i += 1 + m[0].length; continue; }
    push(d); i++;
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes)); }
  catch { throw new SqlError(`COPY data line ${lineNo}: escaped bytes are not valid UTF-8`); }
}

// ----------------------------------------------------------------------------- helpers over a statement's tokens
const isW = (t, v) => !!t && t.t === 'word' && !t.q && (v === undefined || t.v === v);
const isP = (t, v) => !!t && t.t === 'punct' && t.v === v;
const isName = (t) => !!t && t.t === 'word';
const show = (t) => (t.q ? `"${t.v}"` : t.v);

/** a plain type at T[i] → index after it, or -1 */
function parseType(T, i) {
  const w = (k) => (isW(T[k]) ? T[k].v : null);
  let k = i; const a = w(k);
  if (!a) return -1;
  if (a === 'double') { if (w(k + 1) !== 'precision') return -1; k += 2; }
  else if (a === 'character' || a === 'char') { k++; if (w(k) === 'varying') k++; }
  else if (a === 'timestamp' || a === 'time') {
    k = mods(T, k + 1); if (k < 0) return -1;
    if ((w(k) === 'with' || w(k) === 'without') && w(k + 1) === 'time' && w(k + 2) === 'zone') k += 3;
    return arr(T, k);
  } else if (SIMPLE_TYPES.has(a)) k++;
  else return -1;
  k = mods(T, k); return k < 0 ? -1 : arr(T, k);
}
function mods(T, k) {
  if (!isP(T[k], '(')) return k;
  if (T[k + 1]?.t !== 'num') return -1;
  if (isP(T[k + 2], ')')) return k + 3;
  if (isP(T[k + 2], ',') && T[k + 3]?.t === 'num' && isP(T[k + 4], ')')) return k + 5;
  return -1;
}
function arr(T, k) {
  while (isP(T[k], '[')) { if (isP(T[k + 1], ']')) k += 2; else if (T[k + 1]?.t === 'num' && isP(T[k + 2], ']')) k += 3; else return -1; }
  return k;
}
/** "public.x" / "x" / '"public"."X"' (a setval argument) → bare name in PG case, or null if another schema / malformed */
function parseQualifiedString(s) {
  const parts = []; let i = 0;
  while (i < s.length) {
    if (s[i] === '"') { let j = i + 1, v = ''; for (;;) { if (j >= s.length) return null; if (s[j] === '"') { if (s[j + 1] === '"') { v += '"'; j += 2; continue; } break; } v += s[j++]; } parts.push(v); i = j + 1; }
    else { let j = i; while (j < s.length && s[j] !== '.') j++; const v = s.slice(i, j).trim(); if (!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(v)) return null; parts.push(lowerAscii(v)); i = j; }
    if (i < s.length) { if (s[i] !== '.') return null; i++; }
  }
  if (parts.length === 2 && parts[0] === 'public') return parts[1];
  return parts.length === 1 ? parts[0] : null;
}

// ----------------------------------------------------------------------------- statement analysis
const SCHEMA_COLS = new WeakMap();
/** every column name of every table in `schema` (cached per parse: parseSeedSql passes one fresh schema object) */
function schemaColumns(schema) {
  let s = SCHEMA_COLS.get(schema);
  if (!s) { s = new Set(Object.values(schema.tables).flatMap((tb) => tb?.columns || [])); SCHEMA_COLS.set(schema, s); }
  return s;
}
function analyzeDml(T, schema, problems) {
  const say = (m) => { if (!problems.includes(m)) problems.push(m); };
  const tables = schema.tables, allCols = schemaColumns(schema);
  const N = T.length;
  // depth per token: "(" and ")" carry the outer level
  const depth = new Array(N); { let d = 0; for (let i = 0; i < N; i++) { if (isP(T[i], '(')) { depth[i] = d++; if (d > MAX_PAREN_DEPTH) { say(`parentheses nest deeper than ${MAX_PAREN_DEPTH} levels`); return null; } } else if (isP(T[i], ')')) { d--; depth[i] = d; if (d < 0) { say('unbalanced parentheses'); return null; } } else depth[i] = d; } if (d !== 0) { say('unbalanced parentheses'); return null; } }
  { let b = 0; for (const t of T) { if (isP(t, '[')) b++; else if (isP(t, ']')) b--; else if (isP(t, ':') && b <= 0) { say('":" is only accepted inside [ ]'); } if (b < 0) break; } if (b !== 0) say('unbalanced [ ]'); }

  const role = new Array(N).fill(null);
  const ctes = new Map();             // cte name → {own: labels, end: index of its closing ")"}
  let recursive = false;
  // Names the statement defines — each kind is accepted back only where PostgreSQL would resolve it:
  const aliases = new Set();          // FROM-item / target aliases (whole-row references, qualifiers)
  const derived = new Set();          // output columns of a subquery or CTE body, CTE / alias column lists
  const outLabels = new Set();        // other select-list / RETURNING labels — referable only in ORDER BY / GROUP BY
  const aliasOf = new Map();          // alias → [table names] (known tables only)
  const cteOpen = new Set();          // index of each CTE body's "("
  const closedKind = new Map();       // index of a ")" → kind of the frame it closed
  const closedFrame = new Map();      // index of a ")" → the frame it closed (its output columns)
  const aliasCols = new Map();        // alias → {outs, star}: the columns "alias.c" may name (subquery / CTE / column-alias list)
  const cteCols = new Map();          // cte name → {outs, star}
  const cteAt = new Map();            // index of a CTE body's "(" → cte name
  const donClose = new Set();         // index of the ")" that closes a DISTINCT ON ( … ) list — the first select item follows it
  const joinAliases = new Set();      // aliases of a parenthesized join "( a JOIN b ) j" — never a whole row (fix round 5)
  const relRefs = [];                 // {i, table|null(cte), name}
  const writes = [];                  // {kind, table, cols: [{v,i}]|null, at, d}
  const refs = [];                    // {i, chain}
  let main = 0;

  // WITH header (top level only)
  if (isW(T[0], 'with')) {
    role[0] = 'kw'; let i = 1;
    if (isW(T[i], 'recursive')) { role[i++] = 'kw'; recursive = true; }
    for (;;) {
      if (!isName(T[i])) { say('cannot read the WITH clause'); return null; }
      const name = T[i].v;
      // (v5.1.2 Task 2 fix round 4) kernel names too, even when `schema` lacks them: PG would resolve a write to the real table
      if (tables[name] || REFUSED_T.has(name) || READ_ONLY_T.has(name)) { say(`a WITH name may not reuse the table name ${name}`); return null; }
      role[i++] = 'cte'; const own = new Set();
      if (isP(T[i], '(')) { i++; while (isName(T[i])) { role[i] = 'def'; own.add(T[i].v); derived.add(T[i].v); i++; if (isP(T[i], ',')) i++; else break; } if (!isP(T[i], ')')) { say('cannot read the WITH clause'); return null; } i++; }
      if (!isW(T[i], 'as')) { say('cannot read the WITH clause'); return null; }
      role[i++] = 'kw';
      if (isW(T[i], 'not')) role[i++] = 'kw';
      if (isW(T[i], 'materialized')) role[i++] = 'kw';
      if (!isP(T[i], '(')) { say('cannot read the WITH clause'); return null; }
      cteOpen.add(i); cteAt.set(i, name);
      let k = i + 1; while (k < N && !(isP(T[k], ')') && depth[k] === depth[i])) k++;
      ctes.set(name, { own, end: k });
      i = k + 1;
      if (isP(T[i], ',')) { i++; continue; }
      break;
    }
    main = i;
  }
  const head = T[main];
  if (!isW(head) || !['select', 'insert', 'update', 'delete'].includes(head.v)) { say(`after WITH only SELECT, INSERT, UPDATE or DELETE is accepted`); return null; }

  // forward pass: give every token a role
  const frames = [{ kind: 'top', fn: null, from: false, open: -1, clause: null, outs: new Set(), star: false }];
  const top = () => frames[frames.length - 1];
  let expectRel = false, pendingWrite = null; const lastInsertAt = new Map();   // depth → insert write
  const prevEndsExpr = (i) => {
    const p = T[i - 1]; if (!p) return false;
    if (isP(p, ')') && donClose.has(i - 1)) return false;   // DISTINCT ON ( … ) x: x is the first select item, not a label
    if (p.t === 'str' || p.t === 'num' || isP(p, ')') || isP(p, ']')) return true;
    if (p.t === 'word') return role[i - 1] === 'ref' || role[i - 1] === 'type' || role[i - 1] === 'def' || (role[i - 1] === 'kw' && EXPR_END_KW.has(p.v));
    return false;
  };
  /** a FROM-item alias at k, plus an optional "(c1, c2)" column-alias list → index after */
  const markAlias = (k, cols = null) => {   // cols: {outs, star} of the FROM item (subquery frame / CTE), if known
    const a = T[k].v; role[k] = 'def'; aliases.add(a); k++;
    if (KW.has(a)) say(kwAliasMsg(a));   // fix round 5: a keyword is never checked as a reference, so it may not name a row
    if (cols) aliasCols.set(a, cols);
    if (isP(T[k], '(')) {
      let j = k + 1; const list = new Set();
      while (isName(T[j])) { role[j] = 'def'; derived.add(T[j].v); list.add(T[j].v); j++; if (isP(T[j], ',')) j++; else break; }
      if (isP(T[j], ')')) { for (let x = k; x <= j; x++) role[x] = role[x] || 'p'; aliasCols.set(a, { outs: new Set([...list, ...(cols ? cols.outs : [])]), star: !!cols?.star }); return j + 1; }
    }
    return k;
  };
  /** a select-list / RETURNING label at k: an output column of a subquery or CTE body, else only for ORDER BY / GROUP BY */
  const markLabel = (k) => { role[k] = 'def'; top().outs.add(T[k].v); (top().kind === 'subq' || top().kind === 'cte' ? derived : outLabels).add(T[k].v); };
  const afterFromItemParen = (i) => isP(T[i - 1], ')') && ['subq', 'join'].includes(closedKind.get(i - 1));
  const itemCols = (i) => { const fr = closedFrame.get(i - 1); return fr && fr.kind === 'subq' ? { outs: fr.outs, star: fr.star } : null; };
  /** the alias at k of the subquery / nested join whose ")" is at i - 1 (v5.1.2 Task 2 fix round 5: a join alias is never a
   *  whole row — it would hold every column of every table inside, users included — and takes no column-alias list) */
  const fromParenAlias = (k, i) => {
    if (closedKind.get(i - 1) === 'join') {
      joinAliases.add(T[k].v);
      if (isP(T[k + 1], '(')) say(`a column-alias list on a join (${T[k].v}(…)) is not accepted — it renames the columns inside; select the columns by name`);
    }
    return markAlias(k, itemCols(i));
  };
  // a whole select item (between SELECT / "," and "," / FROM / ")" / end) names its output column after itself
  /** T[k] is the token before a select-list / RETURNING item: SELECT, DISTINCT, ALL, RETURNING, ",", or the ")" of DISTINCT ON ( … ) */
  const itemStart = (k) => { const p = T[k]; return isW(p, 'select') || isW(p, 'distinct') || isW(p, 'all') || isW(p, 'returning') || isP(p, ',') || (isP(p, ')') && donClose.has(k)); };
  const isWholeItem = (i, j) => { const n = T[j + 1]; return itemStart(i - 1) && (!n || isP(n, ',') || isP(n, ')') || isW(n, 'from') || isW(n, 'returning')); };
  const chainEnd = (i) => { let j = i; while (isP(T[j + 1], '.') && (isName(T[j + 2]) || (T[j + 2]?.t === 'op' && T[j + 2].v === '*'))) j += 2; return j; };
  const chainOf = (i, j) => { const c = []; for (let k = i; k <= j; k += 2) c.push(T[k]); return c; };
  /** a relation reference at i (chain) + optional alias → index of the last consumed token */
  const relation = (i, insertTarget = false) => {
    const j = chainEnd(i); const chain = chainOf(i, j);
    for (let k = i; k <= j; k++) role[k] = 'rel';
    let name = null, table = null;
    if (chain.length === 1) name = chain[0].v;
    else if (chain.length === 2 && chain[0].v === 'public' && isName(chain[1])) name = chain[1].v;
    else { say(`${chain.map(show).join('.')} — only this OS's own tables (schema public) may be named`); }
    if (name !== null) {
      if (REFUSED_T.has(name)) say(`table ${name} is a kernel security table — a seed file may not touch it`);
      // a non-recursive CTE is visible only AFTER its own body: inside it (or in an earlier CTE) the name is a real relation
      else if (chain.length === 1 && ctes.has(name) && (recursive || i > ctes.get(name).end)) {
        table = null;   // PG resolves an INSERT / UPDATE / DELETE target to a table, never to a CTE (fix round 4)
        if (pendingWrite) say(`${name} is a WITH name — INSERT, UPDATE and DELETE must name one of this OS's tables`);
      }
      else if (chain.length === 1 && !chain[0].q && (PG_RESERVED.has(name) || KW.has(name))) say(`"${name}" is not accepted here (only plain row CRUD syntax is)`);
      else if (tables[name]) table = name;
      else say(`unknown table ${show(chain[chain.length - 1])} — a seed file may only name this OS's own tables`);
    }
    relRefs.push({ i, table, name });
    const isWrite = insertTarget || !!pendingWrite;
    if (pendingWrite) { const w = { kind: pendingWrite.kind, table, cols: null, at: pendingWrite.at, d: depth[pendingWrite.at] }; writes.push(w); pendingWrite = null; }
    if (isP(T[j + 1], '(')) { if (!insertTarget) say(`${chain.map(show).join('.')}(…) — table functions are not accepted`); return j; }
    // (v5.1.2 Task 2 fix round 5) "t *" (inheritance): PG takes an alias after the "*" — refused outright
    if (T[j + 1]?.t === 'op' && T[j + 1].v === '*') { role[j + 1] = 'p'; say(`${chain.map(show).join('.')} * is not accepted — name the table without "*"`); return j + 1; }
    // (fix round 5) a protected table (read-only, or with encrypted columns): PG reads a bare name as a column of ANY table in
    // scope first and only then as a whole-row reference, so the name that stands for its row may not be a column name of this OS
    // (`stage::text FROM users stage` would pass for enquiries.stage), and a column-alias list could rename password_hash
    const guarded = !!table && (READ_ONLY_T.has(table) || (tables[table].encrypted || []).length > 0);
    let k = j + 1;
    // (fix round 5) PG takes an unreserved keyword right after a table as its alias (`FROM users first`); this lexer reads it as a
    // keyword and never checks it as a reference — refused (UPDATE t SET and the INSERT target excepted: SET / VALUES follow there)
    if (!insertTarget && isW(T[k]) && KW.has(T[k].v) && !PG_RESERVED.has(T[k].v) && T[k].v !== 'set') say(kwAliasMsg(T[k].v));
    const hasAs = isW(T[k], 'as'); if (hasAs) { role[k] = 'kw'; k++; }
    if (isName(T[k]) && (hasAs || T[k].q || !KW.has(T[k].v)) && !isP(T[k + 1], '.') && !(isP(T[k + 1], '(') && !hasAs)) {
      if (!T[k].q && PG_RESERVED.has(T[k].v) && !hasAs) { if (guarded && !isWrite && allCols.has(name)) say(needsAliasMsg(table)); return j; }
      if (guarded && allCols.has(T[k].v)) say(`alias ${T[k].v} of table ${table} is also a column name in this OS — pick another alias (a bare ${T[k].v} could pass for that column while PG reads the whole ${table} row)`);
      if (table) { const a = aliasOf.get(T[k].v) || []; a.push(table); aliasOf.set(T[k].v, a); }
      if (insertTarget) { role[k] = 'def'; aliases.add(T[k].v); if (KW.has(T[k].v)) say(kwAliasMsg(T[k].v)); return k; }
      if (guarded && isP(T[k + 1], '(')) say(`a column-alias list on table ${table} (${T[k].v}(…)) is not accepted — it renames the table's columns; select the columns by name`);
      return markAlias(k, !table && name !== null ? (cteCols.get(name) || { outs: derived, star: true }) : null) - 1;
    }
    if (hasAs) { say('AS without an alias'); return k - 1; }
    if (guarded && !isWrite && allCols.has(name)) say(needsAliasMsg(table));
    return j;
  };
  const kwAliasMsg = (a) => `${a} is an SQL keyword — PostgreSQL would take it as an alias here, which this check cannot follow; pick another alias`;
  const needsAliasMsg = (t) => `table ${t} needs an alias here — its name is also a column name in this OS (write ${t} AS x and x.column)`;

  for (let i = 0; i < N; i++) {
    if (role[i]) continue;
    const t = T[i];
    if (t.t === 'punct') {
      if (t.v === '(') {
        let kind = 'paren', fn = null, from = false;
        if (expectRel) {
          // ONLY ( name ): refused above, but the write target is still checked (users read-only, encrypted columns)
          expectRel = false; if (!isW(T[i - 1], 'only')) pendingWrite = null;
          if (isW(T[i + 1], 'select') || isW(T[i + 1], 'values')) kind = 'subq';
          // "( a JOIN b … )" — a nested join: its first item (or a further "(") is again a relation position
          else { kind = 'join'; from = true; expectRel = true; }
        } else if (cteOpen.has(i)) kind = 'cte';
        else if (i > 0 && role[i - 1] === 'func') { kind = 'func'; fn = T[i - 1].fname; }
        if (isW(T[i + 1], 'with')) say('WITH is only accepted at the start of a statement');
        const don = isW(T[i - 1], 'on') && isW(T[i - 2], 'distinct');
        frames.push({ kind, fn, from, open: i, clause: null, outs: new Set(), star: false, don });
      } else if (t.v === ')') {
        if (frames.length > 1) {
          const fr = frames.pop(); closedKind.set(i, fr.kind); closedFrame.set(i, fr); if (fr.don) donClose.add(i);
          if (fr.kind === 'cte') { const nm = cteAt.get(fr.open); const own = ctes.get(nm)?.own; cteCols.set(nm, own && own.size ? { outs: own, star: false } : { outs: fr.outs, star: fr.star }); }
        }
      }
      else if (t.v === ',') { if (top().from) expectRel = true; }
      else if (t.v === '::') {
        const j = parseType(T, i + 1);
        if (j < 0) { say(`cast to ${T[i + 1] ? show(T[i + 1]) : '?'} — only plain types (${TYPE_ALLOWLIST.slice(0, 6).join(', ')}, …) are accepted`); continue; }
        for (let k = i + 1; k < j; k++) role[k] = 'type'; role[j - 1] = 'type'; i = j - 1;
      } else if (t.v === '.') say('unexpected "." — (expression).field is not accepted');
      continue;
    }
    if (t.t === 'op') {
      if (!OPS.has(t.v)) say(`operator ${t.v} is not accepted`);
      else if (t.v === '*' && top().clause === 'select' && itemStart(i - 1)) top().star = true;
      continue;
    }
    if (t.t === 'str' || t.t === 'num') { if (expectRel) { say('a table name was expected'); expectRel = false; } continue; }
    if (t.t !== 'word') continue;

    if (expectRel) {
      expectRel = false;
      if (isW(t, 'only')) {
        // PG takes ONLY ( name ) too — refused: the parenthesis would hide the write target from the checks below
        if (isP(T[i + 1], '(')) say('ONLY ( table ) is not accepted — write ONLY table, without parentheses');
        role[i] = 'kw'; expectRel = true; continue;
      }
      i = relation(i); continue;
    }
    const j = chainEnd(i); const nxt = T[j + 1];
    // keyword (not used as a function)
    if (!t.q && KW.has(t.v) && j === i && !(isP(nxt, '(') && !STRUCT_PAREN.has(t.v))) {
      role[i] = 'kw'; const v = t.v, f = top();
      if (afterFromItemParen(i) && !PG_RESERVED.has(v)) say(kwAliasMsg(v));   // (subquery / join) first — the same, after a ( … ) FROM item
      // row locks (FOR UPDATE / NO KEY UPDATE / SHARE / KEY SHARE) — a seed only writes rows; a lock on users could block sign-in
      if (v === 'for' && f.kind !== 'func' && ['update', 'share', 'no', 'key'].some((w) => isW(T[i + 1], w))) say('row-locking clauses (FOR UPDATE / FOR SHARE …) are not accepted in a seed file');
      if (v === 'from') {
        const exprFrom = (f.kind === 'func' && EXPR_FROM_FUNCS.has(f.fn)) || (isW(T[i - 1], 'distinct') && (isW(T[i - 2], 'is') || isW(T[i - 2], 'not')));
        if (!exprFrom) { f.from = true; expectRel = true; f.clause = 'from'; }
      } else if (v === 'join') { f.from = true; expectRel = true; f.clause = 'from'; }
      else if (v === 'using') {
        if (isName(T[i + 1])) { f.from = true; expectRel = true; }
        else if (isP(T[i + 1], '(') && (isW(T[i + 2], 'select') || isW(T[i + 2], 'values'))) { f.from = true; expectRel = true; }
      } else if (v === 'update') {
        if (isW(T[i - 1], 'do')) { const w = lastInsertAt.get(depth[i]); writes.push({ kind: 'conflict', table: w ? w.table : null, cols: null, at: i, d: depth[i] }); }
        else if (!(isW(T[i - 1], 'for') || isW(T[i - 1], 'no') || isW(T[i - 1], 'key'))) { pendingWrite = { kind: 'update', at: i }; expectRel = true; }
      } else if (v === 'delete') {
        if (!isW(T[i + 1], 'from')) say('DELETE must be followed by FROM');
        pendingWrite = { kind: 'delete', at: i };
      } else if (v === 'into') {
        say('SELECT … INTO (or INTO anywhere but INSERT INTO) creates a table — refused');
      } else if (v === 'insert') {
        let k = i + 1;
        if (!isW(T[k], 'into')) { say('INSERT must be followed by INTO'); continue; }
        role[k] = 'kw'; k++;
        if (!isName(T[k])) { say('INSERT INTO needs a table name'); continue; }
        pendingWrite = { kind: 'insert', at: i };
        const before = writes.length; const e = relation(k, true); const w = writes[before];
        if (w) lastInsertAt.set(depth[i], w);
        k = e + 1;
        if (isP(T[k], '(') && isName(T[k + 1]) && !(isW(T[k + 1], 'select') || isW(T[k + 1], 'values') || isW(T[k + 1], 'with'))) {
          const cols = []; let x = k + 1;
          for (;;) {
            if (!isName(T[x])) { say('cannot read the INSERT column list'); break; }
            role[x] = 'tcol'; cols.push({ v: T[x].v, i: x }); x++;
            if (isP(T[x], ',')) { x++; continue; }
            if (isP(T[x], ')')) break;
            say('cannot read the INSERT column list (plain column names only)'); break;
          }
          for (let y = k; y <= x && y < N; y++) role[y] = role[y] || 'p';
          if (w) w.cols = cols; k = x + 1;
        }
        if (isW(T[k], 'overriding') && (isW(T[k + 1], 'system') || isW(T[k + 1], 'user')) && isW(T[k + 2], 'value')) { role[k] = role[k + 1] = role[k + 2] = 'kw'; k += 3; }
        i = k - 1; continue;
      } else if (v === 'on') {
        if (isW(T[i + 1], 'conflict')) f.from = false;
        if (isW(T[i + 1], 'constraint') && isW(T[i - 1], 'conflict')) { role[i + 1] = 'kw'; if (isName(T[i + 2])) role[i + 2] = 'cname'; else say('ON CONSTRAINT needs a constraint name'); }
      } else if (v === 'constraint') { say('CONSTRAINT is only accepted in ON CONFLICT ON CONSTRAINT <name>'); }
      else if (v === 'as') {
        if (f.kind === 'func' && f.fn === 'cast') {
          const e = parseType(T, i + 1);
          if (e < 0) say(`CAST to ${T[i + 1] ? show(T[i + 1]) : '?'} — only plain types are accepted`);
          else { for (let k = i + 1; k < e; k++) role[k] = 'type'; i = e - 1; }
        } else if (!isName(T[i + 1])) say('AS without an alias');
        else if (donClose.has(i - 1)) say('DISTINCT ON ( … ) AS — a select item must come before AS');
        else if (afterFromItemParen(i)) i = fromParenAlias(i + 1, i) - 1;
        else if (f.clause === 'select') { markLabel(i + 1); i = i + 1; }
        else say('AS is only accepted for a select-list label, a table or subquery alias, or CAST … AS type');
      } else if (v === 'with') {
        if (!isW(T[i + 1], 'ties')) say('WITH is only accepted at the start of a statement');
      } else if (v === 'overriding') say('cannot read OVERRIDING here');
      if (FROM_END_KW.has(v)) f.from = false;
      if (CLAUSE_KW.has(v) && !(v === 'on' && isW(T[i - 1], 'distinct'))) f.clause = CLAUSE_KW.get(v);   // DISTINCT ON stays in the select list
      continue;
    }
    // (fix round 5) "( … ) v(a, b)": after a subquery / nested-join FROM item a word and "(" is an alias with a column list (as
    // after AS), never a function call
    if (j === i && isP(nxt, '(') && afterFromItemParen(i) && (t.q || !PG_RESERVED.has(t.v))) { i = fromParenAlias(i, i) - 1; continue; }
    // function call
    if (isP(nxt, '(')) {
      const chain = chainOf(i, j);
      const name = chain.length === 1 ? t.v : (chain.length === 2 && isW(chain[0], 'pg_catalog') && isName(chain[1]) ? chain[1].v : null);
      for (let k = i; k <= j; k++) role[k] = 'func';
      if (!name || !FUNCS.has(name)) say(`function ${chain.map(show).join('.')}() is not accepted — only allow-listed functions (now, gen_random_uuid, coalesce, lower, to_char, …) may be called`);
      T[j].fname = name; i = j; continue;
    }
    // typed literal: date '2024-01-01'
    if (j === i && !t.q) { const e = parseType(T, i); if (e > 0 && T[e]?.t === 'str') { for (let k = i; k < e; k++) role[k] = 'type'; i = e - 1; continue; } }
    // extract(field FROM …)
    if (j === i && top().kind === 'func' && top().fn === 'extract' && i === top().open + 1) {
      role[i] = 'field'; if (!t.q && !DATE_FIELDS.has(t.v)) say(`extract field ${t.v} is not accepted`); continue;
    }
    if (!t.q && PG_RESERVED.has(t.v)) { role[i] = 'bad'; say(`"${t.v}" is not accepted here (only plain row CRUD syntax is)`); continue; }
    // an implicit alias (no AS) only where PG's grammar takes one: after a subquery / nested-join FROM item, or after a
    // select-list / RETURNING expression. Anywhere else the word is a reference and must resolve (checks below).
    if (j === i && !isP(nxt, '(')) {
      if (afterFromItemParen(i)) { i = fromParenAlias(i, i) - 1; continue; }
      if (top().clause === 'select' && prevEndsExpr(i)) { markLabel(i); continue; }
    }
    for (let k = i; k <= j; k++) role[k] = 'ref';
    if (top().clause === 'select') {   // output columns of this select list (what "alias.c" of a subquery / CTE may name)
      const last = T[j]; if (last.t === 'op') top().star = true; else if (isWholeItem(i, j)) top().outs.add(last.v);
    }
    refs.push({ i, chain: chainOf(i, j), clause: top().clause }); i = j;
  }

  // ---- checks
  const named = new Set(relRefs.filter((r) => r.table).map((r) => r.table));
  const colsOf = (t) => (tables[t]?.columns || []);
  const encOf = (t) => { const e = tables[t]?.encrypted || []; return new Set([...e, ...e.map((c) => `${c}_bidx`)]); };
  const anyCol = (c) => [...named].some((t) => colsOf(t).includes(c));
  const insertTarget = writes.find((w) => w.kind === 'insert')?.table || null;
  for (let i = 0; i < N; i++) {
    const t = T[i];
    if (t.t === 'word' && REFUSED_C.has(t.v) && role[i] !== 'cname') say(`column ${REFUSED_C.get(t.v)}.${t.v} is sign-in security data — a seed file may not name it`);
  }
  const resolveQ = (q) => {   // qualifier → {tables: [...], cols: {outs, star} | null} | null
    if (q.v === 'excluded' && !q.q && insertTarget) return { tables: [insertTarget], cols: null };
    const out = { tables: [], cols: aliasCols.get(q.v) || null };
    if (aliasOf.has(q.v)) out.tables.push(...aliasOf.get(q.v));
    else if (named.has(q.v)) out.tables.push(q.v);
    if (!out.cols && ctes.has(q.v)) out.cols = cteCols.get(q.v) || { outs: derived, star: true };
    return out.tables.length || out.cols ? out : null;
  };
  const joinWholeMsg = (j) => `${j} is the alias of a join — a whole-row reference to it is not accepted (it holds every column of every table inside); name the columns`;
  const usersAliases = new Set(['users', ...[...aliasOf].filter(([, ts]) => ts.includes('users')).map(([a]) => a)]);
  for (const { chain, clause } of refs) {
    const last = chain[chain.length - 1];
    if (chain.length === 1) {
      const v = last.v;
      if (REFUSED_T.has(v) && !anyCol(v)) { say(`table ${v} is a kernel security table — a seed file may not touch it`); continue; }
      if (named.has('users') && usersAliases.has(v) && !anyCol(v)) { say('a whole-row users reference would include the password columns — name the columns'); continue; }
      if (joinAliases.has(v)) { say(joinWholeMsg(v)); continue; }   // fix round 5: whatever else the name might mean
      // a real column of a table the statement names, an output column of its subquery / CTE, or a whole-row reference to
      // one of its FROM items; a select-list label only in ORDER BY / GROUP BY (where PG resolves output names)
      if (anyCol(v) || derived.has(v) || aliases.has(v) || ctes.has(v) || named.has(v)) continue;
      if (outLabels.has(v) && (clause === 'order' || clause === 'group')) continue;
      say(`unknown column ${show(last)}`);
      continue;
    }
    let q = chain[0], c = chain[1], rest = chain.slice(2);
    if (chain.length === 3 && isW(q, 'public')) { q = chain[1]; c = chain[2]; rest = []; if (!named.has(q.v)) { say(`${chain.map(show).join('.')} — table ${q.v} is not in this statement`); continue; } }
    if (rest.length || (isW(q, 'public') || isW(q, 'pg_catalog'))) { say(`${chain.map(show).join('.')} is not accepted`); continue; }
    if (c.t === 'op' && joinAliases.has(q.v)) { say(joinWholeMsg(q.v)); continue; }   // j.* (also in ROW(j.*))
    const r = resolveQ(q);
    if (!r) { say(`unknown table or alias ${show(q)} in ${chain.map(show).join('.')}`); continue; }
    if (c.t === 'op') { if (r.tables.includes('users')) say('users.* would include the password columns — name the columns'); continue; }
    // "q.c" must be a column q really has — else PG would try c(q) as a function call (attribute notation)
    const viaCols = r.cols && (r.cols.outs.has(c.v) || (r.cols.star && anyCol(c.v)));
    const viaTables = r.tables.length > 0 && r.tables.every((tb) => colsOf(tb).includes(c.v));
    if (!viaCols && !viaTables) say(`unknown column ${r.tables[0] || show(q)}.${show(c)} (x.f function calls are not accepted)`);
  }
  if (named.has('users')) {
    for (let i = 0; i < N; i++) {
      if (T[i].t === 'op' && T[i].v === '*') {
        // a select-list / RETURNING "*" (also right after DISTINCT ON ( … )) or "(*)" — but count(*) is no row
        const p = T[i - 1];
        if (!p || itemStart(i - 1) || (isP(p, '(') && T[i - 2]?.fname !== 'count')) { say('"*" in a statement that reads users would include the password columns — name the columns'); break; }
      }
    }
  }
  // writes: target columns
  for (const w of writes) {
    if (!w.table) continue;   // unknown / refused / CTE target — already reported by relation()
    if (READ_ONLY_T.has(w.table)) { say(readOnlyMsg(w.table)); continue; }
    const enc = encOf(w.table), cols = colsOf(w.table);
    let targets = [];
    if (w.kind === 'insert') {
      if (!w.cols) {
        if (enc.size || REFUSED_COLUMNS[w.table]) say(`INSERT INTO ${w.table} without a column list — ${w.table} has ${enc.size ? 'encrypted' : 'sign-in security'} columns, so name the columns`);
        continue;
      }
      targets = w.cols;
    } else if (w.kind === 'update' || w.kind === 'conflict') {
      let s = w.at + 1; while (s < N && !(isW(T[s], 'set') && depth[s] === w.d)) s++;
      if (s >= N) { if (w.kind === 'update') say('UPDATE without SET'); continue; }
      targets = setTargets(T, s + 1, depth, say);
    }
    for (const c of targets) {
      if (!cols.includes(c.v)) say(`unknown column ${w.table}.${c.v}`);
      else if (enc.has(c.v)) say(`column ${w.table}.${c.v} is encrypted (os.yaml encrypted:) — it must be written through the app, not a seed file`);
    }
  }
  let kind = head.v, table = null;
  if (kind === 'select') table = relRefs.find((r) => r.table)?.table || null;
  else table = writes.find((w) => w.at === main)?.table || null;
  const columns = kind === 'insert' ? writes.find((w) => w.at === main)?.cols?.map((c) => c.v) : undefined;
  return { kind, table, columns };
}

/** UPDATE … SET a = …, (b, c) = (…) — the assigned column names, from s (after SET) to FROM / WHERE / RETURNING at that depth.
 *  (v5.1.2 Task 2 fix round 4) A value is skipped token by token: only a "," / FROM / WHERE / RETURNING at the SET list's own
 *  level — outside every nested ( ) (which carry that level too), outside [ ], and FROM not in IS [NOT] DISTINCT FROM — ends it;
 *  the list ends at the end of the statement or the ")" of the enclosing frame (a CTE body). So every target is checked. */
function setTargets(T, s, depth, say) {
  const d = depth[s]; const out = [];
  for (;;) {
    if (isP(T[s], '(')) { s++; while (isName(T[s])) { out.push({ v: T[s].v, i: s }); s++; if (isP(T[s], ',')) s++; else break; } if (!isP(T[s], ')')) { say('cannot read the SET list'); return out; } s++; }
    else if (isName(T[s])) { out.push({ v: T[s].v, i: s }); s++; while (isP(T[s], '.') || isP(T[s], '[')) { if (isP(T[s], '.')) s += 2; else { while (s < T.length && !isP(T[s], ']')) s++; s++; } } }
    else { say('cannot read the SET list'); return out; }
    if (!(T[s]?.t === 'op' && T[s].v === '=')) { say('cannot read the SET list ("=" expected)'); return out; }
    s++;
    let b = 0;   // [ ] depth at this level
    for (;;) {
      if (s >= T.length || depth[s] < d) return out;
      if (depth[s] === d) {
        if (isP(T[s], '[')) b++;
        else if (isP(T[s], ']')) b--;
        else if (b === 0 && isP(T[s], ',')) { s++; break; }
        else if (b === 0 && (isW(T[s], 'where') || isW(T[s], 'returning') || (isW(T[s], 'from') && !isW(T[s - 1], 'distinct')))) return out;
      }
      s++;
    }
  }
}

function checkCopyHeader(T, schema, problems) {
  const say = (m) => { if (!problems.includes(m)) problems.push(m); };
  // COPY [public.]t (c1, …) FROM stdin
  let i = 1, chain = [];
  if (isName(T[i])) { chain.push(T[i]); i++; while (isP(T[i], '.') && isName(T[i + 1])) { chain.push(T[i + 1]); i += 2; } }
  const ok = chain.length && isP(T[i], '(');
  const cols = [];
  if (ok) { i++; while (isName(T[i])) { cols.push(T[i].v); i++; if (isP(T[i], ',')) i++; else break; } }
  if (!ok || !isP(T[i], ')') || !isW(T[i + 1], 'from') || !isW(T[i + 2], 'stdin') || i + 3 !== T.length) {
    say('only "COPY table (column, …) FROM stdin" (pg_dump text format, with a column list) is accepted'); return null;
  }
  let name = null;
  if (chain.length === 1) name = chain[0].v; else if (chain.length === 2 && isW(chain[0], 'public')) name = chain[1].v;
  else { say(`${chain.map(show).join('.')} — only this OS's own tables (schema public) may be named`); return null; }
  if (REFUSED_T.has(name)) { say(`table ${name} is a kernel security table — a seed file may not touch it`); return null; }
  if (READ_ONLY_T.has(name)) { say(readOnlyMsg(name)); return null; }
  const tb = schema.tables[name];
  if (!tb) { say(`unknown table ${name} — a seed file may only name this OS's own tables`); return null; }
  const enc = new Set([...(tb.encrypted || []), ...(tb.encrypted || []).map((c) => `${c}_bidx`)]);
  for (const c of cols) {
    if (REFUSED_C.has(c)) say(`column ${REFUSED_C.get(c)}.${c} is sign-in security data — a seed file may not name it`);
    else if (!tb.columns.includes(c)) say(`unknown column ${name}.${c}`);
    else if (enc.has(c)) say(`column ${name}.${c} is encrypted (os.yaml encrypted:) — it must be written through the app, not a seed file`);
  }
  if (new Set(cols).size !== cols.length) say('a column is listed twice');
  return problems.length ? null : { table: name, columns: cols };
}

const SKIP_SET_REFUSED = W('role session_authorization');
function classifySet(T) {   // → null (skip) | message (refuse)
  let i = 1;
  if (isW(T[i], 'session') || isW(T[i], 'local')) {
    if (isW(T[i], 'session') && isW(T[i + 1], 'authorization')) return 'SET SESSION AUTHORIZATION is refused';
    i++;
  }
  if (isW(T[i], 'role')) return 'SET ROLE is refused';
  if (isW(T[i], 'transaction') || isW(T[i], 'constraints')) return `SET ${T[i].v.toUpperCase()} is not accepted — the loader owns the one transaction`;
  if (isW(T[i], 'time') && isW(T[i + 1], 'zone')) return null;
  if (!isName(T[i])) return 'cannot read this SET statement';
  let name = T[i].v; i++;
  while (isP(T[i], '.') && isName(T[i + 1])) { name += '.' + T[i + 1].v; i += 2; }
  if (SKIP_SET_REFUSED.has(name)) return `SET ${name} is refused`;
  if (!(isW(T[i], 'to') || (T[i]?.t === 'op' && T[i].v === '='))) return 'cannot read this SET statement';
  const vals = T.slice(i + 1);
  if (!vals.length || vals.some((t) => !(t.t === 'word' || t.t === 'str' || t.t === 'num' || isP(t, ',') || (t.t === 'op' && t.v === '-')))) return 'cannot read this SET statement';
  if (name === 'standard_conforming_strings') {
    const v = vals.length === 1 ? String(vals[0].v).toLowerCase() : '';
    if (!['on', 'true', '1', 'yes'].includes(v)) return 'SET standard_conforming_strings must stay on — the file would be read differently';
  }
  return null;
}

const tokEq = (T, spec) => T.length === spec.length && spec.every((s, k) => (typeof s === 'function' ? s(T[k]) : (T[k].t === 'word' ? !T[k].q && T[k].v === s : T[k].v === s && T[k].t !== 'str')));

/**
 * Validate a seed SQL file. Nothing is executed. Statements are numbered from 1 in file order, skipped ones included
 * (an empty statement — a lone ";" — is not counted). ok === (problems.length === 0); file-level problems carry n: 0.
 * @param {string} text
 * @param {SeedSchema} schema
 * @param {{maxBytes?: number}} [opts]
 * @returns {SeedParseResult}
 */
export function parseSeedSql(text, schema, opts = {}) {
  const maxBytes = opts.maxBytes ?? MAX_SEED_BYTES;
  /** @type {SeedStatement[]} */ const statements = [];
  /** @type {SeedParseResult['skipped']} */ const skipped = [];
  /** @type {SeedParseResult['problems']} */ const problems = [];
  const res = () => ({ ok: problems.length === 0, statements, skipped, problems });
  if (typeof text !== 'string') { problems.push({ n: 0, line: 0, message: 'the seed file is not text' }); return res(); }
  const bytes = utf8Len(text);
  if (bytes > maxBytes) {
    problems.push({ n: 0, line: 0, message: `the file is ${(bytes / 1048576).toFixed(1)} MB — the limit is ${+(maxBytes / 1048576).toFixed(2)} MB per file` });
    return res();
  }
  if (text.includes('\u0000')) { problems.push({ n: 0, line: 0, message: 'the file contains a NUL character' }); return res(); }
  const sch = { tables: schema?.tables || {}, sequences: new Set((schema?.sequences || []).map(String)) };
  const src = text.charCodeAt(0) === 0xfeff ? ' ' + text.slice(1) : text;   // a BOM is not SQL (kept as a space: offsets stay put)
  const nl = []; for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) nl.push(i);
  const lineAt = (p) => { let lo = 0, hi = nl.length; while (lo < hi) { const m = (lo + hi) >> 1; if (nl[m] < p) lo = m + 1; else hi = m; } return lo + 1; };
  const lx = lexer(src);
  let n = 0;
  const MAX_PROBLEMS = 100;
  const refuse = (num, line, message) => { problems.push({ n: num, line, message }); };
  const brief = (s) => { const one = s.replace(/\s+/g, ' ').trim(); return one.length > 160 ? one.slice(0, 157) + '…' : one; };

  for (;;) {
    if (problems.length >= MAX_PROBLEMS) { refuse(n, 0, `more than ${MAX_PROBLEMS} problems — stopped at statement ${n}`); break; }
    const T = []; let tok, endPos = -1;
    try {
      for (;;) {
        tok = lx.next(T.length === 0);
        if (!tok) break;
        if (tok.t === 'meta') break;
        if (isP(tok, ';')) { endPos = tok.e; break; }
        T.push(tok);
        if (T.length > MAX_STATEMENT_TOKENS) throw new SqlError(`statement is too large (more than ${MAX_STATEMENT_TOKENS} tokens) — split it into several INSERTs or use COPY … FROM stdin`, T[0].s);
      }
    } catch (e) {
      if (!(e instanceof SqlError)) throw e;
      refuse(n + 1, lineAt(e.pos ?? 0), `${e.message} — the file cannot be read past this point`); break;
    }
    if (tok && tok.t === 'meta') {
      n++;
      if (/^\\(un)?restrict\s+[A-Za-z0-9]+\s*$/.test(tok.v)) skipped.push({ n, line: lineAt(tok.s), text: tok.v.trim() });
      else refuse(n, lineAt(tok.s), `psql meta-command ${tok.v.split(/\s/)[0]} is not SQL — refused`);
      continue;
    }
    if (!T.length) { if (!tok) break; continue; }
    n++;
    const start = T[0].s, line = lineAt(start), sql = src.slice(start, T[T.length - 1].e);
    const head = T[0];
    const hv = isW(head) ? head.v : null;

    // COPY … FROM stdin: the data block follows the command line, up to a line "\."
    if (hv === 'copy' && T.some((t, k) => isW(t, 'from') && isW(T[k + 1], 'stdin'))) {
      const msgs = []; const hdr = checkCopyHeader(T, sch, msgs);
      if (endPos < 0) { refuse(n, line, 'COPY … FROM stdin must end with ";" and be followed by its data lines'); break; }
      let p = endPos; while (p < src.length && (src[p] === ' ' || src[p] === '\t')) p++;
      if (src[p] === '\r') p++;
      if (p < src.length && src[p] !== '\n') { refuse(n, line, 'nothing may follow "COPY … FROM stdin;" on its line'); break; }
      p++;
      const rows = []; let done = false, dataLine = lineAt(p), err = null;
      while (p <= src.length) {
        let e = src.indexOf('\n', p); if (e < 0) e = src.length;
        let ln = src.slice(p, e); if (ln.endsWith('\r')) ln = ln.slice(0, -1);
        if (ln === '\\.') { done = true; p = e + 1; break; }
        if (e >= src.length && ln === '') break;
        if (hdr && !err) {
          const fields = ln.split('\t');
          if (fields.length !== hdr.columns.length) err = `COPY data line ${dataLine}: ${fields.length} field(s), the column list has ${hdr.columns.length}`;
          else { try { rows.push(fields.map((f) => decodeCopyField(f, dataLine))); } catch (x) { err = x.message; } }
        }
        dataLine++; p = e + 1;
        if (e >= src.length) break;
      }
      if (!done) { refuse(n, line, 'COPY data is not terminated by a line "\\." — the file cannot be read past this point'); break; }
      lx.pos = Math.min(p, src.length);
      if (msgs.length) for (const m of msgs) refuse(n, line, m);
      else if (err) refuse(n, line, err);
      else statements.push({ n, line, kind: 'copy', table: hdr.table, columns: hdr.columns, rows, sql });
      continue;
    }

    if (hv === 'begin' || hv === 'commit' || hv === 'end' || (hv === 'start' && isW(T[1], 'transaction'))) {
      if (T.slice(1).every((t) => t.t === 'word')) skipped.push({ n, line, text: brief(sql) });
      else refuse(n, line, `${hv.toUpperCase()} with options is not accepted — the loader owns the one transaction`);
      continue;
    }
    if (hv === 'set') {
      const m = classifySet(T);
      if (m) refuse(n, line, m); else skipped.push({ n, line, text: brief(sql) });
      continue;
    }
    if (hv === 'select') {
      if (tokEq(T, ['select', 'pg_catalog', '.', 'set_config', '(', (t) => t.t === 'str' && t.p === '' && t.v === 'search_path', ',', (t) => t.t === 'str' && t.p === '' && t.v === '', ',', 'false', ')'])) {
        skipped.push({ n, line, text: brief(sql) }); continue;
      }
      const fnAt = isW(T[1], 'pg_catalog') && isP(T[2], '.') ? 3 : 1;
      if (isW(T[fnAt], 'setval') && isP(T[fnAt + 1], '(')) {
        const a = T.slice(fnAt + 2);
        const shape = a.length >= 4 && a[0].t === 'str' && a[0].p === '' && isP(a[1], ',') && a[2].t === 'num' && /^\d+$/.test(a[2].v) &&
          ((a.length === 4 && isP(a[3], ')')) || (a.length === 6 && isP(a[3], ',') && (isW(a[4], 'true') || isW(a[4], 'false')) && isP(a[5], ')')));
        if (!shape) { refuse(n, line, "only SELECT pg_catalog.setval('sequence', <number>[, true|false]) is accepted for setval"); continue; }
        const seq = parseQualifiedString(a[0].v);
        if (!seq || !sch.sequences.has(seq)) { refuse(n, line, `unknown sequence ${a[0].v} — setval is accepted only on this OS's own sequences`); continue; }
        statements.push({ n, line, kind: 'setval', table: null, sequence: seq, sql }); continue;
      }
    }
    if (hv === 'select' || hv === 'insert' || hv === 'update' || hv === 'delete' || hv === 'with') {
      const msgs = []; const r = analyzeDml(T, sch, msgs);
      if (msgs.length || !r) { for (const m of (msgs.length ? msgs : ['cannot read this statement'])) refuse(n, line, m); continue; }
      const st = { n, line, kind: r.kind, table: r.table, sql }; if (r.columns) st.columns = r.columns;
      statements.push(st); continue;
    }
    if (hv === 'rollback' || hv === 'abort') { refuse(n, line, `${hv.toUpperCase()} is refused — the loader runs the file in one transaction; remove it`); continue; }
    if (hv === 'copy') { refuse(n, line, 'COPY is accepted only as "COPY table (columns) FROM stdin" with its data lines — COPY TO / from a file or program is refused'); continue; }
    refuse(n, line, `${hv ? hv.toUpperCase() : brief(sql).slice(0, 20)} is not row CRUD — a seed file may only INSERT, UPDATE, DELETE or SELECT rows (DDL, grants, DO/CALL, SET ROLE and the like are refused)`);
  }
  return res();
}

/**
 * Build parseSeedSql's `schema` argument (for the /api/seed route and scripts/db.mjs seed-sql):
 *   columns   — rows of `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`
 *               ({table_name, column_name} objects or [table, column] pairs). This includes `_seq` and `<col>_bidx`.
 *   sequences — rows of `SELECT sequence_name FROM information_schema.sequences WHERE sequence_schema = 'public'`
 *               (bigserial `_seq` columns own `<table>__seq_seq`).
 *   entities  — ENTITIES from @/config/os.config (entity key = table name; `encrypted` = os.yaml column names).
 * Kernel tables (REFUSED_TABLES) may be in the catalogue rows — the validator refuses them whatever the schema says.
 * @param {Array<{table_name: string, column_name: string} | string[]>} columns
 * @param {Array<{sequence_name: string} | string>} sequences
 * @param {Record<string, {encrypted?: string[]}>} [entities]
 * @returns {SeedSchema}
 */
export function seedSchema(columns, sequences, entities = {}) {
  /** @type {Record<string, SeedTable>} */ const tables = {};
  for (const r of columns || []) {
    const [t, c] = (Array.isArray(r) ? r : [r.table_name, r.column_name]).map((x) => String(x).toLowerCase());
    const tb = (tables[t] ||= { columns: [], encrypted: [] }); if (!tb.columns.includes(c)) tb.columns.push(c);
  }
  for (const [name, e] of Object.entries(entities || {})) {
    const t = tables[name.toLowerCase()];
    if (t && e && Array.isArray(e.encrypted)) t.encrypted = e.encrypted.map((c) => String(c).toLowerCase());
  }
  return { tables, sequences: (sequences || []).map((r) => String(typeof r === 'string' ? r : r.sequence_name).toLowerCase()) };
}

// ----------------------------------------------------------------------------- the loader (v5.1.2 Task 3, fix round 1)
// ONE implementation for POST /api/seed and `node scripts/db.mjs seed-sql` (they keep only their own I/O: the request, the key,
// the seed_runs row). Still pure JS: the caller hands in its database client / query function (no `pg` import here).

/** The whole load must finish within this. The SEED_DATA flow's HTTP step waits 300 s for the app's answer (Task 4 /
 *  build_flows): keep this BELOW that, so the flow never reports a timeout for a load that then commits. Change both together. */
export const SEED_DEADLINE_MS = 240_000;
/** Inside the load transaction: a row lock held by live app traffic is waited for this long, then the load fails (and rolls
 *  back) instead of queueing behind — or in front of — the people using the app. */
export const SEED_LOCK_TIMEOUT = '10s';
/** One statement may run this long (the pool's own default is 30 s; a seed statement may be a large multi-row INSERT). */
export const SEED_STATEMENT_TIMEOUT_MS = 60_000;
const LOAD_TIMEOUTS = [`SET LOCAL lock_timeout = '${SEED_LOCK_TIMEOUT}'`, `SET LOCAL statement_timeout = ${SEED_STATEMENT_TIMEOUT_MS}`];
/** The Postgres role every seed statement runs as (db/roles.sql, scaffold_os gen_seed_role_sql): rows of the entity tables only —
 *  no encrypted columns, users(id, email, name) read-only, nothing on the kernel tables.
 *  What it protects: every TABLE and COLUMN a statement names is permission-checked as this role, so a validator hole in a
 *  table / column reference (a kernel table, users.password_hash, an encrypted column, a whole-row users reference) is refused
 *  by Postgres (42501) and the load rolls back.
 *  What it does NOT protect: the session login can always switch back (RESET ROLE, SET ROLE, set_config('role', …)) — Postgres
 *  has no one-way SET ROLE for a non-superuser. runSeed checks current_user after EVERY statement and rolls back on a change
 *  (SEED_ROLE_CHANGED_MESSAGE), so a switch never carries into the next statement; but a single statement that switches and then
 *  runs SQL through a function inside itself (query_to_xml, …) is stopped only by parseSeedSql (non-CRUD statements and every
 *  function outside FUNCTION_ALLOWLIST are refused before anything runs). */
export const SEED_ROLE = 'pucho_seed';
export const SEED_ROLE_CHANGED_MESSAGE = 'a statement changed the database role; the load was rolled back';
/** Is SEED_ROLE installed, and may the connected login become it? (fail closed: no role → no seed loads) */
export async function seedRoleReady(queryRows) {
  const r = await queryRows(`SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${SEED_ROLE}') THEN
    (CASE WHEN current_setting('server_version_num')::int >= 160000 THEN pg_has_role(current_user, '${SEED_ROLE}', 'SET') ELSE pg_has_role(current_user, '${SEED_ROLE}', 'MEMBER') END)
    ELSE false END AS ok`);
  return r?.[0]?.ok === true;
}
/** The deadline in force: SEED_DEADLINE_MS, or a SHORTER value (a test's override, e.g. env SEED_DEADLINE_TEST_MS) — never longer. */
export function seedDeadlineMs(override) {
  const n = Number(override);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), SEED_DEADLINE_MS) : SEED_DEADLINE_MS;
}
/** (v5.1.2 final fix wave, C2) env SEED_DEADLINE_TEST_MS — a test's shorter deadline — is honoured only when NODE_ENV is not
 *  'production' (a production build or image never reads it; handover H7 lists it as test-only), and only to shorten. */
export function seedTestDeadlineMs(override, nodeEnv) {
  return nodeEnv === 'production' ? SEED_DEADLINE_MS : seedDeadlineMs(override);
}
/** (v5.1.2 final fix wave, I2) the 503 of POST /api/seed and the refusal of `db.mjs seed-sql`: the role is created by db:migrate (a
 *  login that may create roles; it also grants the role to app and to itself), and any OTHER login the app runs as needs one grant
 *  from a role admin. Quoted verbatim in the SEED_DATA CHECKLIST (build_flows.py), reference/os-schema.md and docs/SOP.md § 12. */
export const SEED_ROLE_MISSING_MESSAGE = 'the seed role is missing or this login is not a member of it — a database role admin runs GRANT pucho_seed TO <app login> (db:migrate creates the role; docs/SOP.md § 12)';
export const seedDeadlineMessage = (ms) => `the load took longer than ${+(ms / 1000).toFixed(1)} seconds and was rolled back`;

/**
 * parseSeedSql's schema from the live catalogue: every physical column and sequence of `public` (seedSchema), the os.yaml
 * `encrypted:` columns from `entities`, and — fail-safe — any column with a `<col>_bidx` blind index beside it.
 * @param {(text: string) => Promise<any[]>} queryRows  runs a fixed catalogue query, resolves to its rows
 * @param {Record<string, {encrypted?: string[]}>} [entities]
 * @returns {Promise<SeedSchema>}
 */
export async function seedCatalogue(queryRows, entities = {}) {
  const cols = await queryRows("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position");
  const seqs = await queryRows("SELECT sequence_name FROM information_schema.sequences WHERE sequence_schema = 'public'");
  const s = seedSchema(cols, seqs, entities);
  for (const t of Object.values(s.tables)) for (const c of t.columns) if (t.columns.includes(`${c}_bidx`) && !t.encrypted.includes(c)) t.encrypted.push(c);
  return s;
}

/** A load that failed and was rolled back. `statement` / `line` = the statement that failed (null: at commit or before the
 *  first one); `deadline` = the seed deadline passed; `broken` = the ROLLBACK itself failed, or a statement changed the role
 *  (SEED_ROLE_CHANGED) — destroy the connection (client.release(true)). */
export class SeedRunError extends Error {
  constructor(message, { statement = null, line = null, code = null, deadline = false, broken = false } = {}) {
    super(message); this.statement = statement; this.line = line; this.code = code; this.deadline = deadline; this.broken = broken;
  }
}
const qid = (name) => `"${String(name).replace(/"/g, '""')}"`;   // an identifier parseSeedSql matched against the catalogue

/**
 * Run parseSeedSql's `statements` (only when `ok`) in ONE transaction on `client` — a pg client (query(config) → {rowCount}):
 *   BEGIN · SESSION_SQL · SET LOCAL lock_timeout / statement_timeout · the row-level-security context unscoped (an admin's bulk
 *   data, like the DAL's admin / flow writes) · each statement as ONE extended-protocol query (a statement can never carry a
 *   second one) · `copy` rows as parameterized multi-row INSERTs · `beforeCommit(rows)` (the caller's record row, same
 *   transaction) · COMMIT. Skipped statements never reach here.
 * The deadline covers the whole load: once less than SEED_STATEMENT_TIMEOUT_MS is left, each statement's timeout shrinks to the
 * time left (so no statement outlives it), it is checked between statements and COPY chunks, and passing it rolls back.
 * Any error → ROLLBACK, then a SeedRunError. Returns rows per table: INSERT / UPDATE / DELETE row counts and COPY rows
 * (SELECT and setval run but are not counted).
 * @param {{ query: Function }} client
 * @param {SeedStatement[]} statements
 * `role` (default SEED_ROLE): `SET LOCAL ROLE` after the session settings, `RESET ROLE` before `beforeCommit` — the statements run
 * with the seed role's grants only; null = no role switch (only `db.mjs seed-sql --as-login`, an operator's explicit choice).
 * After every statement (and every COPY), `SELECT current_user` must still be the role — else the load rolls back with
 * SEED_ROLE_CHANGED_MESSAGE and nothing after that statement runs. `startedAt` (epoch ms, default now): when the deadline's clock
 * started — the route passes the start of the request, so reading and validating the file count too.
 * @param {{ deadlineMs?: number, startedAt?: number, role?: string | null, beforeCommit?: (rows: Record<string, number>) => Promise<void> }} [opts]
 * @returns {Promise<Record<string, number>>}
 */
export async function runSeed(client, statements, opts = {}) {
  const deadlineMs = seedDeadlineMs(opts.deadlineMs);
  const end = (Number.isFinite(opts.startedAt) ? Math.min(Number(opts.startedAt), Date.now()) : Date.now()) + deadlineMs;
  const role = opts.role === undefined ? SEED_ROLE : opts.role;   // null only for `db.mjs seed-sql --as-login` (the operator's explicit choice)
  if (role !== null && !/^[a-z_][a-z0-9_]*$/.test(role)) throw new SeedRunError('invalid seed role name');
  /** @type {Record<string, number>} */ const rows = {};
  let at = null; let stmtMs = SEED_STATEMENT_TIMEOUT_MS; let shortened = false;
  const late = () => new SeedRunError(seedDeadlineMessage(deadlineMs), { statement: at?.n ?? null, line: at?.line ?? null, code: 'SEED_DEADLINE', deadline: true });
  // every query of the load: the client-side timeout follows the server-side one (the pool's own query_timeout would cut first)
  const q = async (text, values) => {
    const left = end - Date.now();
    if (left <= 0) throw late();
    if (left < stmtMs) { stmtMs = Math.max(1, Math.floor(left * 0.9)); shortened = true; await client.query({ text: "SELECT set_config('statement_timeout', $1, true)", values: [String(stmtMs)] }); }
    return client.query({ text, values: values ?? [], queryMode: 'extended', query_timeout: stmtMs + 5000 });
  };
  // the session login can switch the role back from inside a statement: never let that carry into the next one
  const stillRole = async () => {
    if (!role) return;
    const u = (await q('SELECT current_user AS u')).rows?.[0]?.u;
    if (u !== role) throw new SeedRunError(SEED_ROLE_CHANGED_MESSAGE, { statement: at?.n ?? null, line: at?.line ?? null, code: 'SEED_ROLE_CHANGED' });
  };
  try {
    await client.query('BEGIN');
    for (const s of [...SESSION_SQL, ...LOAD_TIMEOUTS]) await client.query(s);
    await client.query("SELECT set_config('pucho.scope', '', true), set_config('pucho.scope_email', '', true), set_config('pucho.unscoped', '1', true)");
    // from here every statement of the file runs as the seed role: Postgres, not only parseSeedSql, limits what it may touch
    if (role) await client.query(`SET LOCAL ROLE ${role}`);
    for (const st of statements) {
      at = st;
      if (st.kind === 'copy') {
        const cols = st.columns ?? []; const data = st.rows ?? [];
        if (!cols.length || !data.length) continue;
        const per = Math.max(1, Math.min(500, Math.floor(30000 / cols.length)));   // ≤ 30 000 parameters per INSERT
        const head = `INSERT INTO ${qid(st.table)} (${cols.map(qid).join(', ')}) VALUES `;
        for (let i = 0; i < data.length; i += per) {
          const values = []; const tuples = [];
          for (const r of data.slice(i, i + per)) { tuples.push(`(${r.map((_, k) => `$${values.length + k + 1}`).join(', ')})`); values.push(...r); }
          rows[st.table] = (rows[st.table] ?? 0) + ((await q(head + tuples.join(', '), values)).rowCount ?? 0);
        }
        await stillRole();
        continue;
      }
      const r = await q(st.sql);   // ONE statement, extended protocol: Postgres refuses a second command in it
      await stillRole();
      if ((st.kind === 'insert' || st.kind === 'update' || st.kind === 'delete') && st.table) rows[st.table] = (rows[st.table] ?? 0) + (r.rowCount ?? 0);
    }
    at = null;
    if (end - Date.now() <= 0) throw late();
    if (role) await client.query('RESET ROLE');   // the caller's record rows (seed_runs, audit_log) are written as the app again
    if (opts.beforeCommit) await opts.beforeCommit(rows);
    await client.query('COMMIT');
    return rows;
  } catch (e) {
    let broken = false;
    await client.query('ROLLBACK').catch(() => { broken = true; });
    // (v5.1.2 M1) a statement that changed the role may have left session state behind: never hand that connection back to the pool
    if (e instanceof SeedRunError) { e.broken = broken || e.code === 'SEED_ROLE_CHANGED'; throw e; }
    // a statement cancelled by the SHORTENED timeout is the deadline speaking, not the statement
    if (e?.code === '57014' && shortened) { const d = late(); d.broken = broken; throw d; }
    throw new SeedRunError(String(e?.message ?? 'the load failed'), { statement: at?.n ?? null, line: at?.line ?? null, code: e?.code ?? null, broken });
  }
}
