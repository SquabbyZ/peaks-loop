#!/usr/bin/env node
/**
 * `pnpm release:preflight` — run BEFORE `pnpm build` at release time.
 *
 * It compares the root `package.json` and every `packages/<dir>/package.json`
 * against the same manifest at the previous release tag, using the release
 * precheck's own `runPackageVersionBumped` layer. Exit 1 names EVERY package
 * that did not move; exit 0 means every publishable manifest is bumped.
 *
 * A layer that could not prove anything (no visible tag, a git failure) is
 * reported and exits 1 — never silently green.
 */

import {
  runReleasePreflight,
  type ReleasePreflightVerdict
} from '../src/services/release/release-preflight.js';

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
  const verdict = runReleasePreflight({ projectRoot: process.cwd() });
  const tag = describeTag(verdict.previousTag);
  console.log(`release:preflight — ${verdict.packages.length} publishable manifest(s) vs ${tag}`);
  printRows(verdict, tag);
  if (verdict.ok) {
    console.log(`release:preflight OK — every publishable manifest is bumped above ${tag}.`);
    process.exitCode = 0;
    return;
  }
  printRefusal(verdict, tag);
}

main();
