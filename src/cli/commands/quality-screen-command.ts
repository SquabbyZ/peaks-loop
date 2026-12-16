/**
 * `peaks quality screen` — internal Clipy screen-evidence wrapper.
 *
 * The quality skills call this on the person's behalf to read a Clipy
 * recording (metadata, transcript, summary, moments, browser diagnostics,
 * interaction timeline), replay a recorded flow as a supplemental signal, or
 * read a local Clipy bundle. Each run writes its evidence under the session's
 * quality directory; the LLM never pastes raw transcript output into context.
 * Cloud actions need `--allow-external`; the local bundle read needs no consent.
 */

import type { Command } from 'commander';
import { fail, getErrorMessage, ok, type ResultEnvelope } from 'peaks-loop-shared/result';

import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import { runQualityTool } from '../../services/quality/quality-tool-adapters.js';
import { CLIPY_SCREEN_ACTIONS } from '../../services/quality/quality-screen-args.js';
import type {
  ClipyScreenAction,
  ToolRunOptions,
  ToolRunReport
} from '../../services/quality/quality-tool-types.js';
import { QualityInputError } from '../../services/quality/quality-types.js';

type ScreenOptions = {
  project?: string;
  json?: boolean;
  marksOnly?: boolean;
  errors?: boolean;
  console?: boolean;
  network?: boolean;
  status?: string;
  types?: string;
  plan?: boolean;
  upload?: boolean;
  limit?: number;
  url?: string;
  allowExternal?: boolean;
  reuse?: string;
};

function subjectOptions(
  action: string,
  subject: string | undefined,
  options: ScreenOptions
): ToolRunOptions {
  if (action === 'search' || action === 'memory-search') return { query: subject };
  if (action === 'context-read') return { bundlePath: subject };
  if (action === 'list') return { limit: options.limit };
  if (action === 'diagnostics') {
    return {
      recording: subject,
      errorsOnly: options.errors,
      consoleLogs: options.console,
      networkOnly: options.network,
      httpStatus: options.status
    };
  }
  if (action === 'transcript') return { recording: subject, marksOnly: options.marksOnly };
  if (action === 'interactions') {
    return { recording: subject, interactionTypes: options.types };
  }
  if (action === 'recheck') {
    return {
      recording: subject,
      url: options.url,
      plan: options.plan,
      noUpload: options.upload === false
    };
  }
  return { recording: subject };
}

function screenRunOptions(
  action: string,
  subject: string | undefined,
  options: ScreenOptions
): ToolRunOptions {
  return {
    screenAction: action as ClipyScreenAction,
    ...subjectOptions(action, subject, options),
    allowExternal: options.allowExternal,
    reuse: options.reuse
  };
}

function screenEnvelope(report: ToolRunReport): ResultEnvelope<ToolRunReport> {
  if (report.status === 'pass')
    return { ...ok('quality.screen', report), code: 'QUALITY_TOOL_PASS' };
  return {
    ...fail('quality.screen', report.reasonCode ?? 'QUALITY_TOOL_NOT_RUN', report.message, report),
    code: report.reasonCode ?? 'QUALITY_TOOL_NOT_RUN'
  };
}

async function runScreenAction(
  io: ProgramIO,
  action: string,
  subject: string | undefined,
  options: ScreenOptions
): Promise<void> {
  const asJson = options.json ?? false;
  try {
    const report = await runQualityTool({
      id: 'clipy',
      projectRoot: options.project ?? process.cwd(),
      options: screenRunOptions(action, subject, options)
    });
    printResult(io, screenEnvelope(report), asJson);
    process.exitCode = report.status === 'pass' ? 0 : 2;
  } catch (error) {
    printResult(
      io,
      fail(
        'quality.screen',
        error instanceof QualityInputError ? error.code : 'QUALITY_TOOL_ERROR',
        getErrorMessage(error),
        { status: 'not-run' }
      ),
      asJson
    );
    process.exitCode = 2;
  }
}

export function registerScreenCommand(quality: Command, io: ProgramIO): void {
  addJsonOption(
    quality
      .command('screen')
      .description('Internal: capture Clipy screen-recording evidence (skills call this)')
      .argument('<action>', `one of: ${CLIPY_SCREEN_ACTIONS.join(', ')}`)
      .argument('[subject]', 'recording id or share URL, search query, or local bundle path')
      .option('--marks-only', 'transcript only: drop [auto] instrumentation lines')
      .option('--errors', 'diagnostics only: only failed requests and errors')
      .option('--console', 'diagnostics only: include console logs')
      .option('--network', 'diagnostics only: include network requests')
      .option('--status <code>', 'diagnostics only: network status filter such as 5xx or failed')
      .option('--types <list>', 'interactions only: comma-separated event types')
      .option('--plan', 'recheck only: list recorded steps without driving Chrome')
      .option('--no-upload', 'recheck only: keep the recheck proof on this machine')
      .option('--limit <n>', 'list only: how many recent recordings', (value) =>
        Number.parseInt(value, 10)
      )
      .option('--url <start-url>', 'recheck only: the start URL to replay from')
      .option('--allow-external', 'consent to reach the Clipy service for this run only')
      .option('--reuse <path>', 'reuse evidence only when the tool version still matches')
      .option('--project <path>', 'target project root (default: cwd)')
  ).action((action: string, subject: string | undefined, options: ScreenOptions) =>
    runScreenAction(io, action, subject, options)
  );
}
