/**
 * The GitHub half of the OpenDesign catalog: list the fixed official directory,
 * read each package's `manifest.json` (or `SKILL.md`) with bounded concurrency,
 * and cache it under the session runtime. A malformed package is a named skip;
 * a listing, network or rate-limit failure blocks the scan with a next action.
 */
import {
  readTextFileBounded,
  systemCacheDir,
  templateCacheDir,
  writeRuntimeFile
} from './cache.js';
import {
  catalogFailure,
  type CatalogEntry,
  type CatalogInput,
  type CatalogResult,
  type CatalogSkip
} from './catalog-model.js';
import { extractDesignMd } from './design-md.js';
import { parseOpenDesignManifest, type OpenDesignManifest } from './manifest.js';
import {
  OPEN_DESIGN_CONCURRENCY,
  REMOTE_CODES,
  isOpenDesignSlug,
  openDesignContentsUrl,
  openDesignRawUrl,
  readRemoteText,
  type FetchLike,
  type OpenDesignKind,
  type RemoteFailure
} from './remote.js';

const BLOCKED_ACTIONS = [
  'Provide a local OpenDesign clone or folder and retry; a known slug can still be fetched.'
];

type ScanItem =
  { ok: true; entry: CatalogEntry } | { ok: false; id: string; reason: string; blocking: boolean };
type NamesResult = { ok: true; names: string[] } | { ok: false; reason: string };

function parseGithubList(text: string): NamesResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'the listing is not valid JSON' };
  }
  if (!Array.isArray(parsed)) return { ok: false, reason: 'the listing is not an array' };
  const names = parsed
    .flatMap((entry: unknown) => {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [];
      const record = entry as Record<string, unknown>;
      const name = record['name'];
      if (record['type'] !== 'dir' || typeof name !== 'string') return [];
      return isOpenDesignSlug(name) ? [name] : [];
    })
    .sort();
  return { ok: true, names };
}

async function listGithub(
  kind: OpenDesignKind,
  fetchImpl: FetchLike
): Promise<{ ok: true; names: string[] } | RemoteFailure> {
  const directory = kind === 'system' ? 'design-systems' : 'design-templates';
  const read = await readRemoteText({ fetch: fetchImpl, url: openDesignContentsUrl(directory) });
  if (!read.ok) return read;
  const parsed = parseGithubList(read.text);
  if (!parsed.ok) {
    return {
      ok: false,
      code: REMOTE_CODES.rateLimited,
      message: `the GitHub listing could not be read: ${parsed.reason}`,
      actions: BLOCKED_ACTIONS
    };
  }
  return parsed;
}

function isBlockingCode(code: string): boolean {
  return code === REMOTE_CODES.rateLimited || code === REMOTE_CODES.network;
}

type GithubManifestRead =
  { ok: true; manifest: OpenDesignManifest } | { ok: false; reason: string; blocking: boolean };

function parseGithubManifest(text: string): GithubManifestRead {
  const parsed = parseOpenDesignManifest(text);
  if (!parsed.ok) {
    return {
      ok: false,
      reason: `manifest.json is invalid: ${parsed.errors.join('; ')}`,
      blocking: false
    };
  }
  return { ok: true, manifest: parsed.manifest };
}

async function readGithubManifest(
  slug: string,
  input: CatalogInput,
  fetchImpl: FetchLike
): Promise<GithubManifestRead> {
  const runtimeDir = input.runtimeDir;
  if (runtimeDir !== undefined) {
    const cached = readTextFileBounded(systemCacheDir(runtimeDir, slug), 'manifest.json');
    if (cached.ok) {
      const parsed = parseGithubManifest(cached.text);
      if (parsed.ok) return parsed;
    }
  }
  const read = await readRemoteText({
    fetch: fetchImpl,
    url: openDesignRawUrl('system', slug, 'manifest.json')
  });
  if (!read.ok) return { ok: false, reason: read.message, blocking: isBlockingCode(read.code) };
  if (runtimeDir !== undefined) {
    writeRuntimeFile(systemCacheDir(runtimeDir, slug), 'manifest.json', read.text);
  }
  return parseGithubManifest(read.text);
}

async function githubSystemEntry(
  slug: string,
  input: CatalogInput,
  fetchImpl: FetchLike
): Promise<ScanItem> {
  const read = await readGithubManifest(slug, input, fetchImpl);
  if (!read.ok) return { ok: false, id: slug, reason: read.reason, blocking: read.blocking };
  const manifest = read.manifest;
  return {
    ok: true,
    entry: {
      id: manifest.id,
      name: manifest.name,
      category: manifest.category,
      description: manifest.description ?? '',
      path: `design-systems/${slug}`,
      source: 'github'
    }
  };
}

type GithubSkillRead =
  | { ok: true; title: string | null; summary: string | null }
  | { ok: false; reason: string; blocking: boolean };

function parseGithubSkill(text: string): GithubSkillRead {
  const extract = extractDesignMd(text);
  return { ok: true, title: extract.title, summary: extract.summary };
}

async function readGithubSkill(
  slug: string,
  input: CatalogInput,
  fetchImpl: FetchLike
): Promise<GithubSkillRead> {
  const runtimeDir = input.runtimeDir;
  if (runtimeDir !== undefined) {
    const cached = readTextFileBounded(templateCacheDir(runtimeDir, slug), 'SKILL.md');
    if (cached.ok) return parseGithubSkill(cached.text);
  }
  const read = await readRemoteText({
    fetch: fetchImpl,
    url: openDesignRawUrl('template', slug, 'SKILL.md')
  });
  if (!read.ok) return { ok: false, reason: read.message, blocking: isBlockingCode(read.code) };
  if (runtimeDir !== undefined) {
    writeRuntimeFile(templateCacheDir(runtimeDir, slug), 'SKILL.md', read.text);
  }
  return parseGithubSkill(read.text);
}

async function githubTemplateEntry(
  slug: string,
  input: CatalogInput,
  fetchImpl: FetchLike
): Promise<ScanItem> {
  const read = await readGithubSkill(slug, input, fetchImpl);
  if (!read.ok) return { ok: false, id: slug, reason: read.reason, blocking: read.blocking };
  return {
    ok: true,
    entry: {
      id: slug,
      name: read.title ?? slug,
      category: 'Template',
      description: read.summary ?? '',
      path: `design-templates/${slug}`,
      source: 'github'
    }
  };
}

async function mapBounded<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];
  for (let start = 0; start < items.length; start += limit) {
    const batch = items.slice(start, start + limit);
    results.push(...(await Promise.all(batch.map(run))));
  }
  return results;
}

/** List the fixed official directory and read its packages with a runtime cache. */
export async function scanGithub(
  kind: OpenDesignKind,
  input: CatalogInput,
  fetchImpl: FetchLike
): Promise<CatalogResult> {
  const listing = await listGithub(kind, fetchImpl);
  if (!listing.ok) return listing;
  const run =
    kind === 'system'
      ? (slug: string) => githubSystemEntry(slug, input, fetchImpl)
      : (slug: string) => githubTemplateEntry(slug, input, fetchImpl);
  const items = await mapBounded(listing.names, OPEN_DESIGN_CONCURRENCY, run);
  const entries: CatalogEntry[] = [];
  const skipped: CatalogSkip[] = [];
  for (const item of items) {
    if (item.ok) {
      entries.push(item.entry);
      continue;
    }
    if (item.blocking) {
      return catalogFailure(REMOTE_CODES.rateLimited, item.reason, BLOCKED_ACTIONS);
    }
    skipped.push({ id: item.id, reason: item.reason });
  }
  return { ok: true, kind, source: 'github', entries, skipped };
}
