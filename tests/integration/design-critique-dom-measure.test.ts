/**
 * The real-browser half of the measured DOM facts: serve one static page, load
 * it through the production adapter and demand the measured contrast, type and
 * spacing come back. When Chromium is not installed the adapter's blocked
 * `DESIGN_CRITIQUE_URL_LAUNCH` value is asserted instead of silently passing.
 */
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { captureDomMeasure } from '../../src/services/design/dom-measure-capture.js';

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>measured</title>
<style>
  body { margin: 0; background: #ffffff; font-family: Arial, sans-serif; }
  h1 { font-size: 32px; font-weight: 700; color: #111111; margin: 24px; }
  p { font-size: 16px; color: #999999; margin: 14px; }
  section { padding: 16px; }
</style></head><body>
<section><h1>Quarterly report</h1><p>Low contrast body copy on a plain background.</p></section>
</body></html>`;

let server: Server;
let url = '';

beforeAll(async () => {
  server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(PAGE);
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('the fixture has no port');
  url = `http://127.0.0.1:${String(address.port)}/`;
});

afterAll(() => {
  server.close();
});

describe('(integration) the measured DOM facts from a real render', () => {
  it('when a static page renders in Chromium, should measure contrast, type and spacing', async () => {
    // given: a page with a 32px heading and 16px low-contrast body copy
    // when: the production adapter measures it at 1280x800
    // then: the failing contrast pair and the type/spacing facts are real
    const result = await captureDomMeasure({ url });
    if (!result.ok) {
      expect(result.failure.code).toBe('DESIGN_CRITIQUE_URL_LAUNCH');
      expect(result.failure.nextActions.join(' ')).toContain('CHROME_PATH');
      expect(result.failure.nextActions.join(' ')).toContain('Playwright MCP');
      return;
    }
    const { measurement } = result;
    expect(measurement.viewport).toEqual({ width: 1280, height: 800 });
    expect(measurement.elements).toBeGreaterThan(0);
    expect(measurement.contrast.pairs).toBeGreaterThanOrEqual(2);
    expect(measurement.contrast.failures).toBeGreaterThanOrEqual(1);
    expect(measurement.type.sizes).toContain(16);
    expect(measurement.type.sizes).toContain(32);
    expect(measurement.type.bodySize).toBe(16);
    expect(measurement.spacing.values.length).toBeGreaterThan(0);
    expect(measurement.alignment.measured).toBe(true);
  }, 120_000);
});
