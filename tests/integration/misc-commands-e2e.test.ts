// tests/integration/misc-commands-e2e.test.ts
//
// P2-B.6 misc e2e — the `peaks prd handoff show`, `peaks release …` and
// `peaks prd check-blocks` sections.
//
// Split out of the single 664-line `misc-commands-e2e.test.ts` to bring every
// file in the suite under the 500-line raw cap for the root `tests/` tree. Its
// sibling is `misc-runtime-commands-e2e.test.ts` (codegraph / playwright /
// polyrepo / classify / evolution / mut / fork / fixture / doctor / ecc / bee /
// perf); the shared spawn helper and tmp-project lifecycle live in
// `_misc-commands-harness.ts`, and both files keep using the one envelope
// parser in `_envelope-parser.ts`. No assertion was moved or removed by the
// split.

import { afterEach, describe, expect, test } from 'vitest';
import { parseCliEnvelope } from './_envelope-parser.js';
import { REPO, cleanupProjects, makeProject, runCli } from './_misc-commands-harness.js';

afterEach(cleanupProjects);

// ============================================================================
// peaks prd handoff show (P2-B.6 misc e2e) — passthrough read primitive
// ============================================================================

describe('peaks prd handoff show (P2-B.6 misc e2e)', () => {
  test('returns a typed MISSING_REQUIRED_OPTION envelope (--path is required)', () => {
    // Was `UNHANDLED_ERROR`. A `.requiredOption()` the caller omitted is not an
    // unhandled error — it is the single most actionable thing the CLI can be
    // told, and the old envelope said only "command: cli" with empty
    // nextActions. See `src/cli/index.ts` (`commander.missingMandatoryOptionValue`).
    const project = makeProject('peaks-p2b6-prd-show-');
    const result = runCli(['prd', 'handoff', 'show', '--project', project, '--json'], project);
    expect(result.code).not.toBe(0);
    const envelope = parseCliEnvelope(result);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('MISSING_REQUIRED_OPTION');
    // The two facts the caller needs: WHICH command, and WHICH option (with the
    // option's own declared values — `--path <file>` is the declaration).
    expect(envelope.command).toBe('prd handoff show');
    expect(envelope.message).toContain('--path <file>');
    expect(envelope.nextActions.length).toBeGreaterThan(0);
    expect(envelope.nextActions.join('\n')).toContain('--path <file>');
  });
});

// ============================================================================
// peaks release canary (P2-B.6 misc e2e) — same gate, a different command
// ============================================================================

describe('peaks release canary (P2-B.6 misc e2e)', () => {
  test('returns a typed MISSING_REQUIRED_OPTION envelope (--percent is required)', () => {
    // Pinned for a SECOND command on purpose: the fix lives in the CLI's one
    // error exit, so it has to hold for every `.requiredOption()` in the tree,
    // not just the one that happened to be reported.
    const project = makeProject('peaks-p2b6-release-canary-');
    const result = runCli(['release', 'canary', '--project', project, '--json'], project);
    expect(result.code).not.toBe(0);
    const envelope = parseCliEnvelope(result);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('MISSING_REQUIRED_OPTION');
    expect(envelope.command).toBe('release canary');
    expect(envelope.message).toContain('--percent <10|50>');
    expect(envelope.nextActions.length).toBeGreaterThan(0);
  });
});

// ============================================================================
// peaks prd check-blocks (P2-B.6 misc e2e)
// ============================================================================

describe('peaks prd check-blocks (P2-B.6 misc e2e)', () => {
  test('returns a structured envelope with findings[] when given an empty project', () => {
    const project = makeProject('peaks-p2b6-prd-cb-');
    const result = runCli(
      ['prd', 'check-blocks', '2026-07-25-p2-b6-prd-fixture', '--project', project, '--json'],
      project
    );
    // `prd.check-blocks` exits 1 (not 0) when its findings include missing
    // required blocks — that's exactly the contract we want to verify.
    expect(result.code).not.toBe(0);
    const envelope = parseCliEnvelope(result);
    expect(envelope.command).toBe('prd.check-blocks');
    expect(envelope.ok).toBe(true);
    const data = envelope.data as {
      findings?: ReadonlyArray<{
        block?: number;
        name?: string;
        required?: boolean;
        present?: boolean;
      }>;
      artifactPath?: string;
    };
    expect(Array.isArray(data.findings)).toBe(true);
    expect((data.findings ?? []).length).toBeGreaterThan(0);
  });
});

// ============================================================================
// peaks prd-blocks (P2-B.6 misc e2e) — drift pointer (top-level command does not exist; surface is `peaks prd check-blocks`)
// ============================================================================

describe('peaks prd-blocks top-level (P2-B.6 misc e2e)', () => {
  test('returns COMMAND_NOT_FOUND envelope (drift: actual surface is `peaks prd check-blocks`)', () => {
    const result = runCli(['prd-blocks', '--json'], REPO);
    expect(result.code).not.toBe(0);
    const envelope = parseCliEnvelope(result);
    expect(envelope.code).toBe('COMMAND_NOT_FOUND');
  });
});

// ============================================================================
// peaks release pack (P2-B.6 misc e2e) — drift pointer
// ============================================================================

describe('peaks release pack (P2-B.6 misc e2e)', () => {
  test('returns COMMAND_NOT_FOUND envelope (drift: actual subcommands are plan / canary / promote / watch / done / rollback / hotfix)', () => {
    const result = runCli(['release', 'pack', '--json'], REPO);
    expect(result.code).not.toBe(0);
    const envelope = parseCliEnvelope(result);
    expect(envelope.code).toBe('COMMAND_NOT_FOUND');
  });
});

// ============================================================================
// peaks release publish (P2-B.6 misc e2e) — drift pointer
// ============================================================================

describe('peaks release publish (P2-B.6 misc e2e)', () => {
  test('returns COMMAND_NOT_FOUND envelope (drift: actual release surface is the canary state machine, not publish)', () => {
    const result = runCli(['release', 'publish', '--json'], REPO);
    expect(result.code).not.toBe(0);
    const envelope = parseCliEnvelope(result);
    expect(envelope.code).toBe('COMMAND_NOT_FOUND');
  });
});

// ============================================================================
// peaks release status (P2-B.6 misc e2e) — drift pointer (uses `release watch` instead)
// ============================================================================

describe('peaks release status (P2-B.6 misc e2e)', () => {
  test('returns COMMAND_NOT_FOUND envelope (drift: actual surface is `peaks release watch`)', () => {
    const result = runCli(['release', 'status', '--json'], REPO);
    expect(result.code).not.toBe(0);
    const envelope = parseCliEnvelope(result);
    expect(envelope.code).toBe('COMMAND_NOT_FOUND');
  });
});

// ============================================================================
// peaks release plan (P2-B.6 misc e2e) — actual surface (no --apply)
// ============================================================================

describe('peaks release plan (P2-B.6 misc e2e)', () => {
  test('returns a structured release.plan envelope in an empty tmp project', () => {
    const project = makeProject('peaks-p2b6-release-plan-');
    const result = runCli(
      ['release', 'plan', '4.0.0-p2b6-fixture', '--project', project, '--json'],
      project
    );
    expect(result.code).toBe(0);
    const envelope = parseCliEnvelope(result);
    expect(envelope.command).toBe('release.plan');
    // On an empty tmp project, release.plan writes a planned release and returns ok:true.
    // On a real repo where an active release exists, it returns ok:false with a structured error.
    if (envelope.ok) {
      const data = envelope.data as { version?: string; currentStage?: string };
      expect(data.version).toBe('4.0.0-p2b6-fixture');
    } else {
      expect(envelope.code).toBeTruthy();
    }
  });
});
