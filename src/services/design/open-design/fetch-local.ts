/**
 * The local half of the OpenDesign fetch: use a package that is already on
 * disk. A system is validated by the existing inspector; a template is read
 * from `SKILL.md` plus `references/` (and `assets/` only on request) under the
 * same byte caps. Nothing is copied or written.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { normalizePath } from '../../../shared/path-utils.js';
import { readTextFileBounded } from './cache.js';
import { extractDesignMd } from './design-md.js';
import {
  SYSTEM_FILES,
  fetchFailure,
  templateSubtrees,
  type FetchInput,
  type FetchResult,
  type FetchSource,
  type FilePart
} from './fetch-model.js';
import { inspectOpenDesignPackage } from './inspect.js';
import { isSafeRelativePath } from './manifest.js';
import { OPEN_DESIGN_TOTAL_CAP_BYTES, REMOTE_CODES } from './remote.js';
import { sha256Hex } from '../fidelity-evidence.js';

const LICENSE_NAMES = ['LICENSE', 'LICENSE.md', 'NOTICE'];

/** The local package directory for this slug, or null when absent. */
export function findLocalPackage(input: FetchInput): string | null {
  if (input.dir === undefined) return null;
  const root = input.dir;
  const marker = input.kind === 'system' ? 'manifest.json' : 'SKILL.md';
  const candidates =
    input.kind === 'system'
      ? [join(root, 'design-systems', input.slug), join(root, input.slug)]
      : [join(root, 'design-templates', input.slug), join(root, input.slug)];
  return candidates.find((dir) => existsSync(join(dir, marker))) ?? null;
}

export function findLicense(dir: string): string | null {
  for (const name of LICENSE_NAMES) {
    try {
      if (statSync(join(dir, name)).isFile()) return name;
    } catch {
      continue;
    }
  }
  return null;
}

function filesIn(root: string, subtree: string): string[] {
  try {
    return readdirSync(join(root, subtree), { withFileTypes: true })
      .filter((entry) => entry.isFile() && isSafeRelativePath(entry.name))
      .map((entry) => `${subtree}/${entry.name}`)
      .sort();
  } catch {
    return [];
  }
}

function localTemplateFiles(root: string, withAssets: boolean): string[] {
  const files = ['SKILL.md'];
  for (const subtree of templateSubtrees(withAssets)) files.push(...filesIn(root, subtree));
  return files;
}

/** The shared template result: title, summary, hashed parts and provenance. */
export function templateSuccess(
  input: FetchInput,
  source: FetchSource,
  dir: string,
  parts: FilePart[]
): FetchResult {
  const skill = parts.find((part) => part.relative === 'SKILL.md');
  if (skill === undefined) {
    return fetchFailure('DESIGN_FETCH_TEMPLATE_INVALID', 'the template has no SKILL.md', []);
  }
  const extract = extractDesignMd(skill.text);
  const buffers = parts.map((part) => Buffer.from(part.text, 'utf8'));
  return {
    ok: true,
    kind: 'template',
    slug: input.slug,
    source,
    packageDir: normalizePath(dir),
    files: parts.map((part) => part.relative),
    name: extract.title ?? input.slug,
    category: 'Template',
    description: extract.summary ?? '',
    provenance: {
      source,
      path: normalizePath(dir),
      sha256: sha256Hex(Buffer.concat(buffers)),
      license: findLicense(dir),
      manifestSource: {}
    }
  };
}

export function fetchLocalTemplate(input: FetchInput, dir: string): FetchResult {
  const parts: FilePart[] = [];
  for (const relative of localTemplateFiles(dir, input.withAssets === true)) {
    const read = readTextFileBounded(dir, relative);
    if (!read.ok) {
      return fetchFailure('DESIGN_FETCH_LOCAL_INVALID', `${relative}: ${read.reason}`, []);
    }
    parts.push({ relative, text: read.text, bytes: Buffer.byteLength(read.text, 'utf8') });
  }
  const total = parts.reduce((sum, part) => sum + part.bytes, 0);
  if (total > OPEN_DESIGN_TOTAL_CAP_BYTES) {
    return fetchFailure(REMOTE_CODES.tooLarge, 'the local template is over the 3 MiB cap', []);
  }
  return templateSuccess(input, 'local', dir, parts);
}

export async function fetchLocalSystem(input: FetchInput, dir: string): Promise<FetchResult> {
  const inspected = await inspectOpenDesignPackage({ packageDir: dir });
  if (!inspected.ok) return fetchFailure(inspected.code, inspected.message, inspected.actions);
  const inspection = inspected.inspection;
  return {
    ok: true,
    kind: 'system',
    slug: input.slug,
    source: 'local',
    packageDir: inspection.provenance.path,
    files: SYSTEM_FILES,
    name: inspection.name,
    category: inspection.category,
    description: inspection.description ?? '',
    provenance: {
      source: 'local',
      path: inspection.provenance.path,
      sha256: inspection.provenance.sha256,
      license: inspection.provenance.license,
      manifestSource: inspection.source
    }
  };
}
