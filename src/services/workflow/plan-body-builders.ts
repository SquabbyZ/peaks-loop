import { existsSync, readFileSync, readdirSync, type Dirent } from 'node:fs';
import { join } from 'node:path';

const SENSITIVE_SERVICE_DIRS = ['auth', 'security', 'secrets', 'payments', 'filesystem'] as const;

interface PackageJsonShape {
  readonly dependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
}

function readPackageJson(projectRoot: string): PackageJsonShape | null {
  const path = join(projectRoot, 'package.json');
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as PackageJsonShape;
  } catch (error: unknown) {
    // Missing or malformed package.json: treat as absent.
    void error;
    return null;
  }
}

function isSkippedEntry(name: string): boolean {
  return name === 'node_modules' || name === '.git' || name === 'dist';
}

function isAuthTsFile(name: string): boolean {
  return /auth.*\.ts$|\.ts$/i.test(name) && /auth/i.test(name);
}

function listAuthTsFiles(projectRoot: string): string[] {
  const out: string[] = [];
  const root = join(projectRoot, 'src');
  if (!existsSync(root)) return [];
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop();
    if (dir === undefined) continue;
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (isSkippedEntry(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile() && isAuthTsFile(entry.name)) {
        out.push(full);
      }
    }
  }
  return [...new Set(out)].sort();
}

function listSensitiveServiceFiles(projectRoot: string): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const dir of SENSITIVE_SERVICE_DIRS) {
    const root = join(projectRoot, 'src', 'services', dir);
    if (!existsSync(root)) {
      result[dir] = [];
      continue;
    }
    const files: string[] = [];
    const stack = [root];
    while (stack.length > 0) {
      const cur = stack.pop();
      if (cur === undefined) continue;
      let entries: Dirent[];
      try {
        entries = readdirSync(cur, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const full = join(cur, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (entry.isFile() && entry.name.endsWith('.ts')) {
          files.push(full);
        }
      }
    }
    result[dir] = files.sort();
  }
  return result;
}

function listCliCommands(projectRoot: string): string[] {
  const root = join(projectRoot, 'src', 'cli', 'commands');
  if (!existsSync(root)) return [];
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('-commands.ts'))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

function appendHeadingList(sections: string[], heading: string, lines: readonly string[]): void {
  sections.push(`### ${heading}`);
  if (lines.length === 0) {
    sections.push('- (none)');
    return;
  }
  for (const line of lines) sections.push(`- ${line}`);
}

function appendList(sections: string[], lines: readonly string[]): void {
  if (lines.length === 0) {
    sections.push('- (none)');
    return;
  }
  for (const line of lines) sections.push(`- ${line}`);
}

/** Build the security-test-plan body deterministically. */
export function buildSecurityPlanBody(projectRoot: string): string {
  const pkg = readPackageJson(projectRoot);
  const deps = pkg?.dependencies ? Object.keys(pkg.dependencies).sort() : [];
  const optDeps = pkg?.optionalDependencies ? Object.keys(pkg.optionalDependencies).sort() : [];
  const sensitive = listSensitiveServiceFiles(projectRoot);
  const authFiles = listAuthTsFiles(projectRoot);

  const sections: string[] = [];
  sections.push(`# Security Test Plan (project-level)`);
  sections.push(`Generated: ${new Date('2026-01-01T00:00:00Z').toISOString()}`);
  sections.push(`## Threat Model`);
  sections.push(
    `Asset inventory: auth boundary, secret storage, external API surface, file system writes.`
  );
  sections.push(`## Sensitive Service Files`);
  for (const dir of [...SENSITIVE_SERVICE_DIRS].sort()) {
    appendHeadingList(sections, dir, sensitive[dir] ?? []);
  }
  sections.push(`## Auth Surface (*auth*.ts files repo-wide)`);
  appendList(sections, authFiles);
  sections.push(`## Runtime Dependencies`);
  appendHeadingList(sections, 'dependencies', deps);
  sections.push(`### optionalDependencies`);
  appendList(sections, optDeps);
  sections.push(`## Test Matrix`);
  sections.push(`- Auth boundary: covered by peaks-qa per-slice diff scan.`);
  sections.push(`- Secret storage: covered by peaks-qa per-slice diff scan.`);
  sections.push(`- External API surface: covered by peaks-qa per-slice diff scan.`);
  sections.push(`- File system writes: covered by peaks-qa per-slice diff scan.`);
  return sections.join('\n');
}

/** Build the perf-baseline body deterministically. */
export function buildPerfPlanBody(projectRoot: string): string {
  const commands = listCliCommands(projectRoot);
  const sections: string[] = [];
  sections.push(`# Performance Baseline (project-level)`);
  sections.push(`Generated: ${new Date('2026-01-01T00:00:00Z').toISOString()}`);
  sections.push(`## CLI Command Inventory`);
  appendList(sections, commands);
  sections.push(`## Routes / Hooks`);
  sections.push(`- All routes are CLI subcommands; no HTTP listeners.`);
  sections.push(`## Baseline Measurements`);
  sections.push(`- TBD: lighthouse / k6 / autocannon — project-local measurement.`);
  sections.push(`## Thresholds`);
  sections.push(`- TBD: per-route threshold (p95 latency / throughput).`);
  return sections.join('\n');
}
