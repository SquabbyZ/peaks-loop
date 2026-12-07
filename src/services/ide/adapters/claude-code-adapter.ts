import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { ContextPercentFallbackInput, IdeAdapter } from '../ide-types.js';
import type { ContextPercentProbe } from '../../context/auto-compact-types.js';
import { claudeCodeSubAgentDispatcher } from '../../dispatch/sub-agent-dispatcher.js';
import {
  readClaudeStatuslinePercent,
  resolveClaudeTranscriptPath
} from './claude-code-local-state.js';
import { modelContextWindowTokens, resolveClaudeModelFromEnv } from './claude-code-model-window.js';
import { readClaudeTranscriptEstimate } from './claude-code-transcript.js';

// Re-exported so the public surface of this module is unchanged by the split:
// the readers live in `claude-code-local-state.ts`, the window resolution in
// `claude-code-context-window.ts`, the transcript estimate in
// `claude-code-transcript.ts`, and the model-id / window-size pair in
// `claude-code-model-window.ts`. Every existing importer keeps resolving them
// from here.
export { resolveClaudeTranscriptPath };
export { modelContextWindowTokens, resolveClaudeModelFromEnv };
export {
  CONTEXT_WINDOW_TOKENS_ENV_VAR,
  describeWindowAboveModelEstimate,
  parseContextWindowOverride,
  resolveContextWindow
} from './claude-code-context-window.js';
export type {
  ContextWindowOverrides,
  ContextWindowResolution,
  ContextWindowSource
} from './claude-code-context-window.js';

/** Bytes in a kibibyte, for the byte-based statusline capacity below. */
const BYTES_PER_KIB = 1024;
/** The statusline capacity shown as metadata, in kibibytes. */
const CAPACITY_KIB = 256;
const CAPACITY_BYTES = CAPACITY_KIB * BYTES_PER_KIB;

/**
 * Claude Code adapter —— peaks-loop 的"起源 IDE"。
 *
 * 该 adapter 从原 `src/services/skills/hooks-settings-service.ts` 提取,保持
 * 字节级兼容:用户在 Claude Code 环境下跑 `peaks hooks install` 产出的
 * `.claude/settings.json` 与 refactor 前逐字节相同。
 *
 *   - dirName = '.claude'           : Claude Code 项目根下的 settings 目录
 *   - settingsFileName = 'settings.json'
 *   - envVar = 'CLAUDE_PROJECT_DIR' : Claude Code 注入的 env 变量,用于 ${...} 占位
 *   - hookEvent = 'PreToolUse'      : Claude Code hook 数组 key
 *   - toolMatcher = 'Bash' | 'Task' : PreToolUse 数组元素的 matcher 字段
 *
 * 不可消除的 per-IDE 字段(见 tech-doc.md §1.3)。
 */

/**
 * Claude Code's vendor-specific context-percent fallback, exposed as
 * `IdeCompactProfile.readContextPercentFallback`. The generic reader calls
 * this only when the primary env-var probe misses; only the adapter knows the
 * Claude-specific statusline + transcript paths. Resolution order:
 *   1. statusline poll (`~/.claude/statusline-state.json`)
 *   2. transcript estimate — looks up `<outerSessionId>.jsonl` under
 *      `~/.claude/projects/<hash>/...` using the OUTER session id (Claude
 *      names its transcript by the outer session UUID, not the peaks sid),
 *      and estimates `contextTokens / contextWindowTokens` from the LATEST
 *      `message.usage` entry (token-based + model-aware). The window model
 *      resolves env-first via `resolveClaudeModelFromEnv(input.env)` (which
 *      carries the `[1M]` suffix the transcript often drops), falling back to
 *      the transcript `message.model` when env is empty.
 * Returns `null` when neither yields a signal → the reader emits
 * `conservative-fallback`.
 */
function readContextPercentFallback(
  input: ContextPercentFallbackInput
): ContextPercentProbe | null {
  const capturedAt = new Date().toISOString();
  // Byte-based capacity is carried only for the percent path (statusline-poll
  // returns a 0..1 ratio; capacityBytes is metadata there). The
  // transcript-estimate path is token-based and surfaces `capacityTokens`
  // (the model window) instead — see readClaudeTranscriptEstimate.
  const capacityBytes = CAPACITY_BYTES;
  const ide = 'claude-code';

  const statusline = readClaudeStatuslinePercent();
  if (statusline !== null) {
    return { ratio: statusline, source: 'statusline-poll', capacityBytes, ide, capturedAt };
  }

  if (typeof input.outerSessionId === 'string' && input.outerSessionId.length > 0) {
    const envModel = resolveClaudeModelFromEnv(input.env);
    const estimate = readClaudeTranscriptEstimate(input.outerSessionId, envModel, {
      env: input.env,
      configWindowTokens: input.configWindowTokens,
      // peaks-loop configured for the harness outranks config + heuristic
      // (see `resolveContextWindow`). The generic reader resolved it from the
      // adapter's own declarations — this module never names the key.
      ...(input.harnessWindowTokens !== undefined
        ? { harnessWindowTokens: input.harnessWindowTokens }
        : {}),
      // ...and whether that value is peaks-loop's own output (bumpable) or a
      // human's pin (not) — see `resolveContextWindowTokens`.
      ...(input.harnessWindowPeakWritten !== undefined
        ? { harnessWindowPeakWritten: input.harnessWindowPeakWritten }
        : {})
    });
    if (estimate !== null) {
      return {
        ratio: estimate.ratio,
        source: 'transcript-estimate',
        rawTokens: estimate.contextTokens,
        capacityTokens: estimate.contextWindowTokens,
        capacitySource: estimate.capacitySource,
        ide,
        capturedAt
      };
    }
  }

  return null;
}

export const CLAUDE_CODE_ADAPTER: IdeAdapter = {
  id: 'claude-code',
  displayName: 'Claude Code',
  settings: {
    dirName: '.claude',
    settingsFileName: 'settings.json',
    // The machine-local layer Claude Code merges on top of settings.json.
    // Declared here so the auto-compact `ide-native` hook writer reads the
    // path off the adapter instead of assuming a Claude-specific filename —
    // see `IdeSettingsLocation.localSettingsFileName`.
    localSettingsFileName: 'settings.local.json',
    resolveSettingsFile: (scope, projectRoot) => {
      const root = scope === 'global' ? homedir() : resolve(projectRoot ?? homedir());
      return join(root, '.claude', 'settings.json');
    }
  },
  envVar: 'CLAUDE_PROJECT_DIR',
  hookEvent: 'PreToolUse',
  toolMatcher: 'Bash',
  // BOTH channels a peaks MCP server can reach this harness through. The hook
  // entry installed below covers the pair, and the pre-tool branch matches
  // against the pair; one template would leave the other channel unenforced and
  // nobody would notice, because a matcher that never fires looks like a clean
  // call.
  mcp: {
    toolNameTemplates: ['mcp__peaks__*', 'mcp__plugin_peaks-loop_peaks__*']
  },
  // How this harness REGISTERS a peaks MCP server. The entry
  // is the harness's OWN verb, not a hand-edit of its config file, which is
  // full of the user's state (spec §8.3). The shape is recorded in spec §13 —
  // it is read off that table, not invented here:
  //   - the `--` before the server argv is LOAD-BEARING: everything after it is
  //     passed to the server verbatim, otherwise the harness reads the server's
  //     own flags as its own;
  //   - the verb is NOT idempotent — same name, same scope fails, with no
  //     `--force` and no `update` — which is why the engine removes first.
  // `scopes` is `user` alone: that is the scope a peaks install writes (spec
  // §8.4), and sweeping a scope peaks never wrote would delete a user's own
  // entry under the same name.
  mcpInstall: {
    serverName: 'peaks',
    scopes: ['user'],
    targetScope: 'user',
    addArgv: [
      'claude',
      'mcp',
      'add',
      '--scope',
      '<scope>',
      '--transport',
      'stdio',
      '<name>',
      '--',
      '<server-argv>'
    ],
    removeArgv: ['claude', 'mcp', 'remove', '<name>', '--scope', '<scope>']
  },
  // Slice #009: Claude Code uses the `Task` tool for sub-agent dispatch.
  // The CLI calls `claudeCodeSubAgentDispatcher.buildToolCall` to construct
  // the exact args shape the `Task` tool expects.
  subAgentDispatcher: claudeCodeSubAgentDispatcher,
  // Slice #010 G9: Claude Code supports the PreToolUse hook event in a
  // form that can wrap `peaks sub-agent-dispatch-guard` as a sub-command.
  // Opt in to the G9 hook install.
  promptSizeAware: true,
  installHints: ['Restart Claude Code (or reload the window) so the PreToolUse hooks take effect.'],
  capabilities: {
    gateEnforce: true,
    statusline: true
  },
  // Claude Code is the first IDE to fill the `compact` profile.
  // Future adapters (trae / codex / cursor / qoder / tongyi-lingma /
  // hermes / openclaw) follow the same shape — peaks-loop reads the
  // env-var and dispatches the command via `IdeAdapter.compact`, with
  // zero hard-coded IDE names anywhere in the orchestrator. If your
  // IDE exposes a context-percent env-var and a slash-style compact
  // command, register `compact` here and the auto-compact protocol
  // activates.
  //
  // Pathway = 'ide-native' (not 'shell-exec') so the dispatcher
  // routes main-session compacts through the PreToolUse hook in
  // `.claude/settings.local.json`. The hook fires
  // `peaks code auto-compact` on the NEXT Bash/Task tool
  // call from the runner, which in-band spawns `claude --compact`
  // against the CURRENT runner — not a child process (the
  // shell-exec spawn-new-claude bug documented in
  // `.peaks/memory/2026-06-27-auto-compact-design.md:139-152`).
  // Sub-agent shells still get the legacy shell-exec pathway via
  // `dispatchIdeCompact({ target: 'sub-agent' })`.
  compact: {
    envVarForContextPercent: 'CLAUDE_CONTEXT_USAGE_PERCENT',
    compactCommand: 'claude --compact',
    compactPathway: 'ide-native',
    postCompactDetectCommand: 'peaks code auto-compact --json',
    // reads its auto-compact WINDOW from, in the machine-local `env` block.
    // Claude Code documents it as taking precedence "over the command, the
    // flag, and the setting", and as accepting the plain token count only (no
    // `500k` suffix). peaks-loop writes the window AND the percent knob so
    // neither drifts (window × PCT%, measured 2026-11-20).
    autoCompactWindowEnvVar: 'CLAUDE_CODE_AUTO_COMPACT_WINDOW',
    autoCompactPercentEnvVar: 'CLAUDE_AUTOCOMPACT_PCT_OVERRIDE',
    readContextPercentFallback,
    // layout knowledge (`~/.claude/projects/**/<outerSessionId>.jsonl`)
    // stays here; `peaks code context-audit` resolves it through the
    // adapter registry, never by naming this adapter directly.
    resolveTranscriptPath: (outerSessionId: string) => resolveClaudeTranscriptPath(outerSessionId)
  },
  // Slice #011: standards profile. Claude Code reads its constitution at
  // CLAUDE.md and its module-level rules under .claude/rules/**. The
  // `rootFile` value is what the standards writer branches on: a
  // `CLAUDE.md` root means the writer emits the shared cross-tool body
  // (AGENTS.md) AND a CLAUDE.md pointer that imports it, because Claude
  // Code reads CLAUDE.md, not AGENTS.md, unless it is configured to.
  standardsProfile: {
    rootFile: 'CLAUDE.md',
    rulesDir: '.claude/rules',
    rulesFileGlob: '**/*.md',
    autoLoaded: true,
    format: 'markdown',
    migrationHint: 'Standards live at AGENTS.md (body) + CLAUDE.md (pointer) for Claude Code.'
  },
  // Slice #011: skill install profile. The postinstall script symlinks
  // bundled skills to `~/.claude/skills` and writes output-styles to
  // `~/.claude/output-styles`, matching the existing hardcoded
  // install-skills.mjs lines 427 + 488. The env-var back-compat name
  // matches the legacy `PEAKS_CLAUDE_SKILLS_DIR` / `PEAKS_CLAUDE_OUTPUT_STYLES_DIR`.
  skillInstall: {
    skillsDir: join(homedir(), '.claude', 'skills'),
    outputStylesDir: join(homedir(), '.claude', 'output-styles'),
    installStrategy: 'symlink',
    envVarOverride: 'PEAKS_CLAUDE_SKILLS_DIR'
  },
  // Slice 4.0.8 RD §5: Claude Code resolves PEAKS_CALLER_ID (override) →
  // CLAUDE_CODE_SESSION_ID. Empty/invalid → typed PEAKS_CALLER_NOT_RESOLVED.
  resolveCallerId: (env?: NodeJS.ProcessEnv): string => {
    const e = env ?? process.env;
    const override = e.PEAKS_CALLER_ID;
    if (typeof override === 'string' && override.trim().length > 0) {
      const trimmed = override.trim();
      if (/^[a-zA-Z0-9._-]{1,200}$/.test(trimmed)) return trimmed;
    }
    const v = e.CLAUDE_CODE_SESSION_ID;
    if (typeof v === 'string' && v.trim().length > 0) {
      const trimmed = v.trim();
      if (/^[a-zA-Z0-9._-]{1,200}$/.test(trimmed)) return trimmed;
    }
    const err = new Error(
      'PEAKS_CALLER_NOT_RESOLVED: no Claude Code session id available'
    ) as Error & { code: string };
    err.code = 'PEAKS_CALLER_NOT_RESOLVED';
    throw err;
  }
};
