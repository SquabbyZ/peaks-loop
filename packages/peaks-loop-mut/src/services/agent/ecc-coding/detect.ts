/**
 * Dynamic ECC coding selection: which languages and frameworks the code being
 * written belongs to, derived from explicit inputs, changed file paths, or the
 * project's own manifests.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { languageForPath } from '../ocr/ocr-18-language-routing.js';

export interface EccCodingSelectionInput {
  readonly files?: readonly string[];
  readonly languages?: readonly string[];
  readonly projectRoot?: string;
}

export interface EccCodingSelection {
  readonly languages: readonly string[];
  readonly frameworks: readonly string[];
}

const PROJECT_LANGUAGE_MARKERS: readonly {
  readonly marker: string;
  readonly languages: readonly string[];
}[] = [
  { marker: 'pyproject.toml', languages: ['python'] },
  { marker: 'requirements.txt', languages: ['python'] },
  { marker: 'setup.py', languages: ['python'] },
  { marker: 'go.mod', languages: ['go'] },
  { marker: 'Cargo.toml', languages: ['rust'] },
  { marker: 'pom.xml', languages: ['java'] },
  { marker: 'build.gradle', languages: ['java'] },
  { marker: 'build.gradle.kts', languages: ['java', 'kotlin'] },
  { marker: 'pubspec.yaml', languages: ['dart'] },
  { marker: 'composer.json', languages: ['php'] },
  { marker: 'Gemfile', languages: ['ruby'] },
  { marker: 'Package.swift', languages: ['swift'] },
  { marker: 'CMakeLists.txt', languages: ['cpp'] }
];

const PACKAGE_FRAMEWORK_RULES: readonly {
  readonly deps: readonly string[];
  readonly frameworks: readonly string[];
}[] = [
  { deps: ['react', 'react-dom'], frameworks: ['react'] },
  { deps: ['react-native', 'expo'], frameworks: ['react-native'] },
  { deps: ['vue'], frameworks: ['vue'] },
  { deps: ['@angular/core'], frameworks: ['angular'] },
  { deps: ['nuxt'], frameworks: ['nuxt'] },
  { deps: ['next'], frameworks: ['react', 'web'] }
];

const PYTHON_MANIFESTS = ['pyproject.toml', 'requirements.txt', 'setup.py'] as const;

const PYTHON_FRAMEWORK_RULES: readonly {
  readonly pattern: RegExp;
  readonly frameworks: readonly string[];
}[] = [
  { pattern: /django/, frameworks: ['django'] },
  { pattern: /fastapi/, frameworks: ['fastapi'] },
  { pattern: /\btorch\b|pytorch/, frameworks: ['pytorch'] }
];

const EXTENSION_FRAMEWORK_RULES: readonly {
  readonly extensions: readonly string[];
  readonly frameworks: readonly string[];
}[] = [
  { extensions: ['.tsx', '.jsx'], frameworks: ['react'] },
  { extensions: ['.vue'], frameworks: ['vue'] },
  { extensions: ['.css', '.scss', '.sass', '.less', '.html'], frameworks: ['web'] },
  { extensions: ['.ets'], frameworks: ['arkts'] }
];

/** Frameworks only apply when at least one selected language fits them. */
const FRAMEWORK_REQUIRED_LANGUAGES: Readonly<Record<string, readonly string[]>> = {
  react: ['typescript', 'javascript'],
  'react-native': ['typescript', 'javascript'],
  angular: ['typescript', 'javascript'],
  vue: ['vue', 'typescript', 'javascript'],
  nuxt: ['vue', 'typescript', 'javascript'],
  django: ['python'],
  fastapi: ['python'],
  pytorch: ['python']
};

const WEB_EXTENSIONS: readonly string[] = ['.css', '.scss', '.sass', '.less', '.html'];
const WEB_LANGUAGE_TOKENS: readonly string[] = ['css', 'scss', 'sass', 'less', 'html', 'web'];

function pushUnique(list: string[], value: string): void {
  if (value.length > 0 && !list.includes(value)) list.push(value);
}

function mergeUnique(base: readonly string[], extra: readonly string[]): string[] {
  const out = [...base];
  for (const value of extra) pushUnique(out, value);
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readTextOrNull(path: string): string | null {
  if (!existsSync(path)) return null;
  return readFileSync(path, 'utf8');
}

function readJsonRecord(path: string): Record<string, unknown> | null {
  const raw = readTextOrNull(path);
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch (error: unknown) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

function listProjectEntries(projectRoot: string): string[] {
  try {
    return readdirSync(projectRoot);
  } catch {
    return [];
  }
}

function dependencyNames(record: Record<string, unknown>): Set<string> {
  const names = new Set<string>();
  for (const field of ['dependencies', 'devDependencies']) {
    const value = record[field];
    if (!isRecord(value)) continue;
    for (const key of Object.keys(value)) names.add(key);
  }
  return names;
}

function extensionOf(filePath: string): string {
  const normalised = filePath.replace(/\\/g, '/');
  const base = normalised.slice(normalised.lastIndexOf('/') + 1).toLowerCase();
  const dot = base.lastIndexOf('.');
  return dot === -1 ? '' : base.slice(dot);
}

function languagesFromFiles(files: readonly string[] | undefined): string[] {
  const out: string[] = [];
  for (const file of files ?? []) {
    const language = languageForPath(file);
    if (language !== null) pushUnique(out, language);
  }
  return out;
}

function explicitLanguages(languages: readonly string[] | undefined): string[] {
  const out: string[] = [];
  for (const raw of languages ?? []) {
    const value = raw.trim();
    if (value.length > 0) pushUnique(out, value);
  }
  return out;
}

function packageJsonLanguage(projectRoot: string, hasTsconfig: boolean): string {
  if (hasTsconfig) return 'typescript';
  const record = readJsonRecord(join(projectRoot, 'package.json'));
  if (record !== null && dependencyNames(record).has('typescript')) return 'typescript';
  return 'javascript';
}

function languagesFromMarkers(projectRoot: string): string[] {
  const out: string[] = [];
  const hasTsconfig = existsSync(join(projectRoot, 'tsconfig.json'));
  if (hasTsconfig) pushUnique(out, 'typescript');
  if (existsSync(join(projectRoot, 'package.json'))) {
    pushUnique(out, packageJsonLanguage(projectRoot, hasTsconfig));
  }
  for (const rule of PROJECT_LANGUAGE_MARKERS) {
    if (!existsSync(join(projectRoot, rule.marker))) continue;
    for (const language of rule.languages) pushUnique(out, language);
  }
  const entries = listProjectEntries(projectRoot);
  if (entries.some((name) => name.endsWith('.csproj'))) pushUnique(out, 'csharp');
  if (entries.some((name) => name.endsWith('.fsproj'))) pushUnique(out, 'fsharp');
  return out;
}

function frameworksFromPackageJson(projectRoot: string): string[] {
  const record = readJsonRecord(join(projectRoot, 'package.json'));
  if (record === null) return [];
  const names = dependencyNames(record);
  const out: string[] = [];
  for (const rule of PACKAGE_FRAMEWORK_RULES) {
    if (!rule.deps.some((dep) => names.has(dep))) continue;
    for (const framework of rule.frameworks) pushUnique(out, framework);
  }
  return out;
}

function frameworksFromPythonManifests(projectRoot: string): string[] {
  const combined = PYTHON_MANIFESTS.map((name) => readTextOrNull(join(projectRoot, name)) ?? '')
    .join('\n')
    .toLowerCase();
  if (combined.length === 0) return [];
  const out: string[] = [];
  for (const rule of PYTHON_FRAMEWORK_RULES) {
    if (!rule.pattern.test(combined)) continue;
    for (const framework of rule.frameworks) pushUnique(out, framework);
  }
  return out;
}

function frameworksFromExtensions(files: readonly string[]): string[] {
  const extensions = new Set(files.map(extensionOf));
  const out: string[] = [];
  for (const rule of EXTENSION_FRAMEWORK_RULES) {
    if (!rule.extensions.some((ext) => extensions.has(ext))) continue;
    for (const framework of rule.frameworks) pushUnique(out, framework);
  }
  return out;
}

function detectFrameworks(input: EccCodingSelectionInput): string[] {
  if (input.projectRoot === undefined) return frameworksFromExtensions(input.files ?? []);
  return mergeUnique(
    frameworksFromPackageJson(input.projectRoot),
    frameworksFromPythonManifests(input.projectRoot)
  );
}

function frameworkRelevant(
  framework: string,
  languages: readonly string[],
  explicit: readonly string[],
  files: readonly string[]
): boolean {
  if (framework === 'web') {
    const hasWebFile = files.some((file) => WEB_EXTENSIONS.includes(extensionOf(file)));
    const hasWebToken = explicit.some((language) =>
      WEB_LANGUAGE_TOKENS.includes(language.toLowerCase())
    );
    return hasWebFile || hasWebToken;
  }
  const required = FRAMEWORK_REQUIRED_LANGUAGES[framework];
  if (required !== undefined) return required.some((language) => languages.includes(language));
  return languages.includes(framework);
}

/** Resolve the languages and frameworks for one coding context. */
export function detectEccCodingSelection(input: EccCodingSelectionInput): EccCodingSelection {
  const fromFiles = languagesFromFiles(input.files);
  const explicit = explicitLanguages(input.languages);
  const hasExplicitScope = fromFiles.length > 0 || explicit.length > 0;
  let languages = mergeUnique(fromFiles, explicit);
  if (languages.length === 0 && input.projectRoot !== undefined) {
    languages = languagesFromMarkers(input.projectRoot);
  }
  const detected = detectFrameworks(input);
  const frameworks = hasExplicitScope
    ? detected.filter((framework) =>
        frameworkRelevant(framework, languages, explicit, input.files ?? [])
      )
    : detected;
  return { languages, frameworks };
}
