import { afterEach, describe, expect, it } from 'vitest';
import { Command } from 'commander';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerApiCheckCommands } from '../../../../src/cli/commands/api-check-commands.js';
import { registerDbCheckCommands } from '../../../../src/cli/commands/db-check-commands.js';
import { ruleTimestamps } from '../../../../src/services/api-check/api-check-rules-contract.js';
import { MAX_API_DOCUMENT_BYTES } from '../../../../src/services/api-check/api-check-document.js';
import { unsafeMigrationReason } from '../../../../src/services/db-check/db-check-sql-safety.js';
import { loadApiDocument } from '../../../../src/services/scan/api-diff-openapi-schema-read.js';

const FIXTURES = fileURLToPath(new URL('../../../fixtures/db-check/', import.meta.url));

type Envelope = { ok: boolean; code?: string; message?: string; data: Record<string, unknown> };

async function runJson(
  register: (program: Command, io: { stdout(s: string): void; stderr(s: string): void }) => void,
  args: string[]
): Promise<{ exitCode: number | undefined; parsed: Envelope }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  register(program, io);
  await program.parseAsync([...args, '--json'], { from: 'user' });
  return {
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined,
    parsed: JSON.parse(captured.text()) as Envelope
  };
}

function deeplyNestedSchema(depth: number): Record<string, unknown> {
  let schema: Record<string, unknown> = {
    type: 'object',
    additionalProperties: false,
    properties: {}
  };
  for (let level = 0; level < depth; level += 1) {
    schema = { type: 'object', additionalProperties: false, properties: { child: schema } };
  }
  return schema;
}

describe('api/db check hardening', () => {
  const ws = withTmpWorkspacePerTest('peaks-api-db-hardening-');

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('when a migration carries a SQLite escape hatch, should refuse it by name', () => {
    // given: one migration statement per escape hatch the checker must refuse
    // when: the safety gate scans each script
    // then: every form is refused with a reason that names it
    const cases: [string, RegExp][] = [
      ["ATTACH DATABASE '/tmp/evil.db' AS evil;", /ATTACH/],
      ['DETACH DATABASE evil;', /DETACH/],
      ["VACUUM INTO '/tmp/copy.db';", /VACUUM INTO/],
      ["SELECT load_extension('/tmp/evil.so');", /load_extension/],
      ['PRAGMA writable_schema = 1;', /writable_schema/],
      ["PRAGMA temp_store_directory = '/tmp/evil';", /temp_store_directory/],
      ["PRAGMA main.journal_mode = '/tmp/evil';", /file path/]
    ];
    for (const [sql, reason] of cases) {
      const refusal = unsafeMigrationReason(sql);
      expect(refusal).not.toBeNull();
      expect(refusal).toMatch(reason);
    }
  });

  it('when a migration is ordinary DDL or a path-free PRAGMA, should allow it', () => {
    // given: safe migrations, including a default value that spells "attach"
    // when: the safety gate scans each script
    // then: none of them is refused
    expect(
      unsafeMigrationReason('CREATE TABLE t (id INTEGER);\nDROP TABLE IF EXISTS t;')
    ).toBeNull();
    expect(unsafeMigrationReason('PRAGMA foreign_keys = ON;')).toBeNull();
    expect(
      unsafeMigrationReason("CREATE TABLE t (note TEXT NOT NULL DEFAULT 'attach');")
    ).toBeNull();
  });

  it('when a migration ATTACHes outside the temp database, should exit 2 and never create it', async () => {
    // given: the malicious fixture copied into the workspace with a workspace target
    // when: db check evaluates the tree
    // then: the check refuses (exit 2) and the attach target is never created
    const tree = join(ws().path, 'malicious-migrations');
    const attached = join(ws().path, 'attached.db');
    const template = readFileSync(join(FIXTURES, 'malicious-attach', '001_attach.up.sql'), 'utf8');
    mkdirSync(tree, { recursive: true });
    writeFileSync(
      join(tree, '001_attach.up.sql'),
      template.replace('__TARGET__', attached.replace(/\\/g, '/'))
    );

    const { exitCode, parsed } = await runJson(registerDbCheckCommands, [
      'db',
      'check',
      tree,
      '--project',
      ws().path
    ]);

    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('DB_CHECK_UNEVALUABLE');
    expect(parsed.message).toContain('ATTACH');
    expect(existsSync(attached)).toBe(false);
  });

  it('when a document exceeds the 10 MiB byte cap, should exit 2 before parsing', async () => {
    // given: a file one byte above the document byte cap
    // when: api check reads it
    // then: the cap is refused as unevaluable and the message names the cap
    const huge = join(ws().path, 'huge-openapi.json');
    writeFileSync(huge, Buffer.alloc(MAX_API_DOCUMENT_BYTES + 1, 0x7b));

    const { exitCode, parsed } = await runJson(registerApiCheckCommands, [
      'api',
      'check',
      huge,
      '--project',
      ws().path
    ]);

    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('API_CHECK_UNEVALUABLE');
    expect(parsed.message).toContain(String(MAX_API_DOCUMENT_BYTES));
  });

  it('when a document exceeds the old 10 MiB cap, should still read it through the scan api-diff path', () => {
    // given: an OpenAPI document above the api-check byte cap
    // when: the shared `scan api-diff` reader loads it without an opt-in cap
    // then: it parses (the cap stays scoped to `peaks api check`)
    const huge = join(ws().path, 'scan-huge-openapi.json');
    const document = {
      openapi: '3.1.0',
      info: { title: 'Huge', version: '1.0.0', description: 'x'.repeat(MAX_API_DOCUMENT_BYTES) },
      paths: {
        '/v1/things': {
          get: { responses: { '200': { description: 'OK' } } }
        }
      }
    };
    writeFileSync(huge, JSON.stringify(document));

    const parsed = loadApiDocument(huge);

    expect(parsed.operations).toHaveLength(1);
    expect(parsed.openapi).toBe('3.1.0');
  }, 30_000);

  it('when a response schema nests beyond 200 levels, should exit 2 as unevaluable', async () => {
    // given: an OpenAPI document whose response schema nests 210 levels deep
    // when: api check walks the schema tree
    // then: the depth cap refuses it instead of recursing without bound
    const deep = join(ws().path, 'deep-openapi.json');
    const document = {
      openapi: '3.1.0',
      info: { title: 'Deep', version: '1.0.0' },
      paths: {
        '/v1/deep': {
          get: {
            responses: {
              '200': {
                description: 'OK',
                content: { 'application/json': { schema: deeplyNestedSchema(210) } }
              }
            }
          }
        }
      }
    };
    writeFileSync(deep, JSON.stringify(document));

    const { exitCode, parsed } = await runJson(registerApiCheckCommands, [
      'api',
      'check',
      deep,
      '--project',
      ws().path
    ]);

    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('API_CHECK_UNEVALUABLE');
    expect(parsed.message).toContain('200-level depth cap');
  });

  it('when a timestamp example is longer than 80 characters, should not echo it whole', () => {
    // given: a timestamp field whose example is 200 characters long
    // when: API012 evaluates the document
    // then: the message carries only the 80-character preview
    const longExample = `x${'y'.repeat(199)}`;
    const document = {
      paths: {
        '/v1/items': {
          get: {
            responses: {
              '200': {
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      additionalProperties: false,
                      properties: {
                        createdAt: { type: 'string', format: 'date-time', example: longExample }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    };

    const violations = ruleTimestamps(document);
    const message = violations[0]?.message ?? '';

    expect(violations).toHaveLength(1);
    expect(message).not.toContain(longExample);
    expect(message).toContain(`x${'y'.repeat(79)}…`);
  });
});
