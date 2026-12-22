// tests/unit/cli/commands/fixture-commands.test.ts
//
// `peaks fixture capture` through the registered Commander command: historical
// capture, derived-variant capture, argument validation, default sid/out
// values, fixture id derivation and the CAPTURE_FAILED catch paths.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/fixture-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  derivedThrow: null as unknown,
  historicalThrow: null as unknown
}));

vi.mock('../../../../src/services/fixture/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/services/fixture/index.js')>();
  return {
    ...actual,
    captureHistoricalFixture: (input: Parameters<typeof actual.captureHistoricalFixture>[0]) => {
      if (control.historicalThrow !== null) throw control.historicalThrow;
      return actual.captureHistoricalFixture(input);
    },
    captureDerivedVariant: (input: Parameters<typeof actual.captureDerivedVariant>[0]) => {
      if (control.derivedThrow !== null) throw control.derivedThrow;
      return actual.captureDerivedVariant(input);
    }
  };
});

import { registerFixtureCommands } from '../../../../src/cli/commands/fixture-commands.js';

type Envelope = {
  ok: boolean;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

const AUDIT_BODY = [
  '---',
  'verdict: pass',
  '---',
  '# Security audit',
  '## Findings',
  '- all clear'
].join('\n');

const PARENT_BODY = ['---', 'verdict: pass', '---', '## Findings', '- one finding'].join('\n');

beforeEach(() => {
  ws = useTmpWorkspace('peaks-fixture-cmd-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.derivedThrow = null;
  control.historicalThrow = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
  cleanupTmpWorkspace();
});

function writeAt(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

function seedArtifact(sid: string, rel: string, content = AUDIT_BODY): void {
  writeAt(ws.path, join('.peaks', '_runtime', sid, rel), content);
}

async function runFixture(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerFixtureCommands(program, io);
  await program.parseAsync(['fixture', 'capture', ...args], { from: 'user' });
  return captured;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.stdout.join('\n')) as Envelope;
}

describe('(behavior) historical capture', () => {
  it('when capturing a historical envelope, should write the fixture pair and metadata', async () => {
    // given: a session artifact under .peaks/_runtime/demo-sid/audit/security.md
    // when: fixture capture runs with --from-rid RID-42 and --sid demo-sid
    // then: the fixture id is lowercased and the metadata records the origin
    seedArtifact('demo-sid', 'audit/security.md');

    const captured = await runFixture([
      '--from-rid',
      'RID-42',
      '--sid',
      'demo-sid',
      '--envelope',
      'audit-security',
      '--out',
      'out',
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({
      mode: 'historical',
      fixtureId: 'rid-42-audit-security',
      envelopeKind: 'audit-security'
    });
    const bodyPath = join(ws.path, 'out', 'rid-42-audit-security.md');
    const metaPath = join(ws.path, 'out', 'rid-42-audit-security.meta.json');
    expect(existsSync(bodyPath)).toBe(true);
    expect(existsSync(metaPath)).toBe(true);
    const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as {
      producer: string;
      sourceOrigin: { kind: string; sessionId: string };
      edgeCases: string[];
    };
    expect(meta.producer).toBe('peaks-fixture-capture-cli');
    expect(meta.sourceOrigin).toMatchObject({ kind: 'historical-artifact', sessionId: 'demo-sid' });
    expect(meta.edgeCases).toEqual(['historical-canonical']);
    expect(process.exitCode).toBe(0);
  });

  it('when --sid, --out and --json are omitted, should use defaults and the custom fixture id', async () => {
    // given: a session artifact under the default session id
    // when: fixture capture runs with no --sid, no --out and a --fixture-id
    // then: the fixture lands under tests/fixtures/replay with the custom id
    seedArtifact('default', 'prd/handoff.md', '---\nschemaVersion: 1\n---\nhandoff');

    const captured = await runFixture([
      '--from-rid',
      'r1',
      '--envelope',
      'prd-handoff',
      '--fixture-id',
      'custom-id'
    ]);

    const text = captured.stdout.join('\n');
    expect(text).toContain('"mode": "historical"');
    expect(text).toContain('"fixtureId": "custom-id"');
    expect(existsSync(join(ws.path, 'tests', 'fixtures', 'replay', 'custom-id.md'))).toBe(true);
    expect(process.exitCode).toBe(0);
  });
});

describe('(behavior) derived-variant capture', () => {
  it('when deriving a variant from a markdown parent, should infer the envelope and fixture id', async () => {
    // given: a parent markdown fixture with no metadata sidecar
    // when: fixture capture derives the chinese-colon variant from it
    // then: the fixture id is parent--chinese-colon and the envelope is inferred
    writeAt(ws.path, 'parent.md', PARENT_BODY);

    const captured = await runFixture([
      '--variant-from',
      'parent.md',
      '--variant',
      'chinese-colon',
      '--out',
      'out',
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({
      mode: 'derived-variant',
      fixtureId: 'parent--chinese-colon',
      envelopeKind: 'audit-security'
    });
    const metaPath = join(ws.path, 'out', 'parent--chinese-colon.meta.json');
    const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as {
      sourceOrigin: { kind: string; variantCommand: string; parentFixtureId: string | null };
      edgeCases: string[];
    };
    expect(meta.sourceOrigin).toMatchObject({
      kind: 'derived-variant',
      variantCommand: 'chinese-colon',
      parentFixtureId: null
    });
    expect(meta.edgeCases).toEqual(['chinese-colon']);
  });

  it('when the parent is a nested json fixture without --json, should strip .json for the id', async () => {
    // given: a nested .json parent fixture and a historical-canonical variant
    // when: fixture capture runs without --json
    // then: the derived id strips the extension and the data JSON prints as text
    writeAt(ws.path, 'nested/dir/parent.json', '{"schemaVersion":2}');

    const captured = await runFixture([
      '--variant-from',
      'nested/dir/parent.json',
      '--variant',
      'historical-canonical',
      '--out',
      'out'
    ]);

    const text = captured.stdout.join('\n');
    expect(text).toContain('"fixtureId": "parent--historical-canonical"');
    expect(text).toContain('"envelopeKind": "prd-handoff"');
    expect(existsSync(join(ws.path, 'out', 'parent--historical-canonical.md'))).toBe(true);
  });
});

describe('(a11y) argument validation and capture failures', () => {
  it('when only one variant option is supplied, should refuse with VARIANT_ARGS_REQUIRED', async () => {
    // given: one invocation with only --variant-from and one with only --variant
    // when: fixture capture runs for each
    // then: both refuse with VARIANT_ARGS_REQUIRED and exit code 1
    writeAt(ws.path, 'parent.md', PARENT_BODY);

    const missingVariant = await runFixture([
      '--variant-from',
      'parent.md',
      '--out',
      'out',
      '--json'
    ]);
    const envelope = envelopeOf(missingVariant);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('VARIANT_ARGS_REQUIRED');
    expect(envelope.nextActions).toHaveLength(1);
    expect(process.exitCode).toBe(1);

    const missingParent = await runFixture(['--variant', 'chinese-colon', '--out', 'out']);
    expect(missingParent.stderrText()).toContain('VARIANT_ARGS_REQUIRED');
    expect(missingParent.stdout).toEqual([]);
  });

  it('when the variant name is unknown, should refuse with VARIANT_UNKNOWN', async () => {
    // given: a parent fixture and an unrecognised --variant value
    // when: fixture capture runs with --json
    // then: the failure envelope lists known variants and exits 1
    writeAt(ws.path, 'parent.md', PARENT_BODY);

    const captured = await runFixture([
      '--variant-from',
      'parent.md',
      '--variant',
      'mystery',
      '--out',
      'out',
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('VARIANT_UNKNOWN');
    expect(envelope.message).toContain("unknown variant 'mystery'");
    expect(envelope.data).toHaveProperty('knownVariants');
    expect(envelope.nextActions[0]).toContain('Use one of:');
    expect(process.exitCode).toBe(1);
  });

  it('when the parent fixture is missing, should report CAPTURE_FAILED', async () => {
    // given: a derived variant pointing at a missing parent file
    // when: fixture capture runs with --json
    // then: the service error is surfaced as CAPTURE_FAILED with exit code 1
    const captured = await runFixture([
      '--variant-from',
      'missing.md',
      '--variant',
      'empty-body',
      '--out',
      'out',
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('CAPTURE_FAILED');
    expect(envelope.message).toContain('parent fixture not found');
    expect(envelope.nextActions[0]).toContain('Verify the parent fixture path exists');
    expect(process.exitCode).toBe(1);
  });

  it('when a derived capture throws a non-Error, should stringify the failure', async () => {
    // given: captureDerivedVariant throwing a plain string
    // when: fixture capture runs with valid variant arguments
    // then: the CAPTURE_FAILED message carries the stringified value
    writeAt(ws.path, 'parent.md', PARENT_BODY);
    control.derivedThrow = 'derived-string';

    const captured = await runFixture([
      '--variant-from',
      'parent.md',
      '--variant',
      'empty-body',
      '--out',
      'out',
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('CAPTURE_FAILED');
    expect(envelope.message).toBe('derived-string');
  });

  it('when historical options are incomplete, should refuse with CAPTURE_ARGS_REQUIRED', async () => {
    // given: one call with neither --from-rid nor --envelope and one with only --from-rid
    // when: fixture capture runs for each
    // then: both refuse with CAPTURE_ARGS_REQUIRED and exit code 1
    const neither = await runFixture(['--out', 'out', '--json']);
    const envelope = envelopeOf(neither);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('CAPTURE_ARGS_REQUIRED');
    expect(envelope.data).toHaveProperty('envelopeKinds');
    expect(envelope.nextActions).toHaveLength(2);
    expect(process.exitCode).toBe(1);

    const onlyRid = await runFixture(['--from-rid', 'r1', '--out', 'out']);
    expect(onlyRid.stderrText()).toContain('CAPTURE_ARGS_REQUIRED');
  });

  it('when the envelope kind is unknown, should refuse with ENVELOPE_UNKNOWN', async () => {
    // given: a historical capture with an unrecognised --envelope value
    // when: fixture capture runs with --json
    // then: the failure envelope lists known kinds and exits 1
    const captured = await runFixture([
      '--from-rid',
      'r1',
      '--sid',
      'demo-sid',
      '--envelope',
      'mystery',
      '--out',
      'out',
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('ENVELOPE_UNKNOWN');
    expect(envelope.message).toContain("unknown envelope kind 'mystery'");
    expect(envelope.data).toHaveProperty('knownKinds');
    expect(envelope.nextActions[0]).toContain('Use one of:');
    expect(process.exitCode).toBe(1);
  });

  it('when the historical source is missing, should report CAPTURE_FAILED', async () => {
    // given: a historical capture for a session with no source artifact
    // when: fixture capture runs with --json
    // then: the missing-source error surfaces as CAPTURE_FAILED and exits 1
    const captured = await runFixture([
      '--from-rid',
      'r1',
      '--sid',
      'missing-sid',
      '--envelope',
      'audit-security',
      '--out',
      'out',
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('CAPTURE_FAILED');
    expect(envelope.message).toContain('source not found');
    expect(envelope.nextActions[0]).toContain('Verify --sid / --envelope');
    expect(process.exitCode).toBe(1);
  });

  it('when a historical capture throws a non-Error, should stringify the failure', async () => {
    // given: captureHistoricalFixture throwing a plain string
    // when: fixture capture runs with valid historical arguments
    // then: the CAPTURE_FAILED message carries the stringified value
    seedArtifact('demo-sid', 'audit/security.md');
    control.historicalThrow = 'hist-string';

    const captured = await runFixture([
      '--from-rid',
      'r1',
      '--sid',
      'demo-sid',
      '--envelope',
      'audit-security',
      '--out',
      'out',
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('CAPTURE_FAILED');
    expect(envelope.message).toBe('hist-string');
  });
});
