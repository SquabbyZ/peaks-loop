/** Workspace member discovery: pnpm/npm/lerna, Cargo [workspace], go.work. */

import { join } from 'node:path';

import {
  isDirectory,
  isRecord,
  isSkippedDir,
  joinRel,
  listDirEntries,
  readJsonRecord,
  readTextIfExists
} from './fs-util.js';

export interface WorkspaceMemberRequest {
  readonly dir: string;
  readonly ecosystem: 'node' | 'rust' | 'go';
  readonly manifest: string;
}

interface MemberSpec {
  readonly ecosystem: WorkspaceMemberRequest['ecosystem'];
  readonly manifest: string;
}

const NODE_MEMBER: MemberSpec = { ecosystem: 'node', manifest: 'package.json' };
const RUST_MEMBER: MemberSpec = { ecosystem: 'rust', manifest: 'Cargo.toml' };
const GO_MEMBER: MemberSpec = { ecosystem: 'go', manifest: 'go.mod' };
const PACKAGES_KEY = /^packages:\s*$/;

function stripYamlComment(raw: string): string {
  const index = raw.indexOf('#');
  const without = index >= 0 ? raw.slice(0, index) : raw;
  return without.replace(/\s+$/, '');
}

function yamlPackageItem(line: string): string | null {
  const match = /^\s*-\s+(['"]?)(.+?)\1\s*$/.exec(line);
  return match?.[2] ?? null;
}

/** Hand-rolled reader for the top-level `packages:` list of pnpm-workspace.yaml. */
export function parsePnpmWorkspaceYaml(content: string): string[] {
  const out: string[] = [];
  let inPackages = false;
  let itemIndent = -1;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = stripYamlComment(rawLine);
    if (line.length === 0) continue;
    if (!inPackages) {
      inPackages = PACKAGES_KEY.test(line);
      continue;
    }
    const indent = line.match(/^\s*/)?.[0].length ?? 0;
    if (indent === 0) break;
    if (itemIndent < 0) itemIndent = indent;
    if (indent !== itemIndent) break;
    const item = yamlPackageItem(line);
    if (item === null) break;
    out.push(item);
  }
  return out;
}

function stringItems(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function npmWorkspaceGlobs(record: Record<string, unknown>): string[] {
  const value = record.workspaces;
  if (Array.isArray(value)) return stringItems(value);
  if (isRecord(value)) return stringItems(value.packages);
  return [];
}

function lernaPackageGlobs(dirAbs: string): string[] {
  const record = readJsonRecord(join(dirAbs, 'lerna.json'));
  return record === null ? [] : stringItems(record.packages);
}

function extractQuoted(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(/["']([^"']+)["']/g)) out.push(match[1]);
  return out;
}

export function parseCargoWorkspaceMembers(content: string): string[] {
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === '[workspace]');
  if (start < 0) return [];
  const section: string[] = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^\s*\[[^\]]+\]/.test(lines[index])) break;
    section.push(lines[index]);
  }
  const members = /members\s*=\s*\[([\s\S]*?)\]/.exec(section.join('\n'));
  return members === null ? [] : extractQuoted(members[1]);
}

function stripGoComment(line: string): string {
  const index = line.indexOf('//');
  return index >= 0 ? line.slice(0, index) : line;
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  const quoted =
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith('`') && trimmed.endsWith('`'));
  return quoted ? trimmed.slice(1, -1) : trimmed;
}

export function parseGoWorkUses(content: string): string[] {
  const out: string[] = [];
  let inBlock = false;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = stripGoComment(rawLine).trim();
    if (line.length === 0) continue;
    if (inBlock) {
      if (line === ')') {
        inBlock = false;
        continue;
      }
      out.push(stripQuotes(line));
      continue;
    }
    if (line === 'use (') {
      inBlock = true;
      continue;
    }
    const single = /^use\s+(.+)$/.exec(line);
    if (single !== null) out.push(stripQuotes(single[1]));
  }
  return out.filter((item) => item.length > 0);
}

function normalizePattern(raw: string): string {
  let pattern = raw.replace(/\\/g, '/').trim();
  while (pattern.startsWith('./')) pattern = pattern.slice(2);
  return pattern.replace(/\/+$/, '');
}

function expandLiteral(projectRootAbs: string, baseRel: string, pattern: string): string[] {
  if (pattern.includes('..') || pattern.startsWith('/')) return [];
  const candidate = joinRel(baseRel, pattern);
  return isDirectory(join(projectRootAbs, candidate)) ? [candidate] : [];
}

function expandStarPattern(projectRootAbs: string, baseRel: string, pattern: string): string[] {
  if (!pattern.endsWith('*')) return [];
  const prefix = pattern.slice(0, -1).replace(/\/+$/, '');
  if (prefix.includes('*') || prefix.includes('..')) return [];
  const prefixRel = prefix === '' ? baseRel : joinRel(baseRel, prefix);
  const prefixAbs = prefixRel === '' ? projectRootAbs : join(projectRootAbs, prefixRel);
  if (!isDirectory(prefixAbs)) return [];
  const out: string[] = [];
  for (const entry of listDirEntries(prefixAbs)) {
    if (entry.isDirectory() && !isSkippedDir(entry.name)) out.push(joinRel(prefixRel, entry.name));
  }
  return out;
}

export function expandWorkspacePattern(
  projectRootAbs: string,
  baseRel: string,
  rawPattern: string
): string[] {
  const pattern = normalizePattern(rawPattern);
  if (pattern.length === 0) return [];
  return pattern.includes('*')
    ? expandStarPattern(projectRootAbs, baseRel, pattern)
    : expandLiteral(projectRootAbs, baseRel, pattern);
}

function nodeGlobs(dirAbs: string): string[] {
  const globs: string[] = [];
  const pnpm = readTextIfExists(join(dirAbs, 'pnpm-workspace.yaml'));
  if (pnpm !== null) globs.push(...parsePnpmWorkspaceYaml(pnpm));
  const record = readJsonRecord(join(dirAbs, 'package.json'));
  if (record !== null) globs.push(...npmWorkspaceGlobs(record));
  globs.push(...lernaPackageGlobs(dirAbs));
  return globs;
}

function cargoMembers(dirAbs: string): string[] {
  const text = readTextIfExists(join(dirAbs, 'Cargo.toml'));
  return text === null ? [] : parseCargoWorkspaceMembers(text);
}

function goUses(dirAbs: string): string[] {
  const text = readTextIfExists(join(dirAbs, 'go.work'));
  return text === null ? [] : parseGoWorkUses(text);
}

function collectRequests(
  projectRootAbs: string,
  baseRel: string,
  patterns: readonly string[],
  spec: MemberSpec
): WorkspaceMemberRequest[] {
  const out: WorkspaceMemberRequest[] = [];
  for (const pattern of patterns) {
    const dirs = expandWorkspacePattern(projectRootAbs, baseRel, pattern);
    for (const dir of dirs) out.push({ dir, ecosystem: spec.ecosystem, manifest: spec.manifest });
  }
  return out;
}

function dedupeRequests(requests: readonly WorkspaceMemberRequest[]): WorkspaceMemberRequest[] {
  const seen = new Set<string>();
  const out: WorkspaceMemberRequest[] = [];
  for (const request of requests) {
    const key = `${request.ecosystem}\u0000${request.dir}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(request);
  }
  return out;
}

/** Workspace member dirs declared by configs in `baseRel` ('' = project root). */
export function discoverWorkspaceMembers(
  projectRootAbs: string,
  baseRel: string
): WorkspaceMemberRequest[] {
  const dirAbs = baseRel === '' ? projectRootAbs : join(projectRootAbs, baseRel);
  const requests = [
    ...collectRequests(projectRootAbs, baseRel, nodeGlobs(dirAbs), NODE_MEMBER),
    ...collectRequests(projectRootAbs, baseRel, cargoMembers(dirAbs), RUST_MEMBER),
    ...collectRequests(projectRootAbs, baseRel, goUses(dirAbs), GO_MEMBER)
  ];
  return dedupeRequests(requests);
}
