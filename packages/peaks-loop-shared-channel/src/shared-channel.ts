/**
 *
 * Dispatcher-mediated indirect signal: sub-agent A writes a shared entry,
 * the dispatcher stores it in a per-batch JSON file, sub-agent B (still
 * in flight) reads it. A and B never directly talk. This is the
 * pseudo-swarm property 3 upgrade; it is NOT peer-to-peer messaging.
 *
 * Path convention (G8.3):
 *   `.peaks/_sub_agents/<sid>/shared/<rid>-<batchId>.json`
 *
 * The file is atomic-write (tmp + rename). Last-write-wins by key. Value
 * size limit: ≤ 1KB soft warn, ≥ 64KB hard reject. File size cap: 1MB
 * with LRU eviction.
 *
 * See: `.peaks/memory/sub-agent-shared-channel-cross-completion.md` for
 * the full G8 rule.
 */
import { existsSync, statSync, unlinkSync } from 'node:fs';
import { assertSafeSharedChannelPath, sharedChannelPath } from './dispatch-context-guard.js';
import { withFileLockSync } from './file-lock.js';
import {
  compileKeyPattern,
  readChannelOrEmpty,
  writeAtomic,
  type SharedChannel,
  type SharedChannelEntry,
  type WriteSharedEntryResult
} from './shared-channel-internals.js';

// The type surface and `compileKeyPattern` moved to a sibling to clear the
// file cap; re-exported here so the package's public path is unchanged.
export { compileKeyPattern };
export type { SharedChannel, SharedChannelEntry, WriteSharedEntryResult };
export const SHARED_CHANNEL_MAX_VALUE_BYTES = 65_536; // 64KB hard reject
export const SHARED_CHANNEL_SOFT_VALUE_WARN = 1024; // 1KB soft warning
export const SHARED_CHANNEL_MAX_FILE_BYTES = 1_048_576; // 1MB LRU cap
export const SHARED_CHANNEL_TTL_DAYS = 30; // 30-day TTL on orphan channels
const MS_PER_DAY = 86_400_000; // milliseconds per day

interface WriteSharedEntryOptions {
  projectRoot: string;
  sid: string;
  rid: string;
  batchId: string;
  key: string;
  from: string;
  value: Record<string, unknown>;
}

/** Evict oldest entries until the serialized channel fits the file cap. */
function shrinkChannelToFit(
  projectedChannel: SharedChannel,
  protectedKey: string
): { channel: SharedChannel; evicted: number } {
  const sortedKeys = Object.keys(projectedChannel.entries).sort((a, b) => {
    const ea = projectedChannel.entries[a];
    const eb = projectedChannel.entries[b];
    if (!ea || !eb) return 0;
    return ea.at.localeCompare(eb.at);
  });
  let working: SharedChannel = projectedChannel;
  let evicted = 0;
  while (JSON.stringify(working).length > SHARED_CHANNEL_MAX_FILE_BYTES && sortedKeys.length > 0) {
    const oldestKey = sortedKeys.shift() as string;
    if (oldestKey === protectedKey) {
      // Don't evict the entry we just wrote.
      break;
    }
    const nextEntries: Record<string, SharedChannelEntry> = {};
    for (const [k, v] of Object.entries(working.entries)) {
      if (k !== oldestKey) {
        nextEntries[k] = v;
      }
    }
    working = { ...working, entries: nextEntries };
    evicted += 1;
  }
  return { channel: working, evicted };
}

function buildProjectedChannel(
  channel: SharedChannel,
  opts: WriteSharedEntryOptions,
  valueSize: number
): { entry: SharedChannelEntry; projected: SharedChannel } {
  const entry: SharedChannelEntry = {
    version: 1,
    at: new Date().toISOString(),
    from: opts.from,
    key: opts.key,
    value: Object.freeze({ ...opts.value }),
    valueSize
  };
  return {
    entry,
    projected: {
      ...channel,
      updatedAt: entry.at,
      entries: { ...channel.entries, [opts.key]: entry }
    }
  };
}

/** Write the channel; returns a WRITE_ERROR result on failure, null on success. */
function writeChannelFailure(
  channelFile: string,
  channel: SharedChannel,
  prefix: string
): WriteSharedEntryResult | null {
  try {
    writeAtomic(channelFile, channel);
    return null;
  } catch (err) {
    return {
      ok: false,
      code: 'WRITE_ERROR',
      message: `${prefix}: ${(err as Error).message}`
    };
  }
}

function writeUnderLock(
  channelFile: string,
  opts: WriteSharedEntryOptions,
  valueSize: number,
  softWarning: boolean
): WriteSharedEntryResult {
  let channel: SharedChannel;
  try {
    channel = readChannelOrEmpty(channelFile, opts.batchId);
  } catch (err) {
    return {
      ok: false,
      code: 'WRITE_ERROR',
      message: `failed to read existing channel: ${(err as Error).message}`
    };
  }

  const lastWriteWins = Object.prototype.hasOwnProperty.call(channel.entries, opts.key);
  const { entry, projected } = buildProjectedChannel(channel, opts, valueSize);
  const projectedSize = JSON.stringify(projected).length;
  if (projectedSize > SHARED_CHANNEL_MAX_FILE_BYTES) {
    const { channel: working } = shrinkChannelToFit(projected, opts.key);
    const failure = writeChannelFailure(
      channelFile,
      working,
      'failed to write channel after LRU eviction'
    );
    if (failure) return failure;
    return {
      ok: true,
      entry,
      channelSize: JSON.stringify(working).length,
      lastWriteWins,
      softWarning
    };
  }

  const failure = writeChannelFailure(channelFile, projected, 'failed to write channel');
  if (failure) return failure;
  // lruEvicted is 0 here; expose the count through the size of the
  // returned channel for caller diagnostics.
  return {
    ok: true,
    entry,
    channelSize: projectedSize,
    lastWriteWins,
    softWarning
  };
}

/**
 * Write a shared entry to the per-batch channel file. Atomic-write
 * (tmp + rename). Returns the new entry + channel size + last-write-wins
 * flag (true if the key already existed; the new value overwrites).
 *
 * RL-25 size limit: `value ≥ 64KB` is hard-rejected with `VALUE_TOO_LARGE`.
 * `value > 1KB and < 64KB` is a soft warning (returned in the result).
 */
export function writeSharedEntry(opts: WriteSharedEntryOptions): WriteSharedEntryResult {
  if (typeof opts.key !== 'string' || opts.key.length === 0) {
    return { ok: false, code: 'INVALID_BATCH_ID', message: 'key must be non-empty' };
  }
  if (typeof opts.from !== 'string' || opts.from.length === 0) {
    return { ok: false, code: 'INVALID_BATCH_ID', message: 'from must be non-empty' };
  }
  if (opts.value === null || typeof opts.value !== 'object' || Array.isArray(opts.value)) {
    return {
      ok: false,
      code: 'INVALID_BATCH_ID',
      message: 'value must be a JSON object (not array, not primitive)'
    };
  }

  const valueSize = Buffer.byteLength(JSON.stringify(opts.value), 'utf8');
  if (valueSize >= SHARED_CHANNEL_MAX_VALUE_BYTES) {
    return {
      ok: false,
      code: 'VALUE_TOO_LARGE',
      message: `value size ${valueSize} bytes exceeds limit ${SHARED_CHANNEL_MAX_VALUE_BYTES} bytes (RL-25)`
    };
  }
  const softWarning = valueSize > SHARED_CHANNEL_SOFT_VALUE_WARN;

  const channelFile = sharedChannelPath(opts.projectRoot, opts.sid, opts.rid, opts.batchId);
  assertSafeSharedChannelPath(channelFile, opts.projectRoot);

  // Wrapped in withFileLockSync to prevent lost updates from two
  // concurrent `peaks sub-agent share` calls landing on the same batch.
  // Without the lock, the second writer's read sees a stale channel,
  // and its renameSync silently overwrites the first writer's entry.
  return withFileLockSync(channelFile, () =>
    writeUnderLock(channelFile, opts, valueSize, softWarning)
  );
}

/**
 * Read the shared channel for a batch. Returns the channel with all
 * matching entries. Filters: `--since` (ISO8601) and `--key` (glob
 * pattern; simple `*` wildcard, no regex).
 *
 * If the channel file does not exist, returns an empty channel
 * (this is the dispatcher's "fresh batch" view).
 */
export function readSharedChannel(opts: {
  projectRoot: string;
  sid: string;
  rid: string;
  batchId: string;
  since?: string;
  keyPattern?: string;
}): SharedChannel {
  const channelFile = sharedChannelPath(opts.projectRoot, opts.sid, opts.rid, opts.batchId);
  assertSafeSharedChannelPath(channelFile, opts.projectRoot);

  const channel = readChannelOrEmpty(channelFile, opts.batchId);
  const since = opts.since;
  const pattern = opts.keyPattern;

  if (!since && !pattern) {
    return channel;
  }

  const filteredEntries: Record<string, SharedChannelEntry> = {};
  const matcher = pattern ? compileKeyPattern(pattern) : null;
  for (const [k, v] of Object.entries(channel.entries)) {
    if (since && v.at < since) continue;
    if (matcher && !matcher(k)) continue;
    filteredEntries[k] = v;
  }
  return { ...channel, entries: filteredEntries };
}

/**
 * Garbage-collect a single channel. Returns true if the file was
 */
export function gcChannel(opts: {
  projectRoot: string;
  sid: string;
  rid: string;
  batchId: string;
}): boolean {
  const channelFile = sharedChannelPath(opts.projectRoot, opts.sid, opts.rid, opts.batchId);
  if (!existsSync(channelFile)) {
    return false;
  }
  // Best-effort delete; R-2 guard not strictly needed (we built the path)
  // but kept for safety.
  assertSafeSharedChannelPath(channelFile, opts.projectRoot);
  try {
    unlinkSync(channelFile);
    return true;
  } catch {
    return false;
  }
}

/**
 * Check if a channel file is older than `SHARED_CHANNEL_TTL_DAYS` days
 * and should be GC'd as an orphan. Returns true if file is missing
 * (already GC'd) or older than TTL.
 */
export function isOrphanChannel(opts: {
  projectRoot: string;
  sid: string;
  rid: string;
  batchId: string;
  now?: Date;
}): boolean {
  const channelFile = sharedChannelPath(opts.projectRoot, opts.sid, opts.rid, opts.batchId);
  if (!existsSync(channelFile)) {
    return true;
  }
  const s = statSync(channelFile);
  const now = opts.now ?? new Date();
  const ageMs = now.getTime() - s.mtimeMs;
  const ttlMs = SHARED_CHANNEL_TTL_DAYS * MS_PER_DAY;
  return ageMs > ttlMs;
}
