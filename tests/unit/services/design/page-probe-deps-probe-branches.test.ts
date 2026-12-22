// tests/unit/services/design/page-probe-deps-probe-branches.test.ts
//
// Branch coverage for `buildPageProbe` with a mocked designlang CLI and a
// mocked Stage A fetch: default session fallback, route-marker lookup through
// a multi-entry map, an unparsable URL, null entry path, identity failure
// result without prune metadata, capture-dir refusal and the success spread.
//
// Dimensions covered:
//   - behavior:    probe branching and result shape
//   - integration: real temp project/capture directories through node:fs
//   - render:      observation and refusal text
//
// Omitted:
//   - a11y: the result is a structured observation or refusal record

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { rgbPng } from '../../design/_png-bytes.js';
import {
  CAPTURE_TIMEOUT_MS,
  IDENTITY_TIMEOUT_MS
} from '../../../../src/services/design/page-capture.js';
import type { EngineAvailability } from '../../../../src/services/design/engine-status.js';

const mocks = vi.hoisted(() => ({
  runDesignlang: vi.fn(),
  fetchPageHttp: vi.fn()
}));

vi.mock('../../../../src/services/design/designlang.js', async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    '../../../../src/services/design/designlang.js'
  );
  return { ...actual, runDesignlang: mocks.runDesignlang };
});

vi.mock('../../../../src/services/design/page-probe-http.js', async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    '../../../../src/services/design/page-probe-http.js'
  );
  return { ...actual, fetchPageHttp: mocks.fetchPageHttp };
});

import { buildPageProbe, probeSlug } from '../../../../src/services/design/page-probe-deps.js';

declareDimensions(
  'tests/unit/services/design/page-probe-deps-probe-branches.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'the probe returns structured observation or refusal records' }]
);

const AVAILABLE: EngineAvailability = {
  available: true,
  version: '13.4.1',
  entryPath: '/opt/designlang/bin/design-extract.js',
  browserReady: true,
  browserKind: 'system-chrome',
  codes: []
};

const URL = 'https://example.com/ledger?tab=open';
const roots: string[] = [];
const calls: Array<{ args: readonly string[]; timeoutMs?: number }> = [];

afterEach(() => {
  mocks.runDesignlang.mockReset();
  mocks.fetchPageHttp.mockReset();
  calls.length = 0;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-probe-branch-'));
  roots.push(root);
  return root;
}

function writeText(root: string, rel: string, text: string): void {
  const path = join(root, rel);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text, 'utf8');
}

function setHttp(url: string): void {
  mocks.fetchPageHttp.mockResolvedValue({
    status: 200,
    finalUrl: url,
    textChars: 500,
    hasPasswordField: false
  });
}

function writeCapture(args: readonly string[]): void {
  const outDir = args[args.indexOf('-o') + 1] ?? '';
  mkdirSync(join(outDir, 'screenshots'), { recursive: true });
  writeFileSync(
    join(outDir, 'screenshots', 'full-page.png'),
    rgbPng({
      width: 100,
      height: 100,
      pixel: (x) => (x < 50 ? [14, 114, 188] : [255, 101, 104])
    })
  );
}

function installDesignlang(opts: { identityFails?: boolean } = {}): void {
  mocks.runDesignlang.mockImplementation(
    async (input: { args: readonly string[]; timeoutMs?: number }) => {
      calls.push({
        args: [...input.args],
        ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs })
      });
      if (input.args[0] === 'stats') {
        return {
          exitCode: 0,
          stdout: JSON.stringify({ fontFamilyCount: 2, typeScale: 4 }),
          stderr: '',
          timedOut: false
        };
      }
      if (input.args.includes('--screenshots')) {
        writeCapture(input.args);
        return { exitCode: 0, stdout: 'full-page.png\n', stderr: '', timedOut: false };
      }
      if (opts.identityFails === true) {
        return { exitCode: 1, stdout: 'not json', stderr: '', timedOut: false };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          meta: { title: 'Ledger' },
          voice: { sampleHeadings: ['Ledger'] },
          components: { inputs: { count: 0 } }
        }),
        stderr: '',
        timedOut: false
      };
    }
  );
}

function captureOutDir(): string {
  const shot = calls.find((call) => call.args.includes('--screenshots'));
  return shot?.args[shot.args.indexOf('-o') + 1] ?? '';
}

describe('Scenario: integration — buildPageProbe success and defaults', () => {
  it('when sessionId and designRoot are omitted, should use local session, budgets and prune metadata', async () => {
    // given: a temp root, a mocked rendered page and a mocked designlang
    // when: buildPageProbe runs the URL
    // then: the probe passes, writes under the local session dir and reports prune results
    const root = workspace();
    installDesignlang();
    setHttp(URL);
    const result = await buildPageProbe({ availability: AVAILABLE, projectRoot: root })(URL);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);
    expect(result.observation.route).toEqual({ kind: 'inert' });
    expect(result.pruned).toEqual({ removed: [], failed: 0 });
    expect(captureOutDir()).toBe(
      join(root, '.peaks', '_runtime', 'local', 'design', 'probe', probeSlug(URL))
    );
    expect(calls[0]?.timeoutMs).toBeUndefined();
    expect(calls[1]?.timeoutMs).toBe(IDENTITY_TIMEOUT_MS);
    expect(calls[2]?.timeoutMs).toBe(CAPTURE_TIMEOUT_MS);
  });

  it('when designRoot declares a marker under a non-first matching key, should pass the observed marker', async () => {
    // given: a paved road whose first marker route differs and whose second matches the URL path
    // when: buildPageProbe runs with an identity heading that shows the marker
    // then: the probe passes as a declared-marker observation with an explicit session dir
    const root = workspace();
    writeText(
      root,
      join('design', 'paved-road.json'),
      JSON.stringify({ routeMarkers: { '/other': 'Wrong', '/ledger?tab=9': 'Ledger' } })
    );
    installDesignlang();
    setHttp(URL);
    const result = await buildPageProbe({
      availability: AVAILABLE,
      projectRoot: root,
      sessionId: 'sid-route',
      designRoot: join(root, 'design')
    })(URL);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);
    expect(result.observation.route).toEqual({ kind: 'declared-marker' });
    expect(captureOutDir()).toBe(
      join(root, '.peaks', '_runtime', 'sid-route', 'design', 'probe', probeSlug(URL))
    );
  });

  it('when the URL cannot be parsed, should ignore declared markers and pass as inert', async () => {
    // given: a paved road declaring a marker and a URL that URL.canParse rejects
    // when: buildPageProbe runs that URL
    // then: no marker is looked up, the page still passes and the route is inert
    const root = workspace();
    writeText(
      root,
      join('design', 'paved-road.json'),
      JSON.stringify({ routeMarkers: { '/': 'Ledger' } })
    );
    installDesignlang();
    setHttp('not-a-url');
    const result = await buildPageProbe({
      availability: AVAILABLE,
      projectRoot: root,
      sessionId: 'sid-invalid',
      designRoot: join(root, 'design')
    })('not-a-url');
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);
    expect(result.observation.route).toEqual({ kind: 'inert' });
  });
});

describe('Scenario: behavior — buildPageProbe refusal branches', () => {
  it('when entryPath is null, should block on stats without spawning designlang', async () => {
    // given: an availability record with a null entry path and a reachable page
    // when: buildPageProbe runs
    // then: the synthetic NOT_AVAILABLE result blocks as unusable and nothing spawns
    const root = workspace();
    installDesignlang();
    setHttp(URL);
    const result = await buildPageProbe({
      availability: { ...AVAILABLE, available: false, entryPath: null },
      projectRoot: root,
      sessionId: 'sid-null'
    })(URL);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected block');
    expect(result.code).toBe('DESIGN_PAGE_UNUSABLE');
    expect(result.message).toContain('designlang stats exited -1 without a JSON document');
    expect(mocks.runDesignlang).not.toHaveBeenCalled();
  });

  it('when identity extraction fails, should return a block result without prune metadata', async () => {
    // given: designlang stats succeeds but the identity extract prints no JSON
    // when: buildPageProbe runs
    // then: the unusable block carries the identity failure and no pruned field
    const root = workspace();
    installDesignlang({ identityFails: true });
    setHttp(URL);
    const result = await buildPageProbe({
      availability: AVAILABLE,
      projectRoot: root,
      sessionId: 'sid-ident-fail'
    })(URL);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected block');
    expect(result.message).toContain('the page identity could not be read');
    expect('pruned' in result).toBe(false);
    expect(calls.some((call) => call.args.includes('--screenshots'))).toBe(false);
  });

  it('when the session id is unsafe, should block before any designlang call', async () => {
    // given: a session id containing a path separator
    // when: buildPageProbe runs
    // then: capture-dir resolution refuses and designlang is never called
    const root = workspace();
    installDesignlang();
    setHttp(URL);
    const result = await buildPageProbe({
      availability: AVAILABLE,
      projectRoot: root,
      sessionId: 'bad/sid'
    })(URL);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected block');
    expect(result.code).toBe('DESIGN_PAGE_UNUSABLE');
    expect(result.message).toContain('probe capture directory could not be resolved');
    expect(mocks.runDesignlang).not.toHaveBeenCalled();
  });
});
