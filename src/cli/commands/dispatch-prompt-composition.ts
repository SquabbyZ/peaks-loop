// The prompt `peaks sub-agent dispatch` hands a sub-agent: the adapter check, the
// optional preflight blocks (memory / codegraph / UI library / fresh context /
// context probe / session capsule), the isolation and must-ls-files blocks, the
// machine-injected Karpathy block, and the warning list the envelope carries.
import type { Command } from 'commander';
import { getErrorMessage } from 'peaks-loop-shared/result';
import type { ProgramIO } from '../cli-helpers.js';
import type { getAdapter } from '../../services/ide/ide-registry.js';
import type { ContextGuardDecision } from '../../services/context/context-guard.js';
import { resolveOuterSessionId } from '../../services/session/binding-status-service.js';
import type { ProjectPreferences } from '../../services/preferences/preferences-types.js';
import {
  MemoryPreflightService,
  deriveMemoryQuery
} from '../../services/context/memory-preflight-service.js';
import { buildDispatchSystemPrompt } from '../../services/context/build-dispatch-system-prompt.js';
import { loadEccCodingBlock } from '../../services/context/ecc-coding-dispatch-block.js';
import { readSessionCapsule } from '../../services/dispatch/session-capsule.js';
import { computeUiLibraryDispatchBlock } from '../../services/standards/ui-library-dispatch-block.js';
import { readFreshContextBlock } from '../../services/fresh-context/fresh-context-block.js';
import type { ContextPercentProbe } from '../../services/context/auto-compact-types.js';
import { deprecatedReviewerWarnings, type DispatchOptions } from './sub-agent-shared.js';
import { buildIsolationBlock, buildMustLsFilesBlock } from './dispatch-prompt-blocks.js';
import { buildScratchPathInjection } from './dispatch-scratch-path-block.js';
import {
  buildArtifactContractBlock,
  readArtifactType
} from '../../services/artifacts/artifact-contract-block.js';
import { renderStackAddedDimensions } from '../../services/artifacts/stack-audit-dimensions-block.js';
import type { AuditPlan } from '../../services/rd/stack-dimensions.js';
import { loadRdDispatchPolicyForRole } from '../../services/dispatch/rd-dispatch-policy-block.js';
import { cliInvocationWarnings } from './dispatch-cli-invocation-check.js';
import { loadProjectPreferences, resolvePromptAdapter } from './dispatch-pipeline-inputs.js';
import { buildEffectiveDispatchPrompt } from './dispatch-effective-prompt.js';
import type { HandoffPromptInfo } from './dispatch-handoff-mode.js';

export interface ComposeDispatchPromptInput {
  projectRoot: string;
  sid: string;
  rid: string;
  role: string;
  options: DispatchOptions;
  /** The prompt the sub-agent receives, as `preflightDispatch` resolved it. */
  prompt: string;
  /** Present when `--from-handoff` built the task body from the single handoff. */
  handoff?: HandoffPromptInfo;
  isolationMode: 'worktree' | 'container' | null;
  leaseId: string | null;
  worktreePath: string | null;
  worktreeBranch: string | null;
  decision: ContextGuardDecision;
  asJson: boolean;
  /** Planned dispatch record path; carried in the prompt when present. */
  dispatchRecordPath?: string;
  /** RD stack audit plan; its added dimensions are named in the contract block. */
  auditPlan?: AuditPlan | null;
  /**
   * The registered CLI, so the prompt's own quotations of it can be resolved
   * against the commands that exist rather than against a second, hand-kept list.
   */
  rootCommand: Command;
}

export interface ComposedDispatchPrompt {
  adapter: ReturnType<typeof getAdapter>;
  effectivePrompt: string;
  warnings: string[];
  rdPolicy: ReturnType<typeof loadRdDispatchPolicyForRole>;
  mustLsFilesVerification: { path: string; exists: boolean; files: readonly string[] } | null;
  handoff?: HandoffPromptInfo;
}

// memory preflight block (or silently skip when unavailable) via the
// pure-function builder.
function loadMemoryBlock(
  projectRoot: string,
  projectPrefs: ProjectPreferences,
  role: string,
  prompt: string
) {
  const preflightService = new MemoryPreflightService(projectRoot, projectPrefs);
  // task at hand (role + first line of the brief), not the bare role.
  return preflightService.fetchBlock(deriveMemoryQuery(role, prompt));
}

// codegraph preflight for RD planning. BEFORE the RD sub-agent's
// prompt is composed, ensure the index exists (init + index best-effort
// when `.codegraph/` is absent) and read a BOUNDED structure summary.
// `rd` only — other roles keep the legacy prompt byte-identical.
// Fail-soft: any failure degrades and dispatch proceeds. On failure the
// preflight's NOTE — the upstream cause — travels as the same value as
// the block, so the reason cannot be dropped while the block survives.
// The old `block : null` dropped it, so every degraded dispatch read as success.
async function loadCodegraphBlock(projectRoot: string, role: string) {
  let codegraphBlock: string | null | undefined;
  if (role === 'rd') {
    try {
      const { buildCodegraphPreflightBlock } =
        await import('../../services/codegraph/codegraph-preflight-service.js');
      const preflight = await buildCodegraphPreflightBlock(projectRoot);
      codegraphBlock = preflight.available ? preflight.block : preflight.note;
    } catch (error) {
      codegraphBlock = `codegraph preflight threw: ${getErrorMessage(error)}`;
    }
  }
  return codegraphBlock;
}

// component library (+ CSS framework + build tool) in the RD/UI
// dispatch system prompt so the sub-agent prefers the library over
// hand-rolled native DOM. Only injected for frontend-generating roles
// (rd + ui) — qa/sc/txt/prd keep the legacy prompt byte-identical.
// Fail-soft inside the wrapper: a detection error degrades to null.
function loadProjectStackBlock(projectRoot: string, role: string) {
  let projectStackBlock: string | null | undefined;
  if (role === 'rd' || role === 'ui') {
    projectStackBlock = computeUiLibraryDispatchBlock(projectRoot);
  }
  return projectStackBlock;
}

// Slice 2026-09-07-search-first-preflight: read the orchestrator-
// synthesized fresh-context block for rd + prd dispatches. The block
// was written to .peaks/_runtime/<sid>/fresh-context.md when the
// preflight triggered; it carries ≤5 binding directives that hedge
// model training-data lag. Fail-soft: a missing / unreadable file, or
// a file without the `## Fresh context` heading, degrades to null so
// the prompt stays byte-identical to the legacy shape. Other roles
// (qa/sc/txt/ui) keep the legacy prompt unchanged.
function loadFreshContextBlock(projectRoot: string, sid: string, role: string) {
  let freshContextBlock: string | null | undefined;
  if (role === 'rd' || role === 'prd') {
    freshContextBlock = readFreshContextBlock(projectRoot, sid);
  }
  return freshContextBlock;
}

// authoritative context-fill probe before composing the
// dispatch prompt. The probe is token-counted (IDE adapter's
// `compact` env-var), not a byte estimate. The composer
// prepends a `## Context window` block so the dispatched
// sub-agent reads the actual ratio instead of guessing
// from message length (char/4 estimates diverge by 2-4x
// and have caused false "context too low" reports at 60%+
// free).
async function loadContextProbe(
  projectRoot: string,
  sid: string
): Promise<ContextPercentProbe | null> {
  let contextProbe: ContextPercentProbe | null = null;
  try {
    const { readContextPercent } = await import('../../services/context/auto-compact-reader.js');
    const outerSessionId = resolveOuterSessionId(projectRoot, sid);
    contextProbe = readContextPercent({
      projectRoot,
      sessionId: sid,
      outerSessionId,
      env: process.env
    });
  } catch (error: unknown) {
    void error; // Probe is best-effort; the composer renders a
    // "no probe available" hint instead of failing the
    // dispatch.
  }
  return contextProbe;
}

async function composeMemoryAugmentedBody(
  input: ComposeDispatchPromptInput,
  projectPrefs: ProjectPreferences
): Promise<[string, ReturnType<typeof loadRdDispatchPolicyForRole>]> {
  const { projectRoot, sid, rid, role, prompt } = input;
  const memoryBlock = await loadMemoryBlock(projectRoot, projectPrefs, role, prompt);
  const codegraphBlock = await loadCodegraphBlock(projectRoot, role);
  const projectStackBlock = loadProjectStackBlock(projectRoot, role);
  const freshContextBlock = loadFreshContextBlock(projectRoot, sid, role);
  const contextProbe = await loadContextProbe(projectRoot, sid);
  // capsule published by the orchestrator via `peaks sub-agent share`.
  // Absent capsule → no pointer and no precedence line (byte-identical
  // legacy prompt).
  const capsuleRef = readSessionCapsule({ projectRoot, sid, rid });
  const rdPolicy = loadRdDispatchPolicyForRole(projectRoot, role);
  const body = buildDispatchSystemPrompt({
    taskTitle: role,
    role,
    taskBody: rdPolicy && input.handoff === undefined ? `${rdPolicy.block}\n\n${prompt}` : prompt,
    memoryBlock,
    // unified Test Tool Detection injection for every role.
    contextProbe,
    // exactOptionalPropertyTypes: only set codegraphBlock when the rd
    // preflight actually produced a value (null = attempted-unavailable,
    // undefined = not requested → legacy prompt unchanged).
    ...(codegraphBlock !== undefined ? { codegraphBlock } : {}),
    // Same optionality contract for the project-stack block: set only
    // when the rd/ui detection ran (null = no library → no block,
    // undefined = non-frontend role → legacy prompt unchanged).
    ...(projectStackBlock !== undefined ? { projectStackBlock } : {}),
    ...loadEccCodingBlock(projectRoot, role),
    // Same optionality contract for the fresh-context block: set only
    // when the rd/prd read ran (null = no block on disk → no block,
    // undefined = non-rd/prd role → legacy prompt unchanged).
    ...(freshContextBlock !== undefined ? { freshContextBlock } : {}),
    // §4: advisory session capsule pointer + precedence line.
    ...(capsuleRef !== null
      ? {
          capsule: { batchId: capsuleRef.batchId, key: capsuleRef.key, bytes: capsuleRef.bytes }
        }
      : {})
  });
  return [body, rdPolicy];
}

async function composeFromAdapter(
  input: ComposeDispatchPromptInput,
  adapter: ReturnType<typeof getAdapter>,
  projectPrefs: ProjectPreferences
): Promise<ComposedDispatchPrompt> {
  const { projectRoot, sid, rid, role } = input;
  const [memoryAugmentedBody, rdPolicy] = await composeMemoryAugmentedBody(input, projectPrefs);
  const isolationBlock = buildIsolationBlock(
    input.isolationMode,
    input.leaseId,
    input.worktreePath,
    input.worktreeBranch
  );
  const { mustLsFilesVerification, mustLsFilesBlock } = buildMustLsFilesBlock(
    input.options,
    projectRoot
  );
  // What the downstream gate will demand of this role, named in advance. `''`
  // when this role has no gated artifacts under this type, so an unaffected
  // role's prompt stays byte-identical. Injection is idempotent — a caller
  // prompt that already carries a block keeps exactly one (see the helper).
  const reading = await readArtifactType({ projectRoot, sessionId: sid, requestId: rid, role });
  const contractBlock =
    buildArtifactContractBlock({ role, requestId: rid, ...reading }) +
    (role === 'rd' ? renderStackAddedDimensions(input.auditPlan, reading.requestType, rid) : '');
  // The scratch path for this dispatch: an ABSOLUTE directory, so a redirect
  // into it cannot depend on the cwd the sub-agent happens to be in.
  const scratch = buildScratchPathInjection({ projectRoot, sid, role });
  // The presence test runs on the ASSEMBLED prompt, not on the caller's draft:
  // this string is what the sub-agent receives as `toolCall.args.prompt` and
  // what the dispatch record stores as `prompt`. A draft that merely names
  // Karpathy (or carries a copy with a word wrong) does not count as carrying
  // the canonical block, so the block is added rather than trusted.
  const effectivePrompt = buildEffectiveDispatchPrompt({
    memoryAugmentedBody,
    isolationBlock,
    mustLsFilesBlock,
    scratchBlock: scratch.block,
    contractBlock,
    dispatchRecordPath: input.dispatchRecordPath
  });
  const warnings = collectPromptWarnings({
    role,
    decision: input.decision,
    prompt: input.prompt,
    rootCommand: input.rootCommand,
    scratchWarning: scratch.warning
  });
  const handoff = input.handoff;
  return {
    adapter,
    effectivePrompt,
    warnings,
    mustLsFilesVerification,
    rdPolicy,
    ...(handoff !== undefined ? { handoff } : {})
  };
}

export async function composeDispatchPrompt(
  io: ProgramIO,
  input: ComposeDispatchPromptInput
): Promise<ComposedDispatchPrompt | null> {
  const projectPrefs = loadProjectPreferences(input.projectRoot);
  const adapter = resolvePromptAdapter(io, input.projectRoot, input.role, input.asJson);
  if (adapter === null) return null;
  return composeFromAdapter(input, adapter, projectPrefs);
}

// Findings travel as WARNINGS, never as a refusal, and they are read off the
// CALLER's prompt rather than the assembled one. Deprecated reviewers are
// rerouted here, never refused.
function collectPromptWarnings(input: {
  readonly role: string;
  readonly decision: ContextGuardDecision;
  readonly prompt: string;
  readonly rootCommand: Command;
  readonly scratchWarning: string | null;
}): string[] {
  const invocationWarnings = cliInvocationWarnings(input.prompt, input.rootCommand);
  return [
    ...input.decision.warnings,
    ...deprecatedReviewerWarnings(input.role),
    ...invocationWarnings,
    ...(input.scratchWarning === null ? [] : [input.scratchWarning])
  ];
}
