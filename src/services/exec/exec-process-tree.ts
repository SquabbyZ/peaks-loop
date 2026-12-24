// src/services/exec/exec-process-tree.ts
//
// Process-tree teardown for the Node fallback runner. Every task runs in its
// own process group on POSIX (detached spawn) and is killed with SIGTERM then
// SIGKILL; on Windows `taskkill /T /F` walks the tree while the root is alive,
// and a PowerShell descendant sweep catches grandchildren that outlived a
// finished parent.

import { execFile } from 'node:child_process';

const KILL_GRACE_MS = 300;
const TASKKILL_TIMEOUT_MS = 10_000;
const POWERSHELL_TIMEOUT_MS = 15_000;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function sendSignal(pid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    return false;
  }
}

function taskkill(pid: number): Promise<number | null> {
  return new Promise((resolve) => {
    execFile(
      'taskkill',
      ['/PID', String(pid), '/T', '/F'],
      { windowsHide: true, timeout: TASKKILL_TIMEOUT_MS },
      (error) => {
        if (error === null) {
          resolve(0);
          return;
        }
        const code = (error as NodeJS.ErrnoException & { status?: number }).status;
        resolve(typeof code === 'number' ? code : 1);
      }
    );
  });
}

function psDescendantScript(rootPid: number): string {
  return [
    '$ProgressPreference = "SilentlyContinue"',
    `$root = ${String(rootPid)}`,
    '$all = @(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId)',
    '$frontier = @($root)',
    'while ($frontier.Count -gt 0) {',
    '  $next = @()',
    '  foreach ($item in $all) {',
    '    if ($frontier -contains [int]$item.ParentProcessId) { $next += [int]$item.ProcessId }',
    '  }',
    '  foreach ($id in $next) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }',
    '  $frontier = @($next | Where-Object { $_ -ne $root })',
    '}'
  ].join('\n');
}

function sweepWindowsDescendants(pid: number): Promise<void> {
  const encoded = Buffer.from(psDescendantScript(pid), 'utf16le').toString('base64');
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: POWERSHELL_TIMEOUT_MS },
      () => resolve()
    );
  });
}

/** Kill a running task tree (timeout or cancellation). */
export async function terminateProcessTree(
  pid: number,
  platform: NodeJS.Platform = process.platform
): Promise<void> {
  if (platform === 'win32') {
    const status = await taskkill(pid);
    if (status !== 0) await sweepWindowsDescendants(pid);
    return;
  }
  sendSignal(pid, 'SIGTERM');
  await delay(KILL_GRACE_MS);
  sendSignal(pid, 'SIGKILL');
}

/** Reap any descendants left behind after the root process exited. */
export async function cleanupExitedProcessTree(
  pid: number,
  platform: NodeJS.Platform = process.platform
): Promise<void> {
  if (platform !== 'win32') {
    sendSignal(pid, 'SIGKILL');
    return;
  }
  await sweepWindowsDescendants(pid);
}
