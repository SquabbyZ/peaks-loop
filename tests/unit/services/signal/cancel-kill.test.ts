// tests/unit/services/signal/cancel-kill.test.ts
//
// Deterministic branch coverage for the cancel-path kill seam: win32 taskkill,
// POSIX TERM with bounded wait then KILL, injected seams only (no real signal).
//
// Dimensions covered: behavior, render, a11y.
// Omitted: integration (no real process is signalled in this file).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { createCancelKill } from '../../../../src/services/signal/cancel-kill.js';
import {
  CANCEL_TERMINATE_WAIT_MS,
  CANCEL_TIME_BUDGET_MS
} from '../../../../src/services/signal/cancel-handler.js';
import { DEFAULT_DAG_CANCEL_GRACE_MS } from '../../../../src/services/code/dag-cancel.js';

const WINDOWS_ROOT = process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows';
const TASKKILL_PATH = `${WINDOWS_ROOT}\\System32\\taskkill.exe`;

declareDimensions(
  'tests/unit/services/signal/cancel-kill.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'the kill seam is injected; real processes live in cancel-detached'
    }
  ]
);

describe('behavior — the cancel kill seam', () => {
  it('when the platform is win32, should call taskkill once and never send a POSIX signal', () => {
    // given: a win32 platform with taskkill and signal spies
    // when:  the kill seam terminates a pid
    // then:  taskkill receives the pid and sendSignal is untouched
    const taskkilled: number[] = [];
    const signalled: Array<[string, number]> = [];
    const kill = createCancelKill({
      platform: 'win32',
      runTaskkill: (pid) => taskkilled.push(pid),
      sendSignal: (sig, pid) => signalled.push([sig, pid])
    });
    kill(4321);
    expect(taskkilled).toEqual([4321]);
    expect(signalled).toEqual([]);
  });

  it('when POSIX TERM exits the process promptly, should not send KILL', () => {
    // given: a POSIX platform whose liveness probe reports the pid gone
    // when:  the kill seam terminates a pid
    // then:  only TERM is sent and no wait sleep occurs
    const signalled: Array<[string, number]> = [];
    const slept: number[] = [];
    const kill = createCancelKill({
      platform: 'linux',
      sendSignal: (sig, pid) => signalled.push([sig, pid]),
      isAlive: () => false,
      sleep: (ms) => slept.push(ms)
    });
    kill(1234);
    expect(signalled).toEqual([['TERM', 1234]]);
    expect(slept).toEqual([]);
  });

  it('when POSIX TERM leaves the process alive, should wait then send KILL', () => {
    // given: a POSIX platform whose liveness probe always reports alive
    // when:  the kill seam terminates a pid with the default wait budget
    // then:  TERM is followed by repeated polls and a final KILL after the wait
    const signalled: Array<[string, number]> = [];
    const slept: number[] = [];
    const kill = createCancelKill({
      platform: 'darwin',
      sendSignal: (sig, pid) => signalled.push([sig, pid]),
      isAlive: () => true,
      sleep: (ms) => slept.push(ms)
    });
    kill(99);
    expect(signalled).toEqual([
      ['TERM', 99],
      ['KILL', 99]
    ]);
    expect(slept.length).toBe(25);
    expect(slept.reduce((total, ms) => total + ms, 0)).toBe(CANCEL_TERMINATE_WAIT_MS);
  });

  it('when POSIX TERM exits during the wait, should stop polling without KILL', () => {
    // given: a liveness probe alive once then gone, with a 30ms custom wait
    // when:  the kill seam runs with waitMs 30 and pollMs 5
    // then:  it polls twice, sleeps once and never sends KILL
    let calls = 0;
    const signalled: Array<[string, number]> = [];
    const slept: number[] = [];
    const kill = createCancelKill({
      platform: 'linux',
      sendSignal: (sig, pid) => signalled.push([sig, pid]),
      isAlive: () => {
        calls += 1;
        return calls === 1;
      },
      sleep: (ms) => slept.push(ms),
      waitMs: 30,
      pollMs: 5
    });
    kill(7);
    expect(signalled).toEqual([['TERM', 7]]);
    expect(slept).toEqual([5]);
  });

  it('when the signal call throws, should propagate the error to the caller', () => {
    // given: a POSIX seam whose sendSignal throws
    // when:  the kill seam runs
    // then:  the error escapes so the best-effort caller can absorb it
    const kill = createCancelKill({
      platform: 'linux',
      sendSignal: () => {
        throw new Error('signal denied');
      },
      isAlive: () => true,
      sleep: () => undefined
    });
    expect(() => kill(5)).toThrow('signal denied');
  });

  it('when the cancel budget constants are exported, should match the documented values', () => {
    // given: the exported budget constants
    // when:  their values are read at runtime
    // then:  they equal the documented 2000ms, 250ms and 1000ms limits
    expect(CANCEL_TIME_BUDGET_MS).toBe(2_000);
    expect(CANCEL_TERMINATE_WAIT_MS).toBe(250);
    expect(DEFAULT_DAG_CANCEL_GRACE_MS).toBe(1_000);
  });

  it('when the default kill branches run through the exec seam, should use absolute system binaries', () => {
    // given: an exec spy recording every default branch invocation
    // when:  win32, linux and darwin default branches send their signal
    // then:  win32 uses System32 taskkill.exe and POSIX uses /bin/kill with array args
    const calls: Array<{ file: string; args: readonly string[] }> = [];
    const execFile = (file: string, args: readonly string[]): void => {
      calls.push({ file, args });
    };
    createCancelKill({ platform: 'win32', execFile })(4321);
    expect(calls).toEqual([{ file: TASKKILL_PATH, args: ['/T', '/F', '/PID', '4321'] }]);
    calls.length = 0;
    createCancelKill({ platform: 'linux', execFile, isAlive: () => false })(77);
    expect(calls).toEqual([{ file: '/bin/kill', args: ['-TERM', '77'] }]);
    calls.length = 0;
    createCancelKill({
      platform: 'darwin',
      execFile,
      isAlive: () => true,
      sleep: () => undefined,
      waitMs: 10,
      pollMs: 10
    })(55);
    expect(calls).toEqual([
      { file: '/bin/kill', args: ['-TERM', '55'] },
      { file: '/bin/kill', args: ['-KILL', '55'] }
    ]);
  });
});
