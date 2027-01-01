/**
 * Workspace Service -- merge helpers for the consumer `.claude/settings.local.json`.
 *
 * The materializer (`workspace-claude-settings-materializer.ts`) used to carry
 * these helpers inline. They decide which keys the generated template owns and
 * which on-disk keys are carried across a rewrite verbatim. Extracted verbatim;
 * signatures and behaviour unchanged.
 */

import { readFileSync } from 'node:fs';
import { mergeTemplateOwnedHooks } from './claude-settings-template.js';

/** Read a file as text, or `undefined` when it cannot be read. */
export function readTextIfPresent(filePath: string): string | undefined {
  try {
    return readFileSync(filePath, 'utf8');
  } catch (error: unknown) {
    void error; // Unreadable settings file: report as absent.
    return undefined;
  }
}

/**
 * The parsed top-level object of a serialized settings file, or `undefined`
 * when the file is malformed or is not a JSON object. Tolerant on purpose: a
 * bad on-disk file must not stop the materialization.
 */
export function readSettingsObject(serialized: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(serialized);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
    return parsed as Record<string, unknown>;
  } catch (error: unknown) {
    void error; // Malformed settings JSON: report as absent.
    return undefined;
  }
}

/** The `env` object of a serialized settings file, or `undefined`. */
export function readEnvObject(serialized: string): Record<string, unknown> | undefined {
  const env = readSettingsObject(serialized)?.env;
  return typeof env === 'object' && env !== null && !Array.isArray(env)
    ? (env as Record<string, unknown>)
    : undefined;
}

/**
 * The top-level keys this function's template is allowed to DECIDE. Every other
 * key on disk belongs to whoever put it there and is carried across verbatim.
 *
 *  - `hooks` — the tree this function exists to keep in sync, ENTRY BY ENTRY.
 *    `peaks workspace init` converges a consumer's file on the current
 *    release's handler set, and `templateContentMatches` (the drift detector
 *    that decides whether to rewrite at all) asks whether every entry the
 *    generated tree declares is present — not whether the trees are equal.
 *    Letting the disk win outright would make the rewrite a no-op that reports
 *    `refreshed` forever AND would never deliver a changed handler; letting the
 *    template win outright is what deleted the auto-compact hook. See
 *    `mergeHooksTree` / `mergeTemplateOwnedHooks` for the rule that does
 *    neither.
 *  - `env` — jointly owned with `peaks hooks install`, which unions the user's
 *    exemption globs into it. Handled as a union below, not by either side
 *    winning outright.
 *
 * This is deliberately an owned-key LIST and not a preserved-key whitelist: the
 * direction matters. A whitelist drops every key it was not told about — which
 * is how `permissions` was lost — whereas anything absent from this list is
 * preserved by default, including keys no release of peaks-loop knows about.
 *
 * ⚠️ `hooks` USED TO BE OWNED WHOLE — every entry in it was deleted by the next
 * `peaks workspace init` unless the template declared it, silently:
 * `templateContentMatches` saw the extra entry, answered "drifted", and the
 * rewrite emitted `{...template}`. That was not hypothetical.
 * `.claude/settings.local.json` has a second writer of peaks' OWN hooks:
 * `installAutoCompactHook` (`src/services/hooks/auto-compact-hook-install.ts`),
 * reached from `peaks code auto-compact` on an adapter declaring
 * `compactPathway: 'ide-native'` — which `claude-code` does. Measured on a
 *
 *   init (written, 3 PreToolUse entries: Write|Edit|MultiEdit, Bash, Bash)
 *   → installAutoCompactHook (installed, 4: … | Bash|Task)
 *   → init again (REFRESHED, 3: … )   ← the Bash|Task entry is gone
 *
 * (The 3 is a 2 since TEMPLATE_VERSION 1.8.0 retired the
 * `Write|Edit|MultiEdit` entry. The measurement above is left as taken.)
 *
 * and nothing re-installs it: the hook's whole job was to fire on the next
 * Bash/Task call, so once it is deleted the auto-compact contract stops
 * silently.
 *
 * FIXED 2026-09-13 (user-decided): this template now owns only the entries IT
 * DECLARES. `mergeHooksTree` below unions the rest of the on-disk `hooks` tree
 * across verbatim, and `templateContentMatches` — the drift detector — was
 * changed in the same slice from "the trees are identical" to "every entry the
 * generated tree declares is present". The two halves are one change: the merge
 * alone would leave the comparator comparing a 3-entry generated tree against a
 * 4-entry file on EVERY init and reporting `refreshed` forever, which is the
 * state whole-key ownership existed to prevent. See
 * `mergeTemplateOwnedHooks` in `claude-settings-template.ts` for the ownership
 * rule and `templateContentMatches` for the containment rule it implies.
 */
const TEMPLATE_OWNED_KEYS: ReadonlySet<string> = new Set(['hooks', 'env']);

/** `template`'s own keys, then every on-disk key the template does not own. */
export function carryUserOwnedKeys(
  onDisk: Record<string, unknown>,
  template: Record<string, unknown>
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...template };
  for (const [key, value] of Object.entries(onDisk)) {
    if (TEMPLATE_OWNED_KEYS.has(key)) continue;
    merged[key] = value;
  }
  merged.hooks = mergeHooksTree(onDisk.hooks, template.hooks);
  return merged;
}

/**
 * Merge the on-disk `hooks` tree with the template's, one event at a time.
 *
 * Only the events the template DECLARES are merged (and only their declared
 * entries — see `mergeTemplateOwnedHooks`); every other event, and every other
 * key under `hooks`, is carried across from the disk untouched. The template
 * currently declares `PreToolUse` alone, so this is what keeps a hand-added or
 * future-installer `SessionStart` entry in this file instead of deleting it —
 * the latent half of the hazard the header describes.
 */
function mergeHooksTree(onDiskHooks: unknown, templateHooks: unknown): Record<string, unknown> {
  const onDisk = isPlainRecord(onDiskHooks) ? { ...onDiskHooks } : {};
  const template = isPlainRecord(templateHooks) ? templateHooks : {};
  for (const [event, declared] of Object.entries(template)) {
    const current = onDisk[event];
    onDisk[event] = Array.isArray(declared)
      ? mergeTemplateOwnedHooks(Array.isArray(current) ? current : [], declared)
      : declared;
  }
  return onDisk;
}

/** A JSON object, as opposed to a null / array / primitive. */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
