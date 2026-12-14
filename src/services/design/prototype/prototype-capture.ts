/**
 * Capture one prototype viewport with the design package's own Chromium seam.
 *
 * The browser is opened by `launchLayoutBrowser` (or an injected fake), every
 * in-page request is judged by `shouldAllowRequest`, and the screenshot is
 * viewport-sized. A blank page, a login wall or a missing page capability is a
 * named refusal, never a silent pass. A storage state is loaded through a
 * browser context and its contents never leave that context.
 */
import { BROWSER_REUSE_HINT } from '../../../shared/chrome-bundles.js';
import {
  launchLayoutBrowser,
  type PlaywrightContext,
  type PlaywrightPage,
  type PlaywrightRoute,
  type Viewport
} from '../layout/layout-geometry.js';
import { settlePage } from '../layout/layout-readiness.js';
import { shouldAllowRequest } from './prototype-source.js';

export type PrototypeCaptureInput = {
  url: string;
  viewport: Viewport;
  projectRoot?: string;
  allowPrivateHosts: readonly string[];
  storageStatePath?: string;
  screenshotPath: string;
  launch?: () => Promise<PrototypeBrowser>;
};

/** The optional browser surface a fake may implement; absent methods are refusals. */
export type PrototypeBrowser = {
  newPage?: (options: {
    viewport: Viewport;
    deviceScaleFactor?: number;
  }) => Promise<PlaywrightPage>;
  newContext?: (options: {
    viewport: Viewport;
    deviceScaleFactor?: number;
    storageState?: string;
  }) => Promise<PlaywrightContext>;
  close?: () => Promise<void>;
};

export type PrototypeCaptureFailure = { ok: false; code: string; message: string };

export type PrototypeCaptureResult =
  | { ok: true; title: string; finalUrl: string; html: string; screenshotPath: string }
  | PrototypeCaptureFailure;

export const PROTOTYPE_CAPTURE_CODES = {
  failed: 'DESIGN_PROTOTYPE_CAPTURE_FAILED',
  blank: 'DESIGN_PROTOTYPE_BLANK',
  loginWall: 'DESIGN_PROTOTYPE_LOGIN_WALL'
} as const;

/** The visible-text length below which a password field reads as a login wall. */
const LOGIN_WALL_TEXT_LENGTH = 300;
const LOGIN_PATH = /\/(?:login|signin|sign-in|auth)(?:\/|$)/i;

/** The probe the capture evaluates after settling: visible text and a password field. */
export const PROTOTYPE_PROBE_SCRIPT = `(() => {
  const text = document.body ? (document.body.innerText || '') : '';
  return {
    textLength: text.trim().length,
    hasPassword: document.querySelector('input[type="password"]') !== null
  };
})()`;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function failed(message: string): PrototypeCaptureFailure {
  return { ok: false, code: PROTOTYPE_CAPTURE_CODES.failed, message };
}

/** Closing is hygiene, never evidence: a close failure cannot change the result. */
async function closeQuietly(close: () => Promise<void>): Promise<void> {
  try {
    await close();
  } catch {
    return;
  }
}

type Opened = { ok: true; page: PlaywrightPage; context: PlaywrightContext | null };

/** Open the page through a context when a storage state is supplied. */
async function openPage(
  browser: PrototypeBrowser,
  input: PrototypeCaptureInput
): Promise<Opened | PrototypeCaptureFailure> {
  const deviceScaleFactor = 1;
  if (input.storageStatePath !== undefined) {
    if (browser.newContext === undefined) {
      return failed('a storage state was supplied but the browser seam cannot open a context');
    }
    const context = await browser.newContext({
      viewport: input.viewport,
      deviceScaleFactor,
      storageState: input.storageStatePath
    });
    return { ok: true, page: await context.newPage(), context };
  }
  if (browser.newPage === undefined) {
    return failed('the browser seam cannot open a page');
  }
  return {
    ok: true,
    page: await browser.newPage({ viewport: input.viewport, deviceScaleFactor }),
    context: null
  };
}

/** Abort every subresource the policy refuses; a seam without `route` has none. */
async function registerRouteGuard(
  page: PlaywrightPage,
  allowPrivateHosts: readonly string[]
): Promise<void> {
  if (page.route === undefined) return;
  await page.route('**/*', (route: PlaywrightRoute) =>
    shouldAllowRequest(route.request().url(), allowPrivateHosts) ? route.continue() : route.abort()
  );
}

type Probe = { textLength: number; hasPassword: boolean };

async function readProbe(page: PlaywrightPage): Promise<Probe> {
  const raw = await page.evaluate<unknown>(PROTOTYPE_PROBE_SCRIPT);
  if (typeof raw !== 'object' || raw === null) return { textLength: 0, hasPassword: false };
  const row = raw as Record<string, unknown>;
  return {
    textLength: typeof row['textLength'] === 'number' ? row['textLength'] : 0,
    hasPassword: row['hasPassword'] === true
  };
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
}

function refusalOf(probe: Probe, finalUrl: string): PrototypeCaptureFailure | null {
  if (probe.textLength === 0) {
    return {
      ok: false,
      code: PROTOTYPE_CAPTURE_CODES.blank,
      message: 'the page rendered no visible text; a blank page is blocked, not a pass'
    };
  }
  const loginPath = LOGIN_PATH.test(pathOf(finalUrl));
  if (probe.hasPassword && (probe.textLength < LOGIN_WALL_TEXT_LENGTH || loginPath)) {
    return {
      ok: false,
      code: PROTOTYPE_CAPTURE_CODES.loginWall,
      message:
        'the page shows a password field on a login path or with little visible text; pass --storage-state from a signed-in browser to capture it'
    };
  }
  return null;
}

async function readHtml(page: PlaywrightPage): Promise<string> {
  if (page.content !== undefined) return page.content();
  return page.evaluate<string>('document.documentElement.outerHTML');
}

/** Run the capture on an opened page: guard, settle, judge, screenshot. */
async function captureOnPage(
  page: PlaywrightPage,
  input: PrototypeCaptureInput
): Promise<PrototypeCaptureResult> {
  await registerRouteGuard(page, input.allowPrivateHosts);
  await page.goto(input.url);
  await settlePage(page, false);
  const probe = await readProbe(page);
  const title = page.title === undefined ? '' : await page.title();
  const finalUrl = page.url === undefined ? input.url : page.url();
  const refusal = refusalOf(probe, finalUrl);
  if (refusal !== null) return refusal;
  const html = await readHtml(page);
  if (page.screenshot === undefined) {
    return failed('the browser seam cannot take a screenshot');
  }
  await page.screenshot({ path: input.screenshotPath, type: 'png' });
  return { ok: true, title, finalUrl, html, screenshotPath: input.screenshotPath };
}

/** Capture one viewport; every failure is a value and the browser is always closed. */
export async function capturePrototypePage(
  input: PrototypeCaptureInput
): Promise<PrototypeCaptureResult> {
  const launch = input.launch ?? (() => launchLayoutBrowser(input.projectRoot));
  let browser: PrototypeBrowser;
  try {
    browser = await launch();
  } catch (error) {
    return failed(
      `the capture browser could not launch (${errorText(error)}); ${BROWSER_REUSE_HINT}`
    );
  }
  let page: PlaywrightPage | null = null;
  let context: PlaywrightContext | null = null;
  try {
    const opened = await openPage(browser, input);
    if (!opened.ok) return opened;
    page = opened.page;
    context = opened.context;
    return await captureOnPage(page, input);
  } catch (error) {
    return failed(`the prototype capture could not read ${input.url} (${errorText(error)})`);
  } finally {
    const openedPage = page;
    const openedContext = context;
    if (openedPage !== null) await closeQuietly(() => openedPage.close());
    if (openedContext !== null) await closeQuietly(() => openedContext.close());
    await closeQuietly(() => browser.close?.() ?? Promise.resolve());
  }
}
