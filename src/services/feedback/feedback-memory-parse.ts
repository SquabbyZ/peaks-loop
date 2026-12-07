/**
 * Parse a `.peaks/memory/<name>.md` file into a `FeedbackMemory`, or `null` when
 * it is missing / unreadable / not a feedback memory.
 *
 * Only frontmatter with `metadata.type === 'feedback'` (or a top-level
 * `type: feedback`) qualifies; other memory kinds are skipped. A promotion
 * marker may be an HTML comment in the body or a sibling
 * `.promotion.json` sidecar.
 */

import { existsSync, readFileSync } from 'node:fs';

import { PROMOTION_LAYER_DETAILS, type PromotionLayer } from './feedback-promotion-layer.js';

const FRONTMATTER_OPEN = '---\n';
const FRONTMATTER_CLOSE = '\n---\n';
const MD_SUFFIX = '.md';

export type FeedbackMemory = {
  /** File basename (without `.md`). */
  name: string;
  /** Absolute path to the .md file. */
  path: string;
  /** Parsed frontmatter. */
  frontmatter: {
    name?: string;
    description?: string;
    kind?: string;
  };
  /** Body text (after the closing `---`). */
  body: string;
  /** Parsed promotion marker (from comment OR sidecar). null when unpromoted. */
  promotion: { layer: PromotionLayer; source: 'comment' | 'sidecar'; detail: string } | null;
};

export const COMMENT_MARKER_RE = /<!--\s*peaks-feedback-promoted:\s*layer=([ABC])\s*-->/;

interface FrontmatterFields {
  name?: string;
  description?: string;
  kind?: string;
}

interface DocumentParts {
  readonly frontmatter: string;
  readonly body: string;
}

function readFeedbackRaw(filePath: string): string {
  try {
    return readFileSync(filePath, 'utf8');
  } catch (err) {
    throw new Error(`failed to read feedback memory at ${filePath}: ${(err as Error).message}`, {
      cause: err
    });
  }
}

/** Split a normalized document into frontmatter text and body, or `null`. */
function splitDocument(normalized: string): DocumentParts | null {
  if (!normalized.startsWith(FRONTMATTER_OPEN)) return null;
  const endIndex = normalized.indexOf(FRONTMATTER_CLOSE, FRONTMATTER_OPEN.length);
  if (endIndex < 0) return null;
  return {
    frontmatter: normalized.slice(FRONTMATTER_OPEN.length, endIndex),
    body: normalized.slice(endIndex + FRONTMATTER_CLOSE.length).trim()
  };
}

/** Read the handful of frontmatter fields a feedback memory needs. */
function parseFrontmatterFields(frontmatter: string): FrontmatterFields {
  let name: string | undefined;
  let description: string | undefined;
  let kind: string | undefined;

  for (const rawLine of frontmatter.split('\n')) {
    const line = rawLine.trim();
    if (line.startsWith('name:')) name = line.slice('name:'.length).trim();
    else if (line.startsWith('description:'))
      description = line.slice('description:'.length).trim();
    else if (line.startsWith('type:')) kind = line.slice('type:'.length).trim();
    else if (line.startsWith('  type:')) kind = line.slice('  type:'.length).trim();
  }

  return {
    ...(name !== undefined ? { name } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(kind !== undefined ? { kind } : {})
  };
}

/** Read a promotion marker embedded in the body, or `null`. */
function readCommentPromotion(body: string): FeedbackMemory['promotion'] {
  const commentMatch = COMMENT_MARKER_RE.exec(body);
  if (!commentMatch) return null;
  const layer = commentMatch[1] as PromotionLayer;
  const detail = PROMOTION_LAYER_DETAILS.find((l) => l.layer === layer);
  return { layer, source: 'comment', detail: detail?.label ?? layer };
}

/** Read a sibling `.promotion.json` sidecar, or `null`. */
function readSidecarPromotion(filePath: string): FeedbackMemory['promotion'] {
  const sidecarPath = filePath.replace(/\.md$/, '.promotion.json');
  if (!existsSync(sidecarPath)) return null;
  try {
    const sidecar = JSON.parse(readFileSync(sidecarPath, 'utf8')) as { layer?: string };
    if (sidecar.layer === 'A' || sidecar.layer === 'B' || sidecar.layer === 'C') {
      const detail = PROMOTION_LAYER_DETAILS.find((l) => l.layer === sidecar.layer);
      return {
        layer: sidecar.layer,
        source: 'sidecar',
        detail: detail?.label ?? sidecar.layer
      };
    }
  } catch (err) {
    // malformed sidecar — warn but do not fail the whole parse
    console.warn(
      `parseFeedbackMemory: malformed sidecar at ${sidecarPath}: ${(err as Error).message}`
    );
  }
  return null;
}

function basename(p: string): string {
  const lastSlash = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  const base = lastSlash >= 0 ? p.slice(lastSlash + 1) : p;
  return base.endsWith(MD_SUFFIX) ? base.slice(0, -MD_SUFFIX.length) : base;
}

/**
 * Parse a single `.peaks/memory/<file>.md` into a `FeedbackMemory`, or `null`
 * when the file is missing / unreadable / not a feedback memory.
 */
export function parseFeedbackMemory(filePath: string): FeedbackMemory | null {
  if (!existsSync(filePath)) return null;
  const normalized = readFeedbackRaw(filePath).replace(/\r\n/g, '\n');
  const document = splitDocument(normalized);
  if (document === null) return null;

  const fields = parseFrontmatterFields(document.frontmatter);
  if (fields.kind !== 'feedback') return null;

  const promotion = readCommentPromotion(document.body) ?? readSidecarPromotion(filePath);

  return {
    name: fields.name ?? basename(filePath),
    path: filePath,
    frontmatter: fields,
    body: document.body,
    promotion
  };
}
