// tests/unit/cli/commands/security-audit-command-run.test.ts
//
// `peaks security-audit run`: missing sid/rid refusals, file and stdin
// envelope resolution, malformed-envelope validation, the not-ready refusal,
// the successful artifact write and the generic failure envelope.
//
// Dimensions covered: behavior, render, integration, a11y.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/security-audit-command-run.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  stdin: null as string | null,
  auditOverride: null as null | (() => unknown),
  auditCalls: [] as unknown[]
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    readFileSync: ((...args: unknown[]) => {
      if (args[0] === 0) {
        if (control.stdin === null) throw new Error('stdin was not stubbed');
        return control.stdin;
      }
      return (actual.readFileSync as (...a: unknown[]) => unknown)(...args);
    }) as typeof actual.readFileSync
  };
});

vi.mock('../../../../src/services/audit-independent/index.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/audit-independent/index.js')>();
  return {
    ...actual,
    runSecurityAudit: (input: Parameters<typeof actual.runSecurityAudit>[0]) => {
      control.auditCalls.push(input);
      if (control.auditOverride !== null) {
        return control.auditOverride() as ReturnType<typeof actual.runSecurityAudit>;
      }
      return actual.runSecurityAudit(input);
    }
  };
});

import { registerSecurityAuditCommands } from '../../../../src/cli/commands/security-audit-commands.js';

type Envelope = {
  ok: boolean;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

const SID = '2026-12-23-session-sec';
const RID = 'rid-sec-1';
const VALID_ENVELOPE = { verdict: 'pass', violations: [], summary: 'clean' };

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-security-audit-run-'));
  roots.push(root);
  return root;
}

function writeEnvelopeFile(root: string, value: unknown): string {
  const file = join(root, 'envelope.json');
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value), 'utf8');
  return file;
}

function seedReadyProject(root: string): void {
  mkdirSync(join(root, '.peaks', 'project-scan'), { recursive: true });
  writeFileSync(join(root, '.peaks', 'project-scan', 'security-template.md'), '# Template\n');
  const body = '# Handoff\n\nGoal: exercise the CLI.\n';
  const hash = createHash('sha256').update(body, 'utf8').digest('hex');
  const prdDir = join(root, '.peaks', '_runtime', SID, 'prd');
  mkdirSync(prdDir, { recursive: true });
  writeFileSync(
    join(prdDir, `handoff-${RID}.md`),
    `---\nrequestId: "${RID}"\nsessionId: "${SID}"\nschemaVersion: 2\nsha256: ${hash}\n---\n${body}`,
    'utf8'
  );
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 1;\n', 'utf8');
}

async function runAudit(
  args: readonly string[],
  options: { withJson?: boolean } = {}
): Promise<{ captured: CapturedIo; exitCode: number | undefined }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerSecurityAuditCommands(program, io);
  process.exitCode = undefined;
  const argv = ['security-audit', 'run', ...args];
  if (options.withJson !== false) argv.push('--json');
  await program.parseAsync(argv, { from: 'user' });
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined
  };
}

function parseEnvelope(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = undefined;
  control.stdin = null;
  control.auditOverride = null;
  control.auditCalls = [];
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('Scenario: integration — security-audit run success paths', () => {
  it('when a ready project receives a valid envelope file and judged path, should write the artifact', async () => {
    // given: a ready handoff, template, judged file and valid envelope file
    // when: security-audit run executes with --json
    // then: the artifact exists and the success envelope reports the verdict
    const root = makeRoot();
    seedReadyProject(root);
    const envelopePath = writeEnvelopeFile(root, VALID_ENVELOPE);
    const { captured, exitCode } = await runAudit([
      '--sid',
      SID,
      '--rid',
      RID,
      '--project',
      root,
      '--envelope',
      envelopePath,
      '--judged',
      'src/a.ts'
    ]);
    const envelope = parseEnvelope(captured);
    expect(exitCode).toBeUndefined();
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({
      verdict: 'pass',
      violationsCount: 0,
      detect: { state: 'ready' }
    });
    const artifactPath = String(envelope.data.artifactPath);
    expect(existsSync(artifactPath)).toBe(true);
    expect(readFileSync(artifactPath, 'utf8')).toContain('## Verdict');
    expect(control.auditCalls[0]).toMatchObject({ judgedPaths: ['src/a.ts'] });
  });

  it('when --envelope is omitted, should read the valid envelope from stdin', async () => {
    // given: a ready project and stdin carrying the valid envelope JSON
    // when: security-audit run executes without --envelope
    // then: the run succeeds and writes the artifact
    const root = makeRoot();
    seedReadyProject(root);
    control.stdin = JSON.stringify(VALID_ENVELOPE);
    const { captured, exitCode } = await runAudit([
      '--sid',
      SID,
      '--rid',
      RID,
      '--project',
      root,
      '--judged',
      'src/a.ts'
    ]);
    const envelope = parseEnvelope(captured);
    expect(exitCode).toBeUndefined();
    expect(envelope.ok).toBe(true);
    expect(String(envelope.data.artifactPath)).toContain(`security-${RID}.md`);
  });
});

describe('Scenario: behavior — refusal and validation paths', () => {
  it('when --sid is missing or empty, should emit SID_REQUIRED', async () => {
    // given: a run without --project and no sid, then an empty sid
    // when: security-audit run executes each time
    // then: both exit 1 with SID_REQUIRED
    const missing = await runAudit(['--rid', RID]);
    expect(missing.exitCode).toBe(1);
    expect(parseEnvelope(missing.captured).code).toBe('SID_REQUIRED');
    const empty = await runAudit(['--sid', '', '--rid', RID]);
    expect(empty.exitCode).toBe(1);
    expect(parseEnvelope(empty.captured).code).toBe('SID_REQUIRED');
  });

  it('when --rid is missing or empty, should emit RID_REQUIRED', async () => {
    // given: a run with no rid, then an empty rid
    // when: security-audit run executes each time
    // then: both exit 1 with RID_REQUIRED
    const missing = await runAudit(['--sid', SID]);
    expect(missing.exitCode).toBe(1);
    expect(parseEnvelope(missing.captured).code).toBe('RID_REQUIRED');
    const empty = await runAudit(['--sid', SID, '--rid', '']);
    expect(empty.exitCode).toBe(1);
    expect(parseEnvelope(empty.captured).code).toBe('RID_REQUIRED');
  });

  it('when the envelope shape is malformed, should emit ENVELOPE_MALFORMED', async () => {
    // given: a JSON envelope whose verdict is not valid
    // when: security-audit run executes
    // then: exit 1 with the malformed code and receivedType
    const root = makeRoot();
    const envelopePath = writeEnvelopeFile(root, { verdict: 'maybe', violations: [] });
    const { captured, exitCode } = await runAudit([
      '--sid',
      SID,
      '--rid',
      RID,
      '--project',
      root,
      '--envelope',
      envelopePath
    ]);
    const envelope = parseEnvelope(captured);
    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('ENVELOPE_MALFORMED');
    expect(envelope.data.receivedType).toBe('object');
  });

  it('when --judged is omitted and the handoff is missing, should pass [] and emit HANDOFF_MISSING', async () => {
    // given: an empty project with a valid envelope file and no --judged
    // when: security-audit run executes
    // then: the service receives an empty judged list and the refusal carries its warnings
    const root = makeRoot();
    const envelopePath = writeEnvelopeFile(root, VALID_ENVELOPE);
    const { captured, exitCode } = await runAudit([
      '--sid',
      SID,
      '--rid',
      RID,
      '--project',
      root,
      '--envelope',
      envelopePath
    ]);
    const envelope = parseEnvelope(captured);
    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('HANDOFF_MISSING');
    expect(envelope.message).toBe('security-audit is not ready: handoff-missing');
    expect(envelope.warnings.length).toBeGreaterThan(0);
    expect(control.auditCalls[0]).toMatchObject({ judgedPaths: [] });
  });

  it('when the audit reports ready but has no artifact path, should print the not-ready envelope', async () => {
    // given: a service override returning state ready with artifactPath null
    // when: security-audit run executes with a valid envelope file
    // then: exit 1 and the detect warnings are carried at the top level
    const root = makeRoot();
    const envelopePath = writeEnvelopeFile(root, VALID_ENVELOPE);
    control.auditOverride = () => ({
      detect: {
        state: 'ready',
        handoffPresent: true,
        templatePresent: true,
        warnings: ['service warning'],
        nextActions: ['retry']
      },
      artifactPath: null,
      violationsCount: 0,
      verdict: null
    });
    const { captured, exitCode } = await runAudit([
      '--sid',
      SID,
      '--rid',
      RID,
      '--project',
      root,
      '--envelope',
      envelopePath
    ]);
    const envelope = parseEnvelope(captured);
    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('READY');
    expect(envelope.message).toBe('security-audit is not ready: ready');
    expect(envelope.warnings).toEqual(['service warning']);
    expect(envelope.nextActions).toEqual(['retry']);
  });
});

describe('Scenario: a11y — envelope source failures and human output', () => {
  it('when --envelope is - and stdin is empty, should fail with the empty-stdin message', async () => {
    // given: a dash envelope path and empty stdin
    // when: security-audit run executes
    // then: exit 1 and the failure message names the empty stdin
    const root = makeRoot();
    control.stdin = '   ';
    const { captured, exitCode } = await runAudit([
      '--sid',
      SID,
      '--rid',
      RID,
      '--project',
      root,
      '--envelope',
      '-'
    ]);
    const envelope = parseEnvelope(captured);
    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('RUN_SECURITY_AUDIT_FAILED');
    expect(envelope.message).toContain('stdin was empty');
  });

  it('when stdin carries invalid JSON, should fail with the stdin parse message', async () => {
    // given: stdin holding malformed JSON
    // when: security-audit run executes without --envelope
    // then: exit 1 and the failure message names the stdin read
    const root = makeRoot();
    control.stdin = '{not json';
    const { captured, exitCode } = await runAudit(['--sid', SID, '--rid', RID, '--project', root]);
    const envelope = parseEnvelope(captured);
    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('RUN_SECURITY_AUDIT_FAILED');
    expect(envelope.message).toContain('Failed to read envelope from stdin');
  });

  it('when the envelope file is missing, should fail with the file read message', async () => {
    // given: a path to an envelope file that does not exist
    // when: security-audit run executes
    // then: exit 1 and the failure message names the file read
    const root = makeRoot();
    const { captured, exitCode } = await runAudit([
      '--sid',
      SID,
      '--rid',
      RID,
      '--project',
      root,
      '--envelope',
      join(root, 'missing.json')
    ]);
    const envelope = parseEnvelope(captured);
    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('RUN_SECURITY_AUDIT_FAILED');
    expect(envelope.message).toContain('Failed to read envelope');
  });

  it('when --json is omitted and rid is missing, should print the refusal to stderr', async () => {
    // given: a human-mode invocation without --rid
    // when: security-audit run executes
    // then: stderr names RID_REQUIRED and stdout stays empty
    const { captured, exitCode } = await runAudit(['--sid', SID], { withJson: false });
    expect(exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain('RID_REQUIRED:');
  });
});
