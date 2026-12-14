/**
 * Cross-platform system Chrome / Chromium lookup and macOS app bundle candidates.
 *
 * Shared by the quality Chrome probe, the design browser gate, and the layout
 * browser launcher so every lane reuses an installed browser instead of
 * downloading one.
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const BROWSER_REUSE_HINT =
  'Reuse an installed Chrome (set CHROME_PATH or install Chrome in the standard app location) or use the Chromium cached by Playwright MCP (peaks never downloads a browser).';

const PATH_CHROME_NAMES = ['google-chrome', 'chromium', 'chromium-browser', 'chrome'] as const;

export function macosChromeCandidates(home: string = homedir()): readonly string[] {
  const app = (name: string, binary: string): string =>
    join(`${name}.app`, 'Contents', 'MacOS', binary);
  return [
    join('/Applications', app('Google Chrome', 'Google Chrome')),
    join('/Applications', app('Chromium', 'Chromium')),
    join(home, 'Applications', app('Google Chrome', 'Google Chrome')),
    join(home, 'Applications', app('Chromium', 'Chromium'))
  ];
}

function knownChromePathsFor(currentPlatform: NodeJS.Platform): readonly string[] {
  if (currentPlatform === 'win32') {
    return [
      join(
        process.env.PROGRAMFILES ?? 'C:\\Program Files',
        'Google',
        'Chrome',
        'Application',
        'chrome.exe'
      ),
      join(
        process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)',
        'Google',
        'Chrome',
        'Application',
        'chrome.exe'
      ),
      join(process.env.LOCALAPPDATA ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe')
    ].filter((path) => path !== '');
  }
  if (currentPlatform === 'darwin') {
    return macosChromeCandidates();
  }
  return ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/snap/bin/chromium'];
}

function findChromeOnPath(currentPlatform: NodeJS.Platform): string | null {
  const separator = currentPlatform === 'win32' ? ';' : ':';
  const dirs = (process.env.PATH ?? '').split(separator).filter((dir) => dir !== '');
  const suffixes = currentPlatform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : [''];
  for (const name of PATH_CHROME_NAMES) {
    for (const dir of dirs) {
      for (const suffix of suffixes) {
        const candidate = join(dir, `${name}${suffix}`);
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return null;
}

/** First existing system Chrome/Chromium executable (`CHROME_PATH`, known paths, then `PATH`). */
export function systemChromeExecutable(
  currentPlatform: NodeJS.Platform = process.platform
): string | null {
  const fromEnv = process.env['CHROME_PATH'];
  if (fromEnv !== undefined && fromEnv.length > 0 && existsSync(fromEnv)) {
    return fromEnv;
  }
  for (const candidate of knownChromePathsFor(currentPlatform)) {
    if (existsSync(candidate)) return candidate;
  }
  return findChromeOnPath(currentPlatform);
}
