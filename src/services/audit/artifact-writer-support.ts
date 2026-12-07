/**
 * artifact-writer-support — shared types, routing tables and filesystem
 * helpers for the four artifact writers (`artifact-writer.ts`). Kept in a
 * sibling module so the writers can stay cohesive without any writer
 * importing the others.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type ArtifactKind = 'decision' | 'prompt' | 'machine-output' | 'narrative';

export type ArtifactType = 'decision' | 'prompt' | 'machine-output' | 'narrative';

export interface ArtifactWriterOptions {
  readonly projectRoot: string;
  /** ISO date (YYYY-MM-DD). Defaults to today (UTC). */
  readonly date?: string;
  /** Optional request id, used to disambiguate multiple artifacts on the same day. */
  readonly rid?: string;
  /** Override the auto-derived slug. Must be filename-safe (caller's responsibility). */
  readonly slugOverride?: string;
  /** Skip writing the file — used by tests + --dry-run. */
  readonly dryRun?: boolean;
}

export interface ArtifactWriteRecord {
  readonly kind: ArtifactKind;
  readonly slug: string;
  readonly title: string;
  readonly date: string;
  readonly filePath: string;
  readonly memoryDir: string;
  readonly indexPath: string;
  readonly indexSynced: boolean;
}

export interface FrontmatterExtras {
  readonly sourceArtifact: string;
  readonly createdAt: string;
  readonly artifactType: ArtifactType;
  readonly extra?: Record<string, string | number>;
}

/** Length of an ISO calendar date (`YYYY-MM-DD`). */
const ISO_DATE_LENGTH = 10;

/** Longest request-id fragment kept in a generated slug. */
const MAX_SLUG_LENGTH = 64;

export function defaultDate(): string {
  return new Date().toISOString().slice(0, ISO_DATE_LENGTH);
}

export function sanitizeDate(date: string | undefined): string {
  if (date === undefined) return defaultDate();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`Invalid date "${date}": must be YYYY-MM-DD format`);
  }
  return date;
}

/** Strip everything outside `[A-Za-z0-9-]` and cap length so the slug
 *  stays filename-safe regardless of the user's `--rid` input. */
export function sanitizeRid(rid: string | undefined): string {
  if (!rid) return '';
  const cleaned = rid.replace(/[^A-Za-z0-9-]/g, '');
  return cleaned.length > 0 ? cleaned.slice(0, MAX_SLUG_LENGTH) : '';
}

export function buildSlug(
  prefix: string,
  date: string,
  rid: string | undefined,
  override?: string
): string {
  if (override) return override;
  const safe = sanitizeRid(rid);
  return safe ? `${prefix}-${date}-${safe}` : `${prefix}-${date}`;
}

export function buildFrontmatter(args: {
  name: string;
  description: string;
  kind: string;
  extras: FrontmatterExtras;
}): string {
  const lines = ['---', `name: ${args.name}`, `description: ${args.description}`, 'metadata:'];
  lines.push(`  type: ${args.kind}`);
  lines.push(`  artifactType: ${args.extras.artifactType}`);
  lines.push(`  sourceArtifact: ${args.extras.sourceArtifact}`);
  lines.push(`  createdAt: ${args.extras.createdAt}`);
  if (args.extras.extra) {
    for (const [key, value] of Object.entries(args.extras.extra)) {
      lines.push(`  ${key}: ${value}`);
    }
  }
  lines.push('---');
  return lines.join('\n');
}

export function readInputContent(input: string | { path: string }): string {
  if (typeof input === 'string') return input;
  return readFileSync(input.path, 'utf8');
}

export const KIND_TO_SUBDIR: Readonly<Record<ArtifactKind, string | null>> = {
  decision: 'audit-decisions',
  prompt: 'audit-prompts',
  'machine-output': null, // top-level (no subdir)
  narrative: null // top-level (no subdir)
};

export const KIND_TO_SLUG_PREFIX: Readonly<Record<ArtifactKind, string>> = {
  decision: 'audit-decision',
  prompt: 'audit-prompt',
  'machine-output': 'audit-output',
  narrative: 'audit-narrative'
};

export function resolvePath(args: {
  projectRoot: string;
  kind: ArtifactKind;
  slug: string;
  date: string;
}): { memoryDir: string; filePath: string } {
  const memoryDir = join(args.projectRoot, '.peaks', 'memory');
  const subdir = KIND_TO_SUBDIR[args.kind];
  const targetDir = subdir === null ? memoryDir : join(memoryDir, subdir);
  return {
    memoryDir,
    filePath: join(targetDir, `${args.slug}.md`)
  };
}
