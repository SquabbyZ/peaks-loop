import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';

import type { WebOp } from './web-protocol.js';

/** Loopback only: the bearer token is the second lock, not the only one. */
export const DAEMON_HOST = '127.0.0.1';

const BYTES_PER_KIB = 1024;
const MAX_REQUEST_KIB = 64;

/**
 * Largest `/op` body we will buffer. Args are a URL, a selector and a
 * dispatch id; 64 KiB is orders of magnitude above the real payload and stops
 * an unrelated local process from growing the daemon's heap.
 */
const MAX_REQUEST_BYTES = MAX_REQUEST_KIB * BYTES_PER_KIB;

/**
 * Constant-time bearer check. `timingSafeEqual` needs equal byte lengths, so
 * the length is compared first — a length mismatch is not a secret (the token
 * is a fixed 64 hex chars) and the comparison is otherwise byte-for-byte.
 */
export function isAuthorized(request: IncomingMessage, token: string): boolean {
  const header = request.headers.authorization ?? '';
  const presented = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
  const expected = Buffer.from(token, 'utf8');
  const actual = Buffer.from(presented, 'utf8');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Read the body, refusing anything past `MAX_REQUEST_BYTES`. */
export async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = chunk as Buffer;
    size += bytes.length;
    if (size > MAX_REQUEST_BYTES) {
      throw new Error(`WEB_DAEMON_BODY_TOO_LARGE: body exceeds ${String(MAX_REQUEST_BYTES)} bytes`);
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** `{op, args}` or `null` when the body is not shaped like a `WebOpRequest`. */
export function parseOpRequest(body: string): { op: WebOp; args: Record<string, unknown> } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch (error: unknown) {
    void error; // Non-JSON request body: not a valid op request.
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const { op, args } = parsed as { op?: unknown; args?: unknown };
  if (typeof op !== 'string' || op.length === 0) {
    return null;
  }
  return {
    op: op as WebOp,
    args:
      typeof args === 'object' && args !== null && !Array.isArray(args)
        ? (args as Record<string, unknown>)
        : {}
  };
}

export function sendJson(response: ServerResponse, status: number, body: unknown): void {
  if (response.headersSent) {
    response.end();
    return;
  }
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(payload, 'utf8')
  });
  response.end(payload);
}

/** Bind, and report the OS-assigned port. */
export function listen(server: Server): Promise<number> {
  return new Promise<number>((settle, reject) => {
    server.once('error', reject);
    server.listen(0, DAEMON_HOST, () => {
      server.removeListener('error', reject);
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('WEB_DAEMON_BIND_FAILED: no TCP address after listen'));
        return;
      }
      settle(address.port);
    });
  });
}

/**
 * Stop accepting work and release the socket. Idle keep-alive connections are
 * dropped first: `fetch` keeps its connection open, and `server.close()` alone
 * would wait for it until its own timeout.
 */
export function stopListening(server: Server): Promise<void> {
  return new Promise<void>((settle) => {
    server.close(() => {
      settle();
    });
    server.closeAllConnections();
  });
}
