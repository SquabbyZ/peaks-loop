// tests/unit/services/design/fidelity-oracle-branches.test.ts
//
// Branch coverage for the fidelity oracle's orchestration half: the layout
// capture wrapper, prototype/implementation planning refusals, capture
// failures, viewport holes, marker presence, both URL binding outcomes, and
// file-prototype serving (success, stale binding, capture failure, and server
// bind failure).
//
// Dimensions covered:
//   - behavior:    planning, capture, scoring, and binding decisions
//   - integration: the real loopback static server and temp prototype files
//   - a11y:        blocked / not-applicable reasons and their exact text
// Omitted:
//   - render: the oracle returns structured result objects and prints nothing

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  IMPLEMENTATION_URL,
  PROTOTYPE_URL,
  TOKENS,
  VIEWPORT,
  baseGeometry,
  captureBoth,
  disposeProjects,
  tempProject,
  writePrototype
} from '../../design/_fidelity-fixtures.js';

declareDimensions(
  'tests/unit/services/design/fidelity-oracle-branches.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the oracle returns structured result objects and prints nothing' }]
);

const geometryMock = vi.hoisted(() => ({ captureLayoutPage: vi.fn() }));
const serverMock = vi.hoisted(() => ({ fail: null as string | null }));

vi.mock('../../../../src/services/design/layout/layout-geometry.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/design/layout/layout-geometry.js')
    >();
  return { ...actual, captureLayoutPage: geometryMock.captureLayoutPage };
});

vi.mock(
  '../../../../src/services/design/layout/fidelity-static-server.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/design/layout/fidelity-static-server.js')
      >();
    return {
      ...actual,
      servePrototype: async (body: Buffer) =>
        serverMock.fail === null
          ? actual.servePrototype(body)
          : { ok: false as const, reason: serverMock.fail }
    };
  }
);

import {
  layoutCapture,
  runFidelityOracle,
  type FidelityCaptureFn,
  type FidelityOracleInput
} from '../../../../src/services/design/fidelity-oracle.js';
import { sha256Hex } from '../../../../src/services/design/fidelity-evidence.js';

type Geometry = ReturnType<typeof baseGeometry>;

const ownRoots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-fidelity-oracle-branches-'));
  ownRoots.push(root);
  return root;
}

function oracleInput(
  root: string,
  overrides: Partial<FidelityOracleInput> = {}
): FidelityOracleInput {
  return {
    projectRoot: root,
    app: null,
    route: '/',
    prototype: PROTOTYPE_URL,
    implementation: IMPLEMENTATION_URL,
    mode: 'prod',
    viewports: [VIEWPORT],
    tokens: TOKENS,
    priorSha256: null,
    capture: captureBoth(
      IMPLEMENTATION_URL,
      () => baseGeometry(),
      () => baseGeometry()
    ).capture,
    ...overrides
  };
}

function withoutMarkers(geometry: Geometry): Geometry {
  return {
    ...geometry,
    elements: geometry.elements.map((element) => {
      const copy = { ...element };
      delete copy.peaks;
      return copy;
    })
  };
}

function failingCapture(reason: string): FidelityCaptureFn {
  return async () => ({ ok: false, reason });
}

function failingImplementationCapture(): FidelityCaptureFn {
  return async (input) => {
    if (input.url === PROTOTYPE_URL) {
      return {
        ok: true,
        page: {
          geometry: {
            ...baseGeometry(input.viewport),
            route: input.route,
            viewport: input.viewport
          },
          html: ''
        }
      };
    }
    return { ok: false, reason: 'impl down' };
  };
}

function markerSplitCapture(): FidelityCaptureFn {
  return async (input) => {
    const base = baseGeometry(input.viewport);
    const geometry = input.url === PROTOTYPE_URL ? withoutMarkers(base) : base;
    return {
      ok: true,
      page: { geometry: { ...geometry, route: input.route, viewport: input.viewport }, html: '' }
    };
  };
}

function noMarkersCapture(): FidelityCaptureFn {
  return async (input) => ({
    ok: true,
    page: {
      geometry: {
        ...withoutMarkers(baseGeometry(input.viewport)),
        route: input.route,
        viewport: input.viewport
      },
      html: ''
    }
  });
}

beforeEach(() => {
  geometryMock.captureLayoutPage.mockReset();
  serverMock.fail = null;
});

afterEach(() => {
  disposeProjects();
  while (ownRoots.length > 0) rmSync(ownRoots.pop() as string, { recursive: true, force: true });
  serverMock.fail = null;
});

describe('Scenario: behavior — planning, capture, and marker branches', () => {
  it('when layoutCapture is called, should forward waitForMarkers as a boolean', async () => {
    // given: a mocked capture seam returning one page result
    // when: the wrapper is called with true, then with the flag omitted
    // then: the flag is normalised to true/false and the result is passed through
    const page = { ok: true as const, page: { geometry: baseGeometry(), html: '<main/>' } };
    geometryMock.captureLayoutPage.mockResolvedValue(page);
    const withFlag = await layoutCapture({
      route: '/',
      url: 'http://127.0.0.1:3000/',
      viewport: VIEWPORT,
      projectRoot: '/tmp/project',
      waitForMarkers: true
    });
    await layoutCapture({ route: '/', url: 'http://127.0.0.1:3000/', viewport: VIEWPORT });
    expect(withFlag).toBe(page);
    expect(geometryMock.captureLayoutPage).toHaveBeenNthCalledWith(1, {
      route: '/',
      url: 'http://127.0.0.1:3000/',
      viewport: VIEWPORT,
      projectRoot: '/tmp/project',
      waitForMarkers: true
    });
    expect(geometryMock.captureLayoutPage).toHaveBeenNthCalledWith(2, {
      route: '/',
      url: 'http://127.0.0.1:3000/',
      viewport: VIEWPORT,
      waitForMarkers: false
    });
  });

  it('when the prototype path is unreadable, should block as neither file nor URL', async () => {
    // given: a prototype value that is a missing local path
    // when: the oracle plans the run
    // then: classification refuses it as unreadable and blocks the run
    const root = tempRoot();
    const missing = join(root, 'missing-prototype.html');
    const result = await runFidelityOracle(oracleInput(root, { prototype: missing }));
    expect(result.verdict).toBe('blocked');
    expect(result.reason).toContain('neither a readable local file nor an http(s) URL');
  });

  it('when the implementation URL is malformed or untrusted, should block it', async () => {
    // given: implementation values rejected by URL scheme, credentials, and trust
    // when: each implementation is planned against a loopback prototype
    // then: each refusal names why the implementation URL is unusable
    const root = tempRoot();
    const cases: ReadonlyArray<readonly [string, RegExp]> = [
      ['not-a-url', /neither an absolute http\(s\) URL nor a local file/],
      ['ftp://example.com/', /must use http or https/],
      ['http://user:pass@127.0.0.1:3000/', /must not carry credentials/],
      ['http://example.com/', /outside the trust boundary/]
    ];
    for (const [implementation, message] of cases) {
      const result = await runFidelityOracle(
        oracleInput(root, { prototype: PROTOTYPE_URL, implementation })
      );
      expect(result.verdict, implementation).toBe('blocked');
      expect(result.reason).toMatch(message);
    }
  });

  it('when prototype capture fails, should block with the viewport and reason', async () => {
    // given: a capture seam that fails on the prototype page
    // when: the oracle captures the prototype
    // then: the blocked reason names the prototype capture and viewport
    const root = tempRoot();
    const result = await runFidelityOracle(
      oracleInput(root, { capture: failingCapture('proto down') })
    );
    expect(result.verdict).toBe('blocked');
    expect(result.reason).toBe('the prototype capture failed at 390x844 (proto down)');
  });

  it('when implementation capture fails, should block with the implementation reason', async () => {
    // given: a capture seam that succeeds for the prototype and fails for the implementation
    // when: the oracle captures both pages
    // then: the blocked reason names the implementation capture
    const root = tempRoot();
    const result = await runFidelityOracle(
      oracleInput(root, { capture: failingImplementationCapture() })
    );
    expect(result.verdict).toBe('blocked');
    expect(result.reason).toBe('the implementation capture failed at 390x844 (impl down)');
  });

  it('when a requested viewport entry is missing, should block with no capture', async () => {
    // given: a viewport list containing an undefined hole
    // when: the oracle tries to score the hole
    // then: scoring reports that no capture covered the viewport
    const root = tempRoot();
    const holes = [undefined] as unknown as FidelityOracleInput['viewports'];
    const result = await runFidelityOracle(oracleInput(root, { viewports: holes }));
    expect(result.verdict).toBe('blocked');
    expect(result.reason).toBe('a requested viewport produced no capture');
  });

  it('when neither capture carries object markers, should block on missing evidence', async () => {
    // given: capture output with every data-peaks-object marker removed
    // when: the oracle captures both sides
    // then: the blocked reason names the missing marker at the viewport
    const root = tempRoot();
    const result = await runFidelityOracle(oracleInput(root, { capture: noMarkersCapture() }));
    expect(result.verdict).toBe('blocked');
    expect(result.reason).toContain('neither capture declares data-peaks-object at 390x844');
  });

  it('when only the prototype lacks markers, should score a failure rather than block', async () => {
    // given: a prototype with no markers and an implementation with markers
    // when: the oracle captures and scores the pair
    // then: the run is scored and fails on the extra implementation objects
    const root = tempRoot();
    const result = await runFidelityOracle(oracleInput(root, { capture: markerSplitCapture() }));
    expect(result.verdict).toBe('fail');
    expect(result.reason).toBeNull();
    expect(result.failures.some((failure) => failure.failureClass === 'extra-object')).toBe(true);
  });

  it('when a prior URL prototype hash differs, should block as stale', async () => {
    // given: a URL prototype and a recorded hash from an earlier run
    // when: the oracle compares the recorded hash with the fresh capture
    // then: the stale verdict records the binding and both hashes in the reason
    const root = tempRoot();
    const result = await runFidelityOracle(oracleInput(root, { priorSha256: 'recorded-old-sha' }));
    expect(result.verdict).toBe('blocked');
    expect(result.reason).toContain('recorded sha256 recorded-old-sha');
    expect(result.reason).toContain('now ');
    expect(result.prototype?.kind).toBe('url');
    expect(result.prototype?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(result.implementation).toEqual({ url: IMPLEMENTATION_URL });
  });

  it('when the prior URL hash matches the fresh capture, should score normally', async () => {
    // given: a first run that establishes the prototype hash
    // when: a second run carries that recorded hash
    // then: the binding matches and the run is assembled instead of blocked
    const root = tempRoot();
    const first = await runFidelityOracle(oracleInput(root));
    const recorded = first.prototype?.sha256 ?? '';
    const second = await runFidelityOracle(oracleInput(root, { priorSha256: recorded }));
    expect(recorded).toMatch(/^[0-9a-f]{64}$/);
    expect(second.verdict).toBe('pass');
    expect(second.reason).toBeNull();
    expect(second.prototype?.sha256).toBe(recorded);
  });
});

describe('Scenario: integration — file prototypes and the static server', () => {
  it('when a file prototype matches its prior hash, should serve, capture, and pass', async () => {
    // given: a readable prototype file whose sha256 matches the prior binding
    // when: the oracle runs with the recorded hash
    // then: the file is bound and served on loopback and the pair passes
    const root = tempProject();
    const prototypePath = writePrototype(root, '<html>prototype</html>');
    const sha = sha256Hex(readFileSync(prototypePath));
    const result = await runFidelityOracle(
      oracleInput(root, { prototype: prototypePath, priorSha256: sha })
    );
    expect(result.verdict).toBe('pass');
    expect(result.prototype?.kind).toBe('file');
    expect(result.prototype?.ref).toBe(prototypePath);
    expect(result.prototype?.sha256).toBe(sha);
    expect(result.prototype?.served?.loopback).toBe(true);
    expect(result.prototype?.served?.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    expect(result.implementation).toEqual({ url: IMPLEMENTATION_URL });
  });

  it('when a file prototype changed since the prior run, should block before capturing', async () => {
    // given: a prototype file and a prior hash that no longer matches it
    // when: the oracle plans the run with the old hash
    // then: the stale binding is blocked with no capture and no served URL
    const root = tempProject();
    const prototypePath = writePrototype(root, '<html>changed</html>');
    const run = captureBoth(
      IMPLEMENTATION_URL,
      () => baseGeometry(),
      () => baseGeometry()
    );
    const result = await runFidelityOracle(
      oracleInput(root, {
        prototype: prototypePath,
        priorSha256: 'old-file-sha',
        capture: run.capture
      })
    );
    expect(result.verdict).toBe('blocked');
    expect(result.reason).toContain('recorded sha256 old-file-sha');
    expect(result.prototype?.served).toBeNull();
    expect(result.prototype?.kind).toBe('file');
    expect(run.calls()).toBe(0);
  });

  it('when file capture fails after serving, should block and still close the server', async () => {
    // given: a readable prototype file and a capture seam that fails
    // when: the file is served and the capture fails
    // then: the blocked result is bound to the served prototype with the failure reason
    const root = tempProject();
    const prototypePath = writePrototype(root, '<html>fail</html>');
    const result = await runFidelityOracle(
      oracleInput(root, { prototype: prototypePath, capture: failingCapture('browser down') })
    );
    expect(result.verdict).toBe('blocked');
    expect(result.reason).toBe('the prototype capture failed at 390x844 (browser down)');
    expect(result.prototype?.kind).toBe('file');
    expect(result.prototype?.served?.loopback).toBe(true);
    expect(result.implementation).toEqual({ url: IMPLEMENTATION_URL });
  });

  it('when the prototype static server cannot bind, should block without a binding', async () => {
    // given: a readable prototype file and a static server that fails to bind
    // when: the oracle tries to serve the file
    // then: the serve failure blocks the run and no prototype is bound
    const root = tempRoot();
    const prototypePath = join(root, 'prototype.html');
    writeFileSync(prototypePath, '<html>no server</html>', 'utf8');
    serverMock.fail = 'bind refused';
    const result = await runFidelityOracle(oracleInput(root, { prototype: prototypePath }));
    expect(result.verdict).toBe('blocked');
    expect(result.reason).toBe('bind refused');
    expect(result.prototype).toBeNull();
    expect(result.implementation).toBeNull();
  });
});

describe('Scenario: a11y — not-applicable and missing-implementation messages', () => {
  it('when no prototype is supplied, should report not-applicable with an explanation', async () => {
    // given: null, empty, and blank prototype values
    // when: each run is planned
    // then: the verdict is not-applicable with the standard explanation
    const root = tempRoot();
    for (const prototype of [null, '', '   ']) {
      const result = await runFidelityOracle(oracleInput(root, { prototype }));
      expect(result.verdict, String(prototype)).toBe('not-applicable');
      expect(result.reason).toBe(
        'no --prototype was supplied, so the route has no prototype to compare'
      );
      expect(result.prototype).toBeNull();
      expect(result.implementation).toBeNull();
    }
  });

  it('when a prototype is given without an implementation, should block and say so', async () => {
    // given: null and blank implementation values with a supplied prototype
    // when: each run is planned
    // then: the refusal explains the missing implementation
    const root = tempRoot();
    for (const implementation of [null, '   ']) {
      const result = await runFidelityOracle(oracleInput(root, { implementation }));
      expect(result.verdict, String(implementation)).toBe('blocked');
      expect(result.reason).toBe('a --prototype was supplied without --implementation');
      expect(result.prototype).toBeNull();
      expect(result.implementation).toBeNull();
    }
  });
});
