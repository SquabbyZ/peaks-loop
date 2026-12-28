/**
 * Deterministic markdown codec for the single-handoff document.
 *
 * Layout:
 *
 *   <!-- peaks-handoff: {"version":1,"rid":"…","sessionId":"…","createdAt":"…","updatedAt":"…"} -->
 *
 *   ## goal
 *   <!-- peaks-handoff-section: {"id":"goal","owner":"…","status":"…","sha256":"…","updatedAt":"…"} -->
 *   <exact body>
 *   <!-- /peaks-handoff-section -->
 *
 * The end marker makes the body boundaries unambiguous: a body may contain
 * blank lines and its own `##` headings and still round-trip byte-for-byte.
 */
import { createHash } from 'node:crypto';

import type { HandoffDocument, HandoffSection, HandoffSectionStatus } from './types.js';

const HEADER_OPEN = '<!-- peaks-handoff: ';
const SECTION_META_OPEN = '<!-- peaks-handoff-section: ';
const COMMENT_CLOSE = ' -->';
const SECTION_END = '<!-- /peaks-handoff-section -->';
const STATUSES: readonly HandoffSectionStatus[] = ['draft', 'verified', 'failed'];

interface RawHeader {
  rid?: unknown;
  sessionId?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

interface RawSectionMeta {
  id?: unknown;
  owner?: unknown;
  status?: unknown;
  sha256?: unknown;
  updatedAt?: unknown;
}

/** Hex sha256 of the exact body string. */
export function sha256Hex(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('hex');
}

/** Shrink UTF-8 text to at most `maxBytes` bytes, appending a fixed marker. */
export function truncateUtf8(text: string, maxBytes: number, marker: string): string {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  const markerBytes = Buffer.byteLength(marker, 'utf8');
  if (maxBytes <= markerBytes) return marker.slice(0, Math.max(0, maxBytes));
  const budget = maxBytes - markerBytes;
  let kept = '';
  let used = 0;
  for (const char of text) {
    const size = Buffer.byteLength(char, 'utf8');
    if (used + size > budget) break;
    kept += char;
    used += size;
  }
  return `${kept}${marker}`;
}

function metadataLine(open: string, value: Record<string, unknown>): string {
  return `${open}${JSON.stringify(value)}${COMMENT_CLOSE}`;
}

/** Render a document to its canonical markdown form. */
export function renderHandoff(doc: HandoffDocument): string {
  const header = metadataLine(HEADER_OPEN, {
    version: doc.version,
    rid: doc.rid,
    sessionId: doc.sessionId,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt
  });
  const blocks = doc.sections.map((section) => {
    const meta = metadataLine(SECTION_META_OPEN, {
      id: section.id,
      owner: section.owner,
      status: section.status,
      sha256: section.sha256,
      updatedAt: section.updatedAt
    });
    return `## ${section.id}\n${meta}\n${section.body}\n${SECTION_END}`;
  });
  return [header, ...blocks].join('\n\n') + '\n';
}

function parseMetadata<T>(line: string, open: string): T {
  const trimmed = line.endsWith(COMMENT_CLOSE) ? line.slice(0, -COMMENT_CLOSE.length) : line;
  if (!trimmed.startsWith(open)) throw new Error(`malformed handoff metadata line: ${line}`);
  return JSON.parse(trimmed.slice(open.length)) as T;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`handoff metadata is missing "${field}"`);
  }
  return value;
}

function requireStatus(value: unknown): HandoffSectionStatus {
  if (typeof value === 'string' && (STATUSES as readonly string[]).includes(value)) {
    return value as HandoffSectionStatus;
  }
  throw new Error(`handoff section has an invalid status: ${String(value)}`);
}

function parseSections(lines: readonly string[]): HandoffSection[] {
  const sections: HandoffSection[] = [];
  let index = 1;
  while (index < lines.length) {
    const heading = lines[index] ?? '';
    if (!heading.startsWith('## ')) {
      index += 1;
      continue;
    }
    const metaLine = lines[index + 1];
    if (metaLine === undefined || !metaLine.startsWith(SECTION_META_OPEN)) {
      throw new Error(`section heading "${heading}" is missing its metadata line`);
    }
    const raw = parseMetadata<RawSectionMeta>(metaLine, SECTION_META_OPEN);
    const id = requireString(raw.id, 'section.id');
    const bodyLines: string[] = [];
    let cursor = index + 2;
    while (cursor < lines.length && lines[cursor] !== SECTION_END) {
      bodyLines.push(lines[cursor] ?? '');
      cursor += 1;
    }
    if (cursor >= lines.length) throw new Error(`section "${id}" is missing its end marker`);
    sections.push({
      id,
      owner: requireString(raw.owner, 'section.owner'),
      status: requireStatus(raw.status),
      sha256: requireString(raw.sha256, 'section.sha256'),
      updatedAt: requireString(raw.updatedAt, 'section.updatedAt'),
      body: bodyLines.join('\n')
    });
    index = cursor + 1;
  }
  return sections;
}

/** Parse canonical markdown back into the document model. */
export function parseHandoff(content: string): HandoffDocument {
  const lines = content.split('\n');
  const header = lines[0] ?? '';
  if (!header.startsWith(HEADER_OPEN)) throw new Error('handoff header comment is missing');
  const raw = parseMetadata<RawHeader>(header, HEADER_OPEN);
  return {
    version: 1,
    rid: requireString(raw.rid, 'rid'),
    sessionId: requireString(raw.sessionId, 'sessionId'),
    createdAt: requireString(raw.createdAt, 'createdAt'),
    updatedAt: requireString(raw.updatedAt, 'updatedAt'),
    sections: parseSections(lines)
  };
}
