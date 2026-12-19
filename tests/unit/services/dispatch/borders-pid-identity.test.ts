// tests/unit/services/dispatch/borders-pid-identity.test.ts
//
// Cross-platform, fail-closed PID identity verification before a detached child
// is signalled: platform branches and command execution are injected, so no
// test depends on a real vendor process or a host platform command.
//
// Dimensions covered: behavior (probe results), integration (terminate path +
// tmp pid file with injected kill).
// Omitted: render (structured booleans / objects), a11y (no user-visible text).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import {
  PID_IDENTITY_TIMEOUT_MS,
  verifyPidIdentity,
  type IdentityCommandRunner
} from '../../../../src/services/dispatch/borders-pid-identity.js';
import { terminateDetachedChild } from '../../../../src/services/dispatch/borders-stop-side-effects.js';

declareDimensions(
  'tests/unit/services/dispatch/borders-pid-identity.test.ts',
  ['behavior', 'integration'],
  [
    {
      dim: 'render',
      reason: 'the probe returns a boolean and the terminator returns structured data'
    },
    { dim: 'a11y', reason: 'no user-visible text or exit code' }
  ]
);

const SID = 'sid-pid-identity';
const WINDOWS_ROOT = process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows';
const POWERSHELL_PATH = `${WINDOWS_ROOT}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
const TASKLIST_PATH = `${WINDOWS_ROOT}\\System32\\tasklist.exe`;
const TASKKILL_PATH = `${WINDOWS_ROOT}\\System32\\taskkill.exe`;
const DARWIN_PS_PATH = '/bin/ps';

let ws: TmpWorkspace;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-pid-identity-');
});

afterEach(() => {
  cleanupTmpWorkspace();
});

interface RecordedCommand {
  readonly file: string;
  readonly args: readonly string[];
  readonly options: { readonly timeout: number; readonly windowsHide: boolean };
}

function recordingRunner(output: string | (() => string)): {
  runner: IdentityCommandRunner;
  calls: RecordedCommand[];
} {
  const calls: RecordedCommand[] = [];
  const runner: IdentityCommandRunner = (file, args, options) => {
    calls.push({ file, args, options });
    return typeof output === 'function' ? output() : output;
  };
  return { runner, calls };
}

describe('Scenario: behavior — linux /proc cmdline branch', () => {
  it('when the cmdline executable matches the vendor, should verify the pid', () => {
    // given: a proc reader returning a vendor executable as the first argv token
    // when:  the identity probe runs for linux
    // then:  it returns true without invoking any platform command
    const { runner, calls } = recordingRunner('');
    const result = verifyPidIdentity(4242, 'claude', {
      platform: 'linux',
      readProcCmdline: () => '/usr/local/bin/claude\0--print\0',
      runCommand: runner
    });
    expect(result).toBe(true);
    expect(calls).toEqual([]);
  });

  it('when the cmdline only mentions the vendor as an argument, should deny the pid', () => {
    // given: proc readers where node runs an inline script mentioning the vendor
    // when:  the identity probe runs for linux
    // then:  neither decoy passes the executable-basename match
    const decoys = [
      'node\0-e\0echo claude\0',
      'node\0-e\0setInterval\0claude\0',
      '/usr/bin/node\0server.js\0claude\0'
    ];
    for (const cmdline of decoys) {
      expect(
        verifyPidIdentity(4242, 'claude', {
          platform: 'linux',
          readProcCmdline: () => cmdline
        })
      ).toBe(false);
    }
  });

  it('when the cmdline does not match or cannot be read, should deny the pid', () => {
    // given: a mismatching proc reader and a throwing proc reader
    // when:  the identity probe runs for linux on each
    // then:  both fail closed with false
    const mismatch = verifyPidIdentity(4242, 'claude', {
      platform: 'linux',
      readProcCmdline: () => 'node\0server.js\0'
    });
    const unreadable = verifyPidIdentity(4242, 'claude', {
      platform: 'linux',
      readProcCmdline: () => {
        throw new Error('ENOENT');
      }
    });
    expect(mismatch).toBe(false);
    expect(unreadable).toBe(false);
  });
});

describe('Scenario: behavior — darwin ps branch', () => {
  it('when ps reports a matching executable, should verify the pid', () => {
    // given: an injectable command runner returning a vendor executable command
    // when:  the identity probe runs for darwin
    // then:  it calls the absolute ps path with -ww and array args and returns true
    const { runner, calls } = recordingRunner('/usr/local/bin/claude --print');
    const result = verifyPidIdentity(5151, 'Claude', { platform: 'darwin', runCommand: runner });
    expect(result).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      file: DARWIN_PS_PATH,
      args: ['-ww', '-p', '5151', '-o', 'command='],
      options: { timeout: PID_IDENTITY_TIMEOUT_MS, windowsHide: true }
    });
  });

  it('when ps output only mentions the vendor in arguments, should deny the pid', () => {
    // given: a runner returning a node command line with the vendor as an argument
    // when:  the identity probe runs for darwin
    // then:  the executable basename is node, so the pid is denied
    const decoy = verifyPidIdentity(5151, 'claude', {
      platform: 'darwin',
      runCommand: () => 'node -e "echo claude"'
    });
    expect(decoy).toBe(false);
  });

  it('when ps mismatches, fails or times out, should deny the pid', () => {
    // given: runners returning another command and throwing a timeout error
    // when:  the identity probe runs for darwin on each
    // then:  both fail closed with false
    const mismatch = verifyPidIdentity(5151, 'claude', {
      platform: 'darwin',
      runCommand: () => '/usr/bin/node server.js'
    });
    const failed = verifyPidIdentity(5151, 'claude', {
      platform: 'darwin',
      runCommand: () => {
        const error = Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
        throw error;
      }
    });
    expect(mismatch).toBe(false);
    expect(failed).toBe(false);
  });
});

describe('Scenario: behavior — win32 PowerShell and tasklist branches', () => {
  it('when PowerShell reports a matching executable, should verify the pid', () => {
    // given: an injectable command runner returning a quoted vendor executable line
    // when:  the identity probe runs for win32
    // then:  it calls the absolute powershell path with array args and a short timeout
    const { runner, calls } = recordingRunner('"C:\\Program Files\\Claude\\claude.exe" --print');
    const result = verifyPidIdentity(6262, 'claude', { platform: 'win32', runCommand: runner });
    expect(result).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.file).toBe(POWERSHELL_PATH);
    expect(calls[0]?.args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-Command']);
    expect(calls[0]?.args[3]).toContain('Get-CimInstance Win32_Process');
    expect(calls[0]?.args[3]).toContain('ProcessId=6262');
    expect(calls[0]?.args[3]).toContain('CommandLine');
    expect(calls[0]?.options).toEqual({
      timeout: PID_IDENTITY_TIMEOUT_MS,
      windowsHide: true
    });
  });

  it('when PowerShell output only mentions the vendor in arguments, should deny without tasklist', () => {
    // given: a runner returning node running an inline script mentioning claude
    // when:  the identity probe runs for win32
    // then:  the executable basename is node, so it returns false after the primary probe
    const { runner, calls } = recordingRunner('"node.exe" -e "echo claude"');
    const result = verifyPidIdentity(6262, 'claude', { platform: 'win32', runCommand: runner });
    expect(result).toBe(false);
    expect(calls.map((call) => call.file)).toEqual([POWERSHELL_PATH]);
  });

  it('when PowerShell mismatches, should deny without falling back to tasklist', () => {
    // given: a runner returning a non-matching command line
    // when:  the identity probe runs for win32
    // then:  it returns false after the primary probe only
    const { runner, calls } = recordingRunner('"C:\\Windows\\notepad.exe"');
    const result = verifyPidIdentity(6262, 'claude', { platform: 'win32', runCommand: runner });
    expect(result).toBe(false);
    expect(calls.map((call) => call.file)).toEqual([POWERSHELL_PATH]);
  });

  it('when PowerShell fails and tasklist image name matches, should verify via image name', () => {
    // given: a runner that throws for PowerShell and returns a CSV row for tasklist
    // when:  the identity probe runs for win32
    // then:  the fallback tasklist call checks the image name and returns true
    const calls: RecordedCommand[] = [];
    const runner: IdentityCommandRunner = (file, args, options) => {
      calls.push({ file, args, options });
      if (file === POWERSHELL_PATH) throw new Error('powershell unavailable');
      return '"claude.exe","6262","Console","1","10,000 K"';
    };
    const result = verifyPidIdentity(6262, 'claude', { platform: 'win32', runCommand: runner });
    expect(result).toBe(true);
    expect(calls.map((call) => call.file)).toEqual([POWERSHELL_PATH, TASKLIST_PATH]);
    expect(calls[1]?.args).toContain('PID eq 6262');
    expect(calls[1]?.options).toEqual({ timeout: PID_IDENTITY_TIMEOUT_MS, windowsHide: true });
  });

  it('when PowerShell fails and tasklist mismatches or fails, should deny the pid', () => {
    // given: a runner throwing for PowerShell and returning a non-matching row or throwing
    // when:  the identity probe runs for win32 on each
    // then:  both fail closed with false
    const mismatch: IdentityCommandRunner = (file) => {
      if (file === POWERSHELL_PATH) throw new Error('powershell failed');
      return '"node.exe","6262","Console","1","10,000 K"';
    };
    const bothFail: IdentityCommandRunner = () => {
      throw new Error('command failed');
    };
    expect(verifyPidIdentity(6262, 'claude', { platform: 'win32', runCommand: mismatch })).toBe(
      false
    );
    expect(verifyPidIdentity(6262, 'claude', { platform: 'win32', runCommand: bothFail })).toBe(
      false
    );
  });
});

describe('Scenario: behavior — fail-closed input and platform boundaries', () => {
  it('when vendor is missing, blank or outside the allowlist, should deny without probing', () => {
    // given: spies that would record any proc read or command invocation
    // when:  the identity probe runs with undefined, empty, blank and unknown vendor
    // then:  every call returns false and no probe is touched
    let touched = 0;
    const runCommand: IdentityCommandRunner = () => {
      touched += 1;
      return '"claude.exe"';
    };
    const readProcCmdline = (): string => {
      touched += 1;
      return '/usr/local/bin/claude';
    };
    const invalidVendors: Array<string | undefined> = [
      undefined,
      '',
      '   ',
      'notepad',
      'bash',
      'claude-extra'
    ];
    for (const platform of ['linux', 'darwin', 'win32'] as const) {
      for (const vendor of invalidVendors) {
        expect(verifyPidIdentity(4242, vendor, { platform, runCommand, readProcCmdline })).toBe(
          false
        );
      }
    }
    expect(touched).toBe(0);
  });

  it('when pid or platform is invalid, should deny without running any probe', () => {
    // given: a recording command runner and invalid pids / an unknown platform
    // when:  the identity probe runs
    // then:  every call returns false and the runner is not invoked
    const { runner, calls } = recordingRunner('claude');
    for (const pid of [0, -1, 1.5, Number.NaN]) {
      expect(verifyPidIdentity(pid, 'claude', { platform: 'darwin', runCommand: runner })).toBe(
        false
      );
    }
    expect(
      verifyPidIdentity(4242, 'claude', {
        platform: 'sunos' as NodeJS.Platform,
        runCommand: runner
      })
    ).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe('Scenario: integration — terminate path uses fail-closed identity', () => {
  it('when no vendor is supplied to terminateDetachedChild, should skip the kill', () => {
    // given: a detached pid file with no vendor hint and an injected kill spy
    // when:  terminateDetachedChild runs with the default identity check
    // then:  the kill spy is not called and the result reports not terminated
    const dir = join(ws.path, '.peaks', '_runtime', SID, 'detached', 'rid-no-vendor');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'pid'), '4242\n', 'utf8');
    const killed: number[] = [];
    const result = terminateDetachedChild({
      projectRoot: ws.path,
      sessionId: SID,
      requestId: 'rid-no-vendor',
      kill: (pid) => killed.push(pid)
    });
    expect(killed).toEqual([]);
    expect(result).toEqual({ terminated: false, pid: 4242 });
  });

  it('when the default kill branch runs through the exec seam, should use the absolute host binary', () => {
    // given: a detached pid file, injected verifyPid true and an exec spy
    // when:  terminateDetachedChild runs without an injected kill
    // then:  the exec spy receives the absolute kill/taskkill binary for this host
    const dir = join(ws.path, '.peaks', '_runtime', SID, 'detached', 'rid-abs-kill');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'pid'), '4343\n', 'utf8');
    const calls: Array<{ file: string; args: readonly string[] }> = [];
    const result = terminateDetachedChild({
      projectRoot: ws.path,
      sessionId: SID,
      requestId: 'rid-abs-kill',
      verifyPid: () => true,
      execFile: (file, args) => calls.push({ file, args })
    });
    expect(result).toEqual({ terminated: true, pid: 4343 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.file).toBe(process.platform === 'win32' ? TASKKILL_PATH : '/bin/kill');
  });
});
