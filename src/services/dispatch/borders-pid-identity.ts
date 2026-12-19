/**
 * Cross-platform, fail-closed PID identity probe used before a detached child
 * is signalled. Platform selection, /proc reads and command execution are
 * injectable so every branch is testable without a host process or command.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { win32 } from 'node:path';

import { DARWIN_PS_BINARY, powershellBinary, tasklistBinary } from './host-binaries.js';

export const PID_IDENTITY_TIMEOUT_MS = 1_500;

/** Vendors with a registered runtime adapter; any other value is fail-closed. */
const KNOWN_VENDORS: ReadonlySet<string> = new Set(['claude', 'codex', 'copilot']);

export interface IdentityCommandOptions {
  readonly timeout: number;
  readonly windowsHide: boolean;
}

/** Runs a local read-only command with array args and no shell. */
export type IdentityCommandRunner = (
  file: string,
  args: readonly string[],
  options: IdentityCommandOptions
) => string;

export interface PidIdentityDeps {
  readonly platform?: NodeJS.Platform;
  readonly readProcCmdline?: (pid: number) => string;
  readonly runCommand?: IdentityCommandRunner;
}

interface ProbeResult {
  readonly ok: boolean;
  readonly text: string;
}

const COMMAND_OPTIONS: IdentityCommandOptions = {
  timeout: PID_IDENTITY_TIMEOUT_MS,
  windowsHide: true
};

function defaultRunCommand(
  file: string,
  args: readonly string[],
  options: IdentityCommandOptions
): string {
  return execFileSync(file, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: options.timeout,
    windowsHide: true
  });
}

function defaultReadProcCmdline(pid: number): string {
  return readFileSync(`/proc/${pid}/cmdline`, 'utf8');
}

function runProbe(action: () => string): ProbeResult {
  try {
    return { ok: true, text: action() };
  } catch (error) {
    void error;
    return { ok: false, text: '' };
  }
}

function normalizeVendor(vendor: string | undefined): string | null {
  if (typeof vendor !== 'string') return null;
  const normalized = vendor.trim().toLowerCase();
  return KNOWN_VENDORS.has(normalized) ? normalized : null;
}

/** First argv token: NUL-terminated for /proc, quoted/unquoted otherwise. */
function firstCommandToken(text: string): string {
  const nul = text.indexOf('\0');
  const head = nul >= 0 ? text.slice(0, nul) : text;
  const trimmed = head.trim();
  if (trimmed.startsWith('"')) {
    const end = trimmed.indexOf('"', 1);
    return end > 0 ? trimmed.slice(1, end) : trimmed.slice(1);
  }
  const whitespace = trimmed.search(/\s/);
  return whitespace >= 0 ? trimmed.slice(0, whitespace) : trimmed;
}

/** Executable basename without directory or extension, lower-cased. */
function normalizeExecutable(token: string): string {
  const base = win32.basename(token.trim()).toLowerCase();
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

function matchesVendorCommandLine(text: string, vendor: string): boolean {
  return normalizeExecutable(firstCommandToken(text)) === vendor;
}

function matchesVendorExecutable(imageName: string, vendor: string): boolean {
  return normalizeExecutable(imageName) === vendor;
}

function windowsCommandLineScript(pid: number): string {
  return (
    '$p = Get-CimInstance Win32_Process -Filter "ProcessId=' +
    `${pid}"; if ($null -ne $p) { $p.CommandLine }`
  );
}

function csvImageName(text: string): string {
  const match = /^"([^"]+)"/m.exec(text);
  return match === null ? '' : (match[1] as string);
}

function verifyWindows(pid: number, vendor: string, runCommand: IdentityCommandRunner): boolean {
  const args = ['-NoProfile', '-NonInteractive', '-Command', windowsCommandLineScript(pid)];
  const commandLine = runProbe(() => runCommand(powershellBinary(), args, COMMAND_OPTIONS));
  if (commandLine.ok && commandLine.text.trim().length > 0) {
    return matchesVendorCommandLine(commandLine.text, vendor);
  }
  if (commandLine.ok) return false;
  const imageName = runProbe(() =>
    runCommand(tasklistBinary(), ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], COMMAND_OPTIONS)
  );
  return imageName.ok && matchesVendorExecutable(csvImageName(imageName.text), vendor);
}

function verifyLinux(pid: number, vendor: string, readProc: (pid: number) => string): boolean {
  const probe = runProbe(() => readProc(pid));
  return probe.ok && matchesVendorCommandLine(probe.text, vendor);
}

function verifyDarwin(pid: number, vendor: string, runCommand: IdentityCommandRunner): boolean {
  const probe = runProbe(() =>
    runCommand(DARWIN_PS_BINARY, ['-ww', '-p', String(pid), '-o', 'command='], COMMAND_OPTIONS)
  );
  return probe.ok && matchesVendorCommandLine(probe.text, vendor);
}

/**
 * True only when the live process's executable basename (or, as a Windows
 * fallback after a failed primary probe, its image name) matches the expected
 * vendor from the adapter allowlist. A vendor word appearing only in arguments
 * never matches. Missing/unknown vendor, unreadable/failed/timed-out probes
 * and unknown platforms return false so a recycled pid is never signalled.
 */
export function verifyPidIdentity(
  pid: number,
  vendor: string | undefined,
  deps: PidIdentityDeps = {}
): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  const normalizedVendor = normalizeVendor(vendor);
  if (normalizedVendor === null) return false;
  const platform = deps.platform ?? process.platform;
  const runCommand = deps.runCommand ?? defaultRunCommand;
  if (platform === 'linux') {
    return verifyLinux(pid, normalizedVendor, deps.readProcCmdline ?? defaultReadProcCmdline);
  }
  if (platform === 'darwin') return verifyDarwin(pid, normalizedVendor, runCommand);
  if (platform === 'win32') return verifyWindows(pid, normalizedVendor, runCommand);
  return false;
}
