// Tiered, budgeted memory selection for the orchestrator memory preflight.

import { performance } from 'node:perf_hooks';

import { fuzzyMatchWithKey } from '../fuzzy-matching/fuzzy-match-service.js';
import type { MemoryIndexReader } from './memory-index-reader.js';
import type { MemoryPreflightConfig } from './memory-preflight-config.js';
import type { MemoryIndexEntry } from '../memory/memory-search-service.js';
import { MIN_TOKEN_LENGTH, tokenHits, type RankedEntry } from './memory-preflight-support.js';

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'not',
  'are',
  'was',
  'but',
  'you',
  'all',
  'any',
  'can',
  'has',
  'its',
  'our',
  'out',
  'use',
  'via',
  'per',
  'into',
  'when',
  'then',
  'than',
  'they',
  'their',
  'should',
  'must'
]);

function queryTokens(query: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of query.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length < MIN_TOKEN_LENGTH || STOPWORDS.has(raw) || seen.has(raw)) continue;
    seen.add(raw);
    out.push(raw);
  }
  return out;
}

type TieredEntries = NonNullable<ReturnType<MemoryIndexReader['selectTiered']>>;

type SelectionResult = {
  readonly hotRanked: RankedEntry[];
  readonly hotSelected: RankedEntry[];
  readonly warmSelected: RankedEntry[];
  readonly warmEligibleCount: number;
  readonly timedOut: boolean;
};

export function selectEntries(
  tiered: TieredEntries,
  taskTitle: string,
  config: MemoryPreflightConfig,
  startedAt: number
): SelectionResult {
  const hotSet = new Set<MemoryIndexEntry>(tiered.hot);
  const tokens = queryTokens(taskTitle);
  const rankedAll = rankByRelevance(taskTitle, [...tiered.hot, ...tiered.warm]);
  const hotRanked = rankedAll.filter((r) => hotSet.has(r.entry));
  const hotSelected = hotRanked.slice(0, config.hotItemCap);

  let timedOut = performance.now() - startedAt >= config.selectionTimeBudgetMs;
  const warmSelected: RankedEntry[] = [];
  let warmEligibleCount = 0;
  if (!timedOut && config.warmItemCap > 0) {
    const warmRanked = rankedAll
      .filter((r) => !hotSet.has(r.entry))
      .filter(
        (r) =>
          tokenHits(`${r.entry.name} ${r.entry.description}`.toLowerCase(), tokens) >=
          config.warmMinTokenHits
      );
    warmEligibleCount = warmRanked.length;
    for (const candidate of warmRanked) {
      if (warmSelected.length >= config.warmItemCap) break;
      if (performance.now() - startedAt >= config.selectionTimeBudgetMs) {
        timedOut = true;
        break;
      }
      warmSelected.push(candidate);
    }
  }

  return { hotRanked, hotSelected, warmSelected, warmEligibleCount, timedOut };
}

function rankByRelevance(query: string, entries: MemoryIndexEntry[]): RankedEntry[] {
  if (entries.length === 0) return [];
  const tokens = queryTokens(query);
  if (tokens.length === 0) {
    return entries.map((entry) => ({ entry, score: 0 }));
  }

  const accumulated = new Map<MemoryIndexEntry, number>();
  for (const token of tokens) {
    const matches = fuzzyMatchWithKey(token, entries, {
      keyFn: (e) => `${e.name} ${e.description}`,
      limit: entries.length,
      caseSensitive: false
    });
    for (const match of matches) {
      accumulated.set(match.item, (accumulated.get(match.item) ?? 0) + match.score);
    }
  }

  return entries
    .map((entry) => ({ entry, score: accumulated.get(entry) ?? 0 }))
    .sort((a, b) => b.score - a.score);
}
