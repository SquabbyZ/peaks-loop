// tests/unit/cli/commands/_web-commands-helpers.ts
//
// Shared fixtures for the two halves of `web-commands*.test.ts`: the loopback
// stub daemon, the S1 payload shapes and the commander driver. Extracted from
// the spec so each half stays under the 500 raw-line test cap. The mutable
// per-test state (`workspace`, `daemon`, `responseFor`, `rawBody`) deliberately
// STAYED in each spec, because the hooks and the `vi.mock` hoisting are per
// FILE.
//
// Not a spec: the leading `_` keeps it out of vitest's `*.test.ts` glob.

import { createServer, type Server } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Command } from 'commander';

import { makeCapturedIo } from '../../_setup/io.js';
import { registerWebCommands } from '../../../../src/cli/commands/web-commands.js';

export const SESSION_ID = '2026-09-10-session-528a63';
export const UNTRUSTED_BEGIN = '===UNTRUSTED-PAGE-CONTENT-BEGIN===';
export const UNTRUSTED_END = '===UNTRUSTED-PAGE-CONTENT-END===';
export const MARKER_REMOVED = '[PAGE-CONTENT-MARKER-REMOVED]';
/** begin + notice + end + the separator newlines, measured. */
export const ENVELOPE_OVERHEAD_BYTES = 400;

export interface StubRequest {
  readonly op: string;
  readonly args: Record<string, unknown>;
  readonly authorization: string | undefined;
}

export interface StubDaemon {
  readonly port: number;
  readonly token: string;
  readonly requests: StubRequest[];
  close(): Promise<void>;
}

export function startStubDaemon(
  respond: (op: string) => Record<string, unknown>,
  getRawBody: () => string | null = () => null
): Promise<StubDaemon> {
  const token = 'stub-token';
  const requests: StubRequest[] = [];
  const server: Server = createServer((request, response) => {
    if (request.url === '/health') {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.end('ok');
      return;
    }
    let body = '';
    request.on('data', (chunk) => {
      body += String(chunk);
    });
    request.on('end', () => {
      const parsed = JSON.parse(body === '' ? '{}' : body) as {
        op?: unknown;
        args?: Record<string, unknown>;
      };
      const op = typeof parsed.op === 'string' ? parsed.op : '';
      requests.push({ op, args: parsed.args ?? {}, authorization: request.headers.authorization });
      response.writeHead(200, { 'content-type': 'application/json' });
      // A raw body lets a test make the daemon answer with a non-JSON payload,
      // which is how the CLI's own catch path is reached.
      const rawBody = getRawBody();
      response.end(rawBody ?? JSON.stringify(respond(op)));
    });
  });
  return new Promise((resolveServer) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      resolveServer({
        port,
        token,
        requests,
        close: () =>
          new Promise((resolveClose) => {
            server.close(() => resolveClose());
          })
      });
    });
  });
}

export function envelope(data: Record<string, unknown>): Record<string, unknown> {
  return { ok: true, data, code: null, message: null, warnings: [], nextActions: [] };
}

export function defaultPayload(op: string): Record<string, unknown> {
  switch (op) {
    case 'open':
      return { url: 'https://example.test/', title: 'Example Domain' };
    case 'text':
      return { text: 'visible text', truncated: false, droppedBytes: 0 };
    case 'snap':
      return {
        snapshot: '- heading "T1 Fixture"',
        droppedNodes: 3,
        depthCapped: false,
        nodeCapped: true,
        truncated: false,
        droppedBytes: 0
      };
    case 'click':
      return { result: 'clicked #submit (page: Example Domain)' };
    case 'metrics':
      return { available: false, reason: 'no-observation-window', values: null };
    default:
      return { result: 'ok' };
  }
}

export const shotFilePath = (root: string): string =>
  join(root, '.peaks', '_runtime', SESSION_ID, 'web', 'shot-20260910T090312345Z.png');

export function seedWorkspace(root: string): void {
  mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
  // A safe project config marker is what makes findProjectRoot() stop here, so
  // the CLI resolves THIS directory as the project root (deterministic cwd).
  writeFileSync(join(root, '.peaks', 'config.json'), '{}', 'utf8');
  writeFileSync(
    join(root, '.peaks', '_runtime', 'session.json'),
    JSON.stringify({ sessionId: SESSION_ID }),
    'utf8'
  );
}

export async function runWeb(
  argv: readonly string[]
): Promise<ReturnType<typeof makeCapturedIo>['captured']> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerWebCommands(program, io);
  await program.parseAsync(['web', ...argv], { from: 'user' });
  return captured;
}
