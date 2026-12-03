#!/usr/bin/env node
/**
 * Deterministic L1 scorer for the shared skill-quality rubric.
 *
 * Usage:
 *   node skills/peaks-maker/scripts/score.mjs <skill-dir> [--json]
 *   node skills/peaks-maker/scripts/score.mjs --all <skills-root> [--json]
 *     [--check | --update] [--baseline <path>] [--force]
 *
 * Exit codes: 0 success, 1 check/argument failure, 2 unexpected error.
 *
 * The scorer is static by construction: no LLM, no network, no judge. The
 * baseline ratchet records existing debt and refuses new debt; it never decides
 * keep/revert (that is L2, paired evaluation, a later slice).
 */

import { existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import {
  buildBaseline,
  checkAgainstBaseline,
  readBaseline,
  updateViolations,
  writeBaseline
} from './lib/baseline.mjs';
import { RUBRIC_VERSION, scoreSkill } from './lib/dimensions.mjs';
import { findSkillDirectories, discoverSkillsRoot } from './lib/resources.mjs';
import { formatAll, formatCheck, formatSingle, formatUpdate } from './lib/report.mjs';

const USAGE = `Usage:
  node skills/peaks-maker/scripts/score.mjs <skill-dir> [--json]
  node skills/peaks-maker/scripts/score.mjs --all <skills-root> [--json]
    [--check | --update] [--baseline <path>] [--force]`;

class ArgumentError extends Error {}

const BOOLEAN_FLAGS = new Map([
  ['--json', 'json'],
  ['--all', 'all'],
  ['--check', 'check'],
  ['--update', 'update'],
  ['--force', 'force'],
  ['--help', 'help'],
  ['-h', 'help']
]);

function argumentKind(arg) {
  if (BOOLEAN_FLAGS.has(arg)) return 'flag';
  if (arg === '--baseline') return 'baseline';
  if (arg.startsWith('--')) return 'unknown';
  return 'positional';
}

function requireBaselinePath(argv, index) {
  const value = argv[index];
  if (value === undefined) throw new ArgumentError('--baseline requires a path');
  return value;
}

function validateOptions(options, positionals) {
  if (positionals.length !== 1) {
    throw new ArgumentError('expected exactly one <skill-dir> or --all <skills-root>');
  }
  if (options.check && options.update) {
    throw new ArgumentError('--check and --update are mutually exclusive');
  }
  if ((options.check || options.update) && !options.all) {
    throw new ArgumentError('--check and --update require --all');
  }
}

function parseArgs(argv) {
  const options = {
    json: false,
    all: false,
    check: false,
    update: false,
    force: false,
    help: false,
    baseline: null,
    target: null
  };
  const positionals = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? '';
    const kind = argumentKind(arg);
    if (kind === 'flag') options[BOOLEAN_FLAGS.get(arg)] = true;
    else if (kind === 'baseline') {
      options.baseline = requireBaselinePath(argv, index + 1);
      index += 1;
    } else if (kind === 'unknown') throw new ArgumentError(`unknown option: ${arg}`);
    else positionals.push(arg);
  }
  if (options.help) return options;
  validateOptions(options, positionals);
  options.target = resolve(positionals[0] ?? '');
  return options;
}

function readSkillText(skillDir) {
  const skillMd = join(skillDir, 'SKILL.md');
  if (!existsSync(skillMd)) throw new ArgumentError(`no SKILL.md at ${skillMd}`);
  return readFileSync(skillMd, 'utf8');
}

function scoreAll(root) {
  const directories = findSkillDirectories(root);
  if (directories.length === 0) throw new ArgumentError(`no SKILL.md found under ${root}`);
  return directories.map(({ key, dir }) => ({
    key,
    ...scoreSkill({ skillDir: dir, skillsRoot: root, text: readSkillText(dir) })
  }));
}

function scoreOne(skillDir) {
  const result = scoreSkill({
    skillDir,
    skillsRoot: discoverSkillsRoot(skillDir),
    text: readSkillText(skillDir)
  });
  return { key: basename(skillDir), ...result };
}

function jsonSkills(skills) {
  return skills.map((skill) => ({
    key: skill.key,
    score: skill.score,
    dimensions: skill.dimensions,
    findings: skill.findings,
    hardFindings: skill.hardFindings,
    readinessFindings: skill.readinessFindings
  }));
}

function defaultBaselinePath() {
  return resolve(process.cwd(), '.peaks', 'lint', 'skill-quality-baseline.json');
}

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function runCheck(options, skills) {
  const path = options.baseline === null ? defaultBaselinePath() : resolve(options.baseline);
  let baseline;
  try {
    baseline = readBaseline(path);
  } catch (error) {
    process.stderr.write(`score: ${error.message}\n`);
    return 1;
  }
  if (baseline === null) {
    process.stderr.write(`score: no baseline at ${path}; run --update first\n`);
    return 1;
  }
  const failures = checkAgainstBaseline(skills, baseline);
  if (options.json) {
    printJson({
      ok: failures.length === 0,
      rubricVersion: RUBRIC_VERSION,
      effectMeasured: false,
      skills: jsonSkills(skills),
      check: { baseline: path, failures }
    });
  } else {
    process.stdout.write(formatCheck(skills, { path, data: baseline }, failures));
  }
  return failures.length === 0 ? 0 : 1;
}

function runUpdate(options, skills) {
  const path = options.baseline === null ? defaultBaselinePath() : resolve(options.baseline);
  let existing = null;
  try {
    existing = readBaseline(path);
  } catch (error) {
    if (!options.force) {
      process.stderr.write(`score: ${error.message}; use --force to overwrite\n`);
      return 1;
    }
    process.stderr.write(`score: warning: ${error.message}; --force overwrites it\n`);
  }
  const violations = existing === null ? [] : updateViolations(skills, existing);
  if (violations.length > 0 && !options.force) {
    process.stderr.write('score: refusing to update the baseline:\n');
    for (const violation of violations) process.stderr.write(`  - ${violation}\n`);
    process.stderr.write('score: pass --force to write anyway\n');
    return 1;
  }
  writeBaseline(path, buildBaseline(skills));
  if (options.json) {
    printJson({
      ok: true,
      rubricVersion: RUBRIC_VERSION,
      effectMeasured: false,
      skills: jsonSkills(skills),
      update: { baseline: path, forced: options.force, violations }
    });
  } else {
    process.stdout.write(formatUpdate(path, skills.length, violations, options.force));
  }
  return 0;
}

function run(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (!existsSync(options.target)) throw new ArgumentError(`not found: ${options.target}`);
  if (options.all) {
    const skills = scoreAll(options.target);
    if (options.check) return runCheck(options, skills);
    if (options.update) return runUpdate(options, skills);
    if (options.json) {
      printJson({
        ok: true,
        rubricVersion: RUBRIC_VERSION,
        effectMeasured: false,
        skills: jsonSkills(skills)
      });
    } else {
      process.stdout.write(formatAll(skills));
    }
    return 0;
  }
  const skill = scoreOne(options.target);
  if (options.json) {
    printJson({
      ok: true,
      rubricVersion: RUBRIC_VERSION,
      effectMeasured: false,
      skills: jsonSkills([skill])
    });
  } else {
    process.stdout.write(formatSingle(skill.key, skill));
  }
  return 0;
}

try {
  process.exitCode = run(process.argv.slice(2));
} catch (error) {
  if (error instanceof ArgumentError) {
    process.stderr.write(`score: ${error.message}\n${USAGE}\n`);
    process.exitCode = 1;
  } else {
    process.stderr.write(`score: unexpected error: ${error?.stack ?? String(error)}\n`);
    process.exitCode = 2;
  }
}
