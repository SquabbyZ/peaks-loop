// tests/unit/cli/commands/sc-commands.test.ts
//
// `peaks sc status|help|impact|retention|validate|boundary` through the
// registered Commander tree: JSON and text rendering, repeatable option
// accumulation, and the missing-vs-present optional-field branches.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

import { registerSCCommands } from '../../../../src/cli/commands/sc-commands.js';

declareDimensions('tests/unit/cli/commands/sc-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

let ws: TmpWorkspace;
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-sc-commands-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  const emptyHome = join(ws.path, 'empty-home');
  mkdirSync(emptyHome, { recursive: true });
  withEnv('HOME', emptyHome);
  withEnv('USERPROFILE', emptyHome);
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

async function runSc(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerSCCommands(program, io);
  await program.parseAsync(['sc', ...args], { from: 'user' });
  return captured;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

describe('(render) status and help surfaces', () => {
  it('when status runs with --json, should report the traceability status envelope', async () => {
    // given: a temp workspace with no configured workspace
    // when: sc status runs with --json
    // then: the envelope is ok, lists three required artifacts, and offers workspace add
    const captured = await runSc(['status', '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('sc.status');
    expect(envelope.data).toMatchObject({
      sessionId: null,
      hasArtifactRepo: false,
      artifactSyncStatus: 'unknown',
      localArtifactPath: '.peaks-artifacts'
    });
    expect(envelope.data.requiredArtifacts).toHaveLength(3);
    const statusData = envelope.data as { nextActions: string[] };
    expect(statusData.nextActions[0]).toContain('peaks config workspace add');
  });

  it('when status runs without --json, should print the raw status data', async () => {
    // given: a temp workspace with no configured workspace
    // when: sc status runs without --json
    // then: stdout carries the data JSON without the envelope head
    const captured = await runSc(['status']);
    const data = JSON.parse(captured.text()) as Record<string, unknown>;
    expect(data.artifactSyncStatus).toBe('unknown');
    expect('ok' in data).toBe(false);
  });

  it('when help runs in text and JSON modes, should render the same help text', async () => {
    // given: the registered sc command
    // when: sc help runs without --json and then with --json
    // then: text mode writes the raw help block and JSON mode wraps it in an envelope
    const textCaptured = await runSc(['help']);
    const text = textCaptured.text();
    expect(text).toContain('peaks sc status');
    expect(text).toContain('peaks sc impact');
    const jsonCaptured = await runSc(['help', '--json']);
    const envelope = envelopeOf(jsonCaptured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('sc.help');
    expect(envelope.data.helpText).toBe(text);
  });
});

describe('(behavior) impact, retention and boundary option forwarding', () => {
  it('when impact runs without options, should default both lists to empty', async () => {
    // given: the registered sc impact command
    // when: sc impact runs with only --json
    // then: affectedModules and affectedFiles are empty arrays
    const captured = await runSc(['impact', '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('sc.impact');
    expect(envelope.data).toMatchObject({
      sessionId: '',
      sourceArtifacts: [],
      affectedModules: [],
      affectedFiles: []
    });
  });

  it('when impact repeats --module and --file, should collect every value', async () => {
    // given: two modules and two files supplied as repeatable flags
    // when: sc impact runs with --json
    // then: the envelope carries both lists in order
    const captured = await runSc([
      'impact',
      '--module',
      'm1',
      '--module',
      'm2',
      '--file',
      'f1',
      '--file',
      'f2',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.data.affectedModules).toEqual(['m1', 'm2']);
    expect(envelope.data.affectedFiles).toEqual(['f1', 'f2']);
  });

  it('when retention runs without optional artifacts, should default every list to empty', async () => {
    // given: one required slice id and no artifact flags
    // when: sc retention runs with --json
    // then: every artifact list is empty and retentionStatus is pending
    const captured = await runSc(['retention', '--slice-id', 'slice-1', '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('sc.retention');
    expect(envelope.data).toEqual({
      sliceId: 'slice-1',
      prdArtifacts: [],
      rdArtifacts: [],
      qaArtifacts: [],
      coverageArtifacts: [],
      reviewArtifacts: [],
      codeChanges: [],
      retentionStatus: 'pending',
      commitHash: null,
      rollbackPoint: null
    });
  });

  it('when retention passes every artifact flag, should collect each repeated list', async () => {
    // given: every artifact flag supplied, with prd repeated
    // when: sc retention runs with --json
    // then: each field carries exactly its supplied values
    const captured = await runSc([
      'retention',
      '--slice-id',
      'slice-2',
      '--prd',
      'p1',
      '--prd',
      'p2',
      '--rd',
      'r1',
      '--qa',
      'q1',
      '--coverage',
      'c1',
      '--review',
      'v1',
      '--code',
      's1',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.data).toMatchObject({
      sliceId: 'slice-2',
      prdArtifacts: ['p1', 'p2'],
      rdArtifacts: ['r1'],
      qaArtifacts: ['q1'],
      coverageArtifacts: ['c1'],
      reviewArtifacts: ['v1'],
      codeChanges: ['s1']
    });
  });

  it('when boundary runs without optional paths, should default both lists to empty', async () => {
    // given: a slice id and no artifact or code flags
    // when: sc boundary runs with --json
    // then: artifacts and codeFiles are empty and the slice id is echoed
    const captured = await runSc(['boundary', '--slice-id', 'slice-1', '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('sc.boundary');
    expect(envelope.data).toMatchObject({
      sliceId: 'slice-1',
      artifacts: [],
      codeFiles: []
    });
  });

  it('when boundary passes artifact and code flags, should collect every path', async () => {
    // given: a slice id with repeated artifact and code paths
    // when: sc boundary runs with --json
    // then: both lists carry the supplied paths in order
    const captured = await runSc([
      'boundary',
      '--slice-id',
      'slice-2',
      '--artifact',
      'a1.md',
      '--artifact',
      'a2.md',
      '--code',
      'src/a.ts',
      '--code',
      'src/b.ts',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.data.artifacts).toEqual(['a1.md', 'a2.md']);
    expect(envelope.data.codeFiles).toEqual(['src/a.ts', 'src/b.ts']);
  });
});

describe('(a11y) validation codes', () => {
  it('when the slice id is unsafe, should report the invalid-slice-id refusal', async () => {
    // given: a slice id containing a slash
    // when: sc validate runs with --json
    // then: valid is false with the invalid-slice-id missing artifact
    const captured = await runSc(['validate', '--slice-id', 'bad/id', '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('sc.validate');
    expect(envelope.data).toMatchObject({
      valid: false,
      missingArtifacts: ['Invalid slice id'],
      resolvedSessionId: null
    });
  });

  it('when no workspace is configured, should report the missing-workspace refusal', async () => {
    // given: a safe slice id in a project with no workspace config
    // when: sc validate runs with --json
    // then: valid is false and the warning says a workspace is required
    const captured = await runSc(['validate', '--slice-id', 'slice-1', '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({
      valid: false,
      missingArtifacts: ['No workspace configured'],
      warnings: ['Cannot validate without a configured workspace']
    });
  });
});
