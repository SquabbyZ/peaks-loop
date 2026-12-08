/**
 * Route classification and the route record.
 *
 * Contract 1 and Contract 4 of the default-front-door request. The planner
 * classifies a request before it reads an intent profile or projects a plan:
 * a request that names a shipped skill is `explicit` and never reaches the
 * planner; everything else is `single-lane`, `multi-lane`, `ambiguous` or
 * `zero-lane`.
 *
 * The precedence is fixed and checked in this order:
 *   explicit > single-lane > multi-lane > ambiguous > zero-lane
 *
 * `explicit` is the first check because a named request always wins, even when
 * it spans several lanes. `ambiguous` beats the raw hint count: a reading that
 * could be read in or out is uncertainty, and this module never guesses.
 *
 * The route record is the one artifact a planner run writes when it actually
 * routes (rows 2 to 5). It carries no execution field and no verdict field —
 * the MVU-1 forbidden set is imported, not redefined — because recording a
 * route must never be readable as permission to run a lane.
 *
 * Dependency-free by design: one sibling import for the forbidden-field set,
 * no I/O, no network.
 */

import { FORBIDDEN_FIELDS } from './plan.mjs';

/** The five route classes `classifyRoute` may return. */
export const ROUTE_CLASSES = Object.freeze([
  'explicit',
  'single-lane',
  'multi-lane',
  'ambiguous',
  'zero-lane'
]);

/** The only outcomes a route record may carry. `explicit` writes no record. */
export const ROUTE_OUTCOMES = Object.freeze(['single-lane', 'multi-lane', 'question']);

/**
 * Fields a route record may never carry. The first five are the MVU-1 verdict
 * set; the rest are execution fields, so "the record says a lane ran" is
 * refused exactly like "the record says a lane passed".
 */
export const ROUTE_FORBIDDEN_FIELDS = Object.freeze([
  ...FORBIDDEN_FIELDS,
  'executed',
  'execution',
  'autoRun',
  'ran'
]);

/** The person's own words are capped at this many characters. */
export const MAX_REQUEST_EXCERPT = 200;

/** The one path the route record is written to, under the gitignored `sc/` directory. */
export function routeRecordPath(sessionId, rid) {
  return `.peaks/_runtime/${sessionId}/sc/route-${rid}.json`;
}

/** The number of usable lane hints in a request. */
function hintCount(laneHints) {
  if (!Array.isArray(laneHints)) return 0;
  return laneHints.filter((hint) => typeof hint === 'string' && hint.trim().length > 0).length;
}

/**
 * Classify a request into one route class.
 *
 * `namedSkill` is supplied only when the request names a shipped skill (any of
 * the 35, including a bee or a `peaks-race-*` lane); an unrecognised name is
 * passed as a disagreeing reading, so it falls back to `ambiguous` and asks a
 * question instead of being routed to a leaf that does not exist.
 *
 * `readingsAgree` defaults to true. When it is false, two admissible readings
 * give different hint counts, and the answer is `ambiguous` even if one reading
 * yields a single hint: the fallback runs before the count is trusted.
 */
export function classifyRoute({ namedSkill, laneHints, readingsAgree } = {}) {
  if (typeof namedSkill === 'string' && namedSkill.trim().length > 0) return 'explicit';
  const agree = readingsAgree !== false;
  const count = hintCount(laneHints);
  if (agree && count === 1) return 'single-lane';
  if (agree && count >= 2) return 'multi-lane';
  if (!agree) return 'ambiguous';
  return 'zero-lane';
}

/** Is a value a present, non-empty string? */
function presentString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Validate a route record.
 *
 * A record is written only for rows 2 to 5. `laneId` belongs to a
 * `single-lane` record, `planPath` to a `multi-lane` one, and `question` (with
 * an answer that stays empty until the person replies) to `question`. Every
 * other combination is refused, so a record cannot describe a route the
 * planner did not take.
 */
export function validateRouteRecord(record) {
  const errors = [];
  const fail = (code, message) => errors.push({ code, message });
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    fail('NOT_AN_OBJECT', 'the route record must be an object');
    return { ok: false, errors };
  }

  for (const field of ROUTE_FORBIDDEN_FIELDS) {
    if (Object.hasOwn(record, field)) {
      fail(
        'FORBIDDEN_FIELD',
        `the route record carries ${field}; a route record holds no lane verdict and no execution state`
      );
    }
  }

  if (!Number.isInteger(record.schemaVersion) || record.schemaVersion < 1) {
    fail('BAD_SCHEMA_VERSION', `route record schemaVersion ${String(record.schemaVersion)} is not a positive integer`);
  }
  for (const field of ['rid', 'sessionId', 'decidedAt']) {
    if (!presentString(record[field])) fail('EMPTY_FIELD', `the route record has an empty ${field}`);
  }
  if (!ROUTE_OUTCOMES.includes(record.outcome)) {
    fail('BAD_OUTCOME', `route outcome ${String(record.outcome)} is not one of ${ROUTE_OUTCOMES.join(', ')}`);
  }
  if (!Array.isArray(record.laneHints)) {
    fail('EMPTY_FIELD', 'the route record needs a laneHints array');
  } else {
    for (const hint of record.laneHints) {
      if (!presentString(hint)) fail('BAD_HINT', `route hint ${String(hint)} is not a non-empty string`);
    }
  }
  if (!presentString(record.requestExcerpt)) {
    fail('EMPTY_FIELD', 'the route record has an empty requestExcerpt');
  } else if (record.requestExcerpt.length > MAX_REQUEST_EXCERPT) {
    fail(
      'EXCERPT_TOO_LONG',
      `requestExcerpt is ${record.requestExcerpt.length} characters; the cap is ${MAX_REQUEST_EXCERPT}`
    );
  }

  const hasLaneId = presentString(record.laneId);
  const hasPlanPath = presentString(record.planPath);
  const hasQuestion = presentString(record.question);

  if (record.outcome === 'single-lane') {
    if (!hasLaneId) fail('MISSING_LANE_ID', 'a single-lane record must name the one lane it hands over to');
    if (hintCount(record.laneHints) !== 1) {
      fail('HINT_COUNT', 'a single-lane record must carry exactly one lane hint');
    }
    if (hasPlanPath) fail('UNEXPECTED_PLAN_PATH', 'a single-lane record opens no plan');
  } else if (record.outcome === 'multi-lane') {
    if (!hasPlanPath) fail('MISSING_PLAN_PATH', 'a multi-lane record must name the plan path');
    if (hintCount(record.laneHints) < 2) {
      fail('HINT_COUNT', 'a multi-lane record must carry at least two lane hints');
    }
    if (hasLaneId) fail('UNEXPECTED_LANE_ID', 'a multi-lane record hands over to no single lane');
  } else if (record.outcome === 'question') {
    if (!hasQuestion) fail('MISSING_QUESTION', 'a question record must carry the question it asked');
    if (record.answer !== undefined && record.answer !== null && typeof record.answer !== 'string') {
      fail('BAD_ANSWER', 'the answer is empty or a string until the person replies');
    }
    if (hasLaneId) fail('UNEXPECTED_LANE_ID', 'a question record hands over to no lane');
    if (hasPlanPath) fail('UNEXPECTED_PLAN_PATH', 'a question record opens no plan');
  }

  return { ok: errors.length === 0, errors };
}
