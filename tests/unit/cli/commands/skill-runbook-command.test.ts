// tests/unit/cli/commands/skill-runbook-command.test.ts
//
// Behaviour + branch coverage for `peaks skill runbook <name>`: the four
// inspection outcomes (ok, destructive --apply ungated, missing runbook, and a
// thrown service error) mapped onto the CLI envelope, exit code and next
// actions. The service is swapped through a conditional override so each
// outcome is exercised deterministically without touching the skills tree.
//
// Dimensions covered: behavior, integration, render, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  result: null as unknown
}));

vi.mock('../../../../src/services/skills/skill-runbook-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/skills/skill-runbook-service.js')
    >();
  return {
    ...actual,
    inspectSkillRunbook: async (...args: Parameters<typeof actual.inspectSkillRunbook>) => {
      if (control.result !== null) {
        if (control.result instanceof Error) throw control.result;
        return control.result as Awaited<ReturnType<typeof actual.inspectSkillRunbook>>;
      }
      return actual.inspectSkillRunbook(...args);
    }
  };
});

import { registerSkillRunbookCommand } from '../../../../src/cli/commands/core/skill-runbook-command.js';
import type { SkillRunbookInspection } from '../../../../src/services/skills/skill-runbook-service.js';

declareDimensions('tests/unit/cli/commands/skill-runbook-command.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

function inspection(overrides: Partial<SkillRunbookInspection> = {}): SkillRunbookInspection {
  return {
    name: 'peaks-demo',
    directory: 'peaks-demo',
    hasRunbook: true,
    peaksCommandCount: 1,
    peaksCommandLines: ['peaks skill list --json'],
    destructiveApplyLines: [],
    hasAuthorizationNote: false,
    ok: true,
    ...overrides
  };
}

async function runRunbook(args: readonly string[]): Promise<{
  stdout: string;
  stderr: string;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const skill = program.command('skill');
  registerSkillRunbookCommand(skill, io);
  await program.parseAsync(args, { from: 'user' });
  return { stdout: captured.text(), stderr: captured.stderrText() };
}

async function runJson(args: readonly string[]): Promise<Envelope> {
  const { stdout } = await runRunbook(args);
  return JSON.parse(stdout) as Envelope;
}

beforeEach(() => {
  process.exitCode = undefined;
  control.result = null;
});

afterEach(() => {
  process.exitCode = undefined;
  control.result = null;
});

describe('Scenario: behavior — every inspection outcome maps to an envelope', () => {
  it('when the inspection is ok, should return the inspection data without an error', async () => {
    // given: a runbook inspection that is healthy
    // when: skill runbook runs with --json
    // then: the envelope is ok and carries the inspection fields
    control.result = inspection();
    const envelope = await runJson(['skill', 'runbook', 'peaks-demo', '--json']);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('skill.runbook');
    expect(envelope.data).toMatchObject({
      name: 'peaks-demo',
      hasRunbook: true,
      peaksCommandCount: 1,
      ok: true
    });
    expect(process.exitCode).toBeUndefined();
  });

  it('when destructive apply lines lack an authorization note, should fail as ungated', async () => {
    // given: a runbook with two ungated destructive --apply commands
    // when: skill runbook runs with --json
    // then: the envelope names the ungated code, count and remediation
    control.result = inspection({
      ok: false,
      destructiveApplyLines: ['peaks memory sync --apply', 'peaks standards init --apply'],
      hasAuthorizationNote: false
    });
    const envelope = await runJson(['skill', 'runbook', 'peaks-demo', '--json']);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SKILL_RUNBOOK_APPLY_UNGATED');
    expect(envelope.message).toContain('has 2 destructive --apply command(s)');
    expect(envelope.nextActions.join('\n')).toContain(
      'Add an authorization or --dry-run note next to destructive --apply lines'
    );
    expect(process.exitCode).toBe(1);
  });

  it('when the skill has no runbook section, should fail as missing', async () => {
    // given: a skill whose runbook section is absent
    // when: skill runbook runs with --json
    // then: the envelope names the missing section and how to add it
    control.result = inspection({
      ok: false,
      hasRunbook: false,
      peaksCommandCount: 0,
      peaksCommandLines: [],
      destructiveApplyLines: [],
      hasAuthorizationNote: false
    });
    const envelope = await runJson(['skill', 'runbook', 'peaks-demo', '--json']);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SKILL_RUNBOOK_MISSING');
    expect(envelope.message).toBe('Skill peaks-demo is missing a ## Default runbook section');
    expect(envelope.nextActions.join('\n')).toContain(
      'Add a `## Default runbook` section to the skill SKILL.md'
    );
    expect(process.exitCode).toBe(1);
  });

  it('when the service throws, should fail with SKILL_NOT_FOUND and the name', async () => {
    // given: an inspection that throws a not-found error
    // when: skill runbook runs with --json
    // then: the envelope carries SKILL_NOT_FOUND, the message and the name
    control.result = new Error('Skill "peaks-nope" not found under skills directory');
    const envelope = await runJson(['skill', 'runbook', 'peaks-nope', '--json']);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SKILL_NOT_FOUND');
    expect(envelope.message).toBe('Skill "peaks-nope" not found under skills directory');
    expect(envelope.data).toEqual({ name: 'peaks-nope' });
    expect(process.exitCode).toBe(1);
  });
});

describe('Scenario: a11y — human-mode failures show the code and next actions', () => {
  it('when a missing runbook fails without --json, should print to stderr', async () => {
    // given: a missing-runbook inspection and human output mode
    // when: skill runbook runs without --json
    // then: stderr carries the failure code and the actionable next actions
    control.result = inspection({
      ok: false,
      hasRunbook: false,
      peaksCommandCount: 0,
      peaksCommandLines: [],
      destructiveApplyLines: [],
      hasAuthorizationNote: false
    });
    const { stderr } = await runRunbook(['skill', 'runbook', 'peaks-demo']);
    expect(stderr).toContain('SKILL_RUNBOOK_MISSING:');
    expect(stderr).toContain('Add a `## Default runbook` section to the skill SKILL.md');
    expect(process.exitCode).toBe(1);
  });
});
