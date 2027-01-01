import { existsSync } from 'node:fs';
import { join } from 'node:path';

import {
  buildToolLabel,
  collectPackageLegacySignals,
  cssFrameworkLabel,
  detectBuildTool,
  detectCssConflicts,
  detectDataFetching,
  detectRouting,
  detectStateManagement,
  isIgnoredEntry,
  isJsxFile,
  majorOf,
  notableDepsList,
  readDirOrEmpty,
  readPackageJson,
  scanSampleForLegacyMarkers,
  statOrNull
} from './project-context-support.js';
import { resolveContextPackageDir } from './project-context-stack.js';
import type {
  BuildTool,
  ComponentLibrary,
  CssFramework,
  ProjectContext
} from './project-context-types.js';

/**
 * Re-exported so that every consumer of `./project-context.js` keeps seeing
 * the whole surface after the b1 file-size split: the four vocabulary names
 * are declared in `./project-context-types.js` and the two label maps in
 * `./project-context-support.js`.
 */
export { buildToolLabel, cssFrameworkLabel };
export type { BuildTool, ComponentLibrary, CssFramework, ProjectContext };

/** Library detector — returns a `ComponentLibrary` when its package
 *  signal is present, otherwise `null` so the dispatcher can move on.
 *  Each detector is a single-function unit (≤ 3 branches) so the
 *  per-detector complexity stays under the `complexity` threshold.
 *  Refactored 2026-08-07 (PRD-002b slice 3 Commit C — table-dispatch):
 *  replaces the original 12-step `if`-chain with a `[signal, detect]`
 *  table iterated in order; first detector to match wins. */
type LibraryDetector = (
  deps: Record<string, string>,
  projectRoot: string
) => ComponentLibrary | null;

const LIBRARY_DETECTORS: readonly LibraryDetector[] = [
  detectAntd,
  detectMui,
  detectElementPlus,
  detectElementUi,
  detectArco,
  detectTdesign,
  detectSemi,
  detectNextui,
  detectChakra,
  detectVant,
  detectShadcn
];

export function detectComponentLibrary(
  projectRoot: string,
  deps: Record<string, string>
): ComponentLibrary {
  for (const detector of LIBRARY_DETECTORS) {
    const result = detector(deps, projectRoot);
    if (result !== null) return result;
  }
  return { name: 'none' };
}

function detectAntd(deps: Record<string, string>): ComponentLibrary | null {
  if (!('antd' in deps)) return null;
  const major = majorOf(deps['antd']);
  const hasProSuite =
    '@ant-design/pro-components' in deps ||
    Object.keys(deps).some((d) => d.startsWith('@ant-design/pro-'));
  return hasProSuite
    ? {
        name: 'antd-pro',
        ...(major !== undefined ? { majorVersion: major } : {}),
        hasProSuite: true
      }
    : { name: 'antd', ...(major !== undefined ? { majorVersion: major } : {}) };
}

function detectMui(deps: Record<string, string>): ComponentLibrary | null {
  if (!('@mui/material' in deps)) return null;
  const major = majorOf(deps['@mui/material']);
  return { name: 'mui', ...(major !== undefined ? { majorVersion: major } : {}) };
}

function detectElementPlus(deps: Record<string, string>): ComponentLibrary | null {
  return 'element-plus' in deps ? { name: 'element-plus' } : null;
}

function detectElementUi(deps: Record<string, string>): ComponentLibrary | null {
  return 'element-ui' in deps ? { name: 'element-ui' } : null;
}

function detectArco(deps: Record<string, string>): ComponentLibrary | null {
  return '@arco-design/web-react' in deps ? { name: 'arco' } : null;
}

function detectTdesign(deps: Record<string, string>): ComponentLibrary | null {
  return 'tdesign-react' in deps || 'tdesign-vue-next' in deps ? { name: 'tdesign' } : null;
}

function detectSemi(deps: Record<string, string>): ComponentLibrary | null {
  return '@douyinfe/semi-ui' in deps ? { name: 'semi' } : null;
}

function detectNextui(deps: Record<string, string>): ComponentLibrary | null {
  return '@nextui-org/react' in deps ? { name: 'nextui' } : null;
}

function detectChakra(deps: Record<string, string>): ComponentLibrary | null {
  return '@chakra-ui/react' in deps ? { name: 'chakra' } : null;
}

function detectVant(deps: Record<string, string>): ComponentLibrary | null {
  return 'vant' in deps ? { name: 'vant' } : null;
}

/** shadcn / ui is a Tailwind-based component primitive set shipped as
 *  copyable source files under `components/ui/`. It has no top-level
 *  package of its own, so the signal we use is: at least one of its
 *  peer utilities (cva, clsx, tailwind-merge, lucide-react) is present
 *  AND Tailwind is present (either as a dep or via a components/ui dir). */
function detectShadcn(deps: Record<string, string>, projectRoot: string): ComponentLibrary | null {
  const hasPeerUtility =
    'class-variance-authority' in deps ||
    'clsx' in deps ||
    'tailwind-merge' in deps ||
    'lucide-react' in deps;
  if (!hasPeerUtility) return null;
  const hasTailwind =
    'tailwindcss' in deps ||
    existsSync(join(projectRoot, 'components', 'ui')) ||
    existsSync(join(projectRoot, 'src', 'components', 'ui'));
  return hasTailwind ? { name: 'shadcn' } : null;
}

function hasAnyDep(deps: Record<string, string>, names: readonly string[]): boolean {
  return names.some((name) => name in deps);
}

function hasTailwindConfig(projectRoot: string): boolean {
  return (
    existsSync(join(projectRoot, 'tailwind.config.js')) ||
    existsSync(join(projectRoot, 'tailwind.config.ts'))
  );
}

function detectCssFrameworks(projectRoot: string, deps: Record<string, string>): CssFramework[] {
  const frameworks: CssFramework[] = [];
  if (hasAnyDep(deps, ['tailwindcss']) || hasTailwindConfig(projectRoot)) {
    frameworks.push('tailwind');
  }
  if (hasAnyDep(deps, ['less', 'less-loader'])) frameworks.push('less');
  if (hasAnyDep(deps, ['sass', 'node-sass', 'sass-loader'])) frameworks.push('sass');
  if (hasAnyDep(deps, ['styled-components'])) frameworks.push('styled-components');
  if (hasAnyDep(deps, ['@emotion/react', '@emotion/styled'])) frameworks.push('emotion');
  // css-modules detection is heuristic (Umi/Next default); skip unless we see *.module.* in src
  return frameworks;
}

function detectLegacySignals(projectRoot: string, deps: Record<string, string>): string[] {
  const signals: string[] = [];
  collectPackageLegacySignals(deps, signals);
  collectSourceFileLegacySignals(projectRoot, signals);
  return signals;
}

const SOURCE_SAMPLE_LIMIT = 80;
const INLINE_STYLE_DOMINANT_THRESHOLD = 50;

function collectSourceFileLegacySignals(projectRoot: string, signals: string[]): void {
  const srcRoot = join(projectRoot, 'src');
  if (!existsSync(srcRoot)) return;
  const sample = sampleSourceFiles(srcRoot, SOURCE_SAMPLE_LIMIT);
  const { classComponentHits, inlineStyleHits } = scanSampleForLegacyMarkers(sample);
  if (classComponentHits >= 1)
    signals.push(
      `React class components detected (${classComponentHits}+ files) — keep class style for existing modules, use function components + hooks for new code`
    );
  if (inlineStyleHits >= INLINE_STYLE_DOMINANT_THRESHOLD)
    signals.push(
      `Inline styles dominant (${inlineStyleHits}+ occurrences) — match existing styling for new code in same modules`
    );
}

function sampleSourceFiles(root: string, limit: number): string[] {
  const out: string[] = [];
  const queue: string[] = [root];
  while (out.length < limit) {
    const dir = queue.shift();
    if (dir === undefined) break;
    const entries = readDirOrEmpty(dir);
    for (const entry of entries) {
      if (isIgnoredEntry(entry)) continue;
      const full = join(dir, entry);
      const s = statOrNull(full);
      if (s === null || s === undefined) continue;
      if (s.isDirectory()) {
        queue.push(full);
      } else if (isJsxFile(entry)) {
        out.push(full);
        if (out.length >= limit) break;
      }
    }
  }
  return out;
}

export function detectProjectContext(projectRoot: string): ProjectContext {
  const rootPackage = readPackageJson(projectRoot);
  const contextPackage = resolveContextPackageDir(projectRoot, rootPackage.deps);
  const { deps } = contextPackage.rel === '' ? rootPackage : readPackageJson(contextPackage.dir);
  const { tool, path } = detectBuildTool(contextPackage.dir);
  const componentLibrary = detectComponentLibrary(contextPackage.dir, deps);
  const cssFrameworks = detectCssFrameworks(contextPackage.dir, deps);
  return {
    hasPackageJson: rootPackage.exists,
    ...(contextPackage.rel !== '' ? { packageDir: contextPackage.rel } : {}),
    buildTool: tool,
    ...(path !== undefined ? { buildConfigPath: path } : {}),
    componentLibrary,
    cssFrameworks,
    cssConflicts: detectCssConflicts(componentLibrary, cssFrameworks),
    stateManagement: detectStateManagement(deps),
    routing: detectRouting(deps),
    dataFetching: detectDataFetching(deps),
    legacySignals: detectLegacySignals(contextPackage.dir, deps),
    notableDeps: notableDepsList(deps)
  };
}

const COMPONENT_LIBRARY_LABELS: Record<ComponentLibrary['name'], string> = {
  antd: 'Ant Design',
  'antd-pro': 'Ant Design + Ant Design Pro',
  mui: 'Material UI',
  'element-plus': 'Element Plus',
  'element-ui': 'Element UI',
  arco: 'Arco Design',
  tdesign: 'TDesign',
  semi: 'Semi Design',
  nextui: 'NextUI',
  chakra: 'Chakra UI',
  shadcn: 'shadcn / ui',
  vant: 'Vant (mobile)',
  none: 'no component library detected'
};

export function componentLibraryLabel(lib: ComponentLibrary): string {
  const base = COMPONENT_LIBRARY_LABELS[lib.name];
  return lib.majorVersion !== undefined ? `${base} v${lib.majorVersion}` : base;
}
