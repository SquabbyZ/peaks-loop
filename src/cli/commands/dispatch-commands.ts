/**
 * `peaks sub-agent dispatch` — the single-dispatch chokepoint.
 *
 * honor the 800-line file cap (Karpathy #2 Simplicity First). The single
 * `dispatch` action lives here; the `--from-dag` sibling was further split
 * two paths share no logic and the `--from-dag` codepath loads three heavy
 * modules on first call (slice 9 perf) that the warm-path single-dispatch
 * never touches.
 *
 * a primitive that the peaks-code / peaks-rd / peaks-qa SKILL.md compose.
 * Users do NOT invoke it directly; the --help text and dispatch
 * envelope's `nextActions` reinforce the point.
 *
 * This module orchestrates: the option surface, the preflight refusals, the
 * detached/DAG short-circuits and the record+envelope write are here; the lease,
 * the prompt composition and the tool call each own a module.
 */
import type { Command } from 'commander';
import { fail, getErrorMessage } from 'peaks-loop-shared/result';

import { printResult, type ProgramIO } from '../cli-helpers.js';
import type { ContextGuardDecision } from '../../services/context/context-guard.js';
import type { SubAgentToolCall } from '../../services/dispatch/sub-agent-dispatcher.js';
import { type DispatchOptions } from './sub-agent-shared.js';
import { runDispatchFromDag } from './dispatch-from-dag.js';
import { buildDispatchCommandSpec } from './dispatch-command-spec.js';
import { runDetachedDispatch } from './dispatch-detached-branch.js';
import { preflightDispatch, rejectMissingRole } from './dispatch-preflight.js';
import { resolveIsolationLease, type IsolationLease } from './dispatch-isolation-lease.js';
import {
  composeDispatchPrompt,
  type ComposedDispatchPrompt
} from './dispatch-prompt-composition.js';
import { buildDispatchToolCall } from './dispatch-tool-call.js';
import {
  buildDispatchContext,
  planDispatchRecordPath,
  resolveDispatchPlans
} from './dispatch-pipeline-inputs.js';
import type { AuditPlan } from '../../services/rd/stack-dimensions.js';
import { writeDispatchRecord, type DispatchRecordWrite } from './dispatch-record-write.js';
import { type DispatchContext } from './dispatch-envelope.js';
import { emitDispatchPipelineResult } from './dispatch-pipeline-emit.js';
import { rejectHandoffFromDagConflict, resolvePipelineHandoff } from './dispatch-handoff-mode.js';

interface ComposePhaseInput {
  prompt: string;
  decision: ContextGuardDecision;
  lease: IsolationLease;
  rootCommand: Command;
  dispatchRecordPath: string;
  auditPlan: AuditPlan | null;
  handoff?: ComposedDispatchPrompt['handoff'];
}

interface ToolCallPhaseInput {
  composed: ComposedDispatchPrompt;
  lease: IsolationLease;
  dispatchRecordPath: string;
}

interface WriteRecordPhaseInput {
  composed: ComposedDispatchPrompt;
  toolCall: SubAgentToolCall;
  lease: IsolationLease;
  auditPlan: AuditPlan | null;
  recordPath: string;
}

interface DispatchPipelineInput {
  decision: ContextGuardDecision;
  prompt: string;
  asJson: boolean;
  rootCommand: Command;
}

async function acquireIsolationLease(
  io: ProgramIO,
  options: DispatchOptions,
  ctx: DispatchContext
): Promise<IsolationLease | null> {
  return resolveIsolationLease(io, options, {
    projectRoot: ctx.projectRoot,
    sid: ctx.sid,
    rid: ctx.rid,
    role: ctx.role,
    batchId: ctx.batchId,
    asJson: ctx.asJson
  });
}

async function composePromptPhase(
  io: ProgramIO,
  options: DispatchOptions,
  ctx: DispatchContext,
  input: ComposePhaseInput
): Promise<ComposedDispatchPrompt | null> {
  return composeDispatchPrompt(io, {
    projectRoot: ctx.projectRoot,
    sid: ctx.sid,
    rid: ctx.rid,
    role: ctx.role,
    options,
    prompt: input.prompt,
    isolationMode: input.lease.isolationMode,
    leaseId: input.lease.leaseId,
    worktreePath: input.lease.worktreePath,
    worktreeBranch: input.lease.worktreeBranch,
    decision: input.decision,
    asJson: ctx.asJson,
    rootCommand: input.rootCommand,
    dispatchRecordPath: input.dispatchRecordPath,
    auditPlan: input.auditPlan,
    ...(input.handoff !== undefined ? { handoff: input.handoff } : {})
  });
}

function buildToolCallPhase(
  io: ProgramIO,
  ctx: DispatchContext,
  input: ToolCallPhaseInput
): SubAgentToolCall | null {
  return buildDispatchToolCall(io, {
    adapter: input.composed.adapter,
    role: ctx.role,
    effectivePrompt: input.composed.effectivePrompt,
    rid: ctx.rid,
    sid: ctx.sid,
    projectRoot: ctx.projectRoot,
    isolationMode: input.lease.isolationMode,
    leaseId: input.lease.leaseId,
    asJson: ctx.asJson,
    dispatchRecordPath: input.dispatchRecordPath
  });
}

function writeRecordPhase(
  ctx: DispatchContext,
  options: DispatchOptions,
  input: WriteRecordPhaseInput
): DispatchRecordWrite {
  return writeDispatchRecord({
    options,
    projectRoot: ctx.projectRoot,
    sid: ctx.sid,
    rid: ctx.rid,
    role: ctx.role,
    effectivePrompt: input.composed.effectivePrompt,
    toolCall: input.toolCall,
    batchId: ctx.batchId,
    isolationMode: input.lease.isolationMode,
    leaseId: input.lease.leaseId,
    auditPlan: input.auditPlan,
    warnings: input.composed.warnings,
    rdPolicy: input.composed.rdPolicy,
    recordPath: input.recordPath
  });
}

async function runDispatchPipeline(
  io: ProgramIO,
  options: DispatchOptions,
  role: string,
  input: DispatchPipelineInput
): Promise<void> {
  const ctx = buildDispatchContext(options, role, input.asJson);
  const plannedRecordPath = planDispatchRecordPath(ctx);
  const handoff = resolvePipelineHandoff(io, options, ctx);
  if (handoff.status === 'refused') return;
  const lease = await acquireIsolationLease(io, options, ctx);
  if (lease === null) return;
  const { plan, auditPlan } = await resolveDispatchPlans(role, ctx, options);
  const composed = await composePromptPhase(io, options, ctx, {
    prompt: handoff.status === 'ok' ? handoff.prompt : input.prompt,
    decision: input.decision,
    lease,
    rootCommand: input.rootCommand,
    dispatchRecordPath: plannedRecordPath,
    auditPlan: auditPlan.auditPlan ?? null,
    ...(handoff.status === 'ok' ? { handoff: handoff.info } : {})
  });
  if (composed === null) return;
  const toolCall = buildToolCallPhase(io, ctx, {
    composed,
    lease,
    dispatchRecordPath: plannedRecordPath
  });
  if (toolCall === null) return;
  const written = writeRecordPhase(ctx, options, {
    composed,
    toolCall,
    lease,
    auditPlan: auditPlan.auditPlan ?? null,
    recordPath: plannedRecordPath
  });
  emitDispatchPipelineResult({
    io,
    options,
    ctx,
    pipeline: input,
    composed,
    toolCall,
    written,
    plan,
    auditPlan,
    lease
  });
}

async function runDispatchAction(
  role: string | undefined,
  options: DispatchOptions,
  io: ProgramIO,
  rootCommand: Command
): Promise<void> {
  const asJson = options.json === true;
  if (rejectHandoffFromDagConflict(io, role, options, asJson)) return;
  // explicitly requested, lazy-import the detached handler and short-
  // circuit before the warm-path in-process pipeline runs. Branch
  // lives in the existing action handler (NOT a sibling `peaks
  // sub-agent-detached` command) per the slice decision memo:
  //   - 106+ existing dispatch tests reach this exact action path
  //   - Backward compat requires the default (no --mode) to keep
  //     the in-process envelope shape byte-identical
  //   - One validation entry-point reduces double-pipe maintenance
  if (options.mode === 'detached') {
    // this path never reads `--from-dag`, so an omitted role is still missing one
    if (role === undefined) return rejectMissingRole(io, asJson);
    await runDetachedDispatch(io, role, options, asJson);
    return;
  }
  // 2.7.0 slice-dag-dispatcher MVP: --from-dag short-circuits the single
  // sub-agent path and runs the full DAG plan via `dag-orchestrator`.
  if (typeof options.fromDag === 'string' && options.fromDag.length > 0) {
    await runDispatchFromDag(role, options, asJson, io);
    return;
  }
  // `[role]` is optional only because `--from-dag` needs none.
  if (role === undefined) return rejectMissingRole(io, asJson);
  const preflight = preflightDispatch(io, role, options, asJson);
  if (preflight === null) return;
  const { decision, prompt } = preflight;

  try {
    await runDispatchPipeline(io, options, role, { decision, prompt, asJson, rootCommand });
  } catch (error: unknown) {
    printResult(
      io,
      fail(
        'sub-agent.dispatch',
        'DISPATCH_ERROR',
        getErrorMessage(error),
        { role, toolCall: null, dispatchRecordPath: null } as never,
        [
          'See error message; if you are dispatching from a SKILL.md, the LLM should retry with a smaller prompt or pick a different role.'
        ]
      ),
      asJson
    );
    process.exitCode = 1;
  }
}

export function registerDispatchCommand(parent: Command, io: ProgramIO): void {
  // `parent` is the `sub-agent` group, so its parent is the registered root —
  // the real command tree the prompt's quotations are resolved against. A caller
  // that mounted the group on a bare `Command` (as the unit tests do) gets that
  // Command, which is the whole tree it has.
  const rootCommand: Command = parent.parent ?? parent;
  buildDispatchCommandSpec(parent).action((role: string | undefined, options: DispatchOptions) =>
    runDispatchAction(role, options, io, rootCommand)
  );
}

/**
 * 2.7.0 slice-dag-dispatcher MVP — see `dispatch-from-dag.ts`.
 * #7 to honor the 800-line file cap and isolate the three heavy
 * module loads (slice-dag / dag-orchestrator / contract-store) to the
 * --from-dag codepath only.
 */
