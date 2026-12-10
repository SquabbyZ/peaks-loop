/**
 * The first-screen pixel diff of one prototype/implementation viewport pair.
 *
 * It reuses the design package's measured diff and its three reporters. The
 * comparison is same-size only (`fit: 'none'`): a pair that differs by even one
 * pixel is refused with `DESIGN_DIFF_DIMENSIONS`, never resized silently.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { repoRelativeKey } from '../../../shared/path-utils.js';
import { compareImages } from '../image-diff.js';
import { buildFidelityEmbedding, renderImageDiffHtml } from '../image-diff-html.js';
import { IMAGE_DIFF_CODES, type ImageDiffSuccess } from '../image-diff-model.js';
import { imageDiffJson, renderImageDiffMarkdown } from '../image-diff-report.js';

export type PrototypeDiffInput = {
  projectRoot: string;
  expected: string;
  actual: string;
  outDir: string;
  viewport: { width: number; height: number };
};

export type PrototypeDiffResult =
  | {
      ok: true;
      mismatchPct: number;
      verdict: string;
      diffPixels: number;
      diffImage: string;
      reportPath: string;
      htmlReportPath: string;
      resultPath: string;
    }
  | { ok: false; code: string; message: string };

type ArtifactPaths = {
  diffAbsolute: string;
  markdownAbsolute: string;
  htmlAbsolute: string;
  jsonAbsolute: string;
  diff: string;
  markdown: string;
  html: string;
  json: string;
};

function artifactPaths(projectRoot: string, directory: string): ArtifactPaths {
  const absolute = {
    diffAbsolute: join(directory, 'diff.png'),
    markdownAbsolute: join(directory, 'report.md'),
    htmlAbsolute: join(directory, 'report.html'),
    jsonAbsolute: join(directory, 'result.json')
  };
  return {
    ...absolute,
    diff: repoRelativeKey(absolute.diffAbsolute, projectRoot),
    markdown: repoRelativeKey(absolute.markdownAbsolute, projectRoot),
    html: repoRelativeKey(absolute.htmlAbsolute, projectRoot),
    json: repoRelativeKey(absolute.jsonAbsolute, projectRoot)
  };
}

async function writeArtifacts(
  compared: ImageDiffSuccess,
  paths: ArtifactPaths,
  directory: string,
  now: Date
): Promise<void> {
  await mkdir(directory, { recursive: true });
  const embedding = buildFidelityEmbedding([
    { ...compared.expected, label: 'Expected' },
    { ...compared.actual, label: 'Actual' },
    { ...compared.diff, label: 'Diff', path: paths.diff }
  ]);
  const input = {
    result: compared.result,
    expected: compared.expected.path,
    actual: compared.actual.path,
    diffImage: paths.diff,
    now
  };
  await Promise.all([
    writeFile(paths.diffAbsolute, compared.diff.bytes),
    writeFile(paths.markdownAbsolute, renderImageDiffMarkdown(input), 'utf8'),
    writeFile(paths.htmlAbsolute, renderImageDiffHtml({ ...input, ...embedding }), 'utf8'),
    writeFile(paths.jsonAbsolute, JSON.stringify(imageDiffJson(input), null, 2), 'utf8')
  ]);
}

/** Compare one same-size pair and write the four artifacts into `outDir`. */
export async function runPrototypeDiff(input: PrototypeDiffInput): Promise<PrototypeDiffResult> {
  const compared = compareImages({
    projectRoot: input.projectRoot,
    expected: input.expected,
    actual: input.actual,
    fit: 'none'
  });
  if (!compared.ok) return { ok: false, code: compared.code, message: compared.message };
  const directory = join(input.projectRoot, input.outDir);
  const paths = artifactPaths(input.projectRoot, directory);
  try {
    await writeArtifacts(compared, paths, directory, new Date());
  } catch (error) {
    return {
      ok: false,
      code: IMAGE_DIFF_CODES.write,
      message: error instanceof Error ? error.message : String(error)
    };
  }
  return {
    ok: true,
    mismatchPct: compared.result.mismatchPct,
    verdict: compared.result.verdict,
    diffPixels: compared.result.diffPixels,
    diffImage: paths.diff,
    reportPath: paths.markdown,
    htmlReportPath: paths.html,
    resultPath: paths.json
  };
}
