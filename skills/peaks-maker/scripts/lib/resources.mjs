/**
 * Resource integration checks (rubric dimension 6).
 *
 * A skill's shipped resources are the paths under its own directory. References
 * to project or runtime paths (`.peaks/**`, `src/**`, `rd/**`, …) are not
 * resources this scorer can resolve, so they are out of scope by construction:
 * a path is measured only when it is explicitly skill-relative (`./`, `../`),
 * starts with a resource directory a skill normally ships (`references/`,
 * `scripts/`, `assets/`, …), or names a directory that actually exists beside
 * the skill.
 */

import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

import { inlineCodeSpans } from './markdown.mjs';

/** Directory names a skill ships its own resources in. */
export const RESOURCE_DIRECTORIES = new Set([
  'references',
  'scripts',
  'assets',
  'templates',
  'fixtures',
  'examples'
]);

/** Directories the recursive skill walk never descends into. */
const SKIP_DIRECTORY_NAMES = new Set(['node_modules', '.git', 'dist', 'coverage', '.peaks']);

/** Path-shaped token? No whitespace, no URL, no glob, no placeholder. */
function looksLikeRelativePath(token) {
  if (!token.includes('/')) return false;
  if (/\s/.test(token)) return false;
  if (/^(?:https?:|mailto:|\/|~|#|<|\$|@)/.test(token)) return false;
  if (/[*?{}[\]<>]|\.\.\./.test(token)) return false;
  if (/:\d+$/.test(token)) return false;
  return true;
}

/** Is this token a path the skill is claiming to ship? */
function isSkillResource(token, skillDir) {
  if (!looksLikeRelativePath(token)) return false;
  const segments = token.split('/').filter((segment) => segment.length > 0);
  if (segments.length === 0) return false;
  const first = segments[0] ?? '';
  if (first === '.' || first === '..') return true;
  if (first.startsWith('.')) return false;
  if (RESOURCE_DIRECTORIES.has(first)) return true;
  return existsSync(join(skillDir, first));
}

/** Every backticked resource path, with its 1-based source line. */
export function collectResourceCandidates(text, skillDir) {
  return inlineCodeSpans(text).filter((span) => isSkillResource(span.token, skillDir));
}

/**
 * Dead resource references. Each finding names the path and the line, so a
 * baseline entry stays stable and a reader can open the file at the defect.
 */
export function deadResourceReferences(text, skillDir) {
  const findings = [];
  const seen = new Set();
  for (const span of collectResourceCandidates(text, skillDir)) {
    if (existsSync(resolve(skillDir, span.token))) continue;
    const finding = `dead-reference: ${span.token} (line ${span.line})`;
    if (seen.has(finding)) continue;
    seen.add(finding);
    findings.push(finding);
  }
  return findings;
}

/** Walk a skills root and return `{ key, dir }` for every SKILL.md directory. */
export function findSkillDirectories(root) {
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (SKIP_DIRECTORY_NAMES.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (existsSync(join(full, 'SKILL.md'))) found.push(full);
      walk(full);
    }
  };
  walk(root);
  return found
    .map((dir) => ({
      key: relativePosix(root, dir),
      dir
    }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** POSIX-relative key, so a Windows walk and a POSIX walk agree. */
export function relativePosix(root, target) {
  return target
    .split(sep)
    .join('/')
    .slice(root.split(sep).join('/').length + 1);
}

/** Recursively collect every skill directory name under a root. */
export function skillNamesUnder(root) {
  const names = new Set();
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (SKIP_DIRECTORY_NAMES.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (existsSync(join(full, 'SKILL.md'))) names.add(entry.name);
      walk(full);
    }
  };
  walk(root);
  return names;
}

/**
 * The skills root for a single-skill run. Inside a repo the path contains a
 * `skills` segment, which is the root; otherwise the skill's parent is the
 * best available universe. `--all` always supplies the true root.
 */
export function discoverSkillsRoot(skillDir) {
  const normalized = skillDir.split(sep).join('/');
  const parts = normalized.split('/');
  const marker = parts.lastIndexOf('skills');
  if (marker !== -1) return parts.slice(0, marker + 1).join('/') || sep;
  return dirname(skillDir);
}

/** `/peaks-*` names the skill references but the skills root does not contain. */
export function missingPeaksNames(text, skillsRoot) {
  const names = skillNamesUnder(skillsRoot);
  const findings = [];
  const seen = new Set();
  for (const span of inlineCodeSpans(text)) {
    const match = /^\/peaks-[a-z0-9-]+$/.exec(span.token);
    if (match === null) continue;
    const name = span.token.slice(1);
    if (names.has(name)) continue;
    const finding = `missing-peaks-name: ${span.token} (line ${span.line})`;
    if (seen.has(finding)) continue;
    seen.add(finding);
    findings.push(finding);
  }
  return findings;
}

/** True when a directory exists (kept exported for small dimension helpers). */
export function directoryExists(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
