// src/services/codegraph/codegraph-index-integrity-oracle.ts
//
// The upstream oracle that answers "would the extractor ingest this path".
// It left `codegraph-index-integrity.ts` so the module past the raw-line cap
// keeps only the fold and its entry point. Nothing here writes state: the
// upstream module is loaded through Node's `require` cache.
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { resolveCodegraphUpstreamLayout } from './codegraph-upstream-layout.js';

type UpstreamGrammars = {
  readonly detectLanguage: (filePath: string, source?: string) => string;
  readonly isLanguageSupported: (language: string) => boolean;
};

let cachedUpstreamGrammars: UpstreamGrammars | null = null;

/**
 * Load upstream's own `grammars` module and return the two functions
 * `extraction/index.js` itself calls to decide whether to parse a file.
 *
 * Why reach into upstream's internals rather than ship a list: a hardcoded
 * extension list drifts from upstream silently, and a list derived from
 * `EXTENSION_MAP` would still be a re-derivation of a decision upstream
 * already implements. Calling the decision is exact by construction. The
 * directory it is read from comes from the shared layout resolver, so it
 * follows whichever `@colbymchenry/codegraph` instance this install runs.
 *
 * Node's `require` cache makes the second and later loads free; the module
 * body only defines tables and functions (grammar WASM loading is a
 * separate, explicitly-invoked `initGrammars`).
 */
function loadUpstreamGrammars(): UpstreamGrammars {
  if (cachedUpstreamGrammars === null) {
    // Deliberate, and not a missed ESM conversion: `grammarsPath` is computed
    // at runtime, which no static `import` can express — see the ESM guard.
    const require = createRequire(import.meta.url);
    const { moduleDir } = resolveCodegraphUpstreamLayout();
    const grammarsPath = join(moduleDir, 'extraction', 'grammars.js');
    cachedUpstreamGrammars = require(grammarsPath) as UpstreamGrammars;
  }

  return cachedUpstreamGrammars;
}

/** The upstream decision, verbatim: detect the language, then ask if it has a grammar. */
export function upstreamSupportsPath(filePath: string): boolean {
  const grammars = loadUpstreamGrammars();

  return grammars.isLanguageSupported(grammars.detectLanguage(filePath));
}
