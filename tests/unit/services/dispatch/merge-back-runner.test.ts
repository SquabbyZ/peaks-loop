// tests/unit/services/dispatch/merge-back-runner.test.ts
//
// Behavior, filesystem-integration and render coverage for `runMergeBack`:
// reading service registrations, killing them before the merge, planning the
// merge command, succeeding on the first or second attempt, and the conflict
// replay loop (replay-still-conflict, replay-exhausted, merged-on-retry).
// The git subprocess and service shutdown are mocked at their boundaries; the
// registrations file is exercised for real inside temp roots under os.tmpdir().
//
// Dimensions covered: behavior, integration, render.
// Omitted:
//   - a11y: no human-facing CLI output; the replay prompt is an internal
//     structured envelope handed back to the dispatcher

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const execFileSyncMock = vi.hoisted(() => vi.fn());
const killMock = vi.hoisted(() => vi.fn());
const postMergeHook = vi.hoisted(() => ({
  override: null as null | (() => unknown)
}));

vi.mock('node:child_process', () => ({ execFileSync: execFileSyncMock }));
vi.mock('../../../../src/services/dispatch/service-shutdown.js', () => ({
  killRegisteredServices: killMock
}));
vi.mock('../../../../src/services/dispatch/post-merge.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/dispatch/post-merge.js')>();
  return {
    ...actual,
    planMergeBack: (input: Parameters<typeof actual.planMergeBack>[0]) => {
      if (postMergeHook.override !== null) {
        return postMergeHook.override() as ReturnType<typeof actual.planMergeBack>;
      }
      return actual.planMergeBack(input);
    }
  };
});

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { ConflictReplayOutput } from '../../../../src/services/dispatch/conflict-replay.js';
import {
  runMergeBack,
  type RunMergeBackInput
} from '../../../../src/services/dispatch/merge-back-runner.js';
import type {
  ServiceKillResult,
  ServiceRegistration
} from '../../../../src/services/dispatch/service-shutdown.js';

declareDimensions(
  'tests/unit/services/dispatch/merge-back-runner.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason:
        'no human-facing CLI output; the replay prompt is an internal envelope handed to the dispatcher'
    }
  ]
);

const roots: string[] = [];
let prevPrompt: string | undefined;

beforeEach(() => {
  prevPrompt = process.env.PEAKS_DISPATCH_PROMPT;
  execFileSyncMock.mockReset();
  killMock.mockReset();
  killMock.mockReturnValue([]);
  postMergeHook.override = null;
});

afterEach(() => {
  if (prevPrompt === undefined) delete process.env.PEAKS_DISPATCH_PROMPT;
  else process.env.PEAKS_DISPATCH_PROMPT = prevPrompt;
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-merge-back-'));
  roots.push(root);
  return root;
}

function registrationsPath(root: string, sessionId = 'sid-1', dispatchId = 'd-1'): string {
  return join(
    root,
    '.peaks',
    '_runtime',
    sessionId,
    'dispatch',
    dispatchId,
    'service-registrations.json'
  );
}

function writeRegistrations(root: string, raw: string): void {
  const file = registrationsPath(root);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, raw, 'utf8');
}

function makeInput(root: string, over: Partial<RunMergeBackInput> = {}): RunMergeBackInput {
  return {
    projectRoot: root,
    sessionId: 'sid-1',
    dispatchId: 'd-1',
    callerBranch: 'main',
    agentBranch: 'feat/agent',
    onConflict: async () => ({ ok: false }),
    ...over
  };
}

describe('behavior — registration reading, noop and missing plans', () => {
  it('when the registrations file is absent, should pass an empty list to the kill helper and return noop for identical branches', async () => {
    // given: an empty temp root and identical caller/agent branches
    // when: runMergeBack runs
    // then: the kill helper sees no registrations and the result is a one-attempt noop
    const root = makeRoot();
    const kills: ServiceKillResult[] = [
      { pid: 7, name: 'vite', skipped: true, reason: 'not-running' }
    ];
    killMock.mockReturnValue(kills);

    const result = await runMergeBack(makeInput(root, { agentBranch: 'main' }));

    expect(killMock).toHaveBeenCalledWith({ registrations: [] });
    expect(execFileSyncMock).not.toHaveBeenCalled();
    expect(result).toEqual({ kind: 'noop', attempts: 1, serviceKills: kills });
  });

  it('when the registrations file is valid JSON, should pass parsed registrations and report missing for an empty agent branch', async () => {
    // given: a registrations file holding two services and an empty agent branch
    // when: runMergeBack runs
    // then: the parsed registrations reach the kill helper and the plan reports missing
    const root = makeRoot();
    const regs: ServiceRegistration[] = [
      { pid: 101, name: 'vite', url: 'http://localhost:5173' },
      { pid: 102, name: 'api' }
    ];
    writeRegistrations(root, JSON.stringify(regs));
    const kills: ServiceKillResult[] = [
      { pid: 101, name: 'vite', skipped: false, signal: 'taskkill' },
      { pid: 102, name: 'api', skipped: false, signal: 'taskkill' }
    ];
    killMock.mockReturnValue(kills);

    const result = await runMergeBack(makeInput(root, { agentBranch: '' }));

    expect(killMock).toHaveBeenCalledWith({ registrations: regs });
    expect(execFileSyncMock).not.toHaveBeenCalled();
    expect(result).toEqual({ kind: 'replay-exhausted', attempts: 1, serviceKills: kills });
  });

  it('when the registrations file contains malformed JSON, should pass an empty registration list to the kill helper', async () => {
    // given: a registrations file with invalid JSON and an empty agent branch
    // when: runMergeBack runs
    // then: parsing fails silently and the kill helper receives no registrations
    const root = makeRoot();
    writeRegistrations(root, '{not valid json');

    const result = await runMergeBack(makeInput(root, { agentBranch: '' }));

    expect(killMock).toHaveBeenCalledWith({ registrations: [] });
    expect(result).toMatchObject({ kind: 'replay-exhausted', attempts: 1 });
  });
});

describe('integration — merge subprocess success paths', () => {
  it('when the caller is main and git succeeds, should run checkout then the fast-forward merge and report merged', async () => {
    // given: a temp root, main caller branch and a git stub that succeeds
    // when: runMergeBack runs
    // then: exactly checkout and the ff-only merge are invoked and the result is merged
    const root = makeRoot();
    const kills: ServiceKillResult[] = [];
    killMock.mockReturnValue(kills);
    execFileSyncMock.mockImplementation((_cmd: string, args: ReadonlyArray<string>) => {
      if (args[0] === 'checkout' || args[0] === 'merge') return '';
      throw new Error(`unexpected git args: ${args.join(' ')}`);
    });

    const result = await runMergeBack(makeInput(root));

    expect(execFileSyncMock).toHaveBeenNthCalledWith(1, 'git', ['checkout', 'main'], {
      cwd: root,
      stdio: 'ignore',
      windowsHide: true
    });
    expect(execFileSyncMock).toHaveBeenNthCalledWith(
      2,
      'git',
      ['merge', '--ff-only', 'feat/agent'],
      {
        cwd: root,
        stdio: 'ignore',
        windowsHide: true
      }
    );
    expect(result.kind).toBe('merged');
    expect(result.attempts).toBe(1);
    expect(result.serviceKills).toEqual(kills);
  });

  it('when the caller is a feature branch and git succeeds, should use the no-ff merge command and report merged', async () => {
    // given: a feature-branch caller and a git stub that succeeds
    // when: runMergeBack runs
    // then: the merge command carries --no-ff and the result is merged on the first attempt
    const root = makeRoot();
    execFileSyncMock.mockImplementation(() => '');

    const result = await runMergeBack(
      makeInput(root, { callerBranch: 'feat/caller', agentBranch: 'feat/agent' })
    );

    expect(execFileSyncMock).toHaveBeenNthCalledWith(1, 'git', ['checkout', 'feat/caller'], {
      cwd: root,
      stdio: 'ignore',
      windowsHide: true
    });
    expect(execFileSyncMock).toHaveBeenNthCalledWith(2, 'git', ['merge', '--no-ff', 'feat/agent'], {
      cwd: root,
      stdio: 'ignore',
      windowsHide: true
    });
    expect(result).toMatchObject({ kind: 'merged', attempts: 1 });
  });
});

describe('behavior — conflict replay loops and failure classification', () => {
  it('when the merge conflicts and replay is refused, should return replay-still-conflict with the collected replay envelope', async () => {
    // given: a failing merge, a captured conflict diff and an onConflict that refuses
    // when: runMergeBack runs one attempt
    // then: the replay prompt carries branch, prompt, transcript fallback and diff, and the result is replay-still-conflict
    const root = makeRoot();
    process.env.PEAKS_DISPATCH_PROMPT = 'original prompt text';
    const kills: ServiceKillResult[] = [
      { pid: 11, name: 'vite', skipped: true, reason: 'not-running' }
    ];
    killMock.mockReturnValue(kills);
    const replays: ConflictReplayOutput[] = [];
    const onConflict = vi.fn(async (replay: ConflictReplayOutput) => {
      replays.push(replay);
      return { ok: false };
    });
    execFileSyncMock.mockImplementation((_cmd: string, args: ReadonlyArray<string>) => {
      if (args[0] === 'checkout') return '';
      if (args[0] === 'diff') return '<<<<<<< conflict diff';
      if (args[0] === 'merge' && args[1] === '--abort') throw new Error('abort failed');
      if (args[0] === 'merge' && args[1] === '--no-edit') throw new Error('transcript failed');
      if (args[0] === 'merge') throw new Error('merge conflict');
      throw new Error(`unexpected git args: ${args.join(' ')}`);
    });

    const result = await runMergeBack(makeInput(root, { onConflict }));

    expect(result).toEqual({ kind: 'replay-still-conflict', attempts: 1, serviceKills: kills });
    expect(onConflict).toHaveBeenCalledTimes(1);
    expect(replays).toHaveLength(1);
    const replay = replays[0];
    expect(replay).toBeDefined();
    expect(replay?.prompt).toContain('callerBranch: main');
    expect(replay?.prompt).toContain('original prompt text');
    expect(replay?.prompt).toContain('<<<<<<< conflict diff');
    expect(replay?.prompt).toContain('git merge --no-edit --no-ff feat/agent');
    expect(replay?.instructions).toHaveLength(3);
    expect(execFileSyncMock).toHaveBeenLastCalledWith('git', ['merge', '--abort'], {
      cwd: root,
      stdio: 'ignore',
      windowsHide: true
    });
  });

  it('when both attempts fail and every replay is accepted, should exhaust the loop and return replay-exhausted at attempt two', async () => {
    // given: two consecutive merge failures with a successful transcript read and an empty prompt env
    // when: runMergeBack runs
    // then: the loop ends after two attempts and reports replay-exhausted
    const root = makeRoot();
    delete process.env.PEAKS_DISPATCH_PROMPT;
    const replays: ConflictReplayOutput[] = [];
    const onConflict = vi.fn(async (replay: ConflictReplayOutput) => {
      replays.push(replay);
      return { ok: true };
    });
    execFileSyncMock.mockImplementation((_cmd: string, args: ReadonlyArray<string>) => {
      if (args[0] === 'checkout') return '';
      if (args[0] === 'diff') throw new Error('no diff');
      if (args[0] === 'merge' && args[1] === '--no-edit') return 'merge transcript line 1\nline 2';
      if (args[0] === 'merge' && args[1] === '--abort') return '';
      if (args[0] === 'merge') throw new Error('merge conflict');
      throw new Error(`unexpected git args: ${args.join(' ')}`);
    });

    const result = await runMergeBack(makeInput(root, { onConflict }));

    expect(result.kind).toBe('replay-exhausted');
    expect(result.attempts).toBe(2);
    expect(onConflict).toHaveBeenCalledTimes(2);
    expect(replays).toHaveLength(2);
    expect(replays[0]?.prompt).toContain('  merge transcript line 1');
    expect(replays[0]?.prompt).toContain('### Conflict diff\n```diff\n\n```');
    const abortCalls = execFileSyncMock.mock.calls.filter((call) => call[1]?.[1] === '--abort');
    expect(abortCalls).toHaveLength(2);
  });

  it('when both attempts fail and the second replay is refused, should return replay-exhausted via conflictResult at attempt two', async () => {
    // given: two merge failures where the first replay is accepted and the second is refused
    // when: runMergeBack runs
    // then: the second refusal is classified as replay-exhausted with attempts set to two
    const root = makeRoot();
    let replayCalls = 0;
    const onConflict = vi.fn(async () => {
      replayCalls += 1;
      return { ok: replayCalls === 1 };
    });
    execFileSyncMock.mockImplementation((_cmd: string, args: ReadonlyArray<string>) => {
      if (args[0] === 'checkout') return '';
      if (args[0] === 'diff') return 'diff body';
      if (args[0] === 'merge' && args[1] === '--abort') return '';
      if (args[0] === 'merge' && args[1] === '--no-edit') throw new Error('transcript failed');
      if (args[0] === 'merge') throw new Error('merge conflict');
      throw new Error(`unexpected git args: ${args.join(' ')}`);
    });

    const result = await runMergeBack(makeInput(root, { onConflict }));

    expect(result).toMatchObject({ kind: 'replay-exhausted', attempts: 2 });
    expect(onConflict).toHaveBeenCalledTimes(2);
  });

  it('when the first attempt conflicts but the second merge succeeds, should report merged at attempt two', async () => {
    // given: a merge stub that fails the first planned merge and succeeds the second
    // when: runMergeBack retries after an accepted replay
    // then: the result is merged with attempts two
    const root = makeRoot();
    let planMerges = 0;
    const onConflict = vi.fn(async () => ({ ok: true }));
    execFileSyncMock.mockImplementation((_cmd: string, args: ReadonlyArray<string>) => {
      if (args[0] === 'checkout') return '';
      if (args[0] === 'merge' && (args[1] === '--ff-only' || args[1] === '--no-ff')) {
        planMerges += 1;
        if (planMerges === 1) throw new Error('merge conflict');
        return '';
      }
      if (args[0] === 'merge' && args[1] === '--no-edit') return 'transcript';
      if (args[0] === 'diff') return 'diff';
      if (args[0] === 'merge' && args[1] === '--abort') return '';
      throw new Error(`unexpected git args: ${args.join(' ')}`);
    });

    const result = await runMergeBack(makeInput(root, { onConflict }));

    expect(result).toMatchObject({ kind: 'merged', attempts: 2 });
    expect(planMerges).toBe(2);
    expect(onConflict).toHaveBeenCalledTimes(1);
    const checkoutCalls = execFileSyncMock.mock.calls.filter((call) => call[1]?.[0] === 'checkout');
    expect(checkoutCalls).toHaveLength(2);
  });

  it('when the merge plan reports conflict and replay is refused, should return replay-still-conflict without spawning checkout or merge', async () => {
    // given: planMergeBack forced to return conflict and an onConflict that refuses
    // when: runMergeBack runs
    // then: only the conflict diff is captured and the first refusal yields replay-still-conflict
    const root = makeRoot();
    postMergeHook.override = () => ({ kind: 'conflict', conflictingFiles: ['src/a.ts'] });
    const replays: ConflictReplayOutput[] = [];
    const onConflict = vi.fn(async (replay: ConflictReplayOutput) => {
      replays.push(replay);
      return { ok: false };
    });
    execFileSyncMock.mockImplementation((_cmd: string, args: ReadonlyArray<string>) => {
      if (args[0] === 'diff') return 'diff body';
      throw new Error(`unexpected git args: ${args.join(' ')}`);
    });

    const result = await runMergeBack(makeInput(root, { onConflict }));

    expect(result).toEqual({ kind: 'replay-still-conflict', attempts: 1, serviceKills: [] });
    expect(execFileSyncMock).toHaveBeenCalledTimes(1);
    expect(execFileSyncMock).toHaveBeenCalledWith('git', ['diff', '--merge', '--no-color'], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true
    });
    expect(onConflict).toHaveBeenCalledTimes(1);
    expect(replays[0]?.prompt).toContain('### Prior merge transcript\n\n### Conflict diff');
  });

  it('when the merge plan keeps reporting conflict and every replay is accepted, should exhaust the loop at attempt two', async () => {
    // given: planMergeBack forced to return conflict and an onConflict that always accepts
    // when: runMergeBack loops twice
    // then: it returns replay-exhausted with attempts two and captures a diff per attempt
    const root = makeRoot();
    postMergeHook.override = () => ({ kind: 'conflict', conflictingFiles: ['src/a.ts'] });
    const onConflict = vi.fn(async () => ({ ok: true }));
    execFileSyncMock.mockImplementation((_cmd: string, args: ReadonlyArray<string>) => {
      if (args[0] === 'diff') return 'diff body';
      throw new Error(`unexpected git args: ${args.join(' ')}`);
    });

    const result = await runMergeBack(makeInput(root, { onConflict }));

    expect(result).toMatchObject({ kind: 'replay-exhausted', attempts: 2 });
    expect(onConflict).toHaveBeenCalledTimes(2);
    expect(execFileSyncMock).toHaveBeenCalledTimes(2);
  });
});

describe('render — merge-back result record shape', () => {
  it('when a merge succeeds, should return exactly kind, attempts and serviceKills', async () => {
    // given: a successful git stub and a temp root
    // when: runMergeBack runs
    // then: the result object has exactly the three documented keys
    const root = makeRoot();
    execFileSyncMock.mockReturnValue('');

    const result = await runMergeBack(makeInput(root));

    expect(Object.keys(result).sort()).toEqual(['attempts', 'kind', 'serviceKills']);
    expect(result.kind).toBe('merged');
  });
});
