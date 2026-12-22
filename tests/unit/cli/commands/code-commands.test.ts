// tests/unit/cli/commands/code-commands.test.ts
//
// The `peaks code` registrar plus the exported CodePlan builder and fast-mode
// runner: step order/kinds, fast-mode skipping, repair-loop flags, hook
// invocation order and the registered command tree.
//
// Dimensions covered: behavior, render, integration.
// a11y is omitted because this module emits no stdout/stderr text or exit code
// of its own; the plan printer and other subcommands own their output surfaces.

import { Command } from 'commander';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  buildCodePlan,
  registerCodeCommands,
  runCodeFast,
  type CodeHooks,
  type CodePlan
} from '../../../../src/cli/commands/code-commands.js';

declareDimensions(
  'tests/unit/cli/commands/code-commands.test.ts',
  ['behavior', 'render', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'module emits no stdout/stderr or exit code; printers live in sibling commands'
    }
  ]
);

type HookCall = { step: string; ctx: Record<string, unknown> };

function recordingHooks(): { hooks: CodeHooks; calls: HookCall[] } {
  const calls: HookCall[] = [];
  const hooks: CodeHooks = {
    memory: async (ctx) => {
      calls.push({ step: 'memory', ctx });
    },
    preflight: async (ctx) => {
      calls.push({ step: 'preflight', ctx });
    },
    rd: async (ctx) => {
      calls.push({ step: 'rd', ctx });
    },
    qa: async (ctx) => {
      calls.push({ step: 'qa', ctx });
    },
    emit: async (ctx) => {
      calls.push({ step: 'emit', ctx });
    }
  };
  return { hooks, calls };
}

describe('(render) buildCodePlan', () => {
  it('when fast is false, should mark no step skipped and enable the QA repair loop', () => {
    // given: a normal-mode plan request
    // when: buildCodePlan builds the plan
    // then: all five steps run in order and only qa-cycle carries repairLoop true
    const plan = buildCodePlan({ sessionId: 'sid-1', fast: false });
    expect(plan.sessionId).toBe('sid-1');
    expect(plan.steps.map((step) => step.id)).toEqual([
      'load-memory',
      'standards-preflight',
      'rd-cycle',
      'qa-cycle',
      'emit-txt'
    ]);
    expect(plan.steps.map((step) => step.kind)).toEqual([
      'memory',
      'preflight',
      'rd',
      'qa',
      'emit'
    ]);
    expect(plan.steps.every((step) => !step.skipped)).toBe(true);
    expect(plan.steps[3]).toEqual({
      id: 'qa-cycle',
      kind: 'qa',
      skipped: false,
      repairLoop: true
    });
    expect('repairLoop' in (plan.steps[0] ?? {})).toBe(false);
  });

  it('when fast is true, should skip memory and preflight and disable the QA repair loop', () => {
    // given: a fast-mode plan request
    // when: buildCodePlan builds the plan
    // then: memory and preflight are skipped and qa-cycle reports repairLoop false
    const plan = buildCodePlan({ sessionId: 'sid-2', fast: true });
    expect(plan.steps.map((step) => step.skipped)).toEqual([true, true, false, false, false]);
    expect(plan.steps[3]).toEqual({
      id: 'qa-cycle',
      kind: 'qa',
      skipped: false,
      repairLoop: false
    });
  });
});

describe('(behavior) runCodeFast', () => {
  it('when a full plan runs, should call every hook in order with session context', async () => {
    // given: a non-fast plan and recording hooks
    // when: runCodeFast executes the plan
    // then: every hook runs once in order and qa receives repairLoop true
    const plan = buildCodePlan({ sessionId: 'sid-1', fast: false });
    const { hooks, calls } = recordingHooks();
    const result = await runCodeFast({ sessionId: 'sid-1', plan, hooks });
    expect(result.ok).toBe(true);
    expect(result.sessionId).toBe('sid-1');
    expect(result.skipped).toEqual([]);
    expect(result.steps).toEqual(plan.steps);
    expect(typeof result.elapsedMs).toBe('number');
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(calls).toEqual([
      { step: 'memory', ctx: { sessionId: 'sid-1' } },
      { step: 'preflight', ctx: { sessionId: 'sid-1' } },
      { step: 'rd', ctx: { sessionId: 'sid-1' } },
      { step: 'qa', ctx: { sessionId: 'sid-1', repairLoop: true } },
      { step: 'emit', ctx: { sessionId: 'sid-1' } }
    ]);
  });

  it('when a fast plan runs, should skip memory and preflight hooks and run qa without repair', async () => {
    // given: a fast plan and recording hooks
    // when: runCodeFast executes the plan
    // then: skipped steps are recorded and the remaining hooks run with repairLoop false
    const plan = buildCodePlan({ sessionId: 'sid-2', fast: true });
    const { hooks, calls } = recordingHooks();
    const result = await runCodeFast({ sessionId: 'sid-2', plan, hooks });
    expect(result.skipped).toEqual(['load-memory', 'standards-preflight']);
    expect(calls).toEqual([
      { step: 'rd', ctx: { sessionId: 'sid-2' } },
      { step: 'qa', ctx: { sessionId: 'sid-2', repairLoop: false } },
      { step: 'emit', ctx: { sessionId: 'sid-2' } }
    ]);
  });

  it('when a custom plan marks a non-standard step skipped, should skip that hook too', async () => {
    // given: a plan whose rd-cycle step is marked skipped
    // when: runCodeFast executes it
    // then: rd is reported skipped and its hook is not called
    const base = buildCodePlan({ sessionId: 'sid-3', fast: false });
    const plan: CodePlan = {
      sessionId: 'sid-3',
      steps: base.steps.map((step) => (step.id === 'rd-cycle' ? { ...step, skipped: true } : step))
    };
    const { hooks, calls } = recordingHooks();
    const result = await runCodeFast({ sessionId: 'sid-3', plan, hooks });
    expect(result.skipped).toEqual(['rd-cycle']);
    expect(calls.map((call) => call.step)).toEqual(['memory', 'preflight', 'qa', 'emit']);
  });

  it('when a qa step lacks repairLoop, should pass repairLoop false to the hook', async () => {
    // given: a plan whose qa-cycle step has no repairLoop property
    // when: runCodeFast executes it
    // then: the qa hook still receives repairLoop false
    const base = buildCodePlan({ sessionId: 'sid-4', fast: false });
    const plan: CodePlan = {
      sessionId: 'sid-4',
      steps: base.steps.map((step) =>
        step.id === 'qa-cycle' ? { id: step.id, kind: step.kind, skipped: step.skipped } : step
      )
    };
    const { hooks, calls } = recordingHooks();
    await runCodeFast({ sessionId: 'sid-4', plan, hooks });
    const qaCall = calls.find((call) => call.step === 'qa');
    expect(qaCall?.ctx).toEqual({ sessionId: 'sid-4', repairLoop: false });
  });
});

describe('(integration) registerCodeCommands', () => {
  it('when registerCodeCommands runs, should register the hidden code root and all subcommands', () => {
    // given: a fresh Commander program and captured IO
    // when: registerCodeCommands attaches the code tree
    // then: one code command exists with the full ordered subcommand list
    const program = new Command();
    const { io } = makeCapturedIo();
    registerCodeCommands(program, io);
    expect(program.commands.map((command) => command.name())).toEqual(['code']);
    const code = program.commands[0];
    expect(code?.description()).toContain('peaks-code');
    expect(code?.commands.map((command) => command.name())).toEqual([
      'plan',
      'should-pause',
      'mode',
      'detect-job',
      'read-job-shape',
      'post-compact-detect',
      'auto-compact',
      'context-now',
      'context-audit',
      'gate-step-08',
      'emit-handoff',
      'orchestrator-can-do',
      'run',
      'control'
    ]);
    const mode = code?.commands.find((command) => command.name() === 'mode');
    expect(mode?.commands.map((command) => command.name())).toEqual(['status']);
  });
});
