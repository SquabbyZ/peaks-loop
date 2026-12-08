// tests/unit/skills/peaks-compose-method-cards.test.ts
//
// The distributed method-card layer, proved from the shipped tables: the eight
// cards parse, every lane's role-method card resolves, a lane's annotation set
// covers all four kinds, the plan carries the card digest, and the person-facing
// strings stay plain. The static scan proves the card table, the lane table and
// the planner modules carry no upstream or repository-absolute path.
//
// Dimensions:
//   - behavior:    the parser, the validation refusals, the annotation check
//   - integration: the shipped card table, the lane table and every source path
//   - render:      the digest shape and its stability
//   - a11y:        the method line and the keep/revert labels a person reads

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  CARD_KINDS,
  OBSERVABILITY_CATEGORIES,
  SYSTEMIC_CARD_IDS,
  annotationSetForLane,
  cardsForLane,
  digestMethodCards,
  parseMethodCards,
  validateAnnotations,
  validateMethodCards
} from '../../../skills/peaks-compose/lib/method-cards.mjs';
import {
  buildKeepRevertPicker,
  KEEP_CHOICE_LABEL,
  REVERT_CHOICE_LABEL,
  renderNodeMethodLine,
  validateKeepRevertLabels,
  validateMethodLine
} from '../../../skills/peaks-compose/lib/presentation.mjs';
import { confirmPlan, validateLanePlan } from '../../../skills/peaks-compose/lib/plan.mjs';
import {
  COMPOSE_DIR,
  METHOD_CARDS_PATH,
  REPO_ROOT,
  draftPlan,
  laneDigest,
  laneRows,
  methodCardRows
} from './compose-fixtures.js';

declareDimensions('tests/unit/skills/peaks-compose-method-cards.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const CARDS = methodCardRows();
const LANES = laneRows();
const SKILLS_ROOT = join(REPO_ROOT, 'skills');

/** A synthetic row shaped like a parsed card row. */
function card(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    cardId: 'role-method:peaks-idea',
    kind: 'role-method',
    version: '1',
    lanes: 'peaks-idea',
    oneLine: '先问清楚再动手',
    method: '问；写；验',
    signal: 'none',
    tuning: '补上缺的那一项',
    source: 'peaks-idea/references/methods.md',
    ...overrides
  };
}

/** Error codes of a verdict. */
function codes(result: { errors: Array<{ code: string }> }): string[] {
  return result.errors.map((error) => error.code);
}

/** Every path-shaped source resolves from the shipped skill tree root. */
function sourceExists(source: string): boolean {
  return existsSync(join(SKILLS_ROOT, source));
}

/** The forbidden upstream and absolute spellings a shipped file may not carry. */
function upstreamFindings(text: string): string[] {
  const findings: string[] = [];
  for (const marker of ['docs/superpowers/', '.peaks/memory/']) {
    if (text.includes(marker)) findings.push(marker);
  }
  if (/[A-Za-z]:[\\/]/.test(text)) findings.push('windows-absolute');
  if (/(^|\s)\/(?:home|Users|mnt|opt|var|tmp)\//m.test(text)) findings.push('posix-absolute');
  return findings;
}

describe('(behavior) the parser and the schema', () => {
  it('when the shipped table is parsed, should hold eight unique cards', () => {
    // given: the shipped method-card file
    // when: it is parsed
    // then: five role-method cards and three systemic ones, all ids unique
    expect(CARDS).toHaveLength(8);
    expect(new Set(CARDS.map((row) => row.cardId)).size).toBe(8);
    expect(CARDS.filter((row) => row.kind === 'role-method')).toHaveLength(LANES.length);
    for (const id of SYSTEMIC_CARD_IDS) {
      expect(CARDS.some((row) => row.cardId === id)).toBe(true);
    }
  });

  it('when the shipped table is validated with the lane table, should be clean', () => {
    // given: the shipped rows, the lane ids and a real source resolver
    // when: the shape and consistency rules run
    // then: no defect is named
    const result = validateMethodCards(CARDS, {
      laneIds: LANES.map((row) => row.laneId),
      sourceExists
    });
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('when a card breaks a rule, should refuse the table with a named code', () => {
    // given: one defect per rule, each against the eight real cards
    // when: the table is validated
    // then: each defect is named
    const base = CARDS.map((row) => ({ ...row }));
    const laneIds = LANES.map((row) => row.laneId);
    const cases: Array<[string, Record<string, string>[]]> = [
      ['UNKNOWN_KIND', [card({ kind: 'made-up' }), ...base.slice(1)]],
      ['DUPLICATE_CARD_ID', [base[0]!, { ...base[0]! }, ...base.slice(2)]],
      [
        'UNKNOWN_LANE',
        base.map((row) => (row.lanes === '*' ? row : { ...row, lanes: 'peaks-unknown' }))
      ],
      [
        'STAR_ON_ROLE_METHOD',
        base.map((row) => (row.kind === 'role-method' ? { ...row, lanes: '*' } : row))
      ],
      [
        'MISSING_SIGNAL',
        base.map((row) => (row.cardId === 'eval' ? { ...row, signal: 'none' } : row))
      ],
      [
        'UNRESOLVABLE_SOURCE',
        base.map((row) => (row.cardId === 'eval' ? { ...row, source: '/etc/passwd' } : row))
      ],
      [
        'UNKNOWN_SIGNAL',
        base.map((row) => (row.cardId === 'eval' ? { ...row, signal: 'made-up.detail' } : row))
      ],
      ['EMPTY_CELL', base.map((row) => (row.cardId === 'eval' ? { ...row, method: '' } : row))]
    ];
    for (const [expected, rows] of cases) {
      expect(codes(validateMethodCards(rows, { laneIds }))).toContain(expected);
    }
  });

  it('when a source path is missing from the tree, should refuse it', () => {
    // given: the shipped cards and a resolver that finds nothing
    // when: the table is validated
    // then: the unresolvable path is named
    const result = validateMethodCards(CARDS, {
      laneIds: LANES.map((row) => row.laneId),
      sourceExists: () => false
    });
    expect(codes(result)).toContain('UNRESOLVABLE_SOURCE');
  });
});

describe('(integration) the card-to-lane map and the shipped sources', () => {
  it('when every lane row is read, should resolve its methodCard to a role-method card', () => {
    // given: the shipped lane table and the card table
    // when: each row's methodCard is looked up
    // then: it exists, is a role-method card, and names the same lane
    const unresolved: string[] = [];
    for (const lane of LANES) {
      const found = CARDS.find((row) => row.cardId === lane.methodCard);
      if (found === undefined || found.kind !== 'role-method' || found.lanes !== lane.laneId) {
        unresolved.push(`${lane.laneId}: ${lane.methodCard}`);
      }
    }
    expect(unresolved).toEqual([]);
  });

  it('when each lane is annotated, should cover all four kinds', () => {
    // given: every lane id in the table
    // when: its annotation set is derived from the card table
    // then: it holds the lane's own card plus the three systemic cards, four kinds
    for (const lane of LANES) {
      const cards = cardsForLane(CARDS, lane.laneId);
      const kinds = new Set(cards.map((row) => row.kind));
      for (const kind of CARD_KINDS) expect(kinds.has(kind)).toBe(true);
      expect(annotationSetForLane(CARDS, lane.laneId)).toHaveLength(4);
      expect(validateAnnotations(annotationSetForLane(CARDS, lane.laneId), CARDS).ok).toBe(true);
    }
  });

  it('when every signal is read, should name an existing observability category', () => {
    // given: the shipped cards
    // when: each non-none signal is split into category and detail
    // then: its category is one the schema already declares
    for (const row of CARDS) {
      if (row.signal === 'none') continue;
      const category = row.signal.split('.')[0]!;
      expect(OBSERVABILITY_CATEGORIES).toContain(category);
    }
  });

  it('when every source is read, should resolve inside the shipped skill tree', () => {
    // given: the shipped cards and the repo's skills root
    // when: every path-shaped source is resolved
    // then: every one is a file
    const missing = CARDS.filter((row) => !row.source.startsWith('external:')).filter(
      (row) => !sourceExists(row.source)
    );
    expect(missing.map((row) => row.source)).toEqual([]);
  });
});

describe('(render) the digest', () => {
  it('when the same table is parsed twice, should produce the same digest', () => {
    // given: the same markdown read twice
    // when: each parse is digested
    // then: the digests agree
    const text = readFileSync(METHOD_CARDS_PATH, 'utf8');
    expect(digestMethodCards(parseMethodCards(text))).toBe(
      digestMethodCards(parseMethodCards(text))
    );
  });

  it('when one card changes, should produce a different digest', () => {
    // given: the shipped rows and a copy with one tuning clause changed
    // when: both are digested
    // then: the digests differ, so confirmation can notice
    const changed = CARDS.map((row) =>
      row.cardId === 'eval' ? { ...row, tuning: 'a different clause' } : row
    );
    expect(digestMethodCards(changed)).not.toBe(digestMethodCards(CARDS));
  });

  it('when the digest is rendered, should carry the sha256 prefix', () => {
    // given: the shipped rows
    // when: the digest is rendered
    // then: it is a sha256 hex digest
    expect(digestMethodCards(CARDS)).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('when the card table changed after the plan, should refuse confirmation', () => {
    // given: a draft plan and a digest that is no longer the table's
    // when: confirmation runs with both digests
    // then: the method digest mismatch is named
    const plan = draftPlan(LANES);
    const result = confirmPlan(plan, laneDigest(LANES), LANES, 'sha256:changed', CARDS);
    expect(codes(result)).toContain('METHOD_DIGEST_MISMATCH');
  });
});

describe('(behavior) the static content scan', () => {
  // The change surface. `intent-profile.mjs` is unchanged and lists
  // `.peaks/memory/` as a FORBIDDEN source prefix — a prohibition, not a
  // dependency, so the scan covers the files this layer touches.
  const SCANNED_MODULES = ['lane-pool.mjs', 'method-cards.mjs', 'plan.mjs', 'presentation.mjs'];

  it('when the card file, lane table and planner modules are scanned, should carry no upstream path', () => {
    // given: the distributed card file, the lane table and the method-layer modules
    // when: each is scanned for an upstream or repository-absolute path
    // then: none is found
    const files = [
      METHOD_CARDS_PATH,
      join(COMPOSE_DIR, 'references', 'lane-pool.md'),
      ...SCANNED_MODULES.map((name) => join(COMPOSE_DIR, 'lib', name))
    ];
    const offenders = files.flatMap((file) =>
      upstreamFindings(readFileSync(file, 'utf8')).map((finding) => `${file}: ${finding}`)
    );
    expect(offenders).toEqual([]);
  });

  it('when the card file is scanned, should carry no endpoint or credential token', () => {
    // given: the distributed card file
    // when: it is scanned for a network spelling
    // then: no http token, endpoint or credential name appears
    const text = readFileSync(METHOD_CARDS_PATH, 'utf8');
    expect(/\bhttps?\b/i.test(text)).toBe(false);
    expect(/api[_-]?key|authorization|password|secret/i.test(text)).toBe(false);
  });

  it('when a plan annotates every node, should pass against the card table', () => {
    // given: a two-node plan annotated from the shipped table
    // when: it is validated against the lane and card tables
    // then: it passes
    expect(validateLanePlan(draftPlan(LANES), LANES, CARDS).ok).toBe(true);
  });
});

describe('(a11y) the person-facing strings', () => {
  it('when each node is rendered, should show a plain method line with no card id', () => {
    // given: a node annotated from the shipped table
    // when: its method line is rendered
    // then: the line is non-empty, names no card id, no kind and no CLI verb
    const plan = draftPlan(LANES);
    const node = (plan.nodes as Array<Record<string, unknown>>)[0]!;
    const line = renderNodeMethodLine(node, CARDS);
    expect(line.length).toBeGreaterThan(0);
    expect(validateMethodLine(line, CARDS).ok).toBe(true);
    for (const row of CARDS) expect(line.includes(row.cardId)).toBe(false);
  });

  it('when a line leaks an internal term, should refuse it', () => {
    // given: lines carrying a card id, a kind name and a CLI verb
    // when: each is validated
    // then: each defect is named
    expect(codes(validateMethodLine('用 role-method:peaks-code 来做', CARDS))).toContain(
      'CARD_ID_IN_LINE'
    );
    expect(codes(validateMethodLine('用 eval 来做', CARDS))).toContain('KIND_IN_LINE');
    expect(codes(validateMethodLine('先跑 peaks evolution propose', CARDS))).toContain(
      'CLI_VERB_IN_LINE'
    );
  });

  it('when the keep/revert picker is built, should offer two plain outcomes', () => {
    // given: the keep-or-revert picker
    // when: its labels are read
    // then: two plain options, single-select, no internal term
    const picker = buildKeepRevertPicker();
    expect(picker.multiSelect).toBe(false);
    expect(picker.options).toEqual([KEEP_CHOICE_LABEL, REVERT_CHOICE_LABEL]);
    expect(validateKeepRevertLabels().ok).toBe(true);
  });
});
