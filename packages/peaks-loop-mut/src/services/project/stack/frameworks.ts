/** Framework rules per ecosystem, derived from manifest text or dependency names. */

import { isRecord } from './fs-util.js';

function pushUnique(list: string[], value: string): void {
  if (value.length > 0 && !list.includes(value)) list.push(value);
}

export function dependencyNames(record: Record<string, unknown> | null): Set<string> {
  const names = new Set<string>();
  if (record === null) return names;
  for (const field of ['dependencies', 'devDependencies']) {
    const value = record[field];
    if (!isRecord(value)) continue;
    for (const key of Object.keys(value)) names.add(key);
  }
  return names;
}

const NODE_FRAMEWORK_RULES: readonly {
  readonly deps: readonly string[];
  readonly frameworks: readonly string[];
}[] = [
  { deps: ['react', 'react-dom'], frameworks: ['react'] },
  { deps: ['next'], frameworks: ['react', 'web'] },
  { deps: ['react-native', 'expo'], frameworks: ['react-native'] },
  { deps: ['vue'], frameworks: ['vue'] },
  { deps: ['nuxt'], frameworks: ['nuxt'] },
  { deps: ['@angular/core'], frameworks: ['angular'] }
];

export function nodeFrameworks(deps: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const rule of NODE_FRAMEWORK_RULES) {
    if (!rule.deps.some((dep) => deps.has(dep))) continue;
    for (const framework of rule.frameworks) pushUnique(out, framework);
  }
  return out;
}

const PYTHON_FRAMEWORK_RULES: readonly {
  readonly pattern: RegExp;
  readonly framework: string;
}[] = [
  { pattern: /\bdjango\b/i, framework: 'django' },
  { pattern: /\bfastapi\b/i, framework: 'fastapi' },
  { pattern: /\bflask\b/i, framework: 'flask' },
  { pattern: /\btorch\b|pytorch/i, framework: 'pytorch' }
];

export function pythonFrameworks(text: string): string[] {
  const out: string[] = [];
  if (text.length === 0) return out;
  for (const rule of PYTHON_FRAMEWORK_RULES) {
    if (rule.pattern.test(text)) pushUnique(out, rule.framework);
  }
  return out;
}

const RUST_FRAMEWORKS: readonly string[] = [
  'axum',
  'actix-web',
  'rocket',
  'warp',
  'tonic',
  'hyper',
  'poem'
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasCargoDependency(text: string, token: string): boolean {
  const escaped = escapeRegExp(token);
  const direct = new RegExp(`^\\s*${escaped}\\s*(?:=|\\{|\\.workspace\\s*=)`, 'm');
  const table = new RegExp(`^\\s*\\[[^\\]]*\\.${escaped}\\]`, 'm');
  return direct.test(text) || table.test(text);
}

export function rustFrameworks(text: string): string[] {
  const out: string[] = [];
  for (const token of RUST_FRAMEWORKS) {
    if (hasCargoDependency(text, token)) pushUnique(out, token);
  }
  return out;
}

const GO_FRAMEWORK_RULES: readonly {
  readonly marker: string;
  readonly framework: string;
}[] = [
  { marker: 'gin-gonic/gin', framework: 'gin' },
  { marker: 'labstack/echo', framework: 'echo' },
  { marker: 'gofiber/fiber', framework: 'fiber' },
  { marker: 'go-chi/chi', framework: 'chi' }
];

export function goFrameworks(text: string): string[] {
  const out: string[] = [];
  for (const rule of GO_FRAMEWORK_RULES) {
    if (text.includes(rule.marker)) pushUnique(out, rule.framework);
  }
  return out;
}

function packageRequires(record: Record<string, unknown> | null): string[] {
  if (record === null) return [];
  const names: string[] = [];
  for (const field of ['require', 'require-dev']) {
    const value = record[field];
    if (!isRecord(value)) continue;
    names.push(...Object.keys(value));
  }
  return names;
}

export function phpFrameworks(record: Record<string, unknown> | null, raw: string): string[] {
  const out: string[] = [];
  const requires = packageRequires(record);
  const source = requires.length > 0 ? requires.join('\n') : raw;
  if (source.includes('laravel/')) pushUnique(out, 'laravel');
  if (source.includes('symfony/')) pushUnique(out, 'symfony');
  return out;
}

export function rubyFrameworks(text: string): string[] {
  return /\brails\b/i.test(text) ? ['rails'] : [];
}

export function dartFrameworks(text: string): string[] {
  const out: string[] = [];
  if (/^\s*flutter\s*:/m.test(text) || /sdk\s*:\s*flutter\b/i.test(text)) out.push('flutter');
  return out;
}

export function hasSpring(texts: readonly string[]): boolean {
  return texts.some((text) => /spring/i.test(text));
}
