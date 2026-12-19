// tests/unit/cli/commands/qa-report-audit.test.ts
//
// `peaks qa report-audit` CLI surface: JSON envelope, exit codes per
// conclusion, optional --write audit JSON, and invalid-invocation errors.
// Dimensions covered: render, behavior, integration, a11y.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { registerQaCommands } from '../../../../src/cli/commands/qa-commands.js';

declareDimensions('tests/unit/cli/commands/qa-report-audit.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

interface AuditData {
  rid: string;
  conclusion: string;
  recomputed: Record<string, number>;
  declared: Record<string, number | null>;
  mismatches: Array<{ key: string; declared: number; recomputed: number }>;
  gateFailures: string[];
}

interface Envelope {
  ok: boolean;
  code?: string;
  message?: string;
  data: AuditData & { project?: string };
  nextActions: string[];
}

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function tc(id: string, status: string, evidence = 'log.txt:1'): string {
  return `## Test Case: ${id} demo\n- **Status:** ${status}\n- **Evidence:** ${evidence}\n\n`;
}

function accountingBlock(pass: number): string {
  return `- total: ${pass}\n- pass: ${pass}\n- fail: 0\n- blocked: 0\n- skipped: 0\n- pending: 0`;
}

function makeProject(cases: string | null, reportText: string | null): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-qa-cli-audit-'));
  roots.push(root);
  const base = join(root, '.peaks', '_runtime', 'sid-qa', 'qa');
  if (cases !== null) {
    mkdirSync(join(base, 'test-cases'), { recursive: true });
    writeFileSync(join(base, 'test-cases', 'rid-1.md'), cases, 'utf8');
  }
  if (reportText !== null) {
    mkdirSync(join(base, 'test-reports'), { recursive: true });
    writeFileSync(join(base, 'test-reports', 'rid-1.md'), reportText, 'utf8');
  }
  return root;
}

async function invoke(
  args: readonly string[]
): Promise<{ code: number; envelope: Envelope; raw: string }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerQaCommands(program, io);
  await program.parseAsync(['node', 'peaks', 'qa', 'report-audit', ...args, '--json']);
  const raw = captured.text();
  return {
    code: Number(process.exitCode ?? 0),
    envelope: JSON.parse(raw) as Envelope,
    raw
  };
}

describe('(render) JSON envelope for a computed verdict', () => {
  it('when the report matches a passing test-case file, should print ok envelope with go', async () => {
    // given: a temp project with one pass and a matching accounting block
    // when: peaks qa report-audit runs with --json
    // then: it exits zero and the envelope data carries conclusion go
    const root = makeProject(tc('TC-01', 'pass'), `## QA accounting\n${accountingBlock(1)}\n`);
    const { code, envelope } = await invoke([
      '--project',
      root,
      '--session-id',
      'sid-qa',
      '--rid',
      'rid-1'
    ]);
    expect(code).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.rid).toBe('rid-1');
    expect(envelope.data.conclusion).toBe('go');
    expect(envelope.data.recomputed.pass).toBe(1);
  });
});

describe('(behavior) exit code follows the conclusion', () => {
  it('when the conclusion is go-with-risk, should exit zero', async () => {
    // given: one pass and one skipped case with matching declared counts
    // when: peaks qa report-audit runs
    // then: exit code is zero and conclusion is go-with-risk
    const reportText =
      '## QA accounting\n- total: 2\n- pass: 1\n- fail: 0\n- blocked: 0\n- skipped: 1\n- pending: 0\n';
    const root = makeProject(tc('TC-01', 'pass') + tc('TC-02', 'skipped'), reportText);
    const { code, envelope } = await invoke([
      '--project',
      root,
      '--session-id',
      'sid-qa',
      '--rid',
      'rid-1'
    ]);
    expect(code).toBe(0);
    expect(envelope.data.conclusion).toBe('go-with-risk');
  });

  it('when the conclusion is no-go, should exit one with mismatches in data', async () => {
    // given: a failing case and a report claiming all pass
    // when: peaks qa report-audit runs
    // then: exit code is one and the envelope still carries the audit data
    const root = makeProject(tc('TC-01', 'fail'), `## QA accounting\n${accountingBlock(1)}\n`);
    const { code, envelope } = await invoke([
      '--project',
      root,
      '--session-id',
      'sid-qa',
      '--rid',
      'rid-1'
    ]);
    expect(code).toBe(1);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.conclusion).toBe('no-go');
    expect(envelope.data.mismatches.length).toBeGreaterThan(0);
  });

  it('when the conclusion is pending, should exit one', async () => {
    // given: a passing test-case file and a report without an accounting block
    // when: peaks qa report-audit runs
    // then: exit code is one and conclusion is pending
    const root = makeProject(tc('TC-01', 'pass'), '# Report\nno accounting\n');
    const { code, envelope } = await invoke([
      '--project',
      root,
      '--session-id',
      'sid-qa',
      '--rid',
      'rid-1'
    ]);
    expect(code).toBe(1);
    expect(envelope.data.conclusion).toBe('pending');
    expect(envelope.data.gateFailures).toContain('accounting-missing');
  });
});

describe('(integration) --write writes the audit JSON', () => {
  it('when --write is passed, should save report-audit JSON under the session runtime', async () => {
    // given: a temp project with a passing case and matching report
    // when: peaks qa report-audit runs with --write
    // then: the audit JSON file exists and equals the envelope data
    const root = makeProject(tc('TC-01', 'pass'), `## QA accounting\n${accountingBlock(1)}\n`);
    const { envelope } = await invoke([
      '--project',
      root,
      '--session-id',
      'sid-qa',
      '--rid',
      'rid-1',
      '--write'
    ]);
    const auditPath = join(root, '.peaks', '_runtime', 'sid-qa', 'qa', 'report-audit-rid-1.json');
    expect(existsSync(auditPath)).toBe(true);
    expect(JSON.parse(readFileSync(auditPath, 'utf8'))).toEqual(envelope.data);
  });

  it('when --write is absent, should not create the audit JSON', async () => {
    // given: a temp project with a passing case and matching report
    // when: peaks qa report-audit runs without --write
    // then: the audit JSON path does not exist
    const root = makeProject(tc('TC-01', 'pass'), `## QA accounting\n${accountingBlock(1)}\n`);
    await invoke(['--project', root, '--session-id', 'sid-qa', '--rid', 'rid-1']);
    const auditPath = join(root, '.peaks', '_runtime', 'sid-qa', 'qa', 'report-audit-rid-1.json');
    expect(existsSync(auditPath)).toBe(false);
  });

  it('when --session-id is omitted, should use the active session binding', async () => {
    // given: a temp project whose session.json binds sid-qa to the project
    // when: peaks qa report-audit runs without --session-id
    // then: it resolves sid-qa and exits zero with conclusion go
    const root = makeProject(tc('TC-01', 'pass'), `## QA accounting\n${accountingBlock(1)}\n`);
    writeFileSync(
      join(root, '.peaks', '_runtime', 'session.json'),
      JSON.stringify({ sessionId: 'sid-qa', projectRoot: root }),
      'utf8'
    );
    const { code, envelope } = await invoke(['--project', root, '--rid', 'rid-1']);
    expect(code).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.conclusion).toBe('go');
  });

  it('when the audit target is a symlink to an outside file, should refuse --write and leave it untouched', async () => {
    // given: a passing project and an outside victim linked as the audit target
    // when: --write runs
    // then: it fails with the unsafe-path code and the outside victim is unchanged
    const root = makeProject(tc('TC-01', 'pass'), `## QA accounting\n${accountingBlock(1)}\n`);
    const outside = mkdtempSync(join(tmpdir(), 'peaks-qa-outside-'));
    roots.push(outside);
    const victim = join(outside, 'victim.json');
    writeFileSync(victim, '{"keep":true}\n', 'utf8');
    const auditPath = join(root, '.peaks', '_runtime', 'sid-qa', 'qa', 'report-audit-rid-1.json');
    symlinkSync(victim, auditPath, 'file');
    const { code, envelope } = await invoke([
      '--project',
      root,
      '--session-id',
      'sid-qa',
      '--rid',
      'rid-1',
      '--write'
    ]);
    expect(code).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('QA_REPORT_AUDIT_UNSAFE_PATH');
    expect(readFileSync(victim, 'utf8')).toBe('{"keep":true}\n');
  });

  it('when the qa directory links outside the project, should refuse --write without creating outside', async () => {
    // given: a temp project whose session qa dir is a link to an outside directory
    // when: --write runs
    // then: it fails with the unsafe-path code and writes nothing outside
    const root = mkdtempSync(join(tmpdir(), 'peaks-qa-cli-audit-'));
    const outside = mkdtempSync(join(tmpdir(), 'peaks-qa-outside-'));
    roots.push(root, outside);
    mkdirSync(join(root, '.peaks', '_runtime', 'sid-qa'), { recursive: true });
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    symlinkSync(outside, join(root, '.peaks', '_runtime', 'sid-qa', 'qa'), linkType);
    const { code, envelope } = await invoke([
      '--project',
      root,
      '--session-id',
      'sid-qa',
      '--rid',
      'rid-1',
      '--write'
    ]);
    expect(code).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('QA_REPORT_AUDIT_UNSAFE_PATH');
    expect(existsSync(join(outside, 'report-audit-rid-1.json'))).toBe(false);
  });
});

describe('(a11y) invalid invocations name the problem', () => {
  it('when --rid is missing, should fail with exit one and a clear message', async () => {
    // given: a temp project and no --rid option
    // when: peaks qa report-audit runs
    // then: it exits one and the failure envelope names the missing rid
    const root = makeProject(tc('TC-01', 'pass'), `## QA accounting\n${accountingBlock(1)}\n`);
    const { code, envelope } = await invoke(['--project', root, '--session-id', 'sid-qa']);
    expect(code).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('QA_REPORT_AUDIT_FAILED');
    expect(envelope.message).toContain('Missing --rid');
  });

  it('when the rid escapes the session directory, should refuse it', async () => {
    // given: a temp project and a traversal rid value
    // when: peaks qa report-audit runs
    // then: it exits one and reports the invalid rid
    const root = makeProject(tc('TC-01', 'pass'), `## QA accounting\n${accountingBlock(1)}\n`);
    const { code, envelope } = await invoke([
      '--project',
      root,
      '--session-id',
      'sid-qa',
      '--rid',
      '../escape'
    ]);
    expect(code).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.message).toContain('Invalid rid');
  });
});
