/**
 * MemoryPreflightService — orchestrator-facing API for the
 * "Orchestrator Memory Preflight" slice (see
 *
 * task-relevant and tiered:
 *   - selection is ranked against `taskTitle` with the deterministic fuzzy
 *     kernel (no network, no embeddings);
 *   - hot entries (standing rules / feedback) are ALWAYS eligible, ranked
 *     so the most relevant lead; warm entries (project / reference) are
 *     gated on relevance and capped well below hot;
 *   - three independent budgets are enforced — max items, max bytes, and a
 *     soft wall-clock budget for the selection step;
 *   - the emitted block stays a compact index (name + path + one-line) so
 *     the sub-agent drills down with `Read` on demand instead of receiving
 *     memo bodies wholesale (body inlining is opt-in via `includeBodies`).
 *
 * Consumes:
 *   - resolveMemoryPreflightConfig (Task 1) — merged defaults + per-project overlay
 *   - MemoryIndexReader (Task 3)            — reads .peaks/memory/index.json
 *   - fuzzyMatchWithKey                     — deterministic relevance kernel
 *   - truncateToCap                         — byte-cap truncation of the composed block
 *
 * Fail-soft contract: any selection error returns `available: false` with a
 * reason; it never throws and never blocks a dispatch.
 */
import { performance } from 'node:perf_hooks';

import { MemoryIndexReader } from './memory-index-reader.js';
import {
  resolveMemoryPreflightConfig,
  type MemoryPreflightConfig,
  type MemoryPreflightPrefsInput
} from './memory-preflight-config.js';
import {
  countItemsInBlock,
  renderEntry,
  type MemoryPreflightResult,
  type RankedEntry
} from './memory-preflight-support.js';
import { selectEntries } from './memory-preflight-selection.js';

export type { MemoryPreflightResult };

const TRUNCATION_SUFFIX_RESERVE_BYTES = 64;
const MAX_FIRST_LINE_CHARS = 160;

function truncateToCap(text: string, capBytes: number): { text: string; truncated: boolean } {
  if (Buffer.byteLength(text, 'utf8') <= capBytes) {
    return { text, truncated: false };
  }
  const sliced =
    text.slice(0, Math.max(0, capBytes - TRUNCATION_SUFFIX_RESERVE_BYTES)) + '\n…[truncated]';
  return { text: sliced, truncated: true };
}

/** Compose the index block (sections + optional cached memo bodies). */
function composeBlock(
  hotSelected: ReadonlyArray<RankedEntry>,
  warmSelected: ReadonlyArray<RankedEntry>,
  cachedMemoContents: ReadonlyMap<string, string>,
  config: MemoryPreflightConfig
): { composed: string; cachedCount: number } {
  const sections: string[] = [];
  if (hotSelected.length > 0) {
    sections.push('### Standing memory (always applied)');
    for (const r of hotSelected) sections.push(renderEntry(r.entry));
  }
  if (warmSelected.length > 0) {
    sections.push('### Task-relevant memory (drill down with Read)');
    for (const r of warmSelected) sections.push(renderEntry(r.entry));
  }

  let tail = '\n';
  let cachedCount = 0;
  if (config.includeBodies && cachedMemoContents.size > 0) {
    const bodies: string[] = [];
    for (const [path, body] of cachedMemoContents) {
      bodies.push(`### ${path}\n\n${body}`);
      cachedCount += 1;
    }
    tail = `\n\n## Requested memory details:\n${bodies.join('\n\n')}\n`;
  }

  const header = '## Project memory relevant to this task\n';
  return { composed: `${header}${sections.join('\n')}\n${tail}`, cachedCount };
}

export class MemoryPreflightService {
  private readonly reader: MemoryIndexReader;
  private readonly config: MemoryPreflightConfig;
  /** path -> body; sub-agent-requested memo contents (Task 4 deviation, see module header). */
  private readonly cachedMemoContents = new Map<string, string>();

  constructor(projectRoot: string, prefs: MemoryPreflightPrefsInput) {
    this.config = resolveMemoryPreflightConfig(prefs);
    this.reader = new MemoryIndexReader(projectRoot);
  }

  cacheMemoContent(path: string, content: string): void {
    if (!this.config.enabled) return;
    const bytes = Buffer.byteLength(content, 'utf8');
    if (bytes > this.config.contentCacheBytes) {
      // too big to ever fit; do not cache.
      return;
    }
    this.cachedMemoContents.set(path, content);
  }

  async fetchBlock(taskTitle: string): Promise<MemoryPreflightResult> {
    if (!this.config.enabled) return { available: false, reason: 'DISABLED' };
    try {
      return this.selectAndCompose(taskTitle ?? '');
    } catch (err) {
      // Fail-soft: a selection failure must never block a dispatch.
      return {
        available: false,
        reason: `SELECTION_ERROR: ${(err as Error).message ?? String(err)}`
      };
    }
  }

  private selectAndCompose(taskTitle: string): MemoryPreflightResult {
    const startedAt = performance.now();
    const tiered = this.reader.selectTiered();
    if (tiered === null) return { available: false, reason: 'MEMORY_INDEX_MISSING' };

    const { hotRanked, hotSelected, warmSelected, warmEligibleCount, timedOut } = selectEntries(
      tiered,
      taskTitle,
      this.config,
      startedAt
    );

    if (hotSelected.length === 0 && warmSelected.length === 0) {
      return { available: false, reason: 'NO_RELEVANT_MEMORY' };
    }

    const { composed, cachedCount } = composeBlock(
      hotSelected,
      warmSelected,
      this.cachedMemoContents,
      this.config
    );

    const { text, truncated } = truncateToCap(composed, this.config.maxBytes);
    const selectedCount = hotSelected.length + warmSelected.length;
    const droppedByItemCap =
      hotRanked.length - hotSelected.length + (warmEligibleCount - warmSelected.length);
    const droppedByBytes = truncated ? Math.max(0, selectedCount - countItemsInBlock(text)) : 0;
    const droppedCount = droppedByItemCap + droppedByBytes;

    return {
      available: true,
      block: text,
      feedbackListItems: selectedCount,
      cachedItemCount: cachedCount,
      hotSelected: hotSelected.length,
      warmSelected: warmSelected.length,
      bytesEmitted: Buffer.byteLength(text, 'utf8'),
      budgetTruncated: truncated || droppedByItemCap > 0 || timedOut,
      timedOut,
      truncated,
      droppedCount: droppedCount > 0 ? droppedCount : undefined
    };
  }
}

/**
 * `fetchBlock`. The bare role ("rd") carries almost no relevance signal,
 * so the first line of the task brief is appended (truncated) to give the
 * fuzzy kernel something to rank against. Pure and fail-soft.
 */
export function deriveMemoryQuery(role: string, taskBody: string | undefined): string {
  const firstLine = (taskBody ?? '').split('\n', 1)[0]?.trim() ?? '';
  const trimmed =
    firstLine.length > MAX_FIRST_LINE_CHARS ? firstLine.slice(0, MAX_FIRST_LINE_CHARS) : firstLine;
  return trimmed === '' ? role : `${role} ${trimmed}`;
}
