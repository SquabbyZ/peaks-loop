/**
 * The values the prototype runner shares across its prepare and execute halves:
 * the refusal shape, the prepared input, the captured sides and the defaults.
 */
import type { Viewport } from '../layout/layout-geometry.js';
import type { servePrototype } from '../layout/fidelity-static-server.js';
import type { capturePrototypePage } from './prototype-capture.js';
import type { runPrototypeDiff, PrototypeDiffResult } from './prototype-diff.js';
import type { classifyPrototypeSource, PrototypeSourceOk } from './prototype-source.js';
import type { SnapshotMeta, SnapshotPaths } from './prototype-snapshot.js';

export const DEFAULT_VIEWPORTS = '390x844,834x1112,1280x800';

export const RUN_CODES = {
  requiresSession: 'DESIGN_PROTOTYPE_REQUIRES_SESSION',
  storageStateInvalid: 'DESIGN_PROTOTYPE_STORAGE_STATE_INVALID'
} as const;

export type DesignPrototypeCaptureOptions = {
  project: string;
  prototype: string;
  implementation?: string;
  allowPrivateHost?: string[];
  storageState?: string;
  out?: string;
  viewport?: string;
  slug?: string;
  json?: boolean;
};

export type PrototypeRunDeps = {
  classify: typeof classifyPrototypeSource;
  capture: typeof capturePrototypePage;
  serve: typeof servePrototype;
  diff: typeof runPrototypeDiff;
  now: () => Date;
};

export type RunFailure = {
  ok: false;
  code: string;
  message: string;
  actions: string[];
  /** Defaults to the usage refusal (2) when absent; 1 for an unexpected throw. */
  exitCode?: number;
};

export type DiffSuccess = Extract<PrototypeDiffResult, { ok: true }>;

export type DiffEntry = { viewport: Viewport; diff: DiffSuccess };

export type Prepared = {
  projectRoot: string;
  source: PrototypeSourceOk;
  viewports: Viewport[];
  paths: SnapshotPaths;
  allowPrivateHosts: string[];
  storageStatePath: string | undefined;
  implementation: string | null;
};

export type CaptureOutcome =
  { ok: true; meta: SnapshotMeta; data: Record<string, unknown> } | RunFailure;

export type ServiceOpened = { ok: true; url: string; close: () => Promise<void> } | RunFailure;

export type Side = {
  ok: true;
  title: string | null;
  finalUrl: string | null;
  sha256: string;
  screenshots: string[];
};

export function runFailure(code: string, message: string, actions: string[] = []): RunFailure {
  return { ok: false, code, message, actions };
}

export function viewportLabel(viewport: Viewport): string {
  return `${String(viewport.width)}x${String(viewport.height)}`;
}
