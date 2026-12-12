/**
 * The style scan: enumerate the configured files, parse each with the matching
 * AST, and collect hardcoded-value and unapproved-`!important` findings.
 *
 * A file whose syntax the parser cannot read is a not-run refusal thrown as a
 * QualityInputError; a component extension with no AST parser is also a refusal.
 * There is no regex fallback that could report a pass.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { normalizePath } from '../../shared/path-utils.js';
import { parseComponent } from './quality-style-components.js';
import { parseStyleSheet } from './quality-style-css.js';
import {
  invalidAllowlistEntries,
  isAllowed,
  type InvalidAllowlistEntry,
  type LoadedAllowlist,
  type StyleAllowlistEntry
} from './quality-style-allowlist.js';
import {
  hardcodedValue,
  hasImportant,
  numericValueHit,
  styleFinding,
  type HardcodedHit
} from './quality-style-rules.js';
import { QualityInputError, type QualityConfig, type QualityFinding } from './quality-types.js';

const CSS_EXTS = new Set(['.css', '.scss', '.less']);
const CODE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx']);
const UNSUPPORTED_EXTS = new Set([
  '.vue',
  '.svelte',
  '.astro',
  '.sass',
  '.styl',
  '.stylus',
  '.sss',
  '.pcss',
  '.postcss'
]);

type FileKind = 'css' | 'component';

type ScanContext = {
  readonly tokenFiles: readonly string[];
  readonly allowlist: LoadedAllowlist;
  readonly invalid: ReturnType<typeof invalidAllowlistEntries>;
  readonly findings: QualityFinding[];
};

function extOf(file: string): string {
  const dot = file.lastIndexOf('.');
  return dot === -1 ? '' : file.slice(dot).toLowerCase();
}

function walkFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, found);
    else found.push(full);
  }
  return found;
}

function fileListForDir(dir: string, kinds: readonly FileKind[]): string[] {
  return walkFiles(dir).filter((file) => {
    const ext = extOf(file);
    if (UNSUPPORTED_EXTS.has(ext)) {
      throw new QualityInputError(
        'QUALITY_STYLE_UNSUPPORTED_SYNTAX',
        `${normalizePath(file)}: no AST parser is available for ${ext} components`
      );
    }
    if (kinds.includes('css') && CSS_EXTS.has(ext)) return true;
    if (kinds.includes('component') && CODE_EXTS.has(ext)) return true;
    return false;
  });
}

function uniqueFiles(files: readonly string[]): string[] {
  return [...new Set(files)].sort();
}

function relativeFile(projectRoot: string, file: string): string {
  return normalizePath(relative(projectRoot, file));
}

function isTokenFile(rel: string, tokenFiles: readonly string[]): boolean {
  const normalized = normalizePath(rel);
  return tokenFiles.some((token) => normalizePath(token) === normalized);
}

function directoryList(config: QualityConfig): string[] {
  const dirs = [...config.style.componentDirs, ...config.style.styleDirs];
  if (config.style.includePageStyles) dirs.push(...config.style.pageStyleDirs);
  return dirs;
}

export type StyleScanInput = {
  readonly projectRoot: string;
  readonly config: QualityConfig;
  readonly allowlist: LoadedAllowlist;
  readonly now: Date;
};

export type StyleScanResult = {
  readonly findings: QualityFinding[];
  readonly scannedFiles: number;
  readonly invalid: InvalidAllowlistEntry[];
  readonly valid: StyleAllowlistEntry[];
};

type HitInput = {
  readonly rel: string;
  readonly selector: string;
  readonly property: string;
  readonly value: string;
  readonly line: number;
  readonly column: number;
  readonly numeric?: boolean;
};

function hitAllowed(context: ScanContext, input: HitInput): boolean {
  return isAllowed(context.allowlist.entries, context.invalid, {
    file: input.rel,
    selector: input.selector,
    property: input.property,
    value: input.value
  });
}

function addImportant(context: ScanContext, input: HitInput): void {
  if (hitAllowed(context, input)) return;
  context.findings.push(
    styleFinding({
      ruleId: 'STYLE_IMPORTANT',
      file: input.rel,
      line: input.line,
      column: input.column,
      property: input.property,
      value: input.value,
      selector: input.selector,
      message: `${input.selector} 使用了 !important`,
      suggestion:
        'Remove !important or add an exact style-allowlist entry with an owner and an expiry.'
    })
  );
}

function valueHit(input: HitInput): HardcodedHit | null {
  const isNumeric = input.numeric === true && Number(input.value) !== 0;
  const numericHit = isNumeric ? numericValueHit(input.property) : null;
  return numericHit ?? hardcodedValue(input.property, input.value);
}

function addHit(context: ScanContext, input: HitInput): void {
  if (hasImportant(input.value)) addImportant(context, input);
  const hit = valueHit(input);
  if (hit === null || hitAllowed(context, input)) return;
  context.findings.push(
    styleFinding({
      ruleId: 'STYLE_HARDCODED_VALUE',
      file: input.rel,
      line: input.line,
      column: input.column,
      property: input.property,
      value: input.value,
      selector: input.selector,
      message: `写死的 ${input.property} 值 ${input.value}`,
      suggestion: hit.suggestion
    })
  );
}

function scanCssFile(context: ScanContext, rel: string, absolute: string): void {
  for (const declaration of parseStyleSheet(rel, readFileSync(absolute, 'utf8'))) {
    const property = declaration.property.replace(/^-[a-z]+-/, '');
    const input: HitInput = {
      rel,
      selector: declaration.selector,
      property,
      value: declaration.value,
      line: declaration.line,
      column: declaration.column
    };
    addHit(context, input);
    if (declaration.important) addImportant(context, input);
  }
}

function scanComponentFile(context: ScanContext, rel: string, absolute: string): void {
  for (const declaration of parseComponent(rel, readFileSync(absolute, 'utf8'))) {
    addHit(context, {
      rel,
      selector: 'style',
      property: declaration.property.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`),
      value: declaration.value,
      numeric: declaration.numeric,
      line: declaration.line,
      column: declaration.column
    });
  }
}

/** Scan the configured files and return the findings. */
export function scanStyles(input: StyleScanInput): StyleScanResult {
  const dirs = directoryList(input.config);
  if (dirs.length === 0) {
    throw new QualityInputError(
      'QUALITY_STYLE_SCOPE_MISSING',
      'config.style.componentDirs/styleDirs is empty; the style check has no scope'
    );
  }
  for (const dir of dirs) {
    if (!existsSync(join(input.projectRoot, dir))) {
      throw new QualityInputError(
        'QUALITY_STYLE_SCOPE_MISSING',
        `style scope directory not found: ${dir}`
      );
    }
  }
  const kinds: FileKind[] = ['css', 'component'];
  const files = uniqueFiles(
    dirs.flatMap((dir) => fileListForDir(join(input.projectRoot, dir), kinds))
  );
  const invalid = invalidAllowlistEntries(input.allowlist.entries, input.now);
  const invalidSet = new Set(invalid.map(({ entry }) => entry));
  const valid = input.allowlist.entries.filter((entry) => !invalidSet.has(entry));
  const context: ScanContext = {
    tokenFiles: input.config.style.tokenFiles,
    allowlist: input.allowlist,
    invalid,
    findings: []
  };
  let scannedFiles = 0;
  for (const absolute of files) {
    const rel = relativeFile(input.projectRoot, absolute);
    if (isTokenFile(rel, context.tokenFiles)) continue;
    const ext = extOf(absolute);
    if (CSS_EXTS.has(ext)) scanCssFile(context, rel, absolute);
    else scanComponentFile(context, rel, absolute);
    scannedFiles += 1;
  }
  return { findings: context.findings, scannedFiles, invalid: context.invalid, valid };
}
