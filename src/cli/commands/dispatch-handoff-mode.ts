// `peaks sub-agent dispatch --from-handoff`: build the task prompt from the
// single handoff via `buildRolePrompt`, refusing an unsupported role, a missing
// request id, a missing handoff or a failed section verification before the
// dispatch pipeline fetches its prompt blocks.
import {
  buildRolePrompt,
  getRoleContract,
  handoffPath,
  readHandoff,
  verifyHandoff,
  type HandoffDocument,
  type RoleId
} from 'peaks-loop-mut';
import { fail } from 'peaks-loop-shared/result';

import { printResult, type ProgramIO } from '../cli-helpers.js';
import { readFeedbackLines } from './handoff-command-shared.js';
import type { DispatchOptions } from './sub-agent-shared.js';
import type { DispatchContext } from './dispatch-envelope.js';

/** Handoff metadata published on the dispatch envelope as `data.handoff`. */
export interface HandoffPromptInfo {
  readonly path: string;
  readonly bytes: number;
  readonly sections: readonly string[];
}

export type HandoffDispatchResult =
  | ({ readonly ok: true; readonly prompt: string } & HandoffPromptInfo)
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly data: Record<string, unknown>;
      readonly nextActions: string[];
    };

export interface ResolveHandoffDispatchInput {
  readonly projectRoot: string;
  readonly sid: string;
  readonly rid: string | undefined;
  readonly role: string;
  readonly options: DispatchOptions;
}

function supportedRole(role: string): role is RoleId {
  return role === 'rd' || role === 'qa';
}

function requireRid(rid: string | undefined): string | null {
  if (rid === undefined) return null;
  const value = rid.trim();
  if (value.length === 0 || value === 'unknown-rid') return null;
  if (value.startsWith('<') && value.endsWith('>')) return null;
  return value;
}

function refusal(
  code: string,
  message: string,
  data: Record<string, unknown>,
  nextActions: string[]
): HandoffDispatchResult {
  return { ok: false, code, message, data, nextActions };
}

function buildVerifiedPrompt(input: {
  readonly role: RoleId;
  readonly rid: string;
  readonly path: string;
  readonly doc: HandoffDocument;
  readonly options: DispatchOptions;
}): HandoffDispatchResult {
  const { role, rid, path, doc, options } = input;
  const contract = getRoleContract(role);
  const verified = verifyHandoff(doc, {
    requiredSections: contract.requires,
    expectedRid: rid
  });
  if (!verified.ok) {
    return refusal(
      'HANDOFF_VERIFY_FAILED',
      `handoff verification failed with ${verified.errors.length} error(s)`,
      { rid, errors: verified.errors },
      verified.errors.map(
        (entry) => `${entry.code}${entry.section ? ` [${entry.section}]` : ''}: ${entry.message}`
      )
    );
  }
  const errorFeedback = readFeedbackLines(options.handoffErrorFile);
  const callerPrompt = options.prompt;
  const extraContext =
    typeof callerPrompt === 'string' && callerPrompt.trim().length > 0 ? callerPrompt : undefined;
  const built = buildRolePrompt({
    role,
    handoff: doc,
    ...(errorFeedback !== undefined ? { errorFeedback } : {}),
    ...(extraContext !== undefined ? { extraContext } : {})
  });
  return { ok: true, prompt: built.prompt, path, bytes: built.bytes, sections: built.sections };
}

export function resolveHandoffDispatchPrompt(
  input: ResolveHandoffDispatchInput
): HandoffDispatchResult {
  const { projectRoot, sid, role, options } = input;
  if (!supportedRole(role)) {
    return refusal(
      'HANDOFF_ROLE_UNSUPPORTED',
      `--from-handoff supports rd|qa only (got "${role}")`,
      { role },
      ['Use --from-handoff with role rd or qa, or omit --from-handoff.']
    );
  }
  const rid = requireRid(input.rid);
  if (rid === null) {
    return refusal('HANDOFF_RID_REQUIRED', '--from-handoff requires --request-id <rid>', { role }, [
      'Pass --request-id <rid> naming the request handoff to read.'
    ]);
  }
  const path = handoffPath(projectRoot, sid, rid);
  const doc = readHandoff({ projectRoot, sessionId: sid, rid });
  if (doc === null) {
    return refusal('HANDOFF_NOT_FOUND', `no handoff for rid "${rid}"`, { rid, path }, [
      `peaks handoff init --rid ${rid}`
    ]);
  }
  return buildVerifiedPrompt({ role, rid, path, doc, options });
}

export type PipelineHandoff =
  | { readonly status: 'none' }
  | { readonly status: 'refused' }
  | { readonly status: 'ok'; readonly prompt: string; readonly info: HandoffPromptInfo };

/** Resolve the handoff prompt for the warm-path pipeline, printing any refusal. */
export function resolvePipelineHandoff(
  io: ProgramIO,
  options: DispatchOptions,
  ctx: DispatchContext
): PipelineHandoff {
  if (options.fromHandoff !== true) return { status: 'none' };
  const result = resolveHandoffDispatchPrompt({
    projectRoot: ctx.projectRoot,
    sid: ctx.sid,
    rid: options.requestId,
    role: ctx.role,
    options
  });
  if (!result.ok) {
    printResult(
      io,
      fail(
        'sub-agent.dispatch',
        result.code,
        result.message,
        {
          role: ctx.role,
          toolCall: null,
          dispatchRecordPath: null,
          ...result.data
        } as never,
        result.nextActions
      ),
      ctx.asJson
    );
    process.exitCode = 1;
    return { status: 'refused' };
  }
  return {
    status: 'ok',
    prompt: result.prompt,
    info: { path: result.path, bytes: result.bytes, sections: result.sections }
  };
}

/** Print `HANDOFF_FROM_DAG_CONFLICT` and return true when both flags are set. */
export function rejectHandoffFromDagConflict(
  io: ProgramIO,
  role: string | undefined,
  options: DispatchOptions,
  asJson: boolean
): boolean {
  if (options.fromHandoff !== true) return false;
  if (typeof options.fromDag !== 'string' || options.fromDag.length === 0) return false;
  printResult(
    io,
    fail(
      'sub-agent.dispatch',
      'HANDOFF_FROM_DAG_CONFLICT',
      '--from-handoff cannot be combined with --from-dag',
      { role: role ?? null, toolCall: null, dispatchRecordPath: null } as never,
      ['Pass --from-handoff for a single role, or --from-dag for a DAG run, not both.']
    ),
    asJson
  );
  process.exitCode = 1;
  return true;
}
