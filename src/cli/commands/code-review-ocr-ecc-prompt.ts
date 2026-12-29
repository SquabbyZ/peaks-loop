/**
 * `peaks code-review ocr-ecc-prompt` — compose the OCR delegation packet with
 * the materialized ECC language reviewers that match the packet's reviewed
 * languages.
 *
 * Dynamic by default: every reviewed language routes to its ECC reviewer and
 * unmatched languages route to the general fallback reviewer. `--agent <name>`
 * overrides the dynamic plan with one explicit reviewer. The composed prompt is
 * returned inline, or written inside the project root with `--out`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Command } from 'commander';
import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import { fail, ok } from 'peaks-loop-shared/result';
import {
  OcrEccReviewPromptError,
  buildOcrEccReviewPrompt,
  type BuildOcrEccReviewPromptResult,
  type DelegatePacket
} from 'peaks-loop-mut';
import { isInsidePath, stableRealPath } from '../../shared/path-utils.js';

const COMMAND = 'code-review.ocr-ecc-prompt';

const ECC_INSTALL_ACTION =
  'Run `peaks ecc install --json` to materialize the ECC agents, then re-run this verb.';

const PACKET_REWRITE_ACTION =
  'Write the delegation packet with `peaks code-review run-ocr-18 --delegate --rid <rid> --json`.';

const ECC_ERROR_CODES = new Set([
  'ECC_AGENTS_NOT_MATERIALIZED',
  'ECC_AGENT_UNKNOWN',
  'ECC_AGENT_EMPTY'
]);

const PACKET_STATES = new Set([
  'no-routed-language',
  'unsupported-files-only',
  'ocr-unavailable',
  'awaiting-envelope'
]);

type PromptOptions = {
  packet: string;
  agent?: string;
  out?: string;
  project?: string;
  json?: boolean;
};

type Refusal = { readonly code: string; readonly message: string };

type PacketReading =
  | { readonly ok: true; readonly packet: DelegatePacket; readonly packetPath: string }
  | ({ readonly ok: false } & Refusal);

type BuildOutcome =
  | { readonly ok: true; readonly built: BuildOcrEccReviewPromptResult }
  | ({ readonly ok: false } & Refusal);

type SuccessPayload = {
  readonly packetPath: string;
  readonly built: BuildOcrEccReviewPromptResult;
  readonly outPath: string | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function hasDetectionShape(record: Record<string, unknown>): boolean {
  const detection = asRecord(record['detection']);
  return (
    detection !== null &&
    Array.isArray(detection['languages']) &&
    typeof detection['changed_file_count'] === 'number' &&
    Array.isArray(detection['unsupported_files'])
  );
}

/** Shape check for the fields the prompt composer reads; the packet is untrusted input. */
function hasPacketShape(record: Record<string, unknown>): boolean {
  return (
    typeof record['rid'] === 'string' &&
    typeof record['session'] === 'string' &&
    asRecord(record['git']) !== null &&
    hasDetectionShape(record) &&
    Array.isArray(record['selected_files']) &&
    Array.isArray(record['excluded_files']) &&
    Array.isArray(record['rules']) &&
    Array.isArray(record['warnings'])
  );
}

function packetPathProblem(projectRoot: string, packetInput: string): string | null {
  if (!existsSync(projectRoot)) return `project root does not exist: ${projectRoot}`;
  const packetPath = resolve(projectRoot, packetInput);
  if (!existsSync(packetPath)) return `packet does not exist: ${packetPath}`;
  if (!isInsidePath(stableRealPath(packetPath), stableRealPath(projectRoot))) {
    return `packet is outside the project root: ${packetPath}`;
  }
  return null;
}

function parsePacketRecord(
  packetPath: string
): { readonly record: Record<string, unknown> } | Refusal {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(packetPath, 'utf8')) as unknown;
  } catch (error: unknown) {
    return {
      code: 'PACKET_INVALID',
      message: `packet is not readable JSON: ${packetPath} (${getErrorMessage(error)})`
    };
  }
  const record = asRecord(raw);
  if (record === null || record['schema_version'] !== '1' || record['mode'] !== 'delegate') {
    return {
      code: 'PACKET_INVALID',
      message: `not a delegation packet (schema_version 1, mode delegate): ${packetPath}`
    };
  }
  return { record };
}

function readDelegatePacket(projectRoot: string, packetInput: string): PacketReading {
  const pathProblem = packetPathProblem(projectRoot, packetInput);
  if (pathProblem !== null) return { ok: false, code: 'PACKET_INVALID', message: pathProblem };
  const packetPath = resolve(projectRoot, packetInput);
  const parsed = parsePacketRecord(packetPath);
  if ('code' in parsed) return { ok: false, ...parsed };
  const state = parsed.record['state'];
  if (typeof state !== 'string' || !PACKET_STATES.has(state)) {
    return {
      ok: false,
      code: 'PACKET_INVALID',
      message: `packet has no recognised state: ${packetPath}`
    };
  }
  if (state !== 'awaiting-envelope') {
    return {
      ok: false,
      code: 'PACKET_NOT_REVIEWABLE',
      message: `packet state is ${state}: there is no delegated review awaiting an envelope`
    };
  }
  if (!hasPacketShape(parsed.record)) {
    return {
      ok: false,
      code: 'PACKET_INVALID',
      message: `packet is missing required delegation fields: ${packetPath}`
    };
  }
  return { ok: true, packet: parsed.record as unknown as DelegatePacket, packetPath };
}

function buildPrompt(packet: DelegatePacket, agentName: string | undefined): BuildOutcome {
  try {
    return {
      ok: true,
      built: buildOcrEccReviewPrompt({
        packet,
        ...(agentName !== undefined ? { agentName } : {})
      })
    };
  } catch (error: unknown) {
    if (error instanceof OcrEccReviewPromptError) {
      return { ok: false, code: error.code, message: error.message };
    }
    return { ok: false, code: 'PROMPT_BUILD_FAILED', message: getErrorMessage(error) };
  }
}

function buildFailureActions(code: string): string[] {
  return ECC_ERROR_CODES.has(code)
    ? [ECC_INSTALL_ACTION]
    : ['Fix the packet or materialized agent, then re-run this verb.'];
}

function refused(
  io: ProgramIO,
  options: PromptOptions,
  refusal: Refusal,
  nextActions: string[]
): void {
  printResult(
    io,
    fail(COMMAND, refusal.code, refusal.message, { state: 'prompt-refused' }, nextActions),
    options.json
  );
  process.exitCode = 1;
}

function resolveOutPath(projectRoot: string, out: string): string | null {
  const outPath = resolve(projectRoot, out);
  return isInsidePath(outPath, projectRoot) ? outPath : null;
}

function writePrompt(
  io: ProgramIO,
  options: PromptOptions,
  prompt: string,
  outPath: string
): boolean {
  try {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, prompt, 'utf8');
    return true;
  } catch (error: unknown) {
    refused(io, options, { code: 'OUT_WRITE_FAILED', message: getErrorMessage(error) }, [
      'Check that the output path is writable.'
    ]);
    return false;
  }
}

function printSuccess(io: ProgramIO, options: PromptOptions, payload: SuccessPayload): void {
  const { packetPath, built, outPath } = payload;
  const data = {
    packetPath,
    ...(outPath !== null ? { promptPath: outPath } : { prompt: built.prompt }),
    bytes: built.bytes,
    agents: built.agents,
    languages: built.languages,
    unmatchedLanguages: built.unmatchedLanguages
  };
  printResult(
    io,
    ok(
      COMMAND,
      data,
      [],
      [
        'Give this prompt to the reviewing agent, then record its findings:',
        `peaks code-review ocr-delegate-record --packet ${packetPath} --envelope <path to the findings envelope file> --json`
      ]
    ),
    options.json
  );
}

function runOcrEccPrompt(io: ProgramIO, options: PromptOptions): void {
  const projectRoot = resolve(options.project ?? process.cwd());
  const read = readDelegatePacket(projectRoot, options.packet);
  if (!read.ok) {
    refused(io, options, read, [PACKET_REWRITE_ACTION]);
    return;
  }
  const outPath = options.out === undefined ? null : resolveOutPath(projectRoot, options.out);
  if (outPath === null && options.out !== undefined) {
    refused(
      io,
      options,
      {
        code: 'OUT_OUTSIDE_PROJECT',
        message: `--out must resolve inside the project root: ${options.out}`
      },
      ['Pick an output path inside the project root.']
    );
    return;
  }
  const outcome = buildPrompt(read.packet, options.agent);
  if (!outcome.ok) {
    refused(io, options, outcome, buildFailureActions(outcome.code));
    return;
  }
  if (outPath !== null && !writePrompt(io, options, outcome.built.prompt, outPath)) return;
  printSuccess(io, options, { packetPath: read.packetPath, built: outcome.built, outPath });
}

export function registerOcrEccPromptCommand(codeReview: Command, io: ProgramIO): void {
  addJsonOption(
    codeReview
      .command('ocr-ecc-prompt')
      .description(
        'Compose the OCR delegation packet with the materialized ECC language reviewers matching ' +
          'the reviewed files. Dynamic by default; --agent picks one reviewer; --out writes the prompt.'
      )
      .requiredOption(
        '--packet <path>',
        'the delegation packet written by `run-ocr-18 --delegate --rid <rid>`'
      )
      .option(
        '--agent <name>',
        'explicit materialized ECC reviewer name (disables dynamic routing)'
      )
      .option('--out <file>', 'write the prompt to this file inside the project root')
      .option('--project <path>', 'target project root (defaults to cwd)')
  ).action((options: PromptOptions) => {
    runOcrEccPrompt(io, options);
  });
}
