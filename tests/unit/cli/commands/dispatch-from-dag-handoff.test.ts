// tests/unit/cli/commands/dispatch-from-dag-handoff.test.ts
//
// v0.4 — handoff-backed DAG dispatch: `peaks sub-agent dispatch --from-dag
// <file> --from-handoff` builds each rd/qa node prompt from that node's own
// single handoff via `buildRolePrompt`, verifies required sections before
// emitting anything, refuses with a structured DAG failure, and publishes an
// additive `handoffs` map on the success envelope. Without the flag the DAG
// path stays byte-identical to the legacy prompt.
//
// Dimensions covered:
//   - behavior:    per-node prompt composition, extra context, legacy control
//   - integration: real temp handoff store via createHandoff/writeHandoffSection
//   - render:      the additive `handoffs` envelope metadata
//   - a11y:        named refusal codes, `data.nodes`, nextActions and exit 1

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createHandoff, writeHandoffSection, type HandoffSectionStatus } from 'peaks-loop-mut';

vi.setConfig({ testTimeout: 120_000 });

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { parseCliEnvelopeWith } from '~/src/cli/cli-envelope';
import { runDispatchFromDag } from '~/src/cli/commands/dispatch-from-dag';
import type { DispatchOptions } from '~/src/cli/commands/sub-agent-shared';
import { CONCURRENCY_DISPATCH_BLOCK } from '~/src/services/dispatch/concurrency-dispatch-block';

declareDimensions('tests/unit/cli/commands/dispatch-from-dag-handoff.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = '2026-12-28-session-v04';
const NOW = '2026-12-28T00:00:00.000Z';
const GOAL_A = 'GOAL-A-MARKER: ship handoff-backed DAG dispatch.';
const GOAL_B = 'GOAL-B-MARKER: the sibling node handoff.';
const CHANGES_MARKER = 'CHANGES-QA-MARKER: rd changed a.ts.';
const LEGACY_BODY = 'LEGACY-PROMPT-BODY: free-text node prompt.';
const EXTRA_NOTE = 'NODE-EXTRA-NOTE: caller context for the leaf.';

const toolCallSchema = z.object({ args: z.object({ prompt: z.string() }).loose() }).loose();

const handoffInfoSchema = z
  .object({
    path: z.string(),
    bytes: z.number(),
    sections: z.array(z.string())
  })
  .loose();

const successSchema = z.looseObject({
  toolCalls: z.array(toolCallSchema),
  handoffs: z.record(z.string(), handoffInfoSchema).optional(),
  firstLevelWaves: z
    .array(z.looseObject({ slices: z.array(z.string()) }))
    .nullable()
    .optional()
});

const nodeFailureSchema = z
  .object({
    sliceId: z.string(),
    rid: z.string(),
    code: z.string(),
    errors: z.array(z.looseObject({ code: z.string(), section: z.string().optional() })).optional()
  })
  .loose();

const failureSchema = z.looseObject({ nodes: z.array(nodeFailureSchema) });

interface SeedSection {
  readonly id: string;
  readonly owner: string;
  readonly body: string;
  readonly status?: HandoffSectionStatus;
}

let project = '';
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'dispatch-from-dag-handoff-'));
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  rmSync(project, { recursive: true, force: true });
});

function seedHandoff(rid: string, sections: readonly SeedSection[]): void {
  createHandoff({ projectRoot: project, sessionId: SID, rid, now: NOW });
  for (const section of sections) {
    writeHandoffSection({
      projectRoot: project,
      sessionId: SID,
      rid,
      id: section.id,
      owner: section.owner,
      status: section.status ?? 'verified',
      body: section.body,
      now: NOW
    });
  }
}

function writeDag(nodes: readonly unknown[], edges: readonly unknown[] = []): string {
  const file = join(project, 'dag.json');
  writeFileSync(file, JSON.stringify({ nodes, edges }), 'utf8');
  return file;
}

async function runDag(fromDag: string, extra: Partial<DispatchOptions> = {}): Promise<string> {
  const { io, captured } = makeCapturedIo();
  const options: DispatchOptions = { fromDag, project, sessionId: SID, ...extra };
  await runDispatchFromDag('rd', options, true, io);
  return captured.text().trim();
}

function parseSuccess(raw: string) {
  const envelope = parseCliEnvelopeWith(raw, successSchema);
  expect(envelope.ok).toBe(true);
  return envelope;
}

function parseFailure(raw: string) {
  const envelope = parseCliEnvelopeWith(raw, failureSchema);
  expect(envelope.ok).toBe(false);
  expect(process.exitCode).toBe(1);
  return {
    code: envelope.code,
    nodes: envelope.data.nodes,
    nextActions: envelope.nextActions ?? []
  };
}

describe('Scenario: behavior — per-node prompts built from each handoff', () => {
  it('when an rd node names a verified goal handoff, should build the role prompt and publish handoff metadata', async () => {
    // given: a verified goal handoff at rid r-node and a DAG node naming it
    // when: dispatch runs with --from-handoff
    // then: the prompt carries the goal, steps, output contract and scratch block
    seedHandoff('r-node', [{ id: 'goal', owner: 'prd', body: GOAL_A }]);
    const dag = writeDag([{ id: 'A', role: 'rd', requestId: 'r-node' }]);
    const raw = await runDag(dag, { fromHandoff: true });

    const envelope = parseSuccess(raw);
    expect(envelope.data.toolCalls).toHaveLength(1);
    const prompt = envelope.data.toolCalls[0]?.args.prompt ?? '';
    expect(prompt).toContain(GOAL_A);
    expect(prompt).toContain('## Steps');
    expect(prompt).toContain('## Output contract');
    expect(prompt).toContain(`--session-id ${SID}`);
    expect(prompt).toContain('--rid r-node');
    expect(prompt).toContain('Scratch path');
    const info = envelope.data.handoffs?.['A'];
    expect(info?.path.endsWith(join('handoff', 'r-node.md'))).toBe(true);
    expect(info?.bytes).toBeGreaterThan(GOAL_A.length);
    expect(info?.sections).toEqual(['goal']);
  });

  it('when an rd node has no requestId, should fall back to the node id as its rid', async () => {
    // given: a handoff stored under the node id and a node without requestId
    // when: dispatch runs with --from-handoff
    // then: the handoff at rid A is the one read and verified
    seedHandoff('A', [{ id: 'goal', owner: 'prd', body: GOAL_A }]);
    const dag = writeDag([{ id: 'A', role: 'rd' }]);
    const raw = await runDag(dag, { fromHandoff: true });

    const envelope = parseSuccess(raw);
    const prompt = envelope.data.toolCalls[0]?.args.prompt ?? '';
    expect(prompt).toContain(GOAL_A);
    expect(prompt).toContain('--rid A');
    expect(envelope.data.handoffs?.['A']?.path.endsWith(join('handoff', 'A.md'))).toBe(true);
  });

  it('when two first-level nodes own different handoffs, should keep each prompt on its own handoff and the wave plan', async () => {
    // given: two independent nodes, each with its own verified goal and declared files
    // when: dispatch runs with --from-handoff
    // then: both prompts exist, neither leaks the sibling goal, and the wave plan is kept
    seedHandoff('r-a', [{ id: 'goal', owner: 'prd', body: GOAL_A }]);
    seedHandoff('r-b', [{ id: 'goal', owner: 'prd', body: GOAL_B }]);
    const dag = writeDag([
      { id: 'A', role: 'rd', requestId: 'r-a', files: ['src/a.ts'] },
      { id: 'B', role: 'rd', requestId: 'r-b', files: ['src/b.ts'] }
    ]);
    const raw = await runDag(dag, { fromHandoff: true });

    const envelope = parseSuccess(raw);
    expect(envelope.data.toolCalls).toHaveLength(2);
    const prompts = envelope.data.toolCalls.map((call) => call.args.prompt);
    expect(prompts.filter((prompt) => prompt.includes(GOAL_A))).toHaveLength(1);
    expect(prompts.filter((prompt) => prompt.includes(GOAL_B))).toHaveLength(1);
    const promptA = prompts.find((prompt) => prompt.includes(GOAL_A)) ?? '';
    const promptB = prompts.find((prompt) => prompt.includes(GOAL_B)) ?? '';
    expect(promptA).not.toContain(GOAL_B);
    expect(promptA).toContain('--rid r-a');
    expect(promptB).not.toContain(GOAL_A);
    expect(promptB).toContain('--rid r-b');
    expect(envelope.data.handoffs?.['A']?.sections).toEqual(['goal']);
    expect(envelope.data.handoffs?.['B']?.sections).toEqual(['goal']);
    expect(envelope.data.firstLevelWaves?.[0]?.slices).toEqual(['A', 'B']);
  });

  it('when node.prompt is present alongside a handoff, should place it under Extra context', async () => {
    // given: a verified goal handoff and a node with its own free-text prompt
    // when: dispatch runs with --from-handoff
    // then: the role prompt is the task body and the node text sits under Extra context
    seedHandoff('r-a', [{ id: 'goal', owner: 'prd', body: GOAL_A }]);
    const dag = writeDag([{ id: 'A', role: 'rd', requestId: 'r-a', prompt: EXTRA_NOTE }]);
    const raw = await runDag(dag, { fromHandoff: true });

    const envelope = parseSuccess(raw);
    const prompt = envelope.data.toolCalls[0]?.args.prompt ?? '';
    expect(prompt.startsWith('# RD — implementation')).toBe(true);
    expect(prompt).toContain(`## Extra context\n${EXTRA_NOTE}`);
    expect(prompt).toContain(GOAL_A);
  });

  it('when a handoff-backed prompt is emitted, should carry the concurrency block exactly once', async () => {
    // given: a verified goal handoff at rid r-conc and a DAG node naming it
    // when:  dispatch runs with --from-handoff
    // then:  the handoff prompt path still carries the canonical concurrency block once
    seedHandoff('r-conc', [{ id: 'goal', owner: 'prd', body: GOAL_A }]);
    const dag = writeDag([{ id: 'C', role: 'rd', requestId: 'r-conc' }]);
    const raw = await runDag(dag, { fromHandoff: true });
    const envelope = parseSuccess(raw);
    const prompt = envelope.data.toolCalls[0]?.args.prompt ?? '';
    expect(prompt.split(CONCURRENCY_DISPATCH_BLOCK).length - 1).toBe(1);
  });

  it('when a qa node has verified goal and changes, should verify both sections and build the qa prompt', async () => {
    // given: a qa node whose handoff holds verified goal and changes sections
    // when: dispatch runs with --from-handoff
    // then: the qa contract prompt carries both slices and its own output owner
    seedHandoff('r-qa', [
      { id: 'goal', owner: 'prd', body: GOAL_A },
      { id: 'changes', owner: 'rd', body: CHANGES_MARKER }
    ]);
    const dag = writeDag([{ id: 'Q', role: 'qa', requestId: 'r-qa' }]);
    const raw = await runDag(dag, { fromHandoff: true });

    const envelope = parseSuccess(raw);
    const prompt = envelope.data.toolCalls[0]?.args.prompt ?? '';
    expect(prompt).toContain('QA — independent verification');
    expect(prompt).toContain(GOAL_A);
    expect(prompt).toContain(CHANGES_MARKER);
    expect(prompt).toContain('--owner qa');
    expect(envelope.data.handoffs?.['Q']?.sections).toEqual(['goal', 'changes']);
  });

  it('when a non-contract role node runs with --from-handoff, should keep its legacy prompt body', async () => {
    // given: a prd node, which has no role contract, carrying a free-text prompt
    // when: dispatch runs with --from-handoff
    // then: the legacy prompt is emitted and no role prompt wraps it
    const dag = writeDag([{ id: 'P', role: 'prd', prompt: LEGACY_BODY }]);
    const raw = await runDag(dag, { fromHandoff: true });

    const envelope = parseSuccess(raw);
    expect(envelope.data.toolCalls).toHaveLength(1);
    const prompt = envelope.data.toolCalls[0]?.args.prompt ?? '';
    expect(prompt).toContain(LEGACY_BODY);
    expect(prompt).not.toContain('# RD — implementation');
    expect(prompt).not.toContain('## Output contract');
    expect(envelope.data.handoffs ?? {}).toEqual({});
  });

  it('when --from-handoff is absent, should emit the legacy DAG prompt unchanged', async () => {
    // given: a node with a free-text prompt and a handoff that V0.4 would otherwise read
    // when: dispatch runs without --from-handoff
    // then: the legacy prompt and scratch block stay, the handoff is not read
    seedHandoff('A', [{ id: 'goal', owner: 'prd', body: GOAL_A }]);
    const dag = writeDag([{ id: 'A', role: 'rd', prompt: LEGACY_BODY }]);
    const raw = await runDag(dag);

    const envelope = parseSuccess(raw);
    const prompt = envelope.data.toolCalls[0]?.args.prompt ?? '';
    expect(prompt).toContain(LEGACY_BODY);
    expect(prompt).not.toContain(GOAL_A);
    expect(prompt).not.toContain('# RD — implementation');
    expect(prompt).toContain('Scratch path');
    expect(envelope.data.handoffs).toBeUndefined();
  });
});

describe('Scenario: integration — real handoff store and refusal before dispatch', () => {
  it('when a node handoff file is missing, should refuse with HANDOFF_NOT_FOUND and no toolCalls', async () => {
    // given: a DAG node naming a rid with no handoff on disk
    // when: dispatch runs with --from-handoff
    // then: the refusal names the node and init command, exits 1, emits nothing
    const dag = writeDag([{ id: 'A', role: 'rd', requestId: 'r-missing' }]);
    const raw = await runDag(dag, { fromHandoff: true });

    const failure = parseFailure(raw);
    expect(failure.code).toBe('HANDOFF_NOT_FOUND');
    expect(failure.nodes).toEqual([{ sliceId: 'A', rid: 'r-missing', code: 'HANDOFF_NOT_FOUND' }]);
    expect(failure.nextActions.join(' ')).toContain('peaks handoff init --rid r-missing');
    expect(raw).not.toContain('orchestratorVisibleHint');
  });

  it('when a node goal section is still draft, should refuse with HANDOFF_VERIFY_FAILED naming the node', async () => {
    // given: a draft goal section in the real temp handoff
    // when: dispatch runs with --from-handoff
    // then: verification fails for node A with structured errors and exits 1
    seedHandoff('r-draft', [{ id: 'goal', owner: 'prd', body: GOAL_A, status: 'draft' }]);
    const dag = writeDag([{ id: 'A', role: 'rd', requestId: 'r-draft' }]);
    const raw = await runDag(dag, { fromHandoff: true });

    const failure = parseFailure(raw);
    expect(failure.code).toBe('HANDOFF_VERIFY_FAILED');
    expect(failure.nodes[0]?.sliceId).toBe('A');
    expect(failure.nodes[0]?.rid).toBe('r-draft');
    expect(failure.nodes[0]?.errors?.map((entry) => entry.code)).toContain(
      'HANDOFF_STATUS_NOT_VERIFIED'
    );
    expect(failure.nextActions.join(' ')).toContain('A');
    expect(raw).not.toContain('orchestratorVisibleHint');
  });
});

describe('Scenario: render — additive handoffs metadata', () => {
  it('when one node is handoff-backed and another is not, should publish only the handoff-backed node', async () => {
    // given: an rd node with a verified handoff and a prd node with no contract
    // when: dispatch runs with --from-handoff
    // then: handoffs names only A with path, bytes and sections
    seedHandoff('r-a', [{ id: 'goal', owner: 'prd', body: GOAL_A }]);
    const dag = writeDag([
      { id: 'A', role: 'rd', requestId: 'r-a' },
      { id: 'P', role: 'prd', prompt: LEGACY_BODY }
    ]);
    const raw = await runDag(dag, { fromHandoff: true });

    const envelope = parseSuccess(raw);
    expect(Object.keys(envelope.data.handoffs ?? {})).toEqual(['A']);
    const info = envelope.data.handoffs?.['A'];
    expect(info?.path.endsWith(join('handoff', 'r-a.md'))).toBe(true);
    expect(info?.bytes).toBeGreaterThan(GOAL_A.length);
    expect(info?.sections).toEqual(['goal']);
  });
});

describe('Scenario: a11y — named refusal with per-node nextActions', () => {
  it('when two nodes fail differently, should report each node code and action in one refusal', async () => {
    // given: one node with a draft goal and one with no handoff file at all
    // when: dispatch runs with --from-handoff
    // then: both failures are listed with their own codes and init/fix actions
    seedHandoff('r-draft', [{ id: 'goal', owner: 'prd', body: GOAL_A, status: 'draft' }]);
    const dag = writeDag([
      { id: 'A', role: 'rd', requestId: 'r-draft' },
      { id: 'B', role: 'qa', requestId: 'r-missing' }
    ]);
    const raw = await runDag(dag, { fromHandoff: true });

    const failure = parseFailure(raw);
    expect(failure.nodes.map((node) => [node.sliceId, node.code])).toEqual([
      ['A', 'HANDOFF_VERIFY_FAILED'],
      ['B', 'HANDOFF_NOT_FOUND']
    ]);
    const actions = failure.nextActions.join(' ');
    expect(actions).toContain('A');
    expect(actions).toContain('B');
    expect(actions).toContain('peaks handoff init --rid r-missing');
    expect(raw).not.toContain('orchestratorVisibleHint');
  });
});
