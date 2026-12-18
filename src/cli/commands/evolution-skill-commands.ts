/**
 * `peaks evolution skill-hash` + `peaks evolution skill-validate` — the
 * stage-B CLI replacement for the stage-C skill failure-repair validator.
 *
 * The records live under `.peaks/skills/evolution/<skill>/`; the contract is
 * documented in `skills/peaks-maker/references/skill-evolution-loop.md`.
 */

import type { Command } from 'commander';
import { fail, ok } from 'peaks-loop-shared/result';

import { hashSkillEvolutionAssets } from '../../services/evolution/skill-evolution-hash.js';
import { validateSkillEvolution } from '../../services/evolution/skill-evolution-runner.js';
import { SKILL_EVOLUTION_DEFAULT_MIN_SCORE } from '../../services/evolution/skill-evolution-types.js';
import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import { reportFailure, resolveEvolutionProjectRoot } from './evolution-command-shared.js';

export interface SkillHashOptions {
  project?: string;
  json?: boolean;
}

export interface SkillValidateOptions {
  project?: string;
  skill: string;
  minScore?: string;
  json?: boolean;
}

function parseMinScore(raw: string | undefined): number | null {
  if (raw === undefined) return SKILL_EVOLUTION_DEFAULT_MIN_SCORE;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function emitInvalidMinScore(options: SkillValidateOptions, io: ProgramIO): void {
  printResult(
    io,
    fail(
      'evolution.skill-validate',
      'EVOLUTION_SKILL_INVALID_ARGUMENT',
      `--min-score must be a number (got "${options.minScore ?? ''}")`,
      { minScore: options.minScore ?? null },
      ['Pass a numeric --min-score (default 92).']
    ),
    options.json
  );
  process.exitCode = 1;
}

function emitValidationFailure(
  result: Awaited<ReturnType<typeof validateSkillEvolution>>,
  io: ProgramIO,
  asJson: boolean | undefined
): void {
  printResult(
    io,
    fail(
      'evolution.skill-validate',
      'EVOLUTION_SKILL_VALIDATION_FAILED',
      `skill evolution records failed validation (${result.errors.length} error(s))`,
      result,
      ['Fix the listed record errors and rerun peaks evolution skill-validate.']
    ),
    asJson
  );
  process.exitCode = 1;
}

/** Action body for `peaks evolution skill-hash`. */
export function runSkillHash(paths: string[], options: SkillHashOptions, io: ProgramIO): void {
  try {
    const result = hashSkillEvolutionAssets({
      projectRoot: resolveEvolutionProjectRoot(options.project),
      paths
    });
    if (!result.ok) {
      printResult(
        io,
        fail(
          'evolution.skill-hash',
          'EVOLUTION_SKILL_HASH_FAILED',
          'one or more asset paths could not be hashed',
          result,
          ['Pass project-relative paths that exist inside the project root.']
        ),
        options.json
      );
      process.exitCode = 1;
      return;
    }
    printResult(io, ok('evolution.skill-hash', result, [], []), options.json);
  } catch (error) {
    reportFailure({
      io,
      command: 'evolution.skill-hash',
      code: 'EVOLUTION_SKILL_HASH_FAILED',
      error,
      data: { paths },
      nextActions: ['Verify the paths and the project root.'],
      asJson: options.json
    });
  }
}

/** Action body for `peaks evolution skill-validate`. */
export function runSkillValidate(options: SkillValidateOptions, io: ProgramIO): void {
  const minScore = parseMinScore(options.minScore);
  if (minScore === null) {
    emitInvalidMinScore(options, io);
    return;
  }
  try {
    const result = validateSkillEvolution({
      projectRoot: resolveEvolutionProjectRoot(options.project),
      skill: options.skill,
      minScore
    });
    if (!result.ok) {
      emitValidationFailure(result, io, options.json);
      return;
    }
    printResult(io, ok('evolution.skill-validate', result, [], []), options.json);
  } catch (error) {
    reportFailure({
      io,
      command: 'evolution.skill-validate',
      code: 'EVOLUTION_SKILL_VALIDATION_FAILED',
      error,
      data: { skill: options.skill },
      nextActions: ['Verify the skill name, project root and record files.'],
      asJson: options.json
    });
  }
}

/** Register the stage-B skill-evolution commands on the `evolution` parent. */
export function registerSkillEvolutionCommands(evolution: Command, io: ProgramIO): void {
  addJsonOption(
    evolution
      .command('skill-hash')
      .description('Hash frozen evaluator assets (sha256) before a skill optimization')
      .argument('<paths...>', 'project-relative asset paths to hash')
      .option('--project <path>', 'project root (default: cwd)')
  ).action((paths: string[], options: SkillHashOptions) => runSkillHash(paths, options, io));

  addJsonOption(
    evolution
      .command('skill-validate')
      .description('Validate skill failure-repair case and decision records')
      .requiredOption('--skill <name>', 'skill name under .peaks/skills/evolution/')
      .option('--project <path>', 'project root (default: cwd)')
      .option(
        '--min-score <n>',
        `strict minimum candidate score for kept decisions (default ${SKILL_EVOLUTION_DEFAULT_MIN_SCORE})`
      )
  ).action((options: SkillValidateOptions) => runSkillValidate(options, io));
}
