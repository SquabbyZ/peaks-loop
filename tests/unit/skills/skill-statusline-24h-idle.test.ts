// tests/unit/skills/skill-statusline-24h-idle.test.ts
//
// USER-REPORTED SYMPTOM (2026-12-03). `peaks statusline` rendered `[24h-idle]`
// for a session on `full-auto`: the state file is created at session init with
// `IDLE`, and the overlay was attached whenever the presence was active and the
// file existed. The suffix must appear only when 24h mode is actually engaged.
//
// THE RULE. `read24hOverlay` stays a pure data reader; `buildStatusLineModel`
// attaches `twentyFourHourState` only when the overlay's state is not `IDLE`.
// Every other persisted state still renders the suffix.
//
// Dimensions covered:
//   - behavior:    IDLE is not engaged; 24H_ACTIVE is
//   - render:      the model cell and the rendered line for both states
//   - integration: a real project root, a real binding, lease and state file
//   - a11y:        an IDLE file must not label a full-auto run as 24h

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  buildStatusLineModel,
  type StatusLineStdin
} from '~/src/services/skills/skill-statusline-service';
import { renderStatusLine } from '~/src/services/skills/skill-statusline-renderer';

declareDimensions('tests/unit/skills/skill-statusline-24h-idle.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const SID = '2026-12-03-session-statusline-24h';
const CALLER = 'b1d2d2c0-1111-4111-8111-111111111111';
const NOW_MS = Date.parse('2026-12-03T12:00:00.000Z');
const roots: string[] = [];

function makeProjectRoot(): string {
  const parent = mkdtempSync(join(tmpdir(), 'peaks-statusline-24h-idle-'));
  roots.push(parent);
  const root = join(parent, 'peaks-loop');
  mkdirSync(join(root, '.peaks'), { recursive: true });
  writeFileSync(join(root, '.peaks', 'config.json'), JSON.stringify({ schemaVersion: 1 }), 'utf8');
  return root;
}

function bindSession(projectRoot: string): void {
  const dir = join(projectRoot, '.peaks', '_runtime');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'session.json'), JSON.stringify({ sessionId: SID, projectRoot }), 'utf8');
}

function writeLease(projectRoot: string): void {
  const sessionDir = join(projectRoot, '.peaks', '_runtime', SID);
  const leaseDir = join(sessionDir, 'leases');
  mkdirSync(leaseDir, { recursive: true });
  const stamp = '2026-12-03T11:55:00.000Z';
  const lease = {
    callerId: CALLER,
    workflowId: 'wf-24h',
    graphRef: 'graphs/wf-24h.json',
    skill: 'peaks-code',
    depth: 0,
    startedAt: stamp,
    lastHeartbeat: '2026-12-03T11:59:00.000Z',
    status: 'running',
    mode: 'full-auto',
    schemaVersion: 1
  };
  // The legacy session-root marker and the canonical lease, as the presence
  // read's own fixtures write both.
  writeFileSync(
    join(sessionDir, `presence-${CALLER}-wf-24h.json`),
    JSON.stringify({ stub: true }),
    'utf8'
  );
  writeFileSync(join(leaseDir, `presence-${CALLER}-wf-24h.json`), JSON.stringify(lease), 'utf8');
}

function writeStateFile(projectRoot: string, state: string): void {
  const dir = join(projectRoot, '.peaks', '_runtime', SID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '24h-state.json'), JSON.stringify({ state }), 'utf8');
}

function stdinFor(projectRoot: string): StatusLineStdin {
  return {
    workspace: { current_dir: projectRoot },
    session_id: 'claude-code-outer-24h',
    caller_id: CALLER
  };
}

function withPinnedClock<T>(fn: () => T): T {
  vi.spyOn(Date, 'now').mockReturnValue(0);
  try {
    return fn();
  } finally {
    vi.restoreAllMocks();
  }
}

function renderFor(
  projectRoot: string,
  state: string
): { model: ReturnType<typeof buildStatusLineModel>; text: string } {
  writeLease(projectRoot);
  writeStateFile(projectRoot, state);
  const model = buildStatusLineModel(stdinFor(projectRoot), NOW_MS);
  const text = withPinnedClock(() => renderStatusLine(model, { capability: 'ansi-unicode' }));
  return { model, text };
}

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('Scenario: behavior — only an engaged 24h run owns the suffix', () => {
  it('when the state file is IDLE, should attach no overlay to an active presence', () => {
    // given: an active full-auto presence and a state file at IDLE
    // when: the statusline model is built
    // then: the presence is active but the 24h overlay is absent
    const projectRoot = makeProjectRoot();
    bindSession(projectRoot);
    const { model } = renderFor(projectRoot, 'IDLE');
    expect(model.state).toBe('active');
    expect(model.twentyFourHourState).toBeNull();
  });

  it('when the state file is 24H_ACTIVE, should attach the overlay', () => {
    // given: an active presence and a state file at 24H_ACTIVE
    // when: the statusline model is built
    // then: the engaged run's overlay is carried
    const projectRoot = makeProjectRoot();
    bindSession(projectRoot);
    const { model } = renderFor(projectRoot, '24H_ACTIVE');
    expect(model.twentyFourHourState?.state).toBe('24H_ACTIVE');
  });
});

describe('Scenario: render — the rendered line follows the engagement', () => {
  it('when the state file is IDLE, should render no 24h suffix', () => {
    // given: an active full-auto presence and a state file at IDLE
    // when: the status line is rendered
    // then: the line names the skill and mode but carries no 24h suffix
    const projectRoot = makeProjectRoot();
    bindSession(projectRoot);
    const { text } = renderFor(projectRoot, 'IDLE');
    expect(text).toContain('peaks-code');
    expect(text).toContain('full-auto');
    expect(text).not.toContain('[24h-');
  });

  it('when the state file is 24H_ACTIVE, should render the 24h suffix', () => {
    // given: an active presence and a state file at 24H_ACTIVE
    // when: the status line is rendered
    // then: the engaged run's suffix still rides the line
    const projectRoot = makeProjectRoot();
    bindSession(projectRoot);
    const { text } = renderFor(projectRoot, '24H_ACTIVE');
    expect(text).toContain('[24h-24h_active]');
  });
});

describe('Scenario: integration — the decision reads the real state file', () => {
  it('when the IDLE state file is deleted, should also render no suffix', () => {
    // given: an active presence with no state file at all
    // when: the status line is rendered
    // then: the absence of a run is not reported as an engaged one
    const projectRoot = makeProjectRoot();
    bindSession(projectRoot);
    writeLease(projectRoot);
    const model = buildStatusLineModel(stdinFor(projectRoot), NOW_MS);
    const text = withPinnedClock(() => renderStatusLine(model, { capability: 'ansi-unicode' }));
    expect(model.twentyFourHourState).toBeNull();
    expect(text).not.toContain('[24h-');
  });
});

describe('Scenario: a11y — an IDLE file must not mislabel a full-auto run', () => {
  it('when the run is full-auto with an IDLE file, should not claim 24h mode', () => {
    // given: a full-auto presence and a state file at IDLE
    // when: the status line is rendered
    // then: the line shows full-auto and no 24h token
    const projectRoot = makeProjectRoot();
    bindSession(projectRoot);
    const { text } = renderFor(projectRoot, 'IDLE');
    expect(text).toContain('[full-auto]');
    expect(text).not.toContain('[24h-');
  });
});
