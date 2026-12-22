// tests/unit/cli/commands/code-job-shape-commands-validation.test.ts
//
// `peaks code detect-job` validation helpers: --is-job / --suggested-strategy /
// --confidence / --suggested-job-id / session-id guards and the last-prompt
// reader. Every exported helper is driven directly with a captured ProgramIO
// plus a temp workspace for the prompt-file branch.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import type { ProgramIO } from '../../../../src/cli/cli-helpers.js';
import {
  readPromptText,
  resolveJobShapeSession,
  resolveSuggestedJobId,
  validateConfidence,
  validateIsJob,
  validateStrategy,
  type DetectJobOpts
} from '../../../../src/cli/commands/code-job-shape-commands-validation.js';

declareDimensions('tests/unit/cli/commands/code-job-shape-commands-validation.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-detect-job-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function baseOpts(overrides: Partial<DetectJobOpts> = {}): DetectJobOpts {
  return {
    isJob: 'true',
    rationale: 'because',
    suggestedStrategy: 'single',
    confidence: 'high',
    ...overrides
  };
}

function invoke<T>(call: (io: ProgramIO) => T): {
  value: T;
  stdout: string;
  stderr: string;
  exitCode: number;
} {
  const { io, captured } = makeCapturedIo();
  const value = call(io);
  return {
    value,
    stdout: captured.text(),
    stderr: captured.stderrText(),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

describe('(behavior) validateIsJob', () => {
  it('when --is-job is true, should return true without failing', () => {
    // given: a valid true flag
    // when: validateIsJob runs
    // then: it returns true and leaves the exit code at zero
    const result = invoke((io) => validateIsJob(io, baseOpts({ isJob: 'true' })));
    expect(result.value).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
  });

  it('when --is-job is false, should return true without failing', () => {
    // given: a valid false flag
    // when: validateIsJob runs
    // then: it returns true and prints nothing
    const result = invoke((io) => validateIsJob(io, baseOpts({ isJob: 'false' })));
    expect(result.value).toBe(true);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('');
  });

  it('when --is-job is an unknown value, should return false and set exitCode 1', () => {
    // given: an invalid is-job spelling
    // when: validateIsJob runs
    // then: it reports INVALID_FLAG and returns false
    const result = invoke((io) => validateIsJob(io, baseOpts({ isJob: 'maybe' })));
    expect(result.value).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('INVALID_FLAG');
    expect(result.stderr).toContain('--is-job must be true | false (got "maybe")');
  });
});

describe('(behavior) validateStrategy', () => {
  it('when strategy is single or rotating, should return the narrowed value', () => {
    // given: both accepted strategy values
    // when: validateStrategy runs for each
    // then: each is returned unchanged
    expect(
      invoke((io) => validateStrategy(io, baseOpts({ suggestedStrategy: 'single' }))).value
    ).toBe('single');
    expect(
      invoke((io) => validateStrategy(io, baseOpts({ suggestedStrategy: 'rotating' }))).value
    ).toBe('rotating');
  });

  it('when strategy is unknown, should return null and report INVALID_FLAG', () => {
    // given: an unsupported strategy
    // when: validateStrategy runs
    // then: it fails with the provided value and an exit code of 1
    const result = invoke((io) =>
      validateStrategy(io, baseOpts({ suggestedStrategy: 'parallel' }))
    );
    expect(result.value).toBeNull();
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('--suggested-strategy must be single | rotating');
  });
});

describe('(behavior) validateConfidence', () => {
  it('when confidence is high, medium or low, should return the narrowed value', () => {
    // given: all three accepted confidence values
    // when: validateConfidence runs for each
    // then: each value is returned unchanged
    expect(invoke((io) => validateConfidence(io, baseOpts({ confidence: 'high' }))).value).toBe(
      'high'
    );
    expect(invoke((io) => validateConfidence(io, baseOpts({ confidence: 'medium' }))).value).toBe(
      'medium'
    );
    expect(invoke((io) => validateConfidence(io, baseOpts({ confidence: 'low' }))).value).toBe(
      'low'
    );
  });

  it('when confidence is outside the vocabulary, should return null and fail', () => {
    // given: an invalid confidence string
    // when: validateConfidence runs
    // then: it reports INVALID_FLAG and sets exitCode 1
    const result = invoke((io) => validateConfidence(io, baseOpts({ confidence: 'certain' })));
    expect(result.value).toBeNull();
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('--confidence must be high | medium | low');
  });
});

describe('(behavior) resolveSuggestedJobId', () => {
  it('when an explicit valid job id is given, should return it for either is-job value', () => {
    // given: a slug-safe explicit id for both true and false decisions
    // when: resolveSuggestedJobId runs
    // then: the explicit id wins in both cases
    const truthy = invoke((io) =>
      resolveSuggestedJobId(io, baseOpts({ isJob: 'true', suggestedJobId: 'job-abc' }))
    );
    const falsy = invoke((io) =>
      resolveSuggestedJobId(io, baseOpts({ isJob: 'false', suggestedJobId: 'job-xyz' }))
    );
    expect(truthy.value).toBe('job-abc');
    expect(falsy.value).toBe('job-xyz');
  });

  it('when a non-job decision omits the id, should default to single-task', () => {
    // given: is-job false without a suggested id
    // when: resolveSuggestedJobId runs
    // then: the deterministic single-task slug is returned
    const result = invoke((io) => resolveSuggestedJobId(io, baseOpts({ isJob: 'false' })));
    expect(result.value).toBe('single-task');
    expect(result.exitCode).toBe(0);
  });

  it('when a job decision omits the id, should return null and explain the requirement', () => {
    // given: is-job true without a suggested id
    // when: resolveSuggestedJobId runs
    // then: it reports INVALID_FLAG and returns null
    const result = invoke((io) => resolveSuggestedJobId(io, baseOpts({ isJob: 'true' })));
    expect(result.value).toBeNull();
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('--suggested-job-id is required when --is-job true');
  });

  it('when the explicit id is not slug-safe, should reject it via the regex', () => {
    // given: an uppercase id that cannot match the slug pattern
    // when: resolveSuggestedJobId runs
    // then: it reports INVALID_FLAG with the provided id
    const result = invoke((io) =>
      resolveSuggestedJobId(io, baseOpts({ suggestedJobId: 'Bad_Id' }))
    );
    expect(result.value).toBeNull();
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('--suggested-job-id must match');
  });
});

describe('(behavior) resolveJobShapeSession', () => {
  it('when an explicit safe session id is given, should return it without reading presence', () => {
    // given: an explicit session id and a reader that would return another id
    // when: resolveJobShapeSession runs
    // then: the explicit id wins and the reader is not called
    let called = 0;
    const result = invoke((io) =>
      resolveJobShapeSession(io, baseOpts({ sessionId: 'sess-1' }), ws.path, () => {
        called += 1;
        return 'from-presence';
      })
    );
    expect(result.value).toBe('sess-1');
    expect(called).toBe(0);
  });

  it('when the session id is omitted, should read the active session id', () => {
    // given: no explicit session id and a reader returning one
    // when: resolveJobShapeSession runs
    // then: it returns the reader value for the supplied project root
    let seenRoot = '';
    const result = invoke((io) =>
      resolveJobShapeSession(io, baseOpts(), ws.path, (root) => {
        seenRoot = root;
        return 'active-sid';
      })
    );
    expect(result.value).toBe('active-sid');
    expect(seenRoot).toBe(ws.path);
  });

  it('when no active session exists, should fail with NO_ACTIVE_SESSION', () => {
    // given: no explicit id and a reader returning null
    // when: resolveJobShapeSession runs
    // then: it reports NO_ACTIVE_SESSION, returns null and exits 1
    const result = invoke((io) => resolveJobShapeSession(io, baseOpts(), ws.path, () => null));
    expect(result.value).toBeNull();
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('NO_ACTIVE_SESSION');
    expect(result.stderr).toContain('no active session id');
  });

  it('when the resolved session id is path-unsafe, should reject it', () => {
    // given: a traversal spelling as the active session id
    // when: resolveJobShapeSession runs
    // then: it reports INVALID_SESSION_ID and returns null
    const result = invoke((io) =>
      resolveJobShapeSession(io, baseOpts(), ws.path, () => '../escape')
    );
    expect(result.value).toBeNull();
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('INVALID_SESSION_ID');
  });
});

describe('(behavior) readPromptText', () => {
  it('when an explicit prompt override is supplied, should return it verbatim', () => {
    // given: a session prompt file on disk and an explicit override
    // when: readPromptText runs
    // then: the override wins over the file
    const txtDir = join(ws.path, '.peaks', '_runtime', 'sess-1', 'txt');
    mkdirSync(txtDir, { recursive: true });
    writeFileSync(join(txtDir, 'last-prompt.txt'), 'from-disk', 'utf8');
    expect(readPromptText(ws.path, 'sess-1', 'from-flag')).toBe('from-flag');
  });

  it('when no override exists and the prompt file exists, should read the file', () => {
    // given: a session tree containing last-prompt.txt
    // when: readPromptText runs with no override
    // then: the stored prompt text is returned
    const txtDir = join(ws.path, '.peaks', '_runtime', 'sess-2', 'txt');
    mkdirSync(txtDir, { recursive: true });
    writeFileSync(join(txtDir, 'last-prompt.txt'), 'stored prompt', 'utf8');
    expect(readPromptText(ws.path, 'sess-2', undefined)).toBe('stored prompt');
  });

  it('when no override exists and the prompt file is missing, should return empty text', () => {
    // given: a project root without the session prompt file
    // when: readPromptText runs
    // then: it falls back to the empty string
    expect(readPromptText(ws.path, 'absent-session', undefined)).toBe('');
  });

  it('when the prompt path is a directory, should swallow the read failure', () => {
    // given: a directory at the last-prompt.txt path so the read throws
    // when: readPromptText runs
    // then: the failure is absorbed and empty text is returned
    const txtDir = join(ws.path, '.peaks', '_runtime', 'sess-dir', 'txt');
    mkdirSync(join(txtDir, 'last-prompt.txt'), { recursive: true });
    expect(readPromptText(ws.path, 'sess-dir', undefined)).toBe('');
  });
});

describe('(render) envelopes', () => {
  it('when json output is requested, should print parseable failure envelopes', () => {
    // given: a validation failure with --json
    // when: validateIsJob runs
    // then: stdout holds a JSON envelope with the provided value
    const result = invoke((io) => validateIsJob(io, baseOpts({ isJob: 'nope', json: true })));
    const envelope = JSON.parse(result.stdout) as Record<string, unknown>;
    expect(envelope).toMatchObject({
      ok: false,
      command: 'code.detect-job',
      code: 'INVALID_FLAG'
    });
    expect((envelope['data'] as Record<string, unknown>)['provided']).toBe('nope');
  });

  it('when json output is absent, should print a human failure line to stderr', () => {
    // given: a validation failure without --json
    // when: validateConfidence runs
    // then: stderr carries the code, message and next-action hint
    const result = invoke((io) => validateConfidence(io, baseOpts({ confidence: 'x' })));
    expect(result.stderr).toContain('INVALID_FLAG: --confidence must be high | medium | low');
    expect(result.stderr).toContain('- Pass --confidence high | medium | low');
  });
});

describe('(integration) filesystem prompt source', () => {
  it('when the prompt override is empty string, should return empty rather than reading disk', () => {
    // given: a prompt file on disk and an explicit empty override
    // when: readPromptText runs
    // then: the explicit empty string is preserved
    const txtDir = join(ws.path, '.peaks', '_runtime', 'sess-empty', 'txt');
    mkdirSync(txtDir, { recursive: true });
    writeFileSync(join(txtDir, 'last-prompt.txt'), 'disk text', 'utf8');
    expect(readPromptText(ws.path, 'sess-empty', '')).toBe('');
  });
});

describe('(a11y) exit codes and messages', () => {
  it('when a job id default is applied, should keep exitCode at zero', () => {
    // given: a valid non-job invocation
    // when: resolveSuggestedJobId runs
    // then: no failure exit code is set
    const result = invoke((io) => resolveSuggestedJobId(io, baseOpts({ isJob: 'false' })));
    expect(result.exitCode).toBe(0);
    expect(result.value).toBe('single-task');
  });
});
