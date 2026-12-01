/**
 * `peaks code control bulk` — the bulk-transform evidence surface.
 *
 * It hangs under the existing `peaks code control` group and adds no top-level
 * verb. `record` validates the evidence, resolves the transform script inside
 * the project, checks the declared sha256 against the file on disk, and stores
 * the record under the session. `show` reads that record back.
 *
 * The script check is the record's mechanical half: a script that is outside
 * the project, missing, or not the one whose hash was declared is refused, so
 * the stored evidence always points at bytes a reader can find and verify.
 *
 * Refusals are raised as `CommanderError`, never `process.exit`: a caller that
 * overrides exit (the real program, and every test) observes a rejection
 * instead of a terminated process.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { CommanderError, type Command } from 'commander';

import type { ProgramIO } from '../cli-helpers.js';
import {
  resolveCanonicalProjectRoot,
  resolveWritableProjectRoot
} from '../../services/config/config-safety.js';
import {
  validateBulkEvidence,
  type BulkTransformEvidence
} from '../../services/control/bulk-transform.js';
import { isUnsafePathInput } from '../../shared/path-safety.js';
import { guardRuntimeSegment, runtimeRoot } from '../../shared/runtime-root.js';
import { readActiveSid } from './code-runtime-session.js';

const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/;

type RecordOptions = {
  rid: string;
  input: string;
  project: string;
  sessionId?: string;
  json?: boolean;
};

type ShowOptions = {
  rid: string;
  project: string;
  sessionId?: string;
  json?: boolean;
};

function emit(io: ProgramIO, text: string): void {
  // The group is also registered without an output sink (the CLI tests do), so
  // a missing writer is silent rather than fatal; every real caller passes one.
  if (typeof io.stdout === 'function') io.stdout(text);
}

/** A value that becomes a path segment, or a refusal naming the label. */
function requireSafeSegment(value: string, code: string, label: string): string {
  if (!SAFE_SEGMENT.test(value) || value === '.' || value === '..') {
    throw new CommanderError(2, code, `${label} must be a safe path segment: ${value}`);
  }
  return value;
}

/** The session to store under: the override, or the active presence lease. */
function resolveSessionId(projectRoot: string, override: string | undefined): string {
  const sessionId = override ?? readActiveSid(projectRoot);
  if (sessionId === null) {
    throw new CommanderError(
      1,
      'BULK_SESSION_MISSING',
      'no active session; pass --session-id <sid>'
    );
  }
  return requireSafeSegment(sessionId, 'INVALID_SESSION_ID', 'session id');
}

function bulkRecordPath(projectRoot: string, sessionId: string, rid: string): string {
  const safeRid = requireSafeSegment(rid, 'INVALID_BULK_RID', 'rid');
  const runtime = runtimeRoot(projectRoot);
  return runtime.join(
    guardRuntimeSegment(sessionId, 'session id'),
    guardRuntimeSegment('rd', 'role'),
    guardRuntimeSegment(`bulk-${safeRid}.json`, 'bulk record file')
  );
}

function readInputFile(inputPath: string): unknown {
  try {
    return JSON.parse(readFileSync(inputPath, 'utf8')) as unknown;
  } catch {
    throw new CommanderError(
      2,
      'INVALID_BULK_EVIDENCE',
      `cannot read bulk evidence file: ${inputPath}`
    );
  }
}

/** The script file inside the project, or a traversal refusal. */
function resolveScriptFile(projectRoot: string, scriptPath: string): string {
  if (isUnsafePathInput(scriptPath)) {
    throw new CommanderError(
      2,
      'SCRIPT_PATH_UNSAFE',
      `scriptPath must stay inside the project: ${scriptPath}`
    );
  }
  return resolve(projectRoot, scriptPath);
}

/** The file's sha256, or SCRIPT_MISSING when it cannot be read. */
function sha256File(filePath: string): string {
  let content: Buffer;
  try {
    content = readFileSync(filePath);
  } catch {
    throw new CommanderError(2, 'SCRIPT_MISSING', `script file not found: ${filePath}`);
  }
  return createHash('sha256').update(content).digest('hex');
}

function runRecord(opts: RecordOptions, io: ProgramIO): void {
  const projectRoot = resolveWritableProjectRoot(opts.project);
  const sessionId = resolveSessionId(projectRoot, opts.sessionId);
  const verdict = validateBulkEvidence(readInputFile(opts.input));
  if (!verdict.ok) {
    throw new CommanderError(
      2,
      'INVALID_BULK_EVIDENCE',
      `invalid bulk evidence: ${verdict.errors.join(', ')}`
    );
  }
  const evidence = verdict.value;
  const scriptFile = resolveScriptFile(projectRoot, evidence.scriptPath);
  const actualSha = sha256File(scriptFile);
  if (actualSha !== evidence.scriptSha256) {
    throw new CommanderError(
      2,
      'SCRIPT_SHA_MISMATCH',
      `script sha256 mismatch: declared ${evidence.scriptSha256}, computed ${actualSha}`
    );
  }
  const filePath = bulkRecordPath(projectRoot, sessionId, opts.rid);
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  emit(
    io,
    opts.json === true
      ? `${JSON.stringify({ ok: true, data: { path: filePath, evidence } }, null, 2)}\n`
      : `${filePath}\n`
  );
}

/** The stored evidence, or a refusal when the slot is missing or malformed. */
function readStoredEvidence(filePath: string, rid: string): BulkTransformEvidence {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8')) as unknown;
  } catch {
    throw new CommanderError(
      2,
      'BULK_RECORD_NOT_FOUND',
      `no bulk evidence record for rid "${rid}"`
    );
  }
  const verdict = validateBulkEvidence(parsed);
  if (!verdict.ok) {
    throw new CommanderError(
      2,
      'BULK_RECORD_NOT_FOUND',
      `no bulk evidence record for rid "${rid}"`
    );
  }
  return verdict.value;
}

/** One human line: the fields a reader checks first. */
function summaryLine(rid: string, evidence: BulkTransformEvidence): string {
  return `rid=${rid} closed=${String(evidence.closed)} iterations=${evidence.iterations} misses=${evidence.misses} changed=${evidence.changedFileCount} script=${evidence.scriptPath}`;
}

function runShow(opts: ShowOptions, io: ProgramIO): void {
  const projectRoot = resolveCanonicalProjectRoot(opts.project);
  const sessionId = resolveSessionId(projectRoot, opts.sessionId);
  const filePath = bulkRecordPath(projectRoot, sessionId, opts.rid);
  const evidence = readStoredEvidence(filePath, opts.rid);
  emit(
    io,
    opts.json === true
      ? `${JSON.stringify({ ok: true, data: evidence }, null, 2)}\n`
      : `${summaryLine(opts.rid, evidence)}\n`
  );
}

/** Registers `peaks code control bulk` and its subcommands. */
export function registerCodeControlBulkCommand(control: Command, io: ProgramIO): void {
  const bulk = control.command('bulk').description('Record and read bulk-transform evidence');

  bulk
    .command('record')
    .description('Validate bulk-transform evidence, check the script, and store the record')
    .requiredOption('--rid <rid>', 'slice request id')
    .requiredOption('--input <path>', 'path to the bulk evidence JSON file')
    .requiredOption('--project <path>', 'project root')
    .option('--session-id <sid>', 'override session id (default: read from active presence)')
    .option('--json', 'emit machine-readable JSON')
    .action((opts: RecordOptions) => runRecord(opts, io));

  bulk
    .command('show')
    .description('Print the bulk-transform evidence stored for a rid')
    .requiredOption('--rid <rid>', 'slice request id')
    .requiredOption('--project <path>', 'project root')
    .option('--session-id <sid>', 'override session id (default: read from active presence)')
    .option('--json', 'print the evidence JSON')
    .action((opts: ShowOptions) => runShow(opts, io));
}
