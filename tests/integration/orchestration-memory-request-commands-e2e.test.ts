// tests/integration/orchestration-memory-request-commands-e2e.test.ts
//
// P2-B.3 orchestration e2e — the `peaks memory …` and `peaks request …`
// sections.
//
// Split out of the single 930-line `orchestration-commands-e2e.test.ts` to
// bring every file in the suite under the 500-line raw cap for the root
// `tests/` tree. Its siblings are `orchestration-commands-e2e.test.ts`
// (`peaks slice …`) and `orchestration-job-commands-e2e.test.ts`; the shared
// spawn helper, envelope type, tmp-project lifecycle and the session/request
// seams live in `_orchestration-commands-harness.ts`. No assertion was moved or
// removed by the split.

import { afterEach, describe, expect, test } from 'vitest';
import {
  FIXTURE_RID,
  FIXTURE_SESSION,
  cleanupProjects,
  makeProject,
  parseEnvelope,
  runCli,
  seedRequestArtifact
} from './_orchestration-commands-harness.js';

afterEach(cleanupProjects);

// ============================================================================
// peaks memory extract / sync / list / search (P2-B.3 orchestration e2e)
// ============================================================================

describe('peaks memory extract (P2-B.3 orchestration e2e)', () => {
  test('dry-run on a self-constructed artifact reports a structured extract verdict (apply:false)', () => {
    const project = makeProject('peaks-p2b3-mem-extract-');
    const artifactPath = seedRequestArtifact(project);
    const result = runCli(
      [
        'memory',
        'extract',
        '--project',
        project,
        '--artifact',
        artifactPath,
        '--dry-run',
        '--json'
      ],
      project
    );
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('memory.extract');
    const data = envelope.data as {
      apply?: boolean;
      plannedWrites?: readonly unknown[];
      writtenFiles?: readonly string[];
      primaryMemoryDir?: string;
    };
    expect(data.apply).toBe(false);
    expect(Array.isArray(data.plannedWrites ?? [])).toBe(true);
    expect((data.writtenFiles ?? []).length).toBe(0);
    expect(typeof data.primaryMemoryDir).toBe('string');
  });
});

describe('peaks memory sync (P2-B.3 orchestration e2e)', () => {
  test('dry-run returns a structured MEMORY_SYNC_FAILED verdict when workspace is inside the project root', () => {
    // The CLI explicitly rejects nested workspace; this is a documented
    // invariant of the sync command (artifact workspace must live OUTSIDE
    // the project root so the back-up never overwrites the source). Assert
    // the rejection is structured (not free-form) so JSON consumers can
    // branch on `code`.
    const project = makeProject('peaks-p2b3-mem-sync-');
    const result = runCli(
      ['memory', 'sync', '--project', project, '--workspace', project, '--dry-run', '--json'],
      project
    );
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.command).toBe('memory.sync');
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('MEMORY_SYNC_FAILED');
    expect(envelope.message).toMatch(/outside the project root/i);
  });
});

describe('peaks memory list (P2-B.3 orchestration e2e)', () => {
  test('on the real repo returns the structured index of memory entries', () => {
    const result = runCli(['memory', 'list', '--json'], process.cwd());
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('memory.list');
    const data = envelope.data as {
      indexPath: string;
      total: number;
      entries: ReadonlyArray<{ name: string; kind: string }>;
    };
    expect(data.total).toBeGreaterThan(0);
    expect(data.entries.length).toBeGreaterThan(0);
    const firstEntry = data.entries[0];
    expect(firstEntry).toBeDefined();
    expect(firstEntry!.name.length).toBeGreaterThan(0);
  });

  test('--kind rule filter narrows the result set to the requested kind', () => {
    const result = runCli(['memory', 'list', '--kind', 'rule', '--json'], process.cwd());
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    const data = envelope.data as {
      entries: ReadonlyArray<{ kind: string }>;
    };
    expect(data.entries.length).toBeGreaterThan(0);
    for (const entry of data.entries) {
      expect(entry.kind).toBe('rule');
    }
  });
});

describe('peaks memory search (P2-B.3 orchestration e2e)', () => {
  test('returns a structured match list with deterministic scores', () => {
    const result = runCli(['memory', 'search', 'peaks', '--limit', '3', '--json'], process.cwd());
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('memory.search');
    const data = envelope.data as {
      query: string;
      total: number;
      matches: ReadonlyArray<{ name: string; kind: string; score: number }>;
    };
    expect(data.query).toBe('peaks');
    expect(data.matches.length).toBeGreaterThan(0);
    const firstMatch = data.matches[0];
    expect(firstMatch).toBeDefined();
    expect(firstMatch!.score).toBeGreaterThanOrEqual(1);
  });
});

describe('peaks memory sediment (P2-B.3 orchestration e2e)', () => {
  test('subcommand is NOT registered (drift pointer)', () => {
    const result = runCli(
      ['memory', 'sediment', '--project', process.cwd(), '--json'],
      process.cwd()
    );
    expect(result.code).not.toBe(0);
    const combined = result.stdout + result.stderr;
    expect(combined).toMatch(/unknown command.*sediment/);
  });
});

describe('peaks memory prune (P2-B.3 orchestration e2e)', () => {
  test('subcommand is NOT registered (drift pointer)', () => {
    const result = runCli(['memory', 'prune', '--project', process.cwd(), '--json'], process.cwd());
    expect(result.code).not.toBe(0);
    const combined = result.stdout + result.stderr;
    expect(combined).toMatch(/unknown command.*prune/);
  });
});

// ============================================================================
// peaks request lint / repair-status / list / show / delete (P2-B.3 orchestration e2e)
// ============================================================================

describe('peaks request lint (P2-B.3 orchestration e2e)', () => {
  test('scans the fixture rid artifact and reports findings with structured envelope', () => {
    const project = makeProject('peaks-p2b3-req-lint-');
    seedRequestArtifact(project);
    const result = runCli(
      [
        'request',
        'lint',
        FIXTURE_RID,
        '--role',
        'rd',
        '--project',
        project,
        '--session-id',
        FIXTURE_SESSION,
        '--json'
      ],
      project
    );
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('request.lint');
    const data = envelope.data as {
      role: string;
      requestId: string;
      path: string;
      totalLines: number;
      findings: ReadonlyArray<{ line: number; reason: string; severity: string }>;
    };
    expect(data.role).toBe('rd');
    expect(data.requestId).toBe(FIXTURE_RID);
    expect(data.totalLines).toBeGreaterThan(0);
    expect(Array.isArray(data.findings)).toBe(true);
  });
});

describe('peaks request repair-status (P2-B.3 orchestration e2e)', () => {
  test('reports cycle count and atCap verdict for the fixture rid', () => {
    const project = makeProject('peaks-p2b3-req-repair-');
    seedRequestArtifact(project);
    const result = runCli(
      [
        'request',
        'repair-status',
        FIXTURE_RID,
        '--project',
        project,
        '--session-id',
        FIXTURE_SESSION,
        '--json'
      ],
      project
    );
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('request.repair-status');
    const data = envelope.data as {
      requestId: string;
      sessionId: string;
      cycleCount: number;
      maxCycles: number;
      remaining: number;
      atCap: boolean;
      blocked: boolean;
      entries: readonly unknown[];
    };
    expect(data.requestId).toBe(FIXTURE_RID);
    expect(data.maxCycles).toBe(3);
    expect(data.atCap).toBe(false);
    expect(Array.isArray(data.entries)).toBe(true);
  });
});

describe('peaks request list (P2-B.3 orchestration e2e)', () => {
  test('lists per-request artifacts under the session scoped to role=rd', () => {
    const project = makeProject('peaks-p2b3-req-list-');
    seedRequestArtifact(project);
    const result = runCli(
      [
        'request',
        'list',
        '--project',
        project,
        '--session-id',
        FIXTURE_SESSION,
        '--role',
        'rd',
        '--json'
      ],
      project
    );
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('request.list');
    const data = envelope.data as {
      count: number;
      items: ReadonlyArray<{ role: string; requestId: string }>;
    };
    expect(data.count).toBeGreaterThan(0);
    expect(data.items.length).toBe(data.count);
    for (const item of data.items) {
      expect(item.role).toBe('rd');
    }
  });
});

describe('peaks request show (P2-B.3 orchestration e2e)', () => {
  test('shows the fixture rid artifact with a structured envelope', () => {
    const project = makeProject('peaks-p2b3-req-show-');
    seedRequestArtifact(project);
    const result = runCli(
      [
        'request',
        'show',
        FIXTURE_RID,
        '--role',
        'rd',
        '--project',
        project,
        '--session-id',
        FIXTURE_SESSION,
        '--json'
      ],
      project
    );
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('request.show');
    const data = envelope.data as {
      role: string;
      requestId: string;
      path: string;
      state: string;
    };
    expect(data.role).toBe('rd');
    expect(data.requestId).toBe(FIXTURE_RID);
    expect(data.state.length).toBeGreaterThan(0);
    expect(data.path).toContain(FIXTURE_RID);
  });
});

describe('peaks request delete (P2-B.3 orchestration e2e)', () => {
  test('subcommand is NOT registered — skip destructive test (drift pointer)', () => {
    // The brief explicitly skips destructive tests; we only assert the
    // documented subcommand is NOT registered so a future addition gets
    // surfaced as a structured verdict rather than a silent delete.
    const result = runCli(
      ['request', 'delete', FIXTURE_RID, '--project', process.cwd(), '--json'],
      process.cwd()
    );
    expect(result.code).not.toBe(0);
    const combined = result.stdout + result.stderr;
    expect(combined).toMatch(/unknown command.*delete/);
  });
});
