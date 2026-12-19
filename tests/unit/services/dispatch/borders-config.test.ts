// tests/unit/services/dispatch/borders-config.test.ts
//
// Border configuration resolution and the existing configuration surfaces:
// `.peaks/preferences.json` budget keys, `.peaks/role-registry.json` tool
// faces, and the fixed failure exit reference.
//
// Dimensions covered: behavior, integration (real files in a tmp workspace).
// Omitted: render (structured data), a11y (no user-visible text).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  resolveBordersDeclaration,
  resolveDefaultStopGate
} from '../../../../src/services/dispatch/borders-config.js';
import {
  DEFAULT_ROLE_TOOL_FACES,
  DEFAULT_UNKNOWN_ROLE_TOOL_FACE,
  EMPTY_ROLE_REGISTRY,
  grantPermission,
  normalizeToolName,
  readRoleRegistry,
  resolveRoleToolFace,
  roleHasPermission,
  upsertRole,
  writeRoleRegistry,
  type RoleRegistry
} from '../../../../src/services/role/role-registry.js';
import {
  loadPreferences,
  preferencesPath,
  savePreferences
} from '../../../../src/services/preferences/preferences-service.js';
import type { ProjectPreferences } from '../../../../src/services/preferences/preferences-types.js';
import {
  DEFAULT_SUBTASK_MAX_COST_USD,
  DEFAULT_SUBTASK_MAX_STEPS,
  FAILURE_EXIT_REF
} from '../../../../src/services/dispatch/borders-types.js';

declareDimensions(
  'tests/unit/services/dispatch/borders-config.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'resolution returns structured data, not text surfaces' },
    { dim: 'a11y', reason: 'no user-visible text or exit code' }
  ]
);

const getWs = withTmpWorkspacePerTest('peaks-borders-config-');

function writePrefs(projectRoot: string, raw: string): void {
  mkdirSync(join(projectRoot, '.peaks'), { recursive: true });
  writeFileSync(join(projectRoot, '.peaks', 'preferences.json'), raw, 'utf8');
}

function resolveFor(projectRoot: string, role = 'rd', requestId = 'rid-border') {
  return resolveBordersDeclaration({ projectRoot, role, requestId, sessionId: 'sid-border' });
}

function saveRaw(projectRoot: string, overrides: Record<string, unknown>): void {
  savePreferences(projectRoot, overrides as unknown as Partial<ProjectPreferences>);
}

describe('Scenario: behavior — declaration defaults without config files', () => {
  it('when no config files exist, should resolve finite defaults and a bounded tool face', () => {
    // given: a fresh project with neither preferences nor role registry
    // when:  the declaration is resolved for rd
    // then:  all four borders plus failure exit are present and bounded
    const ws = getWs();
    const { declaration, warnings } = resolveFor(ws.path);
    expect(warnings).toEqual([]);
    expect(declaration.version).toBe(1);
    expect(declaration.stepBudget.maxSteps).toBe(DEFAULT_SUBTASK_MAX_STEPS);
    expect(declaration.costBudget.maxCostUsd).toBe(DEFAULT_SUBTASK_MAX_COST_USD);
    expect(declaration.toolFace).toEqual({
      role: 'rd',
      allowedTools: ['read', 'write', 'edit', 'shell', 'search'],
      source: 'default'
    });
    expect(declaration.stopAssertion).toEqual({
      gate: 'prd:handed-off',
      ref: 'request:rid-border'
    });
    expect(declaration.failureExit).toEqual(FAILURE_EXIT_REF);
    expect(declaration.failureExit.maxRepairCycles).toBe(3);
    expect(declaration.failureExit.blockCommand).toBe('peaks job block');
  });

  it('when stop gates are resolved per role, should reuse the existing request gates', () => {
    // given: the known dispatch role families
    // when:  each role default stop gate is resolved
    // then:  qa writer, qa verdict and default prd gates map deterministically
    expect(resolveDefaultStopGate('qa-test-cases-writer')).toBe('qa:running');
    for (const qa of ['qa', 'qa-business', 'qa-business-api', 'qa-perf', 'qa-security']) {
      expect(resolveDefaultStopGate(qa)).toBe('qa:verdict-issued');
    }
    for (const other of ['rd', 'prd', 'ui', 'sc', 'txt', 'code-reviewer', 'mystery-role']) {
      expect(resolveDefaultStopGate(other)).toBe('prd:handed-off');
    }
  });
});

describe('Scenario: integration — preferences budget keys', () => {
  it('when a legacy preferences file has no budget keys, should keep defaults and old keys', () => {
    // given: a legacy 2.0.0 preferences file with existing keys only
    // when:  it is loaded, saved and resolved
    // then:  old keys survive, schema stays 2.0.0 and the caps stay default
    const ws = getWs();
    writePrefs(
      ws.path,
      JSON.stringify({ schema_version: '2.0.0', economyMode: false, swarmMode: true }) + '\n'
    );
    const loaded = loadPreferences(ws.path);
    expect(loaded.schema_version).toBe('2.0.0');
    expect(loaded.economyMode).toBe(false);
    expect(loaded.subtaskMaxSteps).toBe(DEFAULT_SUBTASK_MAX_STEPS);
    expect(loaded.subtaskMaxCostUsd).toBe(DEFAULT_SUBTASK_MAX_COST_USD);
    expect(resolveFor(ws.path).warnings).toEqual([]);
    savePreferences(ws.path, { autoCompactProfile: 'eager' });
    const onDisk = JSON.parse(readFileSync(preferencesPath(ws.path), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(onDisk.economyMode).toBe(false);
    expect(onDisk.schema_version).toBe('2.0.0');
    expect(onDisk.subtaskMaxSteps).toBe(DEFAULT_SUBTASK_MAX_STEPS);
    const leftovers = readdirSync(join(ws.path, '.peaks')).filter((name) => name.includes('.tmp-'));
    expect(leftovers).toEqual([]);
  });

  it('when valid budget overrides exist, should resolve them into the declaration', () => {
    // given: a preferences file overriding both budget keys
    // when:  the declaration is resolved
    // then:  it carries the override values rather than the defaults
    const ws = getWs();
    writePrefs(
      ws.path,
      JSON.stringify({
        schema_version: '2.0.0',
        subtaskMaxSteps: 30,
        subtaskMaxCostUsd: 0
      }) + '\n'
    );
    const { declaration, warnings } = resolveFor(ws.path);
    expect(warnings).toEqual([]);
    expect(declaration.stepBudget.maxSteps).toBe(30);
    expect(declaration.costBudget.maxCostUsd).toBe(0);
  });

  it('when on-disk budget values are invalid, should fall back to defaults with a warning', () => {
    // given: preferences files carrying each invalid value class
    // when:  each declaration is resolved
    // then:  each falls back to the finite default and names the invalid key
    const ws = getWs();
    const cases: Array<[string, string, string]> = [
      ['{"schema_version":"2.0.0","subtaskMaxSteps":-1}', 'subtaskMaxSteps', '24'],
      ['{"schema_version":"2.0.0","subtaskMaxSteps":0}', 'subtaskMaxSteps', '24'],
      ['{"schema_version":"2.0.0","subtaskMaxSteps":1e999}', 'subtaskMaxSteps', '24'],
      ['{"schema_version":"2.0.0","subtaskMaxSteps":"x"}', 'subtaskMaxSteps', '24'],
      ['{"schema_version":"2.0.0","subtaskMaxSteps":null}', 'subtaskMaxSteps', '24'],
      ['{"schema_version":"2.0.0","subtaskMaxCostUsd":-1}', 'subtaskMaxCostUsd', '5'],
      ['{"schema_version":"2.0.0","subtaskMaxCostUsd":"x"}', 'subtaskMaxCostUsd', '5']
    ];
    for (const [raw, key, fallback] of cases) {
      writePrefs(ws.path, raw + '\n');
      const { declaration, warnings } = resolveFor(ws.path);
      expect(declaration.stepBudget.maxSteps).toBe(DEFAULT_SUBTASK_MAX_STEPS);
      expect(declaration.costBudget.maxCostUsd).toBe(DEFAULT_SUBTASK_MAX_COST_USD);
      expect(warnings.join('\n')).toContain(`BORDERS_CONFIG_INVALID: ${key}=`);
      expect(warnings.join('\n')).toContain(`using default ${fallback}`);
    }
  });

  it('when the preferences file is corrupt, should fall back to defaults with a warning', () => {
    // given: malformed JSON and a wrong schema version on disk
    // when:  the declaration is resolved
    // then:  defaults apply and a warning explains the fallback
    const ws = getWs();
    writePrefs(ws.path, '{not-json');
    const corrupt = resolveFor(ws.path);
    expect(corrupt.declaration.stepBudget.maxSteps).toBe(DEFAULT_SUBTASK_MAX_STEPS);
    expect(corrupt.warnings.join('\n')).toContain('BORDERS_CONFIG_INVALID');
    writePrefs(ws.path, JSON.stringify({ schema_version: '1.0.0', subtaskMaxSteps: 99 }));
    const mismatch = resolveFor(ws.path);
    expect(mismatch.declaration.stepBudget.maxSteps).toBe(DEFAULT_SUBTASK_MAX_STEPS);
    expect(mismatch.warnings.join('\n')).toContain('BORDERS_CONFIG_INVALID');
  });

  it('when invalid budget values are saved, should reject with PREFERENCES_VALUE_INVALID', () => {
    // given: a project with no preferences file yet
    // when:  each invalid step or cost value is saved
    // then:  the save throws and no preferences file is created
    const ws = getWs();
    const invalid: Array<[string, unknown]> = [
      ['subtaskMaxSteps', -1],
      ['subtaskMaxSteps', 0],
      ['subtaskMaxSteps', 1.5],
      ['subtaskMaxSteps', Number.NaN],
      ['subtaskMaxSteps', '30'],
      ['subtaskMaxCostUsd', -0.1],
      ['subtaskMaxCostUsd', Number.POSITIVE_INFINITY],
      ['subtaskMaxCostUsd', '5']
    ];
    for (const [key, value] of invalid) {
      expect(() => saveRaw(ws.path, { [key]: value })).toThrow(/PREFERENCES_VALUE_INVALID/);
    }
    expect(readdirSync(ws.path).includes('.peaks')).toBe(false);
  });
});

describe('Scenario: integration — role registry tool faces', () => {
  it('when the registry is missing, should give every role a bounded default face', () => {
    // given: a project without a role registry
    // when:  the default and unknown faces are resolved
    // then:  all are non-empty, deterministic, and never include web/task/skill
    const ws = getWs();
    expect(readRoleRegistry(ws.path)).toEqual(EMPTY_ROLE_REGISTRY);
    const roles = [
      'rd',
      'qa',
      'prd',
      'ui',
      'sc',
      'txt',
      'code-reviewer',
      'security-reviewer',
      'karpathy-reviewer',
      'qa-test-cases-writer',
      'perf-baseline-reviewer',
      'qa-business-custom',
      'mystery-role'
    ];
    for (const role of roles) {
      const first = resolveRoleToolFace(ws.path, role);
      const second = resolveRoleToolFace(ws.path, role);
      expect(first).toEqual(second);
      expect(first.source).toBe('default');
      expect(first.allowedTools.length).toBeGreaterThan(0);
      expect(first.allowedTools).not.toContain('web');
      expect(first.allowedTools).not.toContain('task');
      expect(first.allowedTools).not.toContain('skill');
      expect(first.allowedTools.length).toBeLessThan(8);
    }
    expect(resolveRoleToolFace(ws.path, 'mystery-role').allowedTools).toEqual(
      DEFAULT_UNKNOWN_ROLE_TOOL_FACE
    );
    expect(Object.keys(DEFAULT_ROLE_TOOL_FACES)).toContain('rd');
  });

  it('when the registry declares a toolFace, should override the default face', () => {
    // given: a registry with rd restricted to read, an empty face role and a malformed one
    // when:  each role face is resolved
    // then:  valid declarations win, empty denies all and malformed falls back to default
    const ws = getWs();
    const registry: RoleRegistry = {
      version: 1,
      roles: [
        { name: 'rd', description: '', permissions: [], toolFace: ['Read'] },
        { name: 'qa', description: '', permissions: [], toolFace: [] },
        { name: 'prd', description: '', permissions: [], toolFace: 'read' as never }
      ]
    };
    writeRoleRegistry(ws.path, registry);
    const rd = resolveRoleToolFace(ws.path, 'rd');
    expect(rd.source).toBe('role-registry');
    expect(rd.allowedTools).toEqual(['read']);
    const qa = resolveRoleToolFace(ws.path, 'qa');
    expect(qa.source).toBe('role-registry');
    expect(qa.allowedTools).toEqual([]);
    const prd = resolveRoleToolFace(ws.path, 'prd');
    expect(prd.source).toBe('default');
    expect(prd.allowedTools).toEqual(['read', 'write', 'edit', 'search']);
    const declaration = resolveFor(ws.path, 'rd');
    expect(declaration.declaration.toolFace).toEqual({
      role: 'rd',
      allowedTools: ['read'],
      source: 'role-registry'
    });
  });

  it('when role APIs run, should keep old permission semantics and preserve toolFace', () => {
    // given: an empty registry and a role carrying a tool face
    // when:  upsert and grant operations run
    // then:  permission checks keep their semantics and toolFace survives
    const registry = upsertRole(EMPTY_ROLE_REGISTRY, {
      name: 'rd',
      description: 'd',
      permissions: ['rd.implement'],
      toolFace: ['read']
    });
    expect(roleHasPermission(registry, 'rd', 'rd.implement')).toBe(true);
    expect(roleHasPermission(registry, 'rd', 'qa.accept')).toBe(false);
    const granted = grantPermission(registry, 'rd', 'qa.accept');
    expect(roleHasPermission(granted, 'rd', 'qa.accept')).toBe(true);
    expect(granted.roles.find((r) => r.name === 'rd')?.toolFace).toEqual(['read']);
    expect(grantPermission(granted, 'missing', 'x')).toBe(granted);
  });

  it('when tool names are normalized, should map vendor spellings to canonical tokens', () => {
    // given: vendor spellings and an unknown custom name
    // when:  each is normalized
    // then:  known aliases map canonically and unknown names lowercase verbatim
    expect(normalizeToolName('Read')).toBe('read');
    expect(normalizeToolName('write_file')).toBe('write');
    expect(normalizeToolName('MultiEdit')).toBe('edit');
    expect(normalizeToolName('Bash')).toBe('shell');
    expect(normalizeToolName('Grep')).toBe('search');
    expect(normalizeToolName('WebFetch')).toBe('web');
    expect(normalizeToolName('Agent')).toBe('task');
    expect(normalizeToolName('Skill')).toBe('skill');
    expect(normalizeToolName(' Custom-Tool ')).toBe('custom-tool');
  });
});
