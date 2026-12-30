// tests/unit/hooks/session-start-reconcile.test.ts
//
// Session-start auto-reconcile of peaks-managed hook entries:
//   1. `peaks session primer` adds missing/stale peaks entries for projects
//      that already consented, preserves non-peaks entries and unrelated keys,
//      and reports the outcome additively in the JSON envelope.
//   2. Consent guard: no marker + no peaks hooks and marker `skipped` are
//      untouched; marker `installed` restores a fully missing set.
//   3. Strict satisfaction check (`planHookInstall` / `applyHookInstall` /
//      `reconcileHookInstall`) agrees on missing entries, wrong matcher and
//      stale sentinels.
//   4. Fail-soft: malformed settings become a warning while the primer exits 0.
//
// Dimensions covered: behavior, render, integration, a11y.

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import { runPrimerAction } from '~/src/cli/commands/primer-command';
import { registerHooksCommands } from '~/src/cli/commands/hooks-commands';
import { HOOKS_DECISION_REL_PATH } from '~/src/cli/commands/workspace/helpers';
import {
  applyHookInstall,
  planHookInstall,
  readHookStatus
} from '~/src/services/skills/hooks-settings-service';
import { reconcileHookInstall } from '~/src/cli/commands/hooks-command-shared';
import {
  HOOK_POST_EDIT_COMMAND,
  HOOK_POST_EDIT_MATCHER,
  HOOK_POST_EDIT_SENTINEL,
  resolveHookEntries
} from '~/src/services/skills/hooks-codegate-superpowers';

declareDimensions('tests/unit/hooks/session-start-reconcile.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type HookHandler = { type?: string; command?: string; shell?: string };
type HookEntry = { matcher?: string; hooks?: HookHandler[] };
type Settings = { hooks?: Record<string, HookEntry[]>; [key: string]: unknown };
type ReconcileData = {
  action: string;
  added: Array<{ matcher: string; sentinel: string; settingsPath: string }>;
  reason?: string;
  warning?: string;
};
type Envelope = {
  ok: boolean;
  warnings: string[];
  data: { hooksReconcile: ReconcileData; sessionId: string; rotationOccurred: boolean };
};

const roots: string[] = [];

function makeProject(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'peaks-session-reconcile-')));
  roots.push(root);
  return root;
}

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

const sharedSettings = (root: string): string => join(root, '.claude', 'settings.json');
const localSettings = (root: string): string => join(root, '.claude', 'settings.local.json');
const markerPath = (root: string): string => join(root, HOOKS_DECISION_REL_PATH);

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function readJson(path: string): Settings {
  return JSON.parse(readFileSync(path, 'utf8')) as Settings;
}

function writeMarker(root: string, decision: 'installed' | 'skipped'): void {
  writeJson(markerPath(root), {
    version: 1,
    decision,
    decidedAt: '2026-01-01T00:00:00.000Z',
    scope: 'project'
  });
}

function removePostEditEntry(root: string): void {
  const path = sharedSettings(root);
  const settings = readJson(path);
  const hooks = settings.hooks ?? {};
  const kept = (hooks.PostToolUse ?? []).filter(
    (entry) =>
      !(entry.hooks ?? []).some((h) => String(h.command ?? '').includes(HOOK_POST_EDIT_SENTINEL))
  );
  if (kept.length > 0) hooks.PostToolUse = kept;
  else delete hooks.PostToolUse;
  settings.hooks = hooks;
  writeJson(path, settings);
}

function entryCarries(entry: HookEntry, matcher: string, sentinel: string): boolean {
  return (
    (entry.matcher ?? '') === matcher &&
    (entry.hooks ?? []).some((h) => String(h.command ?? '').includes(sentinel))
  );
}

async function runPrimer(root: string): Promise<Envelope> {
  const { io, captured } = makeCapturedIo();
  const result = await runPrimerAction({ project: root, json: true }, io);
  expect(result.exitCode).toBe(0);
  return JSON.parse(captured.text()) as Envelope;
}

describe('Scenario: integration — reconcile adds missing entries and preserves the rest', () => {
  it('when an installed project is missing the 5.2.1 post-edit entry, should add it with the install shape', async () => {
    // given: an installed project with the PostToolUse entry removed, a user hook and an unrelated key
    // when: the session-start primer runs
    // then: the post-edit entry is added with the install shape, user content survives, no duplicate
    const root = makeProject();
    writeMarker(root, 'installed');
    applyHookInstall('project', root, { ide: 'claude-code' });
    removePostEditEntry(root);
    const path = sharedSettings(root);
    const seeded = readJson(path);
    const seededHooks = seeded.hooks ?? {};
    seededHooks.PostToolUse = [
      { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo user-post-tool' }] }
    ];
    seeded.hooks = seededHooks;
    seeded.userKeep = { nested: true };
    writeJson(path, seeded);
    const envelope = await runPrimer(root);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.hooksReconcile.action).toBe('reconciled');
    expect(envelope.data.hooksReconcile.added.map((entry) => entry.sentinel)).toContain(
      HOOK_POST_EDIT_SENTINEL
    );
    const after = readJson(path);
    const postToolUse = after.hooks?.PostToolUse ?? [];
    expect(postToolUse).toContainEqual({
      matcher: HOOK_POST_EDIT_MATCHER,
      hooks: [{ type: 'command', command: HOOK_POST_EDIT_COMMAND }]
    });
    expect(postToolUse).toContainEqual({
      matcher: 'Bash',
      hooks: [{ type: 'command', command: 'echo user-post-tool' }]
    });
    expect(
      postToolUse.filter((entry) =>
        entryCarries(entry, HOOK_POST_EDIT_MATCHER, HOOK_POST_EDIT_SENTINEL)
      )
    ).toHaveLength(1);
    expect(after.userKeep).toEqual({ nested: true });
  });

  it('when the marker is absent but peaks hooks are present, should reconcile the missing entry', async () => {
    // given: no decision marker and an older peaks hook set missing the post-edit entry
    // when: the session-start primer runs
    // then: the project is treated as consented and the entry is added
    const root = makeProject();
    applyHookInstall('project', root, { ide: 'claude-code' });
    removePostEditEntry(root);
    const envelope = await runPrimer(root);
    expect(envelope.data.hooksReconcile.action).toBe('reconciled');
    expect(envelope.data.hooksReconcile.added.map((entry) => entry.sentinel)).toContain(
      HOOK_POST_EDIT_SENTINEL
    );
    const postToolUse = readJson(sharedSettings(root)).hooks?.PostToolUse ?? [];
    expect(
      postToolUse.some((entry) =>
        entryCarries(entry, HOOK_POST_EDIT_MATCHER, HOOK_POST_EDIT_SENTINEL)
      )
    ).toBe(true);
  });

  it('when the marker says installed and all hooks are gone, should re-add the full desired set', async () => {
    // given: an installed marker and an empty shared settings file
    // when: the session-start primer runs
    // then: every desired entry is back on its declared event and matcher
    const root = makeProject();
    writeMarker(root, 'installed');
    writeJson(sharedSettings(root), {});
    const envelope = await runPrimer(root);
    expect(envelope.data.hooksReconcile.action).toBe('reconciled');
    const shared = readJson(sharedSettings(root)).hooks ?? {};
    const local = readJson(localSettings(root)).hooks ?? {};
    for (const desired of resolveHookEntries('claude-code')) {
      const hooks = desired.machineLocal === true ? local : shared;
      expect(
        (hooks[desired.event] ?? []).some((entry) =>
          entryCarries(entry, desired.matcher, desired.sentinel)
        ),
        `${desired.event} ${desired.sentinel}`
      ).toBe(true);
    }
  });

  it('when the project is already current, should write nothing and report current', async () => {
    // given: an installed project whose first primer run has already converged it
    // when: the session-start primer runs again
    // then: nothing was written and the outcome is current
    const root = makeProject();
    writeMarker(root, 'installed');
    applyHookInstall('project', root, { ide: 'claude-code' });
    await runPrimer(root);
    const sharedBefore = readFileSync(sharedSettings(root));
    const localBefore = readFileSync(localSettings(root));
    const mtimeBefore = statSync(sharedSettings(root)).mtimeMs;
    const envelope = await runPrimer(root);
    expect(envelope.data.hooksReconcile).toEqual({ action: 'current', added: [] });
    expect(readFileSync(sharedSettings(root)).equals(sharedBefore)).toBe(true);
    expect(readFileSync(localSettings(root)).equals(localBefore)).toBe(true);
    expect(statSync(sharedSettings(root)).mtimeMs).toBe(mtimeBefore);
  });
});

describe('Scenario: behavior — consent guard keeps non-consenting projects untouched', () => {
  it('when there is no marker and no peaks hook, should leave the project untouched', async () => {
    // given: a project with only a user-authored hook and unrelated settings
    // when: the session-start primer runs
    // then: it skips for lack of consent and leaves the file byte-identical
    const root = makeProject();
    const path = sharedSettings(root);
    writeJson(path, {
      hooks: {
        SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: 'echo mine' }] }]
      },
      keep: 1
    });
    const before = readFileSync(path);
    const envelope = await runPrimer(root);
    expect(envelope.data.hooksReconcile).toEqual({
      action: 'skipped',
      added: [],
      reason: 'no-consent'
    });
    expect(readFileSync(path).equals(before)).toBe(true);
  });

  it('when the marker says skipped, should not add missing hooks', async () => {
    // given: a skipped marker and an older peaks hook set missing the post-edit entry
    // when: the session-start primer runs
    // then: it honours the skip and leaves the file byte-identical
    const root = makeProject();
    writeMarker(root, 'skipped');
    applyHookInstall('project', root, { ide: 'claude-code' });
    removePostEditEntry(root);
    const before = readFileSync(sharedSettings(root));
    const envelope = await runPrimer(root);
    expect(envelope.data.hooksReconcile).toEqual({
      action: 'skipped',
      added: [],
      reason: 'marker-skipped'
    });
    expect(readFileSync(sharedSettings(root)).equals(before)).toBe(true);
  });
});

describe('Scenario: behavior — strict satisfaction check agrees between plan and apply', () => {
  it('when a desired entry is missing, should report not installed in the plan', () => {
    // given: an installed project with the PostToolUse entry removed
    // when: the plan is built and apply runs
    // then: both agree the shape is incomplete and the apply repairs it
    const root = makeProject();
    applyHookInstall('project', root, { ide: 'claude-code' });
    removePostEditEntry(root);
    const plan = planHookInstall('project', root, { ide: 'claude-code' });
    const applied = applyHookInstall('project', root, { ide: 'claude-code' });
    expect(plan.alreadyInstalled).toBe(false);
    expect(applied.applied).toBe(true);
    expect(planHookInstall('project', root, { ide: 'claude-code' }).alreadyInstalled).toBe(true);
  });

  it('when a desired entry carries the wrong matcher, should report not installed in the plan', () => {
    // given: an installed project whose post-edit matcher was hand-corrupted
    // when: the plan is built and apply runs
    // then: the wrong matcher is seen and repaired back to the declared one
    const root = makeProject();
    applyHookInstall('project', root, { ide: 'claude-code' });
    const path = sharedSettings(root);
    const settings = readJson(path);
    const entry = (settings.hooks?.PostToolUse ?? []).find((candidate) =>
      entryCarries(candidate, HOOK_POST_EDIT_MATCHER, HOOK_POST_EDIT_SENTINEL)
    );
    if (entry === undefined) throw new Error('expected the post-edit entry on disk');
    entry.matcher = 'Bash';
    writeJson(path, settings);
    const plan = planHookInstall('project', root, { ide: 'claude-code' });
    const applied = applyHookInstall('project', root, { ide: 'claude-code' });
    expect(plan.alreadyInstalled).toBe(false);
    expect(applied.applied).toBe(true);
    expect(
      (readJson(path).hooks?.PostToolUse ?? []).some((candidate) =>
        entryCarries(candidate, HOOK_POST_EDIT_MATCHER, HOOK_POST_EDIT_SENTINEL)
      )
    ).toBe(true);
  });

  it('when a stale peaks-managed entry is present, should report not installed in the plan', () => {
    // given: an installed project carrying a legacy progress-start entry
    // when: the plan is built and apply runs
    // then: the stale entry is seen and stripped
    const root = makeProject();
    applyHookInstall('project', root, { ide: 'claude-code' });
    const path = sharedSettings(root);
    const settings = readJson(path);
    const hooks = settings.hooks ?? {};
    hooks.PreToolUse = [
      ...(hooks.PreToolUse ?? []),
      {
        matcher: 'Bash',
        hooks: [
          {
            type: 'command',
            command: 'peaks progress start --project "${CLAUDE_PROJECT_DIR}"'
          }
        ]
      }
    ];
    settings.hooks = hooks;
    writeJson(path, settings);
    const plan = planHookInstall('project', root, { ide: 'claude-code' });
    const applied = applyHookInstall('project', root, { ide: 'claude-code' });
    expect(plan.alreadyInstalled).toBe(false);
    expect(applied.applied).toBe(true);
    expect(
      (readJson(path).hooks?.PreToolUse ?? []).some((entry) =>
        (entry.hooks ?? []).some((h) => String(h.command ?? '').includes('peaks progress start'))
      )
    ).toBe(false);
  });

  it('when the full desired shape is present, should plan installed and apply write nothing', () => {
    // given: an installed project whose strict desired shape is complete
    // when: the plan is built and apply runs
    // then: the plan is installed and apply is a byte-identical no-op
    const root = makeProject();
    applyHookInstall('project', root, { ide: 'claude-code' });
    const path = sharedSettings(root);
    const before = readFileSync(path);
    const mtimeBefore = statSync(path).mtimeMs;
    const plan = planHookInstall('project', root, { ide: 'claude-code' });
    const applied = applyHookInstall('project', root, { ide: 'claude-code' });
    expect(plan.alreadyInstalled).toBe(true);
    expect(applied.alreadyInstalled).toBe(true);
    expect(applied.applied).toBe(false);
    expect(readFileSync(path).equals(before)).toBe(true);
    expect(statSync(path).mtimeMs).toBe(mtimeBefore);
  });

  it('when hooks install --dry-run runs on a partial project, should report alreadyInstalled false', async () => {
    // given: an installed project with the post-edit entry removed
    // when: the CLI dry-run runs
    // then: the dry-run plan agrees the project is not already installed
    const root = makeProject();
    applyHookInstall('project', root, { ide: 'claude-code' });
    removePostEditEntry(root);
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    registerHooksCommands(program, io);
    await program.parseAsync([
      'node',
      'peaks',
      'hooks',
      'install',
      '--ide',
      'claude-code',
      '--project',
      root,
      '--dry-run',
      '--json'
    ]);
    const envelope = JSON.parse(captured.text()) as {
      ok: boolean;
      data: { alreadyInstalled: boolean; dryRun: boolean };
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data.dryRun).toBe(true);
    expect(envelope.data.alreadyInstalled).toBe(false);
  });

  it('when reconcileHookInstall runs on a satisfied project, should report current without writing', () => {
    // given: an installed project whose strict desired shape is complete
    // when: the reconcile service helper runs directly
    // then: it reports current, adds nothing and leaves the bytes unchanged
    const root = makeProject();
    applyHookInstall('project', root, { ide: 'claude-code' });
    const before = readFileSync(sharedSettings(root));
    const outcome = reconcileHookInstall('project', root, { ide: 'claude-code' });
    expect(outcome).toEqual({ action: 'current', added: [] });
    expect(readFileSync(sharedSettings(root)).equals(before)).toBe(true);
    expect(readHookStatus('project', root, { ide: 'claude-code' }).installed).toBe(true);
  });
});

describe('Scenario: render — primer envelope and human summary', () => {
  it('when entries are reconciled, should report the outcome in data and a compact line', async () => {
    // given: an installed project missing the post-edit entry
    // when: the primer runs without --json
    // then: the data still carries the existing keys plus the reconcile outcome and a compact line
    const root = makeProject();
    writeMarker(root, 'installed');
    applyHookInstall('project', root, { ide: 'claude-code' });
    removePostEditEntry(root);
    const { io, captured } = makeCapturedIo();
    const result = await runPrimerAction({ project: root }, io);
    expect(result.exitCode).toBe(0);
    const text = captured.text();
    expect(text).toContain('"rotationOccurred": false');
    expect(text).toContain('"hooksReconcile"');
    expect(text).toContain('hooks reconciled: added');
    expect(text).toContain(HOOK_POST_EDIT_SENTINEL);
  });

  it('when the reconcile is skipped, should keep the non-JSON summary without a reconcile line', async () => {
    // given: a fresh project with no marker and no peaks hooks
    // when: the primer runs without --json
    // then: the summary keeps its shape and prints no reconcile line
    const root = makeProject();
    const { io, captured } = makeCapturedIo();
    const result = await runPrimerAction({ project: root }, io);
    expect(result.exitCode).toBe(0);
    expect(captured.text()).toContain('"rotationOccurred": false');
    expect(captured.text()).not.toContain('hooks reconciled:');
  });
});

describe('Scenario: a11y — fail-soft exit code and warning', () => {
  it('when settings.json is malformed, should exit 0 with a warning and keep rotation result', async () => {
    // given: an installed marker and a settings file that is not valid JSON
    // when: the session-start primer runs
    // then: it still succeeds, reports the reconcile error as a warning, and rotation is intact
    const root = makeProject();
    writeMarker(root, 'installed');
    mkdirSync(dirname(sharedSettings(root)), { recursive: true });
    writeFileSync(sharedSettings(root), '{ not-json', 'utf8');
    const envelope = await runPrimer(root);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.hooksReconcile.action).toBe('error');
    expect(envelope.data.hooksReconcile.warning).toContain('hooks reconcile failed');
    expect(envelope.warnings).toContain(envelope.data.hooksReconcile.warning);
    expect(typeof envelope.data.sessionId).toBe('string');
    expect(envelope.data.rotationOccurred).toBe(false);
  });
});
