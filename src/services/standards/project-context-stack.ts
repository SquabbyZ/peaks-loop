/**
 * Resolve which package directory the UI-stack detector should read.
 *
 * A multi-language repository keeps its front-end manifest in a subdirectory
 * (`web/package.json`, a micro-frontend host, pnpm members) while the root may
 * hold a backend manifest or no manifest at all. The shared stack discovery
 * names those areas; this module picks the one whose UI dependencies describe
 * the project's real component library.
 */
import { join } from 'node:path';
import { discoverProjectStack, type ProjectStack } from 'peaks-loop-mut';

const EMPTY_STACK: ProjectStack = {
  areas: [],
  languages: [],
  frameworks: [],
  packageManagers: [],
  microFrontend: null,
  hasRootPackageJson: false,
  hasSources: false,
  sourceFileCount: 0
};

const FRONTEND_FRAMEWORKS: ReadonlySet<string> = new Set([
  'react',
  'react-native',
  'vue',
  'angular',
  'nuxt'
]);

const FRONTEND_DEP_KEYS: ReadonlySet<string> = new Set([
  'react',
  'react-dom',
  'next',
  'react-native',
  'expo',
  'vue',
  'nuxt',
  '@angular/core',
  'antd',
  '@ant-design/pro-components',
  '@mui/material',
  'element-plus',
  'element-ui',
  '@arco-design/web-react',
  'tdesign-react',
  'tdesign-vue-next',
  '@douyinfe/semi-ui',
  '@nextui-org/react',
  '@chakra-ui/react',
  'vant',
  'tailwindcss',
  '@umijs/max'
]);

export interface ContextPackageDir {
  readonly dir: string;
  /** Relative to the project root; '' when the root package is used. */
  readonly rel: string;
}

function safeStack(projectRoot: string): ProjectStack {
  try {
    return discoverProjectStack({ projectRoot });
  } catch {
    return EMPTY_STACK;
  }
}

function rootHasFrontendDeps(deps: Record<string, string>): boolean {
  return Object.keys(deps).some((name) => FRONTEND_DEP_KEYS.has(name));
}

function frontendNodeArea(stack: ProjectStack): string | null {
  const area = stack.areas.find(
    (candidate) =>
      candidate.ecosystem === 'node' &&
      candidate.frameworks.some((name) => FRONTEND_FRAMEWORKS.has(name))
  );
  return area === undefined || area.path === '' ? null : area.path;
}

/** The package directory whose manifest describes the UI stack. */
export function resolveContextPackageDir(
  projectRoot: string,
  rootDeps: Record<string, string>
): ContextPackageDir {
  if (rootHasFrontendDeps(rootDeps)) return { dir: projectRoot, rel: '' };
  const stack = safeStack(projectRoot);
  const mainApp = stack.microFrontend?.mainApp ?? null;
  if (mainApp !== null && mainApp.length > 0) {
    return { dir: join(projectRoot, mainApp), rel: mainApp };
  }
  const areaPath = frontendNodeArea(stack);
  if (areaPath !== null) return { dir: join(projectRoot, ...areaPath.split('/')), rel: areaPath };
  return { dir: projectRoot, rel: '' };
}
