// tests/unit/services/doctor/doctor-service-index.test.ts
//
// Behaviour of the doctor dispatcher: context construction and probe fallbacks,
// plugin ordering with a live accumulatedChecks array, the default skill loader
// and its frontmatter parser, workspace-initialization detection and the
// default project-root walker. All filesystem work happens under os.tmpdir().
//
// Dimensions covered: behavior, integration.
// Omitted: render (returns a structured DoctorReport, no renderer) and a11y
// (check messages are structured data with no terminal/UI surface).

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';
import { schemasDir } from 'peaks-loop-shared/paths';
import {
  runDoctor,
  isWorkspaceInitializedAt
} from '../../../../src/services/doctor/doctor-service/index.js';
import type {
  DoctorCheck,
  DoctorContext,
  DoctorSkillPresence,
  DoctorSkillsResult
} from '../../../../src/services/doctor/doctor-service/types.js';

const control = vi.hoisted(() => ({
  plugins: [] as Array<{
    name: string;
    run: (context: unknown) => DoctorCheck[] | Promise<DoctorCheck[]>;
  }>,
  forceNoFsMarkers: false
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    existsSync: (target: Parameters<typeof actual.existsSync>[0]) =>
      control.forceNoFsMarkers ? false : actual.existsSync(target)
  };
});

vi.mock('../../../../src/services/doctor/doctor-service/plugin-registry.js', () => ({
  PLUGINS: control.plugins
}));

declareDimensions(
  'tests/unit/services/doctor/doctor-service-index.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'runDoctor returns a structured DoctorReport, no output renderer' },
    { dim: 'a11y', reason: 'check messages are data only with no terminal or UI surface' }
  ]
);

const roots: string[] = [];

function tempDir(): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'peaks-doctor-index-')));
  roots.push(root);
  return root;
}

function writeFile(filePath: string, body: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, body, 'utf8');
}

function writeSkill(root: string, relativeDir: string, body: string): void {
  writeFile(join(root, relativeDir, 'SKILL.md'), body);
}

function addCapturePlugin(sink: DoctorContext[]): void {
  control.plugins.push({
    name: 'capture',
    run: (context) => {
      sink.push(context as DoctorContext);
      return [];
    }
  });
}

const EMPTY_REGISTRY: DoctorSkillsResult = { skills: [], failures: [] };
const BASE_OPTIONS = {
  loadSkills: async (): Promise<DoctorSkillsResult> => EMPTY_REGISTRY,
  workspaceInitializedProbe: () => false,
  statusLineInstalledProbe: () => false
} as const;

afterEach(() => {
  control.plugins.length = 0;
  control.forceNoFsMarkers = false;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — context wiring, plugin ordering and probe fallbacks', () => {
  it('when runDoctor runs with injected options, should build the context and expose prior checks to later plugins', async () => {
    // given: two plugins, the second one observing what the first emitted
    // when: runDoctor resolves with explicit probes and a custom schema root
    // then: the context carries each resolved field and the report aggregates both checks
    const root = tempDir();
    const captured: DoctorContext[] = [];
    const seenPrior: string[][] = [];
    control.plugins.push({
      name: 'first',
      run: (context) => {
        const ctx = context as DoctorContext;
        captured.push(ctx);
        return [{ id: 'first:ok', ok: true, message: 'fine' }];
      }
    });
    control.plugins.push({
      name: 'second',
      run: (context) => {
        const ctx = context as DoctorContext;
        seenPrior.push(ctx.accumulatedChecks.map((check) => check.id));
        return [{ id: 'second:warn', ok: false, message: 'careful', severity: 'warning' }];
      }
    });
    let receivedBaseDir: string | undefined;
    const loadSkills = async (baseDir?: string): Promise<DoctorSkillsResult> => {
      receivedBaseDir = baseDir;
      return {
        skills: [{ name: 'alpha', directory: 'alpha', skillPath: join(root, 'alpha', 'SKILL.md') }],
        failures: []
      };
    };
    const presence: DoctorSkillPresence = {
      skill: 'peaks-code',
      setAt: '2026-12-22T00:00:00.000Z'
    };
    const resolver = (): string | null => root;
    const report = await runDoctor({
      skillsBaseDir: join(root, 'skills'),
      schemasBaseDir: join(root, 'schemas'),
      loadSkills,
      skillPresenceProbe: () => presence,
      workspaceInitializedProbe: () => true,
      statusLineInstalledProbe: () => true,
      platform: 'linux',
      l3ProjectRoot: join(root, 'l3'),
      projectRootResolver: resolver
    });
    expect(receivedBaseDir).toBe(join(root, 'skills'));
    expect(captured[0]).toMatchObject({
      registry: {
        skills: [{ name: 'alpha', directory: 'alpha', skillPath: join(root, 'alpha', 'SKILL.md') }],
        failures: []
      },
      schemaRoot: join(root, 'schemas'),
      presence,
      workspaceInitialized: true,
      statusLineInstalled: true,
      platform: 'linux',
      resolvedL3Root: join(root, 'l3')
    });
    expect(captured[0]?.skills).toBe(captured[0]?.registry.skills);
    expect(captured[0]?.projectRootResolver).toBe(resolver);
    expect(seenPrior).toEqual([['first:ok']]);
    expect(report.checks.map((check) => check.id)).toEqual(['first:ok', 'second:warn']);
    expect(report.summary).toEqual({ ok: true, passed: 1, failed: 0, warnings: 1 });
  });

  it('when optional probes throw or are omitted, should fall back to safe defaults', async () => {
    // given: throwing workspace and statusline probes, no presence probe, and a null root resolver
    // when: runDoctor runs without l3ProjectRoot, platform or schema overrides
    // then: safe defaults apply and the default session-id validator accepts only valid ids
    const captured: DoctorContext[] = [];
    addCapturePlugin(captured);
    const report = await runDoctor({
      loadSkills: async () => EMPTY_REGISTRY,
      projectRootResolver: () => null,
      skillPresenceProbe: () => {
        throw new Error('presence failed');
      },
      workspaceInitializedProbe: () => {
        throw new Error('workspace failed');
      },
      statusLineInstalledProbe: () => {
        throw new Error('statusline failed');
      }
    });
    const ctx = captured[0];
    expect(ctx?.presence).toBeNull();
    expect(ctx?.workspaceInitialized).toBe(false);
    expect(ctx?.statusLineInstalled).toBe(false);
    expect(ctx?.platform).toBe(process.platform);
    expect(ctx?.resolvedL3Root).toBe(process.cwd());
    expect(ctx?.schemaRoot).toBe(schemasDir);
    expect(ctx?.isValidSessionId('2026-12-22-session-abc123')).toBe(true);
    expect(ctx?.isValidSessionId('2026-13-22-session-abc123')).toBe(false);
    expect(ctx?.isValidSessionId('not-a-session')).toBe(false);
    expect(report.summary).toEqual({ ok: true, passed: 0, failed: 0, warnings: 0 });
  });

  it('when no skill presence probe is wired, should leave presence null', async () => {
    // given: runDoctor called without a skillPresenceProbe
    // when: the capture plugin receives the context
    // then: presence is null and the injected session validator is used verbatim
    const captured: DoctorContext[] = [];
    addCapturePlugin(captured);
    const validator = (sid: string): boolean => sid === 'accepted';
    await runDoctor({
      ...BASE_OPTIONS,
      projectRootResolver: () => null,
      isValidSessionIdProbe: validator
    });
    expect(captured[0]?.presence).toBeNull();
    expect(captured[0]?.isValidSessionId).toBe(validator);
  });
});

describe('integration — default skill loader and project-root resolution', () => {
  it('when skillsBaseDir has regular and bee skills plus malformed entries, should load, sort and record failures', async () => {
    // given: a skills tree with valid regular and bee skills, skipped folders and malformed frontmatter
    // when: runDoctor uses the default loader against that skillsBaseDir
    // then: valid skills are name-sorted and each unreadable entry lands in failures
    const skillsRoot = tempDir();
    writeSkill(
      skillsRoot,
      'alpha',
      [
        '---',
        'name: alpha-skill',
        "description: 'Alpha description'",
        '',
        'notes: keep',
        'not a key',
        '---',
        'body'
      ].join('\n')
    );
    writeSkill(
      skillsRoot,
      'zeta',
      ['---', 'name: zeta-skill', 'description: "Zeta description"', '---', ''].join('\n')
    );
    writeSkill(skillsRoot, 'bee/bee-b', '---\nname: bee-bravo\ndescription: Bravo bee\n---\n');
    writeSkill(skillsRoot, 'bee/bee-a', '---\nname: bee-alpha\ndescription: Alpha bee\n---\n');
    writeSkill(skillsRoot, 'bee/bee-bad', 'no frontmatter\n');
    writeSkill(skillsRoot, 'bad-close', '---\nname: open\ndescription: never closed\n');
    writeSkill(skillsRoot, 'no-name', '---\ndescription: only description\n---\n');
    writeSkill(skillsRoot, 'no-desc', '---\nname: only-name\n---\n');
    mkdirSync(join(skillsRoot, 'plain-empty'), { recursive: true });
    mkdirSync(join(skillsRoot, 'bee', 'bee-empty'), { recursive: true });
    mkdirSync(join(skillsRoot, 'dir-skill', 'SKILL.md'), { recursive: true });
    const captured: DoctorContext[] = [];
    addCapturePlugin(captured);
    await runDoctor({
      skillsBaseDir: skillsRoot,
      projectRootResolver: () => null,
      workspaceInitializedProbe: () => false,
      statusLineInstalledProbe: () => false
    });
    const registry = captured[0]?.registry;
    expect(registry?.skills.map((skill) => skill.name)).toEqual([
      'alpha-skill',
      'bee-alpha',
      'bee-bravo',
      'zeta-skill'
    ]);
    expect(registry?.skills.map((skill) => skill.directory)).toEqual([
      'alpha',
      'bee-a',
      'bee-b',
      'zeta'
    ]);
    expect(registry?.failures.map((failure) => failure.directory)).toEqual([
      'bad-close',
      'bee-bad',
      'dir-skill',
      'no-desc',
      'no-name'
    ]);
    expect(registry?.failures[0]?.message).toBe('Missing YAML frontmatter closing marker');
    expect(registry?.failures[1]?.message).toBe('Missing YAML frontmatter opening marker');
    expect(registry?.failures[2]?.message.length).toBeGreaterThan(0);
    expect(registry?.failures[3]?.message).toBe('Missing required frontmatter field: description');
    expect(registry?.failures[4]?.message).toBe('Missing required frontmatter field: name');
  });

  it('when skillsBaseDir does not exist, should return an empty skills registry', async () => {
    // given: a skillsBaseDir path that is absent on disk
    // when: runDoctor runs the default loader
    // then: the context registry has no skills and no failures
    const root = tempDir();
    const captured: DoctorContext[] = [];
    addCapturePlugin(captured);
    await runDoctor({
      skillsBaseDir: join(root, 'absent-skills'),
      projectRootResolver: () => null,
      workspaceInitializedProbe: () => false,
      statusLineInstalledProbe: () => false
    });
    expect(captured[0]?.registry).toEqual({ skills: [], failures: [] });
  });

  it('when a project root has canonical or legacy session files, should report workspace initialized accordingly', () => {
    // given: three temp roots with no session, a legacy session and a canonical runtime session
    // when: isWorkspaceInitializedAt checks each root
    // then: only the two roots carrying a session file report true
    const bare = tempDir();
    const legacy = tempDir();
    const canonical = tempDir();
    writeFile(join(legacy, '.peaks', '.session.json'), '{}');
    writeFile(join(defaultStateRoot(canonical), 'session.json'), '{}');
    expect(isWorkspaceInitializedAt(bare)).toBe(false);
    expect(isWorkspaceInitializedAt(legacy)).toBe(true);
    expect(isWorkspaceInitializedAt(canonical)).toBe(true);
  });

  it('when the default workspace probe resolves a root, should mark initialization from its session file', async () => {
    // given: a resolver pointing at a root that holds a canonical session binding
    // when: runDoctor runs without an injected workspace probe
    // then: the default probe reports the workspace initialized
    const root = tempDir();
    writeFile(join(defaultStateRoot(root), 'session.json'), '{}');
    const captured: DoctorContext[] = [];
    addCapturePlugin(captured);
    await runDoctor({ loadSkills: async () => EMPTY_REGISTRY, projectRootResolver: () => root });
    expect(captured[0]?.workspaceInitialized).toBe(true);
  });

  it('when the default project-root walker finds a git or config marker, should return that directory', async () => {
    // given: a git-marked tree and a config-marked tree, each with a nested cwd
    // when: runDoctor runs from the nested directories with no custom resolver
    // then: each walk stops at the nearest marked ancestor
    const originalCwd = process.cwd();
    try {
      const gitRoot = tempDir();
      mkdirSync(join(gitRoot, '.git'));
      const gitDeep = join(gitRoot, 'nested', 'deep');
      mkdirSync(gitDeep, { recursive: true });
      process.chdir(gitDeep);
      const gitCaptured: DoctorContext[] = [];
      addCapturePlugin(gitCaptured);
      await runDoctor(BASE_OPTIONS);
      expect(gitCaptured[0]?.resolvedL3Root).toBe(gitRoot);

      const configRoot = tempDir();
      writeFile(join(configRoot, '.peaks', 'config.json'), '{}');
      const configDeep = join(configRoot, 'nested');
      mkdirSync(configDeep, { recursive: true });
      process.chdir(configDeep);
      const configCaptured: DoctorContext[] = [];
      control.plugins.length = 0;
      addCapturePlugin(configCaptured);
      await runDoctor(BASE_OPTIONS);
      expect(configCaptured[0]?.resolvedL3Root).toBe(configRoot);
    } finally {
      process.chdir(originalCwd);
    }
  });

  it('when only package.json markers exist, should keep the first one and return the git root above it', async () => {
    // given: nested package.json files under a git-marked temp root
    // when: runDoctor runs from the deepest directory without a resolver
    // then: the walk ignores the second package.json and stops at the git root
    const originalCwd = process.cwd();
    try {
      const root = tempDir();
      mkdirSync(join(root, '.git'));
      writeFile(join(root, 'mid', 'package.json'), '{}');
      writeFile(join(root, 'mid', 'nested', 'package.json'), '{}');
      const deep = join(root, 'mid', 'nested');
      process.chdir(deep);
      const captured: DoctorContext[] = [];
      addCapturePlugin(captured);
      await runDoctor(BASE_OPTIONS);
      expect(captured[0]?.resolvedL3Root).toBe(root);
    } finally {
      process.chdir(originalCwd);
    }
  });

  it('when no ancestor carries a marker, should return null root and fall back to cwd', async () => {
    // given: filesystem marker checks disabled so the walk reaches the drive root
    // when: runDoctor runs from a temp directory without an injected resolver
    // then: the resolver returns null and resolvedL3Root falls back to cwd
    const originalCwd = process.cwd();
    try {
      const deep = join(tempDir(), 'plain');
      mkdirSync(deep, { recursive: true });
      process.chdir(deep);
      control.forceNoFsMarkers = true;
      const captured: DoctorContext[] = [];
      addCapturePlugin(captured);
      await runDoctor(BASE_OPTIONS);
      expect(captured[0]?.resolvedL3Root).toBe(deep);
      expect(captured[0]?.workspaceInitialized).toBe(false);
    } finally {
      control.forceNoFsMarkers = false;
      process.chdir(originalCwd);
    }
  });

  it('when schemasBaseDir is omitted, should default the schema root to the shared schemas dir', async () => {
    // given: runDoctor called without schemasBaseDir
    // when: the capture plugin receives the context
    // then: schemaRoot equals the shared schemasDir constant
    const captured: DoctorContext[] = [];
    addCapturePlugin(captured);
    await runDoctor({ ...BASE_OPTIONS, projectRootResolver: () => null });
    expect(captured[0]?.schemaRoot).toBe(schemasDir);
  });
});
