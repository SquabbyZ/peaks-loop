// tests/unit/services/artifacts/repair-cycle-service.test.ts
//
// Coverage for getRepairCycleStatus: real on-disk artifact lookup, session-id
// scoping, repair-note parsing (spellings, malformed lines, duplicate cycles,
// zero/non-finite cycles), CRLF bodies, cap arithmetic and missing artifacts.
//
// Dimensions covered: behavior, integration, render.
// Omitted: a11y (returns a structured machine report with no human-facing
// message or exit code).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { getRepairCycleStatus } from '../../../../src/services/artifacts/repair-cycle-service.js';

declareDimensions(
  'tests/unit/services/artifacts/repair-cycle-service.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason: 'returns a structured machine report with no human-facing message or exit code'
    }
  ]
);

const SESSION = 'sess-repair';
const REQUEST_ID = 'repair-fixture';
const FILE_NAME = '001-repair-fixture.md';
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-repair-cycle-'));
  roots.push(root);
  return root;
}

function writeArtifact(
  root: string,
  body: string,
  options: { session?: string; role?: string; fileName?: string } = {}
): string {
  const dir = join(
    root,
    '.peaks',
    '_runtime',
    options.session ?? SESSION,
    options.role ?? 'rd',
    'requests'
  );
  mkdirSync(dir, { recursive: true });
  const path = join(dir, options.fileName ?? FILE_NAME);
  writeFileSync(path, body, 'utf8');
  return path;
}

const STANDARD_BODY = [
  '# RD Request',
  '',
  '- session: writer-session',
  '- state: qa-handoff',
  '- type: feature',
  '',
  '- transition note (2026-05-25T08:00:00.000Z): QA return-to-rd cycle 1: failing items A, B',
  '- transition note (2026-05-25T09:00:00.000Z): QA cycle 2: regression in module X',
  '- transition note (2026-05-25T10:00:00.000Z): QA return-to-rd cycle 1: duplicate note'
].join('\n');

describe('integration — real request artifact lookup', () => {
  it('when an RD artifact records repair cycles, should count distinct cycles with defaults', async () => {
    // given: an RD artifact with three notes covering cycles 1, 2 and a duplicate 1
    // when: getRepairCycleStatus runs without sessionId or maxCycles
    // then: two distinct cycles are counted against the default cap of three
    const root = makeRoot();
    const path = writeArtifact(root, STANDARD_BODY);

    const report = await getRepairCycleStatus({ projectRoot: root, requestId: REQUEST_ID });

    expect(report).not.toBeNull();
    expect(report?.requestId).toBe(REQUEST_ID);
    expect(report?.sessionId).toBe(SESSION);
    expect(report?.path).toBe(path);
    expect(report?.cycleCount).toBe(2);
    expect(report?.maxCycles).toBe(3);
    expect(report?.remaining).toBe(1);
    expect(report?.atCap).toBe(false);
    expect(report?.blocked).toBe(false);
    expect(report?.entries).toEqual([
      { cycle: 1, timestamp: '2026-05-25T08:00:00.000Z', reason: 'failing items A, B' },
      { cycle: 2, timestamp: '2026-05-25T09:00:00.000Z', reason: 'regression in module X' },
      { cycle: 1, timestamp: '2026-05-25T10:00:00.000Z', reason: 'duplicate note' }
    ]);
  });

  it('when a sessionId option is supplied, should resolve the artifact in that session', async () => {
    // given: an artifact stored under the named session directory
    // when: getRepairCycleStatus runs with that sessionId and a larger maxCycles
    // then: the report reflects the override cap and remaining cycles
    const root = makeRoot();
    writeArtifact(root, STANDARD_BODY);

    const report = await getRepairCycleStatus({
      projectRoot: root,
      requestId: REQUEST_ID,
      sessionId: SESSION,
      maxCycles: 5
    });

    expect(report?.sessionId).toBe(SESSION);
    expect(report?.maxCycles).toBe(5);
    expect(report?.remaining).toBe(3);
    expect(report?.atCap).toBe(false);
  });

  it('when cycles reach or exceed maxCycles, should mark the report blocked with zero remaining', async () => {
    // given: a two-cycle artifact
    // when: getRepairCycleStatus runs with maxCycles=2 and maxCycles=0
    // then: both are at cap and remaining is clamped at zero
    const root = makeRoot();
    writeArtifact(root, STANDARD_BODY);

    const atTwo = await getRepairCycleStatus({
      projectRoot: root,
      requestId: REQUEST_ID,
      maxCycles: 2
    });
    const atZero = await getRepairCycleStatus({
      projectRoot: root,
      requestId: REQUEST_ID,
      maxCycles: 0
    });

    expect(atTwo?.cycleCount).toBe(2);
    expect(atTwo?.remaining).toBe(0);
    expect(atTwo?.atCap).toBe(true);
    expect(atTwo?.blocked).toBe(true);
    expect(atZero?.remaining).toBe(0);
    expect(atZero?.atCap).toBe(true);
    expect(atZero?.blocked).toBe(true);
  });

  it('when the request artifact is absent, should return null for missing or wrong-role files', async () => {
    // given: roots with no runtime layout, only a qa artifact, and an unrelated rd file
    // when: getRepairCycleStatus looks up the request
    // then: every lookup returns null
    const emptyRoot = makeRoot();
    const wrongRoleRoot = makeRoot();
    writeArtifact(wrongRoleRoot, STANDARD_BODY, { role: 'qa' });
    const unrelatedRoot = makeRoot();
    writeArtifact(unrelatedRoot, STANDARD_BODY, { fileName: '001-other-request.md' });

    expect(
      await getRepairCycleStatus({ projectRoot: emptyRoot, requestId: REQUEST_ID })
    ).toBeNull();
    expect(
      await getRepairCycleStatus({
        projectRoot: wrongRoleRoot,
        requestId: REQUEST_ID,
        sessionId: SESSION
      })
    ).toBeNull();
    expect(
      await getRepairCycleStatus({ projectRoot: unrelatedRoot, requestId: REQUEST_ID })
    ).toBeNull();
  });
});

describe('behavior — repair note parsing', () => {
  it('when lines are malformed or cycles are invalid, should ignore them', async () => {
    // given: a body mixing irrelevant lines, cycle 0, an infinite cycle number and valid notes
    // when: getRepairCycleStatus runs
    // then: only valid cycles 3 and 4 are recorded
    const root = makeRoot();
    const invalidInfinite = '9'.repeat(400);
    writeArtifact(
      root,
      [
        '# RD Request',
        '- state: qa-handoff',
        '- transition note (2026-05-25T08:00:00.000Z): QA cycle 0: zero is ignored',
        `- transition note (2026-05-25T08:01:00.000Z): QA cycle ${invalidInfinite}: too big`,
        '- transition note (2026-05-25T08:02:00.000Z): unrelated transition',
        'random prose line',
        '',
        '  - transition note (2026-05-25T08:03:00.000Z): QA cycle 3',
        '- transition note (2026-05-25T08:04:00.000Z): qa return-to-rd cycle 4: trimmed reason   '
      ].join('\n')
    );

    const report = await getRepairCycleStatus({ projectRoot: root, requestId: REQUEST_ID });

    expect(report?.entries).toEqual([
      { cycle: 3, timestamp: '2026-05-25T08:03:00.000Z', reason: '' },
      { cycle: 4, timestamp: '2026-05-25T08:04:00.000Z', reason: 'trimmed reason' }
    ]);
    expect(report?.cycleCount).toBe(2);
  });

  it('when the artifact body uses CRLF, should parse notes without carriage returns', async () => {
    // given: an artifact whose lines are CRLF-terminated
    // when: getRepairCycleStatus runs
    // then: the reason is trimmed cleanly and the cycle is counted
    const root = makeRoot();
    writeArtifact(
      root,
      [
        '# RD Request',
        '- state: qa-handoff',
        '- transition note (2026-05-25T11:00:00.000Z): QA return-to-rd cycle 1: crlf reason',
        ''
      ].join('\r\n')
    );

    const report = await getRepairCycleStatus({ projectRoot: root, requestId: REQUEST_ID });

    expect(report?.entries).toEqual([
      { cycle: 1, timestamp: '2026-05-25T11:00:00.000Z', reason: 'crlf reason' }
    ]);
    expect(report?.cycleCount).toBe(1);
    expect(report?.remaining).toBe(2);
  });

  it('when an artifact has no repair notes, should report zero cycles and full remaining', async () => {
    // given: an artifact with no transition notes
    // when: getRepairCycleStatus runs
    // then: cycleCount is zero, remaining equals maxCycles and blocked is false
    const root = makeRoot();
    writeArtifact(root, '# RD Request\n- state: qa-handoff\n');

    const report = await getRepairCycleStatus({ projectRoot: root, requestId: REQUEST_ID });

    expect(report?.entries).toEqual([]);
    expect(report?.cycleCount).toBe(0);
    expect(report?.remaining).toBe(3);
    expect(report?.atCap).toBe(false);
    expect(report?.blocked).toBe(false);
  });
});

describe('render — repair report shape', () => {
  it('when a report is returned, should expose all nine report keys and entry fields', async () => {
    // given: an artifact with one repair cycle
    // when: getRepairCycleStatus returns
    // then: the report and entry carry exactly the documented keys
    const root = makeRoot();
    writeArtifact(
      root,
      '# RD Request\n- transition note (2026-05-25T12:00:00.000Z): QA cycle 1: one reason\n'
    );

    const report = await getRepairCycleStatus({ projectRoot: root, requestId: REQUEST_ID });

    expect(Object.keys(report ?? {}).sort()).toEqual([
      'atCap',
      'blocked',
      'cycleCount',
      'entries',
      'maxCycles',
      'path',
      'remaining',
      'requestId',
      'sessionId'
    ]);
    expect(Object.keys(report?.entries[0] ?? {}).sort()).toEqual(['cycle', 'reason', 'timestamp']);
  });
});
