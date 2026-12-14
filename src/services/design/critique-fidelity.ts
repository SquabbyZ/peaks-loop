/**
 * The critique's measured pixel fidelity: render the `--url` at the design
 * PNG's own width and height, save that screenshot, and diff it against the
 * design through the same core `design diff` uses.
 *
 * A refused design, a failed render or a refused diff becomes a NAMED blocked
 * section — never a pass and never a score change. The section is evidence the
 * person can read next to the judged critique.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { normalizePath } from '../../shared/path-utils.js';
import {
  captureDomMeasure,
  type DomMeasureInput,
  type DomMeasureResult
} from './dom-measure-capture.js';
import { buildFidelityEmbedding } from './image-diff-html.js';
import { compareImages, inspectPngImage } from './image-diff.js';
import { IMAGE_DIFF_CODES, type FidelitySection } from './image-diff-model.js';
import { resolveInsideProject } from './screenshot-inventory.js';

/* eslint-disable no-magic-numbers -- a 10-char ISO date prefix names the dated directory. */
const ISO_DATE_LENGTH = 10;
/* eslint-enable no-magic-numbers */

const OUT_ROOT = 'design';
const OUT_PREFIX = 'fidelity-';
const ACTUAL_FILE = 'actual.png';
const DIFF_FILE = 'diff.png';

export type CritiqueFidelityDeps = {
  /** Injected by a test so no unit test launches a browser. */
  capture?: (input: DomMeasureInput) => Promise<DomMeasureResult>;
  now?: () => Date;
};

export type CritiqueFidelityInput = {
  projectRoot: string;
  url: string;
  designPath: string;
  deps?: CritiqueFidelityDeps | undefined;
};

function blocked(code: string, message: string): FidelitySection {
  return { status: 'blocked', code, message };
}

function stamp(deps: CritiqueFidelityDeps): string {
  return (deps.now ?? (() => new Date()))().toISOString().slice(0, ISO_DATE_LENGTH);
}

type Workspace = { rootAbsolute: string; actual: string; diff: string };

async function prepareWorkspace(
  projectRoot: string,
  deps: CritiqueFidelityDeps
): Promise<Workspace | FidelitySection> {
  const relative = normalizePath(join(OUT_ROOT, `${OUT_PREFIX}${stamp(deps)}`));
  const rootAbsolute = resolveInsideProject(projectRoot, relative);
  if (rootAbsolute === null) {
    return blocked(
      IMAGE_DIFF_CODES.write,
      `The critique fidelity directory escapes the project root: ${relative}`
    );
  }
  try {
    await mkdir(rootAbsolute, { recursive: true });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return blocked(
      IMAGE_DIFF_CODES.write,
      `The critique fidelity directory could not be created (${detail}).`
    );
  }
  return {
    rootAbsolute,
    actual: normalizePath(join(relative, ACTUAL_FILE)),
    diff: normalizePath(join(relative, DIFF_FILE))
  };
}

function isSection(value: Workspace | FidelitySection): value is FidelitySection {
  return 'status' in value;
}

/** Measure the additive fidelity section; a failure is a value, never a throw. */
export async function measureCritiqueFidelity(
  input: CritiqueFidelityInput
): Promise<FidelitySection> {
  const deps = input.deps ?? {};
  const inspected = inspectPngImage(input.projectRoot, input.designPath);
  if (!inspected.ok) return blocked(inspected.code, inspected.message);
  const workspace = await prepareWorkspace(input.projectRoot, deps);
  if (isSection(workspace)) return workspace;
  const capture = deps.capture ?? ((value: DomMeasureInput) => captureDomMeasure(value));
  const rendered = await capture({
    url: input.url,
    projectRoot: input.projectRoot,
    viewport: { width: inspected.width, height: inspected.height },
    screenshotPath: join(workspace.rootAbsolute, ACTUAL_FILE)
  });
  if (!rendered.ok) return blocked(rendered.failure.code, rendered.failure.message);
  const compared = compareImages({
    projectRoot: input.projectRoot,
    expected: input.designPath,
    actual: workspace.actual,
    fit: 'none'
  });
  if (!compared.ok) return blocked(compared.code, compared.message);
  try {
    await writeFile(join(workspace.rootAbsolute, DIFF_FILE), compared.diff.bytes);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return blocked(
      IMAGE_DIFF_CODES.write,
      `The fidelity diff image could not be written (${detail}).`
    );
  }
  const embedding = buildFidelityEmbedding([
    { ...compared.expected, label: 'Expected' },
    { ...compared.actual, label: 'Actual' },
    { ...compared.diff, label: 'Diff', path: workspace.diff }
  ]);
  return {
    status: 'measured',
    expected: input.designPath,
    actual: workspace.actual,
    diffImage: workspace.diff,
    result: compared.result,
    ...embedding
  };
}
