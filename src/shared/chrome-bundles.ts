/**
 * The macOS app bundles Chrome and Chromium install into, system then per-user.
 *
 * Shared by the quality Chrome probe and the design browser gate so both lanes
 * see the same macOS Chrome. `CHROME_PATH` precedence stays with each caller.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';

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
