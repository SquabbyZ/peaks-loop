/**
 * The fetch shapes shared by the local resolver, the GitHub resolver and the
 * orchestrator, plus the fixed canonical file list. No I/O lives here.
 */
import type { FetchLike, OpenDesignKind } from './remote.js';

export type FetchSource = 'local' | 'github';
export type FetchProvenance = {
  source: FetchSource;
  path: string;
  sha256: string;
  license: string | null;
  manifestSource: Record<string, unknown>;
};
export type FetchSuccess = {
  ok: true;
  kind: OpenDesignKind;
  slug: string;
  source: FetchSource;
  packageDir: string;
  files: string[];
  name: string;
  category: string;
  description: string;
  provenance: FetchProvenance;
};
export type FetchFailure = { ok: false; code: string; message: string; actions: string[] };
export type FetchResult = FetchSuccess | FetchFailure;

export type FetchInput = {
  kind: OpenDesignKind;
  slug: string;
  dir?: string | undefined;
  source?: 'local' | 'github' | 'auto' | undefined;
  withAssets?: boolean | undefined;
  fetch?: FetchLike | undefined;
  projectRoot: string;
  sessionId: string;
};

export type FilePart = { relative: string; text: string; bytes: number };

export const SYSTEM_FILES = ['manifest.json', 'DESIGN.md', 'tokens.css'];

export function fetchFailure(code: string, message: string, actions: string[] = []): FetchFailure {
  return { ok: false, code, message, actions };
}

export function templateSubtrees(withAssets: boolean): string[] {
  return withAssets ? ['references', 'assets'] : ['references'];
}
