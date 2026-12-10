/**
 * The OpenDesign design-system manifest — validation only.
 *
 * `manifest.json` is data the person supplies, not code this repository runs.
 * The reader accepts the one documented shape and refuses every declared path
 * that is not a normalised relative path inside the package. It never reads a
 * file: `inspect.ts` owns the bounded reads.
 */

export type OpenDesignManifest = {
  schemaVersion: 'od-design-system-project/v1';
  id: string;
  name: string;
  category: string;
  description?: string;
  source: Record<string, unknown>;
  files: {
    design: 'DESIGN.md';
    tokens: 'tokens.css';
    designTokens?: string;
    tailwind?: string;
    components?: string;
  };
  usage?: string;
  componentsManifest?: string;
  preview?: { dir: string; pages: { path: string; role?: string; title?: string }[] };
  sourceFiles?: Record<string, string>;
};

export type ManifestParseResult =
  { ok: true; manifest: OpenDesignManifest } | { ok: false; errors: string[] };

const SCHEMA_VERSION = 'od-design-system-project/v1';
const ID_PATTERN = /^[a-z0-9-]+$/;
const DRIVE_PREFIX = /^[a-zA-Z]:/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

/** A relative POSIX path with no traversal, drive letter, NUL or backslash. */
export function isSafeRelativePath(value: unknown): value is string {
  if (typeof value !== 'string' || value === '') return false;
  if (value.includes('\0') || value.includes('\\')) return false;
  if (value.startsWith('/') || DRIVE_PREFIX.test(value)) return false;
  return !value.split('/').some((segment) => segment === '' || segment === '.' || segment === '..');
}

function checkRequiredStrings(record: Record<string, unknown>, errors: string[]): void {
  if (record['schemaVersion'] !== SCHEMA_VERSION) {
    errors.push(`schemaVersion must be "${SCHEMA_VERSION}"`);
  }
  const id = record['id'];
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    errors.push('id must be a slug matching /^[a-z0-9-]+$/');
  }
  if (!isNonEmptyString(record['name'])) errors.push('name must be a non-empty string');
  if (!isNonEmptyString(record['category'])) {
    errors.push('category must be a non-empty string');
  }
}

type FilesShape = {
  files: OpenDesignManifest['files'];
  declared: string[];
};

const OPTIONAL_FILE_KEYS = ['designTokens', 'tailwind', 'components'] as const;

function checkFiles(record: Record<string, unknown>, errors: string[]): FilesShape {
  const raw = record['files'];
  const declared: string[] = [];
  if (!isRecord(raw)) {
    errors.push('files must be an object');
    return { files: { design: 'DESIGN.md', tokens: 'tokens.css' }, declared };
  }
  if (raw['design'] !== 'DESIGN.md') errors.push('files.design must be "DESIGN.md"');
  if (raw['tokens'] !== 'tokens.css') errors.push('files.tokens must be "tokens.css"');
  declared.push('DESIGN.md', 'tokens.css');
  const files: OpenDesignManifest['files'] = { design: 'DESIGN.md', tokens: 'tokens.css' };
  for (const key of OPTIONAL_FILE_KEYS) {
    const value = raw[key];
    if (value === undefined) continue;
    if (!isSafeRelativePath(value)) {
      errors.push(`files.${key} must be a safe relative path`);
      continue;
    }
    declared.push(value);
    files[key] = value;
  }
  return { files, declared };
}

function checkOptionalPath(
  record: Record<string, unknown>,
  key: string,
  errors: string[],
  declared: string[]
): string | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (!isSafeRelativePath(value)) {
    errors.push(`${key} must be a safe relative path`);
    return undefined;
  }
  declared.push(value);
  return value;
}

type PreviewShape = OpenDesignManifest['preview'];

function checkPreview(
  record: Record<string, unknown>,
  errors: string[],
  declared: string[]
): PreviewShape {
  const raw = record['preview'];
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    errors.push('preview must be an object');
    return undefined;
  }
  if (!isSafeRelativePath(raw['dir'])) {
    errors.push('preview.dir must be a safe relative path');
    return undefined;
  }
  declared.push(raw['dir']);
  const pagesRaw = raw['pages'];
  if (!Array.isArray(pagesRaw)) {
    errors.push('preview.pages must be an array');
    return undefined;
  }
  const pages: { path: string; role?: string; title?: string }[] = [];
  for (const page of pagesRaw) {
    if (!isRecord(page) || !isSafeRelativePath(page['path'])) {
      errors.push('preview.pages[].path must be a safe relative path');
      continue;
    }
    declared.push(page['path']);
    pages.push({
      path: page['path'],
      ...(isNonEmptyString(page['role']) ? { role: page['role'] } : {}),
      ...(isNonEmptyString(page['title']) ? { title: page['title'] } : {})
    });
  }
  return { dir: raw['dir'], pages };
}

function checkSourceFiles(
  record: Record<string, unknown>,
  errors: string[],
  declared: string[]
): Record<string, string> | undefined {
  const raw = record['sourceFiles'];
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    errors.push('sourceFiles must be an object');
    return undefined;
  }
  const files: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!isSafeRelativePath(value)) {
      errors.push(`sourceFiles.${key} must be a safe relative path`);
      continue;
    }
    declared.push(value);
    files[key] = value;
  }
  return files;
}

function duplicatePath(declared: readonly string[]): string | null {
  const seen = new Set<string>();
  for (const path of declared) {
    if (seen.has(path)) return path;
    seen.add(path);
  }
  return null;
}

type ManifestParts = {
  files: OpenDesignManifest['files'];
  usage: string | undefined;
  componentsManifest: string | undefined;
  preview: PreviewShape;
  sourceFiles: Record<string, string> | undefined;
};

function buildManifest(parsed: Record<string, unknown>, parts: ManifestParts): OpenDesignManifest {
  const description = parsed['description'];
  return {
    schemaVersion: SCHEMA_VERSION,
    id: parsed['id'] as string,
    name: parsed['name'] as string,
    category: parsed['category'] as string,
    ...(isNonEmptyString(description) ? { description } : {}),
    source: isRecord(parsed['source']) ? parsed['source'] : {},
    files: parts.files,
    ...(parts.usage === undefined ? {} : { usage: parts.usage }),
    ...(parts.componentsManifest === undefined
      ? {}
      : { componentsManifest: parts.componentsManifest }),
    ...(parts.preview === undefined ? {} : { preview: parts.preview }),
    ...(parts.sourceFiles === undefined ? {} : { sourceFiles: parts.sourceFiles })
  };
}

/** Validate one manifest document; the errors name every field that failed. */
export function parseOpenDesignManifest(raw: string): ManifestParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, errors: ['manifest.json is not valid JSON'] };
  }
  if (!isRecord(parsed)) return { ok: false, errors: ['manifest.json must be a JSON object'] };

  const errors: string[] = [];
  checkRequiredStrings(parsed, errors);
  const { files, declared } = checkFiles(parsed, errors);
  const usage = checkOptionalPath(parsed, 'usage', errors, declared);
  const componentsManifest = checkOptionalPath(parsed, 'componentsManifest', errors, declared);
  const preview = checkPreview(parsed, errors, declared);
  const sourceFiles = checkSourceFiles(parsed, errors, declared);
  const duplicate = duplicatePath(declared);
  if (duplicate !== null) errors.push(`declared path appears twice: ${duplicate}`);
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    manifest: buildManifest(parsed, {
      files,
      usage,
      componentsManifest,
      preview,
      sourceFiles
    })
  };
}
