/**
 * The tool registry: which tools exist, which are required, how a wrapper
 * reaches each one, and the remediation line a blocked doctor row prints.
 *
 * Versions are pinned to the versions in package.json. A remediation asks the
 * person for consent; nothing here installs anything.
 */

import type { QualityToolDefinition, QualityToolId, ToolAdapterId } from './quality-tool-types.js';

export const CONSENT =
  'needs explicit human consent — the LLM installs only after the person agrees';

/** The four required tools the doctor must find before it is READY. */
const REQUIRED_TOOLS: readonly QualityToolDefinition[] = [
  {
    id: 'lighthouse',
    label: 'Lighthouse + Chrome',
    kind: 'required',
    external: false,
    packageName: 'lighthouse',
    installPackage: 'lighthouse',
    installVersion: '13.8.0',
    remediation: `Lighthouse is missing; ${CONSENT}: pnpm add -w -E lighthouse@13.8.0`
  },
  {
    id: 'autocannon',
    label: 'autocannon',
    kind: 'required',
    external: false,
    packageName: 'autocannon',
    installPackage: 'autocannon',
    installVersion: '9.0.0',
    remediation: `autocannon is missing; ${CONSENT}: pnpm add -w -E autocannon@9.0.0`
  },
  {
    id: 'e2e',
    label: 'e2e agentic runner',
    kind: 'required',
    external: true,
    packageName: 'e2e',
    bin: 'dist/cli/bin.js',
    installPackage: 'e2e',
    installVersion: '0.26.1',
    remediation: `e2e is missing; ${CONSENT}: pnpm add -w -E e2e@0.26.1. Model calls stay opt-in`
  },
  {
    id: 'midscene',
    label: 'Midscene UI runner',
    kind: 'required',
    external: true,
    packageName: '@midscene/test',
    bin: 'bin/midscene-test',
    installPackage: '@midscene/test',
    installVersion: '1.19.2',
    remediation: `Midscene is missing; ${CONSENT}: pnpm add -w -E @midscene/test@1.19.2. AI calls stay opt-in`
  }
];

/**
 * Optional tools: a missing one never blocks the doctor. Hoppscotch is
 * optional at install time because its native `isolated-vm` dependency has no
 * darwin-x64 prebuild, so a global install must not need a C++ compiler.
 */
const OPTIONAL_TOOLS: readonly QualityToolDefinition[] = [
  {
    id: 'hoppscotch',
    label: 'Hoppscotch CLI',
    kind: 'optional',
    external: false,
    packageName: '@hoppscotch/cli',
    bin: 'bin/hopp.js',
    installPackage: '@hoppscotch/cli',
    installVersion: '0.31.4',
    remediation: `Hoppscotch CLI is an optional add-on and is not installed; ${CONSENT}: pnpm add -w -E @hoppscotch/cli@0.31.4. It is installed on demand and needs Xcode/CLT only when it is compiled from source`
  },
  {
    id: 'clipy',
    label: 'Clipy CLI (screen recordings)',
    kind: 'optional',
    external: true,
    packageName: '@clipy/cli',
    bin: 'dist/index.js',
    installPackage: '@clipy/cli',
    installVersion: '0.24.0',
    remediation: `Clipy CLI is an optional screen-evidence add-on and is not installed; ${CONSENT}: pnpm add -w -E @clipy/cli@0.24.0 (Node >= 18). Local mode needs no account; cloud library commands need a Clipy key`
  },
  {
    id: 'jmeter',
    label: 'Apache JMeter',
    kind: 'optional',
    external: false,
    command: ['jmeter', '--version'],
    remediation: 'Optional; install JMeter separately only when a project asks for a JMeter plan'
  },
  {
    id: 'locust',
    label: 'locust',
    kind: 'optional',
    external: false,
    command: ['locust', '--version'],
    remediation:
      'Optional; install locust in the project environment only when a load plan asks for it'
  }
];

/** External-service recipes: printed, never probed, never required. */
const RECIPES: readonly QualityToolDefinition[] = [
  {
    id: 'testsprite',
    label: 'TestSprite cloud recipe',
    kind: 'recipe',
    external: true,
    remediation:
      'Supplemental external service; run only on explicit human consent, never by default'
  },
  {
    id: 'moli',
    label: 'Moli recipe',
    kind: 'recipe',
    external: true,
    remediation:
      'Supplemental external service; run only on explicit human consent, never by default'
  }
];

export const QUALITY_TOOL_DEFINITIONS: readonly QualityToolDefinition[] = [
  ...REQUIRED_TOOLS,
  ...OPTIONAL_TOOLS,
  ...RECIPES
];

export function toolDefinition(id: QualityToolId): QualityToolDefinition {
  const found = QUALITY_TOOL_DEFINITIONS.find((tool) => tool.id === id);
  if (found === undefined) throw new Error(`Unknown quality tool: ${id}`);
  return found;
}

export type ToolAdapterDefinition = {
  readonly id: ToolAdapterId;
  readonly label: string;
  readonly external: boolean;
  readonly timeoutMs: number;
  readonly allowedOptions: readonly string[];
  readonly requiredOptions: readonly string[];
};

/** The four wrappers and the narrow option set each one accepts. */
export const TOOL_ADAPTER_DEFINITIONS: Readonly<Record<ToolAdapterId, ToolAdapterDefinition>> = {
  hoppscotch: {
    id: 'hoppscotch',
    label: 'Hoppscotch API collection',
    external: false,
    timeoutMs: 300000,
    allowedOptions: ['collection', 'env', 'junit', 'delayMs', 'iterations'],
    requiredOptions: ['collection']
  },
  e2e: {
    id: 'e2e',
    label: 'e2e agentic runner',
    external: true,
    timeoutMs: 600000,
    allowedOptions: ['files', 'config', 'grep', 'tag', 'headed'],
    requiredOptions: []
  },
  midscene: {
    id: 'midscene',
    label: 'Midscene UI runner',
    external: true,
    timeoutMs: 600000,
    allowedOptions: ['input', 'config', 'resultDir', 'reporter'],
    requiredOptions: ['input']
  },
  clipy: {
    id: 'clipy',
    label: 'Clipy screen-recording evidence',
    external: true,
    timeoutMs: 300000,
    allowedOptions: [
      'screenAction',
      'recording',
      'query',
      'url',
      'marksOnly',
      'errorsOnly',
      'consoleLogs',
      'networkOnly',
      'httpStatus',
      'interactionTypes',
      'plan',
      'noUpload',
      'limit',
      'bundlePath'
    ],
    requiredOptions: ['screenAction']
  }
};
