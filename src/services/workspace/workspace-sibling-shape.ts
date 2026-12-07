/**
 * Legacy date-stamped sibling shape check. Split out of `workspace-service.ts`
 * to keep that module under the raw-line cap; the init pre-flight guard is the
 * only caller.
 */

import { lstatSync, readdirSync, type Stats } from 'node:fs';
import { join } from 'node:path';

import { normalizePath } from '../../shared/path-utils.js';
import { WRITER_ALLOWED_RELATIVE_PATTERNS } from './workspace-init-guards.js';

/**
 * True for the legacy sibling `.peaks/_runtime/<sessionId>/`: returns `true`
 * ONLY when every leaf path under the sibling matches one of
 * `WRITER_ALLOWED_RELATIVE_PATTERNS` AND no entry is a symlink (anywhere in the
 * tree). One mismatched leaf ⇒ `false`; the whole-dir check is conservative on
 * purpose, because accepting legacy residue is worse than rejecting
 * writer-shaped content (which the user can fix by deleting the sibling dir).
 *
 * Symlink rejection: any symlinked entry — at the root or nested — returns
 * `false` immediately, so a symlinked `.peaks/_runtime/<sessionId>/qa/foo.png`
 * cannot bypass the file-extension check by resolving to user content outside
 * the project. Synchronous `lstatSync` lets the caller decide inline; tree
 * depth is bounded by the writer's mkdir pattern, with an 8-level cap as a
 * defense-in-depth limit.
 */
export function isWriterCreatedSiblingShape(siblingDir: string): boolean {
  const MAX_DEPTH = 8;
  const stack: Array<{ abs: string; rel: string; depth: number }> = [
    { abs: siblingDir, rel: '', depth: 0 }
  ];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) break;
    if (node.depth > MAX_DEPTH) {
      // Pathological depth — reject. The writer never goes this deep.
      return false;
    }
    let stat: Stats;
    try {
      stat = lstatSync(node.abs);
    } catch {
      // Any lstat failure (broken symlink, EACCES, etc.) ⇒ not
      // writer-shaped. Be conservative.
      return false;
    }
    if (stat.isSymbolicLink()) {
      // Symlink anywhere — reject.
      return false;
    }
    if (stat.isDirectory()) {
      if (!pushDirectoryChildren(node, stack)) return false;
      continue;
    }
    if (stat.isFile()) {
      const rel = normalizePath(node.rel);
      const matches = WRITER_ALLOWED_RELATIVE_PATTERNS.some((re) => re.test(rel));
      if (!matches) {
        return false;
      }
      continue;
    }
    // Sockets, FIFOs, devices, etc. — not writer-shaped.
    return false;
  }
  return true;
}

function pushDirectoryChildren(
  node: { abs: string; rel: string; depth: number },
  stack: Array<{ abs: string; rel: string; depth: number }>
): boolean {
  let entries: string[];
  try {
    entries = readdirSync(node.abs);
  } catch {
    return false;
  }
  if (entries.length === 0) {
    if (node.depth === 0) {
      // The top-level sibling dir is empty — no writer output.
      // Reject: an empty `.peaks/<YYYY-MM-DD-*>/` dir is the most
      // common legacy residue shape (the user mkdir'd it then
      // forgot). The writer never creates an empty top-level
      // dir; it always writes at least one file.
      return false;
    }
    // Nested empty subdir under the sibling is fine — writer
    // creates parent dirs lazily and may leave a placeholder
    // behind. Skip.
    return true;
  }
  for (const entry of entries) {
    stack.push({
      abs: join(node.abs, entry),
      rel: node.rel.length > 0 ? `${node.rel}/${entry}` : entry,
      depth: node.depth + 1
    });
  }
  return true;
}
