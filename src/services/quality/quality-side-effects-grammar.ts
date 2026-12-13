/**
 * The per-client read-only grammar for a side-effect command probe.
 *
 * A probe may only run a small allow-list of existing clients, and only in the
 * read-only shape this module recognises. The named bypasses are refused before
 * any spawn: a shell or interpreter, an indirection flag (`psql -f`, `redis-cli
 * --eval/--pipe`), a non-read SQL statement, a second statement, a data-loading
 * form, or a non-read Redis verb. The word scan on the SQL text is conservative
 * by design: it scans only the single query, so a table literally named `update`
 * is refused rather than guessed to be safe.
 */

export const ALLOWED_BINARIES: readonly string[] = ['psql', 'mysql', 'redis-cli', 'kcat'];

/** Shells, interpreters and wrappers can execute arbitrary code, so they never run. */
export const REFUSED_BINARIES: readonly string[] = [
  'sh',
  'bash',
  'zsh',
  'cmd',
  'powershell',
  'pwsh',
  'env',
  'xargs',
  'node',
  'python',
  'python3',
  'npm',
  'npx',
  'perl',
  'ruby'
];

const READ_START = /^(?:SELECT|WITH|SHOW|EXPLAIN|VALUES)\b/i;
const SQL_WRITE =
  /\b(?:INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|SET|SETEX|MSET|INCR|DECR|DEL|HSET|SADD|ZADD|FLUSHALL|FLUSHDB|LPUSH|RPUSH|PUBLISH|EXEC)\b(?!\s*\()/i;
const SQL_FORBIDDEN = /\b(?:COPY|INTO|FOR\s+UPDATE|NEXTVAL|SETVAL|LOAD\s+DATA|OUTFILE|DUMPFILE)\b/i;
/**
 * Side-effecting function names. Matched as substrings, so a schema-qualified
 * or suffixed spelling (`dblink_exec`, `pg_catalog.lo_unlink`) is caught; the
 * trade is that a column literally named `dblink` is refused too.
 */
const SQL_FORBIDDEN_FUNCTION =
  /(?:dblink|lo_import|lo_export|lo_unlink|lo_create|lo_put|pg_write_file|pg_write_binary_file)/i;

export function binaryOf(argument: string): string {
  const base = argument.split(/[\\/]/).pop() ?? argument;
  return base.replace(/\.exe$/i, '').toLowerCase();
}

/** The shared SQL grammar: one read statement, no backslash command, no write form. */
function queryRefusal(label: string, query: string): string | null {
  const text = query.trim();
  if (text.length === 0) return `${label}: the query is empty`;
  if (!READ_START.test(text)) {
    return `${label}: the query must start with SELECT, WITH, SHOW, EXPLAIN or VALUES`;
  }
  if (text.includes('\\')) return `${label}: a backslash command is not read-only`;
  const forbidden = SQL_FORBIDDEN.exec(text)?.[0];
  if (forbidden !== undefined) {
    return `${label}: "${forbidden.toUpperCase()}" is not a read-only form`;
  }
  const sideEffect = SQL_FORBIDDEN_FUNCTION.exec(text)?.[0];
  if (sideEffect !== undefined) {
    return `${label}: "${sideEffect.toUpperCase()}" is a side-effecting function`;
  }
  const write = SQL_WRITE.exec(text)?.[0];
  if (write !== undefined) {
    return `${label}: the query contains the write verb "${write.toUpperCase()}"`;
  }
  const body = text.endsWith(';') ? text.slice(0, -1) : text;
  if (body.includes(';')) return `${label}: exactly one statement is allowed`;
  return null;
}

type SqlParse =
  { readonly ok: true; readonly query: string } | { readonly ok: false; readonly reason: string };

type SqlPlan = {
  readonly valueFlags: ReadonlySet<string>;
  readonly boolFlags: ReadonlySet<string>;
  readonly forbidden: ReadonlySet<string>;
  readonly queryFlags: ReadonlySet<string>;
  readonly allowPositionals: number;
  /** True when a password may only come from the environment, never argv. */
  readonly forbidInlinePassword: boolean;
};

type Step =
  | { readonly kind: 'query'; readonly value: string; readonly next: number }
  | { readonly kind: 'skip'; readonly next: number }
  | { readonly kind: 'value'; readonly next: number }
  | { readonly kind: 'positional'; readonly next: number }
  | { readonly kind: 'refuse'; readonly reason: string };

function inlinePassword(argument: string): boolean {
  const short = argument.startsWith('-p') && !argument.startsWith('--') && argument.length > 2;
  return short || argument.startsWith('--password=');
}

function queryStep(args: readonly string[], index: number, plan: SqlPlan): Step | null {
  const argument = args[index] ?? '';
  if (plan.queryFlags.has(argument)) {
    const value = args[index + 1];
    return value === undefined
      ? { kind: 'refuse', reason: `${argument} needs a query` }
      : { kind: 'query', value, next: index + 2 };
  }
  const inline = [...plan.queryFlags].find(
    (flag) => flag.startsWith('--') && argument.startsWith(`${flag}=`)
  );
  if (inline === undefined) return null;
  return { kind: 'query', value: argument.slice(inline.length + 1), next: index + 1 };
}

function flagStep(args: readonly string[], index: number, plan: SqlPlan): Step {
  const argument = args[index] ?? '';
  if (argument.length === 0) return { kind: 'refuse', reason: 'an argument is empty' };
  if (plan.forbidden.has(argument)) {
    return { kind: 'refuse', reason: `"${argument}" is an indirection, not a read` };
  }
  if (plan.forbidInlinePassword && inlinePassword(argument)) {
    return { kind: 'refuse', reason: 'an inline password is not allowed; use the environment' };
  }
  if (plan.valueFlags.has(argument)) {
    return args[index + 1] === undefined
      ? { kind: 'refuse', reason: `${argument} needs a value` }
      : { kind: 'value', next: index + 2 };
  }
  if (plan.boolFlags.has(argument)) return { kind: 'skip', next: index + 1 };
  if (argument.startsWith('-')) {
    return { kind: 'refuse', reason: `"${argument}" is not an allowed read-only option` };
  }
  return { kind: 'positional', next: index + 1 };
}

function parseSqlArgs(label: string, args: readonly string[], plan: SqlPlan): SqlParse {
  const queries: string[] = [];
  let positionals = 0;
  for (let index = 0; index < args.length;) {
    const step = queryStep(args, index, plan) ?? flagStep(args, index, plan);
    if (step.kind === 'refuse') return { ok: false, reason: `${label}: ${step.reason}` };
    if (step.kind === 'query') queries.push(step.value);
    if (step.kind === 'positional') {
      positionals += 1;
      if (positionals > plan.allowPositionals) {
        return { ok: false, reason: `${label}: an unexpected positional argument is not allowed` };
      }
    }
    index = step.next;
  }
  if (queries.length !== 1) {
    return { ok: false, reason: `${label}: exactly one -c/-e query is required` };
  }
  const query = queries[0] ?? '';
  const grammar = queryRefusal(label, query);
  return grammar === null ? { ok: true, query } : { ok: false, reason: grammar };
}

const PSQL_PLAN: SqlPlan = {
  valueFlags: new Set([
    '-c',
    '--command',
    '-h',
    '--host',
    '-p',
    '--port',
    '-U',
    '--username',
    '-d',
    '--dbname',
    '-v',
    '--set'
  ]),
  boolFlags: new Set([
    '-t',
    '--tuples-only',
    '-A',
    '--no-align',
    '-X',
    '--no-psqlrc',
    '-q',
    '--quiet',
    '-w',
    '--no-password',
    '-W',
    '--password'
  ]),
  forbidden: new Set([
    '-f',
    '--file',
    '-o',
    '--output',
    '-a',
    '--echo-all',
    '-e',
    '--echo-queries',
    '-1',
    '--single-transaction',
    '--copy'
  ]),
  queryFlags: new Set(['-c', '--command']),
  allowPositionals: 0,
  forbidInlinePassword: false
};

const MYSQL_PLAN: SqlPlan = {
  valueFlags: new Set([
    '-e',
    '--execute',
    '-h',
    '--host',
    '-P',
    '--port',
    '-u',
    '--user',
    '-D',
    '--database',
    '--protocol',
    '--ssl-mode',
    '--connect-timeout'
  ]),
  boolFlags: new Set([
    '--batch',
    '-B',
    '--raw',
    '-r',
    '--skip-column-names',
    '-N',
    '--silent',
    '-s',
    '--no-defaults',
    '--password',
    '-p'
  ]),
  forbidden: new Set(['--file', '--init-file', '--local-infile']),
  queryFlags: new Set(['-e', '--execute']),
  allowPositionals: 1,
  forbidInlinePassword: true
};
export function psqlRefusal(label: string, args: readonly string[]): string | null {
  const parsed = parseSqlArgs(label, args, PSQL_PLAN);
  return parsed.ok ? null : parsed.reason;
}

export function mysqlRefusal(label: string, args: readonly string[]): string | null {
  const parsed = parseSqlArgs(label, args, MYSQL_PLAN);
  return parsed.ok ? null : parsed.reason;
}
