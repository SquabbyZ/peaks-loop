/**
 * Dynamic ECC coding selection: which languages and frameworks the code being
 * written belongs to, derived from explicit inputs, changed file paths, or the
 * project's own stack discovery.
 */
import { discoverProjectStack, type ProjectStack } from '../../project/stack/index.js';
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

const EMPTY_STACK: ProjectStack = {
  areas: [],
  languages: [],
  frameworks: [],
  packageManagers: [],
  microFrontend: null,
  hasRootPackageJson: false,
  hasSources: false,
  sourceFileCount: 0
};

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
  flask: ['python'],
  pytorch: ['python'],
  axum: ['rust'],
  'actix-web': ['rust'],
  rocket: ['rust'],
  warp: ['rust'],
  tonic: ['rust'],
  hyper: ['rust'],
  poem: ['rust'],
  gin: ['go'],
  echo: ['go'],
  fiber: ['go'],
  chi: ['go'],
  spring: ['java', 'kotlin'],
  laravel: ['php'],
  rails: ['ruby'],
  flutter: ['dart']
};

const WEB_EXTENSIONS: readonly string[] = ['.css', '.scss', '.sass', '.less', '.html'];
const WEB_TOKEN_LANGUAGES: readonly string[] = ['css', 'scss', 'sass', 'less', 'html', 'web'];
const WEB_MARKUP_LANGUAGES: readonly string[] = [
  'typescript',
  'javascript',
  'vue',
  'svelte',
  'arkts'
];

function safeStack(projectRoot: string): ProjectStack {
  try {
    return discoverProjectStack({ projectRoot });
  } catch {
    return EMPTY_STACK;
  }
}

function pushUnique(list: string[], value: string): void {
  if (value.length > 0 && !list.includes(value)) list.push(value);
}

function mergeUnique(base: readonly string[], extra: readonly string[]): string[] {
  const out = [...base];
  for (const value of extra) pushUnique(out, value);
  return out;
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

function frameworksFromExtensions(files: readonly string[]): string[] {
  const extensions = new Set(files.map(extensionOf));
  const out: string[] = [];
  for (const rule of EXTENSION_FRAMEWORK_RULES) {
    if (!rule.extensions.some((ext) => extensions.has(ext))) continue;
    for (const framework of rule.frameworks) pushUnique(out, framework);
  }
  return out;
}

function webRelevant(
  languages: readonly string[],
  explicit: readonly string[],
  files: readonly string[]
): boolean {
  const hasWebFile = files.some((file) => WEB_EXTENSIONS.includes(extensionOf(file)));
  const hasWebToken = explicit.some((language) =>
    WEB_TOKEN_LANGUAGES.includes(language.toLowerCase())
  );
  const hasWebLanguage = languages.some((language) => WEB_MARKUP_LANGUAGES.includes(language));
  return hasWebFile || hasWebToken || hasWebLanguage;
}

function frameworkRelevant(
  framework: string,
  languages: readonly string[],
  explicit: readonly string[],
  files: readonly string[]
): boolean {
  if (framework === 'web') return webRelevant(languages, explicit, files);
  const required = FRAMEWORK_REQUIRED_LANGUAGES[framework];
  if (required !== undefined) return required.some((language) => languages.includes(language));
  return true;
}

/** Resolve the languages and frameworks for one coding context. */
export function detectEccCodingSelection(input: EccCodingSelectionInput): EccCodingSelection {
  const fromFiles = languagesFromFiles(input.files);
  const explicit = explicitLanguages(input.languages);
  const stack = input.projectRoot === undefined ? EMPTY_STACK : safeStack(input.projectRoot);
  if (fromFiles.length === 0 && explicit.length === 0) {
    return { languages: [...stack.languages], frameworks: [...stack.frameworks] };
  }
  const languages = mergeUnique(fromFiles, explicit);
  const detected = mergeUnique(stack.frameworks, frameworksFromExtensions(input.files ?? []));
  const frameworks = detected.filter((framework) =>
    frameworkRelevant(framework, languages, explicit, input.files ?? [])
  );
  return { languages, frameworks };
}
