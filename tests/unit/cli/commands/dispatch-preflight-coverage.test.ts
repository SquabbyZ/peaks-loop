// tests/unit/cli/commands/dispatch-preflight-coverage.test.ts
//
// Branch coverage for the argv-only dispatch preflight: role validation,
// removed role, prompt-source resolution refusals, prompt-length override,
// hard size/guard refusals and the force override.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  preflightDispatch,
  rejectMissingRole
} from '../../../../src/cli/commands/dispatch-preflight.js';
import type { DispatchOptions } from '../../../../src/cli/commands/sub-agent-shared.js';
import { PROMPT_LIMIT_BYTES } from '../../../../src/cli/commands/sub-agent-shared.js';
import { CONCURRENCY_DISPATCH_BLOCK } from '../../../../src/services/dispatch/concurrency-dispatch-block.js';
import { TEST_TOOL_DETECTION_BLOCK } from '../../../../src/services/dispatch/test-tool-detection.js';

declareDimensions('tests/unit/cli/commands/dispatch-preflight-coverage.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let savedExitCode: string | number | null | undefined;
let root: string;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  root = mkdtempSync(join(tmpdir(), 'peaks-dispatch-preflight-'));
});

afterEach(() => {
  process.exitCode = savedExitCode;
  rmSync(root, { recursive: true, force: true });
});

function asJson(text: string): Record<string, unknown> {
  return JSON.parse(text) as Record<string, unknown>;
}

describe('(behavior) role and prompt-source refusals', () => {
  it('when the role contains whitespace, should refuse with INVALID_ROLE and exit 1', () => {
    // given: an invalid role string and a valid prompt
    // when: preflight runs
    // then: the refusal names the role rule and returns null
    const { io, captured } = makeCapturedIo();

    const result = preflightDispatch(io, 'bad role', { prompt: 'brief' }, true);

    expect(result).toBeNull();
    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('INVALID_ROLE');
    expect(String(envelope['message'])).toContain('whitespace');
    expect(envelope['data']).toMatchObject({ role: 'bad role', toolCall: null });
    expect(process.exitCode).toBe(1);
  });

  it('when the role is the removed agent role, should refuse with ROLE_REMOVED', () => {
    // given: the retired agent role with a valid prompt
    // when: preflight runs
    // then: the removed-role refusal is printed and exits 1
    const { io, captured } = makeCapturedIo();

    const result = preflightDispatch(io, 'agent', { prompt: 'brief' }, true);

    expect(result).toBeNull();
    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('ROLE_REMOVED');
    expect(envelope['data']).toMatchObject({ reason: 'role-removed-in-slice-3' });
    expect(process.exitCode).toBe(1);
  });

  it('when no prompt or prompt file is supplied, should refuse with MISSING_PROMPT', () => {
    // given: a valid role and an options object with no prompt source
    // when: preflight runs
    // then: the missing-prompt refusal names both accepted sources
    const { io, captured } = makeCapturedIo();

    const result = preflightDispatch(io, 'rd', {}, true);

    expect(result).toBeNull();
    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('MISSING_PROMPT');
    expect(String(envelope['message'])).toContain('--from-dag');
    expect(process.exitCode).toBe(1);
  });

  it('when both prompt and promptFile are given, should refuse the conflict', () => {
    // given: an inline prompt and a promptFile path at the same time
    // when: preflight resolves the prompt source
    // then: the conflict is refused instead of silently picking one
    const file = join(root, 'brief.txt');
    writeFileSync(file, 'file brief', 'utf8');
    const { io, captured } = makeCapturedIo();

    const result = preflightDispatch(io, 'rd', { prompt: 'inline', promptFile: file }, true);

    expect(result).toBeNull();
    expect(asJson(captured.text())['code']).toBe('PROMPT_AND_PROMPT_FILE_CONFLICT');
    expect(process.exitCode).toBe(1);
  });

  it('when promptFile points at a readable file, should return its content', () => {
    // given: a prompt file holding the brief
    // when: preflight resolves the prompt file
    // then: the returned prompt is the file content and the guard allows it
    const file = join(root, 'brief.txt');
    writeFileSync(file, 'do the thing', 'utf8');
    const { io, captured } = makeCapturedIo();

    const result = preflightDispatch(io, 'rd', { promptFile: file }, true);

    expect(result?.prompt).toBe('do the thing');
    expect(result?.decision.allow).toBe(true);
    expect(result?.decision.code).toBe('OK');
    expect(captured.text()).toBe('');
    expect(process.exitCode).toBe(0);
  });

  it('when promptFile is unreadable, should refuse with PROMPT_FILE_NOT_FOUND', () => {
    // given: a promptFile path that does not exist
    // when: preflight resolves the prompt file
    // then: the unreadable file is refused
    const { io, captured } = makeCapturedIo();

    const result = preflightDispatch(io, 'rd', { promptFile: join(root, 'absent.txt') }, true);

    expect(result).toBeNull();
    expect(asJson(captured.text())['code']).toBe('PROMPT_FILE_NOT_FOUND');
    expect(process.exitCode).toBe(1);
  });

  it('when an inline @ reference cannot be read, should refuse with PROMPT_FILE_NOT_FOUND', () => {
    // given: an inline prompt that points at a missing file
    // when: preflight resolves the @ reference
    // then: the failed file reference is refused
    const { io, captured } = makeCapturedIo();

    const result = preflightDispatch(io, 'rd', { prompt: `@${join(root, 'missing.txt')}` }, true);

    expect(result).toBeNull();
    expect(asJson(captured.text())['code']).toBe('PROMPT_FILE_NOT_FOUND');
    expect(process.exitCode).toBe(1);
  });

  it('when an inline @ reference points at an empty file, should refuse with MISSING_PROMPT', () => {
    // given: a whitespace-only file referenced after @
    // when: preflight reads the referenced file
    // then: the empty file is refused as a missing prompt
    const file = join(root, 'empty.txt');
    writeFileSync(file, '   \n', 'utf8');
    const { io, captured } = makeCapturedIo();

    const result = preflightDispatch(io, 'rd', { prompt: `@${file}` }, true);

    expect(result).toBeNull();
    expect(asJson(captured.text())['code']).toBe('MISSING_PROMPT');
    expect(process.exitCode).toBe(1);
  });

  it('when a small inline prompt is supplied, should allow the dispatch', () => {
    // given: a valid role and a short prompt
    // when: preflight evaluates it
    // then: the prompt comes back unchanged with an allowed decision
    const { io, captured } = makeCapturedIo();

    const result = preflightDispatch(io, 'rd', { prompt: 'concise brief' }, true);

    expect(result?.prompt).toBe('concise brief');
    expect(result?.decision.allow).toBe(true);
    expect(result?.decision.code).toBe('OK');
    expect(captured.text()).toBe('');
    expect(process.exitCode).toBe(0);
  });

  it('when rejectMissingRole is called directly, should print MISSING_REQUIRED_ARGUMENT and exit 1', () => {
    // given: an IO sink and json mode
    // when: the exported refusal is invoked
    // then: the envelope names the missing positional role
    const { io, captured } = makeCapturedIo();

    rejectMissingRole(io, true);

    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('MISSING_REQUIRED_ARGUMENT');
    expect(envelope['data']).toMatchObject({ role: null });
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) prompt-length override and size guard', () => {
  it('when promptLength is a positive integer, should substitute a synthetic prompt of that size', () => {
    // given: a short prompt plus a promptLength override of 10
    // when: preflight applies the override
    // then: the returned prompt is ten characters long
    const { io } = makeCapturedIo();

    const result = preflightDispatch(io, 'rd', { prompt: 'x', promptLength: '10' }, true);

    expect(result?.prompt).toBe('x'.repeat(10));
    expect(result?.prompt).toHaveLength(10);
  });

  it('when promptLength is empty, non-numeric, zero or negative, should keep the original prompt', () => {
    // given: four unusable promptLength spellings
    // when: each is applied to the same original prompt
    // then: the original prompt is preserved for every spelling
    const { io } = makeCapturedIo();

    for (const raw of ['', 'not-a-number', '0', '-5']) {
      const options: DispatchOptions = { prompt: 'original', promptLength: raw };
      const result = preflightDispatch(io, 'rd', options, true);

      expect(result?.prompt).toBe('original');
    }
  });

  it('when the prompt exceeds PROMPT_LIMIT_BYTES, should refuse with PROMPT_TOO_LARGE', () => {
    // given: a synthetic prompt larger than the hard byte limit
    // when: preflight measures the prompt
    // then: the hard-limit refusal names the limit and exits 1
    const { io, captured } = makeCapturedIo();

    const result = preflightDispatch(
      io,
      'rd',
      { prompt: 'x', promptLength: String(PROMPT_LIMIT_BYTES + 1000) },
      true
    );

    expect(result).toBeNull();
    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('PROMPT_TOO_LARGE');
    expect(String(envelope['message'])).toContain(String(PROMPT_LIMIT_BYTES));
    expect(process.exitCode).toBe(1);
  });

  it('when the prompt plus the machine blocks crosses the hard limit, should count the concurrency block', () => {
    // given: a prompt that fits with the test block alone but not with the concurrency block
    // when:  preflight measures the prompt against the hard limit
    // then:  the hard-limit refusal fires and names the measured prompt size
    const { io, captured } = makeCapturedIo();
    const promptLength =
      PROMPT_LIMIT_BYTES - TEST_TOOL_DETECTION_BLOCK.length - CONCURRENCY_DISPATCH_BLOCK.length + 1;
    const result = preflightDispatch(
      io,
      'rd',
      { prompt: 'x', promptLength: String(promptLength) },
      true
    );
    expect(result).toBeNull();
    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('PROMPT_TOO_LARGE');
    expect(String(envelope['message'])).toContain('prompt exceeds');
    expect(String(envelope['message'])).toContain(`got ${promptLength}`);
    expect(process.exitCode).toBe(1);
  });

  it('when the prompt reaches the hard-reject tier, should refuse via the context guard', () => {
    // given: a prompt above 80% of the 256K capacity but below the hard limit
    // when: the context guard evaluates the size
    // then: the guard refusal names hard-reject and its hook-layer action
    const { io, captured } = makeCapturedIo();

    const result = preflightDispatch(io, 'rd', { prompt: 'x', promptLength: '215000' }, true);

    expect(result).toBeNull();
    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('PROMPT_TOO_LARGE');
    expect(String(envelope['message'])).toContain('tier=hard-reject');
    expect((envelope['nextActions'] as string[]).join('\n')).toContain('hook layer');
    expect(process.exitCode).toBe(1);
  });

  it('when the prompt reaches the emergency tier, should refuse with PROMPT_EMERGENCY', () => {
    // given: a prompt above 90% of the capacity but below the hard limit
    // when: the context guard evaluates it
    // then: the emergency code is returned
    const { io, captured } = makeCapturedIo();

    const result = preflightDispatch(io, 'rd', { prompt: 'x', promptLength: '240000' }, true);

    expect(result).toBeNull();
    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('PROMPT_EMERGENCY');
    expect(String(envelope['message'])).toContain('tier=emergency');
    expect(process.exitCode).toBe(1);
  });

  it('when force is set on an over-threshold prompt, should allow the dispatch with a forced decision', () => {
    // given: a 240000-byte prompt and force enabled
    // when: preflight evaluates the override
    // then: the forced decision allows the dispatch and no refusal is printed
    const { io, captured } = makeCapturedIo();

    const result = preflightDispatch(
      io,
      'rd',
      { prompt: 'x', promptLength: '240000', force: true },
      true
    );

    expect(result?.decision.allow).toBe(true);
    expect(result?.decision.code).toBe('FORCED_OVER_THRESHOLD');
    expect(result?.prompt).toHaveLength(240000);
    expect(captured.text()).toBe('');
    expect(process.exitCode).toBe(0);
  });
});
