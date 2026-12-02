/**
 * `src/services/observability/first-pass-source.ts`
 *
 * The IO half of the first-pass projection: read `slice-transition` events
 * from every `.peaks/_runtime/<sessionId>/metrics/slices.jsonl` stream, or
 * from an explicit file list (the test seam), and apply the window's
 * `--from` / `--to` bounds. Parsing and malformed-line handling mirror the
 * schema-aware reader in `observability-service.ts`.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { listSessionDirsWithMetrics } from './jsonl-store.js';
import { readObservabilityEvents } from './observability-service.js';
import { ObservabilityEventSchema, type ObservabilityEvent } from './observability-schema.js';
import type { FirstPassStream } from './first-pass-projection.js';

export type FirstPassReadOptions = {
  readonly from?: string;
  readonly to?: string;
  readonly sessionId?: string;
};

type WindowBounds = {
  readonly fromMs: number | null;
  readonly toMs: number | null;
};

function parseBound(value: string | undefined, option: string): number | null {
  if (value === undefined) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new Error(`${option} must be an ISO timestamp, received "${value}"`);
  }
  return ms;
}

function windowBounds(options: FirstPassReadOptions): WindowBounds {
  return {
    fromMs: parseBound(options.from, '--from'),
    toMs: parseBound(options.to, '--to')
  };
}

function withinWindow(event: ObservabilityEvent, bounds: WindowBounds): boolean {
  if (bounds.fromMs === null && bounds.toMs === null) return true;
  const ms = Date.parse(event.ts);
  if (!Number.isFinite(ms)) return false;
  if (bounds.fromMs !== null && ms < bounds.fromMs) return false;
  if (bounds.toMs !== null && ms > bounds.toMs) return false;
  return true;
}

function parseEventLines(raw: string): ObservabilityEvent[] {
  const events: ObservabilityEvent[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (line.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const validation = ObservabilityEventSchema.safeParse(parsed);
    if (validation.success) events.push(validation.data);
  }
  return events;
}

/** Every recorded stream of the project, optionally scoped to one session. */
export function readFirstPassStreams(
  projectRoot: string,
  options: FirstPassReadOptions = {}
): FirstPassStream[] {
  const bounds = windowBounds(options);
  const entries = listSessionDirsWithMetrics(projectRoot).filter(
    (entry) => options.sessionId === undefined || entry.sessionId === options.sessionId
  );
  return entries.map((entry) => ({
    streamId: entry.sessionId,
    events: readObservabilityEvents(projectRoot, entry.sessionId).filter((event) =>
      withinWindow(event, bounds)
    )
  }));
}

/** The test seam: the same projection over an explicit list of stream files. */
export function readFirstPassStreamsFromFiles(
  paths: readonly string[],
  options: FirstPassReadOptions = {}
): FirstPassStream[] {
  const bounds = windowBounds(options);
  const seen = new Set<string>();
  const streams: FirstPassStream[] = [];
  for (const candidate of paths) {
    const absolute = resolve(candidate);
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    streams.push({
      streamId: absolute,
      events: parseEventLines(readFileSync(absolute, 'utf8')).filter((event) =>
        withinWindow(event, bounds)
      )
    });
  }
  return streams;
}
