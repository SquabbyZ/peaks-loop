/**
 *
 * Generalizes the original `decision-writer.ts` (which only knew how to
 * persist a `RedLineAudit` snapshot) into a polymorphic writer that
 * handles the 4 artifact types produced during a peaks-loop audit:
 *
 *   1. **decision**      — `RedLineAudit` snapshot             → audit-decisions/<slug>.md
 *   2. **prompt**        — methodology input (LLM-facing text) → audit-prompts/<slug>.md
 *   3. **machine-output** — JSON audit result                  → audit-<date>-<slug>.md (envelope)
 *   4. **narrative**     — free-form prose report              → <slug>.md (top level)
 *
 * Each writer enforces canonical frontmatter (`name` / `description` /
 * `metadata.type` ∈ ProjectMemoryKind / `metadata.artifactType`) so the
 * `.peaks/memory/` shape stays compliant with `memory-shape-guard.test.ts`.
 *
 * Back-compat: `writeAuditDecision` in `decision-writer.ts` re-exports
 * `writeDecision` so existing callers of `peaks audit static --record`
 * keep working unchanged.
 *
 * Design notes (Karpathy #1 Think Before Coding):
 *
 *   - **Why 4 writers instead of 1 polymorphic writer?** Each artifact
 *     type has a distinct subdir + envelope semantics. A single writer
 *     with a kind-flag would need conditional logic on every field. Four
 *     named writers are 4 × ~30 lines each vs. 1 × ~150 line monolith
 *     with nested if-trees. The cost of polymorphism here is lower
 *     clarity; the cost of 4 small writers is one extra import line at
 *     the call site.
 *
 *   - **Why a strict frontmatter contract on every writer?** The memory
 *     parser (`parseStoredMemoryFile` in `project-memory-service.ts`)
 *     silently ignores unknown frontmatter keys. Adding `metadata.artifactType`
 *     is therefore safe — it's additive, never breaks existing readers.
 *     But adding it consistently across all 4 writers means new files
 *     can be queried by artifactType in future tooling.
 *
 *   - **Why JSON envelope for machine-output?** Raw `.json` files at the
 *     top of `.peaks/memory/` are forbidden by the memory-shape guard.
 *     Wrapping JSON in a `.md` envelope (fenced ```json block) keeps
 *     the original bytes byte-for-byte intact while restoring compliance.
 *     The envelope also adds a human-readable H1 + summary table.
 *
 *   - **Out of scope:** index.json generation, warm-layer extraction, hot
 *     layer routing — the existing memory service handles those. We only
 *     write files; the service indexes them on next read.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RedLineAudit } from './types.js';
import { readMemoryIndex } from '../memory/project-memory-service.js';
import { renderDecisionMarkdown } from './decision-writer.js';
import {
  buildFrontmatter,
  buildSlug,
  KIND_TO_SLUG_PREFIX,
  resolvePath,
  sanitizeDate,
  type ArtifactWriterOptions,
  type ArtifactWriteRecord
} from './artifact-writer-support.js';

export type {
  ArtifactKind,
  ArtifactType,
  ArtifactWriterOptions,
  ArtifactWriteRecord
} from './artifact-writer-support.js';
export {
  writeMachineOutput,
  writeNarrative,
  type MachineOutputInput,
  type NarrativeInput
} from './artifact-writer-output.js';

// ---------------------------------------------------------------------------
// Writer 1: decision (back-compat with original decision-writer)
// ---------------------------------------------------------------------------

export function writeDecision(
  audit: RedLineAudit,
  options: ArtifactWriterOptions
): ArtifactWriteRecord {
  const date = sanitizeDate(options.date);
  const slug = buildSlug(KIND_TO_SLUG_PREFIX.decision, date, options.rid, options.slugOverride);
  const { memoryDir, filePath } = resolvePath({
    projectRoot: options.projectRoot,
    kind: 'decision',
    slug,
    date
  });
  const renderOpts = options.rid ? { date, rid: options.rid } : { date };
  const markdown = renderDecisionMarkdown(audit, renderOpts);

  if (!options.dryRun) {
    mkdirSync(join(options.projectRoot, '.peaks', 'memory', 'audit-decisions'), {
      recursive: true
    });
    writeFileSync(filePath, markdown, { mode: 0o644 });
  }

  const index = readMemoryIndex(options.projectRoot);
  const indexPath = join(memoryDir, 'index.json');

  return {
    kind: 'decision',
    slug,
    title: `Audit Decision ${date}${options.rid ? ` (${options.rid})` : ''}`,
    date,
    filePath,
    memoryDir,
    indexPath,
    indexSynced: index !== null
  };
}

// ---------------------------------------------------------------------------
// Writer 2: prompt (methodology, audit-prompts/<slug>.md)
// ---------------------------------------------------------------------------

export interface PromptInput {
  readonly name: string;
  readonly description: string;
  readonly body: string;
}

export function writePrompt(
  input: PromptInput,
  options: ArtifactWriterOptions
): ArtifactWriteRecord {
  const date = sanitizeDate(options.date);
  const slug = buildSlug(KIND_TO_SLUG_PREFIX.prompt, date, options.rid, options.slugOverride);
  const { memoryDir, filePath } = resolvePath({
    projectRoot: options.projectRoot,
    kind: 'prompt',
    slug,
    date
  });

  const frontmatter = buildFrontmatterForPrompt(slug, input.description, date);
  const markdown = `${frontmatter}\n\n# ${input.name}\n\n${input.body}\n`;

  if (!options.dryRun) {
    mkdirSync(join(options.projectRoot, '.peaks', 'memory', 'audit-prompts'), {
      recursive: true
    });
    writeFileSync(filePath, markdown, { mode: 0o644 });
  }

  const index = readMemoryIndex(options.projectRoot);
  const indexPath = join(memoryDir, 'index.json');
  return {
    kind: 'prompt',
    slug,
    title: input.name,
    date,
    filePath,
    memoryDir,
    indexPath,
    indexSynced: index !== null
  };
}

function buildFrontmatterForPrompt(slug: string, description: string, date: string): string {
  return buildFrontmatter({
    name: slug,
    description,
    kind: 'reference',
    extras: {
      sourceArtifact: 'peaks audit artifact write --kind prompt',
      createdAt: date,
      artifactType: 'prompt'
    }
  });
}
