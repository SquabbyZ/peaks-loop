/**
 * The local Playwright surface the design captures speak to, kept in its own
 * module so `layout-geometry.ts` stays under the file-size cap.
 *
 * Every member beyond navigation and evaluation is optional: a unit test injects
 * a fake page without a browser, and a missing method is a named refusal in the
 * caller, never a silent skip.
 */

export type Viewport = { width: number; height: number };

/** One intercepted request; the prototype capture aborts private hosts on it. */
export type PlaywrightRoute = {
  request(): { url(): string };
  abort(): Promise<void>;
  continue(): Promise<void>;
};

export type PlaywrightPage = {
  goto(url: string): Promise<unknown>;
  evaluate<T>(expression: string): Promise<T>;
  screenshot?(options: { path: string; type: 'png' }): Promise<unknown>;
  close(): Promise<void>;
  route?(pattern: string, handler: (route: PlaywrightRoute) => void | Promise<void>): Promise<void>;
  content?(): Promise<string>;
  title?(): Promise<string>;
  url?(): string;
};

/** A browser context, the only seam that can load a storage state. */
export type PlaywrightContext = { newPage(): Promise<PlaywrightPage>; close(): Promise<void> };

export type PlaywrightBrowser = {
  newPage(options: { viewport: Viewport; deviceScaleFactor?: number }): Promise<PlaywrightPage>;
  close(): Promise<void>;
  newContext?(options: {
    viewport: Viewport;
    deviceScaleFactor?: number;
    storageState?: string;
  }): Promise<PlaywrightContext>;
};
