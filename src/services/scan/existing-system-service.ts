import { readdir, stat } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { isDirectory, readText } from 'peaks-loop-shared/fs';

import { scanArchetype } from './archetype-service.js';
import { scanHookConvention } from './hook-convention-service.js';
import {
  classifyToken,
  dedupeTokens,
  extractTailwindTokens,
  findInconsistencies,
  parseCssVars,
  parseLessOrSassVars
} from './existing-system-visual-tokens.js';
import type {
  ConventionSample,
  ExistingSystemReport,
  VisualToken,
  VisualTokenSource
} from './scan-types.js';

export type ExistingSystemScanOptions = {
  projectRoot: string;
  maxTokens?: number;
  maxSamplesPerKind?: number;
};

const DEFAULT_MAX_TOKENS = 40;
const DEFAULT_SAMPLES = 5;

const STYLE_DIRS = ['src/styles', 'src/style', 'styles', 'src/assets/styles', 'src/theme', 'theme'];
const COMPONENT_DIRS = ['src/components', 'src/Components', 'components'];
const SERVICE_DIRS = ['src/services', 'src/service', 'src/api', 'src/apis'];
const HOOK_DIRS = ['src/hooks', 'src/hook', 'src/composables'];

type FileSample = { path: string; mtimeMs: number };

async function walkStyleFiles(projectRoot: string): Promise<string[]> {
  const found: string[] = [];
  for (const candidate of STYLE_DIRS) {
    const full = join(projectRoot, candidate);
    if (!(await isDirectory(full))) continue;
    const queue: string[] = [full];
    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined) break;
      let entries;
      try {
        entries = await readdir(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        const entryPath = join(current, entry.name);
        if (entry.isDirectory()) {
          queue.push(entryPath);
        } else if (/\.(less|scss|sass|css)$/i.test(entry.name)) {
          found.push(entryPath);
        }
      }
    }
  }
  return found;
}

async function listFilesByMtime(dir: string, exts: RegExp, max: number): Promise<FileSample[]> {
  if (!(await isDirectory(dir))) return [];
  const collected: FileSample[] = [];
  const queue: string[] = [dir];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        queue.push(full);
      } else if (exts.test(entry.name)) {
        try {
          const stats = await stat(full);
          collected.push({ path: full, mtimeMs: stats.mtimeMs });
        } catch {
          // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
          // skip unreadable
        }
      }
    }
  }
  collected.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return collected.slice(0, max);
}

function classifyComponentNaming(
  samples: FileSample[]
): 'PascalCase' | 'kebab-case' | 'mixed' | 'unknown' {
  if (samples.length === 0) return 'unknown';
  let pascal = 0;
  let kebab = 0;
  for (const sample of samples) {
    const name = basename(sample.path).replace(/\.[^.]+$/, '');
    if (/^[A-Z][a-zA-Z0-9]*$/.test(name)) pascal += 1;
    else if (/^[a-z][a-z0-9-]*$/.test(name)) kebab += 1;
  }
  if (pascal > 0 && kebab === 0) return 'PascalCase';
  if (kebab > 0 && pascal === 0) return 'kebab-case';
  if (pascal > 0 || kebab > 0) return 'mixed';
  return 'unknown';
}

async function firstExistingDir(projectRoot: string, candidates: string[]): Promise<string | null> {
  for (const candidate of candidates) {
    if (await isDirectory(join(projectRoot, candidate))) {
      return candidate;
    }
  }
  return null;
}

export async function scanExistingSystem(
  options: ExistingSystemScanOptions
): Promise<ExistingSystemReport> {
  const { projectRoot } = options;
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  const maxSamples = options.maxSamplesPerKind ?? DEFAULT_SAMPLES;

  const archetypeReport = await scanArchetype({ projectRoot });
  // Deliberately NOT behind the legacy gate below: the hook convention is read
  // from file contents whenever a hook directory exists, so a greenfield or
  // monorepo project adopting the ACL convention still gets it reported.
  const hookConvention = await scanHookConvention({ projectRoot, hookDirs: HOOK_DIRS });
  if (archetypeReport.archetype === 'greenfield' || archetypeReport.archetype === 'unknown') {
    return skippedExistingSystemReport(archetypeReport.archetype, hookConvention);
  }

  const { sources, rawTokens } = await collectStyleTokens(projectRoot);
  const { colors, spacing, typography, radii } = categorizeTokens(rawTokens);
  const { componentDir, serviceDir, hookDir, componentSamples, samples } =
    await collectConventionSamples(projectRoot, maxSamples);

  return {
    archetype: archetypeReport.archetype,
    scanned: true,
    visualTokens: {
      colors: dedupeTokens(colors, maxTokens),
      spacing: dedupeTokens(spacing, maxTokens),
      typography: dedupeTokens(typography, maxTokens),
      radii: dedupeTokens(radii, maxTokens),
      sources
    },
    conventions: {
      componentNaming: classifyComponentNaming(componentSamples),
      componentDir,
      serviceDir,
      hookDir,
      samples,
      hookConvention
    },
    inconsistencies: [...findInconsistencies(rawTokens), ...hookConvention.inconsistencies]
  };
}

type HookConventionResult = Awaited<ReturnType<typeof scanHookConvention>>;

function skippedExistingSystemReport(
  archetype: ExistingSystemReport['archetype'],
  hookConvention: HookConventionResult
): ExistingSystemReport {
  return {
    archetype,
    scanned: false,
    scanSkippedReason: `archetype=${archetype} — extraction only runs on legacy projects`,
    visualTokens: { colors: [], spacing: [], typography: [], radii: [], sources: [] },
    conventions: {
      componentNaming: 'unknown',
      componentDir: null,
      serviceDir: null,
      hookDir: null,
      samples: [],
      hookConvention
    },
    inconsistencies: hookConvention.inconsistencies
  };
}

async function collectStyleTokens(
  projectRoot: string
): Promise<{ sources: VisualTokenSource[]; rawTokens: VisualToken[] }> {
  const sources: VisualTokenSource[] = [];
  const rawTokens: VisualToken[] = [];

  const styleFiles = await walkStyleFiles(projectRoot);
  for (const file of styleFiles) {
    const content = await readText(file);
    const rel = relative(projectRoot, file).split(/[\\/]/).join('/');
    if (/\.less$/i.test(file)) {
      const lessTokens = parseLessOrSassVars(content, rel);
      if (lessTokens.length > 0) {
        sources.push({ path: rel, kind: 'less-vars' });
        rawTokens.push(...lessTokens);
      }
    } else if (/\.s[ac]ss$/i.test(file)) {
      const sassTokens = parseLessOrSassVars(content, rel);
      if (sassTokens.length > 0) {
        sources.push({ path: rel, kind: 'sass-vars' });
        rawTokens.push(...sassTokens);
      }
    }
    const cssVars = parseCssVars(content, rel);
    if (cssVars.length > 0) {
      const kind = /@theme\b/.test(content) ? 'theme-file' : 'css-vars';
      sources.push({ path: rel, kind });
      rawTokens.push(...cssVars);
    }
  }

  const tailwind = await extractTailwindTokens(projectRoot);
  if (tailwind.source !== null) {
    sources.push(tailwind.source);
    rawTokens.push(...tailwind.tokens);
  }
  return { sources, rawTokens };
}

function categorizeTokens(rawTokens: readonly VisualToken[]): {
  colors: VisualToken[];
  spacing: VisualToken[];
  typography: VisualToken[];
  radii: VisualToken[];
} {
  const colors: VisualToken[] = [];
  const spacing: VisualToken[] = [];
  const typography: VisualToken[] = [];
  const radii: VisualToken[] = [];
  for (const token of rawTokens) {
    const category = classifyToken(token.name);
    if (category === 'color') colors.push(token);
    else if (category === 'spacing') spacing.push(token);
    else if (category === 'typography') typography.push(token);
    else if (category === 'radius') radii.push(token);
  }
  return { colors, spacing, typography, radii };
}

async function collectConventionSamples(
  projectRoot: string,
  maxSamples: number
): Promise<{
  componentDir: string | null;
  serviceDir: string | null;
  hookDir: string | null;
  componentSamples: FileSample[];
  samples: ConventionSample[];
}> {
  const componentDir = await firstExistingDir(projectRoot, COMPONENT_DIRS);
  const serviceDir = await firstExistingDir(projectRoot, SERVICE_DIRS);
  const hookDir = await firstExistingDir(projectRoot, HOOK_DIRS);

  const componentSamples =
    componentDir !== null
      ? await listFilesByMtime(
          join(projectRoot, componentDir),
          /\.(tsx|jsx|vue|svelte)$/i,
          maxSamples
        )
      : [];
  const serviceSamples =
    serviceDir !== null
      ? await listFilesByMtime(join(projectRoot, serviceDir), /\.(ts|js)$/i, maxSamples)
      : [];
  const hookSamples =
    hookDir !== null
      ? await listFilesByMtime(join(projectRoot, hookDir), /\.(ts|js)$/i, maxSamples)
      : [];

  const samples: ConventionSample[] = [
    ...componentSamples.map<ConventionSample>((sample) => ({
      path: relative(projectRoot, sample.path).split(/[\\/]/).join('/'),
      kind: 'component'
    })),
    ...serviceSamples.map<ConventionSample>((sample) => ({
      path: relative(projectRoot, sample.path).split(/[\\/]/).join('/'),
      kind: 'service'
    })),
    ...hookSamples.map<ConventionSample>((sample) => ({
      path: relative(projectRoot, sample.path).split(/[\\/]/).join('/'),
      kind: 'hook'
    }))
  ];

  return { componentDir, serviceDir, hookDir, componentSamples, samples };
}
