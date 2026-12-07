/**
 * Workspace service — `peaks workspace init` option and report shapes.
 *
 * The public types of `initWorkspace`. Extracted verbatim from
 * `workspace-service.ts` so that module stays under the raw-line cap; both types
 * are re-exported from the parent module.
 */

import type { MissingProjectStandardsDiagnostic } from '../standards/missing-standards-detector.js';
import type { StandardsLanguage } from '../standards/project-standards-service.js';

export type WorkspaceInitOptions = {
  projectRoot: string;
  sessionId: string;
  /**
   * When true, the conflict check is skipped and the new session id is
   * written to .peaks/.session.json even if the project is already bound
   * to a different (real) session. Use only with explicit user authorization
   * — the CLI surfaces this as `--allow-session-rebind`.
   */
  allowSessionRebind?: boolean;
  /**
   * Slice 2.0.1-bug3-fact-forcing-bypass: opt out of writing the
   * consumer-project `.claude/settings.local.json` file. Default
   * (`false`) writes the file so the [Fact-Forcing Gate] is bypassed
   * for tool calls inside `.peaks/**`. The CLI surfaces this as
   * `--no-claude-hooks`.
   */
  noClaudeHooks?: boolean;
  /**
   * auto-applying `peaks standards init` when the consumer project's
   * `.claude/rules/` is missing or empty. Default (`false`) only emits
   * the diagnostic; set to `true` to also scaffold the rules tree via
   * `executeProjectStandardsInit({ projectRoot, apply: true })`. The
   * CLI surfaces this as `--init-standards`.
   */
  initStandards?: boolean;
  /**
   * Optional language override for the standards scaffold. When unset,
   * `detectLanguage(projectRoot)` is used (looks for tsconfig.json /
   * package.json / pyproject.toml / go.mod / Cargo.toml). Pass this to
   * force a specific language for the auto-apply path.
   */
  language?: StandardsLanguage;
};

export type WorkspaceInitReport = {
  sessionId: string;
  sessionRoot: string;
  created: string[];
  alreadyExisted: string[];
  bound: boolean;
  previousSessionId: string | null;
  /**
   * Slice 2.0.1-bug3-fact-forcing-bypass: what the consumer-project
   * `.claude/settings.local.json` materialization did this call.
   *   - written:        the file was freshly written
   *   - refreshed:      the file already existed and was rewritten to
   *                     match the current peaks-loop release's template
   *   - already-current: the file already matched the template; no
   *                     rewrite needed
   *   - skipped:        the caller passed noClaudeHooks=true
   * The LLM and the user both see this in the JSON envelope so they
   * can decide whether the bypass is in effect.
   *
   * `offlineTemplate` sub-field, which describes the self-heal action
   * taken on the offline `.peaks/.claude-settings-template.json` copy.
   * The offline copy is ALWAYS written/checked (regardless of
   * noClaudeHooks) because it is the manual-recovery anchor — see
   * `skills/peaks-code/references/anchoring-and-session-info.md`.
   *   - refreshed:      the file existed but its parsed hooks tree
   *                     diverged from the current `buildClaudeSettingsLocalJson()`;
   *                     it was rewritten
   *   - already-current: the file already matched; no rewrite needed
   */
  claudeSettings: {
    action: 'written' | 'refreshed' | 'already-current' | 'skipped';
    path: string;
    offlineTemplate: {
      action: 'written' | 'refreshed' | 'already-current';
      path: string;
    };
  };
  /**
   * diagnostic for missing or empty `.claude/rules/{common,<language>}/`.
   * Always present (the detector runs on every init); `missing: false`
   * means the project's rules tree is already populated and no action is
   * required. The CLI copies this descriptor into the JSON envelope's
   * `data.standardsMissing` so the LLM can read it programmatically.
   */
  standardsMissing: MissingProjectStandardsDiagnostic;
  /**
   * passed `initStandards: true` AND the detector reported `missing:
   * true`, this field lists the files written by
   * `executeProjectStandardsInit({ projectRoot, apply: true })`.
   * Undefined when `initStandards` was not requested.
   */
  standardsApplied?: {
    readonly language: StandardsLanguage;
    readonly writtenFiles: string[];
    readonly skippedFiles: string[];
  };
};
