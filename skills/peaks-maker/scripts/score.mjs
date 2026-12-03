#!/usr/bin/env node
/**
 * Deterministic L1 scorer for the shared skill-quality rubric.
 *
 * Usage:
 *   node skills/peaks-maker/scripts/score.mjs <skill-dir> [--json]
 *     [--measurements <file-or-dir>]
 *   node skills/peaks-maker/scripts/score.mjs --all <skills-root> [--json]
 *     [--check | --update] [--baseline <path>] [--measurements <dir>] [--force]
 *
 * Exit codes: 0 success, 1 check/argument/measurement failure, 2 unexpected error.
 *
 * The L1 scorer is static by construction: no LLM, no network, no judge.
 * `--measurements` adds the measured-effect dimension (d8) from evidence the
 * caller supplies; it never moves the L1 `score` or the ratchet. The baseline
 * ratchet records existing debt and refuses new debt; it never decides
 * keep/revert (that is L2, paired evaluation).
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import {
  buildBaseline,
  checkAgainstBaseline,
  readBaseline,
  updateViolations,
  writeBaseline
} from './lib/baseline.mjs';
import { RUBRIC_VERSION, scoreSkill } from './lib/dimensions.mjs';
import { MeasurementError, applyMeasurement, readMeasurementFile } from './lib/measure.mjs';
import { findSkillDirectories, discoverSkillsRoot } from './lib/resources.mjs';
import { formatAll, formatCheck, formatSingle, formatUpdate } from './lib/report.mjs';

const USAGE = `Usage:
  node skills/peaks-maker/scripts/score.mjs <skill-dir> [--json]
    [--measurements <file-or-dir>]
  node skills/peaks-maker/scripts/score.mjs --all <skills-root> [--json]
    [--check | --update] [--baseline <path>] [--measurements <dir>] [--force]`;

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
  if (arg === '--measurements') return 'measurements';
  if (arg.startsWith('--')) return 'unknown';
  return 'positional';
}

function requirePathValue(argv, index, flag) {
  const value = argv[index];
  if (value === undefined) throw new ArgumentError(`${flag} requires a path`);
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
    measurements: null,
    target: null
  };
  const positionals = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? '';
    const kind = argumentKind(arg);
    if (kind === 'flag') options[BOOLEAN_FLAGS.get(arg)] = true;
    else if (kind === 'baseline' || kind === 'measurements') {
      options[kind] = requirePathValue(argv, index + 1, `--${kind}`);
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

/** Attach d8 when a measurement file exists; a null or missing file stays L1-only. */
function measuredSkill(skill, file) {
  if (file === null || !existsSync(file)) return skill;
  return applyMeasurement(skill, readMeasurementFile(file, { expectedSkill: skill.key }));
}

/** The `--all` measurement root. A per-skill file may be absent; the root may not. */
function resolveMeasurementDirectory(path) {
  const directory = resolve(path);
  if (!existsSync(directory)) {
    throw new MeasurementError(`measurements directory not found: ${directory}`);
  }
  if (!statSync(directory).isDirectory()) {
    throw new MeasurementError(`--all needs a measurements directory, not a file: ${directory}`);
  }
  return directory;
}

/** Single-skill measurement: the file itself, or `<dir>/<basename>.json`. */
function resolveSingleMeasurementFile(path, skillDir) {
  const target = resolve(path);
  if (!existsSync(target)) throw new MeasurementError(`measurements not found: ${target}`);
  if (!statSync(target).isDirectory()) return target;
  const file = join(target, `${basename(skillDir)}.json`);
  if (!existsSync(file)) throw new MeasurementError(`measurement not found: ${file}`);
  return file;
}

function scoreAll(root, measurementsDir = null) {
  const directories = findSkillDirectories(root);
  if (directories.length === 0) throw new ArgumentError(`no SKILL.md found under ${root}`);
  return directories.map(({ key, dir }) => {
    const skill = {
      key,
      ...scoreSkill({ skillDir: dir, skillsRoot: root, text: readSkillText(dir) })
    };
    const file = measurementsDir === null ? null : join(measurementsDir, `${key}.json`);
    return measuredSkill(skill, file);
  });
}

function scoreOne(skillDir, measurementFile = null) {
  const skill = {
    key: basename(skillDir),
    ...scoreSkill({
      skillDir,
      skillsRoot: discoverSkillsRoot(skillDir),
      text: readSkillText(skillDir)
    })
  };
  return measuredSkill(skill, measurementFile);
}

/** True when at least one skill carried a usable measurement. */
function anyMeasured(skills) {
  return skills.some((skill) => skill.effectMeasured === true);
}

function jsonSkills(skills) {
  return skills.map((skill) => ({
    key: skill.key,
    score: skill.score,
    effectScore: skill.effectScore ?? null,
    effectMeasured: skill.effectMeasured === true,
    composite: skill.composite ?? null,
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
      effectMeasured: anyMeasured(skills),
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
      effectMeasured: anyMeasured(skills),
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
    const measurementsDir =
      options.measurements === null ? null : resolveMeasurementDirectory(options.measurements);
    const skills = scoreAll(options.target, measurementsDir);
    if (options.check) return runCheck(options, skills);
    if (options.update) return runUpdate(options, skills);
    if (options.json) {
      printJson({
        ok: true,
        rubricVersion: RUBRIC_VERSION,
        effectMeasured: anyMeasured(skills),
        skills: jsonSkills(skills)
      });
    } else {
      process.stdout.write(formatAll(skills));
    }
    return 0;
  }
  const measurementFile =
    options.measurements === null
      ? null
      : resolveSingleMeasurementFile(options.measurements, options.target);
  const skill = scoreOne(options.target, measurementFile);
  if (options.json) {
    printJson({
      ok: true,
      rubricVersion: RUBRIC_VERSION,
      effectMeasured: anyMeasured([skill]),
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
  } else if (error instanceof MeasurementError) {
    process.stderr.write(`score: ${error.message}\n`);
    process.exitCode = 1;
  } else {
    process.stderr.write(`score: unexpected error: ${error?.stack ?? String(error)}\n`);
    process.exitCode = 2;
  }
}
