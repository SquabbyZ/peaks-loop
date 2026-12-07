/**
 * Post-compact re-injection — card renderer.
 *
 * Turns ordered blocks into the final card under a byte budget. Deterministic in
 * the strict sense: the output is a pure function of (blocks, budgetBytes). No
 * clock, no filesystem, no "best effort".
 */

import {
  POST_COMPACT_REINJECTION_BYTE_BUDGET,
  type ReinjectionBlock,
  type ReinjectionCard
} from './post-compact-reinjection-model.js';

function byteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

/** Forward-slash a path so the card's pointers are shell-dialect neutral. */
export function toPosix(p: string): string {
  return p.replaceAll('\\', '/');
}

/**
 * Render one block: a heading line, then the body lines indented two spaces.
 * A block is the smallest unit the drop rule can remove — it is never split,
 * because half a pointer list or half a rule reads as a complete answer and
 * is worse than an absent one.
 */
function renderBlock(block: ReinjectionBlock): string {
  const body = block.lines.map((line) => `  ${line}`).join('\n');
  return body.length > 0 ? `${block.heading}\n${body}` : block.heading;
}

/**
 * Assemble the card under a byte budget.
 *
 * THE RULE, stated so it can be checked rather than interpreted:
 *
 *   1. Blocks are rendered whole. Ranks are read in ascending order.
 *   2. A block is emitted iff its bytes still fit in the remaining budget.
 *      Otherwise it is SKIPPED and the walk CONTINUES — greedy by rank, not
 *      stop-at-first-miss. This is the only one of the two candidate rules
 *      that keeps the survival order meaningful: with stop-at-first-miss, one
 *      oversized low-priority block would evict every block after it,
 *      including the hard rules. Skipping cannot reorder anything, because
 *      ranks are still walked in order.
 *   3. Blocks are joined by a blank line, which is counted as part of the
 *      block being added (a separator is never emitted for a block that did
 *      not fit).
 *   4. If anything was dropped and the remaining budget admits it, one final
 *      line names the dropped ranks. It is ALL-OR-NOTHING: it is emitted only
 *      if it fits entirely, so no string is ever truncated mid-way and the
 *      byte accounting stays exact.
 *
 * Deterministic in the strict sense: the output is a pure function of
 * (blocks, budgetBytes). No clock, no filesystem, no "best effort".
 *
 * `budgetBytes` is injectable so the rule above is testable at any size; it
 * defaults to the declared ceiling and no production caller overrides it.
 */
export function renderReinjectionCard(input: {
  readonly blocks: ReadonlyArray<ReinjectionBlock>;
  readonly budgetBytes?: number | undefined;
}): ReinjectionCard {
  const budget = input.budgetBytes ?? POST_COMPACT_REINJECTION_BYTE_BUDGET;
  const ordered = [...input.blocks].sort((a, b) => a.rank - b.rank);

  const parts: string[] = [];
  const emittedRanks: number[] = [];
  const droppedRanks: number[] = [];
  let used = 0;

  for (const block of ordered) {
    const rendered = renderBlock(block);
    // A separator only ever counts once a block already exists, and it is
    // charged to the block being added so a skipped block leaves no residue.
    const cost = byteLength(rendered) + (parts.length > 0 ? 2 : 0);
    if (used + cost > budget) {
      droppedRanks.push(block.rank);
      continue;
    }
    parts.push(rendered);
    emittedRanks.push(block.rank);
    used += cost;
  }

  if (droppedRanks.length > 0) {
    const labelsByRank = new Map(ordered.map((b) => [b.rank, b.label] as const));
    const names = droppedRanks.map((rank) => labelsByRank.get(rank) ?? `rank ${rank}`).join(', ');
    const marker = `[peaks-loop] omitted (budget ${budget}B): ${names}`;
    const cost = byteLength(marker) + (parts.length > 0 ? 2 : 0);
    if (used + cost <= budget) {
      parts.push(marker);
      used += cost;
    }
  }

  const text = parts.join('\n\n');
  return {
    text,
    bytes: byteLength(text),
    budgetBytes: budget,
    emittedRanks,
    droppedRanks
  };
}
