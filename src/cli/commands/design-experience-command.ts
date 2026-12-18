/**
 * `peaks design experience-check` — deterministic validator for the P1
 * experience-evaluation JSON (HEART + triangulation + principles + states).
 * Advisory evidence: it never replaces `peaks design check --gate`.
 */
import type { Command } from 'commander';
import { fail, ok } from 'peaks-loop-shared/result';

import {
  ExperienceCheckInputError,
  runExperienceCheck
} from '../../services/design/experience-check.js';
import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';

const COMMAND = 'design.experience-check';

export interface DesignExperienceCliOptions {
  project?: string;
  input: string;
  json?: boolean;
}

export function runDesignExperienceCheck(options: DesignExperienceCliOptions, io: ProgramIO): void {
  const projectRoot = options.project ?? process.cwd();
  try {
    const outcome = runExperienceCheck({ projectRoot, inputPath: options.input });
    if (!outcome.ok) {
      printResult(
        io,
        fail(
          COMMAND,
          'DESIGN_EXPERIENCE_INVALID',
          'experience evaluation does not satisfy the HEART/triangulation contract',
          outcome,
          ['Fix the listed errors and rerun the check.']
        ),
        options.json === true
      );
      process.exitCode = 1;
      return;
    }
    printResult(
      io,
      ok(
        COMMAND,
        outcome.data,
        [...outcome.warnings],
        ['Advisory evidence only; peaks design check --gate remains the gate.']
      ),
      options.json === true
    );
  } catch (error) {
    const code =
      error instanceof ExperienceCheckInputError ? error.code : 'DESIGN_EXPERIENCE_FAILED';
    printResult(
      io,
      fail(COMMAND, code, getErrorMessage(error), { projectRoot }, [
        'Pass a readable experience-evaluation JSON inside the project root.'
      ]),
      options.json === true
    );
    process.exitCode = 1;
  }
}

export function registerDesignExperienceCommand(design: Command, io: ProgramIO): void {
  addJsonOption(
    design
      .command('experience-check')
      .description('Validate a judged experience-evaluation JSON (HEART, triangulation, states)')
      .requiredOption('--input <json>', 'experience-evaluation JSON under the project root')
      .option('--project <path>', 'project root (default: cwd)')
  ).action((options: DesignExperienceCliOptions) => runDesignExperienceCheck(options, io));
}
