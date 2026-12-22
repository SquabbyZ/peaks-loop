// tests/unit/services/compact/request-transition-hook.test.ts
//
// Behavior coverage for the RD→QA slice-boundary pre-compact hook:
// usage-row resolution, zone classification, checkpoint side-effect and
// the never-throw contract.
//
// Dimensions covered: behavior (zone/ratio decisions and note text),
// integration (real temp usage.jsonl + checkpoint writes under os.tmpdir()),
// render (checkpoint JSON content), a11y (human-readable note strings).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { maybePreCompactCheckpoint } from '../../../../src/services/compact/request-transition-hook.js';

declareDimensions('tests/unit/services/compact/request-transition-hook.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

let projectRoot: string;
let cleanupDirs: string[];

function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanupDirs.push(dir);
  return dir;
}

function usagePath(sessionId: string): string {
  return join(projectRoot, '.peaks', '_runtime', sessionId, 'usage.jsonl');
}

function writeUsage(sessionId: string, content: string): void {
  const path = usagePath(sessionId);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content, 'utf8');
}

function hook(sessionId: string, transitionKey = 'rd:qa-handoff') {
  return maybePreCompactCheckpoint({ projectRoot, sessionId, transitionKey });
}

beforeEach(() => {
  cleanupDirs = [];
  projectRoot = makeDir('peaks-precompact-hook-');
});

afterEach(() => {
  for (const dir of cleanupDirs) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
  cleanupDirs = [];
});

describe('integration — usage-row resolution drops to the none zone', () => {
  it('when the session id is not a single path segment, should return a none-zone result without writing', () => {
    // given: a session id carrying a path separator
    // when: the hook runs
    // then: no usage row resolves and the hook does not trigger
    const result = hook('bad/id');
    expect(result.triggered).toBe(false);
    expect(result.checkpointPath).toBeNull();
    expect(result.ratio).toBe(0);
    expect(result.zone).toBe('none');
    expect(result.note).toContain('ratio=0.0% (zone=none)');
  });

  it('when usage.jsonl is missing, should return a none-zone result', () => {
    // given: a valid session id whose runtime dir has no usage file
    // when: the hook runs
    // then: the missing row reads as ratio zero and zone none
    const result = hook('sess-missing');
    expect(result.triggered).toBe(false);
    expect(result.zone).toBe('none');
    expect(result.ratio).toBe(0);
  });

  it('when usage.jsonl contains only blank lines, should return a none-zone result', () => {
    // given: a usage file with no non-empty lines
    // when: the hook runs
    // then: the empty file resolves no row
    writeUsage('sess-blank', '\n\r\n\n');
    const result = hook('sess-blank');
    expect(result.triggered).toBe(false);
    expect(result.zone).toBe('none');
    expect(result.ratio).toBe(0);
  });

  it('when the last usage row is malformed JSON, should swallow the parse error and not trigger', () => {
    // given: a usage file whose final line is not JSON
    // when: the hook runs
    // then: the catch path degrades to a none-zone result
    writeUsage('sess-bad-json', '{"tokens":100}\n{not-json}\n');
    const result = hook('sess-bad-json');
    expect(result.triggered).toBe(false);
    expect(result.zone).toBe('none');
    expect(result.ratio).toBe(0);
  });

  it('when usage.jsonl is a directory, should treat the read failure as no row', () => {
    // given: a directory sitting at the usage.jsonl path
    // when: the hook runs
    // then: the read error is swallowed and nothing triggers
    mkdirSync(usagePath('sess-dir'), { recursive: true });
    const result = hook('sess-dir');
    expect(result.triggered).toBe(false);
    expect(result.zone).toBe('none');
    expect(result.ratio).toBe(0);
  });
});

describe('behavior — ratio and zone classification', () => {
  it('when tokens are below half the window, should classify the zone as none', () => {
    // given: 50k tokens against the default 200k window
    // when: the hook computes the ratio
    // then: ratio is 0.25 and the zone is none
    writeUsage('sess-low', '{"tokens":50000}\n');
    const result = hook('sess-low');
    expect(result.triggered).toBe(false);
    expect(result.ratio).toBeCloseTo(0.25);
    expect(result.zone).toBe('none');
    expect(result.note).toContain('ratio=25.0% (zone=none)');
  });

  it('when tokens reach half the window, should classify the zone as soft-warn', () => {
    // given: exactly 100k tokens against 200k
    // when: the hook computes the ratio
    // then: the 0.5 boundary selects soft-warn and no checkpoint is written
    writeUsage('sess-soft', '{"tokens":100000,"capacityTokens":200000}\n');
    const result = hook('sess-soft');
    expect(result.triggered).toBe(false);
    expect(result.ratio).toBe(0.5);
    expect(result.zone).toBe('soft-warn');
    expect(result.note).toContain('ratio=50.0% (zone=soft-warn)');
  });

  it('when tokens reach the red line, should return a red-line result without a checkpoint', () => {
    // given: 190k of 200k tokens (0.95)
    // when: the hook runs
    // then: the red-line zone wins and the hook does not write a checkpoint
    writeUsage('sess-red', '{"tokens":190000}\n');
    const result = hook('sess-red');
    expect(result.triggered).toBe(false);
    expect(result.checkpointPath).toBeNull();
    expect(result.ratio).toBeCloseTo(0.95);
    expect(result.zone).toBe('red-line');
    expect(result.note).toContain('ratio=95.0% (zone=red-line)');
  });

  it('when tokens or capacity are invalid, should fall back to zero tokens and a 200k window', () => {
    // given: rows with non-numeric tokens, a non-positive capacity, and a non-finite token count
    // when: the ratio is computed for each
    // then: invalid values degrade to the documented defaults
    writeUsage('sess-token-string', '{"tokens":"many","capacityTokens":200000}\n');
    expect(hook('sess-token-string')).toMatchObject({ ratio: 0, zone: 'none' });

    writeUsage('sess-capacity-zero', '{"tokens":170000,"capacityTokens":0}\n');
    expect(hook('sess-capacity-zero')).toMatchObject({ ratio: 0.85, zone: 'pre-compact' });

    writeUsage('sess-capacity-negative', '{"tokens":170000,"capacityTokens":-1}\n');
    expect(hook('sess-capacity-negative')).toMatchObject({ ratio: 0.85, zone: 'pre-compact' });

    writeUsage('sess-capacity-string', '{"tokens":170000,"capacityTokens":"big"}\n');
    expect(hook('sess-capacity-string')).toMatchObject({ ratio: 0.85, zone: 'pre-compact' });

    writeUsage('sess-infinite', '{"tokens":1e999,"capacityTokens":200000}\n');
    expect(hook('sess-infinite')).toMatchObject({ ratio: 0, zone: 'none' });
  });

  it('when a row omits tokens, should compute a zero ratio', () => {
    // given: a usage row with only toolCalls and a custom capacity
    // when: the ratio is computed
    // then: missing tokens coerce to zero
    writeUsage('sess-no-tokens', '{"toolCalls":9,"capacityTokens":500000}\n');
    const result = hook('sess-no-tokens');
    expect(result.ratio).toBe(0);
    expect(result.zone).toBe('none');
  });
});

describe('integration — pre-compact zone writes a context-fill checkpoint', () => {
  it('when the ratio is in the 0.85–0.95 zone, should write a checkpoint and attach its path', () => {
    // given: 170k tokens on a 200k window (ratio 0.85)
    // when: the hook runs at a slice boundary
    // then: the envelope reports triggered and the checkpoint exists on disk
    writeUsage('sess-precompact', '{"tokens":170000,"capacityTokens":200000}\n');
    const result = hook('sess-precompact', 'rd:qa-handoff');

    expect(result.triggered).toBe(true);
    expect(result.zone).toBe('pre-compact');
    expect(result.ratio).toBe(0.85);
    expect(result.checkpointPath).not.toBeNull();
    expect(result.checkpointPath).toContain('/checkpoints/');
    expect(result.note).toContain(
      'Pre-compact checkpoint written at ratio=85.0% (zone=pre-compact). The LLM is still the decision-maker; the transition will proceed.'
    );

    const path = result.checkpointPath ?? '';
    expect(existsSync(path)).toBe(true);
    const snapshot = JSON.parse(readFileSync(path, 'utf8')) as {
      sessionId: string;
      reason: string;
      gitStatus: string;
      currentPlan: string;
    };
    expect(snapshot.sessionId).toBe('sess-precompact');
    expect(snapshot.reason).toBe('context-fill');
    expect(snapshot.gitStatus).toBe('preCompactCheckpoint: rd:qa-handoff');
    expect(snapshot.currentPlan).toBe('Slice boundary transition: rd:qa-handoff');
  });

  it('when a custom capacity puts tokens at 90 percent, should still write a checkpoint', () => {
    // given: 90k tokens on a custom 100k window (0.90)
    // when: the hook runs
    // then: the custom capacity is honored and the pre-compact branch fires
    writeUsage('sess-custom', '{"tokens":90000,"capacityTokens":100000}\n');
    const result = hook('sess-custom');
    expect(result.triggered).toBe(true);
    expect(result.ratio).toBeCloseTo(0.9);
    expect(result.zone).toBe('pre-compact');
    expect(result.checkpointPath).not.toBeNull();
  });
});

describe('a11y — the hook never throws and reports failures in the note', () => {
  it('when reading the input throws an Error, should return a failed note with ratio zero', () => {
    // given: an input whose projectRoot getter throws an Error
    // when: the hook runs
    // then: the catch path returns a non-triggered envelope with the error message
    const throwingInput = {
      get projectRoot(): string {
        throw new Error('boom');
      },
      sessionId: 'sess-x',
      transitionKey: 'rd:qa-handoff'
    };
    const result = maybePreCompactCheckpoint(throwingInput);
    expect(result).toEqual({
      triggered: false,
      checkpointPath: null,
      ratio: 0,
      zone: 'none',
      note: 'pre-compact hook failed: boom'
    });
  });

  it('when the thrown value is not an Error, should stringify it in the note', () => {
    // given: an input whose projectRoot getter throws a plain string
    // when: the hook runs
    // then: the note uses String(error) when no message is available
    const throwingInput = {
      get projectRoot(): string {
        throw 'plain-string';
      },
      sessionId: 'sess-x',
      transitionKey: 'rd:qa-handoff'
    };
    const result = maybePreCompactCheckpoint(throwingInput);
    expect(result.triggered).toBe(false);
    expect(result.note).toBe('pre-compact hook failed: plain-string');
  });
});
