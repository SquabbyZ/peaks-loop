/**
 * v2.15.0 follow-up — G9: role registry (lightweight RBAC).
 *
 * 12 Gaps memory: 团队多角色协同. This service manages a tiny
 * in-memory / JSON-backed role → permission map. The CLI surfaces
 *   - `peaks role list`              — list all roles
 *   - `peaks role add <name>`        — register a role
 *   - `peaks role grant <role> <perm>` — grant a permission
 *   - `peaks role check <role> <perm>` — check if role has permission
 *
 * Persistence: `.peaks/role-registry.json` in the project root.
 *
 * Tool face (bounded-subtask border): a role may declare an additive optional
 * `toolFace` string array of canonical tool tokens. Dispatch reads it through
 * `resolveRoleToolFace`; no declaration falls back to the bounded defaults
 * below. No default face contains `web`, `task` or `skill`, so an unknown or
 * unregistered role never receives all tools.
 *
 * Default tool faces (canonical tokens: read | write | edit | shell | search |
 * web | task | skill):
 *   rd                       read, write, edit, shell, search
 *   qa                       read, write, shell, search
 *   prd                      read, write, edit, search
 *   ui                       read, write, edit, shell, search
 *   sc                       read, write, search
 *   txt                      read, write, search
 *   code-reviewer, karpathy-reviewer, security-reviewer,
 *   peaks-security-audit, peaks-reviewer
 *                            read, search
 *   perf-baseline-reviewer, peaks-perf-audit
 *                            read, shell, search
 *   qa-test-cases-writer     read, write, search
 *   qa-business, qa-business-*, qa-perf, qa-security
 *                            read, write, search
 *   general-purpose / unknown role
 *                            read, search
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { ResolvedToolFace } from '../dispatch/borders-types.js';

export interface Role {
  /** Unique role name (e.g. "senior-fe", "backend-lead", "admin"). */
  readonly name: string;
  /** Description (human-readable). */
  readonly description: string;
  /** Granted permissions (free-form strings, dot-separated convention). */
  readonly permissions: readonly string[];
  /**
   * Optional canonical tool tokens this role may use in a bounded subtask.
   * Absent means "use the documented default face"; an explicit empty array
   * denies every tool.
   */
  readonly toolFace?: readonly string[];
}

export interface RoleRegistry {
  readonly version: 1;
  readonly roles: readonly Role[];
}

export const EMPTY_ROLE_REGISTRY: RoleRegistry = { version: 1, roles: [] };

const STATE_FILE = '.peaks/role-registry.json';

export function getRoleRegistryPath(projectRoot: string): string {
  return resolve(projectRoot, STATE_FILE);
}

export function readRoleRegistry(projectRoot: string): RoleRegistry {
  const path = getRoleRegistryPath(projectRoot);
  if (!existsSync(path)) return EMPTY_ROLE_REGISTRY;
  try {
    const raw = readFileSync(path, 'utf8');
    const parsed = JSON.parse(raw) as Partial<RoleRegistry>;
    if (parsed.version !== 1) return EMPTY_ROLE_REGISTRY;
    return {
      version: 1,
      roles: Array.isArray(parsed.roles) ? parsed.roles.map(sanitizeRoleToolFace) : []
    };
  } catch {
    return EMPTY_ROLE_REGISTRY;
  }
}

/** Malformed `toolFace` values read as undeclared; array of strings is kept. */
function sanitizeRoleToolFace(raw: unknown): Role {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw as Role;
  const record = raw as Record<string, unknown>;
  const { toolFace, ...rest } = record;
  if (!Array.isArray(toolFace)) return rest as unknown as Role;
  const tokens = toolFace.filter((item): item is string => typeof item === 'string');
  if (toolFace.length > 0 && tokens.length === 0) return rest as unknown as Role;
  return { ...rest, toolFace: tokens } as unknown as Role;
}

export function writeRoleRegistry(projectRoot: string, registry: RoleRegistry): void {
  const path = getRoleRegistryPath(projectRoot);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(registry, null, 2), 'utf8');
}

/** Add or update a role. Returns the new registry. */
export function upsertRole(registry: RoleRegistry, role: Role): RoleRegistry {
  const filtered = registry.roles.filter((r) => r.name !== role.name);
  return { version: 1, roles: [...filtered, role] };
}

/** Grant a permission to a role. Returns the new registry. */
export function grantPermission(
  registry: RoleRegistry,
  roleName: string,
  permission: string
): RoleRegistry {
  const found = registry.roles.find((r) => r.name === roleName);
  if (!found) return registry;
  if (found.permissions.includes(permission)) return registry;
  const updated: Role = { ...found, permissions: [...found.permissions, permission] };
  return upsertRole(registry, updated);
}

/** Check if a role has a permission. */
export function roleHasPermission(
  registry: RoleRegistry,
  roleName: string,
  permission: string
): boolean {
  const role = registry.roles.find((r) => r.name === roleName);
  if (!role) return false;
  return role.permissions.includes(permission);
}

/** Permission categories that align with the peaks-loop 12 Gaps memory. */
export const DEFAULT_PERMISSIONS: readonly string[] = [
  'prd.write',
  'prd.confirm',
  'rd.implement',
  'rd.review',
  'qa.accept',
  'qa.reject',
  'release.canary',
  'release.promote',
  'release.hotfix',
  'fork.sync',
  'smoke.define',
  'smoke.run',
  'admin.full'
];

/** Default role preset for a Senior FE on a 24h AI programmer team. */
export const DEFAULT_SENIOR_FE_ROLE: Role = {
  name: 'senior-fe',
  description: 'Senior Frontend (业务资深 + 后端半盲 + 24h AI 程序员)',
  permissions: [
    'prd.write',
    'prd.confirm',
    'rd.review',
    'qa.accept',
    'qa.reject',
    'smoke.define',
    'smoke.run'
  ]
};

/** The closed set of canonical tool-face tokens. */
export const TOOL_FACE_TOKENS = [
  'read',
  'write',
  'edit',
  'shell',
  'search',
  'web',
  'task',
  'skill'
] as const;

const TOOL_ALIASES: Readonly<Record<string, string>> = {
  read: 'read',
  read_file: 'read',
  view: 'read',
  write: 'write',
  write_file: 'write',
  create_file: 'write',
  edit: 'edit',
  multiedit: 'edit',
  apply_patch: 'edit',
  str_replace: 'edit',
  bash: 'shell',
  shell: 'shell',
  exec: 'shell',
  shell_command: 'shell',
  glob: 'search',
  grep: 'search',
  search: 'search',
  find: 'search',
  webfetch: 'web',
  websearch: 'web',
  fetch: 'web',
  web_fetch: 'web',
  web_search: 'web',
  task: 'task',
  agent: 'task',
  subagent: 'task',
  skill: 'skill'
};

/** Case-insensitive canonical mapping; unknown names lowercase verbatim. */
export function normalizeToolName(raw: string): string {
  const key = raw.trim().toLowerCase();
  return TOOL_ALIASES[key] ?? key;
}

const READ_SEARCH: readonly string[] = ['read', 'search'];

/** Bounded default face per known dispatch role; none includes web/task/skill. */
export const DEFAULT_ROLE_TOOL_FACES: Readonly<Record<string, readonly string[]>> = {
  rd: ['read', 'write', 'edit', 'shell', 'search'],
  qa: ['read', 'write', 'shell', 'search'],
  prd: ['read', 'write', 'edit', 'search'],
  ui: ['read', 'write', 'edit', 'shell', 'search'],
  sc: ['read', 'write', 'search'],
  txt: ['read', 'write', 'search'],
  'code-reviewer': READ_SEARCH,
  'karpathy-reviewer': READ_SEARCH,
  'security-reviewer': READ_SEARCH,
  'peaks-security-audit': READ_SEARCH,
  'peaks-reviewer': READ_SEARCH,
  'perf-baseline-reviewer': ['read', 'shell', 'search'],
  'peaks-perf-audit': ['read', 'shell', 'search'],
  'qa-test-cases-writer': ['read', 'write', 'search'],
  'qa-business': ['read', 'write', 'search'],
  'qa-perf': ['read', 'write', 'search'],
  'qa-security': ['read', 'write', 'search'],
  'general-purpose': READ_SEARCH
};

export const DEFAULT_UNKNOWN_ROLE_TOOL_FACE: readonly string[] = READ_SEARCH;

function dedupeNormalized(tokens: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of tokens) {
    const normalized = normalizeToolName(token);
    if (normalized.length === 0 || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

function defaultFaceForRole(role: string): readonly string[] {
  const direct = DEFAULT_ROLE_TOOL_FACES[role];
  if (direct !== undefined) return direct;
  if (role.startsWith('qa-business-')) return DEFAULT_ROLE_TOOL_FACES['qa-business'] ?? READ_SEARCH;
  return DEFAULT_UNKNOWN_ROLE_TOOL_FACE;
}

/**
 * Resolve the bounded tool face for `role`: a registry-declared `toolFace`
 * wins (including an explicit empty array); otherwise the bounded default
 * table; unknown roles get `read, search`. Never returns "all tools".
 */
export function resolveRoleToolFace(projectRoot: string, role: string): ResolvedToolFace {
  const registry = readRoleRegistry(projectRoot);
  const registered = registry.roles.find((r) => r.name === role);
  if (registered !== undefined && Array.isArray(registered.toolFace)) {
    return {
      role,
      allowedTools: dedupeNormalized(registered.toolFace),
      source: 'role-registry'
    };
  }
  return { role, allowedTools: [...defaultFaceForRole(role)], source: 'default' };
}
