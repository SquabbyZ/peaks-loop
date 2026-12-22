// tests/unit/services/quality/quality-config.test.ts
//
// The quality lane's project config loader: missing-file defaults, the full
// override shape, every coerced field, waiver/style/testCase validation and
// corrupt-config refusals from the real .peaks/quality/config.json file.
//
// Dimensions: behavior, integration, render, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  QUALITY_BUILD_MANIFEST_REL,
  QUALITY_CONFIG_REL,
  QUALITY_SCOPE_REL,
  QUALITY_STYLE_ALLOWLIST_REL,
  loadQualityConfig,
  projectPath
} from '../../../../src/services/quality/quality-config.js';
import { QualityInputError } from '../../../../src/services/quality/quality-types.js';

declareDimensions('tests/unit/services/quality/quality-config.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const ws = withTmpWorkspacePerTest('peaks-quality-config-');

function root(): string {
  return ws().path;
}

function configFile(): string {
  return join(root(), QUALITY_CONFIG_REL);
}

function writeConfig(value: unknown): void {
  const file = configFile();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function writeRaw(text: string): void {
  const file = configFile();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, 'utf8');
}

function load(value: unknown): ReturnType<typeof loadQualityConfig> {
  writeConfig(value);
  return loadQualityConfig(root());
}

function corrupt(fn: () => unknown): QualityInputError {
  try {
    fn();
  } catch (error) {
    if (error instanceof QualityInputError) return error;
    throw error;
  }
  throw new Error('expected QualityInputError');
}

function expectCorrupt(fn: () => unknown, pattern: RegExp): void {
  const error = corrupt(fn);
  expect(error.code).toBe('QUALITY_CONFIG_CORRUPT');
  expect(error.message).toMatch(pattern);
}

const WAIVER = {
  checkId: 'style',
  owner: 'team',
  reason: 'migration',
  approvedBy: 'lead',
  approvedAt: '2026-12-01',
  expiresAt: '2027-01-01'
};

describe('(behavior) documented defaults and coerced fields', () => {
  it('when the config file is missing, should return the documented defaults', () => {
    // given: a fresh workspace with no config file
    // when: loadQualityConfig runs
    // then: every block carries its documented default
    const loaded = loadQualityConfig(root());
    expect(loaded).toEqual({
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
      style: {
        componentDirs: [],
        styleDirs: [],
        pageStyleDirs: [],
        includePageStyles: false,
        tokenFiles: [],
        allowlistPath: QUALITY_STYLE_ALLOWLIST_REL
      },
      testCases: {
        threshold: 85,
        requireMutEvidence: false,
        mutReportPath: 'mut/mut-report.json',
        thresholdConfirmedBy: null,
        thresholdConfirmedAt: null
      },
      apiLatency: { endpoints: [], connections: 10, requests: 100 },
      webPerf: { budgets: null, runs: 3, preset: 'desktop', approvedHosts: [] },
      contract: {
        baselinePath: null,
        currentPath: null,
        baselineConfirmedBy: null,
        baselineConfirmedAt: null
      },
      design: {
        maxDiffPct: null,
        pixelThreshold: 0.1,
        grid: { columns: 8, rows: 4 },
        fit: 'none',
        viewport: { width: 1440, height: 900 },
        dpr: 1,
        device: 'desktop',
        noiseTolerancePct: 0.5,
        noiseDecision: 'not-run'
      },
      load: { endpoints: [], scenarios: [], distributed: false },
      e2e: { suites: [], allowLiveAi: false, baseUrlEnv: null },
      aiEval: { allowLive: false, recordDir: null, targets: [] },
      sideEffects: { probes: [] },
      cli: { command: [], timeoutMs: 30000, cases: [] }
    });
  });

  it('when a full config overrides every top-level field, should keep the values', () => {
    // given: a config with every documented top-level override and one waiver
    // when: loadQualityConfig parses it
    // then: fields are kept and delegated blocks keep their own values
    const loaded = load({
      version: 2,
      scopePath: 'scope.json',
      buildManifestPath: 'build.json',
      baseManifestPath: 'base.json',
      requirementsPath: 'req.json',
      bugsPath: 'bugs.json',
      previewUrl: 'http://localhost:3000',
      previewManifestPath: '/routes',
      requiredChecks: ['routes', 'cli'],
      freshnessHours: 1.5,
      maxTicketAgeHours: 12,
      waivers: [{ ...WAIVER, extra: 'ignored' }],
      style: {
        componentDirs: ['src'],
        styleDirs: ['styles'],
        pageStyleDirs: ['pages'],
        includePageStyles: true,
        tokenFiles: ['tokens.css'],
        allowlistPath: 'custom.json'
      },
      testCases: {
        threshold: 90,
        requireMutEvidence: true,
        mutReportPath: 'custom-mut.json',
        thresholdConfirmedBy: 'root',
        thresholdConfirmedAt: 'root-at',
        thresholdConfirmation: { confirmedBy: 'nested', confirmedAt: 'nested-at' }
      },
      apiLatency: { connections: 3 },
      webPerf: { preset: 'mobile' },
      contract: { baselinePath: 'base.yaml' },
      design: { fit: 'expected' },
      load: { distributed: true },
      e2e: { allowLiveAi: true },
      aiEval: { allowLive: true },
      sideEffects: { probes: [] },
      cli: { command: ['node'] }
    });
    expect(loaded).toMatchObject({
      version: 2,
      scopePath: 'scope.json',
      buildManifestPath: 'build.json',
      baseManifestPath: 'base.json',
      requirementsPath: 'req.json',
      bugsPath: 'bugs.json',
      previewUrl: 'http://localhost:3000',
      previewManifestPath: '/routes',
      requiredChecks: ['routes', 'cli'],
      freshnessHours: 1.5,
      maxTicketAgeHours: 12,
      style: {
        componentDirs: ['src'],
        styleDirs: ['styles'],
        pageStyleDirs: ['pages'],
        includePageStyles: true,
        tokenFiles: ['tokens.css'],
        allowlistPath: 'custom.json'
      },
      testCases: {
        threshold: 90,
        requireMutEvidence: true,
        mutReportPath: 'custom-mut.json',
        thresholdConfirmedBy: 'root',
        thresholdConfirmedAt: 'root-at'
      },
      apiLatency: { endpoints: [], connections: 3, requests: 100 },
      webPerf: { preset: 'mobile', runs: 3, budgets: null, approvedHosts: [] },
      contract: {
        baselinePath: 'base.yaml',
        currentPath: null,
        baselineConfirmedBy: null,
        baselineConfirmedAt: null
      },
      design: { fit: 'expected', maxDiffPct: null },
      load: { distributed: true, endpoints: [], scenarios: [] },
      e2e: { allowLiveAi: true, suites: [], baseUrlEnv: null },
      aiEval: { allowLive: true, recordDir: null, targets: [] },
      sideEffects: { probes: [] },
      cli: { command: ['node'], cases: [], timeoutMs: 30000 }
    });
    expect(loaded.waivers).toEqual([WAIVER]);
  });

  it('when fields have the wrong type or empty text, should fall back to defaults', () => {
    // given: a config with wrong-typed strings, numbers, arrays and empty required checks
    // when: loadQualityConfig parses it
    // then: each field falls back to its documented default
    const loaded = load({
      version: '2',
      scopePath: '',
      buildManifestPath: '',
      baseManifestPath: 5,
      requirementsPath: null,
      bugsPath: [],
      previewUrl: 9,
      previewManifestPath: '',
      requiredChecks: [],
      freshnessHours: 0,
      maxTicketAgeHours: -1
    });
    expect(loaded.version).toBe(1);
    expect(loaded.scopePath).toBe(QUALITY_SCOPE_REL);
    expect(loaded.buildManifestPath).toBe(QUALITY_BUILD_MANIFEST_REL);
    expect(loaded.baseManifestPath).toBeNull();
    expect(loaded.requirementsPath).toBeNull();
    expect(loaded.bugsPath).toBeNull();
    expect(loaded.previewUrl).toBeNull();
    expect(loaded.previewManifestPath).toBe('/__quality/routes');
    expect(loaded.requiredChecks).toEqual(['routes']);
    expect(loaded.freshnessHours).toBe(24);
    expect(loaded.maxTicketAgeHours).toBe(0);
  });

  it('when requiredChecks is mixed or non-array, should fall back to routes', () => {
    // given: mixed, non-array, negative freshness and zero version variants
    // when: loadQualityConfig parses each
    // then: malformed checks fall back and numeric version/freshness bounds are kept as coded
    expect(load({ requiredChecks: ['routes', 1] }).requiredChecks).toEqual(['routes']);
    expect(load({ requiredChecks: 'routes' }).requiredChecks).toEqual(['routes']);
    expect(load({ freshnessHours: -5, maxTicketAgeHours: '12' })).toMatchObject({
      freshnessHours: 24,
      maxTicketAgeHours: 0
    });
    expect(load({ version: 0 }).version).toBe(0);
  });

  it('when waivers are complete or invalid, should accept or refuse each entry by index', () => {
    // given: a non-array waiver list, a null entry and entries with missing or typed fields
    // when: loadQualityConfig parses each
    // then: complete entries pass and each invalid entry names its index
    expect(load({ waivers: [WAIVER] }).waivers).toEqual([WAIVER]);
    expectCorrupt(() => load({ waivers: 'x' }), /config\.waivers must be an array/);
    expectCorrupt(() => load({ waivers: [null] }), /config\.waivers\[0\] must carry/);
    expectCorrupt(
      () => load({ waivers: [{ ...WAIVER, reason: '' }] }),
      /config\.waivers\[0\] must carry/
    );
    expectCorrupt(
      () => load({ waivers: [{ ...WAIVER, checkId: 5 }] }),
      /config\.waivers\[0\] must carry/
    );
    expectCorrupt(
      () => load({ waivers: [WAIVER, { ...WAIVER, owner: '' }] }),
      /config\.waivers\[1\] must carry/
    );
  });

  it('when style dirs are malformed, should refuse with the field path', () => {
    // given: non-object style blocks and each string-array field with bad values
    // when: loadQualityConfig parses each
    // then: each refusal names the style block or the offending field
    for (const style of [null, [], 'x']) {
      expectCorrupt(() => load({ style }), /config\.style must be an object/);
    }
    const fields = ['componentDirs', 'styleDirs', 'pageStyleDirs', 'tokenFiles'];
    for (const field of fields) {
      for (const value of ['src', ['src', 1]]) {
        expectCorrupt(
          () => load({ style: { [field]: value } }),
          new RegExp(`config\\.style\\.${field} must be a string array`)
        );
      }
    }
  });

  it('when style booleans or allowlistPath are wrong-typed, should use defaults', () => {
    // given: truthy non-boolean includePageStyles and a non-string allowlistPath
    // when: loadQualityConfig parses each
    // then: only boolean true enables page styles and allowlistPath falls back
    expect(load({ style: { includePageStyles: 'true' } }).style.includePageStyles).toBe(false);
    expect(load({ style: { includePageStyles: 1 } }).style.includePageStyles).toBe(false);
    expect(load({ style: { includePageStyles: true } }).style.includePageStyles).toBe(true);
    expect(load({ style: { allowlistPath: '' } }).style.allowlistPath).toBe(
      QUALITY_STYLE_ALLOWLIST_REL
    );
    expect(load({ style: { allowlistPath: 5 } }).style.allowlistPath).toBe(
      QUALITY_STYLE_ALLOWLIST_REL
    );
  });

  it('when testCases thresholds or flags are valid or invalid, should enforce bounds and booleans', () => {
    // given: boundary thresholds, bad thresholds and non-boolean mut evidence flags
    // when: loadQualityConfig parses each
    // then: 1..100 is accepted and everything else is refused
    expect(load({ testCases: { threshold: 1 } }).testCases.threshold).toBe(1);
    expect(load({ testCases: { threshold: 100 } }).testCases.threshold).toBe(100);
    expect(
      load({ testCases: { threshold: 85, requireMutEvidence: 'true' } }).testCases
        .requireMutEvidence
    ).toBe(false);
    expect(
      load({ testCases: { threshold: 85, requireMutEvidence: true } }).testCases.requireMutEvidence
    ).toBe(true);
    expect(load({ testCases: { threshold: 85, mutReportPath: '' } }).testCases.mutReportPath).toBe(
      'mut/mut-report.json'
    );
    for (const testCases of [null, [], 'x']) {
      expectCorrupt(() => load({ testCases }), /config\.testCases must be an object/);
    }
    for (const threshold of [undefined, 0, 101, '85']) {
      expectCorrupt(
        () => load({ testCases: { threshold } }),
        /config\.testCases\.threshold must be a number between 1 and 100/
      );
    }
    writeRaw('{"testCases":{"threshold":1e999}}');
    expectCorrupt(
      () => loadQualityConfig(root()),
      /config\.testCases\.threshold must be a number between 1 and 100/
    );
  });

  it('when threshold confirmation is nested or empty, should resolve the right pair', () => {
    // given: nested confirmations, empty top-level values, and non-object confirmation blocks
    // when: loadQualityConfig parses each
    // then: top-level empty strings fall back to nested values and malformed blocks become nulls
    expect(
      load({
        testCases: {
          threshold: 85,
          thresholdConfirmation: { confirmedBy: 'nested', confirmedAt: 'nested-at' }
        }
      }).testCases
    ).toMatchObject({
      thresholdConfirmedBy: 'nested',
      thresholdConfirmedAt: 'nested-at'
    });
    expect(
      load({
        testCases: {
          threshold: 85,
          thresholdConfirmedBy: '',
          thresholdConfirmedAt: '',
          thresholdConfirmation: { confirmedBy: 'nested', confirmedAt: 'nested-at' }
        }
      }).testCases
    ).toMatchObject({
      thresholdConfirmedBy: 'nested',
      thresholdConfirmedAt: 'nested-at'
    });
    for (const thresholdConfirmation of [null, 'x', ['nested']]) {
      expect(load({ testCases: { threshold: 85, thresholdConfirmation } }).testCases).toMatchObject(
        { thresholdConfirmedBy: null, thresholdConfirmedAt: null }
      );
    }
  });

  it('when a delegated block is malformed, should surface its parser refusal', () => {
    // given: an apiLatency array and a design non-object
    // when: loadQualityConfig parses each
    // then: the delegated parser error is raised unchanged
    expectCorrupt(() => load({ apiLatency: [] }), /config\.apiLatency must be an object/);
    expectCorrupt(() => load({ design: null }), /config\.design must be an object/);
  });
});

describe('(integration) loadQualityConfig reads the real config path', () => {
  it('when the config file is not valid JSON, should refuse with the relative path and parse error', () => {
    // given: a config file containing malformed text
    // when: loadQualityConfig reads it
    // then: a corrupt-config error names the file and the JSON failure
    writeRaw('{ not json');
    const error = corrupt(() => loadQualityConfig(root()));
    expect(error.message).toContain(QUALITY_CONFIG_REL);
    expect(error.message).toContain('is not valid JSON');
  });

  it('when the JSON root is not an object, should refuse null, arrays and scalars', () => {
    // given: JSON files whose roots are null, an array, a string and a number
    // when: loadQualityConfig reads each
    // then: every root is refused as a non-object
    for (const raw of ['null', '[]', '"x"', '42']) {
      writeRaw(raw);
      expectCorrupt(() => loadQualityConfig(root()), /must be an object/);
    }
  });

  it('when projectPath joins a relative config path, should return the absolute join', () => {
    // given: a project root and a relative config path
    // when: projectPath resolves it
    // then: the result is the platform join under the root
    expect(projectPath('/tmp/app', QUALITY_CONFIG_REL)).toBe(join('/tmp/app', QUALITY_CONFIG_REL));
  });
});

describe('(render) parsed config shape', () => {
  it('when a config parses, should expose the documented top-level key set', () => {
    // given: a minimal config object
    // when: loadQualityConfig parses it
    // then: the returned object has exactly the documented top-level keys
    const loaded = load({});
    expect(Object.keys(loaded).sort()).toEqual([
      'aiEval',
      'apiLatency',
      'baseManifestPath',
      'bugsPath',
      'buildManifestPath',
      'cli',
      'contract',
      'design',
      'e2e',
      'freshnessHours',
      'load',
      'maxTicketAgeHours',
      'previewManifestPath',
      'previewUrl',
      'requiredChecks',
      'requirementsPath',
      'scopePath',
      'sideEffects',
      'style',
      'testCases',
      'version',
      'waivers',
      'webPerf'
    ]);
  });
});

describe('(a11y) corrupt-config errors are structured', () => {
  it('when a config is corrupt, should carry the code and readable message', () => {
    // given: a non-array waivers field
    // when: loadQualityConfig throws
    // then: the QualityInputError names the code and the offending field
    writeConfig({ waivers: 'x' });
    const error = corrupt(() => loadQualityConfig(root()));
    expect(error.name).toBe('QualityInputError');
    expect(error.code).toBe('QUALITY_CONFIG_CORRUPT');
    expect(error.message).toBe('config.waivers must be an array');
  });
});
