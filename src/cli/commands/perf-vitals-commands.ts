/**
 * `peaks perf vitals script|summary` — Web Vitals helpers built on the pinned
 * `web-vitals` package. `script` generates a production reporter; `summary`
 * aggregates field JSON/JSONL records by p75 and official rating.
 */
import type { Command } from 'commander';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fail, ok } from 'peaks-loop-shared/result';

import { isInsidePath } from '../../shared/path-utils.js';
import { resolveProjectRootFromCwd } from '../../services/perf/perf-baseline-service.js';
import {
  WebVitalsSnippetError,
  normalizeWebVitalsEndpoint,
  normalizeWebVitalsFormat,
  normalizeWebVitalsSampleRate,
  renderWebVitalsSnippet
} from '../../services/perf/web-vitals-snippet.js';
import {
  WebVitalsSummaryError,
  parseWebVitalsRecords,
  summarizeWebVitalsRecords
} from '../../services/perf/web-vitals-summary.js';
import { readWebVitalsPackageVersion } from '../../services/web/web-vitals-package.js';
import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';

type VitalsScriptOptions = {
  readonly endpoint: string;
  readonly out?: string;
  readonly format?: string;
  readonly sampleRate?: string;
  readonly force?: boolean;
  readonly project?: string;
  readonly json?: boolean;
};

type VitalsSummaryOptions = {
  readonly input: string;
  readonly project?: string;
  readonly json?: boolean;
};

const DEFAULT_SAMPLE_RATE = 100;
// eslint-disable-next-line no-magic-numbers -- 10 MiB cap for field-record inputs
const MAX_INPUT_BYTES = 10 * 1024 * 1024;
const SCRIPT_COMMAND = 'perf.vitals.script';
const SUMMARY_COMMAND = 'perf.vitals.summary';

function rootFor(options: { readonly project?: string }): string {
  return options.project !== undefined
    ? resolve(options.project)
    : resolveProjectRootFromCwd(process.cwd());
}

function parseSampleRate(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_SAMPLE_RATE;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new WebVitalsSnippetError(
      'VITALS_SAMPLE_RATE_INVALID',
      'sample rate must be an integer from 0 to 100'
    );
  }
  return normalizeWebVitalsSampleRate(Number(trimmed));
}

interface RefusalInput {
  readonly code: string;
  readonly message: string;
  readonly data: Record<string, unknown>;
  readonly nextActions: readonly string[];
}

function refuse(io: ProgramIO, command: string, asJson: boolean, refusal: RefusalInput): void {
  printResult(
    io,
    fail(command, refusal.code, refusal.message, refusal.data, refusal.nextActions as string[]),
    asJson
  );
  process.exitCode = 1;
}

type ScriptWriteOutcome =
  | {
      readonly ok: true;
      readonly outPath: string;
      readonly written: boolean;
      readonly changed: boolean;
    }
  | { readonly ok: false; readonly code: string; readonly message: string };

function prepareScriptFile(
  projectRoot: string,
  out: string,
  script: string,
  force: boolean
): ScriptWriteOutcome {
  const outPath = resolve(projectRoot, out);
  if (!isInsidePath(outPath, projectRoot)) {
    return {
      ok: false,
      code: 'VITALS_OUT_PATH_ESCAPE',
      message: '--out must resolve inside the project root'
    };
  }
  const existing = existsSync(outPath) ? readFileSync(outPath, 'utf8') : null;
  const changed = existing !== script;
  if (existing !== null && changed && !force) {
    return {
      ok: false,
      code: 'VITALS_OUT_EXISTS',
      message: `${out} already exists with different content; re-run with --force to replace it`
    };
  }
  if (changed) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, script, 'utf8');
  }
  return { ok: true, outPath, written: changed, changed };
}

function scriptData(input: {
  readonly format: string;
  readonly endpoint: string;
  readonly sampleRate: number;
  readonly script: string;
  readonly outcome: ScriptWriteOutcome | null;
}): Record<string, unknown> {
  const version = readWebVitalsPackageVersion();
  const outPath = input.outcome?.ok === true ? input.outcome.outPath : null;
  const base: Record<string, unknown> = {
    format: input.format,
    endpoint: input.endpoint,
    sampleRate: input.sampleRate,
    webVitalsVersion: version,
    bytes: Buffer.byteLength(input.script, 'utf8'),
    outPath,
    written: input.outcome?.ok === true ? input.outcome.written : false,
    changed: input.outcome?.ok === true ? input.outcome.changed : false
  };
  return outPath === null ? { ...base, script: input.script } : base;
}

function runVitalsScript(io: ProgramIO, options: VitalsScriptOptions): void {
  const asJson = options.json === true;
  const projectRoot = rootFor(options);
  try {
    const endpoint = normalizeWebVitalsEndpoint(options.endpoint);
    const format = normalizeWebVitalsFormat(options.format ?? 'module');
    const sampleRate = parseSampleRate(options.sampleRate);
    const script = renderWebVitalsSnippet({ endpoint, format, sampleRate });
    let outcome: ScriptWriteOutcome | null = null;
    if (options.out !== undefined) {
      outcome = prepareScriptFile(projectRoot, options.out, script, options.force === true);
      if (!outcome.ok) {
        refuse(io, SCRIPT_COMMAND, asJson, {
          code: outcome.code,
          message: outcome.message,
          data: { projectRoot },
          nextActions: [
            'Pass a relative --out path inside the project root, or use --force for an existing file.'
          ]
        });
        return;
      }
    }
    const data = scriptData({ format, endpoint, sampleRate, script, outcome });
    const nextActions =
      outcome === null
        ? ['Pass --out <file> to write the reporter into the project instead of printing it.']
        : [];
    printResult(io, ok(SCRIPT_COMMAND, data, [], nextActions), asJson);
  } catch (error) {
    const code = error instanceof WebVitalsSnippetError ? error.code : 'VITALS_SCRIPT_FAILED';
    refuse(io, SCRIPT_COMMAND, asJson, {
      code,
      message: getErrorMessage(error),
      data: { projectRoot },
      nextActions: []
    });
  }
}

function readSummaryInput(inputPath: string): string {
  const size = statSync(inputPath).size;
  if (size > MAX_INPUT_BYTES) {
    throw new WebVitalsSummaryError(
      'VITALS_SUMMARY_TOO_LARGE',
      `input is larger than ${String(MAX_INPUT_BYTES)} bytes`
    );
  }
  return readFileSync(inputPath, 'utf8');
}

function runVitalsSummary(io: ProgramIO, options: VitalsSummaryOptions): void {
  const asJson = options.json === true;
  const projectRoot = rootFor(options);
  const inputPath = resolve(projectRoot, options.input);
  try {
    const records = parseWebVitalsRecords(readSummaryInput(inputPath));
    const summary = summarizeWebVitalsRecords(records);
    printResult(
      io,
      ok(
        SUMMARY_COMMAND,
        { ...summary, inputPath },
        [],
        ['Supplemental evidence only; verify the source and keep the quality gate verdict.']
      ),
      asJson
    );
  } catch (error) {
    const code = error instanceof WebVitalsSummaryError ? error.code : 'VITALS_SUMMARY_FAILED';
    refuse(io, SUMMARY_COMMAND, asJson, {
      code,
      message: getErrorMessage(error),
      data: { projectRoot, inputPath },
      nextActions: [
        'Pass a readable JSON array, single metric object, or JSONL of {name, value} records.'
      ]
    });
  }
}

/** Mount `peaks perf vitals …` onto the existing `peaks perf` group. */
export function registerPerfVitalsCommands(perf: Command, io: ProgramIO): void {
  const vitals = perf
    .command('vitals')
    .description('Web Vitals helpers backed by the pinned web-vitals package');

  addJsonOption(
    vitals
      .command('script')
      .description(
        'Generate a Web Vitals browser reporter using web-vitals (module import or embedded IIFE).'
      )
      .requiredOption(
        '--endpoint <url>',
        'reporter endpoint: an http(s) URL without credentials or a relative /path'
      )
      .option('--out <file>', 'write the script inside the project root instead of stdout')
      .option('--format <format>', 'output format: module or iife', 'module')
      .option('--sample-rate <percent>', 'integer sampling percentage from 0 to 100', '100')
      .option('--force', 'replace an existing --out file whose content differs', false)
      .option('--project <path>', 'project root for --out containment (default: git root or cwd)')
  ).action((options: VitalsScriptOptions) => runVitalsScript(io, options));

  addJsonOption(
    vitals
      .command('summary')
      .description(
        'Summarize Web Vitals JSON/JSONL records by p75 and official good/needs-improvement/poor rating.'
      )
      .requiredOption('--input <file>', 'JSON array, single metric object, or JSONL file')
      .option('--project <path>', 'project root for a relative --input (default: git root or cwd)')
  ).action((options: VitalsSummaryOptions) => runVitalsSummary(io, options));
}
