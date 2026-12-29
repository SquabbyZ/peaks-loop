#!/usr/bin/env node
/**
 * Living system technical baseline: `.peaks/docs/system-baseline.json` and
 * `.peaks/docs/system-baseline.md`, guarded by capacity ceilings in
 * `.peaks/system-baseline-budget.json`.
 *
 * Usage: `node scripts/system-baseline.mjs --write|--check [--project <path>]`
 *
 * POPULATION NOTE: tracked totals come from `git ls-files`, which is the
 * canonical population. New files MUST be staged or declared with
 * `git add -N` before running `--write`, or they are not counted yet.
 *
 * The default project root is resolved from this script's own location, not
 * from the working directory. Both `--write` and `--check` exit 1 with a clear
 * message when any metric is above its ceiling; `--check` also exits 1 when
 * either generated file is missing or differs from the current measurement,
 * and the run fails closed when the capability-usage audit fails or reports
 * `matcher: SUSPECT`.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  evaluateBudget,
  formatBreaches,
  renderBaselineJson,
  renderBaselineMarkdown
} from './system-baseline-lib.mjs';

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BUDGET_REL = join('.peaks', 'system-baseline-budget.json');
const JSON_REL = join('.peaks', 'docs', 'system-baseline.json');
const MD_REL = join('.peaks', 'docs', 'system-baseline.md');

const SRC_TS = /^src\/.*\.ts$/;
const TEST_TS = /^tests\/.*\.test\.ts$/;
const SKILL_TOP_LEVEL = /^skills\/peaks-[^/]+\/SKILL\.md$/;
const SKILL_DOC = /(^|\/)SKILL\.md$/;
const REFERENCE_DOC = /^skills\/.*\/references\/.*\.md$/;
const BACKLOG_ARCHIVE = /^\.peaks\/docs\/backlog-archive-.*\.md$/;
const ADR_FILE = /^docs\/adr\/[0-9].*\.md$/;
const CONCURRENCY_PHRASE = 'write one manifest and call `peaks exec --manifest <file> --json`';
const LOOP_HYGIENE_PHRASE = 'peaks:loop-hygiene';

function die(message, code = 1) {
  console.error(`system-baseline: ${message}`);
  process.exit(code);
}

function usageError(message) {
  die(`${message}\nusage: node scripts/system-baseline.mjs --write|--check [--project <path>]`, 2);
}

function parseArgs(argv) {
  let mode = null;
  let project = null;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--write' || arg === '--check') {
      if (mode !== null) usageError('--write and --check are mutually exclusive');
      mode = arg.slice(2);
    } else if (arg === '--project') {
      const value = argv[index + 1];
      if (value === undefined) usageError('--project needs a path');
      project = resolve(value);
      index += 1;
    } else {
      usageError(`unknown argument: ${arg}`);
    }
  }
  if (mode === null) usageError('expected --write or --check');
  return { mode, projectRoot: project ?? DEFAULT_ROOT };
}

function readVersion(projectRoot) {
  const parsed = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8'));
  if (typeof parsed.version !== 'string' || parsed.version.length === 0) {
    throw new Error('package.json has no version string');
  }
  return parsed.version;
}

function readTrackedFiles(projectRoot) {
  const output = execFileSync('git', ['-C', projectRoot, 'ls-files'], {
    encoding: 'utf8',
    windowsHide: true
  });
  return output.split(/\r?\n/).filter((line) => line.length > 0);
}

function readCapabilityUsage(projectRoot) {
  const script = join(projectRoot, 'scripts', 'audit-capability-usage.mjs');
  let output;
  try {
    output = execFileSync(process.execPath, [script], {
      cwd: projectRoot,
      encoding: 'utf8',
      windowsHide: true
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`capability usage audit failed: ${reason}`);
  }
  const count = (label) => {
    const match = new RegExp(`^${label}: (\\d+)$`, 'm').exec(output);
    if (match === null) throw new Error(`capability usage audit is missing "${label}: N"`);
    return Number(match[1]);
  };
  const registered = count('registered');
  const referenced = count('referenced');
  const unreferenced = count('unreferenced');
  const matcher = /^matcher: (OK|SUSPECT)/m.exec(output);
  if (matcher === null) throw new Error('capability usage audit reported no matcher verdict');
  if (matcher[1] !== 'OK') {
    throw new Error('capability usage audit reported matcher: SUSPECT; refusing the measurement');
  }
  return { registered, referenced, unreferenced };
}

function walkFiles(dir, accept, found = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, accept, found);
    else if (accept(full)) found.push(full);
  }
  return found;
}

function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function countDuplicateCopies(projectRoot) {
  const skillsDir = join(projectRoot, 'skills');
  const files = walkFiles(skillsDir, () => true);
  const skillDocs = files
    .filter((file) => basename(file) === 'SKILL.md')
    .map((file) => ({ file, text: readText(file) }));
  return {
    concurrencySkills: skillDocs.filter(
      (doc) => dirname(dirname(doc.file)) === skillsDir && doc.text.includes(CONCURRENCY_PHRASE)
    ).length,
    loopHygieneSkills: skillDocs.filter((doc) => doc.text.includes(LOOP_HYGIENE_PHRASE)).length,
    browserEvidenceDocs: files.filter((file) => basename(file) === 'browser-evidence.md').length
  };
}

function collectMetrics(projectRoot) {
  const tracked = readTrackedFiles(projectRoot);
  const count = (pattern) => tracked.filter((file) => pattern.test(file)).length;
  return {
    version: readVersion(projectRoot),
    metrics: {
      trackedFiles: tracked.length,
      srcTsFiles: count(SRC_TS),
      testFiles: count(TEST_TS),
      skillTopLevel: count(SKILL_TOP_LEVEL),
      skillDocs: count(SKILL_DOC),
      referenceDocs: count(REFERENCE_DOC),
      backlogArchives: count(BACKLOG_ARCHIVE),
      adrFiles: count(ADR_FILE),
      capabilities: readCapabilityUsage(projectRoot),
      ...countDuplicateCopies(projectRoot)
    }
  };
}

function readBudget(projectRoot) {
  const file = join(projectRoot, BUDGET_REL);
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`budget file unreadable: ${BUDGET_REL} (${reason})`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`budget file is not valid JSON: ${BUDGET_REL}`);
  }
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    parsed.ceilings === null ||
    typeof parsed.ceilings !== 'object'
  ) {
    throw new Error(`budget file has no ceilings object: ${BUDGET_REL}`);
  }
  return parsed;
}

function checkGenerated(projectRoot, expectedJson, expectedMarkdown) {
  const problems = [];
  const targets = [
    [JSON_REL, expectedJson],
    [MD_REL, expectedMarkdown]
  ];
  for (const [rel, expected] of targets) {
    let actual;
    try {
      actual = readFileSync(join(projectRoot, rel), 'utf8');
    } catch {
      problems.push(`${rel} is missing`);
      continue;
    }
    if (actual !== expected) problems.push(`${rel} differs from the current measurement`);
  }
  return problems;
}

function main() {
  const { mode, projectRoot } = parseArgs(process.argv.slice(2));
  try {
    const { version, metrics } = collectMetrics(projectRoot);
    const budget = readBudget(projectRoot);
    const evaluation = evaluateBudget(metrics, budget);
    if (!evaluation.ok) {
      die(`capacity budget exceeded:\n${formatBreaches(evaluation.breaches)}`);
    }
    const json = renderBaselineJson(version, metrics, budget);
    const markdown = renderBaselineMarkdown(version, metrics, budget);
    if (mode === 'write') {
      mkdirSync(dirname(join(projectRoot, JSON_REL)), { recursive: true });
      writeFileSync(join(projectRoot, JSON_REL), json, 'utf8');
      writeFileSync(join(projectRoot, MD_REL), markdown, 'utf8');
      console.log(`system baseline: wrote ${JSON_REL} and ${MD_REL} (version ${version})`);
      return;
    }
    const problems = checkGenerated(projectRoot, json, markdown);
    if (problems.length > 0) {
      die(`check failed:\n${problems.join('\n')}\nrun: node scripts/system-baseline.mjs --write`);
    }
    console.log(`system baseline: check passed (version ${version})`);
  } catch (error) {
    die(error instanceof Error ? error.message : String(error));
  }
}

main();
