// tests/unit/cli/commands/dispatch-from-handoff.test.ts
//
// `peaks sub-agent dispatch --from-handoff`: the task prompt comes from the
// single handoff via `buildRolePrompt` (role contract + only the role's
// sections), the role's required sections are verified before dispatch, and
// the envelope publishes `data.handoff`.
//
// Dimensions covered:
//   - behavior:    the resolved prompt, extra context, error feedback, refusals
//   - integration: the real registered dispatch action and a real temp handoff
//   - render:      the envelope's `data.handoff` metadata
//   - a11y:        stable refusal codes, exit status and nextActions

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createHandoff, writeHandoffSection, type HandoffSectionStatus } from 'peaks-loop-mut';

// CLI subprocess tests: process spawn + git work under full-suite load can
// exceed the default 30s budget without a product defect.
vi.setConfig({ testTimeout: 120_000 });

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { registerSubAgentCommands } from '~/src/cli/commands/sub-agent-commands';
import { parseCliEnvelopeWith } from '~/src/cli/cli-envelope';

declareDimensions('tests/unit/cli/commands/dispatch-from-handoff.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = '2026-12-28-session-handoff';
const RID = 'r1';
const NOW = '2026-12-28T00:00:00.000Z';
const GOAL_MARKER = 'GOAL-RD-MARKER: ship the handoff.';
const CHANGES_MARKER = 'CHANGES-RD-MARKER: touched a.ts.';
const PLAN_MARKER = 'PLAN-ONLY-MARKER: secret plan.';
const QA_ONLY_MARKER = 'QA-ONLY-MARKER: unrelated qa body.';
const POLICY_MARKER = 'RD-POLICY-MARKER: policy body.';

const successSchema = z.looseObject({
  toolCall: z.object({ args: z.object({ prompt: z.string() }).loose() }).loose(),
  handoff: z
    .object({ path: z.string(), bytes: z.number(), sections: z.array(z.string()) })
    .loose()
    .optional(),
  originalPromptSize: z.number(),
  promptSize: z.number()
});

const failureSchema = z.looseObject({
  errors: z.array(z.object({ code: z.string(), section: z.string().optional() }).loose()).optional()
});

type SuccessData = z.infer<typeof successSchema>;
type FailureData = z.infer<typeof failureSchema>;

let project = '';
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'dispatch-from-handoff-'));
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  rmSync(project, { recursive: true, force: true });
});

interface SeedSection {
  readonly id: string;
  readonly owner: string;
  readonly body: string;
  readonly status?: HandoffSectionStatus;
}

function seedHandoff(sections: readonly SeedSection[]): void {
  createHandoff({ projectRoot: project, sessionId: SID, rid: RID, now: NOW });
  for (const section of sections) {
    writeHandoffSection({
      projectRoot: project,
      sessionId: SID,
      rid: RID,
      id: section.id,
      owner: section.owner,
      status: section.status ?? 'verified',
      body: section.body,
      now: NOW
    });
  }
}

function seedPolicy(): void {
  const dir = join(project, '.peaks', 'policy');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'rd-dispatch.md'), `${POLICY_MARKER}\n`, 'utf8');
}

async function dispatchRaw(
  role: string,
  extraArgs: readonly string[],
  requestId: string | null = RID
): Promise<string> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerSubAgentCommands(program, io);
  const args = ['sub-agent', 'dispatch', role, ...extraArgs];
  if (requestId !== null) args.push('--request-id', requestId);
  args.push('--session-id', SID, '--project', project, '--graph-node', 'n1', '--json');
  process.exitCode = 0;
  await program.parseAsync(args, { from: 'user' });
  return captured.text().trim();
}

async function dispatchOk(
  role: string,
  extraArgs: readonly string[] = ['--from-handoff']
): Promise<SuccessData> {
  const raw = await dispatchRaw(role, extraArgs);
  const envelope = parseCliEnvelopeWith(raw, successSchema);
  expect(envelope.ok).toBe(true);
  return envelope.data;
}

async function dispatchFailure(
  role: string,
  extraArgs: readonly string[],
  requestId: string | null = RID
): Promise<{ code: string | undefined; data: FailureData; nextActions: string[] }> {
  const raw = await dispatchRaw(role, extraArgs, requestId);
  const envelope = parseCliEnvelopeWith(raw, failureSchema);
  expect(envelope.ok).toBe(false);
  expect(process.exitCode).toBe(1);
  return {
    code: envelope.code,
    data: envelope.data,
    nextActions: envelope.nextActions ?? []
  };
}

describe('Scenario: behavior — handoff-backed prompt composition', () => {
  it('when rd dispatches from a verified goal, should build the role prompt and skip the policy block', async () => {
    // given: a verified goal, an unrelated qa section and an rd policy file
    // when: dispatch runs with --from-handoff and no --prompt
    // then: the prompt carries the goal slice, steps, output contract and no policy/qa body
    seedHandoff([
      { id: 'goal', owner: 'prd', body: GOAL_MARKER },
      { id: 'qa', owner: 'qa', body: QA_ONLY_MARKER }
    ]);
    seedPolicy();

    const data = await dispatchOk('rd');
    const prompt = data.toolCall.args.prompt;

    expect(prompt).toContain(GOAL_MARKER);
    expect(prompt).toContain('## Steps');
    expect(prompt).toContain('## Output contract');
    expect(prompt).toContain(`--session-id ${SID}`);
    expect(prompt).not.toContain(QA_ONLY_MARKER);
    expect(prompt).not.toContain(POLICY_MARKER);
    expect(prompt).toContain('## Artifact contract');
    expect(prompt).toContain('Karpathy-guidelines context');
  });

  it('when --from-handoff has no --prompt, should succeed without MISSING_PROMPT', async () => {
    // given: a verified goal handoff
    // when: dispatch runs with --from-handoff only
    // then: the dispatch succeeds and the goal body is in the prompt
    seedHandoff([{ id: 'goal', owner: 'prd', body: GOAL_MARKER }]);

    const data = await dispatchOk('rd');

    expect(data.toolCall.args.prompt).toContain(GOAL_MARKER);
  });

  it('when --prompt is passed with --from-handoff, should put it under Extra context', async () => {
    // given: a verified goal handoff and a caller note
    // when: dispatch runs with --from-handoff --prompt "note"
    // then: the note appears under the Extra context heading, not as the task body
    seedHandoff([{ id: 'goal', owner: 'prd', body: GOAL_MARKER }]);

    const data = await dispatchOk('rd', ['--from-handoff', '--prompt', 'caller-note']);

    expect(data.toolCall.args.prompt).toContain('## Extra context\ncaller-note');
    expect(data.toolCall.args.prompt).toContain(GOAL_MARKER);
  });

  it('when an error file is given, should list its lines under Previous verify errors', async () => {
    // given: a verified goal handoff and an error file with two lines
    // when: dispatch runs with --handoff-error-file
    // then: both lines appear under the Previous verify errors heading
    seedHandoff([{ id: 'goal', owner: 'prd', body: GOAL_MARKER }]);
    const errorFile = join(project, 'verify-errors.txt');
    writeFileSync(errorFile, 'ERR-ONE\nERR-TWO\n', 'utf8');

    const data = await dispatchOk('rd', ['--from-handoff', '--handoff-error-file', errorFile]);

    expect(data.toolCall.args.prompt).toContain('## Previous verify errors');
    expect(data.toolCall.args.prompt).toContain('- ERR-ONE');
    expect(data.toolCall.args.prompt).toContain('- ERR-TWO');
  });

  it('when qa dispatches from verified goal and changes, should exclude the plan body', async () => {
    // given: verified goal, plan and changes sections
    // when: qa dispatches with --from-handoff
    // then: goal and changes are present, plan is absent, and the owner is qa
    seedHandoff([
      { id: 'goal', owner: 'prd', body: GOAL_MARKER },
      { id: 'plan', owner: 'rd', body: PLAN_MARKER },
      { id: 'changes', owner: 'rd', body: CHANGES_MARKER }
    ]);

    const data = await dispatchOk('qa');
    const prompt = data.toolCall.args.prompt;

    expect(prompt).toContain(GOAL_MARKER);
    expect(prompt).toContain(CHANGES_MARKER);
    expect(prompt).not.toContain(PLAN_MARKER);
    expect(prompt).toContain('--owner qa');
  });

  it('when dispatch omits --from-handoff and --prompt, should keep the legacy MISSING_PROMPT gate', async () => {
    // given: a verified goal handoff and a legacy dispatch with no prompt
    // when: dispatch runs without --from-handoff
    // then: the legacy refusal is still returned and exits 1
    seedHandoff([{ id: 'goal', owner: 'prd', body: GOAL_MARKER }]);

    const failure = await dispatchFailure('rd', []);

    expect(failure.code).toBe('MISSING_PROMPT');
  });
});

describe('Scenario: render — envelope handoff metadata', () => {
  it('when rd dispatches from a verified goal, should publish handoff path, bytes and sections', async () => {
    // given: a verified goal handoff
    // when: dispatch runs with --from-handoff
    // then: data.handoff names the file, the prompt bytes and only the goal section
    seedHandoff([{ id: 'goal', owner: 'prd', body: GOAL_MARKER }]);

    const data = await dispatchOk('rd');

    expect(data.handoff?.sections).toEqual(['goal']);
    expect(data.handoff?.bytes).toBeGreaterThan(GOAL_MARKER.length);
    expect(data.handoff?.bytes).toBeLessThanOrEqual(6000);
    expect(data.handoff?.path.endsWith(join('handoff', `${RID}.md`))).toBe(true);
  });
});

describe('Scenario: integration — real handoff store and error file', () => {
  it('when goal is draft, should return HANDOFF_VERIFY_FAILED with structured errors', async () => {
    // given: a draft goal section in the real temp handoff
    // when: rd dispatches with --from-handoff
    // then: verification fails with HANDOFF_STATUS_NOT_VERIFIED and exits 1
    seedHandoff([{ id: 'goal', owner: 'prd', body: GOAL_MARKER, status: 'draft' }]);

    const failure = await dispatchFailure('rd', ['--from-handoff']);

    expect(failure.code).toBe('HANDOFF_VERIFY_FAILED');
    expect(failure.data.errors?.map((entry) => entry.code)).toContain(
      'HANDOFF_STATUS_NOT_VERIFIED'
    );
  });

  it('when qa has no changes section, should return HANDOFF_VERIFY_FAILED', async () => {
    // given: only a verified goal section for a qa dispatch
    // when: qa dispatches with --from-handoff
    // then: the missing changes section fails verification and exits 1
    seedHandoff([{ id: 'goal', owner: 'prd', body: GOAL_MARKER }]);

    const failure = await dispatchFailure('qa', ['--from-handoff']);

    expect(failure.code).toBe('HANDOFF_VERIFY_FAILED');
    expect(failure.data.errors?.map((entry) => entry.code)).toContain('HANDOFF_SECTION_MISSING');
  });
});

describe('Scenario: a11y — named refusals with exit 1', () => {
  it('when --request-id is absent, should refuse with HANDOFF_RID_REQUIRED', async () => {
    // given: a verified goal handoff and a dispatch with no request id
    // when: dispatch runs with --from-handoff
    // then: the refusal names the missing request id and exits 1
    seedHandoff([{ id: 'goal', owner: 'prd', body: GOAL_MARKER }]);

    const failure = await dispatchFailure('rd', ['--from-handoff'], null);

    expect(failure.code).toBe('HANDOFF_RID_REQUIRED');
  });

  it('when no handoff file exists, should refuse with HANDOFF_NOT_FOUND', async () => {
    // given: an empty temp project with no handoff file
    // when: dispatch runs with --from-handoff
    // then: the refusal names the init command and exits 1
    const failure = await dispatchFailure('rd', ['--from-handoff']);

    expect(failure.code).toBe('HANDOFF_NOT_FOUND');
    expect(failure.nextActions.join(' ')).toContain(`peaks handoff init --rid ${RID}`);
  });

  it('when the role is unsupported, should refuse with HANDOFF_ROLE_UNSUPPORTED', async () => {
    // given: a verified goal handoff and the prd role
    // when: dispatch runs with --from-handoff
    // then: the refusal names rd and qa and exits 1
    seedHandoff([{ id: 'goal', owner: 'prd', body: GOAL_MARKER }]);

    const failure = await dispatchFailure('prd', ['--from-handoff']);

    expect(failure.code).toBe('HANDOFF_ROLE_UNSUPPORTED');
    expect(failure.nextActions.join(' ')).toMatch(/rd.*qa|qa.*rd/);
  });

  it('when --from-handoff is combined with --from-dag, should enter the DAG path instead of being refused', async () => {
    // given: a verified goal handoff and a DAG node whose requestId names it
    // when: dispatch runs with --from-handoff --from-dag
    // then: the DAG path runs and emits a toolCall built from that handoff
    seedHandoff([{ id: 'goal', owner: 'prd', body: GOAL_MARKER }]);
    const dagPath = join(project, 'dag.json');
    writeFileSync(
      dagPath,
      JSON.stringify({ nodes: [{ id: 'A', role: 'rd', requestId: RID }], edges: [] }),
      'utf8'
    );

    const raw = await dispatchRaw('rd', ['--from-handoff', '--from-dag', dagPath]);
    const envelope = parseCliEnvelopeWith(
      raw,
      z.looseObject({
        toolCalls: z.array(z.object({ args: z.object({ prompt: z.string() }).loose() }).loose())
      })
    );

    expect(envelope.ok).toBe(true);
    expect(process.exitCode ?? 0).toBe(0);
    expect(envelope.data.toolCalls[0]?.args.prompt).toContain(GOAL_MARKER);
  });
});
