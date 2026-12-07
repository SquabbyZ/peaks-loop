import type { AriaNode } from './snapshot-pruner.js';

/** `YYYYMMDDTHHMMSSmmmZ` — no colons, so the file name is Windows-safe (§7.1). */
export function shotTimestamp(now: Date = new Date()): string {
  return now.toISOString().replace(/[-:.]/g, '');
}

/**
 * The aria payload as nodes. A shape mismatch is an explicit error, matching
 * `snap`'s policy for a missing API: an empty-but-`ok` snapshot would be read
 * as "the page is empty" rather than "the response was not a node array".
 * An empty array stays valid — that is a genuinely empty page.
 */
export function asAriaNodes(raw: unknown): readonly AriaNode[] {
  if (!Array.isArray(raw)) {
    throw new Error(
      `WEB_SNAP_SHAPE_UNEXPECTED: ariaSnapshotJSON returned ${typeof raw}, not a node array`
    );
  }
  const nodes = raw.filter(
    (node): node is AriaNode =>
      typeof node === 'object' &&
      node !== null &&
      typeof (node as { role?: unknown }).role === 'string'
  );
  if (nodes.length !== raw.length) {
    throw new Error(
      `WEB_SNAP_SHAPE_UNEXPECTED: ariaSnapshotJSON returned ${raw.length - nodes.length} node(s) without a string role`
    );
  }
  return nodes;
}

/** The only schemes `open` will navigate to. */
const ALLOWED_URL_SCHEMES: ReadonlySet<string> = new Set(['http:', 'https:']);

/**
 * `page.goto` would follow `file:` (a local-disk read) and any loopback or
 * cloud-metadata host, so the scheme is allowlisted at the argument — before a
 * context exists. Host policy belongs to S3's disable gate, not here.
 */
export function assertNavigableUrl(raw: string): void {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`WEB_URL_INVALID: ${raw} is not an absolute URL`);
  }
  if (!ALLOWED_URL_SCHEMES.has(parsed.protocol)) {
    throw new Error(`WEB_URL_SCHEME_REJECTED: ${parsed.protocol} is not http: or https:`);
  }
}
