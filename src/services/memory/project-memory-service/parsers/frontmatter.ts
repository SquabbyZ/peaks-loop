// ---------------------------------------------------------------------------
// Frontmatter parser + renderer for project memory files.
//
// Two surface shapes live here:
//
//   1. `parseBlock` / `renderMemoryFile` — extract-path side. We get raw
//      markdown body content delimited by `<!-- peaks-memory:start -->` /
//      `<!-- peaks-memory:end -->` markers with a YAML-ish header at the top
//      (title, kind) and a `---` separator before the body.
//
//   2. `parseStoredMemoryFile` — read-path side. Files in `.peaks/memory/`
//      are stored as standard YAML frontmatter (name / description /
//      metadata.type / metadata.sourceArtifact) followed by the body. A file
//      may also open with HTML-comment lines (the `<!-- peaks-memory:start -->`
//      sediment marker) before the frontmatter; `parseMemoryFrontmatter`
//      skips that leading comment run before looking for the `---` fence.
//
// Both parsers share the `VALID_MEMORY_KINDS` allow-list (derived from the
// canonical `PROJECT_MEMORY_KINDS` tuple in `../types.ts`) and the
// `slugify` helper used to derive filenames from titles.
// ---------------------------------------------------------------------------

import { basename } from 'node:path';

import type { ProjectMemoryKind, StoredProjectMemory } from '../types.js';
import { VALID_MEMORY_KINDS } from './frontmatter-parse.js';

// The kind allow-list, the `slugify` helper, and the extract-path block
// parser / renderer now live in `./frontmatter-parse.ts`. Re-exported here so
// the `index.ts` barrel and `markdown-pure.ts` keep resolving them from
// `./parsers/frontmatter.js` unchanged.
export {
  parseBlock,
  parseBlockResult,
  renderMemoryFile,
  slugify,
  VALID_MEMORY_KINDS,
  VALID_PROJECT_MEMORY_KINDS
} from './frontmatter-parse.js';

/**
 * Where a stored memory file's `kind` came from. `'none'` means the file
 * has no resolvable kind (no `metadata.type`, no `kind:`, no `type:`, or
 * the value present is not one of the accepted kinds in
 * `PROJECT_MEMORY_KINDS`).
 */
export type MemoryKindSource = 'metadata.type' | 'kind' | 'type' | 'none';

export interface MemoryKindResolution {
  kind: ProjectMemoryKind | null;
  source: MemoryKindSource;
  /** The first raw value found in the frontmatter, even when it is not a valid kind. */
  rawKind: string | null;
}

export interface ParsedMemoryFrontmatter {
  hasFrontmatter: boolean;
  name?: string;
  /** Top-level `title:` frontmatter value. Never the nested `metadata.title`
   *  (that is a different semantic); used only as a name fallback on the
   *  read path — see `resolveMemoryName`. */
  title?: string;
  description?: string;
  sourceArtifact?: string;
  kind: MemoryKindResolution;
  /** Raw frontmatter block text (without the `---` fences); '' when absent. */
  frontmatter: string;
  body: string;
}

/**
 * Resolve the peaks memory kind from a stored memory file's frontmatter.
 *
 * Resolution order (first *valid* kind wins):
 *   1. nested `metadata.type`   — the canonical peaks contract
 *   2. top-level `kind:`        — the legacy alias (was silently dropped before)
 *   3. top-level `type:`        — tolerated by the pre-existing trim-based reader
 *   4. `none`                   — reported as unclassified; never invented
 *
 * using a top-level `kind:` were silently dropped by the reader (defect
 * #2). Falling through to `kind:` / `type:` is a strict superset of the
 * old behaviour — no previously-indexed file changes kind.
 */
export function resolveMemoryKind(content: string): MemoryKindResolution {
  const parsed = parseMemoryFrontmatter(content);
  return parsed.kind;
}

/** Start of an HTML comment line, allowing leading horizontal whitespace. */
const LEADING_COMMENT_OPEN = /^[ \t]*<!--/;

/**
 * Length of the leading run of blank lines and standalone HTML-comment lines.
 *
 * A stored memory may be written with the documented sediment marker
 * (`<!-- peaks-memory:start -->`) — or any HTML comment — BEFORE its YAML
 * frontmatter. This helper reports how much of the file to skip so the fence
 * can still be found. At least one comment line must be present: a file that
 * merely starts with blank lines is not treated as marker-prefixed, so the
 * pre-existing (fence-at-byte-0) behaviour is preserved exactly.
 */
function leadingCommentPrefixLength(normalized: string): number {
  let offset = 0;
  let sawComment = false;
  for (;;) {
    const rest = normalized.slice(offset);
    const blank = /^[ \t]*\n/.exec(rest);
    if (blank !== null) {
      offset += blank[0].length;
      continue;
    }
    const open = LEADING_COMMENT_OPEN.exec(rest);
    if (open === null) break;
    const closeIndex = rest.indexOf('-->', open[0].length);
    if (closeIndex < 0) break;
    const afterClose = closeIndex + '-->'.length;
    const lineEnd = rest.indexOf('\n', afterClose);
    if (lineEnd < 0) break;
    // Only a whole comment line counts; trailing prose after `-->` means the
    // file does not open with a comment block.
    if (rest.slice(afterClose, lineEnd).trim() !== '') break;
    offset += lineEnd + 1;
    sawComment = true;
  }
  return sawComment ? offset : 0;
}

/**
 * Single parse surface for stored memory frontmatter. Both
 * `parseStoredMemoryFile` (read path) and the reindex / ingest / doctor
 * classifiers consume this so there is exactly one kind-resolution rule
 * in the codebase.
 *
 * Tolerates a leading run of HTML-comment lines (e.g. the
 * `<!-- peaks-memory:start -->` sediment marker) before the opening `---`
 * fence. The closing fence is still required and body extraction is
 * unchanged: the body is the text after the closing fence.
 */
interface ScannedFrontmatterFields {
  name?: string | undefined;
  titleField?: string | undefined;
  description?: string | undefined;
  sourceArtifact?: string | undefined;
  nestedType?: string | undefined;
  topType?: string | undefined;
  kindField?: string | undefined;
}

function readTypeField(fields: ScannedFrontmatterFields, line: string, nested: boolean): void {
  const value = line.slice('type:'.length).trim();
  if (nested) fields.nestedType ??= value;
  else fields.topType ??= value;
}

function readFrontmatterLine(
  fields: ScannedFrontmatterFields,
  line: string,
  indented: boolean,
  inMetadata: boolean
): void {
  if (line.startsWith('name:')) fields.name = line.slice('name:'.length).trim();
  else if (line.startsWith('title:')) {
    if (!indented) fields.titleField = line.slice('title:'.length).trim();
  } else if (line.startsWith('description:'))
    fields.description = line.slice('description:'.length).trim();
  else if (line.startsWith('type:')) readTypeField(fields, line, indented || inMetadata);
  else if (line.startsWith('kind:')) fields.kindField ??= line.slice('kind:'.length).trim();
  else if (line.startsWith('sourceArtifact:'))
    fields.sourceArtifact = line.slice('sourceArtifact:'.length).trim();
}

function scanFrontmatterFields(frontmatter: string): ScannedFrontmatterFields {
  const fields: ScannedFrontmatterFields = {};
  let inMetadata = false;

  for (const rawLine of frontmatter.split('\n')) {
    const indented = /^\s/.test(rawLine);
    const line = rawLine.trim();
    if (!indented) {
      inMetadata = line === 'metadata:';
    }
    readFrontmatterLine(fields, line, indented, inMetadata);
  }
  return fields;
}

function resolveKindFromFields(fields: ScannedFrontmatterFields): MemoryKindResolution {
  const candidates: ReadonlyArray<readonly [MemoryKindSource, string | undefined]> = [
    ['metadata.type', fields.nestedType],
    ['kind', fields.kindField],
    ['type', fields.topType]
  ];
  let kind: MemoryKindResolution = { kind: null, source: 'none', rawKind: null };
  for (const [source, raw] of candidates) {
    if (raw === undefined || raw === '') continue;
    if (kind.rawKind === null) kind = { kind: null, source: 'none', rawKind: raw };
    if (VALID_MEMORY_KINDS.has(raw as ProjectMemoryKind)) {
      kind = { kind: raw as ProjectMemoryKind, source, rawKind: raw };
      break;
    }
  }
  return kind;
}

const FRONTMATTER_OPEN_LENGTH = 4;

export function parseMemoryFrontmatter(content: string): ParsedMemoryFrontmatter {
  const normalized = content.replace(/\r\n/g, '\n');
  const head = normalized.slice(leadingCommentPrefixLength(normalized));
  if (!head.startsWith('---\n')) {
    return {
      hasFrontmatter: false,
      kind: { kind: null, source: 'none', rawKind: null },
      frontmatter: '',
      body: normalized.trim()
    };
  }
  const endIndex = head.indexOf('\n---\n', FRONTMATTER_OPEN_LENGTH);
  if (endIndex < 0) {
    return {
      hasFrontmatter: false,
      kind: { kind: null, source: 'none', rawKind: null },
      frontmatter: '',
      body: normalized.trim()
    };
  }

  const frontmatter = head.slice(FRONTMATTER_OPEN_LENGTH, endIndex);
  const body = head.slice(endIndex + '\n---\n'.length).trim();
  const fields = scanFrontmatterFields(frontmatter);

  return {
    hasFrontmatter: true,
    frontmatter,
    ...(fields.name !== undefined ? { name: fields.name } : {}),
    ...(fields.titleField !== undefined ? { title: fields.titleField } : {}),
    ...(fields.description !== undefined ? { description: fields.description } : {}),
    ...(fields.sourceArtifact !== undefined ? { sourceArtifact: fields.sourceArtifact } : {}),
    kind: resolveKindFromFields(fields),
    body
  };
}

/** Which frontmatter field (or the filename) supplied a memory's name. */
export type MemoryNameSource = 'name' | 'title' | 'stem' | 'none';

export interface MemoryNameResolution {
  /** The resolved name, or null when every fallback was empty. */
  name: string | null;
  source: MemoryNameSource;
}

/**
 * Deterministic name fallback chain for the read path:
 *
 *   1. `name:`            — the canonical field written by `renderMemoryFile`
 *   2. `title:`           — hand-written / legacy files (the 5 on-disk files
 *                           this slice fixes carried only `title:` + `kind:`)
 *   3. filename stem      — last resort, so a well-formed memory with a valid
 *                           kind is never dropped just for missing a name
 *
 * Empty values are skipped rather than accepted: a `name:` of `''` still
 * falls through, and a file whose stem is also empty resolves to null so the
 * caller's validation is preserved (never invents a name).
 */
export function resolveMemoryName(
  parsed: ParsedMemoryFrontmatter,
  filePath: string
): MemoryNameResolution {
  if (parsed.name !== undefined && parsed.name.length > 0)
    return { name: parsed.name, source: 'name' };
  if (parsed.title !== undefined && parsed.title.length > 0)
    return { name: parsed.title, source: 'title' };
  const stem = basename(filePath, '.md');
  if (stem.length > 0) return { name: stem, source: 'stem' };
  return { name: null, source: 'none' };
}

export function parseStoredMemoryFile(
  content: string,
  filePath: string
): StoredProjectMemory | null {
  const parsed = parseMemoryFrontmatter(content);
  if (!parsed.hasFrontmatter) return null;
  const { description, sourceArtifact, body } = parsed;
  const kind = parsed.kind.kind;
  const { name } = resolveMemoryName(parsed, filePath);
  if (name === null || kind === null || body.length === 0) return null;

  return {
    name,
    title: description ?? name,
    kind,
    sourceArtifact: sourceArtifact && sourceArtifact !== 'undefined' ? sourceArtifact : null,
    body,
    filePath
  };
}
