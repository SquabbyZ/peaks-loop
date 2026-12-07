// tests/unit/services/memory/_memory-block-drop-diagnostics-helpers.ts
//
// The fixture tables behind `memory-block-drop-diagnostics.test.ts`: the marker
// constants and `block()`, the per-precondition block table, the document table
// used by the stable-extraction cases, the B2 session handoff, and the N1
// near-miss table. Extracted when the test file sat over the 500-line root-
// `tests/` cap; every row is unchanged from where it was declared inline.
//
// No `it()` lives here and the filename has no `.test.ts` suffix, so the unit
// config's `tests/unit/**/*.test.ts` collection ignores it.

import { END_MARKER, START_MARKER } from '~/src/services/memory/project-memory-service/index';

export const START = '<!-- peaks-memory:start -->';
export const END = '<!-- peaks-memory:end -->';

export function block(inner: string): string {
  return `${START}\n${inner}\n${END}`;
}

/**
 * One entry per precondition `parseBlockResult` can fail on, plus the two
 * shapes that are accepted. `accepted` is the pre-change behaviour of
 * `parseBlock` — the whole point is that it did not move.
 */
export const BLOCKS: ReadonlyArray<{
  name: string;
  raw: string;
  accepted: boolean;
  reason?: string;
}> = [
  { name: 'valid', raw: 'title: A\nkind: lesson\n---\nBody.', accepted: true },
  { name: 'valid-crlf', raw: 'title: A\r\nkind: lesson\r\n---\r\nBody.', accepted: true },
  {
    name: 'missing-separator',
    raw: 'title: A\nkind: lesson\nBody.',
    accepted: false,
    reason: 'missing-separator'
  },
  {
    name: 'missing-title',
    raw: 'kind: lesson\n---\nBody.',
    accepted: false,
    reason: 'missing-title'
  },
  {
    name: 'empty-title-value',
    raw: 'title:\nkind: lesson\n---\nBody.',
    accepted: false,
    reason: 'missing-title'
  },
  { name: 'missing-kind', raw: 'title: A\n---\nBody.', accepted: false, reason: 'missing-kind' },
  {
    name: 'empty-kind-value',
    raw: 'title: A\nkind:\n---\nBody.',
    accepted: false,
    reason: 'missing-kind'
  },
  {
    name: 'unknown-kind',
    raw: 'title: A\nkind: note\n---\nBody.',
    accepted: false,
    reason: 'unknown-kind'
  },
  {
    name: 'wrong-case-kind',
    raw: 'title: A\nkind: Lesson\n---\nBody.',
    accepted: false,
    reason: 'unknown-kind'
  },
  {
    name: 'empty-body',
    raw: 'title: A\nkind: lesson\n---\n   ',
    accepted: false,
    reason: 'empty-body'
  },
  // The standard STORED convention (`name:`/`description:`/`metadata.type`) is
  // still rejected on the extract path. NOT relaxed here — that is the user's
  // product call.
  {
    name: 'name-description-convention',
    raw: 'name: a\ndescription: A\nmetadata:\n  type: lesson\n---\nBody.',
    accepted: false,
    reason: 'missing-title'
  }
];

/** The documents the stable-extraction cases measure, with their pre-change counts. */
export const DOCS: ReadonlyArray<{
  name: string;
  content: string;
  extractedCount: number;
  droppedCount: number;
}> = [
  {
    name: 'one-valid',
    content: `${block('title: A\nkind: lesson\n---\nBody A.')}\n`,
    extractedCount: 1,
    droppedCount: 0
  },
  {
    name: 'valid-plus-bare-marker',
    content: `${block('title: A\nkind: lesson\n---\nBody A.')}\n${START}\n${END}\n`,
    extractedCount: 1,
    droppedCount: 1
  },
  {
    name: 'three-blocks-orchestrator-repro',
    content: `${block('title: A\nkind: lesson\n---\nBody A.')}\n${block('name: b\ndescription: B\nmetadata:\n  type: lesson\n---\nBody B.')}\n${START}\n${END}\n`,
    extractedCount: 1,
    droppedCount: 2
  },
  { name: 'no-blocks', content: 'prose only, no markers\n', extractedCount: 0, droppedCount: 0 },
  {
    name: 'unterminated-start',
    content: `${START}\ntitle: A\nkind: lesson\n---\nBody A.\n`,
    extractedCount: 0,
    droppedCount: 0
  }
];

/** The session artifact used by the B2 cases: two malformed blocks, one valid. */
export const SESSION_HANDOFF = [
  block('title: Probe valid memory\nkind: lesson\n---\nA stable fact.'),
  '<!-- peaks-memory:start -->\nno title, no separator\n<!-- peaks-memory:end -->',
  block('kind: lesson\n---\nno title field'),
  // Attribute-shaped marker: not a marker at all to the literal scan, so it is
  // invisible — no memory, and (see the B1 guard) no warning either.
  '<!-- peaks-memory:start kind=lesson -->\n\ninvisible\n\n<!-- peaks-memory:end -->',
  ''
].join('\n');

// `extracted` is the PRE-N1 count for each document — a near-miss contributes
// no memory, so these numbers are the promise that nothing new is extracted.
// `wants` is the literal the warning must quote back at the reader.
export const NEAR_MISSES: ReadonlyArray<{
  name: string;
  content: string;
  extracted: number;
  wants: string;
}> = [
  {
    name: 'attribute-in-start',
    content: `${block('title: A\nkind: lesson\n---\nBody A.')}\n<!-- peaks-memory:start kind=lesson -->\nBody.\n${END}\n`,
    extracted: 1,
    wants: START_MARKER
  },
  {
    name: 'attribute-in-end',
    content: `${START}\ntitle: A\nkind: lesson\n---\nBody A.\n<!-- peaks-memory:end kind=lesson -->\n`,
    extracted: 0,
    wants: END_MARKER
  },
  {
    name: 'no-spaces',
    content: `<!--peaks-memory:start-->\ntitle: A\nkind: lesson\n---\nBody A.\n${END}\n`,
    extracted: 0,
    wants: START_MARKER
  },
  {
    name: 'extra-space',
    content: `<!--  peaks-memory:start -->\ntitle: A\nkind: lesson\n---\nBody A.\n${END}\n`,
    extracted: 0,
    wants: START_MARKER
  }
];
