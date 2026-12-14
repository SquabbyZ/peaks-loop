/**
 * The browser adapter for the measured DOM facts: open the URL in the same
 * Chromium stack the layout capture uses, wait for the page to settle, run the
 * single measurement script and return the mapped facts.
 *
 * A launch, navigation or evaluation failure is a blocked `DESIGN_CRITIQUE_URL_*`
 * value with a next action — never a pass and never a zero. The URL is sanitised
 * (userinfo and query/hash dropped) before it reaches any message.
 */
import { BROWSER_REUSE_HINT } from '../../shared/chrome-bundles.js';
import {
  DOM_MEASURE_SCRIPT,
  DOM_MEASURE_VIEWPORT,
  summarizeDomMeasure,
  type DomMeasurement,
  type RawDomMeasure
} from './dom-measure.js';
import {
  launchLayoutBrowser,
  type PlaywrightBrowser,
  type Viewport
} from './layout/layout-geometry.js';
import { settlePage } from './layout/layout-readiness.js';
import { SCREENSHOT_CRITIQUE_CODES } from './screenshot-critique-schema.js';
import { redactUrl } from './url-redact.js';

const BROWSER_REUSE_ACTION = `${BROWSER_REUSE_HINT} Then retry the critique.`;

/** The page surface the measurement needs; the real Playwright page matches it. */
type MeasurePage = {
  goto(url: string): Promise<unknown>;
  evaluate<T>(expression: string): Promise<T>;
  screenshot?(options: { path: string; type: 'png' }): Promise<unknown>;
  close(): Promise<void>;
};

export type DomMeasureFailure = {
  code: string;
  message: string;
  nextActions: string[];
};

export type DomMeasureResult =
  { ok: true; measurement: DomMeasurement } | { ok: false; failure: DomMeasureFailure };

export type DomMeasureInput = {
  url: string;
  viewport?: Viewport;
  projectRoot?: string;
  /** When set, save a PNG of the settled page at that viewport before closing. */
  screenshotPath?: string;
  /** Injected by a test so no unit test launches a browser. */
  launch?: () => Promise<PlaywrightBrowser>;
};

/** Remove userinfo and any query/hash, so a credential or secret is never echoed. */
export function sanitizeUrlForMessage(value: string): string {
  const redacted = redactUrl(value);
  const cut = ['?', '#'].map((token) => redacted.indexOf(token)).filter((index) => index >= 0);
  if (cut.length === 0) return redacted;
  return `${redacted.slice(0, Math.min(...cut))} (query omitted)`;
}

function isHttpUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol;
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

function blocked(
  code: string,
  message: string,
  nextActions: string[] = []
): Extract<DomMeasureResult, { ok: false }> {
  return { ok: false, failure: { code, message, nextActions } };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function closeQuietly(close: () => Promise<void>): Promise<void> {
  try {
    await close();
  } catch {
    return;
  }
}

/** Measure one live page at 1280×800; every failure is a value, never a throw. */
export async function captureDomMeasure(input: DomMeasureInput): Promise<DomMeasureResult> {
  const safeUrl = sanitizeUrlForMessage(input.url);
  const viewport = input.viewport ?? DOM_MEASURE_VIEWPORT;
  if (!isHttpUrl(input.url)) {
    return blocked(
      SCREENSHOT_CRITIQUE_CODES.urlInvalid,
      `The measured URL must be an absolute http(s) URL: ${safeUrl}`,
      ['Pass an absolute http(s) URL, such as http://localhost:3000/.']
    );
  }
  let browser: PlaywrightBrowser;
  try {
    browser = await (input.launch ?? (() => launchLayoutBrowser(input.projectRoot)))();
  } catch (error) {
    return blocked(
      SCREENSHOT_CRITIQUE_CODES.urlLaunch,
      `The measurement browser could not launch for ${safeUrl} (${errorText(error)}).`,
      [BROWSER_REUSE_ACTION]
    );
  }
  try {
    let page: MeasurePage;
    try {
      page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
    } catch (error) {
      return blocked(
        SCREENSHOT_CRITIQUE_CODES.urlLaunch,
        `The measurement browser could not open a page for ${safeUrl} (${errorText(error)}).`,
        [BROWSER_REUSE_ACTION]
      );
    }
    try {
      try {
        await page.goto(input.url);
      } catch (error) {
        return blocked(
          SCREENSHOT_CRITIQUE_CODES.urlNavigate,
          `The page ${safeUrl} could not be reached (${errorText(error)}).`,
          ['Check that the page renders and the URL is reachable, then retry.']
        );
      }
      return await evaluate(page, safeUrl, viewport, input.screenshotPath);
    } finally {
      await closeQuietly(() => page.close());
    }
  } finally {
    await closeQuietly(() => browser.close());
  }
}

async function evaluate(
  page: MeasurePage,
  safeUrl: string,
  viewport: Viewport,
  screenshotPath: string | undefined
): Promise<DomMeasureResult> {
  try {
    await settlePage(page, false);
    const raw = await page.evaluate<RawDomMeasure>(DOM_MEASURE_SCRIPT);
    if (screenshotPath !== undefined)
      await page.screenshot?.({ path: screenshotPath, type: 'png' });
    return { ok: true, measurement: summarizeDomMeasure(raw, { url: safeUrl, viewport }) };
  } catch (error) {
    return blocked(
      SCREENSHOT_CRITIQUE_CODES.urlEvaluate,
      `The page ${safeUrl} rendered but could not be measured (${errorText(error)}).`,
      ['Confirm the page is a normal HTML document, then retry.']
    );
  }
}
