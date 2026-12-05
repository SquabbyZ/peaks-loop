/**
 * `peaks api check` — the API contract checker (P2) and compatibility gate (P6).
 *
 * A new top-level `api` group: `scan api-diff` is a READ-ONLY scan, while
 * `api check` is a verdict-bearing gate with fixed exit codes, so the two
 * command families stay separate. `scan api-diff` is not renamed or moved.
 *
 * The action below owns the process exit code; the services stay pure so tests
 * can call them without touching `process.exitCode`.
 */

import type { Command } from 'commander';
import { fail, ok, type ResultEnvelope } from 'peaks-loop-shared/result';

import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import {
  checkApiDocument,
  formatApiCheckReport
} from '../../services/api-check/api-check-service.js';
import { checkApiDiff, formatApiDiffReport } from '../../services/api-check/api-check-diff.js';
import {
  ApiCheckInputError,
  type ApiCheckReport,
  type ApiDiffCompatible,
  type ApiDiffReport
} from '../../services/api-check/api-check-types.js';

const RULE_HELP = [
  '  API001  response envelope shape (ok/data for success, ok/error for failure)',
  '  API002  status-code semantics (201 Location, 204 without a body)',
  '  API003  stable SCREAMING_SNAKE_CASE error.code enum',
  '  API004  Idempotency-Key on POST creates',
  '  API005  cursor pagination with a capped limit',
  '  API006  major version in every path (/v1/...)',
  '  API007  additionalProperties: false on every object schema',
  '  API008  endpoint completeness (operationId, request/response/error schemas)',
  '  API009  Retry-After on 429',
  '  API010  Deprecation + Sunset headers on deprecated operations',
  '  API011  no secret plaintext in response schemas',
  '  API012  ISO 8601 UTC timestamps',
  '  API013  integer minor-unit money'
];

const DIFF_HELP = [
  'Compare two documents (breaking changes exit 1 with a stable reason code):',
  '  DIFF001  endpoint removed                 DIFF006  status code removed',
  '  DIFF002  response field removed           DIFF007  cursor format changed',
  '  DIFF003  field type changed               DIFF008  request field removed',
  '  DIFF004  request field became required    DIFF009  enum value removed',
  '  DIFF005  response field became non-nullable',
  'Compatible additions (new optional field, endpoint or error code) exit 0 and are labelled compatible.'
];

const CHECK_HELP = [
  'Rules (fixed IDs; new rules are additions only):',
  ...RULE_HELP,
  '',
  '--diff rules:',
  ...DIFF_HELP,
  '',
  'Exit codes:',
  '  0  no violations / no breaking changes',
  '  1  violations / breaking changes found',
  '  2  a document could not be evaluated (API_CHECK_UNEVALUABLE); two or more',
  '     discoverable documents is API_CHECK_AMBIGUOUS_DOCUMENT (also exit 2)',
  '',
  'Default document discovery (when neither <doc> nor --doc is given):',
  '  1. openapi|swagger .json/.yaml/.yml under the project root',
  '  2. the same names under docs/, api/, openapi/, spec/, docs/api/, packages/contracts/',
  '  3. a depth-4 walk for openapi*.{json,yaml,yml} and *.openapi.{json,yaml,yml}',
  '     (a migrations/ directory is skipped)',
  '  More than one match is unevaluable (exit 2); name one explicitly with --doc.'
].join('\n');

const UNEVALUABLE_NEXT_ACTION =
  'Name an OpenAPI 3.0/3.1 JSON or YAML document explicitly, or keep exactly one discoverable under the project root.';
const AMBIGUOUS_NEXT_ACTION =
  'Pass --doc <path> (or the positional argument) to name exactly one document.';
const AMBIGUOUS_DOCUMENT_CODE = 'API_CHECK_AMBIGUOUS_DOCUMENT';
const DIFF_NEXT_ACTION =
  'Move the breaking change behind a new major version, or keep the old shape additive for the current one.';

/**
 * The public code for an unevaluable run: a named ambiguity keeps its own
 * stable code so a caller can branch on "two documents" without parsing the
 * message; every other unevaluable reason keeps the published
 * `API_CHECK_UNEVALUABLE` code. Exit status stays 2 for both.
 */
function unevaluableCode(error: ApiCheckInputError): string {
  return error.reason === 'AMBIGUOUS_DOCUMENTS' ? AMBIGUOUS_DOCUMENT_CODE : error.code;
}

function unevaluableNextActions(error: ApiCheckInputError): string[] {
  return error.reason === 'AMBIGUOUS_DOCUMENTS'
    ? [AMBIGUOUS_NEXT_ACTION, UNEVALUABLE_NEXT_ACTION]
    : [UNEVALUABLE_NEXT_ACTION];
}

type CheckOptions = {
  doc?: string;
  diff?: string[];
  project?: string;
  json?: boolean;
};

function violationEnvelope(report: ApiCheckReport): ResultEnvelope<ApiCheckReport> {
  if (report.violations.length === 0) {
    return { ...ok('api.check', report), code: 'API_CHECK_OK' };
  }
  return fail(
    'api.check',
    'API_CHECK_VIOLATIONS',
    `${report.violations.length} API violation(s) found`,
    report,
    ['Fix each listed violation in the OpenAPI document, then run the check again.']
  );
}

function compatibleNote(entry: ApiDiffCompatible): string {
  return `兼容变更 (compatible change): ${entry.location} — ${entry.message}`;
}

function diffEnvelope(report: ApiDiffReport): ResultEnvelope<ApiDiffReport> {
  if (report.breaking.length === 0) {
    return {
      ...ok('api.check', report, [], report.compatible.map(compatibleNote)),
      code: 'API_CHECK_DIFF_OK'
    };
  }
  return fail(
    'api.check',
    'API_CHECK_DIFF_BREAKING',
    `${report.breaking.length} breaking API change(s) found`,
    report,
    [
      ...report.breaking.map((entry) => `${entry.code} ${entry.location}: ${entry.message}`),
      DIFF_NEXT_ACTION
    ]
  );
}

function reportUnevaluable(
  io: ProgramIO,
  asJson: boolean,
  error: ApiCheckInputError,
  documentFile: string | null = null
): void {
  if (asJson) {
    printResult(
      io,
      fail(
        'api.check',
        unevaluableCode(error),
        error.message,
        {
          document: { file: documentFile },
          // A skipped check is NOT a clean one: null (not an empty array) so a
          // consumer summing `violations` cannot read "0" as a pass.
          skipped: true as const,
          violations: null,
          rulesEvaluated: null,
          candidates: error.candidates
        },
        unevaluableNextActions(error)
      ),
      true
    );
  } else {
    io.stderr(`${unevaluableCode(error)}: ${error.message}`);
    for (const action of unevaluableNextActions(error)) io.stderr(`- ${action}`);
  }
  process.exitCode = 2;
}

function asInputError(error: unknown): ApiCheckInputError {
  return error instanceof ApiCheckInputError
    ? error
    : new ApiCheckInputError('CHECK_FAILED', getErrorMessage(error));
}

function runCheck(io: ProgramIO, docPath: string | undefined, options: CheckOptions): void {
  const asJson = options.json ?? false;
  const projectRoot = options.project ?? process.cwd();
  try {
    const report = checkApiDocument({ projectRoot, docPath });
    if (asJson) printResult(io, violationEnvelope(report), true);
    else io.stdout(`${formatApiCheckReport(report)}\n`);
    process.exitCode = report.violations.length === 0 ? 0 : 1;
  } catch (error) {
    reportUnevaluable(io, asJson, asInputError(error), docPath ?? null);
  }
}

function runDiff(io: ProgramIO, paths: readonly string[], options: CheckOptions): void {
  const asJson = options.json ?? false;
  const projectRoot = options.project ?? process.cwd();
  try {
    if (paths.length !== 2) {
      throw new ApiCheckInputError(
        'DIFF_ARITY',
        `peaks api check --diff requires exactly two documents: <base> <head> (received ${paths.length})`
      );
    }
    const [basePath, headPath] = paths;
    const report = checkApiDiff({
      projectRoot,
      basePath: basePath ?? '',
      headPath: headPath ?? ''
    });
    if (asJson) printResult(io, diffEnvelope(report), true);
    else io.stdout(`${formatApiDiffReport(report)}\n`);
    process.exitCode = report.breaking.length === 0 ? 0 : 1;
  } catch (error) {
    reportUnevaluable(io, asJson, asInputError(error));
  }
}

export function registerApiCheckCommands(program: Command, io: ProgramIO): void {
  const api = program
    .command('api')
    .description('API contract checks (OpenAPI 3.0/3.1 to the fixed API001–API013 rule set)');

  addJsonOption(
    api
      .command('check')
      .description(
        'Check an OpenAPI 3.0/3.1 document (.json/.yaml/.yml) against API001–API013, or ' +
          'compare two documents with --diff. Exit 0 = clean, 1 = violations/breaking, ' +
          '2 = unevaluable (API_CHECK_UNEVALUABLE). Read-only: writes no file.'
      )
      .argument('[doc]', 'path to an OpenAPI 3.x document (absolute or CWD-relative)')
      .option(
        '--doc <path>',
        'explicit document path; overrides discovery and the positional argument'
      )
      .option(
        '--diff <paths...>',
        'compare <base> <head> for breaking changes; exits 1 on a DIFF00x breaking change'
      )
      .option('--project <path>', 'project root for discovery and display paths (default: cwd)')
      // Commander 12 defaults to `allowExcessArguments: true`, which silently
      // drops a second positional (`api check base.yaml head.yaml`). A gate
      // must refuse an argument it did not evaluate.
      .allowExcessArguments(false)
      .addHelpText('after', `\n${CHECK_HELP}\n`)
  ).action((doc: string | undefined, options: CheckOptions) => {
    if (options.diff !== undefined) {
      runDiff(io, options.diff, options);
      return;
    }
    runCheck(io, options.doc ?? doc, options);
  });
}
