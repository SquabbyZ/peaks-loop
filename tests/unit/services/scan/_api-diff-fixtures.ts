// tests/unit/services/scan/_api-diff-fixtures.ts
//
// Fixtures and record-seeding helpers for the api-diff-service unit tests, split
// out of api-diff-service.test.ts (5.0.7). The values are unchanged.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { TmpWorkspace } from '../../_setup/tmp-workspace.js';

export const FIXTURES = fileURLToPath(new URL('../../../fixtures/api-diff/', import.meta.url));
export const JSON_DOC = join(FIXTURES, 'users-api.json');
export const YAML_DOC = join(FIXTURES, 'orders-api.yaml');
export const NOT_OPENAPI = join(FIXTURES, 'not-openapi.json');
export const NO_OPERATIONS = join(FIXTURES, 'no-operations.json');

export const RECORDED_USER_API = [
  'export interface GetUserResponse {',
  '  id: string;',
  '  displayName: string;',
  '  email: string;',
  '}',
  '',
  'export interface CreateUserRequest {',
  '  email: string;',
  '  nickname?: string;',
  '  legacy_opt_in?: boolean;',
  '}',
  ''
].join('\n');

export const RECORDED_ORDER_API = [
  'export interface GetOrderResponse {',
  '  id: string;',
  '  total: number;',
  '  note: string;',
  '  tags: Array<string>;',
  '}',
  ''
].join('\n');

export const MOCK_PLAN = [
  '# Mock plan — user domain',
  '',
  'Strategy: static fixtures (frontend-only mode).',
  '',
  '| file | rationale |',
  '|---|---|',
  '| `src/services/types/user-api.types.ts` | user request/response interfaces |',
  '| `src/services/types/order-api.types.ts` | order response interfaces |',
  ''
].join('\n');

export const HANDOFF = [
  '# Handoff — rid=demo',
  '',
  '## 结论',
  '',
  'nothing here.',
  '',
  '## API Migration',
  '',
  '| mock file | endpoint | status |',
  '|---|---|---|',
  '| `src/services/types/user-api.types.ts` | GET /api/users/{id} | mocked |',
  '| `src/services/types/user-api.types.ts` | POST /api/users | mocked |',
  '| `src/services/types/user-api.types.ts` | DELETE /api/users/{id} | mocked |',
  '',
  '## Next',
  ''
].join('\n');

export function write(root: string, relative: string, content: string): void {
  const file = join(root, relative);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

/** Seeds mock-plan.md + the two recorded interface files + the TXT handoff. */
export function seedRecordedSources(ws: TmpWorkspace): void {
  write(ws.path, '.peaks/_runtime/2026-01-01-session-aaaa/rd/mock-plan.md', MOCK_PLAN);
  write(ws.path, '.peaks/_runtime/2026-01-01-session-aaaa/txt/handoff.md', HANDOFF);
  write(ws.path, 'src/services/types/user-api.types.ts', RECORDED_USER_API);
  write(ws.path, 'src/services/types/order-api.types.ts', RECORDED_ORDER_API);
  write(
    ws.path,
    'src/services/user-service.ts',
    [
      '// adapts the backend snake_case payload',
      'export function readDisplayName(row: { display_name: string }): string {',
      '  return row.display_name;',
      '}',
      ''
    ].join('\n')
  );
}

// ---------------------------------------------------------------------------
// QA repair rid=api-diff-report — every case below asserts an ABSENCE, because
// each of these defects shipped with green tests that only asserted presence.
// ---------------------------------------------------------------------------

export const THINGS_DOC = join(FIXTURES, 'things-api.json');
export const THING_TYPES = 'src/services/types/thing-api.types.ts';
// An operation whose only body field is an OpenAPI `integer`.
export const COUNT_DOC = join(FIXTURES, 'count-api.json');
// Nested `$ref`, `allOf` with sibling properties, and an enum.
export const REFS_DOC = join(FIXTURES, 'refs-api.json');
// OpenAPI 3.1 array `type`, a property-less schema, and an absent `required`.
export const EDGE_DOC = join(FIXTURES, 'edge-api.json');
export const EDGE_TYPES = 'src/services/types/edge-api.types.ts';
