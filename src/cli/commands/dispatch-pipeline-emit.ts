/**
 * Emit the `peaks sub-agent dispatch` envelope and log entry for one completed
 * in-process pipeline run, split out of `dispatch-commands.ts` to keep that
 * module under the raw-line and function-length ceilings.
 */
import type { ProgramIO } from '../cli-helpers.js';
import type { ContextGuardDecision } from '../../services/context/context-guard.js';
import type { SubAgentToolCall } from '../../services/dispatch/sub-agent-dispatcher.js';
import { type DispatchOptions } from './sub-agent-shared.js';
import type { IsolationLease } from './dispatch-isolation-lease.js';
import type { ComposedDispatchPrompt } from './dispatch-prompt-composition.js';
import {
  emitDispatchEnvelope,
  writeDispatchLogEntry,
  type DispatchContext,
  type DispatchEnvelopeInput
} from './dispatch-envelope.js';
import type { DispatchRecordWrite } from './dispatch-record-write.js';
import type { ReviewPlanResolution } from './dispatch-review-plan.js';
import type { AuditPlanResolution } from './dispatch-audit-plan.js';

export interface PipelineEmitInput {
  readonly io: ProgramIO;
  readonly options: DispatchOptions;
  readonly pipeline: {
    readonly prompt: string;
    readonly decision: ContextGuardDecision;
    readonly asJson: boolean;
  };
  readonly ctx: DispatchContext;
  readonly composed: ComposedDispatchPrompt;
  readonly toolCall: SubAgentToolCall;
  readonly written: DispatchRecordWrite;
  readonly plan: ReviewPlanResolution;
  readonly auditPlan: AuditPlanResolution;
  readonly lease: IsolationLease;
}

export function emitDispatchPipelineResult(input: PipelineEmitInput): void {
  const { ctx, composed, written, plan, auditPlan } = input;
  const envelopeInput: DispatchEnvelopeInput = {
    ctx,
    options: input.options,
    prompt: input.pipeline.prompt,
    adapter: composed.adapter,
    effectivePrompt: composed.effectivePrompt,
    toolCall: input.toolCall,
    dispatchRecordPath: written.dispatchRecordPath,
    borders: written.borders,
    counter: written.counter,
    decision: input.pipeline.decision,
    artifactMeta: written.artifactMeta,
    mustLsFilesVerification: composed.mustLsFilesVerification,
    lease: input.lease,
    ...(plan.reviewPlan !== undefined ? { reviewPlan: plan.reviewPlan } : {}),
    ...(auditPlan.auditPlan !== undefined ? { auditPlan: auditPlan.auditPlan } : {}),
    ...(composed.handoff !== undefined ? { handoff: composed.handoff } : {})
  };
  const warnings = [...composed.warnings, ...plan.warnings, ...auditPlan.warnings];
  emitDispatchEnvelope(input.io, envelopeInput, warnings, input.pipeline.asJson);
  writeDispatchLogEntry(ctx, written.counter.count, input.pipeline.decision.forcedAt);
}
