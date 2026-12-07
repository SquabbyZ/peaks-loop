import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';

import {
  projectSopDir,
  projectSopManifestPath,
  projectSopSkillPath,
  sopDir,
  sopManifestPath,
  sopSkillPath
} from './sop-paths.js';
import { SOP_ID_PATTERN, type SopManifest } from './sop-types.js';
import type { SopInitOptions, SopInitResult } from './sop-service-types.js';

const RESERVED_ID_PREFIX = 'peaks-';
const RESERVED_IDS = new Set(['peaks']);

/** Why an id cannot be used; null when the id is acceptable. */
export function reservedIdReason(id: string): string | null {
  if (id.startsWith(RESERVED_ID_PREFIX) || RESERVED_IDS.has(id)) {
    return `SOP id "${id}" collides with the reserved built-in peaks-* namespace`;
  }
  return null;
}

function scaffoldManifest(id: string, name: string): SopManifest {
  return {
    id,
    name,
    description: '',
    phases: ['draft', 'review', 'done'],
    gates: [
      { id: 'example-gate', phase: 'review', check: { type: 'file-exists', path: 'README.md' } }
    ]
  };
}

function scaffoldSkill(manifest: SopManifest): string {
  const phaseList = manifest.phases.join(' → ');
  return [
    '---',
    `name: ${manifest.id}`,
    `description: User-authored Peaks SOP "${manifest.name}". Phases: ${phaseList}.`,
    '---',
    '',
    `# ${manifest.name}`,
    '',
    'A user-authored SOP. Edit `sop.json` to define phases and gates, then run',
    '`peaks sop lint` to validate it.',
    '',
    '## Phases',
    '',
    ...manifest.phases.map((phase) => `- ${phase}`),
    ''
  ].join('\n');
}

export async function initSop(options: SopInitOptions): Promise<SopInitResult> {
  if (!SOP_ID_PATTERN.test(options.id)) {
    throw new Error(
      `Invalid SOP id: ${options.id} (expected lowercase letters, digits, and dashes, starting alphanumeric)`
    );
  }
  const reserved = reservedIdReason(options.id);
  if (reserved !== null) {
    throw new Error(reserved);
  }

  const projectRoot = options.projectRoot;
  const dir =
    projectRoot === undefined ? sopDir(options.id) : projectSopDir(projectRoot, options.id);
  const manifestPath =
    projectRoot === undefined
      ? sopManifestPath(options.id)
      : projectSopManifestPath(projectRoot, options.id);
  const skillPath =
    projectRoot === undefined
      ? sopSkillPath(options.id)
      : projectSopSkillPath(projectRoot, options.id);

  if (existsSync(manifestPath)) {
    throw new Error(
      `A SOP with id "${options.id}" already exists at ${manifestPath}. Remove it before re-running peaks sop init.`
    );
  }

  const manifest = scaffoldManifest(options.id, options.name ?? options.id);
  const skillContent = scaffoldSkill(manifest);

  const result: SopInitResult = {
    id: options.id,
    dir,
    manifestPath,
    skillPath,
    manifest,
    skillContent,
    applied: false
  };

  if (options.apply !== true) {
    return result;
  }

  await mkdir(dir, { recursive: true });
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  await writeFile(skillPath, skillContent, 'utf8');
  return { ...result, applied: true };
}
