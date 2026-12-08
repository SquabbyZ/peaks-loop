/**
 * The method-card table the composer annotates plans with.
 *
 * This module is dependency-free on purpose: it reads one markdown table of
 * method cards and answers four questions — which cards exist, what is the
 * table's digest, which cards apply to a lane, and whether a node's annotation
 * set is one the table can back. It performs no I/O of its own (the caller hands
 * it the file text and, when it has one, a source-existence predicate), so the
 * same table is checked by a test, by the planner and by the plan's confirmation
 * step without a second parser.
 *
 * The one rule the table exists for: the planner never invents a card. A node
 * that names a card id absent from this table is refused with a named message,
 * and a card table that breaks a rule is refused whole rather than partially
 * loaded.
 */

import { createHash } from 'node:crypto';

/** The four card kinds. A lane's annotation set covers all four. */
export const CARD_KINDS = Object.freeze(['role-method', 'control-loop', 'eval', 'evolution']);

/** The columns every row carries, in order. */
export const CARD_COLUMNS = Object.freeze([
  'cardId',
  'kind',
  'version',
  'lanes',
  'oneLine',
  'method',
  'signal',
  'tuning',
  'source'
]);

/** The three systemic cards, which apply to every lane. */
export const SYSTEMIC_CARD_IDS = Object.freeze(['control-loop', 'eval', 'evolution']);

/** The observability categories a `signal` may name. Mirrors the schema; no new one. */
export const OBSERVABILITY_CATEGORIES = Object.freeze([
  'slice-transition',
  'dispatch',
  'checkpoint',
  'mode-gate',
  'context-trigger',
  'post-compact',
  'cycle',
  'token-usage',
  'monotonic-trigger',
  'lease',
  'gate'
]);

const ROLE_CARD_ID = /^role-method:(peaks-[a-z0-9-]+)$/;
const SYSTEMIC_CARD_ID = /^(?:control-loop|eval|evolution)$/;
const SIGNAL = /^([a-z][a-z-]*)\.([A-Za-z0-9][A-Za-z0-9_.-]*)$/;
const WINDOWS_ABSOLUTE = /^[A-Za-z]:[\\/]/;

/** Split one markdown table line into trimmed cells; a pipe inside a cell is not allowed. */
function cellsOf(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) return [];
  return trimmed
    .slice(1, -1)
    .split('|')
    .map((cell) => cell.trim());
}

/** Is this line the card table's header row? */
function isHeaderRow(line) {
  const cells = cellsOf(line);
  return cells.length === CARD_COLUMNS.length && CARD_COLUMNS.every((column, i) => cells[i] === column);
}

/**
 * Parse the card table out of its markdown document.
 *
 * Returns `[]` when no table is present, so a caller can tell "no cards" from a
 * parse crash. A row whose cell count is wrong is dropped; validation then
 * refuses the table as short rather than reading it partially.
 */
export function parseMethodCards(markdown) {
  const lines = String(markdown ?? '').split(/\r?\n/);
  const header = lines.findIndex(isHeaderRow);
  if (header === -1) return [];
  const rows = [];
  for (let index = header + 2; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trimStart().startsWith('|')) break;
    const cells = cellsOf(line);
    if (cells.length !== CARD_COLUMNS.length) continue;
    rows.push(Object.fromEntries(CARD_COLUMNS.map((column, i) => [column, cells[i]])));
  }
  return rows;
}

/**
 * The table's digest, keyed on the parsed rows rather than on whitespace.
 *
 * Column order is fixed above, so reformatting the markdown does not make an
 * existing plan stale; adding, removing or editing a row does.
 */
export function digestMethodCards(rows) {
  const canonical = rows
    .map((row) => CARD_COLUMNS.map((column) => `${column}=${row[column]}`).join('\u0001'))
    .join('\u0002');
  return `sha256:${createHash('sha256').update(canonical).digest('hex')}`;
}

/** The card for `cardId`, or `null`. */
export function findCard(rows, cardId) {
  return (Array.isArray(rows) ? rows : []).find((row) => row.cardId === cardId) ?? null;
}

/** The lane ids a `lanes` cell names; `*` is returned as a one-item list. */
export function lanesOf(row) {
  return String(row?.lanes ?? '')
    .split(',')
    .map((lane) => lane.trim())
    .filter((lane) => lane.length > 0);
}

/**
 * Every card that applies to `laneId`: its own role-method card first, then the
 * systemic cards in table order. Derived from the table, never from prose.
 */
export function cardsForLane(rows, laneId) {
  const list = Array.isArray(rows) ? rows : [];
  const own = list.filter((row) => row.kind === 'role-method' && lanesOf(row).includes(laneId));
  const systemic = list.filter(
    (row) => row.kind !== 'role-method' && lanesOf(row).includes('*')
  );
  return [...own, ...systemic];
}

/** The card ids a lane's annotation set carries. */
export function annotationSetForLane(rows, laneId) {
  return cardsForLane(rows, laneId).map((row) => row.cardId);
}

/**
 * Shape and consistency checks the table must satisfy on its own.
 *
 * `laneIds` is the lane table's own id list; `sourceExists` is an optional
 * predicate so a caller with a tree can prove every path-shaped source
 * resolves. Without either, the check is shape-only and the guard test supplies
 * them.
 */
export function validateMethodCards(rows, options = {}) {
  const errors = [];
  const fail = (code, message) => errors.push({ code, message });
  const laneIds = Array.isArray(options.laneIds) ? options.laneIds : null;
  const sourceExists = typeof options.sourceExists === 'function' ? options.sourceExists : null;
  const list = Array.isArray(rows) ? rows : [];
  if (list.length === 0) {
    fail('EMPTY_TABLE', 'the method-card table has no rows');
    return { ok: false, errors };
  }
  const seen = new Set();
  for (const row of list) {
    for (const column of CARD_COLUMNS) {
      if (typeof row[column] !== 'string' || row[column].length === 0) {
        fail('EMPTY_CELL', `card ${String(row.cardId)} has an empty ${column}`);
      }
    }
    if (seen.has(row.cardId)) {
      fail('DUPLICATE_CARD_ID', `card ${row.cardId} appears more than once`);
    }
    seen.add(row.cardId);
    if (!CARD_KINDS.includes(row.kind)) {
      fail('UNKNOWN_KIND', `card ${row.cardId} has kind ${String(row.kind)}`);
    }
    if (!/^[1-9][0-9]*$/.test(String(row.version))) {
      fail('BAD_VERSION', `card ${row.cardId} version ${String(row.version)} is not a positive integer`);
    }
    const lanes = lanesOf(row);
    if (row.kind === 'role-method') {
      if (lanes.includes('*')) {
        fail('STAR_ON_ROLE_METHOD', `card ${row.cardId} is a role-method card and may not carry *`);
      }
      if (lanes.length !== 1) {
        fail('MULTI_LANE_ROLE_METHOD', `card ${row.cardId} must name exactly one lane`);
      }
      if (lanes.length === 1 && row.cardId !== `role-method:${lanes[0]}`) {
        fail('CARD_ID_MISMATCH', `card ${row.cardId} must equal role-method:${lanes[0]}`);
      }
    } else if (row.kind === 'control-loop' || row.kind === 'eval' || row.kind === 'evolution') {
      if (row.cardId !== row.kind) {
        fail('CARD_ID_MISMATCH', `card ${row.cardId} must equal its kind ${row.kind}`);
      }
      if (!lanes.includes('*')) {
        fail('SYSTEMIC_LANES', `card ${row.cardId} is systemic and must carry *`);
      }
    }
    if (laneIds !== null && !lanes.includes('*')) {
      for (const lane of lanes) {
        if (!laneIds.includes(lane)) {
          fail('UNKNOWN_LANE', `card ${row.cardId} names lane ${lane}, which is not in the lane table`);
        }
      }
    }
    if (typeof row.signal === 'string' && row.signal.length > 0) {
      if (row.signal === 'none') {
        if (row.kind !== 'role-method') {
          fail('MISSING_SIGNAL', `systemic card ${row.cardId} must name a real signal, not none`);
        }
      } else {
        const match = SIGNAL.exec(row.signal);
        if (match === null || !OBSERVABILITY_CATEGORIES.includes(match[1])) {
          fail('UNKNOWN_SIGNAL', `card ${row.cardId} signal ${row.signal} is not an existing category.field`);
        }
      }
    }
    const source = String(row.source ?? '');
    if (source.startsWith('external:')) {
      if (source.slice('external:'.length).trim().length === 0) {
        fail('UNRESOLVABLE_SOURCE', `card ${row.cardId} has an empty external citation`);
      }
    } else if (source.length > 0) {
      if (source.startsWith('/') || WINDOWS_ABSOLUTE.test(source) || source.split('/').includes('..')) {
        fail('UNRESOLVABLE_SOURCE', `card ${row.cardId} source ${source} is not a skill-tree-relative path`);
      } else if (sourceExists !== null && !sourceExists(source)) {
        fail('UNRESOLVABLE_SOURCE', `card ${row.cardId} source ${source} does not resolve`);
      }
    }
  }
  if (laneIds !== null) {
    for (const lane of laneIds) {
      if (!list.some((row) => row.kind === 'role-method' && lanesOf(row).includes(lane))) {
        fail('MISSING_ROLE_CARD', `lane ${lane} has no role-method card`);
      }
    }
    for (const id of SYSTEMIC_CARD_IDS) {
      if (!seen.has(id)) fail('MISSING_SYSTEMIC_CARD', `systemic card ${id} is missing`);
    }
    if (list.length < laneIds.length + SYSTEMIC_CARD_IDS.length) {
      fail('MIN_CARDS', `the table must hold one role-method card per lane plus the three systemic cards`);
    }
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Validate a node's annotation set against the table.
 *
 * A non-empty list, every id in the table, and every one of the four kinds
 * covered. This is the check that makes "each lane carries all four facets"
 * machine-verified rather than prose.
 */
export function validateAnnotations(ids, rows) {
  const errors = [];
  const fail = (code, message) => errors.push({ code, message });
  if (!Array.isArray(ids) || ids.length === 0) {
    fail('EMPTY_ANNOTATION', 'a node needs at least one method card');
    return { ok: false, errors };
  }
  const known = new Map((Array.isArray(rows) ? rows : []).map((row) => [row.cardId, row]));
  const kinds = new Set();
  for (const id of ids) {
    const card = known.get(id);
    if (card === undefined) {
      fail('UNKNOWN_CARD_ID', `card ${String(id)} is not in the method-card table`);
      continue;
    }
    kinds.add(card.kind);
  }
  for (const kind of CARD_KINDS) {
    if (!kinds.has(kind)) {
      fail('MISSING_KIND', `the annotation set covers no ${kind} card`);
    }
  }
  return { ok: errors.length === 0, errors };
}
