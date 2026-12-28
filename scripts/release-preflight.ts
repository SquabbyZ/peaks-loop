#!/usr/bin/env node
/**
 * `pnpm release:preflight` — run BEFORE `pnpm build` at release time.
 *
 * It compares the root `package.json` and every `packages/<dir>/package.json`
 * against the same manifest at the previous release tag, using the release
 * precheck's own `runPackageVersionBumped` layer. Exit 1 names EVERY package
 * that did not move; exit 0 means every publishable manifest is bumped.
 *
 * `--project <path>` names the repository explicitly. Without it the script
 * asks git for WORK TREE THAT CONTAINS the current directory, so running from a
 * subdirectory still compares the repository root and a directory outside every
 * repository is a refusal — never a silent comparison of the wrong tree.
 *
 * A layer that could not prove anything (no visible tag, a git failure) is
 * reported and exits 1 — never silently green.
 *
 * F40 (G31): a second leg compares the tracked in-scope population against
 * `.peaks/lint/gate-baseline.json`'s `files` rows. A tracked file the baseline
 * does not name exits 1 here, before the tag, with both counts; a clean
 * population exits 0. It runs no test and writes nothing.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  runReleasePreflight,
  type ReleasePreflightVerdict
} from '../src/services/release/release-preflight.js';
import { runCensusCheck } from './release-preflight-census.js';

/** The explicit `--project <path>` / `--project=<path>` value, or `undefined`. */
function readProjectFlag(argv: readonly string[]): string | undefined {
  let value: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--project') {
      value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error('--project requires a repository path');
      }
    } else if (arg.startsWith('--project=')) {
      value = arg.slice('--project='.length);
      if (value === '') throw new Error('--project requires a repository path');
    }
  }
  return value;
}

/** The repository to judge: the explicit `--project` path when given, else the
 *  git work tree containing the current directory. Throws with the reason when
 *  neither can be named. */
function resolveProjectRoot(argv: readonly string[]): string {
  const explicit = readProjectFlag(argv);
  if (explicit !== undefined) {
    const absolute = resolve(explicit);
    if (!existsSync(absolute) || !statSync(absolute).isDirectory()) {
      throw new Error(`--project ${absolute} is not a directory`);
    }
    return absolute;
  }
  const probe = spawnSync('git', ['-C', process.cwd(), 'rev-parse', '--show-toplevel'], {
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, LC_ALL: 'C', LANG: 'C' }
  });
  if (probe.error !== undefined && probe.error !== null) {
    throw new Error(`git could not be run to locate the repository root (${probe.error.message})`);
  }
  const topLevel = (probe.stdout ?? '').trim();
  if (probe.status !== 0 || topLevel === '') {
    throw new Error(`no git work tree contains ${process.cwd()}`);
  }
  return topLevel;
}

function mark(status: string): string {
  if (status === 'bumped') return '✓';
  if (status === 'new') return '+';
  if (status === 'not-bumped') return '✗';
  return '?';
}

function describeTag(previousTag: string): string {
  return previousTag === '' ? 'no visible release tag' : previousTag;
}

function printRows(verdict: ReleasePreflightVerdict, tag: string): void {
  for (const row of verdict.packages) {
    const from = row.previousVersion === '' ? '(absent)' : row.previousVersion;
    console.log(
      `  ${mark(row.status)} ${row.name.padEnd(34)} ${from} -> ${row.version}  (${row.status})`
    );
  }
  console.log(`  compared against ${tag}`);
}

function printRefusal(verdict: ReleasePreflightVerdict, tag: string): void {
  const names = verdict.notBumped.map((row) => row.name).join(', ');
  if (names !== '') {
    console.error(
      `release:preflight BLOCKED — ${verdict.notBumped.length} package(s) not bumped since ${tag}: ${names}`
    );
  } else {
    console.error(`release:preflight BLOCKED — ${verdict.message}`);
  }
  if (verdict.remediation !== '') console.error(`  ${verdict.remediation}`);
  process.exitCode = verdict.exitCode;
}

function main(): void {
  let projectRoot: string;
  try {
    projectRoot = resolveProjectRoot(process.argv.slice(2));
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`release:preflight BLOCKED — ${message}`);
    console.error('  Run from inside the repository or pass --project <path>.');
    process.exitCode = 1;
    return;
  }
  // F40: the census leg runs BEFORE the tag exists. A tracked file the baseline
  // does not name makes the whole-repo gate red from that commit onward, and the
  // version layer below says nothing about it. It reads git + the baseline and
  // writes nothing.
  const census = runCensusCheck({ projectRoot });
  if (census.skipped) {
    console.log(`release:preflight census skipped — ${census.message}`);
  } else {
    console.log(
      `release:preflight census — tracked in-scope ${census.trackedCount}, baseline rows ${census.baselineCount}`
    );
    if (census.ok) {
      console.log('release:preflight census OK — every tracked in-scope file has a baseline row.');
    } else {
      console.error(`release:preflight BLOCKED — census population mismatch: ${census.message}`);
      console.error(
        '  Stage the new files, regenerate the baseline (`node .husky/peaks-gate-baseline.mjs`), and retry; nothing was written.'
      );
      console.error(
        '  On a 12-core host the full regeneration can use PEAKS_BASELINE_ESLINT_CONCURRENCY=4.'
      );
    }
  }
  const verdict = runReleasePreflight({ projectRoot });
  const tag = describeTag(verdict.previousTag);
  console.log(`release:preflight — ${verdict.packages.length} publishable manifest(s) vs ${tag}`);
  printRows(verdict, tag);
  if (!census.ok) {
    process.exitCode = 1;
    return;
  }
  if (verdict.ok) {
    console.log(`release:preflight OK — every publishable manifest is bumped above ${tag}.`);
    process.exitCode = 0;
    return;
  }
  printRefusal(verdict, tag);
}

main();
