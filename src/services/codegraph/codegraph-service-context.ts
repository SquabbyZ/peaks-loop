// src/services/codegraph/codegraph-service-context.ts
//
// The `codegraph-context.md` envelope half of `codegraph-service.ts`: the pure
// Markdown renderer and the writer that places the envelope in the canonical
// session directory. `codegraph-service.ts` re-exports this module's public
// surface, so every existing import site keeps resolving unchanged.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { getSessionDir, getSessionId } from '../session/index.js';

/**
 * Per-file row rendered into the codegraph-context envelope's
 * Markdown table. Symbol-count + cross-ref edges are intentionally
 * optional: when the upstream `affected` JSON does not carry them
 * (older codegraph versions, or a non-JSON stdout) we leave the
 * cells blank instead of inventing numbers.
 */
export type CodegraphAffectedRow = {
  readonly file: string;
  readonly symbolCount?: number;
  readonly crossRefEdges?: number;
};

export type WriteCodegraphAffectedContextInput = {
  /** The peaks-loop project root (where `.peaks/_runtime/` lives). */
  readonly projectRoot: string;
  readonly rid: string;
  /** Project-relative file paths passed to `peaks codegraph affected`. */
  readonly files: readonly string[];
  /** Raw upstream payload (string or already-parsed JSON). */
  readonly affectedPayload: unknown;
  /**
   * Optional override for the active session id. When omitted,
   * the writer calls `getSessionId(projectRoot)` and falls
   * back to a graceful skip-with-warning when no binding is
   * present (e.g. the consumer ran `peaks codegraph affected`
   * outside of a peaks session).
   */
  readonly sessionId?: string | null;
  /**
   * Optional clock seam for tests; defaults to `new Date()`.
   */
  readonly now?: () => Date;
};

export type WriteCodegraphAffectedContextResult =
  | { readonly written: true; readonly path: string; readonly sessionId: string }
  | { readonly written: false; readonly path: ''; readonly warning: string };

/**
 * Pure renderer — turns the affected payload + rid + file list
 * into a Markdown body with a leading human-readable table and
 * a trailing JSON fence for machine consumers.
 */
// eslint-disable-next-line max-params -- the exported signature is frozen; a params object would be a public-API change.
export function renderCodegraphAffectedContext(
  rid: string,
  files: readonly string[],
  affectedPayload: unknown,
  sessionId: string,
  now: () => Date = () => new Date()
): string {
  const rows: CodegraphAffectedRow[] = files.map((file) => ({ file }));
  const generatedAt = now().toISOString();
  const lines: string[] = [
    '# Codegraph orchestration context',
    '',
    `- sessionId: \`${sessionId}\``,
    `- rid: \`${rid}\``,
    `- generatedAt: \`${generatedAt}\``,
    '',
    '## Affected files',
    '',
    '| file | symbolCount | crossRefEdges |',
    '| --- | --- | --- |',
    ...rows.map((row) => {
      const sym = row.symbolCount === undefined ? '' : String(row.symbolCount);
      const edges = row.crossRefEdges === undefined ? '' : String(row.crossRefEdges);
      return `| \`${row.file}\` | ${sym} | ${edges} |`;
    }),
    '',
    '## Raw upstream output',
    '',
    '```json',
    typeof affectedPayload === 'string'
      ? affectedPayload
      : JSON.stringify(affectedPayload, null, 2),
    '```',
    ''
  ];
  return lines.join('\n');
}

/**
 * Write the `codegraph-context.md` envelope into the canonical
 * session directory (`.peaks/_runtime/<sessionId>/rd/`). The
 * envelope is what peaks-code's RD dispatch hook reads back to
 * seed the QA / TXT handoff (see `peaks-code/SKILL.md`
 * §"Codegraph orchestration context").
 *
 * The function is intentionally side-effect-safe:
 *   - No session binding → returns `{ written: false, warning }`,
 *     does NOT throw. Callers can either surface the warning or
 *     treat it as a no-op.
 *   - Directory creation is `mkdirSync({ recursive: true })`, so
 *     the first run in a fresh session creates the `rd/` subdir
 *     on demand.
 *   - The path is canonicalized through `getSessionDir` so
 *     downstream readers (QA / TXT) get a stable path even when
 *     the caller passed a relative `projectRoot`.
 */
export function writeCodegraphAffectedContext(
  input: WriteCodegraphAffectedContextInput
): WriteCodegraphAffectedContextResult {
  const sessionId = input.sessionId ?? getSessionId(input.projectRoot);
  if (!sessionId || sessionId.length === 0) {
    return {
      written: false,
      path: '',
      warning:
        'No active peaks-loop session binding; skipping codegraph-context envelope. ' +
        'Run `peaks workspace init` (or `peaks session set <id>`) and re-invoke ' +
        '`peaks codegraph affected`.'
    };
  }
  const sessionDir = getSessionDir(input.projectRoot, sessionId);
  const rdDir = join(sessionDir, 'rd');
  if (!existsSync(rdDir)) {
    mkdirSync(rdDir, { recursive: true });
  }
  const contextPath = join(rdDir, 'codegraph-context.md');
  const body = renderCodegraphAffectedContext(
    input.rid,
    input.files,
    input.affectedPayload,
    sessionId,
    input.now
  );
  writeFileSync(contextPath, body, 'utf8');
  return { written: true, path: contextPath, sessionId };
}
