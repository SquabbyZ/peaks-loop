import type { Command } from 'commander';
import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import {
  detectIdeFromContext,
  parseAdapterStdin,
  parseClaudeShapeStdin,
  pluckObject,
  pluckString
} from '../../services/ide/hook-translator.js';
import { buildCanonicalHook, formatDecisionResponse } from '../../services/ide/hook-protocol.js';
import { getAdapter } from '../../services/ide/ide-registry.js';
import { evaluateCodeBan } from '../../services/audit/enforcers/code-ban.js';
import { isRootWrite } from '../../services/audit/enforcers/no-root-pollution.js';
import { checkLoginGate } from '../../services/audit/enforcers/login-gate.js';
import {
  hasLeaseForCaller,
  hasPeaksLeaseInSession,
  resolveActiveSkillForCaller
} from '../../services/audit/enforcers/active-skill-resolver.js';
import { fail, ok } from 'peaks-loop-shared/result';

import { emitDecision, emitHint } from '../../services/hooks/output.js';

type HookHandleOptions = { project: string; json?: boolean };

/**
 * Read the hook payload. `PEAKS_HOOK_STDIN` is a test seam (same convention as
 * `gate-commands.ts`); production reads stdin. The TTY short-circuit means an
 * interactive shell invocation is treated as an empty payload (allow).
 */
async function readStdin(): Promise<string> {
  const override = process.env.PEAKS_HOOK_STDIN;
  if (override !== undefined) {
    return override;
  }
  if (process.stdin.isTTY) return '';
  return new Promise<string>((resolveStdin) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    });
    process.stdin.on('end', () => resolveStdin(data));
    process.stdin.on('error', () => resolveStdin(data));
  });
}

/**
 * `peaks hook handle` —— peaks 自有 hook 协议的单一入口。
 *
 * 该命令是 peaks-loop 拥有的 hook 处理总入口。它:
 *   1. 读 stdin
 *   2. auto-detect 来源 IDE(env / stdin shape / cwd)
 *   3. 归一化到 peaks canonical schema
 *   4. dispatch 到内部 peaks 逻辑(目前:gate enforce)
 *   5. 用 IDE 期望的格式发回决策
 *
 * Slice #1 阶段:peaks hook handle 与 peaks gate enforce
 * 并存(后者内部走 hook-translator)。Slice #2 把 IDE settings 改成调用
 * peaks hook handle 即可。Slice #3 删除旧命令。
 */
export function registerHookHandleCommand(program: Command, io: ProgramIO): void {
  const hook = program
    .command('hook')
    .description(
      'Peaks 自有 hook 协议单一入口（slice #1 新增；后续 slice 将逐步替代 gate enforce）'
    );

  addJsonOption(
    hook
      .command('handle')
      .description(
        'Read stdin hook payload, auto-detect IDE, dispatch to peaks gate-enforce logic, output IDE-formatted decision'
      )
      .option(
        '--project <path>',
        'project the gates evaluate against (default: current directory)',
        '.'
      )
  ).action((options: HookHandleOptions) => runHookHandle(io, options));
}

async function runHookHandle(io: ProgramIO, options: HookHandleOptions): Promise<void> {
  try {
    await handleHookPayload(io, options);
  } catch (error) {
    // Fail-open: a bug in hook.handle must not brick Claude Code.
    emitHint(
      io,
      `hook handle: internal error, allowing command (${error instanceof Error ? error.message : String(error)})`
    );
    if (options.json === true) {
      printResult(
        io,
        fail(
          'hook.handle',
          'HOOK_HANDLE_FAILED',
          error instanceof Error ? error.message : 'unknown',
          {}
        ),
        true
      );
    }
  }
}

/** Parse the raw stdin payload; malformed JSON is treated as an empty payload. */
function parseHookStdin(raw: string): unknown {
  if (raw.trim().length === 0) return null;
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Malformed JSON — treat as empty payload (fail-open)
    parsed = null;
  }
  return parsed;
}

function resolveHookFields(
  ide: ReturnType<typeof detectIdeFromContext>,
  parsed: unknown
): {
  toolName: string | undefined;
  command: string | undefined;
} {
  // Slice #3: per-adapter stdin parser dispatch. The detected IDE
  // determines which parser runs; unknown IDEs fall back to the Claude
  // shape (preserves slice #1's "fail-open to Claude" semantics).
  const { toolName, command } = parseAdapterStdin(ide, parsed);
  // Also try the Claude parser as a secondary fallback so a Trae user who
  // accidentally pipes a Claude-shaped payload still gets the right fields.
  const claudeShape = parseClaudeShapeStdin(parsed);
  return {
    toolName: toolName ?? claudeShape.toolName ?? pluckString(parsed, ['toolName']),
    command: command ?? claudeShape.command ?? pluckString(parsed, ['toolInput', 'command'])
  };
}

function isFileWriteTool(toolName: string): boolean {
  return (
    toolName === 'Write' || toolName === 'Edit' || toolName === 'MultiEdit' || toolName === 'Create'
  );
}

async function handleHookPayload(io: ProgramIO, options: HookHandleOptions): Promise<void> {
  const parsed = parseHookStdin(await readStdin());
  const ide = detectIdeFromContext({
    env: process.env,
    cwd: process.cwd(),
    parsedStdin: parsed
  });
  const adapter = getAdapter(ide);
  const { toolName, command } = resolveHookFields(ide, parsed);
  const projectRoot = process.env[adapter.envVar] ?? options.project;

  const hook = buildCanonicalHook({
    toolName: toolName ?? '',
    toolInput: pluckObject(parsed, ['tool_input']) ?? pluckObject(parsed, ['toolInput']) ?? {},
    projectRoot,
    rawIdeFormat: ide,
    rawPayload: parsed
  });

  // Dispatch by toolName. For slice #1+, we only handle Bash. Task tool sub-agent dispatch goes through `peaks sub-agent dispatch` (slice #009) and does not need a hook entry.
  // Other tools: allow (no-op; future events will be added here).
  if (hook.toolName === 'Bash' && typeof command === 'string' && command.trim().length > 0) {
    if (await handleBashHook(io, options, ide, hook.toolName, command, parsed, projectRoot)) return;
  }

  // L2.2 P1 #1: login-gate. After code-commit-ban + gate-enforce pass,
  // flag destructive patterns (uninstall, force-push, --force, --hard,
  // rm -rf) so the LLM gets a soft warning (still allow). The user
  // gets the warning via the warn channel; the command proceeds.
  if (hook.toolName === 'Bash' && typeof command === 'string') {
    emitLoginGateWarning(io, command);
  }

  // L2.1 P0 #2: no-root-pollution. Deny Write/Edit to files outside the
  // root allowlist. file_path is read from toolInput.file_path (Claude
  // and most IDEs use the same shape). When the field is missing or the
  // path is not at depth 1, the enforcer allows (no-op).
  if (isFileWriteTool(hook.toolName)) {
    if (handleRootPollution(io, options, ide, hook.toolName, parsed, projectRoot)) return;
  }

  const allow = formatDecisionResponse(ide, 'allow');
  emitDecision(io, allow.stdout);
  if (options.json === true) {
    printResult(io, ok('hook.handle', { ide, tool: hook.toolName, decision: 'allow' }), true);
  }
}

function emitDeny(
  io: ProgramIO,
  options: HookHandleOptions,
  ide: ReturnType<typeof detectIdeFromContext>,
  toolName: string,
  reason: string,
  enforcer?: string
): void {
  const formatted = formatDecisionResponse(ide, 'deny', reason);
  emitDecision(io, formatted.stdout);
  if (options.json === true) {
    const data =
      enforcer === undefined
        ? { ide, tool: toolName, decision: 'deny', reason }
        : { ide, tool: toolName, decision: 'deny', reason, enforcer };
    emitHint(io, JSON.stringify(ok('hook.handle', data)));
  }
}

async function handleBashHook(
  io: ProgramIO,
  options: HookHandleOptions,
  ide: ReturnType<typeof detectIdeFromContext>,
  toolName: string,
  command: string,
  parsed: unknown,
  projectRoot: string
): Promise<boolean> {
  // L2.1 P0 #1: code-commit-ban. Deny `git commit` / `git apply` from peaks-* skills
  // BEFORE the SOP gate runs. The active skill is read from the canonical
  // lease projection (see active-skill-resolver.ts, slice 4.0.8).
  // The envelope shape (skill / callerId / sessionId / source) is
  // unchanged from 4.0.7; the underlying source is now
  // `canonical` for the lease + index path.
  //
  // Scoped to THIS caller: without a callerId the resolver returns
  // whichever lease `readdirSync` yields first, so another window's skill
  // would be applied here. The identity comes from the payload, not the
  // environment — whether the hook subprocess inherits the
  // caller-identifying env is unverified, and the payload already has it.
  const callerId = pluckString(parsed, ['caller_id']) ?? pluckString(parsed, ['session_id']);
  const identityAvailable = typeof callerId === 'string' && callerId.length > 0;
  const callerHasLease = identityAvailable && hasLeaseForCaller(projectRoot, callerId);
  // A scoped resolve answers for THIS caller only when this caller owns a
  // lease. An id with no lease is ambiguous: either a caller with no peaks
  // skill, or an id that is not the lease's key — and the harness does
  // hand over a differing session id (skill-statusline-service.ts:100-103).
  // The two are indistinguishable here, so that case keeps the unscoped
  // answer, which denies, rather than turning a peaks commit into an allow.
  const activeSkill = !identityAvailable
    ? { skill: null, callerId: null, sessionId: null, mode: null, source: 'none' as const }
    : callerHasLease
      ? resolveActiveSkillForCaller(projectRoot, { callerId })
      : resolveActiveSkillForCaller(projectRoot);
  // Evaluated even when nothing resolved: the old `if (skill !== null)`
  // guard meant an unresolved driver skipped the ban entirely.
  const codeDecision = evaluateCodeBan({
    skill: activeSkill.skill,
    command,
    peaksLeasePresent: hasPeaksLeaseInSession(projectRoot),
    identityResolved: callerHasLease
  });
  if (codeDecision.denied) {
    emitDeny(io, options, ide, toolName, codeDecision.reason, 'code-ban');
    return true;
  }

  // Lazy import to avoid circular: peaks gate enforce logic
  const { enforceBashCommand } = await import('../../services/sop/gate-enforce-service.js');
  const decision = await enforceBashCommand(projectRoot, command);
  if (decision.decision === 'deny') {
    emitDeny(io, options, ide, toolName, decision.reason);
    return true;
  }
  return false;
}

function emitLoginGateWarning(io: ProgramIO, command: string): void {
  const gate = checkLoginGate({ command });
  if (gate.destructive) {
    emitHint(
      io,
      `warning: login-gate: destructive command detected (pattern: ${gate.matchedPattern}). Confirm with the user before proceeding.`
    );
  }
}

function handleRootPollution(
  io: ProgramIO,
  options: HookHandleOptions,
  ide: ReturnType<typeof detectIdeFromContext>,
  toolName: string,
  parsed: unknown,
  projectRoot: string
): boolean {
  const filePath =
    pluckString(parsed, ['tool_input', 'file_path']) ??
    pluckString(parsed, ['toolInput', 'file_path']) ??
    pluckString(parsed, ['tool_input', 'path']) ??
    pluckString(parsed, ['toolInput', 'path']);
  if (typeof filePath !== 'string' || filePath.trim().length === 0) return false;
  const rootCheck = isRootWrite({ projectRoot, filePath });
  if (rootCheck.allowed) return false;
  emitDeny(io, options, ide, toolName, rootCheck.denyReason, 'no-root-pollution');
  return true;
}
