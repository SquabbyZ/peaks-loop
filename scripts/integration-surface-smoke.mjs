#!/usr/bin/env node
/**
 * scripts/integration-surface-smoke.mjs — push gate leg 4: the CLI-surface
 * integration smoke (rid-544).
 *
 * WHY. Four consecutive main pushes went red in CI (the first `5040a6b5`, the
 * last `74596d97`) because `tests/integration/adapter-dispatch-capability-e2e.test.ts`
 * hard-coded `peaks sub-agent dispatch [options] <role>` while rid-509 made the
 * role optional (`[role]`). The pre-push gate ran the unit suite only; the
 * integration job lives in CI, so 16 hours of green local gates hid a red remote.
 *
 * WHAT THIS LEG ADDS, AND WHY IT IS CONDITIONAL. When the pushed diff touches
 * `src/cli/**` or `tests/integration/**`, run the integration files that assert a
 * CLI surface string (the literal `Usage: peaks`) — exactly two files today,
 * measured at about 40 seconds. On any other diff it prints one line and exits 0.
 * The trigger is the whole point: running the integration suite unconditionally
 * would make the push gate expensive enough to be skipped.
 *
 * THE RULE IS NOT HERE. `selectSurfaceTests` lives in
 * `scripts/integration-surface-select.mjs` (pure, unit-tested); this runner owns
 * only the fs/git facts it needs: the pushed diff, the integration files' text,
 * and the child process.
 *
 * FAIL-SOFT IS NOT ALLOWED. A git failure or a runner crash is a non-zero exit.
 * An empty selection is a green with a printed reason, which is a different fact
 * and is said out loud.
 *
 * TESTS / DIAGNOSTICS: `--changed <p1,p2>` injects the changed set (no git), and
 * `--list` prints the selection without spawning vitest. Both exist so the leg
 * can be proven without a network or a real suite run.
 */

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { scrubGitHookEnv } from './git-hook-env.mjs';
import { selectSurfaceTests } from './integration-surface-select.mjs';

const scriptPath = process.argv[1];
if (!scriptPath) {
  console.error('[integration-surface-smoke] cannot resolve script path (process.argv[1] empty)');
  process.exit(1);
}
const repoRoot = resolve(dirname(scriptPath), '..');

const INTEGRATION_DIR_REL = 'tests/integration';
const CONFIG_REL = 'vitest.config.integration.ts';
const VITEST_ENTRY = resolve(repoRoot, 'node_modules/vitest/vitest.mjs');

const PUSH_REFS_ENV = 'PEAKS_PUSH_REFS';
const TAG_REF_PREFIX = 'refs/tags/';
const PUSH_LINE_FIELDS = 4;

function git(args) {
  return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', windowsHide: true });
}

/** A command's trimmed stdout, or null when git refused — a `git` fact, not a verdict. */
function tryGit(args) {
  try {
    const out = git(args).trim();
    return out === '' ? null : out;
  } catch {
    return null;
  }
}

function revParse(ref) {
  return tryGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
}

/** The tagged commits of a tag-only push, or null when any pushed ref is not a tag. */
function taggedCommitsOf(pushRefs) {
  const lines = pushRefs
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => line.split(/\s+/))
    .filter((fields) => fields.length === PUSH_LINE_FIELDS);
  if (lines.length === 0 || !lines.every((fields) => fields[2].startsWith(TAG_REF_PREFIX))) {
    return null;
  }
  return [...new Set(lines.map((fields) => fields[1]))];
}

function previousTagBefore(commitSha) {
  return tryGit(['describe', '--tags', '--abbrev=0', `${commitSha}^`]);
}

function splitChanged(raw) {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/**
 * The pushed changed set, or null after saying why it cannot be computed.
 * A tag-only push is measured from the previous release tag: main was already
 * pushed, so `origin/main...HEAD` is empty by construction for a tag.
 */
function changedFilesFromGit() {
  const pushRefs = process.env[PUSH_REFS_ENV] ?? '';
  const tagged = taggedCommitsOf(pushRefs);

  if (tagged !== null) {
    if (tagged.length !== 1) {
      console.error(
        `[integration-surface-smoke] REFUSING: this push names ${tagged.length} different tagged commits, and one base cannot cover them.`
      );
      return null;
    }
    const commitSha = revParse(tagged[0]);
    const previousTag = commitSha === null ? null : previousTagBefore(commitSha);
    const previousSha = previousTag === null ? null : revParse(previousTag);
    if (commitSha === null || previousSha === null) {
      console.error(
        '[integration-surface-smoke] REFUSING: no previous release tag is reachable from the tagged commit, so this tag has nothing to measure against.'
      );
      return null;
    }
    console.error(`[integration-surface-smoke] base = ${previousTag} (previous release tag)`);
    return splitChanged(
      git(['-c', 'core.quotepath=false', 'diff', '--name-only', `${previousSha}...${commitSha}`])
    );
  }

  console.error('[integration-surface-smoke] base = origin/main...HEAD');
  return splitChanged(
    git(['-c', 'core.quotepath=false', 'diff', '--name-only', 'origin/main...HEAD'])
  );
}

/** Every integration test file and its text; the runner's fs fact, not the rule's. */
function readIntegrationFiles() {
  const root = resolve(repoRoot, INTEGRATION_DIR_REL);
  if (!existsSync(root)) return [];
  const files = [];
  const walk = (abs, rel) => {
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      const childAbs = join(abs, entry.name);
      const childRel = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(childAbs, childRel);
      } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
        files.push({ path: childRel, text: readFileSync(childAbs, 'utf8') });
      }
    }
  };
  walk(root, INTEGRATION_DIR_REL);
  return files;
}

/** Parse the two test/diagnostic flags this runner accepts. */
function parseArgs(argv) {
  let changed = null;
  let list = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--list') {
      list = true;
    } else if (arg === '--changed') {
      const value = argv[i + 1];
      if (value === undefined) {
        console.error('[integration-surface-smoke] --changed requires a value');
        process.exit(1);
      }
      changed = splitChanged(value.replace(/,/g, '\n'));
      i += 1;
    } else {
      console.error(`[integration-surface-smoke] unknown argument: ${arg}`);
      process.exit(1);
    }
  }
  return { changed, list };
}

/** The project-local vitest entry, run through the same node — never `npx`
 * (it is `npx.cmd` on Windows and cannot be spawned with `shell: false`). */
function runVitest(files) {
  return new Promise((resolveRun) => {
    const child = spawn(
      process.execPath,
      [VITEST_ENTRY, 'run', '--config', CONFIG_REL, ...files, '--reporter=default'],
      {
        cwd: repoRoot,
        env: scrubGitHookEnv(),
        stdio: 'inherit',
        shell: false,
        windowsHide: true
      }
    );
    child.on('exit', (code) => resolveRun(code ?? 1));
    child.on('error', (err) => {
      console.error(`[integration-surface-smoke] cannot spawn vitest: ${err.message}`);
      resolveRun(1);
    });
  });
}

async function main() {
  const { changed, list } = parseArgs(process.argv.slice(2));

  let changedFiles = changed;
  if (changedFiles === null) {
    changedFiles = changedFilesFromGit();
    if (changedFiles === null) {
      // Fail closed: a gate that goes green because it could not measure is not a gate.
      process.exit(1);
    }
  }

  const selection = selectSurfaceTests(changedFiles, readIntegrationFiles());

  if (selection.reason === 'no-surface-change') {
    console.error(
      '[integration-surface-smoke] no surface change — the diff touches no src/cli/ or tests/integration/ file; 0 integration tests run.'
    );
    process.exit(0);
  }

  if (selection.selected.length === 0) {
    console.error(
      '[integration-surface-smoke] surface change detected, but no integration file asserts "Usage: peaks"; 0 integration tests run.'
    );
    process.exit(0);
  }

  console.error(
    `[integration-surface-smoke] surface change — running ${selection.selected.length} integration file(s):`
  );
  for (const file of selection.selected) console.error(`  * ${file}`);

  if (list) {
    for (const file of selection.selected) console.log(file);
    process.exit(0);
  }

  if (!existsSync(VITEST_ENTRY)) {
    console.error(
      `[integration-surface-smoke] REFUSING: the local vitest entry is missing at ${VITEST_ENTRY}. Run pnpm install.`
    );
    process.exit(1);
  }

  process.exit(await runVitest(selection.selected));
}

main().catch((err) => {
  console.error('[integration-surface-smoke] fatal:', err);
  process.exit(1);
});
