#!/usr/bin/env node
/**
 * Report-only capability-usage audit.
 *
 * The question: which registered `peaks` commands are invisible to the workflow? A command
 * that no skill, standard, script, hook or doc ever names is a capability the LLM cannot be
 * expected to use. This script answers that question; it does NOT gate anything.
 *
 * REPORT-ONLY BY DEFAULT: with no flag it exits 0 on every path, writes no file, and reaches
 * no network. `--check` turns the measurement into a ratchet (a name unreferenced now but
 * absent from the committed baseline fails), and `--update` is the only writer of that
 * baseline. Both modes are described at the bottom of this file.
 *
 * The matcher is validated before its answer is trusted. Three names that must be used —
 * `sub-agent`, `workspace`, `request` — are checked first. If the matcher finds none of them,
 * the scan is broken rather than the workflow, so the run says `matcher: SUSPECT` instead of
 * presenting an unreferenced list that is wrong in the silent direction. In the ratchet modes
 * that line also stops the run at exit 0, because a broken matcher must neither fail nor pass
 * a comparison it cannot make.
 *
 * Registration side: `.command('<name>')` calls under `src/cli/commands` and `src/cli`. The
 * captured name is the first token, and only a lowercase command-shaped name is kept (at
 * least three characters, letters/digits/hyphens), so `.command('show <journeyId>')`
 * registers `show`, templated names are skipped, and aliases such as `presence:set` are not
 * counted as their own commands. The set is deduplicated across files.
 *
 * Usage side: usage means the executable workflow surfaces — `skills/`, `scripts/`, `.husky/`.
 * A document that merely names a command is commentary, not usage, and must not raise the
 * count, so `docs/` is deliberately excluded from the corpus. Within those surfaces, a name
 * counts when `peaks` is followed by zero to four command tokens and then the exact name, on
 * one line. The token window is why a name that only appears in prose far from a `peaks`
 * invocation does not count, and the trailing lookahead is why a prefix such as `add` does
 * not count inside `add-path`.
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { compareUnreferenced } from './capability-usage-compare.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_REL = join('.peaks', 'lint', 'capability-usage-baseline.json');
const SOURCE_ROOTS = ['src/cli/commands', 'src/cli'];
const USAGE_ROOTS = ['skills', 'scripts', '.husky'];
const SOURCE_FILE = '.ts';
const USAGE_FILE = /\.(ts|md|mjs|js)$/;
const COMMAND_CALL = /\.command\(\s*(['"`])([^'"`]+)\1/g;
const COMMAND_NAME = /^[a-z][a-z0-9-]{2,}$/;
const KNOWN_USED = ['sub-agent', 'workspace', 'request'];

/** Every file under `dir` whose path `accept` allows; missing and unreadable dirs yield none. */
function walk(dir, accept, found = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, accept, found);
    else if (accept(full)) found.push(full);
  }
  return found;
}

/** A file's text, or the empty string when it cannot be read. */
function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** The distinct command-shaped names registered by `.command('<name>')`, sorted. */
function registeredNames() {
  const files = new Set(
    SOURCE_ROOTS.flatMap((root) =>
      walk(join(REPO_ROOT, root), (file) => file.endsWith(SOURCE_FILE))
    )
  );
  const names = new Set();
  for (const file of files) {
    for (const match of readText(file).matchAll(COMMAND_CALL)) {
      const name = (match[2] ?? '').trim().split(/\s+/)[0];
      if (name !== undefined && COMMAND_NAME.test(name)) names.add(name);
    }
  }
  return [...names].sort();
}

/** The joined text of every usage-side file, for one pass of the per-name matcher. */
function usageCorpus() {
  const files = USAGE_ROOTS.flatMap((root) =>
    walk(join(REPO_ROOT, root), (file) => USAGE_FILE.test(file))
  );
  return files.map((file) => readText(file)).join('\n');
}

/** Whether `peaks` … `name` appears within a short command-token window on one line. */
function isReferenced(corpus, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`peaks(?: [a-z0-9-]+){0,4} ${escaped}(?![a-z-])`).test(corpus);
}

const names = registeredNames();
const corpus = usageCorpus();
const referenced = [];
const unreferenced = [];
for (const name of names) {
  (isReferenced(corpus, name) ? referenced : unreferenced).push(name);
}

const knownFound = KNOWN_USED.filter((name) => referenced.includes(name));
const matcherLine =
  knownFound.length === 0 ? 'matcher: SUSPECT' : `matcher: OK (found ${knownFound.join(', ')})`;

/** The report-only answer, unchanged: every path exits 0 and no file is written. */
function printReport() {
  console.log('capability usage audit (report-only)');
  console.log(`registered: ${names.length}`);
  console.log(`referenced: ${referenced.length}`);
  console.log(`unreferenced: ${unreferenced.length}`);
  if (knownFound.length === 0) {
    console.log('');
    console.log(
      `WARNING: the matcher found none of the known-used names: ${KNOWN_USED.join(', ')}`
    );
    console.log('WARNING: the matcher is suspect; the unreferenced list is not trustworthy.');
    console.log('matcher: SUSPECT');
  } else {
    console.log(matcherLine);
  }
  console.log('');
  console.log(`unreferenced (${unreferenced.length}), sorted:`);
  for (const name of unreferenced) console.log(name);
}

/** One ratchet-mode header: the mode, the baseline it is measured against and the matcher. */
function printRatchetHeader(mode, file) {
  console.log(`capability usage ratchet (${mode})`);
  console.log(`baseline: ${relative(REPO_ROOT, file)}`);
  console.log(matcherLine);
}

/** A labelled list, one name per line — the shape a reviewer greps. */
function printNames(label, list) {
  console.log(`${label} (${list.length}):`);
  for (const name of list) console.log(name);
}

/** The baseline document, or `null` after naming why it could not be read (caller exits 2). */
function readBaseline(file) {
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(
      `capability usage ratchet: baseline unreadable: ${relative(REPO_ROOT, file)} (${reason})`
    );
    console.error('run with --update to seed it');
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    console.error(
      `capability usage ratchet: baseline is not valid JSON: ${relative(REPO_ROOT, file)} (${error.message})`
    );
    return null;
  }
  if (!Array.isArray(parsed?.unreferenced)) {
    console.error(
      `capability usage ratchet: baseline has no "unreferenced" array: ${relative(REPO_ROOT, file)}`
    );
    return null;
  }
  return parsed;
}

/** Write the measured set as the new baseline — the only writer, never a hand edit. */
function writeBaseline(file) {
  mkdirSync(dirname(file), { recursive: true });
  const document = {
    version: 1,
    generatedAt: new Date().toISOString(),
    unreferenced: [...unreferenced].sort()
  };
  writeFileSync(file, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
}

const args = process.argv.slice(2);
const check = args.includes('--check');
const update = args.includes('--update');
const baselineIndex = args.indexOf('--baseline');
const baselineFile =
  baselineIndex >= 0
    ? args[baselineIndex + 1] === undefined
      ? null
      : resolve(REPO_ROOT, args[baselineIndex + 1])
    : join(REPO_ROOT, BASELINE_REL);

if (check && update) {
  console.error('capability usage ratchet: --check and --update are mutually exclusive');
  process.exit(2);
}
if (check || update) {
  if (baselineFile === null) {
    console.error('capability usage ratchet: --baseline needs a path');
    process.exit(2);
  }
  printRatchetHeader(check ? 'check' : 'update', baselineFile);
  if (knownFound.length === 0) {
    // A broken matcher must never fail or pass the ratchet: stop before comparing or writing.
    process.exit(0);
  }
  if (update) {
    writeBaseline(baselineFile);
    console.log(`unreferenced written: ${unreferenced.length}`);
    process.exit(0);
  }
  const baseline = readBaseline(baselineFile);
  if (baseline === null) process.exit(2);
  const { added, removed } = compareUnreferenced(baseline.unreferenced, unreferenced);
  printNames('added', added);
  printNames('removed (informational)', removed);
  if (added.length > 0) {
    console.error(`capability usage ratchet: ${added.length} new unreferenced command(s)`);
    process.exit(1);
  }
  process.exit(0);
}

printReport();
