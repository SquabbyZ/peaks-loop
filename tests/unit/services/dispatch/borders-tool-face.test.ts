// tests/unit/services/dispatch/borders-tool-face.test.ts
//
// Tool-face coverage: the hook refusal gate, the real `peaks hook handle`
// entry, adapter translation, detached record writing, and detached child
// termination with an injected kill.
//
// Dimensions covered: behavior, integration, a11y.
// Omitted: render (structured data and CLI JSON are asserted as behavior).

import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../../_setup/subprocess-timeouts.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import {
  readRecord,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import { handleToolFaceGate } from '../../../../src/services/hooks/tool-face-gate.js';
import { terminateDetachedChild } from '../../../../src/services/dispatch/borders-stop-side-effects.js';
import { FAILURE_EXIT_REF } from '../../../../src/services/dispatch/borders-types.js';
import { ClaudeAdapter } from '../../../../packages/peaks-loop-internal-runtime/src/vendor/claude-adapter.js';
import { CodexAdapter } from '../../../../packages/peaks-loop-internal-runtime/src/vendor/codex-adapter.js';
import { CopilotAdapter } from '../../../../packages/peaks-loop-internal-runtime/src/vendor/copilot-adapter.js';
import { writeDispatchRecord as writeDetachedRecord } from '../../../../packages/peaks-loop-internal-runtime/src/dispatch.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';
import { makeBorders } from './_borders-fixtures.js';

declareDimensions(
  'tests/unit/services/dispatch/borders-tool-face.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the assertions cover structured checks and JSON envelopes' }]
);

const ROOT = resolve(__dirname, '..', '..', '..', '..');
const SID = 'sid-borders-tool-face';
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };
const NOW = (): Date => new Date('2026-12-19T08:00:00.000Z');

let ws: TmpWorkspace;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-borders-toolface-');
});

afterEach(() => {
  cleanupTmpWorkspace();
});

function writeFaceRecord(requestId: string, allowedTools: readonly string[]): string {
  return writeInitialDispatchRecord({
    projectRoot: ws.path,
    sessionId: SID,
    requestId,
    role: 'rd',
    prompt: 'do face work',
    toolCall: TOOL_CALL,
    batchId: 'batch-face',
    now: NOW,
    borders: makeBorders({ allowedTools, source: 'role-registry' })
  }).path;
}

describe('Scenario: behavior — the tool-face gate', () => {
  it('when an out-of-face tool is invoked through the payload path, should deny and trace', () => {
    // given: a record whose face is read only
    // when:  Write is evaluated with the payload record path
    // then:  it is denied and the record carries a tool-face violation trace
    const path = writeFaceRecord('rid-deny', ['read']);
    const payload = { dispatchRecordPath: path, tool_name: 'Write' };
    const result = handleToolFaceGate(ws.path, 'Write', payload, {});
    expect(result.handled).toBe(true);
    if (result.handled) {
      expect(result.decision).toBe('deny');
      expect(result.reason).toContain('tool-face denied: tool "write"');
      expect(result.reason).toContain('[read]');
    }
    const record = readRecord(path);
    expect(record.status).toBe('failed');
    expect(record.outcome).toBe('failed');
    const trace = record.borderViolations?.[0];
    expect(trace).toMatchObject({
      kind: 'tool-face',
      role: 'rd',
      limit: ['read'],
      observed: 'write',
      recordPath: path,
      evidence: 'tool:Write',
      failureExit: FAILURE_EXIT_REF
    });
    expect(typeof trace?.at).toBe('string');
    expect(trace?.at.length).toBeGreaterThan(0);
  });

  it('when an in-face tool is invoked through the env path, should pass through', () => {
    // given: a record whose face is read and the env naming that record
    // when:  Read is evaluated
    // then:  the gate does not handle it and the record stays unstopped
    const path = writeFaceRecord('rid-allow', ['read']);
    const result = handleToolFaceGate(ws.path, 'Read', null, {
      PEAKS_DISPATCH_RECORD: path
    });
    expect(result.handled).toBe(false);
    const record = readRecord(path);
    expect(record.status).toBe('queued');
    expect(record.borderViolations).toBeUndefined();
  });

  it('when there is no record context, should pass through as before', () => {
    // given: no env or payload record path
    // when:  the gate runs for Write
    // then:  it returns not-handled and does not deny
    const noContext = handleToolFaceGate(ws.path, 'Write', {}, {});
    expect(noContext.handled).toBe(false);
  });

  it('when a supplied record path is unsafe, should fail closed with a deny', () => {
    // given: a payload naming a path outside the project's sub-agent tree
    // when:  the gate runs
    // then:  it denies instead of passing the tool through
    const unsafe = handleToolFaceGate(ws.path, 'Write', { dispatch_record: '/etc/passwd' }, {});
    expect(unsafe.handled).toBe(true);
    if (unsafe.handled) {
      expect(unsafe.decision).toBe('deny');
      expect(unsafe.reason).toContain('tool-face denied');
      expect(unsafe.reason).toContain('dispatch record path is unsafe');
    }
  });

  it('when a supplied record path is missing or corrupt, should fail closed with a deny', () => {
    // given: a missing record path and a corrupt record file under the session dir
    // when:  the gate runs for each
    // then:  both deny as unreadable and the corrupt bytes stay unchanged
    const missing = handleToolFaceGate(
      ws.path,
      'Write',
      { peaks_dispatch_record: join(ws.path, '.peaks', '_sub_agents', SID, 'none.json') },
      {}
    );
    expect(missing.handled).toBe(true);
    if (missing.handled) {
      expect(missing.decision).toBe('deny');
      expect(missing.reason).toContain('dispatch record is unreadable');
    }
    const corruptDir = join(ws.path, '.peaks', '_sub_agents', SID);
    mkdirSync(corruptDir, { recursive: true });
    const corruptPath = join(corruptDir, 'dispatch-corrupt.json');
    writeFileSync(corruptPath, '{not-json', 'utf8');
    const corrupt = handleToolFaceGate(ws.path, 'Write', { dispatchRecordPath: corruptPath }, {});
    expect(corrupt.handled).toBe(true);
    if (corrupt.handled) {
      expect(corrupt.decision).toBe('deny');
      expect(corrupt.reason).toContain('dispatch record is unreadable');
    }
    expect(readFileSync(corruptPath, 'utf8')).toBe('{not-json');
  });

  it('when the record path is only nested under tool_input, should ignore the untrusted field', () => {
    // given: a read-only record named only inside model-controlled tool_input
    // when:  Write is evaluated with an empty env
    // then:  the nested field is ignored, no deny is issued and no trace is written
    const path = writeFaceRecord('rid-nested', ['read']);
    const nested = { tool_input: { dispatchRecordPath: path } };
    const result = handleToolFaceGate(ws.path, 'Write', nested, {});
    expect(result.handled).toBe(false);
    const record = readRecord(path);
    expect(record.status).toBe('queued');
    expect(record.borderViolations).toBeUndefined();
  });
});

describe('Scenario: integration — real peaks hook handle', () => {
  it('when the hook payload names an out-of-face tool, should return deny and stop the record', () => {
    // given: a read-only record and a Write hook payload with the record env
    // when:  the real peaks hook handle CLI entry runs
    // then:  the IDE receives a deny and the record gains a tool-face trace
    const path = writeFaceRecord('rid-hook-deny', ['read']);
    const payload = JSON.stringify({
      tool_name: 'Write',
      tool_input: { file_path: 'src/example-note.txt' }
    });
    const run = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        join(ROOT, 'src', 'cli', 'index.ts'),
        'hook',
        'handle',
        '--project',
        ws.path,
        '--json'
      ],
      {
        cwd: ROOT,
        encoding: 'utf8',
        windowsHide: true,
        env: {
          ...process.env,
          CLAUDE_PROJECT_DIR: ws.path,
          PEAKS_HOOK_STDIN: payload,
          PEAKS_DISPATCH_RECORD: path
        }
      }
    );
    const stdout = run.stdout ?? '';
    expect(stdout).toContain('tool-face denied');
    const record = readRecord(path);
    expect(record.status).toBe('failed');
    expect(record.borderViolations?.[0]?.kind).toBe('tool-face');
  });

  it('when the hook payload names an in-face tool with record context, should behave as before', () => {
    // given: an in-face Read payload and a record env pointing at the record
    // when:  the real peaks hook handle CLI entry runs
    // then:  no tool-face deny is produced for the in-face tool
    const path = writeFaceRecord('rid-hook-allow', ['read']);
    const payload = JSON.stringify({
      tool_name: 'Read',
      tool_input: { file_path: 'src/example-note.txt' }
    });
    const run = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        join(ROOT, 'src', 'cli', 'index.ts'),
        'hook',
        'handle',
        '--project',
        ws.path,
        '--json'
      ],
      {
        cwd: ROOT,
        encoding: 'utf8',
        windowsHide: true,
        env: {
          ...process.env,
          CLAUDE_PROJECT_DIR: ws.path,
          PEAKS_HOOK_STDIN: payload,
          PEAKS_DISPATCH_RECORD: path
        }
      }
    );
    expect(run.stdout ?? '').not.toContain('tool-face denied');
    expect(readRecord(path).status).not.toBe('failed');
  });
});

describe('Scenario: integration — in-process dispatch carries record context', () => {
  it(
    'when the in-process dispatch runs, should carry the record path in prompt and tool-call env',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // given: a throwaway project and a qa in-process dispatch request
      // when:  the real dispatch CLI action runs
      // then:  the envelope and record carry the same path, prompt block and env
      const run = spawnSync(
        process.execPath,
        [
          '--import',
          'tsx',
          join(ROOT, 'src', 'cli', 'index.ts'),
          'sub-agent',
          'dispatch',
          'qa',
          '--prompt',
          'p',
          '--request-id',
          'rid-inproc-record-context',
          '--session-id',
          SID,
          '--project',
          ws.path,
          '--json'
        ],
        {
          cwd: ROOT,
          encoding: 'utf8',
          windowsHide: true,
          env: { ...process.env, CLAUDE_PROJECT_DIR: ws.path }
        }
      );
      expect(run.status).toBe(0);
      const stdout = run.stdout ?? '';
      const envelope = JSON.parse(stdout.slice(stdout.indexOf('{'))) as {
        ok: boolean;
        data: {
          dispatchRecordPath: string;
          toolCall: { args: { prompt: string; env?: Record<string, string> } };
        };
      };
      expect(envelope.ok).toBe(true);
      const recordPath = envelope.data.dispatchRecordPath;
      expect(envelope.data.toolCall.args.env?.PEAKS_DISPATCH_RECORD).toBe(recordPath);
      expect(envelope.data.toolCall.args.prompt).toContain('## Dispatch record context');
      expect(envelope.data.toolCall.args.prompt).toContain(recordPath);
      const record = readRecord(recordPath);
      const recordEnv = record.toolCall.args['env'] as Record<string, string> | undefined;
      expect(recordEnv?.PEAKS_DISPATCH_RECORD).toBe(recordPath);
      expect(record.borders).toBeDefined();
    }
  );
});

describe('Scenario: behavior — vendor adapter translation', () => {
  it('when no options are given, should keep every adapter default args byte-identical', () => {
    // given: the three vendor adapters
    // when:  headlessArgs is called without options
    // then:  each returns its original argument list
    expect(new ClaudeAdapter().headlessArgs('do X')).toEqual([
      '-p',
      'do X',
      '--output-format',
      'json',
      '--include-partial-messages'
    ]);
    expect(new CodexAdapter().headlessArgs('do X')).toEqual(['exec', '--json', 'do X']);
    expect(new CopilotAdapter().headlessArgs('do X')).toEqual([
      '-p',
      'do X',
      '--output-format',
      'json'
    ]);
  });

  it('when Claude gets a tool face and step cap, should add allowlist, denylist and max turns', () => {
    // given: a canonical read-only face and a step cap of 5
    // when:  ClaudeAdapter builds headless args
    // then:  allowed and disallowed tool flags plus max-turns are present
    const args = new ClaudeAdapter().headlessArgs('do X', {
      toolFace: ['read'],
      maxSteps: 5
    });
    const allowed = args[args.indexOf('--allowedTools') + 1];
    const disallowed = args[args.indexOf('--disallowedTools') + 1];
    expect(allowed).toBe('Read');
    expect(disallowed).toContain('Write');
    expect(disallowed).toContain('Bash');
    expect(disallowed).not.toContain('Read');
    expect(args[args.indexOf('--max-turns') + 1]).toBe('5');
  });

  it('when Claude gets unknown or injected face tokens, should drop them instead of passing them through', () => {
    // given: a face containing an injected comma token and an unknown token
    // when:  ClaudeAdapter builds headless args
    // then:  only canonical mapped tools are allowed and Bash stays disallowed
    const args = new ClaudeAdapter().headlessArgs('do X', {
      toolFace: ['read,Bash', 'read', 'unknown-token']
    });
    const allowed = args[args.indexOf('--allowedTools') + 1] ?? '';
    const disallowed = args[args.indexOf('--disallowedTools') + 1] ?? '';
    expect(allowed).toBe('Read');
    expect(allowed).not.toContain('Bash');
    expect(allowed).not.toContain('unknown-token');
    expect(disallowed).toContain('Bash');
  });

  it('when Codex gets a tool face, should translate to the sandbox mode only', () => {
    // given: read-only and write-capable faces
    // when:  CodexAdapter builds headless args
    // then:  the sandbox flag picks read-only or workspace-write and maxSteps adds nothing
    const readOnly = new CodexAdapter().headlessArgs('do X', { toolFace: ['read'], maxSteps: 5 });
    const writeMode = new CodexAdapter().headlessArgs('do X', { toolFace: ['write'] });
    expect(readOnly[readOnly.indexOf('--sandbox') + 1]).toBe('read-only');
    expect(writeMode[writeMode.indexOf('--sandbox') + 1]).toBe('workspace-write');
    expect(readOnly).not.toContain('--max-turns');
  });

  it('when Copilot gets a tool face, should document unsupported and keep args unchanged', () => {
    // given: a Copilot adapter and tool-face options
    // when:  headlessArgs is called with options
    // then:  the args stay identical and the peaks-loop refusal point remains the guard
    const args = new CopilotAdapter().headlessArgs('do X', { toolFace: ['read'], maxSteps: 5 });
    expect(args).toEqual(['-p', 'do X', '--output-format', 'json']);
  });
});

describe('Scenario: integration — detached record and child termination', () => {
  it('when a detached record is written with borders, should round-trip through readRecord', () => {
    // given: a detached writer input carrying a border declaration
    // when:  writeDispatchRecord writes the record
    // then:  the root reader parses the borders back intact
    const subAgentsDir = join(ws.path, '.peaks', '_sub_agents', 'sid-detached');
    const borders = makeBorders({ allowedTools: ['read'], source: 'role-registry' });
    const path = writeDetachedRecord(
      {
        sid: 'sid-detached',
        rid: 'rid-detached-b',
        role: 'rd',
        vendor: 'claude',
        userTask: 'do X',
        files: [],
        refs: [],
        runtimeDir: join(ws.path, 'runtime'),
        subAgentsDir,
        borders
      },
      null
    );
    const record = readRecord(path);
    expect(record.mode).toBe('detached');
    expect(record.borders).toEqual(borders);
  });

  it('when no borders are passed to the detached writer, should keep the legacy shape', () => {
    // given: a detached writer input without borders
    // when:  writeDispatchRecord writes the record
    // then:  the parsed record has no borders key
    const subAgentsDir = join(ws.path, '.peaks', '_sub_agents', 'sid-detached-plain');
    const path = writeDetachedRecord(
      {
        sid: 'sid-detached-plain',
        rid: 'rid-detached-plain',
        role: 'rd',
        vendor: 'claude',
        userTask: 'do X',
        files: [],
        refs: [],
        runtimeDir: join(ws.path, 'runtime-plain'),
        subAgentsDir
      },
      null
    );
    expect(readRecord(path).borders).toBeUndefined();
  });

  it('when a detached pid signal exists, should call the injected kill without touching a real process', () => {
    // given: a detached pid file under the session runtime dir
    // when:  terminateDetachedChild runs with an injected kill spy
    // then:  the spy receives the pid and the result reports termination
    const dir = join(ws.path, '.peaks', '_runtime', SID, 'detached', 'rid-term');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'pid'), '4242\n', 'utf8');
    const killed: number[] = [];
    const result = terminateDetachedChild({
      projectRoot: ws.path,
      sessionId: SID,
      requestId: 'rid-term',
      kill: (pid) => killed.push(pid),
      verifyPid: () => true
    });
    expect(killed).toEqual([4242]);
    expect(result).toEqual({ terminated: true, pid: 4242 });
    const absent = terminateDetachedChild({
      projectRoot: ws.path,
      sessionId: SID,
      requestId: 'rid-missing',
      kill: (pid) => killed.push(pid)
    });
    expect(absent).toEqual({ terminated: false, pid: null });
  });

  it('when the pid identity check fails, should skip the kill and report not terminated', () => {
    // given: a detached pid file and an injected verifier that rejects the pid
    // when:  terminateDetachedChild runs with a kill spy
    // then:  the kill spy is not called and the result reports the rejected pid
    const dir = join(ws.path, '.peaks', '_runtime', SID, 'detached', 'rid-reused');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'pid'), '5151\n', 'utf8');
    const killed: number[] = [];
    const result = terminateDetachedChild({
      projectRoot: ws.path,
      sessionId: SID,
      requestId: 'rid-reused',
      kill: (pid) => killed.push(pid),
      verifyPid: () => false
    });
    expect(killed).toEqual([]);
    expect(result).toEqual({ terminated: false, pid: 5151 });
  });
});
