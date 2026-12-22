// tests/unit/cli/commands/audit-static-runners.test.ts
//
// `peaks audit static` and `peaks audit prose-ratio` runners: project/flag
// preflight, decision-record persistence (success, failure warning, index
// sync), ratio target validation and threshold exit codes.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  runProseRatio,
  runStaticAuditCommand
} from '../../../../src/cli/commands/audit-static-runners.js';

declareDimensions('tests/unit/cli/commands/audit-static-runners.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];

beforeEach(() => {
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = 0;
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-audit-static-'));
  roots.push(root);
  return root;
}

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  warnings: string[];
  nextActions: string[];
  data: Record<string, unknown>;
};

function parseEnvelope(stdout: string[]): Envelope {
  return JSON.parse(stdout.join('\n')) as Envelope;
}

function writeInvalidPreferences(root: string): void {
  mkdirSync(join(root, '.peaks'), { recursive: true });
  writeFileSync(join(root, '.peaks', 'preferences.json'), '{not-json', 'utf8');
}

function writeProseOnlySkill(root: string): void {
  mkdirSync(join(root, 'skills', 'demo'), { recursive: true });
  writeFileSync(
    join(root, 'skills', 'demo', 'SKILL.md'),
    '# Demo\n\nThis MANDATORY frobnicate the widget sentence is prose only.\n',
    'utf8'
  );
}

describe('(behavior) audit static preflight and rendering', () => {
  it('when the project path is missing, should return PROJECT_NOT_FOUND with exit 1', () => {
    // given: a temp root and a nonexistent project path
    // when: runStaticAuditCommand runs with --json
    // then: the refusal envelope carries PROJECT_NOT_FOUND and the empty audit data
    const root = makeProject();
    const { io, captured } = makeCapturedIo();

    runStaticAuditCommand({ project: join(root, 'missing'), json: true }, io);

    const envelope = parseEnvelope(captured.stdout);
    expect(envelope.ok).toBe(false);
    expect(envelope.command).toBe('audit.static');
    expect(envelope.code).toBe('PROJECT_NOT_FOUND');
    expect(envelope.nextActions).toContain('Verify the project path exists and is a directory');
    expect(envelope.data.audit).toMatchObject({ totalRedLines: 0 });
    expect(process.exitCode).toBe(1);
  });

  it('when the project path is a file, should refuse on the human surface', () => {
    // given: a file path passed as --project
    // when: runStaticAuditCommand runs without --json
    // then: stderr names INVALID_PROJECT and the exit code is 1
    const root = makeProject();
    const filePath = join(root, 'not-a-dir.txt');
    writeFileSync(filePath, 'x', 'utf8');
    const { io, captured } = makeCapturedIo();

    runStaticAuditCommand({ project: filePath }, io);

    expect(captured.stderrText()).toContain('INVALID_PROJECT: project path is not a directory');
    expect(process.exitCode).toBe(1);
  });

  it('when --rid is passed without --record, should refuse with FLAGS_CONFLICT', () => {
    // given: a valid project root and only --rid set
    // when: runStaticAuditCommand runs
    // then: the refusal explains that --record is required
    const root = makeProject();
    const { io, captured } = makeCapturedIo();

    runStaticAuditCommand({ project: root, rid: 'rid-1', json: true }, io);

    const envelope = parseEnvelope(captured.stdout);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('FLAGS_CONFLICT');
    expect(envelope.message).toContain('--record');
    expect(envelope.nextActions[0]).toContain('--record');
    expect(process.exitCode).toBe(1);
  });

  it('when the audit runs without --record, should return data without a decision', () => {
    // given: a clean temp project
    // when: runStaticAuditCommand runs with --json and no --record
    // then: the envelope is ok and carries no decision record
    const root = makeProject();
    const { io, captured } = makeCapturedIo();

    runStaticAuditCommand({ project: root, json: true }, io);

    const envelope = parseEnvelope(captured.stdout);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('audit.static');
    expect(envelope.data.decision).toBeUndefined();
    expect(envelope.nextActions).toEqual([]);
    expect(process.exitCode).toBe(0);
  });
});

describe('(integration) audit static decision persistence', () => {
  it('when --record and --rid are set, should persist the decision and report index sync', () => {
    // given: a clean temp project and --record with a rid
    // when: runStaticAuditCommand runs
    // then: the decision record exists and both next actions are emitted
    const root = makeProject();
    const { io, captured } = makeCapturedIo();

    runStaticAuditCommand({ project: root, record: true, rid: 'rid-77', json: true }, io);

    const envelope = parseEnvelope(captured.stdout);
    const decision = envelope.data.decision as {
      filePath: string;
      name: string;
      indexSynced: boolean;
    };
    expect(envelope.ok).toBe(true);
    expect(decision.filePath).toContain('audit-decisions');
    expect(decision.name).toContain('rid-77');
    expect(decision.indexSynced).toBe(true);
    expect(envelope.nextActions).toEqual([
      `Decision record written: ${decision.filePath}`,
      'Index synced: yes (memory hot.decision[] now includes this audit)'
    ]);
  });

  it('when the memory index cannot be read, should report index synced no', () => {
    // given: a project whose index.json is a directory, defeating index reads
    // when: runStaticAuditCommand runs with --record
    // then: the decision lands but its next action says Index synced no
    const root = makeProject();
    mkdirSync(join(root, '.peaks', 'memory', 'index.json'), { recursive: true });
    const { io, captured } = makeCapturedIo();

    runStaticAuditCommand({ project: root, record: true, json: true }, io);

    const envelope = parseEnvelope(captured.stdout);
    const decision = envelope.data.decision as { indexSynced: boolean };
    expect(envelope.ok).toBe(true);
    expect(decision.indexSynced).toBe(false);
    expect(envelope.nextActions[1]).toBe(
      'Index synced: no (memory hot.decision[] now includes this audit)'
    );
  });

  it('when writing the decision record fails, should keep the audit and add a warning', () => {
    // given: a project where `.peaks/memory` is a file, so the decision dir cannot be created
    // when: runStaticAuditCommand runs with --record
    // then: the envelope stays ok, omits decision, and warns about the write failure
    const root = makeProject();
    mkdirSync(join(root, '.peaks'), { recursive: true });
    writeFileSync(join(root, '.peaks', 'memory'), 'not a directory', 'utf8');
    const { io, captured } = makeCapturedIo();

    runStaticAuditCommand({ project: root, record: true, json: true }, io);

    const envelope = parseEnvelope(captured.stdout);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.decision).toBeUndefined();
    expect(envelope.warnings.some((w) => w.startsWith('Failed to write decision record:'))).toBe(
      true
    );
    expect(envelope.nextActions).toEqual([]);
  });

  it('when the scanner throws, should return SCANNER_FAILED with exit 1', () => {
    // given: a project whose preferences.json is malformed, making the audit throw
    // when: runStaticAuditCommand runs
    // then: the catch converts it to a SCANNER_FAILED refusal
    const root = makeProject();
    writeInvalidPreferences(root);
    const { io, captured } = makeCapturedIo();

    runStaticAuditCommand({ project: root, json: true }, io);

    const envelope = parseEnvelope(captured.stdout);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SCANNER_FAILED');
    expect(envelope.message).toContain('PREFERENCES_JSON_INVALID');
    expect(envelope.nextActions).toContain(
      'Inspect scanner logs and re-run with the same --project path'
    );
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) audit prose-ratio runner', () => {
  it('when the project path is missing, should return PROJECT_NOT_FOUND', () => {
    // given: a nonexistent project path
    // when: runProseRatio runs with --json
    // then: the refusal envelope uses audit.prose-ratio and empty ratio data
    const root = makeProject();
    const { io, captured } = makeCapturedIo();

    runProseRatio({ project: join(root, 'missing'), target: '0.05', json: true }, io);

    const envelope = parseEnvelope(captured.stdout);
    expect(envelope.ok).toBe(false);
    expect(envelope.command).toBe('audit.prose-ratio');
    expect(envelope.code).toBe('PROJECT_NOT_FOUND');
    expect(envelope.data).toMatchObject({ totalRedLines: 0, exceeds: false, target: 0.05 });
    expect(process.exitCode).toBe(1);
  });

  it('when --target is not a number in [0, 1], should return INVALID_TARGET', () => {
    // given: a valid project and three invalid target strings
    // when: runProseRatio runs once per target
    // then: every call refuses with INVALID_TARGET and exit 1
    const root = makeProject();
    for (const target of ['abc', '-0.1', '1.5']) {
      process.exitCode = 0;
      const { io, captured } = makeCapturedIo();

      runProseRatio({ project: root, target, json: true }, io);

      const envelope = parseEnvelope(captured.stdout);
      expect(envelope.ok).toBe(false);
      expect(envelope.code).toBe('INVALID_TARGET');
      expect(envelope.message).toContain(target);
      expect(envelope.nextActions[0]).toContain('--target');
      expect(process.exitCode).toBe(1);
    }
  });

  it('when the ratio is within target, should return ok and leave exit code untouched', () => {
    // given: a clean temp project with zero red lines
    // when: runProseRatio runs with target 0.05
    // then: the ratio is zero, within target, and exit code stays 0
    const root = makeProject();
    const { io, captured } = makeCapturedIo();

    runProseRatio({ project: root, target: '0.05', json: true }, io);

    const envelope = parseEnvelope(captured.stdout);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('audit.prose-ratio');
    expect(envelope.data).toMatchObject({ ratio: 0, exceeds: false, proseOnly: 0 });
    expect(envelope.nextActions[0]).toContain('within target 5.00%');
    expect(process.exitCode).toBe(0);
  });

  it('when the ratio exceeds the target, should report exceeds and exit 1', () => {
    // given: a project with one prose-only red line
    // when: runProseRatio runs with target 0.05
    // then: the envelope reports exceeds true and the exit code is 1
    const root = makeProject();
    writeProseOnlySkill(root);
    const { io, captured } = makeCapturedIo();

    runProseRatio({ project: root, target: '0.05', json: true }, io);

    const envelope = parseEnvelope(captured.stdout);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.exceeds).toBe(true);
    expect(envelope.data.proseOnly).toBe(1);
    expect(envelope.nextActions[0]).toContain('exceeds target 5.00%');
    expect(process.exitCode).toBe(1);
  });

  it('when the scanner throws during prose-ratio, should return SCANNER_FAILED', () => {
    // given: a project whose preferences.json is malformed
    // when: runProseRatio runs
    // then: the catch returns SCANNER_FAILED with exit 1
    const root = makeProject();
    writeInvalidPreferences(root);
    const { io, captured } = makeCapturedIo();

    runProseRatio({ project: root, target: '0.05', json: true }, io);

    const envelope = parseEnvelope(captured.stdout);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SCANNER_FAILED');
    expect(process.exitCode).toBe(1);
  });
});
