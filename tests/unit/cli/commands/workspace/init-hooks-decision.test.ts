// tests/unit/cli/commands/workspace/init-hooks-decision.test.ts
//
// First-time hooks-install decision: sticky-marker branches, hook status read
// failures, explicit auto/skip, JSON-mode auto, non-TTY auto and the TTY prompt
// answers (yes, no, aborted, install failure).
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/workspace/init-hooks-decision.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  hookStatus: { installed: false } as { installed: boolean },
  hookStatusError: null as unknown,
  applyError: null as unknown,
  applyCalls: 0,
  promptAnswer: true as boolean | null,
  promptCalls: 0
}));

vi.mock('../../../../../src/services/skills/hooks-settings-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../../src/services/skills/hooks-settings-service.js')
    >();
  return {
    ...actual,
    readHookStatus: (..._args: Parameters<typeof actual.readHookStatus>) => {
      if (control.hookStatusError !== null) throw control.hookStatusError;
      return control.hookStatus as ReturnType<typeof actual.readHookStatus>;
    },
    applyHookInstall: (..._args: Parameters<typeof actual.applyHookInstall>) => {
      control.applyCalls += 1;
      if (control.applyError !== null) throw control.applyError;
      return { applied: true } as ReturnType<typeof actual.applyHookInstall>;
    }
  };
});

vi.mock('../../../../../src/cli/commands/workspace/helpers.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../../src/cli/commands/workspace/helpers.js')>();
  return {
    ...actual,
    promptYesNo: async () => {
      control.promptCalls += 1;
      return control.promptAnswer;
    }
  };
});

import { resolveFirstTimeHooksInstall } from '../../../../../src/cli/commands/workspace/init-hooks-decision.js';
import {
  HOOKS_DECISION_REL_PATH,
  readDecisionMarker
} from '../../../../../src/cli/commands/workspace/helpers.js';

const savedTty = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
let stderrSpy: ReturnType<typeof vi.spyOn>;

function setStdinTty(value: boolean): void {
  Object.defineProperty(process.stdin, 'isTTY', { value, configurable: true, writable: true });
}

function restoreStdinTty(): void {
  if (savedTty === undefined) Reflect.deleteProperty(process.stdin, 'isTTY');
  else Object.defineProperty(process.stdin, 'isTTY', savedTty);
}

function writeRawMarker(root: string, marker: Record<string, unknown>): void {
  mkdirSync(join(root, '.peaks'), { recursive: true });
  writeFileSync(join(root, HOOKS_DECISION_REL_PATH), JSON.stringify(marker), 'utf8');
}

function storedDecision(root: string): string | null {
  const path = join(root, HOOKS_DECISION_REL_PATH);
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { decision?: string };
    return parsed.decision ?? null;
  } catch {
    return null;
  }
}

const ws = withTmpWorkspacePerTest('peaks-init-hooks-decision-');

beforeEach(() => {
  control.hookStatus = { installed: false };
  control.hookStatusError = null;
  control.applyError = null;
  control.applyCalls = 0;
  control.promptAnswer = true;
  control.promptCalls = 0;
  setStdinTty(false);
  stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});

afterEach(() => {
  restoreStdinTty();
  vi.restoreAllMocks();
});

function resolve(
  projectRoot: string,
  options: {
    jsonMode?: boolean;
    explicitMode?: 'ask' | 'auto' | 'skip';
  } = {}
): ReturnType<typeof resolveFirstTimeHooksInstall> {
  return resolveFirstTimeHooksInstall({
    projectRoot,
    jsonMode: options.jsonMode ?? false,
    ...(options.explicitMode === undefined ? {} : { explicitMode: options.explicitMode })
  });
}

describe('Scenario: behavior — existing sticky markers', () => {
  it('when the marker says installed and hooks are present, should honour the marker scope', async () => {
    // given: a global-scope installed marker and installed hooks
    // when: the decision resolves
    // then: the marker is honoured with its recorded scope and nothing is installed
    const root = ws().path;
    writeRawMarker(root, {
      version: 1,
      decision: 'installed',
      decidedAt: '2026-01-01T00:00:00.000Z',
      scope: 'global'
    });
    control.hookStatus = { installed: true };
    const outcome = await resolve(root, { jsonMode: true });
    expect(outcome).toEqual({ decision: 'installed', action: 'marker-honored', scope: 'global' });
    expect(control.applyCalls).toBe(0);
  });

  it('when the marker says installed but hooks are missing, should reinstall them', async () => {
    // given: an installed marker with hooks missing and a successful install
    // when: the decision resolves
    // then: the hooks are reinstalled and the reason names the marker
    const root = ws().path;
    writeRawMarker(root, {
      version: 1,
      decision: 'installed',
      decidedAt: '2026-01-01T00:00:00.000Z',
      scope: 'project'
    });
    control.hookStatus = { installed: false };
    const outcome = await resolve(root, { jsonMode: true });
    expect(outcome).toEqual({
      decision: 'installed',
      action: 'reinstalled',
      scope: 'project',
      reason: 'marker-said-installed-hooks-missing'
    });
    expect(control.applyCalls).toBe(1);
  });

  it('when reinstalling after a marker fails, should keep the marker with the failure reason', async () => {
    // given: an installed marker with hooks missing and a failing install
    // when: the decision resolves
    // then: the marker decision is honoured and the reason carries the error
    const root = ws().path;
    writeRawMarker(root, {
      version: 1,
      decision: 'installed',
      decidedAt: '2026-01-01T00:00:00.000Z',
      scope: 'project'
    });
    control.hookStatus = { installed: false };
    control.applyError = new Error('install damaged');
    const outcome = await resolve(root, { jsonMode: true });
    expect(outcome).toEqual({
      decision: 'installed',
      action: 'marker-honored',
      scope: 'project',
      reason: 'reinstall-failed: install damaged'
    });
  });

  it('when the marker says skipped, should honour it without installing', async () => {
    // given: a skipped marker and missing hooks
    // when: the decision resolves
    // then: the skip is honoured and no install runs
    const root = ws().path;
    writeRawMarker(root, {
      version: 1,
      decision: 'skipped',
      decidedAt: '2026-01-01T00:00:00.000Z',
      scope: 'project'
    });
    const outcome = await resolve(root, { jsonMode: true });
    expect(outcome).toEqual({
      decision: 'skipped',
      action: 'marker-honored',
      scope: 'project'
    });
    expect(control.applyCalls).toBe(0);
  });
});

describe('Scenario: behavior — first decision without a marker', () => {
  it('when hooks are already installed, should record already-installed', async () => {
    // given: no marker and hooks already present
    // when: the decision resolves
    // then: an installed marker is written and no install runs
    const root = ws().path;
    control.hookStatus = { installed: true };
    const outcome = await resolve(root, { jsonMode: true });
    expect(outcome).toEqual({
      decision: 'installed',
      action: 'already-installed',
      scope: 'project'
    });
    expect(control.applyCalls).toBe(0);
    expect(readDecisionMarker(root)?.decision).toBe('installed');
  });

  it('when --install-hooks=skip, should write a skipped marker without installing', async () => {
    // given: no marker and explicit skip mode
    // when: the decision resolves
    // then: a skipped marker is recorded with the explicit-skip reason
    const root = ws().path;
    const outcome = await resolve(root, { explicitMode: 'skip', jsonMode: true });
    expect(outcome).toEqual({
      decision: 'skipped',
      action: 'first-decision',
      scope: 'project',
      reason: 'explicit-skip'
    });
    expect(storedDecision(root)).toBe('skipped');
    expect(control.applyCalls).toBe(0);
  });

  it('when --install-hooks=auto succeeds, should install and record explicit-auto', async () => {
    // given: no marker and explicit auto mode
    // when: the decision resolves
    // then: hooks are installed and the marker is installed
    const root = ws().path;
    const outcome = await resolve(root, { explicitMode: 'auto', jsonMode: false });
    expect(outcome).toEqual({
      decision: 'installed',
      action: 'first-decision',
      scope: 'project',
      reason: 'explicit-auto'
    });
    expect(control.applyCalls).toBe(1);
    expect(storedDecision(root)).toBe('installed');
  });

  it('when auto install fails, should still record installed with the failure reason', async () => {
    // given: no marker, explicit auto and a failing install
    // when: the decision resolves
    // then: the marker is still written and the reason carries the error
    const root = ws().path;
    control.applyError = new Error('settings locked');
    const outcome = await resolve(root, { explicitMode: 'auto', jsonMode: true });
    expect(outcome).toEqual({
      decision: 'installed',
      action: 'first-decision',
      scope: 'project',
      reason: 'install-failed: settings locked'
    });
    expect(storedDecision(root)).toBe('installed');
  });

  it('when JSON mode has no explicit flag, should auto-install with json-mode reason', async () => {
    // given: no marker and jsonMode true without explicitMode
    // when: the decision resolves
    // then: hooks are auto-installed with the json-mode reason
    const root = ws().path;
    const outcome = await resolve(root, { jsonMode: true });
    expect(outcome).toEqual({
      decision: 'installed',
      action: 'first-decision',
      scope: 'project',
      reason: 'json-mode'
    });
    expect(control.applyCalls).toBe(1);
  });

  it('when explicit ask runs in JSON mode, should auto-install without prompting', async () => {
    // given: no marker, explicit ask and jsonMode true
    // when: the decision resolves
    // then: the JSON-mode override auto-installs and never prompts
    const root = ws().path;
    const outcome = await resolve(root, { explicitMode: 'ask', jsonMode: true });
    expect(outcome.reason).toBe('json-mode');
    expect(outcome.action).toBe('first-decision');
    expect(control.promptCalls).toBe(0);
    expect(control.applyCalls).toBe(1);
  });

  it('when stdin is not a TTY, should auto-install with the non-tty-default reason', async () => {
    // given: no marker, jsonMode false and a non-TTY stdin
    // when: the decision resolves
    // then: auto-install runs with the non-tty-default reason
    const root = ws().path;
    setStdinTty(false);
    const outcome = await resolve(root, { jsonMode: false });
    expect(outcome).toEqual({
      decision: 'installed',
      action: 'first-decision',
      scope: 'project',
      reason: 'non-tty-default'
    });
    expect(control.applyCalls).toBe(1);
  });

  it('when reading hook status throws, should treat hooks as missing and continue', async () => {
    // given: readHookStatus throwing and explicit skip mode
    // when: the decision resolves
    // then: the throw is treated as not-installed and skip still applies
    const root = ws().path;
    control.hookStatusError = new Error('symlink rejected');
    const outcome = await resolve(root, { explicitMode: 'skip', jsonMode: true });
    expect(outcome.decision).toBe('skipped');
    expect(outcome.reason).toBe('explicit-skip');
  });
});

describe('Scenario: a11y — TTY prompt answers', () => {
  it('when the TTY user answers yes, should install and record user-answered-yes', async () => {
    // given: a TTY prompt with answer yes and a successful install
    // when: the decision resolves
    // then: the prompt text is written, hooks installed and the marker recorded
    const root = ws().path;
    setStdinTty(true);
    control.promptAnswer = true;
    const outcome = await resolve(root, { jsonMode: false });
    expect(outcome).toEqual({
      decision: 'installed',
      action: 'first-decision',
      scope: 'project',
      reason: 'user-answered-yes'
    });
    expect(control.promptCalls).toBe(1);
    expect(control.applyCalls).toBe(1);
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('Install now?'));
    expect(storedDecision(root)).toBe('installed');
  });

  it('when the TTY user answers no, should record skipped without installing', async () => {
    // given: a TTY prompt with answer no
    // when: the decision resolves
    // then: a skipped marker is written with the user-answered-no reason
    const root = ws().path;
    setStdinTty(true);
    control.promptAnswer = false;
    const outcome = await resolve(root, { jsonMode: false });
    expect(outcome).toEqual({
      decision: 'skipped',
      action: 'first-decision',
      scope: 'project',
      reason: 'user-answered-no'
    });
    expect(control.applyCalls).toBe(0);
    expect(storedDecision(root)).toBe('skipped');
  });

  it('when the TTY prompt is aborted, should record skipped with tty-prompt-aborted', async () => {
    // given: a TTY prompt whose answer resolves null
    // when: the decision resolves
    // then: a skipped marker is written with the aborted reason
    const root = ws().path;
    setStdinTty(true);
    control.promptAnswer = null;
    const outcome = await resolve(root, { jsonMode: false });
    expect(outcome).toEqual({
      decision: 'skipped',
      action: 'first-decision',
      scope: 'project',
      reason: 'tty-prompt-aborted'
    });
    expect(storedDecision(root)).toBe('skipped');
  });

  it('when the TTY user answers yes but install fails, should record install-failed', async () => {
    // given: a TTY prompt with answer yes and a failing install
    // when: the decision resolves
    // then: the marker still says installed and the reason carries the error
    const root = ws().path;
    setStdinTty(true);
    control.promptAnswer = true;
    control.applyError = new Error('prompt install failed');
    const outcome = await resolve(root, { jsonMode: false });
    expect(outcome).toEqual({
      decision: 'installed',
      action: 'first-decision',
      scope: 'project',
      reason: 'install-failed: prompt install failed'
    });
    expect(storedDecision(root)).toBe('installed');
  });
});
