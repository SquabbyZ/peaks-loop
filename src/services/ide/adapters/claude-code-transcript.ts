// src/services/ide/adapters/claude-code-transcript.ts
//
// Reads Claude Code's transcript jsonl and estimates the context ratio from its
// latest `message.usage` entry. These members left `claude-code-adapter.ts` so
// that file stays under the raw-line cap; the reverse scan, token sum and the
// late 1M rescue are unchanged.
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import {
  resolveContextWindow,
  type ContextWindowOverrides,
  type ContextWindowResolution,
  type ContextWindowSource
} from './claude-code-context-window.js';
import { findTranscriptJsonl } from './claude-code-local-state.js';
import { ONE_MILLION_CONTEXT_TOKENS } from './claude-code-model-window.js';

/** Reverse-scan chunk size in bytes (keeps memory bounded on multi-MB transcripts). */
const TRANSCRIPT_SCAN_CHUNK_KIB = 64;
const BYTES_PER_KIB = 1024;
const TRANSCRIPT_SCAN_CHUNK_BYTES = TRANSCRIPT_SCAN_CHUNK_KIB * BYTES_PER_KIB;

/** A transcript entry's summed context tokens plus the model id it named. */
type ParsedTranscriptUsage = { contextTokens: number; model: string };

/** A non-negative finite number, or null when the value is not numeric. */
function numericTokenCount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  return null;
}

/** `value` as a plain record, or `null` for `null` and every primitive. */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

/** JSON.parse a transcript line, or null for a non-JSON (blank / corrupt) one. */
function parseJsonLine(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch (error: unknown) {
    void error; // Blank or corrupt transcript line: skip it.
    return null;
  }
}

/** Sum the three usage token fields, or null when none of them is numeric. */
function sumUsageTokens(usage: Record<string, unknown>): number | null {
  const inputTokens = numericTokenCount(usage.input_tokens);
  const cacheRead = numericTokenCount(usage.cache_read_input_tokens);
  const cacheCreation = numericTokenCount(usage.cache_creation_input_tokens);
  if (inputTokens === null && cacheRead === null && cacheCreation === null) return null;
  return (inputTokens ?? 0) + (cacheRead ?? 0) + (cacheCreation ?? 0);
}

/** Model id from `message.model`, falling back to a top-level `model`. */
function modelFrom(message: Record<string, unknown>, record: Record<string, unknown>): string {
  if (typeof message.model === 'string') return message.model;
  if (typeof record.model === 'string') return record.model;
  return '';
}

/**
 * Parse a single jsonl line into its token count + model id. Returns null
 * when the line has no `message.usage` object with numeric token fields.
 */
function parseTranscriptUsageLine(line: string): ParsedTranscriptUsage | null {
  if (line.length === 0) return null;
  const record = asRecord(parseJsonLine(line));
  if (record === null) return null;
  const message = asRecord(record.message);
  if (message === null) return null;
  const usage = asRecord(message.usage);
  if (usage === null) return null;
  const contextTokens = sumUsageTokens(usage);
  if (contextTokens === null) return null;
  return { contextTokens, model: modelFrom(message, record) };
}

/** Close a descriptor opened by the reverse scan, swallowing IO failures. */
function closeDescriptor(fd: number | null): void {
  if (fd === null) return;
  try {
    closeSync(fd);
  } catch (error: unknown) {
    void error; // best-effort
  }
}

/**
 * Reverse-scan the open transcript descriptor for the LATEST entry that carries
 * a numeric `message.usage`. The file can be many MB; it is read in backward
 * chunks of TRANSCRIPT_SCAN_CHUNK_BYTES — never fully into memory — and stops at
 * the first (newest) usable entry.
 */
function readChunksBackwards(fd: number, size: number): ParsedTranscriptUsage | null {
  let position = size;
  let carry = ''; // partial line head carried into the next (older) chunk
  while (position > 0) {
    const readLen = Math.min(TRANSCRIPT_SCAN_CHUNK_BYTES, position);
    position -= readLen;
    const buf = Buffer.alloc(readLen);
    const bytesRead = readSync(fd, buf, 0, readLen, position);
    if (bytesRead <= 0) break;
    const lines = (buf.toString('utf8', 0, bytesRead) + carry).split('\n');
    carry = lines[0] ?? '';
    for (let i = lines.length - 1; i >= 1; i--) {
      const line = lines[i];
      if (line === undefined) continue;
      const parsed = parseTranscriptUsageLine(line);
      if (parsed !== null) return parsed;
    }
  }
  // The final carry is the first line of the file (complete, since it starts at byte 0).
  return parseTranscriptUsageLine(carry);
}

/**
 * Reverse-scan the transcript jsonl (from the END) for the LATEST entry that
 * carries a numeric `message.usage`. The file can be many MB; it is read in
 * backward chunks of TRANSCRIPT_SCAN_CHUNK_BYTES — never fully into memory —
 * and stops at the first (newest) usable entry.
 */
function findLatestTranscriptUsage(filePath: string): ParsedTranscriptUsage | null {
  let fd: number | null = null;
  try {
    const size = statSync(filePath).size;
    if (size === 0) return null;
    fd = openSync(filePath, 'r');
    return readChunksBackwards(fd, size);
  } catch (err) {
    // Narrow: surface module-load / parse bugs, swallow IO errors only
    // (mirrors the other adapter read helpers' catch discipline).
    if (err instanceof ReferenceError) throw err;
    if (err instanceof SyntaxError) throw err;
    return null;
  } finally {
    closeDescriptor(fd);
  }
}

/**
 * Resolve the context window for a transcript usage entry. Explicit user
 * overrides (`resolveContextWindow`) win outright — the user pinned the
 * number, so nothing else may contradict it. Without an explicit override,
 * when the observed token count contradicts the heuristic window (tokens
 * exceed it), the model must be ≥1M, so bump to the 1M window (the late
 * rescue; it keeps the heuristic source tag, only the tokens change).
 *
 * `env-override` and `config` are in the no-bump list because a human pinned
 * them: a pin the probe silently overrules is a setting that does not work.
 *
 * `harness-env` is the interesting one, and is decided by PROVENANCE:
 *
 *   - peaks-written (`harnessWindowPeakWritten === true`): may be bumped. This
 *     is the ratchet fix. The value is peaks-loop's own earlier resolution, so
 *     believing it forever makes a first-time mis-resolution PERMANENT — a
 *     200_000 default written to disk, re-read as the window, and exempt from
 *     the very rescue that exists to correct it, leaving the ratio saturated at
 *     1.0 while the session grows past the pin. Evidence must be able to
 *     overrule peaks-loop's own output.
 *   - human-set (false/omitted): NOT bumpable. Here the key is a person's
 *     explicit declaration — the documented Claude Code variable, hand-edited.
 *     Overruling it would not be self-correction, it would be peaks-loop
 *     silently rewriting a setting the user chose (and persisting the rewrite).
 *
 * The resolution this function returns becomes `probe.capacityTokens`, so the
 * rescue keeps the RATIO honest. It does NOT persist the bump: a probe may
 * only fill an empty harness slot (`syncHarnessWindowForProject`), so a file
 * that already configures a window keeps it, and every later probe re-derives
 * the same correction from the same evidence — the correction is a property
 * of the observation, not a rewrite of the project's configuration.
 */
function resolveContextWindowTokens(
  model: string,
  contextTokens: number,
  overrides: ContextWindowOverrides = {}
): ContextWindowResolution {
  const resolved = resolveContextWindow(model, overrides);
  if (resolved.source === 'env-override' || resolved.source === 'config') return resolved;
  if (resolved.source === 'harness-env' && overrides.harnessWindowPeakWritten !== true)
    return resolved;
  return contextTokens > resolved.tokens
    ? { tokens: ONE_MILLION_CONTEXT_TOKENS, source: resolved.source }
    : resolved;
}

/**
 * Conservative transcript-estimate fallback. Recursively searches
 * `~/.claude/projects/<hash>/<outerSessionId-or-nested>.jsonl` (Mac may nest
 * the jsonl under an extra directory we cannot predict ahead of time) and
 * estimates `ratio = contextTokens / contextWindowTokens` from the LATEST
 * `message.usage` entry — token-based + model-aware, NOT the old
 * `bytes / 256KB` (which over-fired because the transcript grows unboundedly).
 * Tagged `'transcript-estimate'` (v2.14.0) so callers know it is a real
 * signal, NOT a hard gate.
 *
 * Window model resolution is env-first: when `envModel` is present, its id
 * (which Claude Code stamps with the `[1M]` / `[200K]` suffix) drives the
 * window; otherwise the transcript `message.model` is used. Explicit
 * overrides (env `PEAKS_CONTEXT_WINDOW_TOKENS` / the harness key peaks-loop
 * wrote / config `context.windowTokens`) sit above both and are reported via
 * `capacitySource`.
 */
export function readClaudeTranscriptEstimate(
  outerSessionId: string,
  envModel?: string,
  overrides: ContextWindowOverrides = {}
): {
  ratio: number;
  contextTokens: number;
  contextWindowTokens: number;
  capacitySource: ContextWindowSource;
} | null {
  const projectsDir = join(homedir(), '.claude', 'projects');
  const path = findTranscriptJsonl(projectsDir, outerSessionId);
  if (path === null) return null;
  const latest = findLatestTranscriptUsage(path);
  if (latest === null) return null;
  const model = envModel !== undefined && envModel.trim().length > 0 ? envModel : latest.model;
  const resolved = resolveContextWindowTokens(model, latest.contextTokens, overrides);
  const contextWindowTokens = resolved.tokens;
  const ratio = Math.min(1, latest.contextTokens / contextWindowTokens);
  return {
    ratio,
    contextTokens: latest.contextTokens,
    contextWindowTokens,
    capacitySource: resolved.source
  };
}
