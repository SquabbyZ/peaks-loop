/** Per-directory manifest detection: one ProjectArea per ecosystem present. */

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import {
  dependencyNames,
  goFrameworks,
  hasSpring,
  nodeFrameworks,
  pythonFrameworks,
  rustFrameworks
} from './frameworks.js';
import {
  fileNamesFrom,
  isSkippedDir,
  joinRel,
  listDirEntries,
  readJsonRecord,
  readTextIfExists
} from './fs-util.js';
import { detectOtherAreas } from './manifest-others.js';
import type { ProjectArea, ProjectEcosystem } from './types.js';

export const ECOSYSTEM_ORDER: readonly ProjectEcosystem[] = [
  'node',
  'python',
  'rust',
  'go',
  'java',
  'kotlin',
  'csharp',
  'fsharp',
  'php',
  'ruby',
  'swift',
  'dart',
  'cpp'
];

const PYTHON_MANIFESTS: readonly string[] = [
  'pyproject.toml',
  'requirements.txt',
  'setup.py',
  'manage.py'
];
const GO_MANIFESTS: readonly string[] = ['go.mod', 'go.work'];
const JAVA_MANIFESTS: readonly string[] = [
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'settings.gradle',
  'settings.gradle.kts'
];
const LOCKFILE_RULES: readonly { readonly file: string; readonly manager: string }[] = [
  { file: 'pnpm-lock.yaml', manager: 'pnpm' },
  { file: 'package-lock.json', manager: 'npm' },
  { file: 'yarn.lock', manager: 'yarn' },
  { file: 'bun.lockb', manager: 'bun' }
];
const PYTHON_LOCKFILE_RULES: readonly { readonly file: string; readonly manager: string }[] = [
  { file: 'uv.lock', manager: 'uv' },
  { file: 'poetry.lock', manager: 'poetry' },
  { file: 'Pipfile.lock', manager: 'pipenv' }
];
const TS_FILE_SCAN_DEPTH = 2;

function hasTsSource(dirAbs: string, depth: number): boolean {
  if (depth > TS_FILE_SCAN_DEPTH) return false;
  for (const entry of listDirEntries(dirAbs)) {
    if (entry.isDirectory()) {
      if (depth < TS_FILE_SCAN_DEPTH && !isSkippedDir(entry.name)) {
        if (hasTsSource(join(dirAbs, entry.name), depth + 1)) return true;
      }
      continue;
    }
    const lower = entry.name.toLowerCase();
    if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return true;
  }
  return false;
}

function declaredManager(record: Record<string, unknown> | null): string | null {
  if (record === null) return null;
  const value = record.packageManager;
  if (typeof value !== 'string') return null;
  const name = value.trim().split('@')[0];
  return name.length > 0 ? name : null;
}

function lockfileManager(dirAbs: string): string | null {
  for (const rule of LOCKFILE_RULES) {
    if (existsSync(join(dirAbs, rule.file))) return rule.manager;
  }
  return null;
}

function nodePackageManager(
  projectRootAbs: string,
  dirAbs: string,
  dirRel: string,
  record: Record<string, unknown> | null
): string | null {
  const declared = declaredManager(record);
  if (declared !== null) return declared;
  const local = lockfileManager(dirAbs);
  if (local !== null) return local;
  return dirRel === '' ? null : lockfileManager(projectRootAbs);
}

function nodeArea(
  projectRootAbs: string,
  dirAbs: string,
  dirRel: string,
  names: ReadonlySet<string>
): ProjectArea | null {
  if (!names.has('package.json')) return null;
  const record = readJsonRecord(join(dirAbs, 'package.json'));
  const deps = dependencyNames(record);
  const isTs = names.has('tsconfig.json') || deps.has('typescript') || hasTsSource(dirAbs, 1);
  const language = isTs ? 'typescript' : 'javascript';
  return {
    path: dirRel,
    ecosystem: 'node',
    language,
    languages: [language],
    manifests: [joinRel(dirRel, 'package.json')],
    packageManager: nodePackageManager(projectRootAbs, dirAbs, dirRel, record),
    frameworks: nodeFrameworks(deps)
  };
}

function pythonLockManager(dirAbs: string, names: ReadonlySet<string>): string | null {
  for (const rule of PYTHON_LOCKFILE_RULES) {
    if (names.has(rule.file)) return rule.manager;
  }
  return null;
}

function pythonPackageManager(
  projectRootAbs: string,
  dirAbs: string,
  dirRel: string,
  names: ReadonlySet<string>
): string | null {
  const local = pythonLockManager(dirAbs, names);
  if (local !== null) return local;
  if (dirRel !== '') {
    const rootNames = fileNamesFrom(listDirEntries(projectRootAbs));
    const rootLock = pythonLockManager(projectRootAbs, rootNames);
    if (rootLock !== null) return rootLock;
  }
  if (names.has('requirements.txt')) return 'pip';
  if (names.has('pyproject.toml')) return 'pyproject';
  return null;
}

function pythonArea(
  projectRootAbs: string,
  dirAbs: string,
  dirRel: string,
  names: ReadonlySet<string>
): ProjectArea | null {
  const present = PYTHON_MANIFESTS.filter((name) => names.has(name));
  if (present.length === 0) return null;
  const text = present.map((name) => readTextIfExists(join(dirAbs, name)) ?? '').join('\n');
  return {
    path: dirRel,
    ecosystem: 'python',
    language: 'python',
    languages: ['python'],
    manifests: present.map((name) => joinRel(dirRel, name)),
    packageManager: pythonPackageManager(projectRootAbs, dirAbs, dirRel, names),
    frameworks: pythonFrameworks(text)
  };
}

function rustArea(dirAbs: string, dirRel: string, names: ReadonlySet<string>): ProjectArea | null {
  if (!names.has('Cargo.toml')) return null;
  const text = readTextIfExists(join(dirAbs, 'Cargo.toml')) ?? '';
  return {
    path: dirRel,
    ecosystem: 'rust',
    language: 'rust',
    languages: ['rust'],
    manifests: [joinRel(dirRel, 'Cargo.toml')],
    packageManager: 'cargo',
    frameworks: rustFrameworks(text)
  };
}

function goArea(dirAbs: string, dirRel: string, names: ReadonlySet<string>): ProjectArea | null {
  const present = GO_MANIFESTS.filter((name) => names.has(name));
  if (present.length === 0) return null;
  const text = present.map((name) => readTextIfExists(join(dirAbs, name)) ?? '').join('\n');
  return {
    path: dirRel,
    ecosystem: 'go',
    language: 'go',
    languages: ['go'],
    manifests: present.map((name) => joinRel(dirRel, name)),
    packageManager: 'go-modules',
    frameworks: goFrameworks(text)
  };
}

function javaArea(dirAbs: string, dirRel: string, names: ReadonlySet<string>): ProjectArea | null {
  const present = JAVA_MANIFESTS.filter((name) => names.has(name));
  if (present.length === 0) return null;
  const texts = present.map((name) => readTextIfExists(join(dirAbs, name)) ?? '');
  return {
    path: dirRel,
    ecosystem: 'java',
    language: 'java',
    languages: names.has('build.gradle.kts') ? ['java', 'kotlin'] : ['java'],
    manifests: present.map((name) => joinRel(dirRel, name)),
    packageManager: names.has('pom.xml') ? 'maven' : 'gradle',
    frameworks: hasSpring(texts) ? ['spring'] : []
  };
}

function addIfPresent(areas: ProjectArea[], area: ProjectArea | null): void {
  if (area !== null) areas.push(area);
}

export function detectDirAreas(
  projectRootAbs: string,
  dirAbs: string,
  dirRel: string
): ProjectArea[] {
  const names = fileNamesFrom(listDirEntries(dirAbs));
  const areas: ProjectArea[] = [];
  addIfPresent(areas, nodeArea(projectRootAbs, dirAbs, dirRel, names));
  addIfPresent(areas, pythonArea(projectRootAbs, dirAbs, dirRel, names));
  addIfPresent(areas, rustArea(dirAbs, dirRel, names));
  addIfPresent(areas, goArea(dirAbs, dirRel, names));
  addIfPresent(areas, javaArea(dirAbs, dirRel, names));
  areas.push(...detectOtherAreas(dirAbs, dirRel, names));
  return areas;
}
