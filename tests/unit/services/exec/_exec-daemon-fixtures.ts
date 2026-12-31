// tests/unit/services/exec/_exec-daemon-fixtures.ts
//
// Shared fixtures for the exec-daemon test suites: temp projects with a
// session binding, manifest writers, socket helpers, envelope normalization
// and cleanup of started daemons. Not a test file (no `.test.ts` suffix).

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect, createServer, type Socket } from 'node:net';

import {
  daemonSocketPath,
  EXEC_DAEMON_PROTOCOL_VERSION
} from '../../../../src/services/exec/exec-daemon-paths.js';
import { parseDaemonRequest } from '../../../../src/services/exec/exec-daemon-protocol.js';
import {
  startExecDaemon,
  type ExecDaemonHandle
} from '../../../../src/services/exec/exec-daemon-server.js';
import { metricsFilePath } from '../../../../src/services/observability/jsonl-store.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';

export type DaemonProject = {
  readonly root: string;
  readonly sessionId: string;
  readonly sessionDir: string;
};

const roots: string[] = [];
const handles: ExecDaemonHandle[] = [];
let sessionCounter = 0;

export function makeProject(): DaemonProject {
  const root = mkdtempSync(join(tmpdir(), 'peaks-exec-daemon-'));
  roots.push(root);
  sessionCounter += 1;
  const sessionId = `daemon-test-${String(sessionCounter)}`;
  mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
  writeFileSync(
    join(root, '.peaks', '_runtime', 'session.json'),
    JSON.stringify({ sessionId, projectRoot: root }),
    'utf8'
  );
  return { root, sessionId, sessionDir: getSessionDir(root, sessionId) };
}

export function writeManifest(root: string, tasks: unknown[], name = 'manifest.json'): string {
  const file = join(root, name);
  writeFileSync(file, JSON.stringify({ schemaVersion: 1, tasks }), 'utf8');
  return file;
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitUntil(check: () => boolean, timeoutMs = 4000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return true;
    await delay(20);
  }
  return check();
}

export function runDirs(sessionDir: string): string[] {
  try {
    return readdirSync(join(sessionDir, 'exec')).filter((name) => name.startsWith('exec-'));
  } catch {
    return [];
  }
}

export function rawRequest(socketPath: string, line: string): Promise<string> {
  return new Promise<string>((done) => {
    const socket = connect(socketPath);
    let buffer = '';
    const timer = setTimeout(() => {
      socket.destroy();
      done('');
    }, 3000);
    timer.unref();
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write(`${line}\n`));
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      if (buffer.includes('\n')) {
        clearTimeout(timer);
        socket.destroy();
        done(buffer.slice(0, buffer.indexOf('\n')));
      }
    });
    socket.on('error', () => {
      clearTimeout(timer);
      done('');
    });
  });
}

export function runRequest(projectRoot: string, sessionId: string, manifestPath: string): string {
  return JSON.stringify({
    type: 'run',
    protocolVersion: 1,
    projectRoot,
    sessionId,
    manifestPath,
    manifestLabel: manifestPath,
    projectLabel: projectRoot,
    runner: 'node',
    json: true
  });
}

export function normalize(text: string): string {
  return text
    .replace(/exec-\d{14}-[0-9a-f]{6}/g, 'RUNID')
    .replace(/_runtime\/[^/]+\/exec/g, '_runtime/SESSION/exec')
    .replace(/"errorId": "[^"]+"/g, '"errorId": "E"')
    .replace(/"(startedAt|finishedAt)": "[^"]+"/g, '"$1": "T"')
    .replace(/"durationMs": \d+/g, '"durationMs": 0');
}

export function captureIo(): {
  io: { stdout(t: string): void; stderr(t: string): void };
  out: () => string;
  err: () => string;
} {
  let out = '';
  let err = '';
  return {
    io: {
      stdout: (text) => {
        out += `${text}\n`;
      },
      stderr: (text) => {
        err += `${text}\n`;
      }
    },
    out: () => out,
    err: () => err
  };
}

export type StoredEvent = { category: string; sessionId: string; detail: Record<string, unknown> };

export function readEvents(root: string, sessionId: string): StoredEvent[] {
  const path = metricsFilePath(root, sessionId);
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as StoredEvent);
}

export async function startDaemon(
  project: { root: string; sessionId: string },
  extra: Partial<Parameters<typeof startExecDaemon>[0]> = {}
): Promise<ExecDaemonHandle> {
  const handle = await startExecDaemon({
    projectRoot: project.root,
    sessionId: project.sessionId,
    ...extra
  });
  handles.push(handle);
  return handle;
}

export async function fakeDaemon(
  project: { root: string; sessionId: string },
  onRun: (socket: Socket) => void
): Promise<{ close: () => Promise<void> }> {
  const socketPath = daemonSocketPath(project.root, project.sessionId);
  const sockets: Socket[] = [];
  const server = createServer((socket) => {
    sockets.push(socket);
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        const request = parseDaemonRequest(line);
        if (request === null) continue;
        if (request.type === 'ping') {
          socket.write(
            `${JSON.stringify({
              type: 'pong',
              protocolVersion: EXEC_DAEMON_PROTOCOL_VERSION,
              pid: process.pid,
              projectRoot: project.root,
              sessionId: project.sessionId
            })}\n`
          );
        } else {
          onRun(socket);
        }
        newline = buffer.indexOf('\n');
      }
    });
  });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(socketPath, () => done());
  });
  return {
    close: () =>
      new Promise<void>((done) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => done());
      })
  };
}

export async function cleanupExecDaemonFixtures(): Promise<void> {
  for (const handle of handles.splice(0)) {
    await handle.close('test-cleanup').catch(() => 'failed');
  }
  await delay(10);
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
