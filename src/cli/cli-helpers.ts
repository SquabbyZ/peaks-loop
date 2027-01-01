import type { Command } from 'commander';
import {
  fail,
  getErrorMessage,
  ok,
  redactSensitiveErrorMessage,
  type ResultEnvelope
} from 'peaks-loop-shared/result';

import type {
  ArtifactProvider,
  GuidedArtifactSetup
} from '../services/artifacts/artifact-service.js';
import type { ConfigLayer } from '../services/config/config-service.js';
import type { RecommendationWorkflow } from '../services/recommendations/recommendation-service.js';

export type ProgramIO = {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
};

/** The replaced range, by name: C0 … DEL … C1. */
const LAST_C0_CODE_POINT = 0x1f;
const DEL_CODE_POINT = 0x7f;
const FIRST_C1_CODE_POINT = 0x80;
const LAST_C1_CODE_POINT = 0x9f;

const isControlCodePoint = (code: number): boolean =>
  code <= LAST_C0_CODE_POINT ||
  code === DEL_CODE_POINT ||
  (code >= FIRST_C1_CODE_POINT && code <= LAST_C1_CODE_POINT);

/**
 * `warning` text as it may be PRINTED: control characters replaced with `?`,
 * never truncated, so a reader sees that something was there and loses nothing.
 *
 * A warning's `path`/`message` can carry `gate-evidence-derivation`'s
 * `gateEvidence.<key>`, whose key is parsed out of the handoff frontmatter — a
 * quoted YAML key can decode to a newline and forge a line of this command's own
 * output. Both branches (success, failure) call this, hence its home here.
 *
 * LIMITATION, so it is not read as a guarantee: `printResult` is not itself a
 * sanitizer, so this holds per CALL SITE — a third warning-formatting site, or
 * any caller passing unvetted text to `printResult`, is raw until it calls this.
 * `printableToken` in `.husky/pipeline/contract-verdict.mjs` is the same defence.
 * The two cannot share one implementation TODAY for a packaging reason, not in
 * principle: `package.json#files` ships `dist/**`, `bin/**` and named `scripts/*`
 * but not `.husky/**`, and `allowJs` is off — a shared module would have to be
 * plain JS inside the shipped `src/` tree, which that boundary does not permit.
 * Until it does, this copy is a latent drift.
 */
export function printableWarningText(value: string): string {
  let printable = '';
  for (const char of value) {
    printable += isControlCodePoint(char.codePointAt(0) ?? 0) ? '?' : char;
  }
  return printable;
}

export function printResult<T>(io: ProgramIO, result: ResultEnvelope<T>, asJson = false): void {
  if (asJson) {
    io.stdout(JSON.stringify(result, null, 2));
    return;
  }

  if (!result.ok) {
    io.stderr(`${result.code}: ${result.message}`);
    // S1's F1, at the printer: a warning carried by a FAILED envelope is the
    // only news some failures have — `peaks web login` reports a headed browser
    // it could not close this way. `fail()` hard-codes `warnings: []`, so only
    // an envelope that spreads its own warnings over a `fail()` reaches here.
    for (const warning of result.warnings) {
      io.stderr(`warning: ${warning}`);
    }
    for (const action of result.nextActions) {
      io.stderr(`- ${action}`);
    }
    return;
  }

  io.stdout(JSON.stringify(result.data, null, 2));
  for (const warning of result.warnings) {
    io.stderr(`warning: ${warning}`);
  }
  for (const action of result.nextActions) {
    io.stdout(`next: ${action}`);
  }
}

export function printSuperCommandCatalog(io: ProgramIO): void {
  io.stdout(
    [
      'Peaks super-command catalog',
      'make — describe what to build or change',
      'learn — describe a procedure, lesson, or memory to capture',
      'check — describe a project, health, audit, or security target',
      'run — describe a workflow, job, slice, or dispatch',
      'share — hand off a sub-agent sharing operation',
      'version — show the current Peaks version',
      'ask — describe any natural-language question',
      'status — show current workflow status',
      'Choose a surface or describe your goal; the LLM coordinates the underlying operation.'
    ].join('\n')
  );
}

export function addJsonOption(command: Command): Command {
  return command.option('--json', 'print machine-readable JSON envelope');
}

export function failUnsupportedNonDryRun(io: ProgramIO, command: string, asJson?: boolean): void {
  printResult(
    io,
    fail(command, 'UNSUPPORTED_NON_DRY_RUN', 'Only dry-run planning is supported', {}, [
      'Rerun with --dry-run or omit --no-dry-run'
    ]),
    asJson
  );
  process.exitCode = 1;
}

/** CLI shim helper: render a `{ ok: boolean, error?, data? }` envelope
 *  and set `process.exitCode = 1` on failure.
 *
 *  Library functions MUST return envelopes like `{ ok, error?, data? }`
 *  and MUST NOT mutate `process.exitCode` themselves. The shim (the
 *  Commander `.action()` callback in `register*Commands`) owns the
 *  process-exit side-effect so the library can be re-used from non-CLI
 *  contexts (vitest, programmatic dispatch, plugin loading).
 *
 *  Output format mirrors the existing `registerSedimentCommands` shim:
 *  a JSON envelope on stdout (one line, parseable), nothing else.
 */
export interface CliEnvelope {
  ok: boolean;
  error?: string;
  data?: unknown;
}
export function printCliEnvelope(io: ProgramIO, r: CliEnvelope): void {
  if (r.ok) {
    io.stdout(JSON.stringify({ ok: true, data: r.data ?? null }));
    return;
  }
  io.stdout(JSON.stringify({ ok: false, error: r.error }));
  process.exitCode = 1;
}

/**
 * for `src/cli/index.ts`'s 3 raw `console.error(JSON.stringify(...))`
 * sites, plus `src/cli/program.ts:162`'s default `ProgramIO.stderr`
 * fallback.
 *
 * Replaces the hand-rolled JSON literal with a real `fail()` envelope
 * from `peaks-loop-shared/result`. The helper:
 *  - mints a fresh `errorId` per call (correlation handle for
 *    downstream logs / LLM-side consumers);
 *  - runs `message` through `redactSensitiveErrorMessage` BEFORE
 *    serializing, so Bearer tokens, API keys, PAT strings, etc. never
 *    reach the terminal;
 *  - writes pretty JSON to stderr (single line is fine for `JSON.stringify`
 *    without `null, 2`, but pretty is friendlier for human readers and
 *    match the shape `peaks <cmd> --json` already produces);
 *  - sets `process.exitCode = 1` so callers that throw through
 *    Commander's exit-override still observe the correct exit code.
 *
 * Human-NL-Choice-Only compliance: the helper does NOT print any
 * "Run peaks <command>" hints. `nextActions` is rendered verbatim
 * (e.g. "Run `peaks --help` to list available commands") — those
 * are LLMs-coordinated actions, never user-typed CLI verbs.
 *
 * The original `// TODO(g2): legacy console.error without envelope`
 * grace comment carried in `src/cli/index.ts` (lines 35/73/87) and
 * `src/cli/program.ts:162` is hereby resolved by this helper.
 */
export function printErrorEnvelope(
  io: ProgramIO,
  command: string,
  code: string,
  detail: { message: string; data: Record<string, unknown>; nextActions: string[] }
): void {
  const { message, data, nextActions } = detail;
  const envelope = fail(command, code, message, data, nextActions);
  io.stderr(JSON.stringify(envelope, null, 2));
  process.exitCode = 1;
}

/**
 * The subcommand path the caller actually invoked, in the same tokens they
 * typed (`release canary`). Derived from the registered command tree by
 * consuming leading non-`-` argv tokens, so it never disagrees with what
 * Commander dispatched on.
 *
 * Commander's `CommanderError` carries a code and a message but no command
 * reference — `missingMandatoryOptionValue` is raised by the leaf command and
 * throws out of `parseAsync` with nothing naming it. Without this walk the
 * missing-option envelope could only say `command: "cli"`, which is the field
 * the caller needs to act on.
 */
export function resolveInvokedCommandPath(program: Command, argv: readonly string[]): string {
  let cmd: Command = program;
  const parts: string[] = [];
  for (const token of argv) {
    if (token.startsWith('-')) break;
    const next = cmd.commands.find((c) => c.name() === token || c.aliases().includes(token));
    if (next === undefined) break;
    parts.push(next.name());
    cmd = next;
  }
  return parts.length > 0 ? parts.join(' ') : program.name();
}

/**
 * Render the `MISSING_REQUIRED_OPTION` envelope for a Commander
 * `commander.missingMandatoryOptionValue`.
 *
 * A `.requiredOption()` the caller did not supply is raised as a plain
 * `Error`-shaped `CommanderError`, so an unhandled `.catch()` used to file it
 * under `UNHANDLED_ERROR` — "you left out an argument" reported as a crash,
 * with empty `nextActions`, `command: "cli"` and no way to see WHICH option.
 * The flags string Commander formats carries both the name and the accepted
 * values (`--percent <10|50>`), so it is worth extracting rather than
 * paraphrasing: it is the option's own declaration.
 *
 * Exported because it has TWO callers that must not drift: the real wrapper
 * (`src/cli/index.ts`) and the in-process test runner
 * (`tests/integration/_cli-helper.ts`), which re-creates the wrapper's
 * behaviour for tests that call the program directly. That file used to
 * hand-mirror the pre-fix shape, so every integration test that hit a missing
 * required option asserted an envelope production no longer emits. Sharing the
 * builder is what makes the mirror incapable of lying.
 */
export function printMissingRequiredOptionEnvelope(
  io: ProgramIO,
  invokedCommand: string,
  message: string
): void {
  const option = /required option '([^']+)'/.exec(message)?.[1];
  printErrorEnvelope(io, invokedCommand, 'MISSING_REQUIRED_OPTION', {
    message:
      option === undefined
        ? message
        : `Missing required option '${option}' for \`peaks ${invokedCommand}\`.`,
    data: { option: option ?? null },
    nextActions: [
      option === undefined
        ? `Run \`peaks ${invokedCommand} --help\` to see the options this command requires.`
        : `Supply ${option} — it is required, so the command has no default for it.`,
      `Run \`peaks ${invokedCommand} --help\` for the option's accepted values and its siblings.`
    ]
  });
}

export function isRecommendationWorkflow(value: string): value is RecommendationWorkflow {
  return value === 'code-refactor' || value === 'product-refactor' || value === 'frontend-design';
}

export function isArtifactProvider(value: string): value is ArtifactProvider {
  return value === 'github' || value === 'gitlab';
}

export function isArtifactSetupStep(value: string): value is GuidedArtifactSetup['step'] {
  return (
    value === 'detect' || value === 'configure' || value === 'validate' || value === 'complete'
  );
}

export function isArtifactRepoSegment(value: string): boolean {
  return (
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value) && !value.includes('..') && !value.endsWith('.')
  );
}

export function parseConfigLayer(value: string | undefined): ConfigLayer | undefined | null {
  if (value === undefined) {
    return undefined;
  }
  return value === 'user' || value === 'project' ? value : null;
}

export function printInvalidConfigLayer(io: ProgramIO, command: string, asJson?: boolean): void {
  printResult(
    io,
    fail(command, 'INVALID_CONFIG_LAYER', 'Config layer must be user or project', {}, [
      'Use --layer user or --layer project'
    ]),
    asJson
  );
  process.exitCode = 1;
}

export function multipleOption(value: string, previous: string[]): string[] {
  return [...(previous || []), value];
}

export { getErrorMessage, ok, redactSensitiveErrorMessage };
