/**
 * Workspace Service -- consumer `.claude/settings.local.json` materialization.
 *
 * v2.18.3 file-split: this module is the extracted sub-tree of the
 * pre-split `workspace-service.ts`. It hosts `materializeClaudeSettingsLocal`
 * and the private `writeOfflineTemplateCopy`. The high-level `initWorkspace`
 * orchestrator lives in the parent module and calls into this sibling.
 * Function signatures and behaviour are unchanged (verbatim move).
 *
 * The merge helpers and the gitignore snippet live in the `-merge` and
 * `-gitignore` siblings; this module keeps the materialization entry point and
 * re-exports the constants external tests import.
 */

import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withExternalGateExemptions } from '../skills/hooks-codegate-superpowers.js';
import {
  buildClaudeSettingsLocalJson,
  CLAUDE_SETTINGS_LOCAL_FILENAME,
  templateContentMatches
} from './claude-settings-template.js';
import {
  carryUserOwnedKeys,
  readEnvObject,
  readSettingsObject,
  readTextIfPresent
} from './workspace-claude-settings-merge.js';
import { upsertPeaksGitignoreSnippet } from './workspace-claude-settings-gitignore.js';

/**
 * Materialize the consumer-project `.claude/settings.local.json` and
 * ensure the consumer's `.peaks/.gitignore` covers it. Returns a
 * `claudeSettings` descriptor that the caller surfaces in the JSON
 * envelope.
 *
 * The function is idempotent: re-running on an already-materialized
 * project is a no-op (the file is rewritten only when its content
 * diverges from the current peaks-loop release's template, which
 * keeps the consumer up to date as the template evolves).
 *
 * Even when the caller passes `noClaudeHooks: true`, the function
 * still writes a copy of the template at
 * `.peaks/.claude-settings-template.json` so the user has an offline
 * recovery path: copy the file contents into
 * `.claude/settings.local.json` manually. The recovery path is
 * documented in
 * `skills/peaks-code/references/anchoring-and-session-info.md`.
 *
 * is now ALSO drift-checked (via `templateContentMatches`) so stale
 * on-disk copies from earlier peaks-loop releases (which lacked the
 * `node -e "..."` wrapper) get refreshed automatically on the next
 * init. The action taken on the offline copy is surfaced in
 * `claudeSettings.offlineTemplate.action`.
 */
function buildMergedSettings(
  template: ReturnType<typeof buildClaudeSettingsLocalJson>,
  existing: string | undefined
): string {
  // `.claude/settings.local.json` has a second writer: `peaks hooks install`
  // unions the user's own exemption globs into `env`. Carry that value across
  // the rewrite this function is about to do, or a refresh would silently
  // drop someone else's exemptions. The template's own row is added on top, so
  // the result is a union either way.
  //
  // The same argument applies to every OTHER top-level key on disk, which the
  // rewrite used to drop wholesale: `{ ...template }` emitted only the keys the
  // template declares, so a user's `permissions.allow`, `statusLine`, `model`,
  // … were deleted by an init that had no opinion about them. The user's
  // permission rules are not this function's to remove, and the removal was
  // silent — the envelope reported only `refreshed`. See `carryUserOwnedKeys`
  // for which keys the template still decides.
  const onDisk = existing === undefined ? undefined : readSettingsObject(existing);
  const onDiskEnv = existing === undefined ? undefined : readEnvObject(existing);
  const merged = onDisk === undefined ? template : carryUserOwnedKeys(onDisk, template);
  return (
    JSON.stringify(
      withExternalGateExemptions(onDiskEnv === undefined ? merged : { ...merged, env: onDiskEnv }),
      null,
      2
    ) + '\n'
  );
}

export async function materializeClaudeSettingsLocal(
  projectRoot: string,
  noClaudeHooks: boolean
): Promise<{
  action: 'written' | 'refreshed' | 'already-current' | 'skipped';
  path: string;
  offlineTemplate: { action: 'written' | 'refreshed' | 'already-current'; path: string };
}> {
  const settingsRel = CLAUDE_SETTINGS_LOCAL_FILENAME;
  const settingsPath = join(projectRoot, settingsRel);
  const template = buildClaudeSettingsLocalJson();
  const fileExists = existsSync(settingsPath);
  const existing = fileExists ? readTextIfPresent(settingsPath) : undefined;
  const serialized = buildMergedSettings(template, existing);

  // Always drop (or self-heal) a copy of the template under .peaks/
  // so the --no-claude-hooks recovery flow has a known source-of-truth
  // on disk. The file is gitignored by the snippet below.
  const offlineAction = await writeOfflineTemplateCopy(projectRoot, serialized);
  const offlineTemplate = {
    action: offlineAction,
    path: '.peaks/.claude-settings-template.json'
  };

  if (noClaudeHooks) {
    return { action: 'skipped', path: settingsRel, offlineTemplate };
  }

  // Best-effort: ensure .claude/ exists, then write the file. We do
  // not assertSafeSettingsPath here (the .claude/ dir is local to
  // the consumer and we trust it on first init; the existing
  // hooks-settings-service applies the safety check for the Bash
  // gate-enforce path).
  await mkdir(join(projectRoot, '.claude'), { recursive: true });

  // An existing-but-unreadable file is treated as drifted, so the consumer
  // always ends up with a valid template on disk.
  let action: 'written' | 'refreshed' | 'already-current' = fileExists ? 'refreshed' : 'written';
  // Structural comparison (not a byte comparison): `peaks hooks install` also
  // writes this file, through a different serializer, so an equal hooks tree
  // must be recognized as current or every init would rewrite the file and
  // drop the installer's entries.
  if (existing !== undefined && templateContentMatches(serialized, existing)) {
    action = 'already-current';
  }
  if (action !== 'already-current') {
    await writeFile(settingsPath, serialized, 'utf8');
  }

  // Ensure the consumer's .peaks/.gitignore covers the local-only
  // settings file. The snippet is appended only when the header is
  // missing, so subsequent inits do not double-append.
  await upsertPeaksGitignoreSnippet(projectRoot);

  return { action, path: settingsRel, offlineTemplate };
}

/**
 * Always write (or refresh) a copy of the template at
 * `.peaks/.claude-settings-template.json` so the user has a known
 * source-of-truth on disk for the manual recovery flow. The file is
 * GITIGNORED (added to `.peaks/.gitignore` by
 * `upsertPeaksGitignoreSnippet`) — the source-of-truth lives in
 * peaks-loop's own `buildClaudeSettingsLocalJson()`, NOT in any
 * committed copy. Gitignoring it ensures the init flow's drift-driven
 * refresh does not show up as "modified" in `git status` on every
 * peaks-loop release bump.
 *
 * Recovery path for users who need to re-create their
 * `.claude/settings.local.json`: re-run `peaks workspace init`
 * (the file is regenerated); or copy the template straight from
 * peaks-loop source (`src/services/workspace/claude-settings-template.ts`).
 *
 * `templateContentMatches` BEFORE writing. If the on-disk copy's
 * parsed hooks tree matches the current `buildClaudeSettingsLocalJson()`
 * output, the write is skipped (`already-current`). If the file is
 * missing, it is written (`written`). If it exists but has drifted
 * (e.g. an earlier release's template without the `node -e "..."`
 * wrapper, or a user-customised copy), it is rewritten (`refreshed`).
 * The CLI caller surfaces a warning when `refreshed` because manual
 * edits the user may have made would be overwritten.
 *
 * Returns the action taken so the caller can surface it in the
 * envelope. Read failures are treated as drift so a malformed
 * on-disk file always self-heals on the next init.
 *
 * against the TEMPLATE'S OWN entries — `buildClaudeSettingsLocalJson()` — not
 * against `serialized`, the merged LOCAL file content it is written from. This
 * file is a copy of the template (its name and this doc both say so), so
 * "is it current?" is a question about the template's entries only; asking it
 * against the merged local file made the copy report `refreshed` once for every
 * entry another writer had added to `.claude/settings.local.json` — drift noise
 * about a file the copy does not own, on the very init that is supposed to be a
 * no-op. With entry-containment semantics the copy is current as soon as it
 * declares every template entry, whatever else it carries.
 */
async function writeOfflineTemplateCopy(
  projectRoot: string,
  serialized: string
): Promise<'written' | 'refreshed' | 'already-current'> {
  const copyPath = join(projectRoot, '.peaks', '.claude-settings-template.json');
  await mkdir(join(projectRoot, '.peaks'), { recursive: true });

  let action: 'written' | 'refreshed' | 'already-current' = 'written';
  if (existsSync(copyPath)) {
    try {
      const { readFile } = await import('node:fs/promises');
      const existing = await readFile(copyPath, 'utf8');
      const declared = JSON.stringify(buildClaudeSettingsLocalJson());
      if (templateContentMatches(declared, existing)) {
        action = 'already-current';
      } else {
        action = 'refreshed';
      }
    } catch {
      // Treat any read failure as drift so the file self-heals.
      action = 'refreshed';
    }
  }
  if (action !== 'already-current') {
    await writeFile(copyPath, serialized, 'utf8');
  }
  return action;
}

export {
  PEAKS_GITIGNORE_FOOTER,
  PEAKS_GITIGNORE_HEADER
} from './workspace-claude-settings-gitignore.js';
