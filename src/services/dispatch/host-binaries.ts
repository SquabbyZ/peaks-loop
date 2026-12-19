/**
 * Absolute paths for host probe/termination binaries. System tools are never
 * resolved through PATH: on Windows cwd can precede the system directories, so
 * a planted binary in the project could run instead of the real tool.
 */
const FALLBACK_WINDOWS_ROOT = 'C:\\Windows';

function windowsSystemBinary(relative: string): string {
  const root = process.env.SystemRoot ?? process.env.windir ?? FALLBACK_WINDOWS_ROOT;
  return `${root}\\${relative}`;
}

export function powershellBinary(): string {
  return windowsSystemBinary('System32\\WindowsPowerShell\\v1.0\\powershell.exe');
}

export function tasklistBinary(): string {
  return windowsSystemBinary('System32\\tasklist.exe');
}

export function taskkillBinary(): string {
  return windowsSystemBinary('System32\\taskkill.exe');
}

export const DARWIN_PS_BINARY = '/bin/ps';
export const POSIX_KILL_BINARY = '/bin/kill';
