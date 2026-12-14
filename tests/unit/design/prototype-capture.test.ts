// tests/unit/design/prototype-capture.test.ts
//
// The prototype capture: one viewport screenshot, the blank/login-wall guard,
// the storage-state context and the in-page private-host abort.
//
// Dimensions covered:
//   - behavior:    capture success and the refusal matrix
//   - integration: a real screenshot file on disk, a fake browser/page seam
//   - a11y:        every refusal is a stable code with a sentence
//   - render:      omitted — the capture returns a value, not printed output
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import type {
  PlaywrightPage,
  PlaywrightRoute
} from '../../../src/services/design/layout/layout-geometry.js';
import {
  PROTOTYPE_CAPTURE_CODES,
  PROTOTYPE_PROBE_SCRIPT,
  capturePrototypePage,
  type PrototypeBrowser
} from '../../../src/services/design/prototype/prototype-capture.js';

declareDimensions(
  'tests/unit/design/prototype-capture.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the capture returns a value; the CLI renders the envelope' }]
);

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function root(): string {
  const created = mkdtempSync(join(tmpdir(), 'peaks-prototype-capture-'));
  roots.push(created);
  return created;
}

type FakePageOptions = {
  textLength?: number;
  hasPassword?: boolean;
  url?: string;
  title?: string;
  html?: string;
  screenshot?: boolean;
};

type RouteHandler = (route: PlaywrightRoute) => void | Promise<void>;

function fakePage(options: FakePageOptions): {
  page: PlaywrightPage;
  calls: { handler: RouteHandler | null };
} {
  const textLength = options.textLength ?? 120;
  const hasPassword = options.hasPassword ?? false;
  const html = options.html ?? '<html><body>hello</body></html>';
  const calls: { handler: RouteHandler | null } = { handler: null };
  const page = {
    goto: async () => undefined,
    evaluate: async <T>(script: string): Promise<T> => {
      if (script === PROTOTYPE_PROBE_SCRIPT) {
        return { textLength, hasPassword } as unknown as T;
      }
      return html as unknown as T;
    },
    close: async () => undefined,
    title: async () => options.title ?? 'Prototype',
    url: () => options.url ?? 'http://localhost:5173/',
    content: async () => html,
    route: async (_pattern: string, handler: RouteHandler) => {
      calls.handler = handler;
    },
    ...(options.screenshot === false
      ? {}
      : {
          screenshot: async (screenshot: { path: string }) => {
            writeFileSync(screenshot.path, 'png');
          }
        })
  };
  return { page, calls };
}

function browserWith(page: PlaywrightPage): PrototypeBrowser {
  return { newPage: async () => page, close: async () => undefined };
}

describe('Scenario: behavior — capture and the refusal matrix', () => {
  it('when a page renders text, should write a viewport screenshot and return the title and html', async () => {
    // given: a page that renders visible text
    // when: the prototype is captured
    // then: the screenshot exists and the title and html are returned
    const dir = root();
    const { page } = fakePage({ textLength: 120 });
    const result = await capturePrototypePage({
      url: 'http://localhost:5173/',
      viewport: { width: 1280, height: 800 },
      allowPrivateHosts: [],
      screenshotPath: join(dir, '1280x800.png'),
      launch: async () => browserWith(page)
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.title).toBe('Prototype');
      expect(result.html).toContain('hello');
      expect(existsSync(result.screenshotPath)).toBe(true);
    }
  });

  it('when a page renders no visible text, should block it as blank', async () => {
    // given: a page with no visible text
    // when: the prototype is captured
    // then: the result is blank, not a pass
    const { page } = fakePage({ textLength: 0 });
    const result = await capturePrototypePage({
      url: 'http://localhost:5173/',
      viewport: { width: 390, height: 844 },
      allowPrivateHosts: [],
      screenshotPath: join(root(), '390x844.png'),
      launch: async () => browserWith(page)
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(PROTOTYPE_CAPTURE_CODES.blank);
  });

  it('when a page has a password field and a short body, should block it as a login wall', async () => {
    // given: a 100-character login page with a password field
    // when: the prototype is captured
    // then: the result is a login wall
    const { page } = fakePage({ textLength: 100, hasPassword: true });
    const result = await capturePrototypePage({
      url: 'http://localhost:5173/',
      viewport: { width: 390, height: 844 },
      allowPrivateHosts: [],
      screenshotPath: join(root(), '390x844.png'),
      launch: async () => browserWith(page)
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(PROTOTYPE_CAPTURE_CODES.loginWall);
  });

  it('when a long page sits on a login path with a password field, should block it as a login wall', async () => {
    // given: a text-rich page at /login with a password field
    // when: the prototype is captured
    // then: the final path alone is enough to refuse it
    const { page } = fakePage({
      textLength: 900,
      hasPassword: true,
      url: 'http://localhost:5173/login'
    });
    const result = await capturePrototypePage({
      url: 'http://localhost:5173/',
      viewport: { width: 834, height: 1112 },
      allowPrivateHosts: [],
      screenshotPath: join(root(), '834x1112.png'),
      launch: async () => browserWith(page)
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(PROTOTYPE_CAPTURE_CODES.loginWall);
  });

  it('when a 300-character public page has a password field, should not call it a login wall', async () => {
    // given: a page exactly at the visible-text threshold
    // when: the prototype is captured
    // then: the strict threshold leaves it as a normal capture
    const { page } = fakePage({ textLength: 300, hasPassword: true });
    const result = await capturePrototypePage({
      url: 'http://localhost:5173/',
      viewport: { width: 1280, height: 800 },
      allowPrivateHosts: [],
      screenshotPath: join(root(), '1280x800.png'),
      launch: async () => browserWith(page)
    });
    expect(result.ok).toBe(true);
  });
});

describe('Scenario: integration — the browser seam', () => {
  it('when the browser cannot launch, should return the named failure with the reuse hint', async () => {
    // given: a launcher that throws
    // when: the prototype is captured
    // then: the failure names CHROME_PATH and Playwright MCP reuse
    const result = await capturePrototypePage({
      url: 'http://localhost:5173/',
      viewport: { width: 390, height: 844 },
      allowPrivateHosts: [],
      screenshotPath: join(root(), '390x844.png'),
      launch: async (): Promise<PrototypeBrowser> => {
        throw new Error('no chromium binary');
      }
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe(PROTOTYPE_CAPTURE_CODES.failed);
      expect(result.message).toContain('CHROME_PATH');
      expect(result.message).toContain('Playwright MCP');
    }
  });

  it('when the browser cannot take a screenshot, should refuse instead of returning a pass', async () => {
    // given: a page without a screenshot method
    // when: the prototype is captured
    // then: the capture is a failure, not an empty success
    const { page } = fakePage({ screenshot: false });
    const result = await capturePrototypePage({
      url: 'http://localhost:5173/',
      viewport: { width: 390, height: 844 },
      allowPrivateHosts: [],
      screenshotPath: join(root(), '390x844.png'),
      launch: async () => browserWith(page)
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(PROTOTYPE_CAPTURE_CODES.failed);
  });

  it('when a storage state is supplied, should load it through a browser context', async () => {
    // given: a storage-state file and a browser with a context seam
    // when: the prototype is captured
    // then: the context receives the storage state
    const dir = root();
    const statePath = join(dir, 'state.json');
    writeFileSync(statePath, JSON.stringify({ cookies: [], origins: [] }));
    const { page } = fakePage({ textLength: 400 });
    const newContext = vi.fn(async () => ({
      newPage: async () => page,
      close: async () => undefined
    }));
    const result = await capturePrototypePage({
      url: 'http://localhost:5173/',
      viewport: { width: 390, height: 844 },
      allowPrivateHosts: [],
      storageStatePath: statePath,
      screenshotPath: join(dir, '390x844.png'),
      launch: async () => ({ newContext, close: async () => undefined })
    });
    expect(result.ok).toBe(true);
    expect(newContext).toHaveBeenCalledWith(expect.objectContaining({ storageState: statePath }));
  });

  it('when a storage state is supplied but the seam has no context, should refuse', async () => {
    // given: a state file and a browser that cannot open a context
    // when: the prototype is captured
    // then: the capture fails rather than capturing anonymously
    const { page } = fakePage({ textLength: 400 });
    const result = await capturePrototypePage({
      url: 'http://localhost:5173/',
      viewport: { width: 390, height: 844 },
      allowPrivateHosts: [],
      storageStatePath: 'state.json',
      screenshotPath: join(root(), '390x844.png'),
      launch: async () => browserWith(page)
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('context');
  });
});

describe('Scenario: a11y — the in-page request guard', () => {
  it('when a metadata subresource and a public subresource are requested, should abort the first and continue the second', async () => {
    // given: a capture that registered the route guard
    // when: two request URLs are judged
    // then: metadata aborts and the public URL continues
    const { page, calls } = fakePage({ textLength: 120 });
    await capturePrototypePage({
      url: 'http://localhost:5173/',
      viewport: { width: 390, height: 844 },
      allowPrivateHosts: ['192.168.1.10'],
      screenshotPath: join(root(), '390x844.png'),
      launch: async () => browserWith(page)
    });
    const handler = calls.handler;
    expect(handler).not.toBeNull();
    if (handler === null) return;
    const metadata = {
      request: () => ({ url: () => 'http://169.254.169.254/latest/meta-data' }),
      abort: vi.fn(async () => undefined),
      continue: vi.fn(async () => undefined)
    };
    const publicAsset = {
      request: () => ({ url: () => 'https://cdn.example.com/app.css' }),
      abort: vi.fn(async () => undefined),
      continue: vi.fn(async () => undefined)
    };
    await handler(metadata);
    await handler(publicAsset);
    expect(metadata.abort).toHaveBeenCalledTimes(1);
    expect(metadata.continue).not.toHaveBeenCalled();
    expect(publicAsset.continue).toHaveBeenCalledTimes(1);
    expect(publicAsset.abort).not.toHaveBeenCalled();
  });

  it('when a login wall is refused, should carry a stable code and a next action', async () => {
    // given: a short page with a password field
    // when: the prototype is captured
    // then: the declared code and a message that names the storage state
    const { page } = fakePage({ textLength: 40, hasPassword: true });
    const result = await capturePrototypePage({
      url: 'http://localhost:5173/',
      viewport: { width: 390, height: 844 },
      allowPrivateHosts: [],
      screenshotPath: join(root(), '390x844.png'),
      launch: async () => browserWith(page)
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(Object.values(PROTOTYPE_CAPTURE_CODES)).toContain(result.code);
      expect(result.message).toContain('storage-state');
    }
  });
});
