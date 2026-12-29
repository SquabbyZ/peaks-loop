// Stack-derived probes for `scanArchetype` (v0.10-B2).
//
// The shared `discoverProjectStack` module is the single multi-language stack
// discovery; this helper adapts it to the archetype report and counts source
// files across the root `src/` plus every nested node area.

import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isDirectory } from 'peaks-loop-shared/fs';
import { discoverProjectStack, type ProjectArea, type ProjectStack } from 'peaks-loop-mut';

/** Upper bound on source files counted for archetype thresholds. */
export const ARCHETYPE_SRC_FILE_CAP = 500;

const SRC_EXTENSION = /\.(tsx?|jsx?|vue|svelte)$/;
const AREA_SOURCE_ROOTS = ['src', 'app', 'pages', 'components'];

export function probeProjectStack(projectRoot: string): ProjectStack {
  return discoverProjectStack({ projectRoot });
}

/** Node areas below the root (e.g. `web`, workspace packages, umbrella apps). */
export function nestedNodeAreas(stack: ProjectStack): ProjectArea[] {
  return stack.areas.filter((area) => area.ecosystem === 'node' && area.path !== '');
}

async function scanDirForSources(
  dir: string,
  queue: string[],
  startCount: number,
  max: number
): Promise<number> {
  const entries = await readdir(dir, { withFileTypes: true });
  let count = startCount;
  for (const entry of entries) {
    if (count >= max) break;
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    if (entry.isDirectory()) {
      queue.push(join(dir, entry.name));
    } else if (SRC_EXTENSION.test(entry.name)) {
      count += 1;
    }
  }
  return count;
}

async function countFilesUnder(dir: string, max: number): Promise<number> {
  if (!(await isDirectory(dir))) return 0;
  const queue: string[] = [dir];
  let count = 0;
  while (queue.length > 0 && count < max) {
    const current = queue.shift();
    if (current === undefined) break;
    count = await scanDirForSources(current, queue, count, max);
  }
  return count;
}

/** Count JS/TS/Vue/Svelte sources under root `src/` and each nested node area's
 *  application roots, capped at `max`. */
export async function countSrcFiles(
  projectRoot: string,
  stack: ProjectStack,
  max = ARCHETYPE_SRC_FILE_CAP
): Promise<number> {
  let count = await countFilesUnder(join(projectRoot, 'src'), max);
  for (const area of nestedNodeAreas(stack)) {
    if (count >= max) break;
    for (const root of AREA_SOURCE_ROOTS) {
      if (count >= max) break;
      count += await countFilesUnder(join(projectRoot, area.path, root), max - count);
    }
  }
  return count;
}
