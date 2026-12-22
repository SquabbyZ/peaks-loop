// tests/unit/cli/commands/workspace/helpers.test.ts
//
// Shared workspace helpers: the hooks-decision marker (read validation and
// write shape) and the yes/no stdin prompt (TTY answers, non-TTY fallback and
// the 30-second timeout).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../../_setup/tmp-workspace.js';
import {
  HOOKS_DECISION_REL_PATH,
  promptYesNo,
  readDecisionMarker,
  writeDecisionMarker,
  type HooksDecisionMarker
} from '../../../../../src/cli/commands/workspace/helpers.js';

const control = vi.hoisted(() => ({
  answer: '' as string | undefined,
  questions: [] as string[],
  closed: 0
}));

vi.mock('node:readline', () => ({
  createInterface: () => ({
    question: (question: string, callback: (answer: string) => void) => {
      control.questions.push(question);
      if (control.answer !== undefined) callback(control.answer);
    },
    close: () => {
      control.closed += 1;
    }
  })
}));

declareDimensions('tests/unit/cli/commands/workspace/helpers.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const ws = withTmpWorkspacePerTest('peaks-workspace-helpers-');
const savedTty = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');

function setStdinTty(value: boolean): void {
  Object.defineProperty(process.stdin, 'isTTY', { value, configurable: true, writable: true });
}

function restoreStdinTty(): void {
  if (savedTty === undefined) Reflect.deleteProperty(process.stdin, 'isTTY');
  else Object.defineProperty(process.stdin, 'isTTY', savedTty);
}

function markerPath(root: string): string {
  return join(root, HOOKS_DECISION_REL_PATH);
}

function writeRawMarker(root: string, raw: string): void {
  const path = markerPath(root);
  mkdirSync(join(root, '.peaks'), { recursive: true });
  writeFileSync(path, raw, 'utf8');
}

afterEach(() => {
  restoreStdinTty();
  vi.useRealTimers();
  control.answer = '';
  control.questions = [];
  control.closed = 0;
});

describe('(behavior) readDecisionMarker validation', () => {
  it('when the marker file is missing, should return null', () => {
    // given: a fresh project root with no .peaks directory
    // when: readDecisionMarker runs
    // then: it reports no marker
    expect(readDecisionMarker(ws().path)).toBeNull();
  });

  it('when the marker file is not valid JSON, should return null', () => {
    // given: a marker file holding malformed JSON
    // when: readDecisionMarker parses it
    // then: the parse failure is swallowed into null
    writeRawMarker(ws().path, '{not json');
    expect(readDecisionMarker(ws().path)).toBeNull();
  });

  it('when any marker field has the wrong shape, should return null', () => {
    // given: markers with wrong version, decision, decidedAt or scope
    // when: readDecisionMarker validates each
    // then: every invalid marker is rejected
    const root = ws().path;
    writeRawMarker(
      root,
      JSON.stringify({ version: 2, decision: 'installed', decidedAt: 't', scope: 'project' })
    );
    expect(readDecisionMarker(root)).toBeNull();
    writeRawMarker(
      root,
      JSON.stringify({ version: 1, decision: 'maybe', decidedAt: 't', scope: 'project' })
    );
    expect(readDecisionMarker(root)).toBeNull();
    writeRawMarker(
      root,
      JSON.stringify({ version: 1, decision: 'installed', decidedAt: 7, scope: 'project' })
    );
    expect(readDecisionMarker(root)).toBeNull();
    writeRawMarker(
      root,
      JSON.stringify({ version: 1, decision: 'installed', decidedAt: 't', scope: 'user' })
    );
    expect(readDecisionMarker(root)).toBeNull();
  });

  it('when a complete project or global marker is present, should return it', () => {
    // given: two valid markers differing only in decision and scope
    // when: readDecisionMarker reads each
    // then: the validated marker fields are returned
    const root = ws().path;
    writeRawMarker(
      root,
      JSON.stringify({
        version: 1,
        decision: 'installed',
        decidedAt: '2026-12-01T00:00:00.000Z',
        scope: 'project'
      })
    );
    expect(readDecisionMarker(root)).toEqual({
      version: 1,
      decision: 'installed',
      decidedAt: '2026-12-01T00:00:00.000Z',
      scope: 'project'
    });
    writeRawMarker(
      root,
      JSON.stringify({
        version: 1,
        decision: 'skipped',
        decidedAt: '2026-12-02T00:00:00.000Z',
        scope: 'global'
      })
    );
    expect(readDecisionMarker(root)).toEqual({
      version: 1,
      decision: 'skipped',
      decidedAt: '2026-12-02T00:00:00.000Z',
      scope: 'global'
    });
  });
});

describe('(render) writeDecisionMarker file shape', () => {
  it('when written, should produce a version-1 project marker with an ISO decision time', () => {
    // given: a project root with no marker
    // when: writeDecisionMarker records a skipped decision
    // then: the file is indented JSON ending in a newline with the promised shape
    const root = ws().path;
    writeDecisionMarker(root, 'skipped');
    const raw = readFileSync(markerPath(root), 'utf8');
    expect(raw.endsWith('\n')).toBe(true);
    const parsed = JSON.parse(raw) as HooksDecisionMarker;
    expect(parsed).toMatchObject({ version: 1, decision: 'skipped', scope: 'project' });
    expect(Number.isFinite(Date.parse(parsed.decidedAt))).toBe(true);
  });
});

describe('(integration) writeDecisionMarker round trip', () => {
  it('when the .peaks directory is absent, should create it and round-trip readDecisionMarker', () => {
    // given: a fresh workspace with no .peaks directory
    // when: writeDecisionMarker writes an installed decision
    // then: .peaks exists, the file is named per the constant, and reading returns it
    const root = ws().path;
    expect(existsSync(join(root, '.peaks'))).toBe(false);
    writeDecisionMarker(root, 'installed');
    expect(existsSync(markerPath(root))).toBe(true);
    const marker = readDecisionMarker(root);
    expect(marker?.decision).toBe('installed');
    expect(marker?.scope).toBe('project');
  });
});

describe('(a11y) promptYesNo human answers', () => {
  it('when stdin is not a TTY, should resolve null without prompting', async () => {
    // given: stdin marked as not a TTY
    // when: promptYesNo runs
    // then: it resolves null and asks nothing
    setStdinTty(false);
    await expect(promptYesNo('Install hooks?')).resolves.toBeNull();
    expect(control.questions).toEqual([]);
  });

  it.each([
    ['empty', '', true],
    ['y', 'y', true],
    ['YES', '  YES  ', true],
    ['n', 'n', false],
    ['No', 'No', false],
    ['unrecognized', 'maybe', false]
  ])(
    'when a TTY user answers %s, should resolve the yes/no decision',
    async (_label, answer, expected) => {
      // given: stdin is a TTY and the prompt answers with the case
      // when: promptYesNo runs
      // then: the normalized answer maps to the expected boolean
      setStdinTty(true);
      control.answer = answer;
      await expect(promptYesNo('Install hooks?')).resolves.toBe(expected);
      expect(control.questions).toEqual(['Install hooks?']);
      expect(control.closed).toBeGreaterThan(0);
    }
  );

  it('when the TTY user never answers, should time out and resolve null', async () => {
    // given: stdin is a TTY and no answer arrives
    // when: 30 seconds elapse on fake timers
    // then: the prompt closes and resolves null
    setStdinTty(true);
    control.answer = undefined;
    vi.useFakeTimers();
    const pending = promptYesNo('Install hooks?');
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(pending).resolves.toBeNull();
    expect(control.questions).toEqual(['Install hooks?']);
    expect(control.closed).toBeGreaterThan(0);
  });
});
