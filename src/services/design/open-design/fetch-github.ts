/**
 * The GitHub half of the OpenDesign fetch: write the canonical system files (or
 * a template's `SKILL.md`, `references/` and opt-in `assets/`) into the session
 * runtime, reuse a cached copy, validate, hash and record provenance. Every
 * file is text and capped; the whole retrieval is capped at 3 MiB.
 */
import { normalizePath } from '../../../shared/path-utils.js';
import {
  openDesignRuntimeDir,
  readTextFileBounded,
  systemPackageDir,
  templatePackageDir,
  writeRuntimeFile
} from './cache.js';
import {
  SYSTEM_FILES,
  fetchFailure,
  templateSubtrees,
  type FetchFailure,
  type FetchInput,
  type FetchResult,
  type FilePart
} from './fetch-model.js';
import { templateSuccess, findLicense } from './fetch-local.js';
import {
  isSafeRelativePath,
  parseOpenDesignManifest,
  type OpenDesignManifest
} from './manifest.js';
import { readOpenDesignTokens } from './tokens.js';
import {
  OPEN_DESIGN_FILE_CAP_BYTES,
  OPEN_DESIGN_TOTAL_CAP_BYTES,
  REMOTE_CODES,
  defaultOpenDesignFetch,
  openDesignContentsUrl,
  openDesignRawUrl,
  readRemoteText,
  type FetchLike
} from './remote.js';
import { sha256Hex } from '../fidelity-evidence.js';

type FileInput = { fetch: FetchLike; target: string; urlFor: (relative: string) => string };
type PartsResult = { ok: true; parts: FilePart[] } | FetchFailure;

async function readOrFetchFile(
  input: FileInput,
  relative: string
): Promise<FilePart | FetchFailure> {
  const cached = readTextFileBounded(input.target, relative, OPEN_DESIGN_FILE_CAP_BYTES);
  if (cached.ok) {
    return { relative, text: cached.text, bytes: Buffer.byteLength(cached.text, 'utf8') };
  }
  const remote = await readRemoteText({
    fetch: input.fetch,
    url: input.urlFor(relative),
    perFileCap: OPEN_DESIGN_FILE_CAP_BYTES
  });
  if (!remote.ok) return remote;
  writeRuntimeFile(input.target, relative, remote.text);
  return { relative, text: remote.text, bytes: remote.bytes };
}

async function ensureRemoteFiles(input: FileInput & { names: string[] }): Promise<PartsResult> {
  const parts: FilePart[] = [];
  let total = 0;
  for (const relative of input.names) {
    const part = await readOrFetchFile(input, relative);
    if ('code' in part) return part;
    total += part.bytes;
    if (total > OPEN_DESIGN_TOTAL_CAP_BYTES) {
      return fetchFailure(REMOTE_CODES.tooLarge, 'the retrieved package is over the 3 MiB cap', []);
    }
    parts.push(part);
  }
  return { ok: true, parts };
}

type SystemValidation =
  { ok: true; manifest: OpenDesignManifest } | { ok: false; failure: FetchFailure };

function validateFetchedSystem(slug: string, parts: FilePart[]): SystemValidation {
  const text = new Map(parts.map((part) => [part.relative, part.text]));
  const parsed = parseOpenDesignManifest(text.get('manifest.json') ?? '');
  if (!parsed.ok) {
    return {
      ok: false,
      failure: fetchFailure(
        'DESIGN_SYSTEM_MANIFEST_INVALID',
        `manifest.json is invalid: ${parsed.errors.join('; ')}`
      )
    };
  }
  if (parsed.manifest.id !== slug) {
    return {
      ok: false,
      failure: fetchFailure(
        'DESIGN_SYSTEM_MANIFEST_INVALID',
        `the manifest id ${parsed.manifest.id} does not match the slug ${slug}`
      )
    };
  }
  const tokens = readOpenDesignTokens(text.get('tokens.css') ?? '');
  if (Object.keys(tokens.tokens).length === 0) {
    return {
      ok: false,
      failure: fetchFailure('DESIGN_SYSTEM_FILE_MISSING', 'tokens.css defines no root tokens')
    };
  }
  return { ok: true, manifest: parsed.manifest };
}

export async function fetchGithubSystem(input: FetchInput): Promise<FetchResult> {
  const runtimeDir = openDesignRuntimeDir(input.projectRoot, input.sessionId);
  const target = systemPackageDir(runtimeDir, input.slug);
  const ensured = await ensureRemoteFiles({
    fetch: input.fetch ?? defaultOpenDesignFetch,
    target,
    names: SYSTEM_FILES,
    urlFor: (relative) => openDesignRawUrl('system', input.slug, relative)
  });
  if (!ensured.ok) return ensured;
  const validation = validateFetchedSystem(input.slug, ensured.parts);
  if (!validation.ok) return validation.failure;
  const buffers = ensured.parts.map((part) => Buffer.from(part.text, 'utf8'));
  const manifest = validation.manifest;
  return {
    ok: true,
    kind: 'system',
    slug: input.slug,
    source: 'github',
    packageDir: normalizePath(target),
    files: SYSTEM_FILES,
    name: manifest.name,
    category: manifest.category,
    description: manifest.description ?? '',
    provenance: {
      source: 'github',
      path: normalizePath(target),
      sha256: sha256Hex(Buffer.concat(buffers)),
      license: findLicense(target),
      manifestSource: manifest.source
    }
  };
}

type Listed = { ok: true; names: string[] } | FetchFailure;

function parseTemplateListing(text: string, subtree: string): Listed {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fetchFailure(
      'DESIGN_FETCH_TEMPLATE_INVALID',
      'the references listing is not valid JSON'
    );
  }
  if (!Array.isArray(parsed)) {
    return fetchFailure('DESIGN_FETCH_TEMPLATE_INVALID', 'the references listing is not an array');
  }
  const names = parsed
    .flatMap((entry: unknown) => {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [];
      const record = entry as Record<string, unknown>;
      const name = record['name'];
      if (record['type'] !== 'file' || typeof name !== 'string') return [];
      return isSafeRelativePath(name) ? [`${subtree}/${name}`] : [];
    })
    .sort();
  return { ok: true, names };
}

async function listTemplateSubtree(input: FetchInput, subtree: string): Promise<Listed> {
  const read = await readRemoteText({
    fetch: input.fetch ?? defaultOpenDesignFetch,
    url: openDesignContentsUrl(`design-templates/${input.slug}/${subtree}`)
  });
  if (!read.ok) {
    if (read.code === REMOTE_CODES.notFound) return { ok: true, names: [] };
    return read;
  }
  return parseTemplateListing(read.text, subtree);
}

export async function fetchGithubTemplate(input: FetchInput): Promise<FetchResult> {
  const runtimeDir = openDesignRuntimeDir(input.projectRoot, input.sessionId);
  const target = templatePackageDir(runtimeDir, input.slug);
  const names = ['SKILL.md'];
  for (const subtree of templateSubtrees(input.withAssets === true)) {
    const listed = await listTemplateSubtree(input, subtree);
    if (!listed.ok) return listed;
    names.push(...listed.names);
  }
  const ensured = await ensureRemoteFiles({
    fetch: input.fetch ?? defaultOpenDesignFetch,
    target,
    names,
    urlFor: (relative) => openDesignRawUrl('template', input.slug, relative)
  });
  if (!ensured.ok) return ensured;
  return templateSuccess(input, 'github', target, ensured.parts);
}
