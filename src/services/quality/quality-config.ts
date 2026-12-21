/**
 * The quality lane's project config.
 *
 * The project's quality config file (the .peaks/quality/config.json file at the
 * project root) declares the inputs the deterministic checks are allowed to read.
 * Missing fields take documented defaults; a malformed file is a refusal, never
 * a silent fallback to defaults, because "the config was unreadable" and "the
 * config said nothing" must not produce the same verdict.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  QualityInputError,
  type QualityConfig,
  type QualityStyleConfig,
  type QualityWaiver
} from './quality-types.js';
import type { QualityTestCaseConfig } from './quality-testcase-types.js';
import {
  DEFAULT_API_LATENCY,
  DEFAULT_CONTRACT,
  DEFAULT_WEB_PERF,
  parseApiLatency,
  parseContract,
  parseWebPerf
} from './quality-measurement-config.js';
import { DEFAULT_DESIGN, parseDesign } from './quality-design-config.js';
import { DEFAULT_E2E, parseE2e } from './quality-e2e-config.js';
import { DEFAULT_AI_EVAL, parseAiEval } from './quality-ai-eval-config.js';
import { DEFAULT_LOAD, parseLoad } from './quality-load-config.js';
import { DEFAULT_SIDE_EFFECTS, parseSideEffects } from './quality-side-effects-config.js';
import { DEFAULT_CLI, parseCli } from './quality-cli-config.js';

export const QUALITY_CONFIG_REL = '.peaks/quality/config.json';
export const QUALITY_SCOPE_REL = '.peaks/quality/release-scope.json';
export const QUALITY_BUILD_MANIFEST_REL = '.peaks/quality/build-manifest.json';
export const QUALITY_STYLE_ALLOWLIST_REL = '.peaks/quality/style-allowlist.json';

const DEFAULT_STYLE: QualityStyleConfig = {
  componentDirs: [],
  styleDirs: [],
  pageStyleDirs: [],
  includePageStyles: false,
  tokenFiles: [],
  allowlistPath: QUALITY_STYLE_ALLOWLIST_REL
};

const DEFAULT_TEST_CASES: QualityTestCaseConfig = {
  threshold: 85,
  requireMutEvidence: false,
  mutReportPath: 'mut/mut-report.json',
  thresholdConfirmedBy: null,
  thresholdConfirmedAt: null
};

const DEFAULTS: QualityConfig = {
  version: 1,
  scopePath: QUALITY_SCOPE_REL,
  buildManifestPath: QUALITY_BUILD_MANIFEST_REL,
  baseManifestPath: null,
  requirementsPath: null,
  bugsPath: null,
  previewUrl: null,
  previewManifestPath: '/__quality/routes',
  requiredChecks: ['routes'],
  freshnessHours: 24,
  maxTicketAgeHours: 0,
  waivers: [],
  style: DEFAULT_STYLE,
  testCases: DEFAULT_TEST_CASES,
  apiLatency: DEFAULT_API_LATENCY,
  webPerf: DEFAULT_WEB_PERF,
  contract: DEFAULT_CONTRACT,
  design: DEFAULT_DESIGN,
  load: DEFAULT_LOAD,
  e2e: DEFAULT_E2E,
  aiEval: DEFAULT_AI_EVAL,
  sideEffects: DEFAULT_SIDE_EFFECTS,
  cli: DEFAULT_CLI
};

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function asStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const strings = value.filter((entry): entry is string => typeof entry === 'string');
  return strings.length === value.length ? strings : null;
}

function asPositiveNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function parseWaivers(value: unknown): QualityWaiver[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', 'config.waivers must be an array');
  }
  return value.map((raw, index) => {
    const entry = (raw ?? {}) as Record<string, unknown>;
    const waiver: QualityWaiver = {
      checkId: asString(entry['checkId']) ?? '',
      owner: asString(entry['owner']) ?? '',
      reason: asString(entry['reason']) ?? '',
      approvedBy: asString(entry['approvedBy']) ?? '',
      approvedAt: asString(entry['approvedAt']) ?? '',
      expiresAt: asString(entry['expiresAt']) ?? ''
    };
    if (Object.values(waiver).some((field) => field.length === 0)) {
      throw new QualityInputError(
        'QUALITY_CONFIG_CORRUPT',
        `config.waivers[${index}] must carry checkId, owner, reason, approvedBy, approvedAt and expiresAt`
      );
    }
    return waiver;
  });
}

function stringArrayField(value: unknown, name: string): string[] {
  if (value === undefined) return [];
  const parsed = asStringArray(value);
  if (parsed === null) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', `config.${name} must be a string array`);
  }
  return parsed;
}

function parseStyle(value: unknown): QualityStyleConfig {
  if (value === undefined) return DEFAULT_STYLE;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', 'config.style must be an object');
  }
  const root = value as Record<string, unknown>;
  return {
    componentDirs: stringArrayField(root['componentDirs'], 'style.componentDirs'),
    styleDirs: stringArrayField(root['styleDirs'], 'style.styleDirs'),
    pageStyleDirs: stringArrayField(root['pageStyleDirs'], 'style.pageStyleDirs'),
    includePageStyles: root['includePageStyles'] === true,
    tokenFiles: stringArrayField(root['tokenFiles'], 'style.tokenFiles'),
    allowlistPath: asString(root['allowlistPath']) ?? DEFAULT_STYLE.allowlistPath
  };
}

function parseThreshold(root: Record<string, unknown>): number {
  const threshold = root['threshold'];
  if (
    typeof threshold !== 'number' ||
    !Number.isFinite(threshold) ||
    threshold < 1 ||
    threshold > 100
  ) {
    throw new QualityInputError(
      'QUALITY_CONFIG_CORRUPT',
      'config.testCases.threshold must be a number between 1 and 100'
    );
  }
  return threshold;
}

function parseConfirmation(root: Record<string, unknown>): {
  readonly thresholdConfirmedBy: string | null;
  readonly thresholdConfirmedAt: string | null;
} {
  const raw = root['thresholdConfirmation'];
  const confirmation =
    raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    thresholdConfirmedBy:
      asString(root['thresholdConfirmedBy']) ?? asString(confirmation['confirmedBy']),
    thresholdConfirmedAt:
      asString(root['thresholdConfirmedAt']) ?? asString(confirmation['confirmedAt'])
  };
}

function parseTestCases(value: unknown): QualityTestCaseConfig {
  if (value === undefined) return DEFAULT_TEST_CASES;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', 'config.testCases must be an object');
  }
  const root = value as Record<string, unknown>;
  return {
    threshold: parseThreshold(root),
    requireMutEvidence: root['requireMutEvidence'] === true,
    mutReportPath: asString(root['mutReportPath']) ?? DEFAULT_TEST_CASES.mutReportPath,
    ...parseConfirmation(root)
  };
}

function parseConfig(raw: Record<string, unknown>): QualityConfig {
  const requiredChecks = asStringArray(raw['requiredChecks']) ?? [...DEFAULTS.requiredChecks];
  return {
    version: typeof raw['version'] === 'number' ? raw['version'] : DEFAULTS.version,
    scopePath: asString(raw['scopePath']) ?? DEFAULTS.scopePath,
    buildManifestPath: asString(raw['buildManifestPath']) ?? DEFAULTS.buildManifestPath,
    baseManifestPath: asString(raw['baseManifestPath']),
    requirementsPath: asString(raw['requirementsPath']),
    bugsPath: asString(raw['bugsPath']),
    previewUrl: asString(raw['previewUrl']),
    previewManifestPath: asString(raw['previewManifestPath']) ?? DEFAULTS.previewManifestPath,
    requiredChecks: requiredChecks.length > 0 ? requiredChecks : [...DEFAULTS.requiredChecks],
    freshnessHours: asPositiveNumber(raw['freshnessHours'], DEFAULTS.freshnessHours),
    maxTicketAgeHours:
      typeof raw['maxTicketAgeHours'] === 'number' && raw['maxTicketAgeHours'] >= 0
        ? raw['maxTicketAgeHours']
        : DEFAULTS.maxTicketAgeHours,
    waivers: parseWaivers(raw['waivers']),
    style: parseStyle(raw['style']),
    testCases: parseTestCases(raw['testCases']),
    apiLatency: parseApiLatency(raw['apiLatency']),
    webPerf: parseWebPerf(raw['webPerf']),
    contract: parseContract(raw['contract']),
    design: parseDesign(raw['design']),
    load: parseLoad(raw['load']),
    e2e: parseE2e(raw['e2e']),
    aiEval: parseAiEval(raw['aiEval']),
    sideEffects: parseSideEffects(raw['sideEffects']),
    cli: parseCli(raw['cli'])
  };
}

/** Resolve the config; a missing file yields the documented defaults. */
export function loadQualityConfig(projectRoot: string): QualityConfig {
  const file = join(projectRoot, QUALITY_CONFIG_REL);
  if (!existsSync(file)) return DEFAULTS;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new QualityInputError(
      'QUALITY_CONFIG_CORRUPT',
      `${QUALITY_CONFIG_REL} is not valid JSON: ${(error as Error).message}`
    );
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new QualityInputError(
      'QUALITY_CONFIG_CORRUPT',
      `${QUALITY_CONFIG_REL} must be an object`
    );
  }
  return parseConfig(parsed as Record<string, unknown>);
}

/** Absolute path for a config-declared project-relative path. */
export function projectPath(projectRoot: string, relativePath: string): string {
  return join(projectRoot, relativePath);
}
