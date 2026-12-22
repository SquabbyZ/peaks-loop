// tests/unit/cli/commands/skill-presence-housekeeping-commands.test.ts
//
// `peaks skill presence:clear`, `peaks skill lease gc` and
// `peaks skill presence:check-stale` through the registered Commander
// commands. Service boundaries are mocked so every project-root fallback,
// empty/active presence state, warning mapping, failure envelope and
// check-stale option branch is deterministic and touches no real project.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  clearSkillPresence: vi.fn(),
  getSkillPresence: vi.fn(),
  checkStalePresence: vi.fn(),
  generateProjectContext: vi.fn(),
  gcStalePresenceLeases: vi.fn(),
  findProjectRoot: vi.fn()
}));

vi.mock('../../../../src/services/skills/skill-presence-service.js', () => ({
  clearSkillPresence: (...args: unknown[]) => control.clearSkillPresence(...args),
  getSkillPresence: (...args: unknown[]) => control.getSkillPresence(...args),
  checkStalePresence: (...args: unknown[]) => control.checkStalePresence(...args)
}));

vi.mock('../../../../src/services/skills/presence-lease-service.js', () => ({
  gcStalePresenceLeases: (...args: unknown[]) => control.gcStalePresenceLeases(...args)
}));

vi.mock('../../../../src/services/memory/project-context-service.js', () => ({
  generateProjectContext: (...args: unknown[]) => control.generateProjectContext(...args)
}));

vi.mock('../../../../src/services/config/config-safety.js', () => ({
  findProjectRoot: (...args: unknown[]) => control.findProjectRoot(...args)
}));

import { registerSkillPresenceHousekeepingCommands } from '../../../../src/cli/commands/core/skill-presence-housekeeping-commands.js';

declareDimensions('tests/unit/cli/commands/skill-presence-housekeeping-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

async function runSkill(args: readonly string[]): Promise<{
  captured: CapturedIo;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const skill = program.command('skill');
  registerSkillPresenceHousekeepingCommands(skill, io);
  await program.parseAsync(['node', 'peaks', 'skill', ...args], { from: 'node' });
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

function gcResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    removed: 0,
    retained: 0,
    trigger: 'manual',
    inFlightBatch: false,
    warnings: [],
    errors: [],
    ...overrides
  };
}

let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.clearSkillPresence.mockReset();
  control.getSkillPresence.mockReset();
  control.checkStalePresence.mockReset();
  control.generateProjectContext.mockReset();
  control.gcStalePresenceLeases.mockReset();
  control.findProjectRoot.mockReset();
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
});

describe('(behavior) skill presence:clear', () => {
  it('when no presence remains, should report cleared true with no survivor actions', async () => {
    // given: an explicit project root where clearing removes a marker and no presence remains
    // when: presence:clear runs with --json
    // then: the envelope says cleared true with no reason key or survivor actions
    control.clearSkillPresence.mockReturnValue(true);
    control.getSkillPresence.mockReturnValue(null);

    const { captured, exitCode } = await runSkill([
      'presence:clear',
      '--project',
      '/explicit/project',
      '--json'
    ]);

    expect(exitCode).toBe(0);
    expect(control.clearSkillPresence).toHaveBeenCalledWith('/explicit/project');
    expect(control.generateProjectContext).toHaveBeenCalledWith('/explicit/project', {
      refreshProjectScan: false
    });
    expect(control.getSkillPresence).toHaveBeenCalledWith('/explicit/project');
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'skill.presence:clear',
      data: {
        active: false,
        removed: true,
        cleared: true,
        projectContextUpdated: true
      },
      warnings: [],
      nextActions: []
    });
    expect(envelope.data).not.toHaveProperty('reason');
  });

  it('when a live lease survives, should report the survivor reason and next actions', async () => {
    // given: an omitted project whose presence is still active after clearing
    // when: presence:clear runs with --json
    // then: the envelope explains the surviving lease and lists the two routes
    control.findProjectRoot.mockReturnValue(null);
    control.clearSkillPresence.mockReturnValue(false);
    control.getSkillPresence.mockReturnValue({ skill: 'peaks-code' });

    const { captured, exitCode } = await runSkill(['presence:clear', '--json']);

    expect(exitCode).toBe(0);
    expect(control.clearSkillPresence).toHaveBeenCalledWith(undefined);
    expect(control.getSkillPresence).toHaveBeenCalledWith(process.cwd());
    const envelope = envelopeOf(captured);
    expect(envelope.data).toEqual({
      active: true,
      removed: false,
      cleared: false,
      reason: 'live-lease-survives-presence-clear',
      projectContextUpdated: true
    });
    expect(envelope.nextActions).toHaveLength(3);
    expect(envelope.nextActions.join('\n')).toContain('workflow-bound lease terminalizes');
  });

  it('when project discovery succeeds and context generation fails, should still report ok', async () => {
    // given: no explicit project, a discovered root and a rejecting context generator
    // when: presence:clear runs without --json
    // then: the context failure is swallowed and the ok data payload is printed
    control.findProjectRoot.mockReturnValue('/auto/root');
    control.clearSkillPresence.mockReturnValue(true);
    control.getSkillPresence.mockReturnValue(null);
    control.generateProjectContext.mockRejectedValue(new Error('context failed'));

    const { captured, exitCode } = await runSkill(['presence:clear']);

    expect(exitCode).toBe(0);
    expect(control.findProjectRoot).toHaveBeenCalledWith(process.cwd());
    expect(control.generateProjectContext).toHaveBeenCalledWith('/auto/root', {
      refreshProjectScan: false
    });
    expect(JSON.parse(captured.text())).toEqual({
      active: false,
      removed: true,
      cleared: true,
      projectContextUpdated: true
    });
    expect(captured.stderrText()).toBe('');
  });
});

describe('(render) skill lease gc', () => {
  it('when --now is supplied, should forward it and map warnings into the envelope', async () => {
    // given: an explicit project, a --now timestamp and two GC warnings
    // when: lease gc runs with --json
    // then: the envelope carries the GC counters, mapped warnings and next actions
    control.gcStalePresenceLeases.mockReturnValue(
      gcResult({
        removed: 2,
        retained: 1,
        warnings: [
          { code: 'PEAKS_GRAPH_REF_BROKEN', leaseRef: 'a', message: 'bad graph' },
          { code: 'W2', leaseRef: 'b', message: 'second' }
        ]
      })
    );

    const { captured, exitCode } = await runSkill([
      'lease',
      'gc',
      '--project',
      '/explicit/project',
      '--now',
      '2026-01-01T00:00:00.000Z',
      '--json'
    ]);

    expect(exitCode).toBe(0);
    expect(control.gcStalePresenceLeases).toHaveBeenCalledWith({
      projectRoot: '/explicit/project',
      now: '2026-01-01T00:00:00.000Z',
      trigger: 'manual'
    });
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'skill.lease.gc',
      data: {
        envelopeVersion: '4.0.8',
        removed: 2,
        retained: 1,
        trigger: 'manual',
        inFlightBatch: false,
        warnings: [
          { code: 'PEAKS_GRAPH_REF_BROKEN', leaseRef: 'a', message: 'bad graph' },
          { code: 'W2', leaseRef: 'b', message: 'second' }
        ],
        errors: []
      },
      warnings: ['PEAKS_GRAPH_REF_BROKEN: bad graph', 'W2: second']
    });
    expect(envelope.nextActions).toHaveLength(2);
  });

  it('when --now and --project are omitted, should discover the root and omit now in human mode', async () => {
    // given: no explicit project or now and a discovered project root
    // when: lease gc runs without --json
    // then: gc receives only projectRoot and trigger, and the data payload is printed
    control.findProjectRoot.mockReturnValue('/found/root');
    control.gcStalePresenceLeases.mockReturnValue(gcResult({ retained: 3 }));

    const { captured, exitCode } = await runSkill(['lease', 'gc']);

    expect(exitCode).toBe(0);
    const arg = control.gcStalePresenceLeases.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(arg).toEqual({ projectRoot: '/found/root', trigger: 'manual' });
    expect(arg).not.toHaveProperty('now');
    const data = JSON.parse(captured.lines()[0] ?? '{}') as Record<string, unknown>;
    expect(data['retained']).toBe(3);
    expect(data['envelopeVersion']).toBe('4.0.8');
    expect(captured.lines().join('\n')).toContain('next: GC predicate:');
  });

  it('when discovery and GC both fail, should fall back to cwd and emit PEAKS_LEASE_GC_FAILED', async () => {
    // given: no explicit project, no discovered root and a throwing GC service
    // when: lease gc runs with --json
    // then: the failure envelope carries the cwd projectRoot and exit code 1
    control.findProjectRoot.mockReturnValue(null);
    control.gcStalePresenceLeases.mockImplementation(() => {
      throw new Error('gc exploded');
    });

    const { captured, exitCode } = await runSkill(['lease', 'gc', '--json']);

    expect(exitCode).toBe(1);
    expect(control.gcStalePresenceLeases).toHaveBeenCalledWith({
      projectRoot: process.cwd(),
      trigger: 'manual'
    });
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'skill.lease.gc',
      code: 'PEAKS_LEASE_GC_FAILED',
      message: 'gc exploded',
      data: { projectRoot: process.cwd() },
      nextActions: ['Re-run with a valid --project and ensure the session is bound.']
    });
  });
});

describe('(a11y) skill presence:check-stale', () => {
  it('when project and current-outer are supplied, should forward them and return the stale result', async () => {
    // given: explicit project and current-outer overrides and a matching presence
    // when: presence:check-stale runs with --json
    // then: the service receives both options and the envelope carries the result
    const presence = { skill: 'peaks-code', sessionId: '2026-10-23-session-abc' };
    control.checkStalePresence.mockReturnValue({
      stale: false,
      reason: null,
      presence,
      currentOuterSessionId: 'outer-1',
      recordedOuterSessionId: 'outer-1'
    });

    const { captured, exitCode } = await runSkill([
      'presence:check-stale',
      '--project',
      '/explicit/project',
      '--current-outer',
      'outer-1',
      '--json'
    ]);

    expect(exitCode).toBe(0);
    expect(control.checkStalePresence).toHaveBeenCalledWith({
      projectRootOverride: '/explicit/project',
      currentOuter: 'outer-1'
    });
    expect(envelopeOf(captured)).toMatchObject({
      ok: true,
      command: 'skill.presence:check-stale',
      data: {
        stale: false,
        reason: null,
        presence,
        currentOuterSessionId: 'outer-1',
        recordedOuterSessionId: 'outer-1'
      }
    });
  });

  it('when overrides are omitted, should call the service with no keys and coerce undefined ids', async () => {
    // given: no project or current-outer flags and a stale result with undefined ids
    // when: presence:check-stale runs without --json
    // then: the service gets an empty object and the printed data uses empty strings
    control.checkStalePresence.mockReturnValue({
      stale: true,
      reason: 'outer-session-mismatch',
      presence: null,
      currentOuterSessionId: undefined,
      recordedOuterSessionId: undefined
    });

    const { captured, exitCode } = await runSkill(['presence:check-stale']);

    expect(exitCode).toBe(0);
    expect(control.checkStalePresence).toHaveBeenCalledWith({});
    expect(JSON.parse(captured.text())).toEqual({
      stale: true,
      reason: 'outer-session-mismatch',
      presence: null,
      currentOuterSessionId: '',
      recordedOuterSessionId: ''
    });
    expect(captured.stderrText()).toBe('');
  });
});
