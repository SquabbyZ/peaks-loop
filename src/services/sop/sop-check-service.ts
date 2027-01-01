import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isInsidePath } from '../../shared/path-utils.js';
import { readSopManifest } from './sop-service.js';
import type { SopGate, SopGateCheck, SopCheckResult } from './sop-types.js';

/**
 * SOP gate evaluation — Feature A, Slice 2.
 *
 * Evaluates a single gate to one of three verdicts: pass / fail / blocked.
 * "blocked" means the check could not be evaluated (e.g. unreadable target,
 * command not permitted, spawn failure) — a verdict, not an error. Only an
 * inability to start (SOP/gate missing) is an evaluator error.
 *
 * Security (OQ3/R1): command gates run via execFileSync with an argv array and
 * NO shell (no injection), a hard timeout, and cwd set to the project, and they
 * are refused unless explicitly permitted. file-exists/grep targets are pinned
 * inside the project root. NOTE: the command executable itself is NOT
 * sandboxed — a command gate can invoke any binary on the machine. The trust
 * boundary is "whoever authored the SOP"; --allow-commands is the gate.
 */

const GATE_COMMAND_TIMEOUT_MS = 30_000;

export type GateVerdict = {
  result: SopCheckResult;
  reason?: string;
};

export type CheckGateResult = GateVerdict & {
  id: string;
  gateId: string;
  phase: string;
};

export type CheckGateOptions = {
  projectRoot: string;
  id: string;
  gateId: string;
  allowCommands?: boolean;
  /** Override the command-gate timeout (ms). Defaults to GATE_COMMAND_TIMEOUT_MS. */
  commandTimeoutMs?: number;
};

export class SopCheckError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'SopCheckError';
    this.code = code;
  }
}

/** Resolve a user-authored relative path and require it to stay inside the project. */
function resolveInsideProject(projectRoot: string, target: string): string | null {
  const root = resolve(projectRoot);
  const resolved = resolve(root, target);
  return isInsidePath(resolved, root) ? resolved : null;
}

function evaluateFileExists(projectRoot: string, path: string): GateVerdict {
  const resolved = resolveInsideProject(projectRoot, path);
  if (resolved === null) {
    return { result: 'blocked', reason: `path "${path}" escapes the project root` };
  }
  return existsSync(resolved)
    ? { result: 'pass' }
    : { result: 'fail', reason: `file "${path}" does not exist` };
}

function evaluateGrep(
  projectRoot: string,
  file: string,
  pattern: string,
  { absent, stripMeta }: { absent: boolean; stripMeta?: boolean | undefined }
): GateVerdict {
  const resolved = resolveInsideProject(projectRoot, file);
  if (resolved === null) {
    return { result: 'blocked', reason: `file "${file}" escapes the project root` };
  }
  if (!existsSync(resolved)) {
    return { result: 'blocked', reason: `file "${file}" cannot be read` };
  }
  let regex: RegExp;
  try {
    regex = new RegExp(pattern);
  } catch {
    return { result: 'blocked', reason: `invalid grep pattern "${pattern}"` };
  }
  let content: string;
  try {
    content = readFileSync(resolved, 'utf8');
  } catch {
    return { result: 'blocked', reason: `file "${file}" cannot be read` };
  }
  if (stripMeta === true) {
    content = stripMetaForGrep(content);
  }
  const found = regex.test(content);
  // absent gate: pass when the pattern is NOT present ("must not contain X").
  const pass = absent ? !found : found;
  if (pass) {
    return { result: 'pass' };
  }
  return absent
    ? { result: 'fail', reason: `pattern "${pattern}" must be absent but was found in "${file}"` }
    : { result: 'fail', reason: `pattern "${pattern}" not found in "${file}"` };
}

/**
 * Strip meta content from a string for grep evaluation. The grep gate's
 * `stripMeta:true` opt-in lets content-publishing SOPs avoid the "literal-word
 * trap" (the author discussing the gate's pattern in the post would itself
 * trigger the gate). Three classes of meta are removed:
 *
 *  - HTML comments: `<!-- ... -->`
 *  - Fenced code blocks: 3+ backticks on their own line, opening through the
 *    matching close on its own line (or end of string)
 *  - C-style block comments: slash-star through star-slash
 *
 * Conservative fail-safe: unclosed fences and unclosed block comments are left
 * as-is (no partial strip), so the regex still matches any embedded pattern
 * rather than silently hiding it. This helper is pure; no side effects.
 */
export function stripMetaForGrep(content: string): string {
  // HTML comments: from `<!--` through the next `-->`. Multi-line.
  let result = content.replace(/<!--[\s\S]*?-->/g, '');
  // C-style block comments: from `/*` through the next `*/`. Multi-line. Run
  // before the fence regex because code comments often appear inside code
  // blocks and we want them gone from the rendered view too.
  result = result.replace(/\/\*[\s\S]*?\*\//g, '');
  // Fenced code blocks: `^````<lang?>\\n...<closing line>`. Match only if a
  // closing `^```` line exists within the content; unclosed fences fall
  // through un-stripped (the unclosed-`\n?$` branch from the previous version
  // over-matched by eating the rest of the file, which silently hides
  // embedded patterns; we prefer the conservative fail-safe).
  result = result.replace(/^```[^\n]*\n[\s\S]*?\n```[^\n]*\n?/gm, '');
  return result;
}

/** Render a spawn-failure code without stringifying an arbitrary object. */
function formatErrorCode(code: unknown): string {
  if (typeof code === 'string' || typeof code === 'number') return String(code);
  return 'spawn error';
}

function evaluateCommand(
  projectRoot: string,
  run: string[],
  expectExitZero: boolean,
  { allowCommands, timeoutMs }: { allowCommands: boolean; timeoutMs: number }
): GateVerdict {
  if (!allowCommands) {
    return { result: 'blocked', reason: 'command checks require --allow-commands' };
  }
  // Manifests reach here unvalidated (checkGate/advanceSop don't pre-lint), so
  // guard the untrusted shape rather than assert run[0]; an empty run is a
  // blocked verdict, not a thrown evaluator error.
  const [bin, ...args] = run;
  if (bin === undefined) {
    return { result: 'blocked', reason: 'command gate has no executable' };
  }
  let exitCode: number;
  try {
    // Windows: this spawn is reachable from `peaks gate enforce` (the
    // PreToolUse hook, which forces `allowCommands: true` below), so it runs
    // on a per-Bash-call budget. Without `windowsHide` the child gets its own
    // visible console window on Windows — one window per guarded Bash call.
    // The option is inert on POSIX (libuv reads it only on Windows), which is
    // why it is set unconditionally rather than platform-branched.
    execFileSync(bin, args, {
      cwd: resolve(projectRoot),
      timeout: timeoutMs,
      stdio: 'ignore',
      windowsHide: true
    });
    exitCode = 0;
  } catch (error) {
    const err = error as { status?: unknown; killed?: boolean; code?: unknown };
    // Timeout surfaces as ETIMEDOUT on some platforms and killed+SIGTERM on others.
    if (err.code === 'ETIMEDOUT' || err.killed === true) {
      return { result: 'blocked', reason: `command timed out after ${timeoutMs}ms` };
    }
    if (typeof err.status === 'number') {
      exitCode = err.status;
    } else {
      return {
        result: 'blocked',
        reason: `command could not be run (${formatErrorCode(err.code)})`
      };
    }
  }
  const zero = exitCode === 0;
  const pass = expectExitZero ? zero : !zero;
  return pass
    ? { result: 'pass' }
    : { result: 'fail', reason: `command exited ${exitCode} (expectExitZero=${expectExitZero})` };
}

function evaluateCheck(
  projectRoot: string,
  check: SopGateCheck,
  allowCommands: boolean,
  timeoutMs: number
): GateVerdict {
  switch (check.type) {
    case 'file-exists':
      return evaluateFileExists(projectRoot, check.path);
    case 'grep':
      return evaluateGrep(projectRoot, check.file, check.pattern, {
        absent: check.absent === true,
        stripMeta: check.stripMeta === true
      });
    case 'command':
      return evaluateCommand(projectRoot, check.run, check.expectExitZero !== false, {
        allowCommands,
        timeoutMs
      });
    default:
      return { result: 'blocked', reason: 'unknown check type' };
  }
}

export type EvaluateGateOptions = {
  allowCommands?: boolean;
  commandTimeoutMs?: number;
};

/** Evaluate a single gate's check to a pass/fail/blocked verdict. Shared by `sop check` and `sop advance`. */
export function evaluateGate(
  projectRoot: string,
  gate: SopGate,
  options: EvaluateGateOptions = {}
): GateVerdict {
  return evaluateCheck(
    projectRoot,
    gate.check,
    options.allowCommands === true,
    options.commandTimeoutMs ?? GATE_COMMAND_TIMEOUT_MS
  );
}

export async function checkGate(options: CheckGateOptions): Promise<CheckGateResult> {
  // Resolve the definition project-first then global; the gate's check still
  // evaluates against options.projectRoot.
  const manifest = await readSopManifest(options.id, options.projectRoot);
  if (manifest === null) {
    throw new SopCheckError('SOP_NOT_FOUND', `No SOP found for id "${options.id}"`);
  }
  const gate: SopGate | undefined = manifest.gates.find(
    (candidate) => candidate.id === options.gateId
  );
  if (gate === undefined) {
    throw new SopCheckError(
      'GATE_NOT_FOUND',
      `Gate "${options.gateId}" not found in SOP "${options.id}"`
    );
  }
  const evaluateOptions: EvaluateGateOptions = {};
  if (options.allowCommands !== undefined) {
    evaluateOptions.allowCommands = options.allowCommands;
  }
  if (options.commandTimeoutMs !== undefined) {
    evaluateOptions.commandTimeoutMs = options.commandTimeoutMs;
  }
  const verdict = evaluateGate(options.projectRoot, gate, evaluateOptions);
  const result: CheckGateResult = {
    id: options.id,
    gateId: gate.id,
    phase: gate.phase,
    result: verdict.result
  };
  if (verdict.reason !== undefined) {
    result.reason = verdict.reason;
  }
  return result;
}
