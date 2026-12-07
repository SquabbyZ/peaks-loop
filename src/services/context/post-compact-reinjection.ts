/** Post-compact engineering-state re-injection — reads state, builds the card. */

import { describeNextSlice } from '../job/job-progress-store.js';
import {
  POST_COMPACT_REINJECTION_BYTE_BUDGET,
  REINJECTION_BLOCK_HEADINGS,
  REINJECTION_BLOCK_LABELS,
  type PostCompactReinjectionCard,
  type PostCompactReinjectionFacts,
  type ReinjectionBlock
} from './post-compact-reinjection-model.js';
import { renderReinjectionCard, toPosix } from './post-compact-reinjection-render.js';
import { resolvePostCompactReinjectionFacts } from './post-compact-reinjection-facts.js';

export { resolvePostCompactReinjectionFacts };

/**
 * Runtime rules that live ONLY in the message history, so a compaction destroys
 * them. Keep this array in THIS file: the tier-prose carrier guard reads its
 * test-scope rule line from here.
 */
export const AGENT_RUNTIME_RULES: ReadonlyArray<string> = Object.freeze([
  'CLI: run `node --import tsx src/cli/index.ts <cmd>`, never `pnpm exec tsx` — on Windows the latter truncates any argument at its first newline.',
  'Test scope: one file or pattern per run; the full suite requires PEAKS_FULL_TEST=1; a slice also runs the whole-tree tier tests/unit/standards + tests/unit/lint + the root of tests/unit/ (tests/unit/*.test.ts).',
  "Exit codes: never read a test result through a pipe (`| tail` reports tail's status); read ${PIPESTATUS[0]}.",
  'Never write `.claude/settings.local.json` from a slice — reproduce against a temp project copy via `--project <tmpdir>`.',
  'Git: commit / push policy is per-dispatch and is NOT inherited from this card — re-read the dispatch record before any state-mutating git command.',
  'No interactive questions: decide, act, and record the decision in the artifact.'
]);

// Rank 0 — identity.
function buildIdentityBlock(facts: PostCompactReinjectionFacts): ReinjectionBlock {
  const identity: string[] = [`project: ${toPosix(facts.projectRoot)}`];
  identity.push(`session: ${facts.sessionId ?? 'unbound'}`);
  return {
    rank: 0,
    heading: REINJECTION_BLOCK_HEADINGS[0] ?? 'state',
    label: REINJECTION_BLOCK_LABELS[0] ?? 'rank-0',
    lines: identity
  };
}

// Rank 1 — pointers. Relative paths: the model's cwd is the project root, so a
// relative path is both shorter and stable across machines.
function buildPointersBlock(facts: PostCompactReinjectionFacts): ReinjectionBlock {
  const pointers: string[] = [];
  if (facts.sessionId !== null) {
    const base = `.peaks/_runtime/${facts.sessionId}`;
    pointers.push(`session tree: ${base}/`);
    pointers.push(`requests: read the newest file under ${base}/<role>/requests/`);
    if (facts.jobId !== null)
      pointers.push(`job progress: ${base}/job/${facts.jobId}/progress.json`);
    pointers.push(`job shape: ${base}/job-shape.json`);
    pointers.push(`dispatch records: .peaks/_sub_agents/${facts.sessionId}/dispatch-*.json`);
  } else {
    pointers.push('session tree: unbound — run `peaks workspace init --project .` first');
  }
  pointers.push('project memory: .peaks/memory/ (read the index before assuming)');
  return {
    rank: 1,
    heading: REINJECTION_BLOCK_HEADINGS[1] ?? 'where to read',
    label: REINJECTION_BLOCK_LABELS[1] ?? 'rank-1',
    lines: pointers
  };
}

// Rank 2 — the rules that only exist in the summarized history.
function buildRulesBlock(): ReinjectionBlock {
  return {
    rank: 2,
    heading: REINJECTION_BLOCK_HEADINGS[2] ?? 'rules',
    label: REINJECTION_BLOCK_LABELS[2] ?? 'rank-2',
    lines: [...AGENT_RUNTIME_RULES]
  };
}

// Rank 3 — next action.
function buildNextBlock(facts: PostCompactReinjectionFacts): ReinjectionBlock {
  const next: string[] = [];
  if (facts.progress !== null) {
    next.push(`job ${facts.jobId ?? '?'}: ${describeNextSlice(facts.progress, facts.jobId)}`);
  } else if (facts.isJob) {
    next.push(
      `job ${facts.jobId ?? '?'}: no progress.json yet — resume at the first unfinished slice`
    );
  } else if (facts.latestRequest !== null) {
    // NOT "continue <path>": the newest artifact is only a guess at the live
    // request, so the card sends the model to the dispatch record instead.
    next.push(
      `no active job — confirm the live request from the dispatch record, then continue it`
    );
  } else {
    next.push('no job and no request on disk — re-read the user request before acting');
  }
  return {
    rank: 3,
    heading: REINJECTION_BLOCK_HEADINGS[3] ?? 'next',
    label: REINJECTION_BLOCK_LABELS[3] ?? 'rank-3',
    lines: next
  };
}

// Rank 4 — current work identity + progress.
function buildCurrentBlock(facts: PostCompactReinjectionFacts): ReinjectionBlock {
  const current: string[] = [];
  current.push(`session: ${facts.sessionId ?? 'unbound'}`);
  if (facts.jobId !== null) {
    current.push(`job: ${facts.jobId}${facts.isJob ? ' (job mode)' : ''}`);
  }
  if (facts.progress !== null) {
    current.push(
      `progress: ${facts.progress.done}/${facts.progress.total} — current ${facts.progress.currentSlice}`
    );
  }
  if (facts.latestRequest !== null) {
    current.push(`latest request artifact: ${facts.latestRequest}`);
  }
  return {
    rank: 4,
    heading: REINJECTION_BLOCK_HEADINGS[4] ?? 'current work',
    label: REINJECTION_BLOCK_LABELS[4] ?? 'rank-4',
    lines: current
  };
}

function buildBlocks(facts: PostCompactReinjectionFacts): ReinjectionBlock[] {
  return [
    buildIdentityBlock(facts),
    buildPointersBlock(facts),
    buildRulesBlock(),
    buildNextBlock(facts),
    buildCurrentBlock(facts)
  ];
}

/** The whole production surface: read facts, render under the budget. NEVER throws. */
export function buildPostCompactReinjectionCard(input: {
  readonly projectRoot: string;
  readonly sessionId?: string | null | undefined;
  readonly budgetBytes?: number | undefined;
}): PostCompactReinjectionCard {
  const budgetBytes = input.budgetBytes ?? POST_COMPACT_REINJECTION_BYTE_BUDGET;
  let facts: PostCompactReinjectionFacts;
  try {
    facts = resolvePostCompactReinjectionFacts({
      projectRoot: input.projectRoot,
      sessionId: input.sessionId ?? null
    });
  } catch {
    // Belt-and-braces for the unforeseen: an empty card contributes nothing.
    return {
      ok: false,
      text: '',
      bytes: 0,
      budgetBytes,
      sessionId: null,
      emittedRanks: [],
      droppedRanks: [],
      unresolved: ['facts-resolution-threw']
    };
  }

  const card = renderReinjectionCard({ blocks: buildBlocks(facts), budgetBytes });
  return {
    ok: true,
    text: card.text,
    bytes: card.bytes,
    budgetBytes: card.budgetBytes,
    sessionId: facts.sessionId,
    emittedRanks: card.emittedRanks,
    droppedRanks: card.droppedRanks,
    unresolved: facts.unresolved
  };
}

export {
  POST_COMPACT_REINJECTION_BYTE_BUDGET,
  REINJECTION_BLOCK_HEADINGS,
  REINJECTION_BLOCK_LABELS,
  REINJECTION_BLOCK_RANKS,
  type PostCompactReinjectionCard,
  type PostCompactReinjectionFacts,
  type ReinjectionBlock,
  type ReinjectionCard
} from './post-compact-reinjection-model.js';

export { renderReinjectionCard } from './post-compact-reinjection-render.js';
