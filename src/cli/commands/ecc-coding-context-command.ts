/**
 * `peaks ecc coding-context` — select and compose the ECC coding capabilities
 * (rules, agents, skills) matching the language(s) of the code being written.
 */
import type { Command } from 'commander';
import {
  EccSourceError,
  resolveEccCodingContext,
  type EccCodingContextResult
} from 'peaks-loop-mut';
import { fail, ok } from 'peaks-loop-shared/result';
import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';

const COMMAND = 'ecc.coding-context';

type CodingContextOptions = {
  files?: string;
  languages?: string;
  project?: string;
  maxBytes?: string;
  json?: boolean;
};

type ParsedMaxBytes = { readonly ok: true; readonly value?: number } | { readonly ok: false };

function splitCsv(raw: string | undefined): string[] | undefined {
  if (raw === undefined) return undefined;
  const values = raw
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  return values.length > 0 ? values : undefined;
}

function parseMaxBytes(raw: string | undefined): ParsedMaxBytes {
  if (raw === undefined) return { ok: true };
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return { ok: false };
  const value = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(value) || value <= 0) return { ok: false };
  return { ok: true, value };
}

function refuseInvalidMaxBytes(io: ProgramIO, raw: string | undefined, asJson: boolean): void {
  printResult(
    io,
    fail(
      COMMAND,
      'INVALID_MAX_BYTES',
      `--max-bytes must be a positive integer (got "${String(raw)}")`,
      { maxBytes: raw ?? null },
      ['Pass --max-bytes with a positive integer, e.g. --max-bytes 48000.']
    ),
    asJson
  );
  process.exitCode = 1;
}

function refuseEmpty(io: ProgramIO, asJson: boolean): void {
  printResult(
    io,
    fail(
      COMMAND,
      'ECC_CODING_CONTEXT_EMPTY',
      'no language was detected from the given inputs',
      {},
      [
        'Pass --files <csv> and/or --languages <csv> so the ECC capabilities can be selected.',
        'Or pass --project <path> to detect languages from its manifests.'
      ]
    ),
    asJson
  );
  process.exitCode = 1;
}

function refuseError(io: ProgramIO, error: unknown, asJson: boolean): void {
  const missing = error instanceof EccSourceError;
  printResult(
    io,
    fail(
      COMMAND,
      missing ? 'ECC_PACKAGE_MISSING' : 'ECC_CODING_CONTEXT_FAILED',
      getErrorMessage(error),
      { source: missing ? error.failure : 'coding-context' },
      missing
        ? [
            'The `ecc-universal` dependency is not resolvable from this installation.',
            'Reinstall peaks-loop (`npm i -g peaks-loop@latest`) — the ECC rules and agents ship inside that dependency.'
          ]
        : ['Re-run with --files or --languages to narrow the selection.']
    ),
    asJson
  );
  process.exitCode = 1;
}

function successData(result: EccCodingContextResult) {
  return {
    languages: result.languages,
    frameworks: result.frameworks,
    rules: result.rules,
    agents: result.agents,
    skills: result.skills,
    bytes: result.bytes,
    truncated: result.truncated,
    block: result.block
  };
}

function successWarnings(result: EccCodingContextResult): string[] {
  if (result.unavailableAgents.length === 0) return [];
  return [
    `unavailable ECC agents (not shipped in this ecc-universal build): ${result.unavailableAgents.join(', ')}`
  ];
}

function successActions(result: EccCodingContextResult): string[] {
  return [
    result.truncated
      ? 'Block truncated to fit --max-bytes; re-run with a larger --max-bytes to inline more.'
      : 'Block fits the byte budget; prepend it to the implementer prompt.',
    'Inspect a selected agent with: peaks ecc show <name>'
  ];
}

function runEccCodingContext(io: ProgramIO, options: CodingContextOptions): void {
  const asJson = options.json === true;
  const parsed = parseMaxBytes(options.maxBytes);
  if (!parsed.ok) {
    refuseInvalidMaxBytes(io, options.maxBytes, asJson);
    return;
  }
  const files = splitCsv(options.files);
  const languages = splitCsv(options.languages);
  const projectRoot = options.project ?? process.cwd();
  try {
    const result = resolveEccCodingContext({
      ...(files !== undefined ? { files } : {}),
      ...(languages !== undefined ? { languages } : {}),
      projectRoot,
      ...(parsed.value !== undefined ? { maxBytes: parsed.value } : {})
    });
    if (result === null) {
      refuseEmpty(io, asJson);
      return;
    }
    printResult(
      io,
      ok(COMMAND, successData(result), successWarnings(result), successActions(result)),
      asJson
    );
  } catch (error: unknown) {
    refuseError(io, error, asJson);
  }
}

export function registerEccCodingContextCommand(ecc: Command, io: ProgramIO): void {
  addJsonOption(
    ecc
      .command('coding-context')
      .description(
        'Select and compose ECC coding rules, agents and skills for files, languages, or a project.'
      )
      .option('--files <csv>', 'comma-separated file paths to route to languages')
      .option('--languages <csv>', 'comma-separated language names (e.g. typescript,python)')
      .option('--project <path>', 'project root for manifest detection (default: cwd)')
      .option('--max-bytes <n>', 'byte budget for the composed block (default: 48000)')
  ).action((options: CodingContextOptions) => runEccCodingContext(io, options));
}
