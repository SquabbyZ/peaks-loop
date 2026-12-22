// tests/unit/cli/commands/role-commands.test.ts
//
// `peaks role list|add|grant|check`: registry persistence in a temp project,
// presets, tool-face normalisation, permission checks, project-root fallback,
// JSON and human output, and failure exit codes.
//
// Dimensions covered: behavior, integration, render, a11y.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

type RegistryLike = {
  version: 1;
  roles: Array<{ name: string; description: string; permissions: string[] }>;
};

const control = vi.hoisted(() => ({
  findProjectRoot: null as string | null,
  suppressWrites: false,
  overrideRegistry: null as RegistryLike | null,
  writes: [] as Array<{ projectRoot: string; registry: unknown }>
}));

vi.mock('../../../../src/services/config/config-safety.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/config/config-safety.js')>();
  return {
    ...actual,
    findProjectRoot: (): string | null => control.findProjectRoot
  };
});

vi.mock('../../../../src/services/role/role-registry.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/role/role-registry.js')>();
  return {
    ...actual,
    readRoleRegistry: (projectRoot: string) =>
      control.overrideRegistry !== null
        ? (control.overrideRegistry as unknown as ReturnType<typeof actual.readRoleRegistry>)
        : actual.readRoleRegistry(projectRoot),
    writeRoleRegistry: (
      projectRoot: string,
      registry: Parameters<typeof actual.writeRoleRegistry>[1]
    ): void => {
      control.writes.push({ projectRoot, registry });
      if (!control.suppressWrites) actual.writeRoleRegistry(projectRoot, registry);
    }
  };
});

import { registerRoleCommands } from '../../../../src/cli/commands/role-commands.js';
import { DEFAULT_SENIOR_FE_ROLE } from '../../../../src/services/role/role-registry.js';

declareDimensions('tests/unit/cli/commands/role-commands.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-role-cli-'));
  roots.push(root);
  return root;
}

function seedRegistry(root: string, registry: RegistryLike): void {
  mkdirSync(join(root, '.peaks'), { recursive: true });
  writeFileSync(join(root, '.peaks', 'role-registry.json'), JSON.stringify(registry), 'utf8');
}

function readRegistryFromDisk(root: string): RegistryLike {
  return JSON.parse(
    readFileSync(join(root, '.peaks', 'role-registry.json'), 'utf8')
  ) as RegistryLike;
}

async function runRole(args: readonly string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerRoleCommands(program, io);
  const previousExitCode = process.exitCode;
  process.exitCode = 0;
  await program.parseAsync(['role', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  process.exitCode = previousExitCode;
  return {
    stdout: captured.text(),
    stderr: captured.stderrText(),
    exitCode
  };
}

async function runRoleJson(args: readonly string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
  envelope: Envelope;
}> {
  const result = await runRole(args);
  return { ...result, envelope: JSON.parse(result.stdout) as Envelope };
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.findProjectRoot = null;
  control.suppressWrites = false;
  control.overrideRegistry = null;
  control.writes = [];
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('(behavior) list, add, grant and check against a temp project', () => {
  it('when the registry is empty, should list zero roles with a starting hint', async () => {
    // given: a temp project with no role registry file
    // when: role list runs with --project and --json
    // then: the envelope reports an empty registry and a next action
    const root = makeRoot();
    const result = await runRoleJson(['list', '--project', root, '--json']);
    expect(result.exitCode).toBe(0);
    expect(result.envelope).toMatchObject({
      ok: true,
      command: 'role.list',
      data: { projectRoot: root, roles: [], count: 0 },
      nextActions: ['No roles registered. Run `peaks role add <name>` to start.']
    });
  });

  it('when the registry has roles, should list them without the empty hint', async () => {
    // given: a temp project with one seeded role
    // when: role list runs with --project and --json
    // then: the role is returned, count is one, and nextActions is empty
    const root = makeRoot();
    seedRegistry(root, {
      version: 1,
      roles: [{ name: 'dev', description: 'Dev', permissions: ['p1'] }]
    });
    const result = await runRoleJson(['list', '--project', root, '--json']);
    expect(result.envelope.data['count']).toBe(1);
    expect(result.envelope.data['roles']).toEqual([
      { name: 'dev', description: 'Dev', permissions: ['p1'] }
    ]);
    expect(result.envelope.nextActions).toEqual([]);
  });

  it('when adding a role with tools, should dedupe and normalise the tool face', async () => {
    // given: a temp project and repeated tool aliases including blanks
    // when: role add runs with description, repeatable permissions and tools
    // then: the stored role has normalised tool tokens and the disk registry matches
    const root = makeRoot();
    const result = await runRoleJson([
      'add',
      'dev',
      '--description',
      'Dev role',
      '--permission',
      'p1',
      '--permission',
      'p2',
      '--tool',
      'bash',
      '--tool',
      'read_file',
      '--tool',
      'bash',
      '--tool',
      '   ',
      '--project',
      root,
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    const role = {
      name: 'dev',
      description: 'Dev role',
      permissions: ['p1', 'p2'],
      toolFace: ['shell', 'read']
    };
    expect(result.envelope).toMatchObject({
      ok: true,
      command: 'role.add',
      data: { projectRoot: root, role },
      nextActions: ['Role "dev" registered with 2 permission(s).']
    });
    expect(readRegistryFromDisk(root)).toEqual({ version: 1, roles: [role] });
  });

  it('when adding a plain role without description or tools, should omit toolFace and empty description', async () => {
    // given: a temp project
    // when: role add runs with only a permission and no description/tools
    // then: description is empty and toolFace is absent from the stored role
    const root = makeRoot();
    const result = await runRoleJson([
      'add',
      'plain',
      '--permission',
      'x',
      '--project',
      root,
      '--json'
    ]);
    const role = result.envelope.data['role'] as Record<string, unknown>;
    expect(role).toEqual({
      name: 'plain',
      description: '',
      permissions: ['x']
    });
    expect('toolFace' in role).toBe(false);
    expect(result.envelope.nextActions).toEqual(['Role "plain" registered with 1 permission(s).']);
  });

  it('when adding with the senior-fe preset, should seed default permissions and description', async () => {
    // given: a temp project
    // when: role add runs with --preset senior-fe and one extra permission
    // then: the preset description and permissions are extended with the extra permission
    const root = makeRoot();
    const result = await runRoleJson([
      'add',
      'fe',
      '--preset',
      'senior-fe',
      '--permission',
      'extra',
      '--project',
      root,
      '--json'
    ]);
    const role = result.envelope.data['role'] as {
      description: string;
      permissions: string[];
    };
    expect(role.description).toBe(DEFAULT_SENIOR_FE_ROLE.description);
    expect(role.permissions).toEqual([...DEFAULT_SENIOR_FE_ROLE.permissions, 'extra']);
    expect(result.envelope.nextActions).toEqual(['Role "fe" registered with 8 permission(s).']);
  });

  it('when adding with the senior-fe preset and overrides, should apply the custom description and tools', async () => {
    // given: a temp project
    // when: role add runs with senior-fe, a custom description and a tool alias
    // then: the custom description wins and toolFace carries the canonical token
    const root = makeRoot();
    const result = await runRoleJson([
      'add',
      'fe2',
      '--preset',
      'senior-fe',
      '--description',
      'Custom FE',
      '--tool',
      'grep',
      '--project',
      root,
      '--json'
    ]);
    expect(result.envelope.data['role']).toEqual({
      ...DEFAULT_SENIOR_FE_ROLE,
      name: 'fe2',
      description: 'Custom FE',
      toolFace: ['search']
    });
    expect(result.envelope.nextActions).toEqual(['Role "fe2" registered with 7 permission(s).']);
  });

  it('when adding with an unknown preset and description, should fall back to the plain role shape', async () => {
    // given: a temp project
    // when: role add runs with a non-senior preset value and a description
    // then: only the supplied description and permissions are stored without toolFace
    const root = makeRoot();
    const result = await runRoleJson([
      'add',
      'lead',
      '--preset',
      'custom',
      '--description',
      'Lead role',
      '--permission',
      'a',
      '--project',
      root,
      '--json'
    ]);
    const role = result.envelope.data['role'] as Record<string, unknown>;
    expect(role).toEqual({ name: 'lead', description: 'Lead role', permissions: ['a'] });
    expect('toolFace' in role).toBe(false);
  });

  it('when granting to an existing role, should persist the permission and confirm it', async () => {
    // given: a temp project with a role holding p1
    // when: role grant adds p2
    // then: the envelope confirms the grant and the file contains both permissions
    const root = makeRoot();
    seedRegistry(root, {
      version: 1,
      roles: [{ name: 'dev', description: 'Dev', permissions: ['p1'] }]
    });
    const result = await runRoleJson(['grant', 'dev', 'p2', '--project', root, '--json']);
    expect(result.exitCode).toBe(0);
    expect(result.envelope).toMatchObject({
      ok: true,
      command: 'role.grant',
      data: { projectRoot: root, role: 'dev', permission: 'p2', granted: true },
      nextActions: ['Granted "p2" to role "dev".']
    });
    expect(readRegistryFromDisk(root).roles[0]?.permissions).toEqual(['p1', 'p2']);
  });

  it('when granting to an unknown role, should fail with ROLE_NOT_FOUND and exit 1', async () => {
    // given: an empty temp project registry
    // when: role grant targets a missing role
    // then: the failure envelope carries ROLE_NOT_FOUND and the process exits 1
    const root = makeRoot();
    const result = await runRoleJson(['grant', 'ghost', 'admin.full', '--project', root, '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      ok: false,
      command: 'role.grant',
      code: 'ROLE_NOT_FOUND',
      message: 'role "ghost" not found. Run peaks role add first.',
      data: { projectRoot: root },
      nextActions: []
    });
  });

  it('when checking a granted permission, should succeed and exit 0', async () => {
    // given: a temp project role with p1
    // when: role check asks for p1
    // then: granted is true, the message is positive, and exitCode stays 0
    const root = makeRoot();
    seedRegistry(root, {
      version: 1,
      roles: [{ name: 'dev', description: 'Dev', permissions: ['p1'] }]
    });
    const result = await runRoleJson(['check', 'dev', 'p1', '--project', root, '--json']);
    expect(result.exitCode).toBe(0);
    expect(result.envelope).toMatchObject({
      ok: true,
      command: 'role.check',
      data: { projectRoot: root, role: 'dev', permission: 'p1', granted: true },
      nextActions: ['Role "dev" has permission "p1".']
    });
  });

  it('when checking a missing permission, should report false and exit 1', async () => {
    // given: a temp project role with p1
    // when: role check asks for p9
    // then: granted is false, the message is negative, and exitCode is 1
    const root = makeRoot();
    seedRegistry(root, {
      version: 1,
      roles: [{ name: 'dev', description: 'Dev', permissions: ['p1'] }]
    });
    const result = await runRoleJson(['check', 'dev', 'p9', '--project', root, '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      ok: true,
      command: 'role.check',
      data: { granted: false },
      nextActions: ['Role "dev" does NOT have permission "p9".']
    });
  });
});

describe('(integration) project-root fallback when --project is omitted', () => {
  it('when findProjectRoot resolves a root, should use it for all four verbs', async () => {
    // given: findProjectRoot mocked to return a temp root
    // when: list, add, grant and check run without --project
    // then: every envelope reports that temp root as projectRoot
    const root = makeRoot();
    control.findProjectRoot = root;
    const add = await runRoleJson(['add', 'fe', '--permission', 'p', '--json']);
    expect(add.envelope.data['projectRoot']).toBe(root);
    const list = await runRoleJson(['list', '--json']);
    expect(list.envelope.data).toMatchObject({ projectRoot: root, count: 1 });
    const grant = await runRoleJson(['grant', 'fe', 'q', '--json']);
    expect(grant.envelope.data['projectRoot']).toBe(root);
    const check = await runRoleJson(['check', 'fe', 'q', '--json']);
    expect(check.envelope.data).toMatchObject({ projectRoot: root, granted: true });
    expect(existsSync(join(root, '.peaks', 'role-registry.json'))).toBe(true);
  });

  it('when findProjectRoot returns null, should fall back to process.cwd without writing', async () => {
    // given: findProjectRoot returns null while registry reads/writes are intercepted
    // when: list, add, grant and check run without --project
    // then: every envelope reports process.cwd() and writes stay in memory
    control.findProjectRoot = null;
    control.suppressWrites = true;
    control.overrideRegistry = {
      version: 1,
      roles: [{ name: 'fe', description: '', permissions: ['p'] }]
    };
    const cwd = process.cwd();
    const list = await runRoleJson(['list', '--json']);
    expect(list.envelope.data['projectRoot']).toBe(cwd);
    expect(list.envelope.data['count']).toBe(1);
    const add = await runRoleJson(['add', 'ghost', '--permission', 'z', '--json']);
    expect(add.envelope.data['projectRoot']).toBe(cwd);
    const grant = await runRoleJson(['grant', 'fe', 'q', '--json']);
    expect(grant.envelope.data['projectRoot']).toBe(cwd);
    const check = await runRoleJson(['check', 'fe', 'p', '--json']);
    expect(check.envelope.data).toMatchObject({ projectRoot: cwd, granted: true });
    expect(control.writes).toHaveLength(2);
    expect(control.writes.every((write) => write.projectRoot === cwd)).toBe(true);
  });
});

describe('(render) human-readable output without --json', () => {
  it('when role commands run without --json, should print data blocks and next action lines', async () => {
    // given: a temp project
    // when: list, add, grant and check run without --json
    // then: each prints its data block and a next: guidance line
    const root = makeRoot();
    const list = await runRole(['list', '--project', root]);
    expect(list.exitCode).toBe(0);
    expect(list.stdout).toContain('"count": 0');
    expect(list.stdout).toContain(
      'next: No roles registered. Run `peaks role add <name>` to start.'
    );
    expect(list.stderr).toBe('');
    const add = await runRole(['add', 'dev', '--permission', 'p', '--project', root]);
    expect(add.exitCode).toBe(0);
    expect(add.stdout).toContain('"name": "dev"');
    expect(add.stdout).toContain('next: Role "dev" registered with 1 permission(s).');
    const grant = await runRole(['grant', 'dev', 'q', '--project', root]);
    expect(grant.exitCode).toBe(0);
    expect(grant.stdout).toContain('"granted": true');
    expect(grant.stdout).toContain('next: Granted "q" to role "dev".');
    const check = await runRole(['check', 'dev', 'q', '--project', root]);
    expect(check.exitCode).toBe(0);
    expect(check.stdout).toContain('next: Role "dev" has permission "q".');
  });
});

describe('(a11y) human-facing failures and exit codes without --json', () => {
  it('when granting to a missing role without --json, should print ROLE_NOT_FOUND on stderr', async () => {
    // given: an empty temp project registry
    // when: role grant targets a missing role without --json
    // then: stderr names the code and hint while stdout stays empty and exit is 1
    const root = makeRoot();
    const result = await runRole(['grant', 'ghost', 'admin.full', '--project', root]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(
      'ROLE_NOT_FOUND: role "ghost" not found. Run peaks role add first.'
    );
  });

  it('when checking a missing permission without --json, should print the negative message and exit 1', async () => {
    // given: a temp project role with p1
    // when: role check asks for p9 without --json
    // then: stdout shows granted false and the negative next line while exiting 1
    const root = makeRoot();
    seedRegistry(root, {
      version: 1,
      roles: [{ name: 'dev', description: 'Dev', permissions: ['p1'] }]
    });
    const result = await runRole(['check', 'dev', 'p9', '--project', root]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain('"granted": false');
    expect(result.stdout).toContain('next: Role "dev" does NOT have permission "p9".');
    expect(result.stderr).toBe('');
  });
});
