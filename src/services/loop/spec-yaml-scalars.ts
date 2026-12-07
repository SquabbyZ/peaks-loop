// src/services/loop/spec-yaml-scalars.ts
//
// The scalar and inline-object half of the minimal hand-rolled spec YAML parser:
// split at depth 0 outside quotes, then parse a scalar or an inline `k: v` object.
// Split out of `spec-service.ts` so neither half exceeds the raw-line cap; the
// scanner and parsers are unchanged.
/** Inspect the trimmed value — if it looks like an inline object
 *  (`key: val, key: val`), report true; otherwise false. Refactored
 *  2026-08-07 (PRD-002b slice 3 Commit C — table-dispatch): the
 *  original hand-rolled character walk was complexity 19; now we
 *  delegate to the shared `scanTopLevelSeparators` scanner twice
 *  (comma, then colon per part) and dispatch on the resulting parts.
 *  Behaviour-preserving: a top-level `,` AND a top-level `:` are both
 *  present iff `commaParts.length >= 2` AND at least one part splits
 *  further on `:`. */
export function hasInlineObjectShape(value: string): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.startsWith('[') || trimmed.startsWith('{')) return false;
  const commaParts = scanTopLevelSeparators(trimmed, ',');
  if (commaParts.length < 2) return false;
  return commaParts.some((part) => scanTopLevelSeparators(part, ':').length >= 2);
}

/** Parse a value that may be either a scalar or an inline object.
 *  Refactored 2026-08-07 (PRD-002b slice 3 Commit C — table-dispatch):
 *  the original hand-rolled character walk was complexity 21; now
 *  delegates to the shared `scanTopLevelSeparators` scanner. The
 *  original check was `topColon !== -1 && topComma !== -1 &&
 *  topComma > topColon`, i.e. "the first top-level `:` lies before
 *  the last top-level `,`". Equivalent: the FIRST comma-separated
 *  part contains at least one top-level `:`. Behaviour-preserving. */
export function parseValueOrInlineObject(value: string): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.startsWith('[') || trimmed.startsWith('{')) {
    return parseScalar(trimmed);
  }
  const commaParts = scanTopLevelSeparators(trimmed, ',');
  if (commaParts.length < 2) return parseScalar(trimmed);
  const first = commaParts[0] ?? '';
  const hasColonInFirst = scanTopLevelSeparators(first, ':').length >= 2;
  if (hasColonInFirst) return parseInlineObject(trimmed);
  return parseScalar(trimmed);
}

export function parseInlineObject(body: string): Record<string, unknown> {
  // Split on top-level commas (not commas inside quotes — our spec has none).
  const obj: Record<string, unknown> = {};
  const parts = splitCommas(body);
  // When the first part has no `:` (e.g. `strategy: max-cycles, maxCycles: 3`
  // — caller already split on the leading `:`), use the previous answer's
  // accumulator to stitch it back together. In practice, just take the
  // shape: <key>: <val>, <key>: <val>, ... Each part is `key: val`.
  let lastKey: string | null = null;
  for (const p of parts) {
    const colon = p.indexOf(':');
    if (colon === -1) {
      if (lastKey !== null) {
        // Continuation: concatenate to the previous value (rare).
        const prev = obj[lastKey];
        if (typeof prev === 'string') obj[lastKey] = `${prev}, ${p.trim()}`;
        else if (typeof prev === 'number') obj[lastKey] = `${prev}${p.trim()}`;
      }
      continue;
    }
    const key = p.slice(0, colon).trim();
    const val = p.slice(colon + 1).trim();
    obj[key] = parseScalar(val);
    lastKey = key;
  }
  return obj;
}

function splitCommas(s: string): string[] {
  const raw = scanTopLevelSeparators(s, ',');
  return raw.map((x) => x.trim()).filter((x) => x.length > 0);
}

/** Shared scanner — splits `s` on `sep` at depth 0 outside quotes.
 *  Behaviour-preserving with the original splitCommas / splitTopLevel
 *  loops; extracted on 2026-08-07 (PRD-002b slice 3 A) to drop both
 *  callers' complexity from 13 to ≤ 2. */
export function scanTopLevelSeparators(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  let inQuote: string | null = null;
  for (const ch of s) {
    const ctx = stepScanner(ch, sep, { cur, inQuote, depth });
    cur = ctx.cur;
    inQuote = ctx.inQuote;
    depth = ctx.depth;
    if (ctx.push) out.push(ctx.push);
    if (ctx.reset) cur = '';
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

type ScannerState = {
  cur: string;
  inQuote: string | null;
  depth: number;
};

type ScannerStep = {
  cur: string;
  inQuote: string | null;
  depth: number;
  push: string | null;
  reset: boolean;
};

function stepScanner(ch: string, sep: string, state: ScannerState): ScannerStep {
  if (state.inQuote !== null) {
    return stepInsideQuote(ch, state.cur, state.inQuote, state.depth);
  }
  if (isQuote(ch)) {
    return { cur: state.cur + ch, inQuote: ch, depth: state.depth, push: null, reset: false };
  }
  if (isOpenBracket(ch)) {
    return {
      cur: state.cur,
      inQuote: state.inQuote,
      depth: state.depth + 1,
      push: null,
      reset: false
    };
  }
  if (isCloseBracket(ch)) {
    return {
      cur: state.cur,
      inQuote: state.inQuote,
      depth: state.depth - 1,
      push: null,
      reset: false
    };
  }
  if (ch === sep && state.depth === 0) {
    return {
      cur: state.cur,
      inQuote: state.inQuote,
      depth: state.depth,
      push: state.cur,
      reset: true
    };
  }
  return {
    cur: state.cur + ch,
    inQuote: state.inQuote,
    depth: state.depth,
    push: null,
    reset: false
  };
}

function stepInsideQuote(
  ch: string,
  cur: string,
  inQuote: string | null,
  depth: number
): ScannerStep {
  const nextInQuote = ch === inQuote ? null : inQuote;
  return { cur: cur + ch, inQuote: nextInQuote, depth, push: null, reset: false };
}

function isQuote(ch: string): boolean {
  return ch === '"' || ch === "'";
}

function isOpenBracket(ch: string): boolean {
  return ch === '[' || ch === '{';
}

function isCloseBracket(ch: string): boolean {
  return ch === ']' || ch === '}';
}

export function splitTopLevel(s: string, sep: string): string[] {
  return scanTopLevelSeparators(s, sep);
}

export function leadingSpaces(line: string): number {
  let n = 0;
  for (const ch of line) {
    if (ch === ' ') n++;
    else break;
  }
  return n;
}

export function parseScalar(raw: string): unknown {
  if (raw === '') return '';
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === 'null' || raw === '~') return null;
  const unquoted = unquoteIfWrapped(raw);
  if (unquoted !== null) return unquoted;
  return parseScalarNumber(raw) ?? raw;
}

function unquoteIfWrapped(raw: string): string | null {
  const len = raw.length;
  if (len >= 2) {
    const first = raw[0];
    const last = raw[len - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return raw.slice(1, -1);
    }
  }
  return null;
}

function parseScalarNumber(raw: string): number | null {
  if (/^-?\d+$/.test(raw)) return parseInt(raw, 10);
  if (/^-?\d+\.\d+$/.test(raw)) return parseFloat(raw);
  return null;
}
