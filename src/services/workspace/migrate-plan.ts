/**
 * Per-session migration plan for `peaks workspace migrate`.
 *
 * Split out of `migrate-service.ts`. Collects every file under a legacy
 * session dir and maps it to either a skipped plan (transient / unsupported
 * / no change-id) or a move into `.peaks/retrospective/<change-id>/`.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { deriveFallbackChangeId, extractChangeId } from './migrate-change-id.js';
import type { MigrateFilePlan, MigrateSessionPlan } from './migrate-types.js';

/** Per-role subdir inside a change-id dir (mirrors the canonical layout). */
function dirToRole(subdir: string): MigrateFilePlan['role'] {
  if (
    subdir === 'prd' ||
    subdir === 'ui' ||
    subdir === 'rd' ||
    subdir === 'qa' ||
    subdir === 'sc'
  ) {
    return subdir;
  }
  if (subdir === 'system') {
    return 'system';
  }
  return 'unknown';
}

interface ParsedFile {
  /** The role inferred from the directory layout. */
  role: MigrateFilePlan['role'];
  /** The relative path within the session dir, e.g. `rd/requests/001-...md`. */
  relativePath: string;
  /** Absolute source path. */
  absPath: string;
  /** Markdown content if the file was read; null if not applicable. */
  content: string | null;
}

async function collectFiles(sessionPath: string): Promise<ParsedFile[]> {
  const out: ParsedFile[] = [];
  const roleDirs = await readdir(sessionPath, { withFileTypes: true });
  for (const roleEntry of roleDirs) {
    if (!roleEntry.isDirectory()) continue;
    const role = dirToRole(roleEntry.name);
    if (role === 'unknown') continue;
    const rolePath = join(sessionPath, roleEntry.name);
    await collectFilesRecursive(rolePath, role, roleEntry.name, out);
  }
  return out;
}

async function collectFilesRecursive(
  basePath: string,
  role: MigrateFilePlan['role'],
  relativeBase: string,
  out: ParsedFile[]
): Promise<void> {
  const entries = await readdir(basePath, { withFileTypes: true });
  for (const entry of entries) {
    const abs = join(basePath, entry.name);
    const rel = `${relativeBase}/${entry.name}`;
    if (entry.isDirectory()) {
      await collectFilesRecursive(abs, role, rel, out);
    } else if (entry.isFile()) {
      // Read all files (not just .md/.json) so that JSON `system/`
      // files get their content checked for change-id metadata too.
      // Reading is cheap and we already do try/catch.
      let content: string | null = null;
      try {
        content = await readFile(abs, 'utf8');
      } catch {
        content = null;
      }
      out.push({ role, relativePath: rel, absPath: abs, content });
    }
  }
}

function isCrossCuttingFile(relativePath: string): boolean {
  // `rd/project-scan.md` and `rd/perf-baseline.md` (and the `rd/perf baseline.md`
  // variant with a space — observed in some downstream trees) are
  // cross-cutting artifacts. They belong at the TOP of `.peaks/`
  // (e.g. `.peaks/project-scan/rd/project-scan.md`), not under
  if (relativePath === 'rd/project-scan.md') return true;
  if (relativePath === 'rd/perf-baseline.md') return true;
  if (relativePath === 'rd/perf baseline.md') return true;
  return false;
}

/** Map a cross-cutting file's relative path to its dedicated top-level
 * dir name (the change-id field for cross-cutting routing). */
function deriveCrossCuttingDirName(relativePath: string): string {
  if (relativePath === 'rd/project-scan.md') return 'project-scan';
  if (relativePath === 'rd/perf-baseline.md') return 'perf-baseline';
  if (relativePath === 'rd/perf baseline.md') return 'perf-baseline';
  return 'unknown-cross-cutting';
}

function isTransientRuntimeFile(relativePath: string): boolean {
  if (relativePath === 'session.json') return true;
  if (relativePath === '.gitkeep') return true;
  return false;
}

export async function planSession(
  sessionId: string,
  sessionPath: string,
  peaksRoot: string
): Promise<MigrateSessionPlan> {
  const fallback = await deriveFallbackChangeId(sessionPath);
  const files = await collectFiles(sessionPath);
  const plans = files.map((f) => planFile(f, sessionId, peaksRoot, fallback));

  return {
    sessionId,
    path: sessionPath,
    empty: plans.every((p) => p.skipped === true),
    files: plans,
    fallbackChangeId: fallback
  };
}

function planFile(
  f: ParsedFile,
  sessionId: string,
  peaksRoot: string,
  fallback: string | null
): MigrateFilePlan {
  if (isTransientRuntimeFile(f.relativePath)) {
    return skipPlan(f, sessionId, 'transient-runtime');
  }

  if (isCrossCuttingFile(f.relativePath)) {
    // Cross-cutting files (rd/project-scan.md, rd/perf-baseline.md) belong
    // at the TOP level of `.peaks/` (e.g. `.peaks/project-scan/rd/project-scan.md`).
    // They are single artifacts that span every slice, not tied to any
    // session-id. Move them to their dedicated top-level dir as part of the
    // same migration pass.
    const crossCuttingDir = deriveCrossCuttingDirName(f.relativePath);
    return {
      from: f.absPath,
      to: join(peaksRoot, crossCuttingDir, f.relativePath),
      sessionId,
      targetSessionId: crossCuttingDir, // the top-level dir name acts as the target session-id
      role: f.role,
      relativePath: f.relativePath,
      source: 'cross-cutting'
    };
  }

  if (f.role === 'system') {
    return skipPlan(f, sessionId, 'transient-runtime');
  }

  if (f.role === 'unknown') {
    return skipPlan(f, sessionId, 'unsupported-role');
  }

  const extracted = extractChangeId(f.relativePath.split('/').pop() ?? '', f.content, fallback);
  if (extracted === null) {
    return skipPlan(f, sessionId, 'no-change-id');
  }

  return {
    from: f.absPath,
    to: join(peaksRoot, 'retrospective', extracted.sessionId, f.relativePath),
    sessionId,
    targetSessionId: extracted.sessionId,
    role: f.role,
    relativePath: f.relativePath,
    source: extracted.source
  };
}

function skipPlan(
  f: ParsedFile,
  sessionId: string,
  skipReason: NonNullable<MigrateFilePlan['skipReason']>
): MigrateFilePlan {
  return {
    from: f.absPath,
    to: f.absPath, // no move
    sessionId,
    targetSessionId: '',
    role: f.role,
    relativePath: f.relativePath,
    source: null,
    skipped: true,
    skipReason
  };
}
