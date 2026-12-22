// tests/unit/hooks/pre-tool-use-sub-agent.test.ts
//
// Coverage for the G9.5 PreToolUse hook body: stdin prompt-size extraction,
// the strict in-process guard result for every tier, and the subprocess
// fallback paths (non-zero exit / unparseable JSON / argv fallback).
//
// Dimensions covered: behavior, integration, render.
// Dimensions omitted:
//   - a11y: the hook emits structured JSON only; the host platform renders it.

import { describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

const spawnSyncMock = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ spawnSync: spawnSyncMock }));

import {
  readPromptSizeFromHookStdin,
  runHookGuard,
  runHookGuardSubprocess
} from '../../../src/hooks/pre-tool-use-sub-agent.js';

declareDimensions(
  'tests/unit/hooks/pre-tool-use-sub-agent.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'the hook emits structured JSON that the host platform renders' }]
);

const CAPACITY = 256 * 1024;

describe('(behavior) stdin prompt size extraction', () => {
  it('when stdin is null or a non-object, should report zero', () => {
    // given: malformed hook stdin values that are not payload objects
    // when: readPromptSizeFromHookStdin reads each value
    // then: every one yields zero bytes
    expect(
      [null, undefined, 'text', 42, true].map((value) => readPromptSizeFromHookStdin(value))
    ).toEqual([0, 0, 0, 0, 0]);
  });

  it('when tool_input is missing or not an object, should report zero', () => {
    // given: payload objects with absent, null and primitive tool_input
    // when: readPromptSizeFromHookStdin reads each payload
    // then: every one yields zero bytes
    const payloads = [{}, { tool_input: null }, { tool_input: 7 }, { tool_input: 'x' }];
    expect(payloads.map((payload) => readPromptSizeFromHookStdin(payload))).toEqual([0, 0, 0, 0]);
  });

  it('when tool_input carries a string field, should measure its utf8 byte length in priority order', () => {
    // given: payloads using each accepted field and with a non-string higher-priority field
    // when: readPromptSizeFromHookStdin reads each payload
    // then: utf8 byte length is returned from the first string candidate
    expect(readPromptSizeFromHookStdin({ tool_input: { command: 'abc' } })).toBe(3);
    expect(readPromptSizeFromHookStdin({ tool_input: { command: '\u4f60\u597d' } })).toBe(6);
    expect(readPromptSizeFromHookStdin({ tool_input: { command: 123, prompt: 'hello' } })).toBe(5);
    expect(readPromptSizeFromHookStdin({ tool_input: { text: 'ok' } })).toBe(2);
    expect(readPromptSizeFromHookStdin({ tool_input: { input: 'xy' } })).toBe(2);
  });

  it('when the command is an empty string or no candidate is a string, should report zero', () => {
    // given: an empty command string ahead of a longer prompt and a payload with only numbers
    // when: readPromptSizeFromHookStdin reads each payload
    // then: the empty string wins the priority loop and the number-only payload yields zero
    expect(readPromptSizeFromHookStdin({ tool_input: { command: '', prompt: 'longer' } })).toBe(0);
    expect(
      readPromptSizeFromHookStdin({ tool_input: { command: 1, prompt: null, text: [] } })
    ).toBe(0);
  });
});

describe('(behavior) in-process hook guard decisions', () => {
  it('when the prompt is under the reject threshold, should allow with the matching tier', () => {
    // given: prompts at the ok, soft-warn and near-limit tiers
    // when: runHookGuard evaluates each payload
    // then: every tier is allowed and reports its code, tier and reason
    const ok = runHookGuard({ tool_input: { command: 'a'.repeat(10) } });
    expect(ok).toMatchObject({
      schema: 'peaks-hook-guard/v1',
      allow: true,
      code: 'OK',
      tier: 'ok',
      bytesUsed: 10,
      capacityBytes: CAPACITY,
      suggest: null,
      warnings: []
    });
    expect(ok.reason).toContain('prompt size 10 bytes within threshold');
    expect(ok.reason).toContain('tier=ok');

    const soft = runHookGuard({
      tool_input: { command: 'a'.repeat(Math.floor(CAPACITY * 0.5)) }
    });
    expect(soft).toMatchObject({ allow: true, code: 'CONTEXT_SOFT_WARN', tier: 'soft-warn' });
    expect(soft.suggest).not.toBeNull();
    expect(soft.warnings).toContain('CONTEXT_SOFT_WARN');

    const near = runHookGuard({
      tool_input: { command: 'a'.repeat(Math.floor(CAPACITY * 0.75)) }
    });
    expect(near).toMatchObject({ allow: true, code: 'CONTEXT_NEAR_LIMIT', tier: 'near-limit' });
    expect(near.reason).toContain('within threshold');
  });

  it('when the prompt exceeds the reject threshold, should block regardless of force', () => {
    // given: prompts at the hard-reject and emergency tiers, and malformed stdin
    // when: runHookGuard evaluates each payload
    // then: both reject with formatted ratio reasons and malformed stdin allows
    const hard = runHookGuard({
      tool_input: { command: 'a'.repeat(Math.ceil(CAPACITY * 0.8)) }
    });
    expect(hard).toMatchObject({
      allow: false,
      code: 'PROMPT_TOO_LARGE',
      tier: 'hard-reject'
    });
    expect(hard.reason).toContain('exceeds threshold');
    expect(hard.reason).toContain('tier=hard-reject');
    expect(hard.reason).toContain('ratio=0.800');
    expect(hard.suggest).not.toBeNull();

    const emergency = runHookGuard({
      tool_input: { command: 'a'.repeat(Math.ceil(CAPACITY * 0.9)) }
    });
    expect(emergency).toMatchObject({
      allow: false,
      code: 'PROMPT_EMERGENCY',
      tier: 'emergency'
    });
    expect(emergency.warnings).toContain('PROMPT_EMERGENCY');

    const empty = runHookGuard(null);
    expect(empty).toMatchObject({ allow: true, code: 'OK', tier: 'ok', bytesUsed: 0 });
  });
});

describe('(integration) subprocess guard execution', () => {
  it('when the subprocess succeeds with JSON, should parse and return it verbatim', () => {
    // given: spawnSync returns a valid guard result envelope
    // when: runHookGuardSubprocess runs with a prompt
    // then: the parsed object is returned and the spawn arguments are exact
    const expected = {
      schema: 'peaks-hook-guard/v1',
      allow: false,
      code: 'PROMPT_TOO_LARGE',
      reason: 'too big',
      suggest: 'trim',
      tier: 'hard-reject',
      ratio: 0.9,
      bytesUsed: 1,
      capacityBytes: 2,
      warnings: []
    };
    spawnSyncMock.mockReturnValue({ status: 0, stdout: JSON.stringify(expected) });
    const result = runHookGuardSubprocess('hello world');
    expect(result).toEqual(expected);
    expect(spawnSyncMock).toHaveBeenCalledWith(
      'node',
      [process.argv[1] ?? 'peaks', 'sub-agent-dispatch-guard', '--prompt', 'hello world', '--json'],
      { encoding: 'utf8', windowsHide: true }
    );
  });

  it('when the subprocess exits non-zero, should fall through with an allow fallback', () => {
    // given: spawnSync reports failure statuses
    // when: runHookGuardSubprocess runs
    // then: it allows with a HOOK_GUARD_SUBPROCESS_FAILED warning and the status in the reason
    spawnSyncMock.mockReturnValue({ status: 2, stdout: '' });
    const failed = runHookGuardSubprocess('prompt');
    expect(failed).toMatchObject({
      schema: 'peaks-hook-guard/v1',
      allow: true,
      code: 'OK',
      suggest: null,
      tier: 'ok',
      ratio: 0,
      bytesUsed: 0,
      capacityBytes: 0,
      warnings: ['HOOK_GUARD_SUBPROCESS_FAILED']
    });
    expect(failed.reason).toContain('status 2');
    expect(failed.reason).toContain('falling through');

    spawnSyncMock.mockReturnValue({ status: null, stdout: '' });
    const killed = runHookGuardSubprocess('prompt');
    expect(killed.reason).toContain('status null');
  });

  it('when the subprocess emits unparseable stdout, should fall through with an invalid-json warning', () => {
    // given: spawnSync exits 0 but stdout is not JSON
    // when: runHookGuardSubprocess runs
    // then: it allows with the INVALID_JSON fallback warning
    spawnSyncMock.mockReturnValue({ status: 0, stdout: 'not-json' });
    const result = runHookGuardSubprocess('prompt');
    expect(result).toMatchObject({
      allow: true,
      code: 'OK',
      warnings: ['HOOK_GUARD_SUBPROCESS_INVALID_JSON']
    });
    expect(result.reason).toContain('unparseable JSON');
  });

  it('when process.argv[1] is absent, should use the peaks fallback binary name', () => {
    // given: argv[1] is temporarily undefined
    // when: runHookGuardSubprocess spawns the guard
    // then: the fallback name is passed as the CLI entry
    const saved = process.argv[1];
    spawnSyncMock.mockReturnValue({ status: 0, stdout: JSON.stringify({ allow: true }) });
    try {
      process.argv[1] = undefined as unknown as string;
      runHookGuardSubprocess('prompt');
    } finally {
      if (saved === undefined) {
        process.argv.splice(1, 1);
      } else {
        process.argv[1] = saved;
      }
    }
    const call = spawnSyncMock.mock.calls[spawnSyncMock.mock.calls.length - 1];
    expect((call?.[1] as string[])[0]).toBe('peaks');
  });
});

describe('(render) guard result envelope shape', () => {
  it('when a guard result is serialized, should expose the documented JSON fields', () => {
    // given: a guard result from runHookGuard
    // when: it is round-tripped through JSON
    // then: every documented field survives serialization
    const result = runHookGuard({ tool_input: { prompt: 'hello' } });
    const parsed = JSON.parse(JSON.stringify(result)) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual([
      'allow',
      'bytesUsed',
      'capacityBytes',
      'code',
      'ratio',
      'reason',
      'schema',
      'suggest',
      'tier',
      'warnings'
    ]);
    expect(parsed['schema']).toBe('peaks-hook-guard/v1');
  });
});
