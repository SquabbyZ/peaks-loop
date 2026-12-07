import type { PwContext, PwPage } from './playwright-loader.js';

/** Public option/result shapes for the browser session manager. */

export interface BrowserSessionManagerOptions {
  readonly projectRoot: string;
  readonly sessionId: string;
}

export interface WebTextResult {
  readonly text: string;
  readonly truncated: boolean;
  readonly droppedBytes: number;
}

export interface WebSnapResult {
  readonly snapshot: string;
  readonly droppedNodes: number;
  readonly depthCapped: boolean;
  readonly nodeCapped: boolean;
  readonly truncated: boolean;
  readonly droppedBytes: number;
}

export interface WebMetricsResult {
  readonly available: boolean;
  readonly reason: string | null;
  readonly values: Readonly<Record<string, unknown>> | null;
}

/** One dispatch whose storage state could not be persisted at teardown. */
export interface StateWriteFailure {
  readonly dispatchId: string;
  readonly reason: string;
}

export interface CloseAllResult {
  /** Contexts closed during this call. */
  readonly closedContexts: number;
  /** Never silent: teardown still proceeds, but the caller can report this. */
  readonly stateWriteFailures: readonly StateWriteFailure[];
}

export interface DispatchSession {
  readonly context: PwContext;
  /**
   * The login profile this context was built from, or `null` for the
   * per-dispatch state. Kept so a SECOND, different profile on one dispatch is
   * refused by name instead of silently reusing a browser that is logged in as
   * somebody else (see `contextFor`).
   */
  readonly profile: string | null;
  page: PwPage | null;
}
