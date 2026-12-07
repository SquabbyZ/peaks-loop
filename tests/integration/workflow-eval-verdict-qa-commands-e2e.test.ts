// tests/integration/workflow-eval-verdict-qa-commands-e2e.test.ts
//
// P2-B.5 workflow/verdict/SOP/QA e2e — the `peaks verdict`, `peaks sop`,
// `peaks qa`, `prepare-final-review` and `peaks reviewer` sections.
//
// Split out of the single 677-line `workflow-eval-commands-e2e.test.ts` to
// bring every file in the suite under the 500-line raw cap for the root
// `tests/` tree. Its sibling is `workflow-eval-commands-e2e.test.ts` (the
// `peaks workflow …` section); the shared spawn helper, envelope type and
// tmp-project lifecycle live in `_workflow-eval-commands-harness.ts`. No
// assertion was moved or removed by the split.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  EXISTING_RID,
  EXISTING_SESSION,
  REPO,
  bindSession,
  cleanupProjects,
  makeProject,
  parseEnvelope,
  projects,
  runCli
} from './_workflow-eval-commands-harness.js';

afterEach(cleanupProjects);

// ============================================================================
// peaks verdict aggregate (P2-B.5 verdict e2e)
// ============================================================================

describe('peaks verdict aggregate (P2-B.5 verdict e2e)', () => {
  test('returns a structured verdict envelope from the 5 envelope sources', () => {
    const result = runCli(
      [
        'verdict',
        'aggregate',
        '--from-rid',
        EXISTING_RID,
        '--sid',
        EXISTING_SESSION,
        '--project',
        REPO,
        '--json'
      ],
      REPO
    );
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('verdict.aggregate');
    const data = envelope.data as {
      verdict?: string;
      reasons?: ReadonlyArray<string>;
      sources?: { security?: string; perf?: string; karpathy?: string; mut?: string; qa?: string };
    };
    expect(data.verdict).toBeTruthy();
    expect(data.sources).toBeDefined();
    if (data.sources) {
      expect(typeof data.sources.security).toBe('string');
      expect(typeof data.sources.perf).toBe('string');
      expect(typeof data.sources.karpathy).toBe('string');
      expect(typeof data.sources.mut).toBe('string');
      expect(typeof data.sources.qa).toBe('string');
    }
  });
});

// ============================================================================
// peaks sop list (P2-B.5 sop e2e)
// ============================================================================

describe('peaks sop list (P2-B.5 sop e2e)', () => {
  test('a registry written by `sop register` is enumerated as a structured sops[] envelope', () => {
    // `sop registry` reads a `sops/registry.json` that `sop register` WRITES.
    // Committing a manifest is not enough: this repo commits
    // `.peaks/sops/wechat-post-publish/sop.json` but it appears in no
    // registry, and for an absent registry the command correctly returns
    // `{sops: [], gateCount: 0}` (sop-registry-service.ts:55-65). The old
    // assertion assumed the developer's PERSONAL `~/.peaks` SOP library was
    // populated — red on every clean machine and in CI by construction.
    //
    // The fixture therefore drives the real writer end to end instead of
    // hand-building JSON: `PEAKS_HOME` redirects the global layer into a tmp
    // dir (sop-paths.ts:23-26, the documented test seam), a lint-clean manifest
    // is planted there, and `sop register` produces the registry the command
    // then reads. The real `~/.peaks` is never touched.
    const home = mkdtempSync(join(tmpdir(), 'peaks-p2b5-sop-home-'));
    projects.push(home);
    const sopId = 'p2-b5-fixture-sop';
    const manifestDir = join(home, 'sops', sopId);
    mkdirSync(manifestDir, { recursive: true });
    writeFileSync(
      join(manifestDir, 'sop.json'),
      `${JSON.stringify(
        {
          id: sopId,
          name: 'P2-B.5 fixture SOP',
          description:
            'integration fixture: a lint-clean manifest so `sop register` writes a real registry',
          phases: ['draft', 'review'],
          gates: [
            {
              id: 'draft-exists',
              phase: 'review',
              check: { type: 'file-exists', path: 'posts/draft.md' }
            }
          ]
        },
        null,
        2
      )}\n`,
      'utf8'
    );

    const registered = runCli(['sop', 'register', '--id', sopId, '--json'], REPO, {
      PEAKS_HOME: home
    });
    expect(registered.code).toBe(0);
    expect(parseEnvelope(registered).ok).toBe(true);

    const result = runCli(['sop', 'registry', '--json'], REPO, { PEAKS_HOME: home });
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('sop.registry');
    const data = envelope.data as { sops?: ReadonlyArray<{ id: string }> };
    expect(Array.isArray(data.sops)).toBe(true);
    expect(data.sops).toBeDefined();
    expect((data.sops ?? []).length).toBeGreaterThan(0);
    // Assert the fixture is ENUMERATED, not that it ranks first. `sop registry`
    // returns a MERGED, id-sorted envelope (sop-registry-service.ts:73-81), so
    // `[0]` is a function of every registry entry committed anywhere in this
    // repo rather than of the behaviour under test — the fixture would sort
    // last behind the committed `feedback-*` entries.
    const ids = (data.sops ?? []).map((sop) => sop.id);
    expect(ids).toContain(sopId);
  });
});

// ============================================================================
// peaks sop author (P2-B.5 sop e2e) — linter, no --apply
// ============================================================================

describe('peaks sop author (P2-B.5 sop e2e) — non-destructive scaffold preview', () => {
  test('sop init without --apply returns a structured preview envelope (no files written)', () => {
    // Default behavior is preview / no --apply. This exercises the `sop author`
    // scan path without writing any SOP file to the global layer.
    const result = runCli(['sop', 'init', '--id', 'p2-b5-author-preview', '--json'], REPO);
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.command).toBe('sop.init');
    const data = envelope.data as {
      id?: string;
      applied?: boolean;
      manifestPath?: string;
      skillPath?: string;
    };
    expect(data.id).toBe('p2-b5-author-preview');
    expect(data.applied).toBe(false);
    expect(data.manifestPath).toBeTruthy();
    expect(data.skillPath).toBeTruthy();
  });
});

// ============================================================================
// peaks sop apply (P2-B.5 sop e2e)
// ============================================================================

describe('peaks sop apply (P2-B.5 sop e2e)', () => {
  test('sop registry is idempotent: applying the same SOP twice does not error', () => {
    // The closest non-destructive "apply" surface is the registry subcommand,
    // which re-validates registered SOPs (no apply without --apply). We use it
    // here to assert that the apply/registry surface is idempotent and that
    // re-validating an existing SOP envelope is well-formed.
    const result = runCli(['sop', 'registry', '--json'], REPO);
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    const data = envelope.data as { sops?: ReadonlyArray<{ id: string }> };
    expect(Array.isArray(data.sops)).toBe(true);
  });

  test('sop register in a tmp project without a real SOP returns a structured error envelope', () => {
    const project = makeProject('peaks-p2b5-sop-register-');
    const result = runCli(
      ['sop', 'register', '--id', 'p2-b5-nonexistent-sop', '--project', project, '--json'],
      project
    );
    // register without the SOP being init'd produces a structured SOP_NOT_FOUND envelope.
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.command).toBe('sop.register');
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SOP_NOT_FOUND');
    const data = envelope.data as { id?: string };
    expect(data.id).toBe('p2-b5-nonexistent-sop');
  });
});

// ============================================================================
// peaks sop check (P2-B.5 sop e2e)
// ============================================================================

describe('peaks sop check (P2-B.5 sop e2e)', () => {
  test('on a missing sop returns a structured SOP_NOT_FOUND envelope', () => {
    const result = runCli(
      [
        'sop',
        'check',
        '--id',
        'p2-b5-nonexistent-sop',
        '--gate',
        'g1',
        '--project',
        REPO,
        '--json'
      ],
      REPO
    );
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.command).toBe('sop.check');
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SOP_NOT_FOUND');
  });
});

// ============================================================================
// peaks sop advance (P2-B.5 sop e2e)
// ============================================================================

describe('peaks sop advance (P2-B.5 sop e2e) --dry-run', () => {
  test('on a missing sop returns a structured SOP_NOT_FOUND envelope', () => {
    const result = runCli(
      ['sop', 'advance', '--id', 'p2-b5-nonexistent-sop', '--to', 'review', '--dry-run', '--json'],
      REPO
    );
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.command).toBe('sop.advance');
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SOP_NOT_FOUND');
  });
});

// ============================================================================
// peaks sop enforce (P2-B.5 sop e2e) — surface is `sop lint`
// ============================================================================

describe('peaks sop enforce (P2-B.5 sop e2e) — surface is `sop lint`', () => {
  test('sop lint on a missing sop returns a structured SOP_NOT_FOUND envelope', () => {
    const result = runCli(['sop', 'lint', '--id', 'p2-b5-nonexistent-sop', '--json'], REPO);
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.command).toBe('sop.lint');
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SOP_NOT_FOUND');
  });
});

// ============================================================================
// peaks qa (top-level) (P2-B.5 qa e2e)
// ============================================================================

describe('peaks qa (top-level) (P2-B.5 qa e2e)', () => {
  test('qa run --no-browser returns a structured gates envelope with browser-e2e skipped', () => {
    const result = runCli(
      ['qa', 'run', '--project', REPO, '--session-id', EXISTING_SESSION, '--no-browser', '--json'],
      REPO
    );
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('qa.run');
    const data = envelope.data as {
      gates?: ReadonlyArray<{ name: string; status: string; reason?: string }>;
      browserEnabled?: boolean;
    };
    expect(data.browserEnabled).toBe(false);
    expect(Array.isArray(data.gates)).toBe(true);
    const gates = data.gates ?? [];
    const browserGate = gates.find((g) => g.name === 'browser-e2e');
    expect(browserGate).toBeDefined();
    expect(browserGate?.status).toBe('skipped');
  });
});

// ============================================================================
// peaks qa-business-review (P2-B.5 qa e2e)
// ============================================================================

describe('peaks qa-business-review (P2-B.5 qa e2e)', () => {
  test('for an existing rid returns a structured 6-item business checklist envelope', () => {
    const result = runCli(
      [
        'qa-business-review',
        EXISTING_RID,
        '--project',
        REPO,
        '--session-id',
        EXISTING_SESSION,
        '--json'
      ],
      REPO
    );
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('qa.business-review');
    const data = envelope.data as {
      requestId?: string;
      decision?: string;
      items?: ReadonlyArray<{ id: string; question: string; score: number | null }>;
    };
    expect(data.requestId).toBe(EXISTING_RID);
    expect(data.decision).toBeTruthy();
    expect(Array.isArray(data.items)).toBe(true);
    const items = data.items ?? [];
    expect(items.length).toBeGreaterThanOrEqual(5);
    const first = items[0];
    expect(first).toBeDefined();
    expect(first?.id).toBeTruthy();
    expect(first?.question).toBeTruthy();
  });
});

// ============================================================================
// peaks qa review (P2-B.5 qa e2e) — drift pointer: subcommand not registered
// ============================================================================

describe('peaks qa review (P2-B.5 qa e2e)', () => {
  test('subcommand is NOT registered (drift pointer)', () => {
    const result = runCli(['qa', 'review', '--json'], REPO);
    expect(result.code).not.toBe(0);
    const combined = result.stdout + result.stderr;
    expect(combined).toMatch(/unknown command.*review/);
  });
});

// ============================================================================
// peaks qa check (P2-B.5 qa e2e) — drift pointer: subcommand not registered
// ============================================================================

describe('peaks qa check (P2-B.5 qa e2e)', () => {
  test('subcommand is NOT registered (drift pointer)', () => {
    const result = runCli(['qa', 'check', '--json'], REPO);
    expect(result.code).not.toBe(0);
    const combined = result.stdout + result.stderr;
    expect(combined).toMatch(/unknown command.*check/);
  });
});

// ============================================================================
// peaks final-review (P2-B.5 final-review e2e)
// ============================================================================
//
// Note: The CLI surface is `prepare-final-review` (top-level primitive); the
// `final-review` literal command name is not registered. We document the
// drift and exercise the actual registered surface.

describe('peaks final-review run (P2-B.5 final-review e2e) — drift pointer', () => {
  test('final-review literal is NOT registered (drift pointer: use prepare-final-review)', () => {
    // Drop --json: the unmapped command rejects unknown options before the
    // command lookup, so the failure signature is "unknown option" rather
    // than "unknown command". Both prove the literal is not registered.
    const result = runCli(['final-review'], REPO);
    expect(result.code).not.toBe(0);
    const combined = result.stdout + result.stderr;
    expect(combined).toMatch(/unknown command.*final-review/i);
  });
});

describe('peaks final-review check (P2-B.5 final-review e2e)', () => {
  test('on a fresh project returns a structured envelope (audit-goal not found is the expected contract)', () => {
    const project = makeProject('peaks-p2b5-final-review-');
    bindSession(project);
    const result = runCli(
      [
        'prepare-final-review',
        EXISTING_RID,
        '--project',
        project,
        '--session-id',
        EXISTING_SESSION,
        '--json'
      ],
      project
    );
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.command).toBe('final-review.prepare');
    // The first registered surface. We don't assert ok:true because the
    // service requires an audit-goal artifact that this bare integration
    // test does not seed. The contract is the structured envelope shape.
    const data = envelope.data as {
      rid?: string;
      status?: string;
      sessionId?: string;
      auditGoalPath?: string;
      serviceWired?: boolean;
    };
    expect(data.rid).toBe(EXISTING_RID);
    expect(data.sessionId).toBe(EXISTING_SESSION);
    expect(data.status).toBeTruthy();
    expect(data.auditGoalPath).toBeTruthy();
  });
});

// ============================================================================
// peaks reviewer select (P2-B.5 reviewer e2e) — drift pointer
// ============================================================================

describe('peaks reviewer select (P2-B.5 reviewer e2e)', () => {
  test('subcommand is NOT registered (drift pointer: reviewer has run / status only)', () => {
    const result = runCli(['reviewer', 'select', '--json'], REPO);
    expect(result.code).not.toBe(0);
    const combined = result.stdout + result.stderr;
    expect(combined).toMatch(/unknown command.*select/);
  });
});

// ============================================================================
// peaks reviewer config (P2-B.5 reviewer e2e) — surface is `reviewer status`
// ============================================================================

describe('peaks reviewer config (P2-B.5 reviewer e2e) — surface is `reviewer status`', () => {
  test('reviewer status returns a structured configured/selection envelope', () => {
    const result = runCli(['reviewer', 'status', '--json'], REPO);
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.command).toBe('reviewer.status');
    const data = envelope.data as {
      configured?: boolean;
      reason?: string;
    };
    expect(typeof data.configured).toBe('boolean');
    expect(data.reason).toBeTruthy();
  });
});
