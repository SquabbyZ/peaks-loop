/**
 * The broker half of the read-only client grammar: redis-cli and kcat.
 *
 * A Redis probe may run only a read verb from a fixed allow-list; the flag
 * surfaces that can execute arbitrary Lua (`--eval`, `--evalsha`), pipe stdin
 * (`--pipe`, `-x`) or dump the whole database are refused, as is a credential
 * flag. A kcat probe may only consume a topic; publishing is a write.
 */

const READ_VERBS: ReadonlySet<string> = new Set([
  'GET',
  'MGET',
  'STRLEN',
  'EXISTS',
  'TYPE',
  'TTL',
  'PTTL',
  'HGET',
  'HMGET',
  'HGETALL',
  'HKEYS',
  'HVALS',
  'HLEN',
  'LLEN',
  'LRANGE',
  'LINDEX',
  'SMEMBERS',
  'SCARD',
  'SISMEMBER',
  'ZRANGE',
  'ZSCORE',
  'ZCARD',
  'XRANGE',
  'XLEN',
  'XREAD',
  'INFO',
  'DBSIZE',
  'KEYS',
  'SCAN'
]);

const REDIS_VALUE_FLAGS = new Set([
  '-h',
  '--host',
  '-p',
  '--port',
  '-n',
  '--db',
  '-s',
  '--socket',
  '--user',
  '--cacert',
  '--cert',
  '--key'
]);
const REDIS_BOOL_FLAGS = new Set(['--tls', '--insecure']);
const REDIS_FORBIDDEN = new Set([
  '--eval',
  '--evalsha',
  '--pipe',
  '-x',
  '--rdb',
  '--functions',
  '--cluster',
  '-a',
  '--pass',
  '-u',
  '--uri'
]);

export function redisRefusal(label: string, args: readonly string[]): string | null {
  const words: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index] ?? '';
    if (REDIS_FORBIDDEN.has(argument)) {
      return `${label}: "${argument}" can execute or pipe arbitrary commands`;
    }
    if (REDIS_VALUE_FLAGS.has(argument)) {
      index += 1;
      continue;
    }
    if (REDIS_BOOL_FLAGS.has(argument)) continue;
    if (argument.startsWith('-')) {
      return `${label}: "${argument}" is not an allowed read-only option`;
    }
    words.push(argument);
  }
  const verb = (words[0] ?? '').toUpperCase();
  if (verb.length === 0) return `${label}: a read verb is required`;
  if (!READ_VERBS.has(verb)) {
    return `${label}: "${verb}" is not an allowed read-only Redis verb`;
  }
  return null;
}

export function kcatRefusal(label: string, args: readonly string[]): string | null {
  const produce = args.some((argument) => argument === '-P' || argument === '--produce');
  const consume = args.some((argument) => argument === '-C' || argument === '--consume');
  if (produce) return `${label}: kcat -P publishes a message; only -C (consume) is read-only`;
  if (!consume) return `${label}: kcat must run with -C (consume)`;
  return null;
}
