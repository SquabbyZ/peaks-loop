/**
 * Read-only inspection of an OpenDesign design-system package.
 *
 * The package is data on disk: this module validates `manifest.json`, reads
 * `DESIGN.md` and `tokens.css` under a size cap, verifies every declared file
 * stays inside the package (no traversal, no symlink escape), and returns a
 * report envelope. It writes nothing and never executes package content.
 */
import { lstatSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

import { isInsidePath, normalizePath, stableRealPath } from '../../../shared/path-utils.js';
import { sha256Hex } from '../fidelity-evidence.js';
import { extractDesignMd } from './design-md.js';
import { parseOpenDesignManifest, type OpenDesignManifest } from './manifest.js';
import { readOpenDesignTokens } from './tokens.js';

export type OpenDesignInspection = {
  schemaVersion: 1;
  id: string;
  name: string;
  category: string;
  description: string | null;
  source: Record<string, unknown>;
  tokens: Record<string, string>;
  unresolvedExpressions: string[];
  missingRequiredTokens: string[];
  sections: string[];
  files: Record<string, string>;
  provenance: { path: string; sha256: string; license: string | null };
};

export type OpenDesignInspectFailure = {
  ok: false;
  code: string;
  message: string;
  actions: string[];
};

export type OpenDesignInspectResult =
  { ok: true; inspection: OpenDesignInspection } | OpenDesignInspectFailure;

export const OPEN_DESIGN_INSPECT_CODES = {
  manifestInvalid: 'DESIGN_SYSTEM_MANIFEST_INVALID',
  fileMissing: 'DESIGN_SYSTEM_FILE_MISSING',
  pathUnsafe: 'DESIGN_SYSTEM_PATH_UNSAFE',
  tooLarge: 'DESIGN_SYSTEM_TOO_LARGE'
} as const;

/* eslint-disable no-magic-numbers -- each package file is capped by size, not by arithmetic. */
const FILE_CAP_BYTES = 1024 * 1024;
/* eslint-enable no-magic-numbers */

const LICENSE_FILES = ['LICENSE', 'LICENSE.md', 'NOTICE'];
const INVALID_ACTIONS = ['Fix the manifest fields named in the message; inspect writes nothing.'];

function failure(code: string, message: string, actions: string[] = []): OpenDesignInspectFailure {
  return { ok: false, code, message, actions };
}

type BoundedRead = { ok: true; bytes: Buffer } | OpenDesignInspectFailure;

/** Stat then read one file under the package cap; nothing oversized is read. */
function readBounded(packageDir: string, relative: string): BoundedRead {
  const absolute = join(packageDir, relative);
  let size: number;
  try {
    const stats = statSync(absolute);
    if (!stats.isFile()) {
      return failure(OPEN_DESIGN_INSPECT_CODES.fileMissing, `${relative} is not a file`);
    }
    size = stats.size;
  } catch {
    return failure(OPEN_DESIGN_INSPECT_CODES.fileMissing, `${relative} could not be read`);
  }
  if (size > FILE_CAP_BYTES) {
    return failure(
      OPEN_DESIGN_INSPECT_CODES.tooLarge,
      `${relative} is ${String(size)} bytes; the package file cap is ${String(FILE_CAP_BYTES)}.`
    );
  }
  try {
    return { ok: true, bytes: readFileSync(absolute) };
  } catch {
    return failure(OPEN_DESIGN_INSPECT_CODES.fileMissing, `${relative} could not be read`);
  }
}

/** A declared file must stay inside the package, be a file and not a symlink. */
function checkDeclaredPath(packageDir: string, relative: string): OpenDesignInspectFailure | null {
  const absolute = join(packageDir, relative);
  if (!isInsidePath(absolute, packageDir)) {
    return failure(OPEN_DESIGN_INSPECT_CODES.pathUnsafe, `${relative} escapes the package`);
  }
  try {
    if (lstatSync(absolute).isSymbolicLink()) {
      return failure(OPEN_DESIGN_INSPECT_CODES.pathUnsafe, `${relative} is a symlink`);
    }
    if (!statSync(absolute).isFile()) {
      return failure(OPEN_DESIGN_INSPECT_CODES.fileMissing, `${relative} is not a file`);
    }
    if (!isInsidePath(stableRealPath(absolute), packageDir)) {
      return failure(OPEN_DESIGN_INSPECT_CODES.pathUnsafe, `${relative} escapes the package`);
    }
    return null;
  } catch {
    return failure(OPEN_DESIGN_INSPECT_CODES.fileMissing, `${relative} is missing or unreadable`);
  }
}

/** A declared directory (a preview root) must stay inside the package. */
function checkDeclaredDirectory(
  packageDir: string,
  relative: string
): OpenDesignInspectFailure | null {
  const absolute = join(packageDir, relative);
  if (!isInsidePath(absolute, packageDir)) {
    return failure(OPEN_DESIGN_INSPECT_CODES.pathUnsafe, `${relative} escapes the package`);
  }
  try {
    if (lstatSync(absolute).isSymbolicLink()) {
      return failure(OPEN_DESIGN_INSPECT_CODES.pathUnsafe, `${relative} is a symlink`);
    }
    if (!statSync(absolute).isDirectory()) {
      return failure(OPEN_DESIGN_INSPECT_CODES.fileMissing, `${relative} is not a directory`);
    }
    return null;
  } catch {
    return failure(OPEN_DESIGN_INSPECT_CODES.fileMissing, `${relative} is missing or unreadable`);
  }
}

function declaredFiles(manifest: OpenDesignManifest): string[] {
  const files: string[] = [manifest.files.design, manifest.files.tokens];
  if (manifest.files.designTokens !== undefined) files.push(manifest.files.designTokens);
  if (manifest.files.tailwind !== undefined) files.push(manifest.files.tailwind);
  if (manifest.files.components !== undefined) files.push(manifest.files.components);
  if (manifest.usage !== undefined) files.push(manifest.usage);
  if (manifest.componentsManifest !== undefined) files.push(manifest.componentsManifest);
  for (const page of manifest.preview?.pages ?? []) files.push(page.path);
  for (const source of Object.values(manifest.sourceFiles ?? {})) files.push(source);
  return files;
}

function filesRecord(manifest: OpenDesignManifest): Record<string, string> {
  const record: Record<string, string> = {
    design: manifest.files.design,
    tokens: manifest.files.tokens
  };
  for (const key of ['designTokens', 'tailwind', 'components'] as const) {
    const value = manifest.files[key];
    if (value !== undefined) record[key] = value;
  }
  return record;
}

function findLicense(packageDir: string): string | null {
  for (const name of LICENSE_FILES) {
    const absolute = join(packageDir, name);
    try {
      const stats = lstatSync(absolute);
      if (stats.isFile() && !stats.isSymbolicLink()) return name;
    } catch {
      continue;
    }
  }
  return null;
}

type OpenedPackage = { ok: true; packageDir: string } | OpenDesignInspectFailure;

function openPackage(raw: string): OpenedPackage {
  try {
    const packageDir = stableRealPath(raw);
    return statSync(packageDir).isDirectory()
      ? { ok: true, packageDir }
      : failure(OPEN_DESIGN_INSPECT_CODES.fileMissing, 'the package path is not a directory');
  } catch {
    return failure(
      OPEN_DESIGN_INSPECT_CODES.fileMissing,
      `the package directory could not be read: ${raw}`
    );
  }
}

type LoadedPackage = {
  manifest: OpenDesignManifest;
  manifestBytes: Buffer;
  designBytes: Buffer;
  tokensBytes: Buffer;
};

type LoadedResult = { ok: true; loaded: LoadedPackage } | OpenDesignInspectFailure;

function loadPackage(packageDir: string): LoadedResult {
  const manifestRead = readBounded(packageDir, 'manifest.json');
  if (!manifestRead.ok) return manifestRead;
  const parsed = parseOpenDesignManifest(manifestRead.bytes.toString('utf8'));
  if (!parsed.ok) {
    return failure(
      OPEN_DESIGN_INSPECT_CODES.manifestInvalid,
      `manifest.json is invalid: ${parsed.errors.join('; ')}`,
      INVALID_ACTIONS
    );
  }
  const manifest = parsed.manifest;
  if (basename(packageDir) !== manifest.id) {
    return failure(
      OPEN_DESIGN_INSPECT_CODES.manifestInvalid,
      `the folder name ${basename(packageDir)} does not match the manifest id ${manifest.id}`,
      INVALID_ACTIONS
    );
  }
  const designRead = readBounded(packageDir, manifest.files.design);
  if (!designRead.ok) return designRead;
  const tokensRead = readBounded(packageDir, manifest.files.tokens);
  if (!tokensRead.ok) return tokensRead;
  return {
    ok: true,
    loaded: {
      manifest,
      manifestBytes: manifestRead.bytes,
      designBytes: designRead.bytes,
      tokensBytes: tokensRead.bytes
    }
  };
}

function verifyDeclared(
  packageDir: string,
  manifest: OpenDesignManifest
): OpenDesignInspectFailure | null {
  for (const relative of declaredFiles(manifest)) {
    const checked = checkDeclaredPath(packageDir, relative);
    if (checked !== null) return checked;
  }
  if (manifest.preview === undefined) return null;
  return checkDeclaredDirectory(packageDir, manifest.preview.dir);
}

function buildInspection(packageDir: string, loaded: LoadedPackage): OpenDesignInspection {
  const tokens = readOpenDesignTokens(loaded.tokensBytes.toString('utf8'));
  const design = extractDesignMd(loaded.designBytes.toString('utf8'));
  return {
    schemaVersion: 1,
    id: loaded.manifest.id,
    name: loaded.manifest.name,
    category: loaded.manifest.category,
    description: loaded.manifest.description ?? null,
    source: loaded.manifest.source,
    tokens: tokens.tokens,
    unresolvedExpressions: tokens.unresolvedExpressions,
    missingRequiredTokens: tokens.missingRequiredTokens,
    sections: design.headings,
    files: filesRecord(loaded.manifest),
    provenance: {
      path: normalizePath(packageDir),
      sha256: sha256Hex(
        Buffer.concat([loaded.manifestBytes, loaded.designBytes, loaded.tokensBytes])
      ),
      license: findLicense(packageDir)
    }
  };
}

/** Inspect one package directory; a refusal is a value and nothing is written. */
export async function inspectOpenDesignPackage(input: {
  packageDir: string;
}): Promise<OpenDesignInspectResult> {
  const opened = openPackage(input.packageDir);
  if (!opened.ok) return opened;
  const loaded = loadPackage(opened.packageDir);
  if (!loaded.ok) return loaded;
  const declared = verifyDeclared(opened.packageDir, loaded.loaded.manifest);
  if (declared !== null) return declared;
  return { ok: true, inspection: buildInspection(opened.packageDir, loaded.loaded) };
}
