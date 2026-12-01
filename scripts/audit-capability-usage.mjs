#!/usr/bin/env node
/**
 * Report-only capability-usage audit.
 *
 * The question: which registered `peaks` commands are invisible to the workflow? A command
 * that no skill, standard, script, hook or doc ever names is a capability the LLM cannot be
 * expected to use. This script answers that question; it does NOT gate anything.
 *
 * REPORT-ONLY BY CONTRACT: it exits 0 on every path, writes no file, and reaches no network.
 * A ratchet can be built on top of its output later; this script is the measurement, not the
 * enforcement.
 *
 * The matcher is validated before its answer is trusted. Three names that must be used —
 * `sub-agent`, `workspace`, `request` — are checked first. If the matcher finds none of them,
 * the scan is broken rather than the workflow, so the run says `matcher: SUSPECT` instead of
 * presenting an unreferenced list that is wrong in the silent direction.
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

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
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

console.log('capability usage audit (report-only)');
console.log(`registered: ${names.length}`);
console.log(`referenced: ${referenced.length}`);
console.log(`unreferenced: ${unreferenced.length}`);
if (knownFound.length === 0) {
  console.log('');
  console.log(`WARNING: the matcher found none of the known-used names: ${KNOWN_USED.join(', ')}`);
  console.log('WARNING: the matcher is suspect; the unreferenced list is not trustworthy.');
  console.log('matcher: SUSPECT');
} else {
  console.log(`matcher: OK (found ${knownFound.join(', ')})`);
}
console.log('');
console.log(`unreferenced (${unreferenced.length}), sorted:`);
for (const name of unreferenced) console.log(name);
