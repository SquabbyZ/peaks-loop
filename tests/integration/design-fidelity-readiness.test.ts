/**
 * The readiness gate against a real browser: a client-rendered page that adds
 * its markers after 700ms must be measured after that render, while a page that
 * never declares a marker must still fail rather than be excused by the wait.
 */
import { createServer, type Server } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  layoutCapture,
  runFidelityOracle,
  type FidelityCaptureFn
} from '../../src/services/design/fidelity-oracle.js';
import type { Viewport } from '../../src/services/design/layout/layout-geometry.js';
import { readSpacingTokens } from '../../src/services/design/layout/layout-tokens.js';

const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), '../fixtures/design/layout');
const TOKENS = readSpacingTokens(FIXTURES);
const VIEWPORT: Viewport = { width: 390, height: 844 };
const TIMEOUT_MS = 120_000;

const STYLE = '<style>main{display:block;padding-left:16px}</style>';
const MARKUP =
  '<main data-peaks-object="chunk-workbench"><div data-peaks-object="title">Chunks</div></main>';
const STATIC_PAGE =
  `<!doctype html><html><head><meta charset="utf-8">${STYLE}</head>` +
  `<body>${MARKUP}</body></html>`;
const DELAYED_PAGE =
  `<!doctype html><html><head><meta charset="utf-8">${STYLE}</head>` +
  '<body><div id="root"></div><script>setTimeout(function(){' +
  `document.getElementById("root").innerHTML = ${JSON.stringify(MARKUP)};}, 700);` +
  '</script></body></html>';
const EMPTY_PAGE =
  `<!doctype html><html><head><meta charset="utf-8">${STYLE}</head>` +
  '<body><main>nothing yet</main></body></html>';

const pages = new Map<string, string>();
let server: Server;
let base = '';

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = (request.url ?? '/').split('?')[0] ?? '/';
    const body = pages.get(path);
    if (body === undefined) {
      response.writeHead(404);
      response.end('not found');
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(body);
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address();
  if (address === null || typeof address === 'string')
    throw new Error('the fixture server has no port');
  base = `http://127.0.0.1:${String(address.port)}`;
});

afterAll(() => {
  server.close();
});

function serve(path: string, html: string): string {
  pages.set(path, html);
  return `${base}${path}`;
}

function oracleInput(prototype: string, implementation: string, capture: FidelityCaptureFn) {
  return {
    projectRoot: FIXTURES,
    app: null,
    route: '/',
    prototype,
    implementation,
    mode: 'prod' as const,
    viewports: [VIEWPORT],
    tokens: TOKENS,
    priorSha256: null,
    capture
  };
}

describe('(integration) capturing a client-rendered page', () => {
  it(
    'when the implementation renders its markers after 700ms, should pair them and pass',
    async () => {
      // given: a static prototype and an implementation that injects its markers after a delay
      // when: the fidelity oracle captures both through the production seam
      // then: both sides request the marker wait, pair the objects and pass
      const requested: boolean[] = [];
      const capture: FidelityCaptureFn = async (input) => {
        requested.push(input.waitForMarkers === true);
        return layoutCapture(input);
      };
      const prototype = serve('/static.html', STATIC_PAGE);
      const implementation = serve('/delayed.html', DELAYED_PAGE);
      const result = await runFidelityOracle(oracleInput(prototype, implementation, capture));
      expect(result.verdict).toBe('pass');
      expect(result.viewports[0]).toMatchObject({ paired: 2, missing: 0 });
      expect(requested).toEqual([true, true]);
    },
    TIMEOUT_MS
  );

  it(
    'when the implementation never declares a marker, should still fail and name the wait',
    async () => {
      // given: the same static prototype and an implementation with no marker at all
      // when: the oracle captures both through the production seam
      // then: the verdict is fail and every missing object names the timed-out wait
      const prototype = serve('/static.html', STATIC_PAGE);
      const implementation = serve('/empty.html', EMPTY_PAGE);
      const result = await runFidelityOracle(oracleInput(prototype, implementation, layoutCapture));
      expect(result.verdict).toBe('fail');
      expect(result.viewports[0]).toMatchObject({ paired: 0, missing: 2 });
      const missing = result.failures.filter(
        (failure) => failure.failureClass === 'missing-object'
      );
      expect(missing).toHaveLength(2);
      for (const failure of missing) {
        expect(failure.actual).toContain('readiness waited');
        expect(failure.actual).toContain('none appeared');
      }
    },
    TIMEOUT_MS
  );
});
