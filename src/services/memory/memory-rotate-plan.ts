/**
 * Per-file candidate classification for the memory-rotation service.
 *
 * Every readable memory is resolved to a tier, then to none / an exclusion /
 * an actionable candidate. Tier A/B are never selected; tier D is report-only;
 * tier C is archived only when older than the retention window, unpinned and
 * unreferenced.
 */
import { readFileSync } from 'node:fs';
import { basename, relative } from 'node:path';
import {
  parseMemoryFrontmatter,
  type ParsedMemoryFrontmatter
} from './project-memory-service/parsers/frontmatter.js';
import { readExplicitTier, resolveTier, type MemoryRotationTier } from './memory-rotate-tiers.js';
import {
  findReferenceHits,
  isPinnedInMemoryIndex,
  resolveMemoryAge
} from './memory-rotate-scan.js';
import type {
  MemoryRotationCandidate,
  MemoryRotationExcluded,
  MemoryRotationReport,
  RotationContext
} from './memory-rotate-types.js';

/** Milliseconds in a day, used to render a candidate's age. */
const MS_PER_DAY = 86_400_000;

export function excludedRow(
  name: string,
  filePath: string,
  tier: MemoryRotationTier,
  reason: string
): MemoryRotationExcluded {
  return { name, filePath, tier, reason };
}

function deleteCandidateRow(args: {
  name: string;
  filePath: string;
  tier: MemoryRotationTier;
  tierReason: string;
  ageDays: number;
  ageBasis: 'frontmatter' | 'mtime';
}): MemoryRotationCandidate {
  return {
    name: args.name,
    filePath: args.filePath,
    tier: args.tier,
    tierReason: args.tierReason,
    action: 'delete-candidate',
    reason:
      'tier D (ephemeral/archived) — reported as a delete-candidate only; peaks never deletes',
    ageDays: args.ageDays,
    ageBasis: args.ageBasis
  };
}

function archiveCandidateRow(args: {
  name: string;
  filePath: string;
  tier: MemoryRotationTier;
  tierReason: string;
  ageDays: number;
  ageBasis: 'frontmatter' | 'mtime';
  retentionMonths: number;
}): MemoryRotationCandidate {
  return {
    name: args.name,
    filePath: args.filePath,
    tier: args.tier,
    tierReason: args.tierReason,
    action: 'archive',
    reason: `tier C, ${args.ageDays} days old (${args.ageBasis}) > ${args.retentionMonths}-month retention`,
    ageDays: args.ageDays,
    ageBasis: args.ageBasis
  };
}

interface RotationOutcome {
  tier: MemoryRotationTier;
  excluded?: MemoryRotationExcluded;
  candidate?: MemoryRotationCandidate;
}

/** Age in days plus the basis it was derived from. */
function memoryAge(
  frontmatter: string,
  filePath: string,
  now: Date
): { ageDays: number; basis: 'frontmatter' | 'mtime'; date: Date } {
  const { date, basis } = resolveMemoryAge(frontmatter, filePath);
  const ageDays = Math.max(0, Math.floor((now.getTime() - date.getTime()) / MS_PER_DAY));
  return { ageDays, basis, date };
}

/** The "referenced by N file(s)" exclusion reason. */
function referenceReason(hits: readonly string[], projectRoot: string): string {
  const preview = hits
    .slice(0, 2)
    .map((hit) => relative(projectRoot, hit).replaceAll('\\', '/'))
    .join(', ');
  return `referenced by ${hits.length} file(s) (${preview}${hits.length > 2 ? ', …' : ''})`;
}

function planTierCOutcome(args: {
  name: string;
  filePath: string;
  stem: string;
  tier: MemoryRotationTier;
  tierReason: string;
  pinned: boolean;
  ageDays: number;
  basis: 'frontmatter' | 'mtime';
  date: Date;
  ctx: RotationContext;
}): RotationOutcome {
  const { ctx } = args;
  if (args.date.getTime() >= ctx.cutoff.getTime()) {
    return { tier: args.tier }; // within the retention window — not a candidate yet
  }
  if (args.pinned) {
    return {
      tier: args.tier,
      excluded: excludedRow(args.name, args.filePath, args.tier, 'pinned in MEMORY.md index')
    };
  }

  const hits = findReferenceHits(args.stem, ctx.referenceRoots);
  if (hits.length > 0) {
    return {
      tier: args.tier,
      excluded: excludedRow(
        args.name,
        args.filePath,
        args.tier,
        referenceReason(hits, ctx.projectRoot)
      )
    };
  }

  return {
    tier: args.tier,
    candidate: archiveCandidateRow({
      name: args.name,
      filePath: args.filePath,
      tier: args.tier,
      tierReason: args.tierReason,
      ageDays: args.ageDays,
      ageBasis: args.basis,
      retentionMonths: ctx.retentionMonths
    })
  };
}

function planMemoryOutcome(args: {
  filePath: string;
  stem: string;
  parsed: ParsedMemoryFrontmatter;
  ctx: RotationContext;
}): RotationOutcome {
  const { filePath, stem, parsed, ctx } = args;
  const kind = parsed.kind.kind;
  const underArchived = filePath.startsWith(ctx.archivedPrefix);
  const pinned = isPinnedInMemoryIndex(ctx.memoryIndexText, stem);
  const explicitTier = readExplicitTier(parsed.frontmatter);
  const { tier, reason: tierReason } = resolveTier({ explicitTier, underArchived, pinned, kind });
  const name = parsed.name ?? stem;

  // Safety gate 1: tier A/B are never selected. Pinned files are reported
  // (the interesting case); unpinned A/B files are simply not candidates.
  if (tier === 'A' || tier === 'B') {
    if (!pinned) return { tier };
    return {
      tier,
      excluded: excludedRow(name, filePath, tier, 'pinned in MEMORY.md index')
    };
  }

  const { ageDays, basis, date } = memoryAge(parsed.frontmatter, filePath, ctx.now);

  if (tier === 'D') {
    // Report-only: never deleted, even with --apply (tier-1 decision).
    return {
      tier,
      candidate: deleteCandidateRow({ name, filePath, tier, tierReason, ageDays, ageBasis: basis })
    };
  }

  return planTierCOutcome({
    name,
    filePath,
    stem,
    tier,
    tierReason,
    pinned,
    ageDays,
    basis,
    date,
    ctx
  });
}

/** Classify one memory file and record it on the report, in file order. */
export function classifyRotationFile(
  filePath: string,
  ctx: RotationContext,
  report: MemoryRotationReport
): void {
  const stem = basename(filePath, '.md');
  let content: string;
  try {
    content = readFileSync(filePath, 'utf8');
  } catch {
    report.excluded.push({ name: stem, filePath, tier: 'C', reason: 'file could not be read' });
    return;
  }

  const parsed = parseMemoryFrontmatter(content);
  const outcome = planMemoryOutcome({ filePath, stem, parsed, ctx });
  report.tierCounts[outcome.tier] += 1;
  if (outcome.excluded !== undefined) report.excluded.push(outcome.excluded);
  if (outcome.candidate !== undefined) report.candidates.push(outcome.candidate);
}
