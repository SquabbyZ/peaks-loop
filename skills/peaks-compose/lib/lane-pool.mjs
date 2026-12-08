/**
 * The lane table the composer plans against.
 *
 * This module is dependency-free on purpose: it reads one markdown table of
 * allowed lanes and answers three questions — which lanes exist, what is the
 * table's digest, and what to say when a plan names a lane that is not there.
 * It performs no I/O of its own (the caller hands it the file text), so the
 * same table can be checked by a test, by the planner, and by the plan's
 * confirmation step without a second parser.
 *
 * The one rule the table exists for: the planner never invents a lane. A lane
 * outside this table is refused with a plain message naming the nearest
 * allowed lanes, and no plan is produced.
 */

import { createHash } from 'node:crypto';

/** The five orchestrator-tier lanes the frozen model names. */
export const REQUIRED_LANES = Object.freeze([
  'peaks-idea',
  'peaks-design',
  'peaks-code',
  'peaks-content',
  'peaks-ops'
]);

/** The columns every row carries, in order. */
export const LANE_COLUMNS = Object.freeze([
  'laneId',
  'tier',
  'oneLine',
  'input',
  'output',
  'acceptanceGate',
  'humanConfirmation',
  'source',
  'methodCard'
]);

/** Every row must be an orchestrator; bees and fast lanes have no rows. */
export const LANE_TIER = 'orchestrator';

/** Split one markdown table line into trimmed cells; a pipe inside a cell is not allowed. */
function cellsOf(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) return [];
  return trimmed
    .slice(1, -1)
    .split('|')
    .map((cell) => cell.trim());
}

/** Is this line the table's header row? */
function isHeaderRow(line) {
  const cells = cellsOf(line);
  return cells.length === LANE_COLUMNS.length && LANE_COLUMNS.every((column, i) => cells[i] === column);
}

/**
 * Parse the lane table out of its markdown document.
 *
 * Returns `[]` when no table is present, so a caller can tell "no lanes" from a
 * parse crash. Rows keep the column order above.
 */
export function parseLanePool(markdown) {
  const lines = markdown.split(/\r?\n/);
  const header = lines.findIndex(isHeaderRow);
  if (header === -1) return [];
  const rows = [];
  for (let index = header + 2; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trimStart().startsWith('|')) break;
    const cells = cellsOf(line);
    if (cells.length !== LANE_COLUMNS.length) continue;
    rows.push(Object.fromEntries(LANE_COLUMNS.map((column, i) => [column, cells[i]])));
  }
  return rows;
}

/**
 * The table's digest, keyed on the parsed rows rather than on whitespace.
 *
 * Column order is fixed above, so reformatting the markdown does not make an
 * existing plan stale; adding, removing or editing a row does.
 */
export function digestLanePool(rows) {
  const canonical = rows
    .map((row) => LANE_COLUMNS.map((column) => `${column}=${row[column]}`).join('\u0001'))
    .join('\u0002');
  return `sha256:${createHash('sha256').update(canonical).digest('hex')}`;
}

/** The row for `laneId`, or `null`. */
export function findLane(rows, laneId) {
  return rows.find((row) => row.laneId === laneId) ?? null;
}

/** Edit distance, used only to name the nearest allowed lanes in a refusal. */
function distance(a, b) {
  const previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let last = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const saved = previous[j];
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1));
      last = saved;
    }
  }
  return previous[b.length];
}

/** The `limit` closest lane ids to an unknown one, closest first. */
export function nearestLaneIds(rows, laneId, limit = 2) {
  return rows
    .map((row) => ({ laneId: row.laneId, d: distance(laneId, row.laneId) }))
    .sort((left, right) => left.d - right.d || left.laneId.localeCompare(right.laneId))
    .slice(0, limit)
    .map((entry) => entry.laneId);
}

/**
 * Refuse a lane id the table does not hold, in plain words.
 *
 * Returns `{ ok: false, code, laneId, message }`; the caller renders the
 * message as-is. The refusal never writes a plan and never changes the
 * profile's state.
 */
export function refuseUnknownLane(rows, laneId) {
  const nearest = nearestLaneIds(rows, laneId);
  const allowed = nearest.length > 0 ? nearest.join('、') : '没有可用的做法';
  return {
    ok: false,
    code: 'UNKNOWN_LANE',
    laneId,
    message: `没有「${laneId}」这种做法。可以选的是：${allowed}。`
  };
}

/**
 * Shape checks the table must satisfy on its own.
 *
 * Whether a row names a SHIPPED skill (and whether its source heading exists)
 * is the guard test's job — that needs the tree, and this module stays pure.
 */
export function validateLanePool(rows) {
  const errors = [];
  if (rows.length === 0) {
    errors.push({ code: 'EMPTY_TABLE', message: 'lane table has no rows' });
    return { ok: false, errors };
  }
  const seen = new Set();
  for (const row of rows) {
    if (seen.has(row.laneId)) {
      errors.push({ code: 'DUPLICATE_LANE', message: `lane ${row.laneId} appears more than once` });
    }
    seen.add(row.laneId);
    for (const column of LANE_COLUMNS) {
      if (typeof row[column] !== 'string' || row[column].length === 0) {
        errors.push({ code: 'EMPTY_CELL', message: `lane ${row.laneId} has an empty ${column}` });
      }
    }
    if (row.tier !== LANE_TIER) {
      errors.push({
        code: 'NON_ORCHESTRATOR_TIER',
        message: `lane ${row.laneId} has tier ${row.tier}; only ${LANE_TIER} lanes are plan nodes`
      });
    }
    if (row.laneId.startsWith('peaks-race-')) {
      errors.push({
        code: 'FAST_LANE_PRESENT',
        message: `lane ${row.laneId} is a fast lane; fast lanes are not plan nodes in v2`
      });
    }
  }
  for (const required of REQUIRED_LANES) {
    if (!seen.has(required)) {
      errors.push({ code: 'MISSING_REQUIRED_LANE', message: `required lane ${required} has no row` });
    }
  }
  return { ok: errors.length === 0, errors };
}
