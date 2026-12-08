// tests/unit/skills/method-cards-downstream.test.ts
//
// The portability claim: a project that installs only the two skills resolves the
// method cards, the lane table and the plan validator from its own installed
// skill tree, with a synthetic observability file and no access to this
// repository's docs/, .peaks/memory/ or src/. The negative cases prove the check
// can fail: a removed card file and a lane the lane table does not hold.
//
// Dimensions:
//   - behavior:    the parser and validator from a clean temp tree
//   - integration: fs copy, the synthetic metrics file, the source paths
//   - render:      the plan the validator accepts
//   - a11y:        the plain method line a downstream person reads

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { beforeAll, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { REPO_ROOT, findUpstreamDependency } from './compose-fixtures.js';

declareDimensions('tests/unit/skills/method-cards-downstream.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

/** One synthetic event for each category Contract 3 maps. */
const EVENTS = [
  {
    schemaVersion: 1,
    ts: '2026-12-08T00:00:00.000Z',
    sessionId: 'session-1',
    category: 'dispatch',
    detail: { role: 'rd', status: 'ok', requestId: 'rid-1' }
  },
  {
    schemaVersion: 1,
    ts: '2026-12-08T00:00:01.000Z',
    sessionId: 'session-1',
    category: 'slice-transition',
    detail: { to: 'qa-handoff' }
  },
  {
    schemaVersion: 1,
    ts: '2026-12-08T00:00:02.000Z',
    sessionId: 'session-1',
    category: 'gate',
    detail: { gateId: 'file-size-ratchet', outcome: 'pass' }
  },
  {
    schemaVersion: 1,
    ts: '2026-12-08T00:00:03.000Z',
    sessionId: 'session-1',
    category: 'cycle',
    detail: { count: 2 }
  },
  {
    schemaVersion: 1,
    ts: '2026-12-08T00:00:04.000Z',
    sessionId: 'session-1',
    category: 'checkpoint',
    detail: { label: 'draft' }
  },
  {
    schemaVersion: 1,
    ts: '2026-12-08T00:00:05.000Z',
    sessionId: 'session-1',
    category: 'token-usage',
    detail: { tokens: 10 }
  }
];

const SECTION_ROOT = join(REPO_ROOT, 'skills');

/** A filename only: the temp tree's shape must not leak into an assertion message. */
function nameOnly(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** Build a temp project holding ONLY the two skills and a synthetic metrics file. */
function buildDownstreamTree(): {
  root: string;
  skillsRoot: string;
  cardPath: string;
  lanePath: string;
} {
  const root = mkdtempSync(join(tmpdir(), 'peaks-method-cards-'));
  const skillsRoot = join(root, 'skills');
  for (const skill of ['peaks-methodology', 'peaks-compose']) {
    cpSync(join(SECTION_ROOT, skill), join(skillsRoot, skill), { recursive: true });
  }
  const metrics = join(root, '.peaks', '_runtime', 'session-1', 'metrics');
  mkdirSync(metrics, { recursive: true });
  writeFileSync(
    join(metrics, 'slices.jsonl'),
    `${EVENTS.map((event) => JSON.stringify(event)).join('\n')}\n`,
    'utf8'
  );
  return {
    root,
    skillsRoot,
    cardPath: join(skillsRoot, 'peaks-methodology', 'references', 'method-cards.md'),
    lanePath: join(skillsRoot, 'peaks-compose', 'references', 'lane-pool.md')
  };
}

/** Load the planner modules from an arbitrary tree, by URL. */
async function loadPlanner(skillsRoot: string): Promise<Record<string, any>> {
  const libUrl = (name: string): string =>
    pathToFileURL(join(skillsRoot, 'peaks-compose', 'lib', name)).href;
  return {
    methodCards: await import(libUrl('method-cards.mjs')),
    lanePool: await import(libUrl('lane-pool.mjs')),
    plan: await import(libUrl('plan.mjs')),
    presentation: await import(libUrl('presentation.mjs'))
  };
}

describe('(behavior) the cards resolve from the installed tree', () => {
  let tree: ReturnType<typeof buildDownstreamTree>;
  let planner: Record<string, any>;

  beforeAll(async () => {
    tree = buildDownstreamTree();
    planner = await loadPlanner(tree.skillsRoot);
  });

  it('when the copied card file is parsed, should hold eight cards', () => {
    // given: the two installed skills, no rest of the repository
    // when: the card file is parsed by the copied module
    // then: eight unique cards parse
    const cards = planner.methodCards.parseMethodCards(readFileSync(tree.cardPath, 'utf8'));
    expect(cards).toHaveLength(8);
    expect(new Set(cards.map((row: { cardId: string }) => row.cardId)).size).toBe(8);
  });

  it('when the cards and lane table are validated, should pass with the synthetic tree', () => {
    // given: the copied card table and the copied lane table
    // when: the shipped shape and consistency rules run
    // then: it passes — the two skills are self-contained
    const cards = planner.methodCards.parseMethodCards(readFileSync(tree.cardPath, 'utf8'));
    const lanes = planner.lanePool.parseLanePool(readFileSync(tree.lanePath, 'utf8'));
    const result = planner.methodCards.validateMethodCards(cards, {
      laneIds: lanes.map((row: { laneId: string }) => row.laneId)
    });
    expect(result.ok).toBe(true);
  });

  it('when a lane is annotated, should cover all four kinds', () => {
    // given: the copied cards and lane table
    // when: each lane's annotation set is derived
    // then: every set covers four kinds and passes the annotation check
    const cards = planner.methodCards.parseMethodCards(readFileSync(tree.cardPath, 'utf8'));
    const lanes = planner.lanePool.parseLanePool(readFileSync(tree.lanePath, 'utf8'));
    for (const lane of lanes) {
      const ids = planner.methodCards.annotationSetForLane(cards, lane.laneId);
      expect(ids).toHaveLength(4);
      expect(planner.methodCards.validateAnnotations(ids, cards).ok).toBe(true);
    }
  });

  it('when the card file is removed, should return zero rows and refuse the plan', () => {
    // given: a second tree whose card file is deleted
    // when: the parser and the plan validator run
    // then: zero rows parse and a plan annotated from the missing table is refused
    const missing = buildDownstreamTree();
    rmSync(missing.cardPath);
    expect(existsSync(missing.cardPath)).toBe(false);
    const text = existsSync(missing.cardPath) ? readFileSync(missing.cardPath, 'utf8') : '';
    expect(planner.methodCards.parseMethodCards(text)).toEqual([]);
    const lanes = planner.lanePool.parseLanePool(readFileSync(missing.lanePath, 'utf8'));
    const plan = synthesizePlan(lanes, []);
    const result = planner.plan.validateLanePlan(plan, lanes, []);
    expect(result.ok).toBe(false);
    expect(result.errors.map((error: { code: string }) => error.code)).toContain('UNKNOWN_CARD_ID');
  });

  it('when a card table names a lane outside the lane table, should refuse it', () => {
    // given: the copied cards with one role card moved to an unknown lane
    // when: validation runs against the copied lane table
    // then: the unknown lane is named
    const cards = planner.methodCards.parseMethodCards(readFileSync(tree.cardPath, 'utf8'));
    const lanes = planner.lanePool.parseLanePool(readFileSync(tree.lanePath, 'utf8'));
    const mutated = cards.map((row: { kind: string }) =>
      row.kind === 'role-method' ? { ...row, lanes: 'peaks-unknown' } : row
    );
    const result = planner.methodCards.validateMethodCards(mutated, {
      laneIds: lanes.map((row: { laneId: string }) => row.laneId)
    });
    expect(result.errors.map((error: { code: string }) => error.code)).toContain('UNKNOWN_LANE');
  });
});

describe('(integration) the synthetic metrics file and the source paths', () => {
  let tree: ReturnType<typeof buildDownstreamTree>;
  let planner: Record<string, any>;

  beforeAll(async () => {
    tree = buildDownstreamTree();
    planner = await loadPlanner(tree.skillsRoot);
  });

  it('when the synthetic metrics file is read, should hold every mapped category', () => {
    // given: the file written by the fixture
    // when: it is parsed as JSONL
    // then: each Contract 3 category appears
    const lines = readFileSync(
      join(tree.root, '.peaks', '_runtime', 'session-1', 'metrics', 'slices.jsonl'),
      'utf8'
    )
      .split(/\r?\n/)
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as { category: string });
    const categories = new Set(lines.map((event) => event.category));
    for (const category of [
      'dispatch',
      'slice-transition',
      'gate',
      'cycle',
      'checkpoint',
      'token-usage'
    ]) {
      expect(categories.has(category)).toBe(true);
    }
  });

  it('when every card signal is read, should name a category the metrics file holds', () => {
    // given: the copied cards and the synthetic events
    // when: each non-none signal is split
    // then: its category is one the project's own state produced
    const cards = planner.methodCards.parseMethodCards(readFileSync(tree.cardPath, 'utf8'));
    const categories = new Set(EVENTS.map((event) => event.category));
    for (const row of cards) {
      if (row.signal === 'none') continue;
      expect(categories.has(row.signal.split('.')[0])).toBe(true);
    }
  });

  it('when every source is read, should be skill-tree-relative and never absolute', () => {
    // given: the copied cards
    // when: each path-shaped source is inspected
    // then: none is absolute or traversing, and the copied skill's own source exists
    const cards = planner.methodCards.parseMethodCards(readFileSync(tree.cardPath, 'utf8'));
    const offenders: string[] = [];
    for (const row of cards) {
      if (row.source.startsWith('external:')) continue;
      if (
        row.source.startsWith('/') ||
        /[A-Za-z]:[\\/]/.test(row.source) ||
        row.source.split('/').includes('..')
      ) {
        offenders.push(row.source);
        continue;
      }
      if (
        row.source.startsWith('peaks-methodology/') &&
        !existsSync(join(tree.skillsRoot, row.source))
      ) {
        offenders.push(row.source);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('when the distributed files are scanned, should carry no upstream dependency', () => {
    // given: the copied card file, lane table and EVERY planner module
    // when: each is scanned
    // then: no upstream dependency and no absolute path; the prefix constant is exempt
    const files = [
      tree.cardPath,
      tree.lanePath,
      ...readdirSync(join(tree.skillsRoot, 'peaks-compose', 'lib'))
        .filter((name) => name.endsWith('.mjs'))
        .map((name) => join(tree.skillsRoot, 'peaks-compose', 'lib', name))
    ];
    expect(files.length).toBeGreaterThan(5);
    const offenders = files.flatMap((file) =>
      findUpstreamDependency(readFileSync(file, 'utf8')).map(
        (finding) => `${nameOnly(file)}: ${finding}`
      )
    );
    expect(offenders).toEqual([]);
  });

  it('when an injected upstream path is scanned, should be caught', () => {
    // given: the copied card text with one upstream path appended
    // when: the same scan runs
    // then: the injected path is named, so the check cannot pass by not looking
    const text = `${readFileSync(tree.cardPath, 'utf8')}\nsee docs/superpowers/specs/x.md\n`;
    expect(findUpstreamDependency(text)).toContain('docs/superpowers/');
  });

  it('when an injected .peaks/memory read path is scanned, should be caught', () => {
    // given: a copied planner module's text with a `.peaks/memory/` read added
    // when: the same scan runs
    // then: the read path is named — only the forbidden-prefix constant is exempt
    const moduleText = readFileSync(
      join(tree.skillsRoot, 'peaks-compose', 'lib', 'method-cards.mjs'),
      'utf8'
    );
    expect(findUpstreamDependency(`${moduleText}\nreadFileSync('.peaks/memory/x.md')\n`)).toContain(
      '.peaks/memory/'
    );
  });

  it('when the forbidden-prefix constant is scanned, should not be a false positive', () => {
    // given: the copied intent-profile module, which names `.peaks/memory/` as a forbidden prefix
    // when: the scan runs
    // then: it is not a finding — the prohibition is allowed to name the path
    const text = readFileSync(
      join(tree.skillsRoot, 'peaks-compose', 'lib', 'intent-profile.mjs'),
      'utf8'
    );
    expect(text).toContain("'.peaks/memory/'");
    expect(findUpstreamDependency(text)).toEqual([]);
  });
});

describe('(render) the plan the validator accepts', () => {
  let tree: ReturnType<typeof buildDownstreamTree>;
  let planner: Record<string, any>;

  beforeAll(async () => {
    tree = buildDownstreamTree();
    planner = await loadPlanner(tree.skillsRoot);
  });

  it('when a two-node plan is annotated from the cards, should validate', () => {
    // given: the copied lane and card tables
    // when: a synthetic two-node plan is validated against both
    // then: it passes
    const cards = planner.methodCards.parseMethodCards(readFileSync(tree.cardPath, 'utf8'));
    const lanes = planner.lanePool.parseLanePool(readFileSync(tree.lanePath, 'utf8'));
    const plan = synthesizePlan(lanes, cards);
    expect(planner.plan.validateLanePlan(plan, lanes, cards).ok).toBe(true);
  });
});

describe('(a11y) the downstream person-facing line', () => {
  let tree: ReturnType<typeof buildDownstreamTree>;
  let planner: Record<string, any>;

  beforeAll(async () => {
    tree = buildDownstreamTree();
    planner = await loadPlanner(tree.skillsRoot);
  });

  it('when a node is rendered, should show a plain line with no card id', () => {
    // given: the copied cards and a node annotated from them
    // when: the method line is rendered
    // then: it is plain and leaks no card id, kind or CLI verb
    const cards = planner.methodCards.parseMethodCards(readFileSync(tree.cardPath, 'utf8'));
    const node = {
      methodologyCardIds: planner.methodCards.annotationSetForLane(cards, 'peaks-content')
    };
    const line = planner.presentation.renderNodeMethodLine(node, cards);
    expect(line.length).toBeGreaterThan(0);
    expect(planner.presentation.validateMethodLine(line, cards).ok).toBe(true);
  });
});

/** A valid two-node plan whose annotations come from the given card rows. */
function synthesizePlan(
  lanes: Array<Record<string, string>>,
  cards: Array<Record<string, string>>
): Record<string, unknown> {
  const annotations = (laneId: string): string[] =>
    cards.length === 0
      ? ['role-method:peaks-design', 'control-loop', 'eval', 'evolution']
      : (
          cards
            .filter((row) => row.kind === 'role-method' && row.lanes === laneId)
            .map((row) => row.cardId) as string[]
        ).concat(
          cards
            .filter((row) => row.kind !== 'role-method' && row.lanes === '*')
            .map((row) => row.cardId) as string[]
        );
  const node = (id: string, laneId: string, dependsOn: string[]): Record<string, unknown> => {
    const lane = lanes.find((row) => row.laneId === laneId);
    if (lane === undefined) throw new Error(`lane ${laneId} is not in the table`);
    return {
      id,
      laneId,
      plainLabel: `step ${id}`,
      input: ['the previous step output'],
      output: [`the ${laneId} artifact`],
      acceptanceGate: lane.acceptanceGate,
      humanConfirmation: lane.humanConfirmation,
      dependsOn,
      methodologyCardIds: annotations(laneId)
    };
  };
  return {
    schemaVersion: 1,
    rid: 'rid-1',
    sessionId: 'session-1',
    profileVersion: 1,
    lanePoolDigest: 'sha256:unused',
    status: 'draft',
    nodes: [node('n1', 'peaks-design', []), node('n2', 'peaks-content', ['n1'])],
    edges: [{ from: 'n1', to: 'n2' }],
    createdAt: '2026-12-08T00:00:00Z',
    confirmedAt: null,
    confirmation: null,
    stop: null,
    artifactPath: 'sc/plan-rid-1.json',
    methodCardsDigest: 'sha256:unused'
  };
}
