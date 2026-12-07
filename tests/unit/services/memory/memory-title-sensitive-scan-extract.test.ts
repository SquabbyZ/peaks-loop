// tests/unit/services/memory/memory-title-sensitive-scan-extract.test.ts
//
// The real-extract and CLI-envelope halves of
// `memory-title-sensitive-scan.test.ts` (5.0.8 file-size campaign): the title
// scan through `executeProjectMemoryExtract`, and the envelope `peaks memory
// extract` writes. Every case is moved verbatim.
//
// Both sides are still pinned: the accepted title is planned (not refused), a
// credential value still aborts the run, and the CLI names the check and the
// term that fired while the value never appears in the envelope.
//
// Dimensions covered:
//   - integration: the real extract path over a real artifact on disk
//   - a11y:        the envelope's code, message and next action
//   - render:      (omitted — the gate returns nothing of its own; the
//                   envelope it feeds is asserted under a11y)
//   - behavior:    (omitted — the predicate behavior is pinned in the sibling
//                   memory-title-sensitive-scan.test.ts)
//
// Run with:
//   pnpm vitest run tests/unit/services/memory/memory-title-sensitive-scan-extract.test.ts

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Command } from 'commander';

import {
  executeProjectMemoryExtract,
  SENSITIVE_MEMORY_CHECKS
} from '~/src/services/memory/project-memory-service/index';
import { registerMemoryCommand } from '~/src/cli/commands/core/memory-command';
import type { ProgramIO } from '~/src/cli/cli-helpers';

import { declareDimensions } from '../../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/services/memory/memory-title-sensitive-scan-extract.test.ts',
  ['integration', 'a11y'],
  [
    {
      dim: 'render',
      reason:
        'the gate returns nothing and prints nothing of its own; the envelope it feeds is asserted under a11y'
    },
    {
      dim: 'behavior',
      reason:
        'the title/content predicate behavior is pinned in memory-title-sensitive-scan.test.ts'
    }
  ]
);

const START = '<!-- peaks-memory:start -->';
const END = '<!-- peaks-memory:end -->';

describe('Scenario: integration — the real extract path', () => {
  let root: string;
  let artifactPath: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'peaks-c0-title-'));
    mkdirSync(join(root, '.peaks', 'memory'), { recursive: true });
    artifactPath = join(root, 'handoff.md');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function block(title: string, body: string): string {
    return `${START}\ntitle: ${title}\nkind: lesson\n---\n${body}\n${END}`;
  }

  it('when an artifact carries a memory titled after authority, should extract it', () => {
    // given: the reported artifact, on disk
    // when: the real extract path runs
    // then: the memory is planned for writing instead of aborting the extract —
    //       one refused block used to fail the whole run, not just its own file
    writeFileSync(
      artifactPath,
      `${block('Derive from the authority, never re-declare it', 'The capsule is the source of truth.')}\n`,
      'utf8'
    );

    const plan = executeProjectMemoryExtract({
      projectRoot: root,
      artifactPaths: [artifactPath],
      apply: false
    });

    expect(plan.plannedWrites.map((write) => write.memory.title)).toEqual([
      'Derive from the authority, never re-declare it'
    ]);
  });

  it('when an artifact carries a credential value, should abort the extract', () => {
    // given: an artifact with a value the content scanner owns
    // when: the real extract path runs
    // then: it still refuses — the false-refusal fix did not open this path
    writeFileSync(
      artifactPath,
      `${block('Rotate the key quarterly', 'api_key: sk-abcdef1234567890')}\n`,
      'utf8'
    );

    expect(() =>
      executeProjectMemoryExtract({
        projectRoot: root,
        artifactPaths: [artifactPath],
        apply: false
      })
    ).toThrow(new RegExp(SENSITIVE_MEMORY_CHECKS.content));
  });
});

describe('Scenario: a11y — the envelope names the check, and the advice answers it', () => {
  let root: string;
  let artifactPath: string;

  type Envelope = {
    ok: boolean;
    code?: string;
    message?: string;
    nextActions?: string[];
    data?: { check?: string; matchedTerm?: string | null };
  };

  async function runExtract(): Promise<Envelope> {
    const stdout: string[] = [];
    const io: ProgramIO = { stdout: (chunk: string) => stdout.push(chunk), stderr: () => {} };
    const program = new Command();
    registerMemoryCommand(program, io);
    await program.parseAsync(
      ['memory', 'extract', '--json', '--project', root, '--artifact', artifactPath],
      { from: 'user' }
    );
    return JSON.parse(stdout.join('')) as Envelope;
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'peaks-c0-envelope-'));
    mkdirSync(join(root, '.peaks', 'memory'), { recursive: true });
    artifactPath = join(root, 'handoff.md');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    process.exitCode = undefined;
  });

  it('when a prose title is refused, should name the term and stop advising "remove secrets"', async () => {
    // given: a memory whose title IS a credential term — the one case where the
    //        title scan is the only check that can fire
    // when: the CLI runs
    // then: the failure names the check that fired, the term it matched and the
    //       remedy that answers it — the old static "remove secrets" sent the
    //       reader after a value that, by construction, does not exist here
    writeFileSync(
      artifactPath,
      `${START}\ntitle: apiKey\nkind: lesson\n---\nWhere the key comes from.\n${END}\n`,
      'utf8'
    );

    const envelope = await runExtract();

    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('MEMORY_EXTRACT_FAILED');
    expect(envelope.message).toContain(SENSITIVE_MEMORY_CHECKS.title);
    expect(envelope.nextActions).toEqual([
      'Retitle the memory so it is not named after a credential term, then re-run memory extract'
    ]);
    expect(envelope.nextActions?.join(' ')).not.toContain('remove secrets');

    // The term itself reaches the reader through `data`, and NOT through the
    // message. MEASURED, not assumed: `fail()` runs every failure MESSAGE
    // through `redactSensitiveErrorMessage`, whose last pattern
    // (`/\b(?:secret|token|password|api[-_ ]?key)\b/gi`) is a blanket word rule, so
    // the term is stripped out of the prose on the way to the envelope. The
    // term is a word from a fixed vocabulary — never a value — so it rides the
    // field `fail()` does not redact. Pinned from both sides: if the term stops
    // being named, or starts leaking into a message that the redactor owns,
    // this case says so.
    expect(envelope.data?.check).toBe(SENSITIVE_MEMORY_CHECKS.title);
    expect(envelope.data?.matchedTerm).toBe('apikey');
    expect(envelope.message).not.toContain('apikey');
  });

  it('when a credential value is refused, should name the content scan and the rule that matched', async () => {
    // given: a real credential in the body
    // when: the CLI runs
    // then: the advice names the SHAPE that refused, because that is what makes
    //       the refusal checkable
    writeFileSync(
      artifactPath,
      `${START}\ntitle: Rotate the key quarterly\nkind: lesson\n---\napi_key: sk-abcdef1234567890\n${END}\n`,
      'utf8'
    );

    const envelope = await runExtract();

    // This assertion used to require `matchedTerm: null` — the content
    // predicate returned a boolean, so it had no match to report, while the
    // title scan named its term. The two paths are diagnosable the same way
    // now, and the value is still nowhere: the field carries an id from a
    // closed list, never the text.
    expect(envelope.ok).toBe(false);
    expect(envelope.message).toContain(SENSITIVE_MEMORY_CHECKS.content);
    expect(envelope.message).toContain('credential-assignment');
    expect(envelope.nextActions).toEqual([
      'Remove the credential value the "credential-assignment" pattern matched, then re-run memory extract'
    ]);
    expect(envelope.data?.check).toBe(SENSITIVE_MEMORY_CHECKS.content);
    expect(envelope.data?.matchedTerm).toBe('credential-assignment');
    expect(JSON.stringify(envelope)).not.toContain('sk-abcdef1234567890');

    // The advice sentence has to SURVIVE the redactor it agrees with: the
    // catch-all rewrites the words secret / token / password / api-key wherever
    // they appear, so naming the pattern families in their own words arrived as
    // "an [redacted] / [redacted] / [redacted] assignment". Measured on the
    // real CLI, both wordings; this case keeps the surviving one, and the rule
    // ids are spelled from outside that vocabulary for the same reason.
    expect(envelope.message).not.toContain('[redacted]');
    expect(envelope.nextActions?.join(' ')).not.toContain('[redacted]');
  });

  it('when the same title is accepted, should report success with the memory planned', async () => {
    // given: the reported title, whose only sin was a word inside a word
    // when: the CLI runs
    // then: the run succeeds and the memory is planned for writing
    writeFileSync(
      artifactPath,
      `${START}\ntitle: Derive from the authority, never re-declare it\nkind: lesson\n---\nThe capsule is the source of truth.\n${END}\n`,
      'utf8'
    );

    const envelope = await runExtract();

    expect(envelope.ok).toBe(true);
    expect(JSON.stringify(envelope)).toContain('Derive from the authority, never re-declare it');
  });
});
