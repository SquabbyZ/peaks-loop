// tests/unit/cli/commands/polyrepo-commands.test.ts
//
// `peaks polyrepo init|status|dispatch`: auto vs explicit child scan, manifest
// creation/overwrite, status envelope variants, dispatch role/artifact/manifest
// validation, target resolution, per-child success/partial failure and the
// generic failure catch.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { PolyrepoService } from '../../../../src/services/polyrepo/polyrepo-service.js';
import { registerPolyrepoCommands } from '../../../../src/cli/commands/polyrepo-commands.js';

declareDimensions('tests/unit/cli/commands/polyrepo-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];

beforeEach(() => {
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = 0;
  vi.restoreAllMocks();
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'peaks-polyrepo-cmd-')));
  roots.push(root);
  return root;
}

function makeChild(root: string, name: string): string {
  const child = join(root, name);
  mkdirSync(join(child, '.git'), { recursive: true });
  return child;
}

function makeArtifact(root: string): string {
  const artifact = join(root, 'prd.md');
  writeFileSync(artifact, '# PRD\n\nbody\n', 'utf8');
  return artifact;
}

async function runPolyrepo(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerPolyrepoCommands(program, io);
  await program.parseAsync(['polyrepo', ...args], { from: 'user' });
  return captured;
}

function parseEnvelope(captured: CapturedIo): {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  warnings: string[];
  nextActions: string[];
  data: Record<string, unknown>;
} {
  return JSON.parse(captured.stdout.join('\n')) as {
    ok: boolean;
    command: string;
    code?: string;
    message?: string;
    warnings: string[];
    nextActions: string[];
    data: Record<string, unknown>;
  };
}

describe('(behavior) polyrepo init', () => {
  it('when the root has no child repos, should write an empty manifest', async () => {
    // given: an empty temp root
    // when: polyrepo init runs with --json
    // then: the manifest has zero children and the next action suggests --children
    const root = makeRoot();

    const captured = await runPolyrepo(['init', '--root', root, '--json']);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('polyrepo.init');
    expect(envelope.data.children).toEqual([]);
    expect(envelope.data.created).toBe(true);
    expect(envelope.data.manifestPath).toBe(`${String(envelope.data.root)}/.peaks/polyrepo.json`);
    expect(envelope.nextActions[0]).toContain('No child git repos detected');
    expect(existsSync(join(root, '.peaks', 'polyrepo.json'))).toBe(true);
    expect(process.exitCode).toBe(0);
  });

  it('when explicit children overwrite an existing manifest, should report created false', async () => {
    // given: a root with two child dirs and a manifest already created
    // when: polyrepo init runs twice, the second with two --children
    // then: the second result has created false and the dispatch next action
    const root = makeRoot();
    makeChild(root, 'frontend');
    makeChild(root, 'backend');
    await runPolyrepo(['init', '--root', root, '--children', 'frontend', '--json']);
    process.exitCode = 0;

    const captured = await runPolyrepo([
      'init',
      '--root',
      root,
      '--children',
      'frontend,backend',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.created).toBe(false);
    const children = envelope.data.children as Array<{ id: string }>;
    expect(children.map((c) => c.id)).toEqual(['frontend', 'backend']);
    expect(envelope.nextActions[0]).toContain('peaks polyrepo dispatch');
  });

  it('when the root does not exist, should return POLYREPO_INIT_FAILED', async () => {
    // given: a path that does not exist
    // when: polyrepo init runs with --json
    // then: the refusal names POLYREPO_INIT_FAILED and exit code is 1
    const root = makeRoot();

    const captured = await runPolyrepo(['init', '--root', join(root, 'missing'), '--json']);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('POLYREPO_INIT_FAILED');
    expect(envelope.nextActions[0]).toContain('Verify --root exists');
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) polyrepo status', () => {
  it('when no manifest exists, should report initialized false', async () => {
    // given: an empty temp root
    // when: polyrepo status runs with --json
    // then: the envelope reports initialized false and suggests init
    const root = makeRoot();

    const captured = await runPolyrepo(['status', '--root', root, '--json']);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('polyrepo.status');
    expect(envelope.data.initialized).toBe(false);
    expect(envelope.nextActions[0]).toContain('No polyrepo manifest found');
    expect(process.exitCode).toBe(0);
  });

  it('when the manifest has children, should report initialized true and dispatch', async () => {
    // given: a root initialized with one explicit child
    // when: polyrepo status runs with --json
    // then: the envelope is initialized true with the dispatch next action
    const root = makeRoot();
    makeChild(root, 'frontend');
    await runPolyrepo(['init', '--root', root, '--children', 'frontend', '--json']);
    process.exitCode = 0;

    const captured = await runPolyrepo(['status', '--root', root, '--json']);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.initialized).toBe(true);
    const children = envelope.data.children as unknown[];
    expect(children.length).toBe(1);
    expect(envelope.nextActions[0]).toContain('peaks polyrepo dispatch');
  });

  it('when the manifest has no children, should suggest re-running init', async () => {
    // given: a root whose auto-discovered manifest has zero children
    // when: polyrepo status runs with --json
    // then: the envelope reports initialized true and the re-init hint
    const root = makeRoot();
    await runPolyrepo(['init', '--root', root, '--json']);
    process.exitCode = 0;

    const captured = await runPolyrepo(['status', '--root', root, '--json']);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.initialized).toBe(true);
    expect(envelope.nextActions[0]).toContain('Re-run `peaks polyrepo init --children');
  });

  it('when status throws, should return POLYREPO_STATUS_FAILED', async () => {
    // given: a PolyrepoService.status that throws
    // when: polyrepo status runs with --json
    // then: the catch returns POLYREPO_STATUS_FAILED and exit code 1
    const root = makeRoot();
    vi.spyOn(PolyrepoService.prototype, 'status').mockImplementationOnce(() => {
      throw new Error('status boom');
    });

    const captured = await runPolyrepo(['status', '--root', root, '--json']);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('POLYREPO_STATUS_FAILED');
    expect(envelope.message).toContain('status boom');
    expect(process.exitCode).toBe(1);
  });

  it('when --root is omitted, should resolve the current working directory', async () => {
    // given: a temp root that is the process cwd and has an empty manifest
    // when: polyrepo status runs without --root
    // then: the status reads the manifest from cwd
    const root = makeRoot();
    await runPolyrepo(['init', '--root', root, '--json']);
    process.exitCode = 0;
    const previous = process.cwd();
    process.chdir(root);
    try {
      const captured = await runPolyrepo(['status', '--json']);

      const envelope = parseEnvelope(captured);
      expect(envelope.ok).toBe(true);
      expect(envelope.data.root).toBe(root);
      expect(envelope.data.initialized).toBe(true);
    } finally {
      process.chdir(previous);
    }
  });
});

describe('(behavior) polyrepo dispatch validation', () => {
  it('when --role is not prd/rd/qa, should return INVALID_ROLE', async () => {
    // given: a valid root and artifact but an unsupported role
    // when: polyrepo dispatch runs with --json
    // then: the refusal names INVALID_ROLE and exit code is 1
    const root = makeRoot();
    const artifact = makeArtifact(root);

    const captured = await runPolyrepo([
      'dispatch',
      '--rid',
      'rid-1',
      '--role',
      'nope',
      '--artifact',
      artifact,
      '--root',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_ROLE');
    expect(envelope.nextActions[0]).toContain('--role prd');
    expect(process.exitCode).toBe(1);
  });

  it('when the artifact path is missing, should return ARTIFACT_NOT_FOUND', async () => {
    // given: a valid role but a nonexistent artifact path
    // when: polyrepo dispatch runs with --json
    // then: the refusal names ARTIFACT_NOT_FOUND and exit code is 1
    const root = makeRoot();

    const captured = await runPolyrepo([
      'dispatch',
      '--rid',
      'rid-1',
      '--role',
      'prd',
      '--artifact',
      join(root, 'missing.md'),
      '--root',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('ARTIFACT_NOT_FOUND');
    expect(envelope.message).toContain('source artifact does not exist');
    expect(envelope.nextActions[0]).toContain('Verify the path');
    expect(process.exitCode).toBe(1);
  });

  it('when no manifest exists, should return NO_MANIFEST', async () => {
    // given: an artifact and a root without a polyrepo manifest
    // when: polyrepo dispatch runs with --json
    // then: the refusal names NO_MANIFEST and tells the caller to init first
    const root = makeRoot();
    const artifact = makeArtifact(root);

    const captured = await runPolyrepo([
      'dispatch',
      '--rid',
      'rid-1',
      '--role',
      'prd',
      '--artifact',
      artifact,
      '--root',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('NO_MANIFEST');
    expect(envelope.message).toContain('no polyrepo manifest at');
    expect(envelope.nextActions[0]).toContain('peaks polyrepo init');
    expect(process.exitCode).toBe(1);
  });
});

describe('(integration) polyrepo dispatch mirroring', () => {
  it('when dispatch targets a child with each valid role, should mirror for all roles', async () => {
    // given: a root with one child, a manifest and an artifact
    // when: polyrepo dispatch runs once per role with an explicit trimmed --to
    // then: each role succeeds with allOk true and the mirrored next action
    const root = makeRoot();
    makeChild(root, 'frontend');
    const artifact = makeArtifact(root);
    await runPolyrepo(['init', '--root', root, '--children', 'frontend', '--json']);

    for (const role of ['prd', 'rd', 'qa'] as const) {
      const captured = await runPolyrepo([
        'dispatch',
        '--rid',
        `rid-${role}`,
        '--role',
        role,
        '--artifact',
        artifact,
        '--to',
        ' frontend , ',
        '--sid',
        'sid-1',
        '--root',
        root,
        '--json'
      ]);

      const envelope = parseEnvelope(captured);
      expect(envelope.ok).toBe(true);
      expect(envelope.data).toMatchObject({ role, sid: 'sid-1', allOk: true });
      const perChild = envelope.data.perChild as Array<{ ok: boolean; childId: string }>;
      expect(perChild).toHaveLength(1);
      expect(perChild[0]).toMatchObject({ ok: true, childId: 'frontend' });
      expect(envelope.nextActions[0]).toContain('Mirrored artifact to 1 child(ren)');
      expect(process.exitCode).toBe(0);
    }
  });

  it('when --to is omitted, should dispatch to every manifest child with the default sid', async () => {
    // given: a root with one child manifest entry and an artifact
    // when: polyrepo dispatch runs without --to or --sid
    // then: the sid defaults to default and the child list comes from the manifest
    const root = makeRoot();
    makeChild(root, 'frontend');
    const artifact = makeArtifact(root);
    await runPolyrepo(['init', '--root', root, '--children', 'frontend', '--json']);
    process.exitCode = 0;

    const captured = await runPolyrepo([
      'dispatch',
      '--rid',
      'rid-all',
      '--role',
      'prd',
      '--artifact',
      artifact,
      '--root',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.sid).toBe('default');
    expect(envelope.data.allOk).toBe(true);
    const perChild = envelope.data.perChild as Array<{ childId: string; ok: boolean }>;
    expect(perChild[0]).toMatchObject({ childId: 'frontend', ok: true });
  });

  it('when --to is an empty string, should fall back to the manifest children', async () => {
    // given: a root with one child manifest entry and an artifact
    // when: polyrepo dispatch runs with --to ''
    // then: the target list comes from the manifest and succeeds
    const root = makeRoot();
    makeChild(root, 'frontend');
    const artifact = makeArtifact(root);
    await runPolyrepo(['init', '--root', root, '--children', 'frontend', '--json']);
    process.exitCode = 0;

    const captured = await runPolyrepo([
      'dispatch',
      '--rid',
      'rid-empty-to',
      '--role',
      'rd',
      '--artifact',
      artifact,
      '--to',
      '',
      '--root',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.allOk).toBe(true);
    const perChild = envelope.data.perChild as Array<{ childId: string }>;
    expect(perChild[0]?.childId).toBe('frontend');
  });

  it('when a child mirror fails, should set allOk false and exit code 1', async () => {
    // given: a manifest child whose directory was replaced by a blocking file
    // when: polyrepo dispatch runs
    // then: perChild reports ok false, allOk is false and the exit code is 1
    const root = makeRoot();
    makeChild(root, 'frontend');
    const artifact = makeArtifact(root);
    await runPolyrepo(['init', '--root', root, '--children', 'frontend', '--json']);
    rmSync(join(root, 'frontend'), { recursive: true, force: true });
    writeFileSync(join(root, 'frontend'), 'blocking file', 'utf8');

    const captured = await runPolyrepo([
      'dispatch',
      '--rid',
      'rid-fail',
      '--role',
      'prd',
      '--artifact',
      artifact,
      '--to',
      'frontend',
      '--root',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.allOk).toBe(false);
    const perChild = envelope.data.perChild as Array<{ ok: boolean; error?: string }>;
    expect(perChild[0]?.ok).toBe(false);
    expect(envelope.nextActions[0]).toContain('One or more child mirrors failed');
    expect(process.exitCode).toBe(1);
  });

  it('when the sid is unsafe, should return POLYREPO_DISPATCH_FAILED', async () => {
    // given: an initialized root and an artifact but an escaping sid
    // when: polyrepo dispatch runs with --sid ../escape
    // then: the service throws and the catch returns POLYREPO_DISPATCH_FAILED
    const root = makeRoot();
    makeChild(root, 'frontend');
    const artifact = makeArtifact(root);
    await runPolyrepo(['init', '--root', root, '--children', 'frontend', '--json']);
    process.exitCode = 0;

    const captured = await runPolyrepo([
      'dispatch',
      '--rid',
      'rid-unsafe',
      '--role',
      'prd',
      '--artifact',
      artifact,
      '--to',
      'frontend',
      '--sid',
      '../escape',
      '--root',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('POLYREPO_DISPATCH_FAILED');
    expect(envelope.message).toContain('Invalid session id');
    expect(process.exitCode).toBe(1);
  });
});
