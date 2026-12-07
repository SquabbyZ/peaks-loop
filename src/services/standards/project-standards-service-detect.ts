/**
 * project-standards-service-detect — language detection for the project
 * standards initializer.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { StandardsLanguage } from './project-standards-service-types.js';

const SUPPORTED_LANGUAGES = new Set<StandardsLanguage>([
  'generic',
  'typescript',
  'javascript',
  'python',
  'go',
  'rust'
]);

export function parseLanguage(value: string): StandardsLanguage {
  const normalized = value.trim().toLowerCase();
  if (SUPPORTED_LANGUAGES.has(normalized as StandardsLanguage)) {
    return normalized as StandardsLanguage;
  }
  throw new Error('Unsupported standards language');
}

export function detectLanguageInternal(projectRoot: string): StandardsLanguage {
  if (existsSync(join(projectRoot, 'tsconfig.json'))) return 'typescript';
  if (existsSync(join(projectRoot, 'package.json'))) return 'javascript';
  if (
    existsSync(join(projectRoot, 'pyproject.toml')) ||
    existsSync(join(projectRoot, 'requirements.txt'))
  )
    return 'python';
  if (existsSync(join(projectRoot, 'go.mod'))) return 'go';
  if (existsSync(join(projectRoot, 'Cargo.toml'))) return 'rust';
  return 'generic';
}

/**
 * Public alias for `detectLanguageInternal` so callers outside this
 * auto-detect path) can ask the same heuristic without re-implementing
 * the file-probe logic.
 */
export function detectLanguage(projectRoot: string): StandardsLanguage {
  return detectLanguageInternal(projectRoot);
}
