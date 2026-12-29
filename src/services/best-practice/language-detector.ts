/**
 *
 * Detects the project's primary language from well-known marker files.
 * Returns one of: typescript | javascript | python | go | java | rust | unknown.
 *
 * Detection priority (first hit wins):
 *   1. Java    — `pom.xml` or `build.gradle` present
 *   2. Go      — `go.mod` present
 *   3. Rust    — `Cargo.toml` present
 *   4. Python  — `requirements.txt` / `pyproject.toml` / `setup.py` present
 *   5. Node    — `package.json` present:
 *      a. `tsconfig.json` also present  → typescript (high confidence)
 *      b. `package.json` `"type": "module"` + no tsconfig → javascript (medium confidence)
 *      c. default `package.json` (no tsconfig, no `"type"`) → javascript (lower confidence)
 *   6. no root marker → shared stack discovery (micro-frontend main app or
 *      first area), mapped into the union above
 *   7. none of the above → `unknown`
 *
 * Signals are exposed in the result so the caller (orchestrator) can
 * optionally surface the detected marker list to the user.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { discoverProjectStack, type ProjectArea } from 'peaks-loop-mut';

export type DetectedLanguage =
  'typescript' | 'javascript' | 'python' | 'go' | 'java' | 'rust' | 'unknown';

export type LanguageDetection = {
  readonly language: DetectedLanguage;
  readonly confidence: number;
  readonly signals: readonly string[];
};

const HIGH = 0.95;
const MEDIUM = 0.8;
const LOW = 0.6;

function hasFile(root: string, name: string): boolean {
  return existsSync(join(root, name));
}

function parsePackageType(raw: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    parsed = undefined;
  }
  if (parsed !== null && typeof parsed === 'object' && 'type' in parsed) {
    const typeVal = (parsed as { type?: unknown }).type;
    if (typeof typeVal === 'string') return typeVal;
  }
  return undefined;
}

function readPackageType(root: string): string | undefined {
  const pkgPath = join(root, 'package.json');
  if (!existsSync(pkgPath)) return undefined;
  let raw: string | undefined;
  try {
    raw = readFileSync(pkgPath, 'utf8');
  } catch {
    raw = undefined;
  }
  return raw === undefined ? undefined : parsePackageType(raw);
}

function stackLanguage(language: string): DetectedLanguage {
  switch (language) {
    case 'typescript':
      return 'typescript';
    case 'javascript':
      return 'javascript';
    case 'python':
      return 'python';
    case 'go':
      return 'go';
    case 'java':
      return 'java';
    case 'rust':
      return 'rust';
    default:
      return 'unknown';
  }
}

function stackArea(projectRoot: string): ProjectArea | undefined {
  const stack = discoverProjectStack({ projectRoot });
  const mainApp = stack.microFrontend?.mainApp ?? null;
  const mainArea = mainApp === null ? undefined : stack.areas.find((area) => area.path === mainApp);
  return mainArea ?? stack.areas[0];
}

function detectFromStack(projectRoot: string): LanguageDetection {
  const area = stackArea(projectRoot);
  if (area === undefined) return { language: 'unknown', confidence: 0, signals: [] };
  const language = stackLanguage(area.language);
  if (language === 'unknown') return { language: 'unknown', confidence: 0, signals: [] };
  return { language, confidence: MEDIUM, signals: area.manifests };
}

function detectMarkerLanguage(
  projectRoot: string,
  markers: readonly string[],
  language: DetectedLanguage
): LanguageDetection | null {
  const signals = markers.filter((name) => hasFile(projectRoot, name));
  if (signals.length === 0) return null;
  return { language, confidence: HIGH, signals };
}

function detectNode(projectRoot: string): LanguageDetection | null {
  if (!hasFile(projectRoot, 'package.json')) return null;
  if (hasFile(projectRoot, 'tsconfig.json')) {
    return { language: 'typescript', confidence: HIGH, signals: ['package.json', 'tsconfig.json'] };
  }
  if (readPackageType(projectRoot) === 'module') {
    return {
      language: 'javascript',
      confidence: MEDIUM,
      signals: ['package.json', '"type": "module"']
    };
  }
  return { language: 'javascript', confidence: LOW, signals: ['package.json'] };
}

export function detectLanguage(projectRoot: string): LanguageDetection {
  if (!statSync(projectRoot, { throwIfNoEntry: false })) {
    throw new Error(`detectLanguage: projectRoot does not exist: ${projectRoot}`);
  }
  return (
    detectMarkerLanguage(projectRoot, ['pom.xml', 'build.gradle'], 'java') ??
    detectMarkerLanguage(projectRoot, ['go.mod'], 'go') ??
    detectMarkerLanguage(projectRoot, ['Cargo.toml'], 'rust') ??
    detectMarkerLanguage(
      projectRoot,
      ['requirements.txt', 'pyproject.toml', 'setup.py'],
      'python'
    ) ??
    detectNode(projectRoot) ??
    detectFromStack(projectRoot)
  );
}
