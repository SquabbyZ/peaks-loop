// src/services/codegraph/codegraph-index-integrity-io.ts
//
// The read-only boundary adapters of the codegraph index-integrity axis: read
// git's tracked files, read the index's `files` table, and probe path existence.
// They left `codegraph-index-integrity.ts` so the entry point stays under the
// raw-line cap; the authority each adapter implements is unchanged. The module
// never writes the index's content or the project config.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { openSqlite, type SqliteDatabase } from '../sqlite/sqlite-driver.js';

import { normalizePath } from '../../shared/path-utils.js';
import { CODEGRAPH_DB_NAME, CODEGRAPH_DIR_NAME } from './codegraph-service.js';

/**
 * The project-relative paths recorded in the index's `files` table.
 *
 * Opened read-only so the gate can never mutate the index's CONTENT, and the
 * seam refuses a path that is not there rather than creating one: an empty
 * database made by the open would report a 100% stale index, which reads as a
 * verdict and is actually an absence.
 *
 * Read-only, exactly stated: opening a WAL database (`journal_mode = wal`
 * is what upstream `dist/db/index.js` sets, and what this repo's own index
 * uses) read-only makes SQLite create/update the gitignored
 * `codegraph.db-shm` / `codegraph.db-wal` sidecars next to it, because a
 * read-only WAL reader still needs the shared-memory index. The db file
 * itself is never opened for writing (a write through this handle returns
 * `SQLITE_READONLY`) and its bytes and mtime are unchanged. The sidecars
 * are ignored by `.codegraph/.gitignore`, so no tracked repo state moves.
 *
 * Throws when the schema has no `files` table — an upstream schema change
 * must be loud, not a silent zero-row pass.
 */
export function readIndexedFilePaths(projectRoot: string): readonly string[] {
  const databasePath = join(projectRoot, CODEGRAPH_DIR_NAME, CODEGRAPH_DB_NAME);
  let db: SqliteDatabase;
  try {
    db = openSqlite(databasePath, { readOnly: true });
  } catch (error) {
    // sqlite's own message ("unable to open database file") does not name
    // the path, and this text reaches the operator as the `status` warning
    // line. Name it, matching the config reader's convention.
    throw new Error(
      `codegraph index ${databasePath}: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  try {
    // The SELECT is inside the `try` but OUTSIDE a `catch`, deliberately:
    // a query failure is not an open failure (upstream schema drift gives
    // "no such table: files"), and sqlite's message for it names neither
    // the database nor the cause. Left raw it reaches the operator as
    // `no such table: files` with no indication of WHICH file, so it is
    // wrapped with the same path context the open failure carries.
    return queryIndexedPaths(db, databasePath);
  } finally {
    db.close();
  }
}

function queryIndexedPaths(db: SqliteDatabase, databasePath: string): readonly string[] {
  let rows: readonly { readonly path: string }[];
  try {
    rows = db.prepare('SELECT path FROM files').all() as unknown as readonly {
      readonly path: string;
    }[];
  } catch (error) {
    throw new Error(
      `codegraph index ${databasePath}: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  return rows.map((row) => normalizePath(row.path));
}

/**
 * Project-relative index path → does that file still exist on disk?
 *
 * THE AUTHORITY. Whatever else changes around it, this is the only
 * predicate that decides "absent from disk", and it is preserved verbatim
 * so the answer cannot drift.
 *
 * Two cheaper predicates are WRONG here, and both have been proposed:
 *
 *   - `git ls-files` MEMBERSHIP is not this question. An orchestrator
 *     scratch script used it and reported 11 dead rows where the disk says
 *     4: a project's own uncommitted-but-present files are absent from
 *     `git ls-files`, so a tracked-only predicate calls live files dead.
 *     The predicate is "absent from disk", full stop.
 *   - A directory walk that answers `true` for every name `readdir`
 *     reports is not this question either: `readdir` lists a BROKEN
 *     symlink, and `existsSync` on it is false.
 */
function codegraphIndexPathExists(projectRoot: string, projectRelativePath: string): boolean {
  return existsSync(join(projectRoot, projectRelativePath));
}

/** One directory's trusted entries, or `null` when it could not be listed. */
type DirectoryListing = ReadonlySet<string> | null;

/**
 * Per-call, bounded replacement for the per-row `existsSync` above.
 *
 * WHY: the fold calls `pathExists` once per index row (`inspectCodegraph
 * IndexIntegrityFrom`), so the gate is O(rows) full-path stats at ~13.5 µs
 * each — 35 ms at 1.2k rows, 1,923 ms at 100x. It is unbounded in the size
 * of the index. What is replaced is the COST, not the authority: a row is
 * confirmed PRESENT by looking its basename up in one cached listing of its
 * parent directory, so the number of filesystem calls is bounded by the
 * number of DISTINCT DIRECTORIES the index names — which is bounded by the
 * repository, not by the index.
 *
 * A listing may only answer `true`, and only for an entry whose dirent is
 * positively a plain file or a plain directory. For exactly those entries,
 * "the name is in `readdir`" and "`existsSync` on the joined path is true"
 * cannot disagree. Everything else falls through to
 * `codegraphIndexPathExists` — the old implementation, verbatim — so the
 * classes this cache cannot decide are decided exactly as they always were:
 *
 *   - a symlink or junction entry (`isSymbolicLink()`, Windows included:
 *     a junction reports `isDirectory() === false`), because a BROKEN link
 *     is listed by `readdir` and is absent from disk;
 *   - a case-differing path on a case-insensitive filesystem — the listing
 *     carries the on-disk spelling, so `SRC/OK.TS` misses and the stat
 *     decides (true on Windows, false on Linux, exactly as before);
 *   - a path naming a directory, or any non-file special entry;
 *   - a parent that is missing, unreadable, or not a directory at all
 *     (`readdir` throws → `null`, memoized so the failure costs one call);
 *   - a trailing-slash or empty row, and a project root that does not exist.
 *
 * The cache lives for ONE `inspectCodegraphIndexIntegrity` call, so a
 * second command re-reads the tree and cannot be served a stale listing.
 * Within a call, a listing taken before a concurrent delete is the only
 * divergence from the old code — both implementations race the filesystem,
 * and neither holds a snapshot.
 */
export function createCodegraphIndexPathExists(): (
  projectRoot: string,
  projectRelativePath: string
) => boolean {
  const listings = new Map<string, DirectoryListing>();

  const listDirectory = (absoluteDirectory: string): DirectoryListing => {
    const cached = listings.get(absoluteDirectory);
    if (cached !== undefined) {
      return cached;
    }

    let listing: DirectoryListing;
    try {
      listing = new Set(
        readdirSync(absoluteDirectory, { withFileTypes: true })
          .filter((entry) => entry.isFile() || entry.isDirectory())
          .map((entry) => entry.name)
      );
    } catch {
      listing = null;
    }
    listings.set(absoluteDirectory, listing);

    return listing;
  };

  return (projectRoot, projectRelativePath) => {
    // Split at the LAST separator, so `parent` + `basename` re-join to the
    // same path `join(projectRoot, projectRelativePath)` produces after
    // normalization — including repeated separators.
    const separatorIndex = projectRelativePath.lastIndexOf('/');
    const basename = projectRelativePath.slice(separatorIndex + 1);
    if (basename.length > 0) {
      const parent = separatorIndex === -1 ? '' : projectRelativePath.slice(0, separatorIndex);
      const listing = listDirectory(join(projectRoot, parent));
      if (listing !== null && listing.has(basename)) {
        return true;
      }
    }

    return codegraphIndexPathExists(projectRoot, projectRelativePath);
  };
}
