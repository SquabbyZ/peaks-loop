import { mkdir, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isDirectory } from 'peaks-loop-shared/fs';

import { validateChangeId } from './artifact-boundary.js';
import { evaluateCoverageGate } from './openspec-archive-coverage-gate.js';
import type { OpenSpecArchiveOptions, OpenSpecArchiveResult } from './openspec-archive-types.js';

export type {
  CoverageEvidence,
  CoverageRequirementRow,
  OpenSpecArchiveOptions,
  OpenSpecArchiveResult
} from './openspec-archive-types.js';
export { OpenSpecArchiveError } from './openspec-archive-types.js';
export { parseCoverageEvidence } from './openspec-archive-evidence.js';

function defaultOpenSpecRoot(): string {
  return join(process.cwd(), 'openspec');
}

export async function archiveOpenSpecChange(
  changeId: string,
  options: OpenSpecArchiveOptions = {}
): Promise<OpenSpecArchiveResult | null> {
  const changeIdResult = validateChangeId(changeId);
  if (!changeIdResult.ok) {
    throw new Error(`changeId ${changeId} does not match [A-Za-z0-9][A-Za-z0-9._-]*`);
  }

  const openspecRoot = options.openspecRoot ?? defaultOpenSpecRoot();
  const archiveDir = options.archiveDirName ?? 'archive';
  const from = join(openspecRoot, 'changes', changeId);
  const to = join(openspecRoot, 'changes', archiveDir, changeId);

  if (!(await isDirectory(from))) {
    return null;
  }

  const { coverage, coverageGateBypassed, coverageMismatchBypassed } = await evaluateCoverageGate({
    changeId,
    from,
    openspecRoot,
    options
  });

  if (options.apply !== true) {
    return {
      changeId,
      from,
      to,
      applied: false,
      ...(coverage !== undefined ? { coverage } : {})
    };
  }

  if (await isDirectory(to)) {
    throw new Error(`Refusing to archive: target already exists at ${to}`);
  }

  await mkdir(dirname(to), { recursive: true });
  await rename(from, to);

  return {
    changeId,
    from,
    to,
    applied: true,
    ...(coverage !== undefined ? { coverage } : {}),
    ...(coverageGateBypassed === true ? { coverageGateBypassed: true } : {}),
    ...(coverageMismatchBypassed === true ? { coverageMismatchBypassed: true } : {})
  };
}
