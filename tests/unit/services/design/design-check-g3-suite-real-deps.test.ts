// tests/unit/services/design/design-check-g3-suite-real-deps.test.ts
//
// The real-dependency path of completeG3: it builds its own suite deps from a
// temp project (engine contract, render URL, paved road, exemplars, session
// rubric file), while the two spawning arms (page probe and fidelity run) are
// replaced with hermetic mocks so no designlang process or browser is launched.
//
// Dimensions:
//   - behavior:    guarded candidate URL, probe ordering, rubric read and acceptance
//   - integration: real temp project, engine.json, baseline and rubric files
//   - render:      the g3_exemplar slot attached to the result
//   - a11y:        OMITTED — the result is machine data, not a human message surface

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { DesignCheckResult } from '../../../../src/services/design/design-check.js';
import {
  EMPTY_G3_EXEMPLAR,
  completeG3,
  type G3CheckInput
} from '../../../../src/services/design/design-check-g3-suite.js';
import type { PageProbeResult } from '../../../../src/services/design/page-probe.js';

const held = vi.hoisted(() => ({
  probeContexts: [] as unknown[],
  probeCalls: [] as string[],
  probeBlocked: false,
  fidelityCalls: [] as Array<Record<string, unknown>>
}));

vi.mock('../../../../src/services/design/page-probe-deps.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/design/page-probe-deps.js')>();
  return {
    ...actual,
    buildGatedPageProbe: (context: Parameters<typeof actual.buildGatedPageProbe>[0]) => {
      held.probeContexts.push(context);
      return async (url: string): Promise<PageProbeResult> => {
        held.probeCalls.push(url);
        if (held.probeBlocked) {
          return {
            ok: false,
            code: 'DESIGN_PAGE_UNUSABLE',
            message: 'the candidate page rendered no text'
          };
        }
        return {
          ok: true,
          observation: {
            status: 200,
            finalUrl: url,
            textChars: 695,
            hasPasswordField: false,
            fontFamilyCount: 2,
            typeScale: 4,
            paint: { nonModalPct: 5.5, quantisedColours: 1579, luminanceStd: 20.19 },
            route: { kind: 'inert' },
            identityElapsedMs: 3_000,
            captureElapsedMs: 2_000,
            elapsedMs: 5_000
          }
        };
      };
    }
  };
});

vi.mock('../../../../src/services/design/fidelity.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/design/fidelity.js')>();
  return {
    ...actual,
    runFidelity: async (input: Parameters<typeof actual.runFidelity>[0]) => {
      held.fidelityCalls.push(input as unknown as Record<string, unknown>);
      return {
        ok: true as const,
        score: 92,
        visual: 91,
        motion: 94,
        grade: 'A',
        generatedAt: '2026-11-24T00:00:00.000Z',
        reportPath: 'fidelity.json'
      };
    }
  };
});

declareDimensions(
  'tests/unit/services/design/design-check-g3-suite-real-deps.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'the result is machine data, not a human-facing message surface' }]
);

const BASELINE = 'http://127.0.0.1:4311/';
const CANDIDATE = 'http://127.0.0.1:4312/';
const roots: string[] = [];
const savedDesignUrl = process.env['PEAKS_DESIGN_URL'];

beforeEach(() => {
  delete process.env['PEAKS_DESIGN_URL'];
  held.probeContexts.splice(0);
  held.probeCalls.splice(0);
  held.fidelityCalls.splice(0);
  held.probeBlocked = false;
});

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

afterAll(() => {
  if (savedDesignUrl === undefined) delete process.env['PEAKS_DESIGN_URL'];
  else process.env['PEAKS_DESIGN_URL'] = savedDesignUrl;
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-g3-real-'));
  roots.push(root);
  mkdirSync(join(root, 'design'), { recursive: true });
  writeFileSync(
    join(root, 'design', 'paved-road.json'),
    JSON.stringify({ pageRoots: ['src/routes'] }),
    'utf8'
  );
  return root;
}

function contractRootOf(root: string) {
  return { appRoot: root, designRoot: join(root, 'design'), appRelPath: '' };
}

function baseResult(): DesignCheckResult {
  return {
    schemaVersion: 1,
    rid: 'r1',
    verdict: 'pass',
    surface: { isUi: true, reasons: ['changed: src/routes/index.tsx'] },
    checks: {
      g1_source: { status: 'pass', findings: [] },
      g2_render: { status: 'pass', pages: 1, evidence: ['ok'] },
      g3_exemplar: EMPTY_G3_EXEMPLAR
    },
    findings: [],
    coverage: null
  };
}

function writeEngine(root: string, render: Record<string, unknown>): void {
  writeFileSync(
    join(root, 'design', 'engine.json'),
    JSON.stringify({ schemaVersion: 1, render }),
    'utf8'
  );
}

function writeBaseline(root: string, route = '/', slug = 'root', sessionId = 'sid-1'): void {
  const dir = join(root, '.peaks', '_runtime', sessionId, 'design', 'baseline');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${slug}.json`),
    JSON.stringify({ schemaVersion: 1, route, baseCommit: 'abc1234', baselineUrl: BASELINE }),
    'utf8'
  );
}

function writeExemplar(root: string): void {
  const dir = join(root, 'design', 'exemplars', 'list');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'meta.json'), JSON.stringify({ route: '/', sourceFile: 'list.tsx' }));
  writeFileSync(join(dir, 'list.tsx'), 'export {};', 'utf8');
}

function writeRubric(root: string, sessionId = 'sid-1'): void {
  const dir = join(root, '.peaks', '_runtime', sessionId, 'design');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'rubric-r1.json'),
    JSON.stringify({
      schemaVersion: 1,
      rid: 'r1',
      archetype: 'list',
      dimensions: { layout: 3, type: 3, color: 3, states: 3, responsive: 3, a11y: 3 }
    }),
    'utf8'
  );
}

function inputFor(root: string, overrides: Partial<G3CheckInput> = {}): G3CheckInput {
  return {
    projectRoot: root,
    changedFiles: ['src/routes/index.tsx'],
    sessionId: 'sid-1',
    rid: 'r1',
    ...overrides
  };
}

describe('Scenario: integration — the suite builds real deps from the project', () => {
  it('when design/engine.json is missing, should block with the contract code before probing', async () => {
    // given: a temp project with a recorded baseline and no engine contract
    // when: G3 completes without injected deps
    // then: candidate URL resolution blocks and the probe is never called
    const root = makeRoot();
    writeBaseline(root);
    const result = await completeG3(inputFor(root), baseResult(), contractRootOf(root));

    expect(held.probeContexts).toHaveLength(1);
    expect(held.probeCalls).toEqual([]);
    expect(held.fidelityCalls).toEqual([]);
    expect(result.verdict).toBe('blocked');
    expect(result.errorCode).toBe('DESIGN_CONTRACT_INVALID');
    expect(result.message).toContain('design/engine.json is invalid');
  });

  it('when the engine has a trusted URL and the probe succeeds, should run fidelity and carry evidence', async () => {
    // given: a valid engine URL, a registered exemplar, a recorded baseline and no rubric file
    // when: G3 completes without injected deps
    // then: the probe runs first, fidelity compares the URLs and G3b blocks on the missing rubric
    const root = makeRoot();
    writeEngine(root, { url: BASELINE });
    writeBaseline(root);
    writeExemplar(root);
    const result = await completeG3(inputFor(root), baseResult(), contractRootOf(root));

    expect(held.probeCalls).toEqual([BASELINE]);
    expect(held.fidelityCalls).toEqual([
      {
        projectRoot: root,
        appRoot: root,
        sessionId: 'sid-1',
        baselineUrl: BASELINE,
        candidateUrl: BASELINE,
        min: 90
      }
    ]);
    expect(result.verdict).toBe('pass');
    const run = result.checks.g3_exemplar.g3a[0];
    expect(run).toMatchObject({
      status: 'pass',
      route: '/',
      probeMs: 5000,
      routeEvidence: 'route /: inert (no routeMarkers entry)'
    });
    expect(result.checks.g3_exemplar.g3b[0]).toMatchObject({
      route: '/',
      status: 'blocked',
      code: 'DESIGN_RUBRIC_MISSING'
    });
  });

  it('when an explicit URL and a rubric file exist with no session id, should use the local session', async () => {
    // given: a local-session baseline and rubric, an exemplar and an explicit candidate URL
    // when: G3 completes with no session id or URL in engine.json
    // then: the local session rubric is read and G3b warns below threshold
    const root = makeRoot();
    writeEngine(root, { url: null, port: 0 });
    writeBaseline(root, '/', 'root', 'local');
    writeExemplar(root);
    writeRubric(root, 'local');
    const result = await completeG3(
      {
        projectRoot: root,
        changedFiles: ['src/routes/index.tsx'],
        rid: 'r1',
        url: CANDIDATE
      },
      baseResult(),
      contractRootOf(root)
    );

    expect(held.probeCalls).toEqual([CANDIDATE]);
    expect(result.verdict).toBe('pass');
    expect(result.checks.g3_exemplar.g3b[0]).toMatchObject({
      route: '/',
      status: 'warn',
      reason: 'below-threshold',
      total: 24
    });
  });

  it('when the engine records no URL and no port, should block with the missing-URL code', async () => {
    // given: a valid engine with render.url null and port 0 plus a recorded baseline
    // when: G3 completes without injected deps
    // then: URL resolution blocks before the probe runs
    const root = makeRoot();
    writeEngine(root, { url: null, port: 0 });
    writeBaseline(root);
    const result = await completeG3(inputFor(root), baseResult(), contractRootOf(root));

    expect(held.probeCalls).toEqual([]);
    expect(held.fidelityCalls).toEqual([]);
    expect(result.verdict).toBe('blocked');
    expect(result.errorCode).toBe('DESIGN_RENDER_URL_MISSING');
  });
});

describe('Scenario: behavior — guarded URLs and probe outcomes', () => {
  it('when a derived route cannot resolve against the base URL, should block as untrusted', async () => {
    // given: a changed path whose derived route is an invalid URL host
    // when: G3 completes without injected deps
    // then: the candidate resolver returns an untrusted-URL block naming the route
    const root = makeRoot();
    writeEngine(root, { url: BASELINE });
    writeBaseline(root, '//[bad', 'bad');
    const result = await completeG3(
      inputFor(root, { changedFiles: ['src/routes//[bad.tsx'] }),
      baseResult(),
      contractRootOf(root)
    );

    expect(held.probeCalls).toEqual([]);
    expect(result.verdict).toBe('blocked');
    expect(result.errorCode).toBe('DESIGN_URL_UNTRUSTED');
    expect(result.message).toBe('The route //[bad could not be resolved against the render URL.');
  });

  it('when the usability probe refuses the candidate, should block without calling fidelity', async () => {
    // given: a recorded baseline and a probe that reports an unusable page
    // when: G3 completes without injected deps
    // then: G3a blocks with the probe code and no fidelity run happens
    const root = makeRoot();
    writeEngine(root, { url: BASELINE });
    writeBaseline(root);
    held.probeBlocked = true;
    const result = await completeG3(inputFor(root), baseResult(), contractRootOf(root));

    expect(held.fidelityCalls).toEqual([]);
    expect(result.verdict).toBe('blocked');
    expect(result.errorCode).toBe('DESIGN_PAGE_UNUSABLE');
    expect(result.checks.g3_exemplar.g3a[0]).toEqual({
      status: 'blocked',
      route: '/',
      code: 'DESIGN_PAGE_UNUSABLE',
      message: 'the candidate page rendered no text'
    });
  });
});

describe('Scenario: render — the attached slot and acceptance fields', () => {
  it('when changedFiles is absent, should attach the empty slot and never build deps', async () => {
    // given: a project input with no changed file list
    // when: G3 completes without injected deps
    // then: the empty slot is attached and no probe is built
    const root = makeRoot();
    const result = await completeG3(
      { projectRoot: root, sessionId: 'sid-1', rid: 'r1' },
      baseResult(),
      contractRootOf(root)
    );

    expect(result.checks.g3_exemplar).toEqual(EMPTY_G3_EXEMPLAR);
    expect(held.probeContexts).toEqual([]);
  });

  it('when an accepted skip passes without a session or note, should record a null accepter', async () => {
    // given: skipExemplar with no session id, no accept note and no changed files
    // when: G3 completes
    // then: acceptedBy is null and acceptedNote is absent
    const root = makeRoot();
    const result = await completeG3(
      {
        projectRoot: root,
        changedFiles: [],
        skipExemplar: true
      },
      baseResult(),
      contractRootOf(root)
    );

    expect(result.verdict).toBe('pass');
    expect(result.acceptedBy).toBeNull();
    expect(Object.prototype.hasOwnProperty.call(result, 'acceptedNote')).toBe(false);
  });
});
