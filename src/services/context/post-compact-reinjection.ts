/** Post-compact engineering-state re-injection — reads state, builds the card. */

import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { readJobShapeDecision } from '../code/job-shape-decision.js';
import { describeNextSlice, tryReadJobProgress } from '../job/job-progress-store.js';
import { tryGetSessionDir } from '../session/getSessionDir.js';
import { getSessionIdCanonical } from '../session/session-manager.js';
import {
  POST_COMPACT_REINJECTION_BYTE_BUDGET,
  REINJECTION_BLOCK_HEADINGS,
  REINJECTION_BLOCK_LABELS,
  type PostCompactReinjectionCard,
  type PostCompactReinjectionFacts,
  type ReinjectionBlock
} from './post-compact-reinjection-model.js';
import { renderReinjectionCard, toPosix } from './post-compact-reinjection-render.js';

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

/**
 * Find the most recently modified request artifact under the session tree.
 *
 * A POINTER RESOLVER, not a content reader: it returns the artifact's name and
 * never opens it. Limited to `<session>/<role>/requests/*.md`, so the answer
 * cannot be an unrelated newer markdown file. Failures are returned alongside
 * the answer, because a bare `catch { continue }` makes "no requests yet" and
 * "the directory could not be read" indistinguishable — only `ENOENT` is silent.
 */
function findLatestRequestArtifact(
  projectRoot: string,
  sessionId: string
): { readonly rel: string | null; readonly warnings: readonly string[] } {
  const resolved = tryGetSessionDir(projectRoot, sessionId);
  if (!resolved.ok) return { rel: null, warnings: [] };
  const warnings: string[] = [];
  let roles: string[];
  try {
    roles = readdirSync(resolved.dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch (err) {
    // No session tree at all is the ordinary "nothing to point at" case; any
    // other failure is reported.
    if (errnoCode(err) !== 'ENOENT') warnings.push(`session tree unreadable: ${sessionId}`);
    return { rel: null, warnings };
  }
  let best: { rel: string; mtimeMs: number } | null = null;
  for (const role of roles) {
    const requestsDir = join(resolved.dir, role, 'requests');
    let files: string[];
    try {
      files = readdirSync(requestsDir).filter((name) => name.endsWith('.md'));
    } catch (err) {
      if (errnoCode(err) !== 'ENOENT') warnings.push(`requests dir unreadable: ${role}/requests`);
      continue;
    }
    for (const name of files) {
      try {
        const mtimeMs = statSync(join(requestsDir, name)).mtimeMs;
        if (best === null || mtimeMs > best.mtimeMs) {
          best = { rel: `${role}/requests/${name}`, mtimeMs };
        }
      } catch {
        // A single unreadable artifact must not hide the rest of the tree, but
        // it must not disappear either — a rename/delete racing this read is
        // the likely cause and it is worth knowing the answer is partial.
        warnings.push(`request artifact unreadable: ${role}/requests/${name}`);
      }
    }
  }
  return { rel: best === null ? null : best.rel, warnings };
}

/** The POSIX errno code on a thrown value, or `undefined` for anything else. */
function errnoCode(err: unknown): string | undefined {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
}

/** Never throws: each source is guarded and reports into `unresolved`. */
export function resolvePostCompactReinjectionFacts(input: {
  readonly projectRoot: string;
  readonly sessionId?: string | null | undefined;
}): PostCompactReinjectionFacts {
  const projectRoot = input.projectRoot;
  const unresolved: string[] = [];

  let sessionId: string | null = input.sessionId ?? null;
  if (sessionId === null) {
    try {
      sessionId = getSessionIdCanonical(projectRoot);
    } catch {
      sessionId = null;
    }
    if (sessionId === null) unresolved.push('session-id (no canonical binding)');
  }

  let jobId: string | null = null;
  let isJob = false;
  if (sessionId !== null) {
    try {
      const record = readJobShapeDecision(projectRoot, sessionId);
      isJob = record.decision.isJob;
      jobId = record.decision.suggestedJobId;
    } catch {
      unresolved.push('job-shape (not decided for this session)');
    }
  }

  let progress: PostCompactReinjectionFacts['progress'] = null;
  if (sessionId !== null && jobId !== null) {
    try {
      const read = tryReadJobProgress(projectRoot, sessionId, jobId);
      if (read === null) {
        unresolved.push('job-progress (no progress.json yet)');
      } else {
        progress = { done: read.done, total: read.total, currentSlice: read.currentSlice };
      }
    } catch {
      unresolved.push('job-progress (unreadable)');
    }
  }

  let latestRequest: string | null = null;
  if (sessionId !== null) {
    try {
      const found = findLatestRequestArtifact(projectRoot, sessionId);
      latestRequest = found.rel;
      for (const warning of found.warnings) unresolved.push(`latest-request (${warning})`);
    } catch {
      // The resolver reports its own failures; this is only for the
      // unforeseen, and it is still reported rather than silently dropped.
      unresolved.push('latest-request (resolver threw)');
    }
    if (latestRequest === null) unresolved.push('latest-request (none on disk)');
  }

  return { projectRoot, sessionId, jobId, isJob, progress, latestRequest, unresolved };
}

function buildBlocks(facts: PostCompactReinjectionFacts): ReinjectionBlock[] {
  const root = toPosix(facts.projectRoot);
  const blocks: ReinjectionBlock[] = [];

  // Rank 0 — identity.
  const identity: string[] = [`project: ${root}`];
  identity.push(`session: ${facts.sessionId ?? 'unbound'}`);
  blocks.push({
    rank: 0,
    heading: REINJECTION_BLOCK_HEADINGS[0] ?? 'state',
    label: REINJECTION_BLOCK_LABELS[0] ?? 'rank-0',
    lines: identity
  });

  // Rank 1 — pointers. Relative paths: the model's cwd is the project root,
  // so a relative path is both shorter and stable across machines.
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
  blocks.push({
    rank: 1,
    heading: REINJECTION_BLOCK_HEADINGS[1] ?? 'where to read',
    label: REINJECTION_BLOCK_LABELS[1] ?? 'rank-1',
    lines: pointers
  });

  // Rank 2 — the rules that only exist in the summarized history.
  blocks.push({
    rank: 2,
    heading: REINJECTION_BLOCK_HEADINGS[2] ?? 'rules',
    label: REINJECTION_BLOCK_LABELS[2] ?? 'rank-2',
    lines: [...AGENT_RUNTIME_RULES]
  });

  // Rank 3 — next action.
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
  blocks.push({
    rank: 3,
    heading: REINJECTION_BLOCK_HEADINGS[3] ?? 'next',
    label: REINJECTION_BLOCK_LABELS[3] ?? 'rank-3',
    lines: next
  });

  // Rank 4 — current work identity + progress.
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
  blocks.push({
    rank: 4,
    heading: REINJECTION_BLOCK_HEADINGS[4] ?? 'current work',
    label: REINJECTION_BLOCK_LABELS[4] ?? 'rank-4',
    lines: current
  });

  return blocks;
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
