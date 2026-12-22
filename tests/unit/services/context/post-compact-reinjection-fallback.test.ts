// tests/unit/services/context/post-compact-reinjection-fallback.test.ts
//
// The card builder tolerates missing heading/label metadata by falling back to
// stable short names. This file mocks the model maps as empty so every `??`
// fallback arm in the builder is exercised, and verifies the rendered card and
// omitted marker still use the fallback names.
//
// Dimensions covered: behavior, render; integration and a11y are omitted
// because this file exercises the pure metadata-fallback path with no
// filesystem boundary or operator-facing text beyond the rendered strings.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

vi.mock(
  '../../../../src/services/context/post-compact-reinjection-model.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/context/post-compact-reinjection-model.js')
      >();
    return {
      ...actual,
      REINJECTION_BLOCK_HEADINGS: {},
      REINJECTION_BLOCK_LABELS: {}
    };
  }
);

import { buildPostCompactReinjectionCard } from '../../../../src/services/context/post-compact-reinjection.js';

declareDimensions(
  'tests/unit/services/context/post-compact-reinjection-fallback.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'the metadata fallback is a pure in-memory path; no fs boundary beyond a temp root'
    },
    {
      dim: 'a11y',
      reason: 'the fallback strings are machine labels, not operator-facing copy'
    }
  ]
);

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-reinject-fallback-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — empty heading and label maps fall back safely', () => {
  it('when the metadata maps are empty, should render every block with a fallback heading', () => {
    // given: the model headings and labels are mocked as empty
    // when: the card is built
    // then: all five ranks still render under their fallback headings
    const root = tempRoot();
    const card = buildPostCompactReinjectionCard({ projectRoot: root });
    expect(card.ok).toBe(true);
    expect(card.emittedRanks).toEqual([0, 1, 2, 3, 4]);
    for (const heading of ['state', 'where to read', 'rules', 'next', 'current work']) {
      expect(card.text).toMatch(new RegExp(`(^|\\n)${heading}\\n`));
    }
  });

  it('when a block is dropped under an empty label map, should name it with its fallback label', () => {
    // given: empty labels and a 700-byte budget that drops only the rules block
    // when: the card is built
    // then: the omitted marker uses the rank fallback label
    const root = tempRoot();
    const card = buildPostCompactReinjectionCard({ projectRoot: root, budgetBytes: 700 });
    expect(card.ok).toBe(true);
    expect(card.droppedRanks).toContain(2);
    expect(card.text).toContain('(budget 700B):');
    expect(card.text).toContain('rank-2');
  });
});
