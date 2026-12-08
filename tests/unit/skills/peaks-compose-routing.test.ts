// tests/unit/skills/peaks-compose-routing.test.ts
//
// Contracts 1, 2 and 4 of the default-front-door request, proved from the pure
// module and from the shipped SKILL.md:
//   - the precedence is explicit > single-lane > multi-lane > ambiguous >
//     zero-lane, stated in the description and as the first step of the body;
//   - `classifyRoute` implements that order and falls back to a question;
//   - the route record is validated per outcome and refuses a verdict or an
//     execution field;
//   - the handoff names both commands and never resets the 24h state;
//   - every one of the five lanes stays directly reachable by name.
//
// Dimensions:
//   - behavior:    the classifier's five outcomes and their precedence
//   - integration: the shipped SKILL.md and the route-record path under sc/
//   - render:      the three record shapes the planner may write
//   - a11y:        the refusal text a reader gets back

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parse as parseYaml } from 'yaml';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  MAX_REQUEST_EXCERPT,
  ROUTE_FORBIDDEN_FIELDS,
  classifyRoute,
  routeRecordPath,
  validateRouteRecord
} from '../../../skills/peaks-compose/lib/routing.mjs';
import { DIMENSIONS, mayRunLane } from '../../../skills/peaks-compose/lib/plan.mjs';
import { COMPOSE_DIR } from './compose-fixtures.js';

declareDimensions('tests/unit/skills/peaks-compose-routing.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SKILL_PATH = join(COMPOSE_DIR, 'SKILL.md');
const SKILL = readFileSync(SKILL_PATH, 'utf8');
const AT = '2026-12-08T00:00:00Z';

/** Frontmatter of a SKILL.md as a parsed object. */
function frontmatter(file: string): Record<string, unknown> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(file, 'utf8'));
  if (match?.[1] === undefined) throw new Error(`${file} has no frontmatter`);
  return (parseYaml(match[1]) ?? {}) as Record<string, unknown>;
}

/** The body after the frontmatter block. */
function bodyOf(text: string): string {
  return text.replace(/^---\r?\n[\s\S]*?\r?\n---/, '');
}

/** One heading's section, up to the next heading of the same or a higher level. */
function sectionOf(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) return '';
  const rest = text.slice(start + heading.length);
  const next = /^## /m.exec(rest);
  return next === null ? rest : rest.slice(0, next.index);
}

/** Every token present, first occurrences in the given order. */
function expectOrder(text: string, tokens: readonly string[]): void {
  const positions = tokens.map((token) => text.indexOf(token));
  expect(positions.every((position) => position >= 0)).toBe(true);
  for (let index = 1; index < positions.length; index += 1) {
    expect(positions[index]!).toBeGreaterThan(positions[index - 1]!);
  }
}

const PRECEDENCE = ['explicit', 'single-lane', 'multi-lane', 'ambiguous', 'zero-lane'] as const;

/** A valid single-lane record. */
function singleLaneRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    rid: 'rid-1',
    sessionId: 'session-1',
    decidedAt: AT,
    outcome: 'single-lane',
    laneHints: ['peaks-code'],
    requestExcerpt: 'fix the failing test',
    laneId: 'peaks-code',
    ...overrides
  };
}

/** A valid multi-lane record. */
function multiLaneRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    rid: 'rid-1',
    sessionId: 'session-1',
    decidedAt: AT,
    outcome: 'multi-lane',
    laneHints: ['peaks-design', 'peaks-content'],
    requestExcerpt: 'ship a page and a launch note',
    planPath: '.peaks/_runtime/session-1/sc/plan-rid-1.json',
    ...overrides
  };
}

/** A valid question record. */
function questionRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    rid: 'rid-1',
    sessionId: 'session-1',
    decidedAt: AT,
    outcome: 'question',
    laneHints: ['peaks-code'],
    requestExcerpt: 'do the thing',
    question: '这件事最后要的结果更接近哪一种？',
    answer: '',
    ...overrides
  };
}

/** The error codes of a verdict. */
function codes(result: { errors: Array<{ code: string }> }): string[] {
  return result.errors.map((error) => error.code);
}

describe('(behavior) classifyRoute — the precedence and the fallback', () => {
  it('when a request names a skill, should be explicit even when it spans lanes', () => {
    // given: a named skill and two lane hints
    // when: the route is classified
    // then: the explicit check wins before the hint count is read
    expect(
      classifyRoute({ namedSkill: 'peaks-code', laneHints: ['peaks-code', 'peaks-content'] })
    ).toBe('explicit');
    // The rest of the named pool behaves the same way.
    expect(classifyRoute({ namedSkill: 'peaks-race-code' })).toBe('explicit');
    expect(classifyRoute({ namedSkill: 'peaks-prd' })).toBe('explicit');
  });

  it('when exactly one lane hint is present, should be single-lane', () => {
    // given: one lane that accepts the whole request
    // when: the route is classified without disagreement
    // then: it is single-lane, not a plan
    expect(classifyRoute({ laneHints: ['peaks-code'] })).toBe('single-lane');
  });

  it('when two lane hints are present, should be multi-lane', () => {
    // given: two lanes whose outputs the person asked for
    // when: the route is classified
    // then: it is multi-lane and the MVU-1 plan is opened
    expect(classifyRoute({ laneHints: ['peaks-code', 'peaks-content'] })).toBe('multi-lane');
  });

  it('when the readings disagree, should be ambiguous even with one hint', () => {
    // given: a hint set one reading counts as one and another counts as two
    // when: the route is classified
    // then: uncertainty wins over the count and a question is asked
    expect(classifyRoute({ laneHints: ['peaks-code'], readingsAgree: false })).toBe('ambiguous');
  });

  it('when no lane hint is present, should be zero-lane', () => {
    // given: an empty hint set that agrees
    // when: the route is classified
    // then: no lane accepts the deliverable
    expect(classifyRoute({ laneHints: [] })).toBe('zero-lane');
    expect(classifyRoute({})).toBe('zero-lane');
  });
});

describe('(integration) the shipped planner states the precedence and the handoff', () => {
  it('when the description is read, should state the precedence in its first sentence', () => {
    // given: the planner's frontmatter description
    // when: the five route classes are located
    // then: they appear in the fixed order
    const description = String(frontmatter(SKILL_PATH).description ?? '');
    expectOrder(description, PRECEDENCE);
    expect(description).toContain('Default front door');
    expect(description).not.toMatch(/request that fits one lane/);
    expect(description).toContain('request that names a skill');
  });

  it('when the body is read, should make the precedence the first step of the flow', () => {
    // given: the planner's body
    // when: the first step and the five route classes are read
    // then: the order is stated as step zero, before intent reading
    const body = bodyOf(SKILL);
    const stepZero = body.indexOf('## Step 0');
    const stepOne = body.indexOf('## Step 1');
    expect(stepZero).toBeGreaterThanOrEqual(0);
    expect(stepOne).toBeGreaterThan(stepZero);
    expectOrder(body.slice(stepZero, stepOne), PRECEDENCE);
  });

  it('when the direct-entry list is read, should name all five lanes with explicit first', () => {
    // given: the planner's step zero
    // when: the direct-entry list and the explicit bullet are located
    // then: every lane is reachable by name and the explicit check comes first
    const step = sectionOf(bodyOf(SKILL), '## Step 0');
    for (const lane of ['peaks-idea', 'peaks-design', 'peaks-code', 'peaks-content', 'peaks-ops']) {
      expect(step).toContain(lane);
    }
    expect(step).toContain('peaks-solo');
    expect(step.indexOf('explicit')).toBeLessThan(step.indexOf('peaks-idea'));
  });

  it('when peaks-code is read, should keep its description byte-identical', () => {
    // given: the shipped peaks-code frontmatter
    // when: its description is hashed
    // then: the RL-8 description is the one committed before this change
    const description = String(
      frontmatter(join(COMPOSE_DIR, '..', 'peaks-code', 'SKILL.md')).description ?? ''
    );
    expect(createHash('sha256').update(description).digest('hex')).toBe(
      '2892762cc14b0bf1380377ac158959587c28ada3c72f400c9ac176ec8c787279'
    );
  });

  it('when the handoff section is read, should name both commands and never reset 24h', () => {
    // given: the planner's handoff section
    // when: the two commands and any reset instruction are searched
    // then: both commands are named and no reset exists
    const handoff = sectionOf(bodyOf(SKILL), '## 交接时的 presence 与 24h');
    expect(handoff).toContain('peaks skill presence:set');
    expect(handoff).toContain('peaks session 24h-mode claim');
    expect(handoff).toContain('--take-over');
    expect(SKILL).not.toContain('24h-mode reset');
  });

  it('when the route-record path is rendered, should land under sc/', () => {
    // given: a session id and a request id
    // when: the route-record path is rendered
    // then: it is the fourth sc/ artifact, never a repository file
    expect(routeRecordPath('session-1', 'rid-1')).toBe(
      '.peaks/_runtime/session-1/sc/route-rid-1.json'
    );
  });
});

describe('(render) the route record — one shape per outcome', () => {
  it('when a single-lane record is written, should open no plan', () => {
    // given: a single-lane record with one hint and a lane id
    // when: it is validated
    // then: it passes and carries no plan path
    const record = singleLaneRecord();
    expect(validateRouteRecord(record).ok).toBe(true);
    expect(Object.hasOwn(record, 'planPath')).toBe(false);
  });

  it('when a multi-lane record is written, should name the plan path', () => {
    // given: a multi-lane record with two hints and a plan path
    // when: it is validated
    // then: it passes, and the MVU-1 candidate order is unchanged
    expect(validateRouteRecord(multiLaneRecord()).ok).toBe(true);
    expect(DIMENSIONS).toEqual([
      'correctness',
      'completeness',
      'scope-minimal',
      'risk-minimal',
      'alternatives-first',
      'constraint-first'
    ]);
  });

  it('when a question record is written, should stay open until the person replies', () => {
    // given: a question record with an empty answer
    // when: it is validated
    // then: it passes, and an answered variant passes too
    expect(validateRouteRecord(questionRecord()).ok).toBe(true);
    expect(validateRouteRecord(questionRecord({ answer: '先查资料' })).ok).toBe(true);
    expect(validateRouteRecord(questionRecord({ laneHints: [] })).ok).toBe(true);
  });

  it('when the excerpt is over the cap, should refuse it', () => {
    // given: a request excerpt one character over the cap
    // when: the record is validated
    // then: the length is named
    const record = singleLaneRecord({ requestExcerpt: 'x'.repeat(MAX_REQUEST_EXCERPT + 1) });
    expect(codes(validateRouteRecord(record))).toContain('EXCERPT_TOO_LONG');
  });
});

describe('(behavior) the record can never become permission', () => {
  it('when a record carries an execution field, should refuse it', () => {
    // given: a record carrying one execution field at a time
    // when: each is validated
    // then: every one is refused as forbidden
    for (const field of ['executed', 'execution', 'autoRun', 'ran']) {
      expect(codes(validateRouteRecord({ ...singleLaneRecord(), [field]: true }))).toContain(
        'FORBIDDEN_FIELD'
      );
    }
  });

  it('when a record carries a verdict field, should refuse it', () => {
    // given: a record carrying one MVU-1 verdict field at a time
    // when: each is validated
    // then: every one is refused as forbidden
    for (const field of ROUTE_FORBIDDEN_FIELDS.filter((name) => !/execu|autoRun|ran/.test(name))) {
      expect(codes(validateRouteRecord({ ...singleLaneRecord(), [field]: true }))).toContain(
        'FORBIDDEN_FIELD'
      );
    }
    expect(mayRunLane({ status: 'draft' })).toBe(false);
  });

  it('when an outcome carries the wrong row fields, should refuse each mismatch', () => {
    // given: a single-lane record with a plan, a multi-lane record with no plan,
    //        and a question record with a lane id
    // when: each is validated
    // then: the mismatch is named
    expect(
      codes(validateRouteRecord(singleLaneRecord({ planPath: '.peaks/sc/plan.json' })))
    ).toContain('UNEXPECTED_PLAN_PATH');
    expect(codes(validateRouteRecord(multiLaneRecord({ planPath: undefined })))).toContain(
      'MISSING_PLAN_PATH'
    );
    expect(codes(validateRouteRecord(questionRecord({ laneId: 'peaks-code' })))).toContain(
      'UNEXPECTED_LANE_ID'
    );
  });
});

describe('(a11y) the refusal names what is wrong', () => {
  it('when an explicit outcome is written, should refuse it because row 1 writes no record', () => {
    // given: a record that claims the explicit outcome
    // when: it is validated
    // then: the outcome is named and the record is refused
    const result = validateRouteRecord(singleLaneRecord({ outcome: 'explicit' }));
    expect(codes(result)).toContain('BAD_OUTCOME');
    expect(result.errors.some((error) => error.message.includes('explicit'))).toBe(true);
  });

  it('when a verdict field is refused, should name the field in the message', () => {
    // given: a record carrying a verdict
    // when: it is validated
    // then: the message names the field so the write can be corrected
    const result = validateRouteRecord({ ...singleLaneRecord(), verdict: 'passed' });
    expect(result.errors.some((error) => error.message.includes('verdict'))).toBe(true);
  });
});
