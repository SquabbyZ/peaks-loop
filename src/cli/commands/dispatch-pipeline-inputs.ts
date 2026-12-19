/**
 * Input helpers for the dispatch pipeline, split out of `dispatch-commands.ts`
 * to keep that module under the raw-line cap: context construction and the
 * review/audit plan resolution.
 */
import { randomUUID } from 'node:crypto';
import { fail } from 'peaks-loop-shared/result';

import { printResult, type ProgramIO } from '../cli-helpers.js';
import { detectInstalledIde } from '../../services/ide/ide-detector.js';
import { getAdapter } from '../../services/ide/ide-registry.js';
import { getCurrentSessionId } from '../../services/skills/skill-presence-service.js';
import { loadPreferences } from '../../services/preferences/preferences-service.js';
import {
  DEFAULT_PREFERENCES,
  type ProjectPreferences
} from '../../services/preferences/preferences-types.js';
import { dispatchRecordPath } from '../../services/security/safe-settings-path.js';
import { stablePath } from '../../shared/path-utils.js';
import { type DispatchOptions } from './sub-agent-shared.js';
import type { DispatchContext } from './dispatch-envelope.js';
import { reviewPlanForDispatch } from './dispatch-review-plan.js';
import { auditPlanForDispatch, planInputFor } from './dispatch-audit-plan.js';

/** Plan the record path before prompt/tool-call construction so both carry it. */
export function planDispatchRecordPath(ctx: DispatchContext): string {
  return dispatchRecordPath(ctx.projectRoot, ctx.sid, ctx.rid, new Date());
}

/** Resolve the active IDE adapter, or print the unsupported-IDE refusal. */
export function resolvePromptAdapter(
  io: ProgramIO,
  projectRoot: string,
  role: string,
  asJson: boolean
): ReturnType<typeof getAdapter> | null {
  const ide = detectInstalledIde(projectRoot) ?? 'claude-code';
  const adapter = getAdapter(ide);
  if (adapter.subAgentDispatcher.supportsRole(role)) return adapter;
  printResult(
    io,
    fail(
      'sub-agent.dispatch',
      'IDE_NOT_SUPPORTED',
      `IDE ${ide} does not support role "${role}"`,
      { role, toolCall: null, dispatchRecordPath: null } as never,
      ['Switch to a registered IDE (e.g. claude-code) or pick a role the current IDE supports.']
    ),
    asJson
  );
  process.exitCode = 1;
  return null;
}

// loadPreferences can throw on schema mismatch; fall back to defaults so a
// stale preferences.json file never breaks dispatch.
export function loadProjectPreferences(projectRoot: string): ProjectPreferences {
  try {
    return loadPreferences(projectRoot);
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function buildDispatchContext(
  options: DispatchOptions,
  role: string,
  asJson: boolean
): DispatchContext {
  // Canonicalize once so the planned record path (carried in the prompt block
  // and tool-call env) spells the root the same way `assertSafeDispatchRecordPath`
  // returns it — on macOS `/var` resolves to `/private/var`, which otherwise
  // makes the planned and written paths differ.
  const projectRoot = stablePath(options.project ?? process.cwd());
  // passed, auto-resolve the active peaks session id from
  // `.peaks/_runtime/session.json` (or PEAKS_SESSION_ID env var) so
  // dispatch records land in `.peaks/_sub_agents/<real-sid>/` instead
  // of the `unknown-sid` fallback. The unknown-sid branch is preserved
  // as the last-resort so callers without a bound session (e.g. an
  // ad-hoc dispatch in a fresh tree) still get a deterministic path.
  const sid =
    options.sessionId ??
    process.env.PEAKS_SESSION_ID ??
    getCurrentSessionId(projectRoot) ??
    'unknown-sid';
  const rid = options.requestId ?? 'unknown-rid';
  const batchId = options.batchId ?? randomUUID();
  return { projectRoot, sid, rid, role, batchId, asJson };
}

export async function resolveDispatchPlans(
  role: string,
  ctx: DispatchContext,
  options: DispatchOptions
) {
  const planInput = planInputFor(role, ctx, options);
  const plan = await reviewPlanForDispatch(planInput);
  const auditPlan = await auditPlanForDispatch(planInput);
  return { plan, auditPlan };
}
