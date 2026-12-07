/**
 * artifact-writer-output — the two writers whose artifact lands at the
 * top level of `.peaks/memory/` (machine-output and narrative). See
 * `artifact-writer.ts` for the shared rationale behind the four writers.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readMemoryIndex } from '../memory/project-memory-service.js';
import {
  buildFrontmatter,
  buildSlug,
  KIND_TO_SLUG_PREFIX,
  readInputContent,
  resolvePath,
  sanitizeDate,
  type ArtifactWriteRecord,
  type ArtifactWriterOptions
} from './artifact-writer-support.js';

export interface MachineOutputInput {
  readonly name: string;
  readonly description: string;
  /** JSON string OR { path } to a JSON file on disk. */
  readonly json: string | { path: string };
}

function buildMachineOutputMarkdown(
  input: MachineOutputInput,
  args: { slug: string; date: string }
): string {
  const rawJson = readInputContent(input.json);
  // Validate that it's at least JSON-parseable; if not, fail loud.
  try {
    JSON.parse(rawJson);
  } catch (err) {
    throw new Error(
      `writeMachineOutput: input.json is not valid JSON: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const frontmatter = buildFrontmatter({
    name: args.slug,
    description: input.description,
    kind: 'project',
    extras: {
      sourceArtifact: 'peaks audit artifact write --kind machine-output',
      createdAt: args.date,
      artifactType: 'machine-output'
    }
  });
  const title = input.name;
  const summaryTable = [
    '| Field | Value |',
    '| --- | --- |',
    `| Artifact kind | machine-output |`,
    `| JSON bytes | ${rawJson.length} |`,
    `| Captured at | ${args.date} |`
  ].join('\n');
  const body = [
    `# ${title}`,
    '',
    input.description,
    '',
    '## Summary',
    '',
    summaryTable,
    '',
    '## Raw JSON',
    '',
    '```json',
    rawJson,
    '```',
    ''
  ].join('\n');
  return `${frontmatter}\n\n${body}`;
}

export function writeMachineOutput(
  input: MachineOutputInput,
  options: ArtifactWriterOptions
): ArtifactWriteRecord {
  const date = sanitizeDate(options.date);
  const slug = buildSlug(
    KIND_TO_SLUG_PREFIX['machine-output'],
    date,
    options.rid,
    options.slugOverride
  );
  const { memoryDir, filePath } = resolvePath({
    projectRoot: options.projectRoot,
    kind: 'machine-output',
    slug,
    date
  });

  const markdown = buildMachineOutputMarkdown(input, { slug, date });

  if (!options.dryRun) {
    // machine-output goes to top-level (no subdir)
    mkdirSync(memoryDir, { recursive: true });
    writeFileSync(filePath, markdown, { mode: 0o644 });
  }

  const index = readMemoryIndex(options.projectRoot);
  const indexPath = join(memoryDir, 'index.json');
  return {
    kind: 'machine-output',
    slug,
    title: input.name,
    date,
    filePath,
    memoryDir,
    indexPath,
    indexSynced: index !== null
  };
}

export interface NarrativeInput {
  readonly name: string;
  readonly description: string;
  readonly body: string;
}

export function writeNarrative(
  input: NarrativeInput,
  options: ArtifactWriterOptions
): ArtifactWriteRecord {
  const date = sanitizeDate(options.date);
  const slug = buildSlug(KIND_TO_SLUG_PREFIX.narrative, date, options.rid, options.slugOverride);
  const { memoryDir, filePath } = resolvePath({
    projectRoot: options.projectRoot,
    kind: 'narrative',
    slug,
    date
  });

  const frontmatter = buildFrontmatter({
    name: slug,
    description: input.description,
    kind: 'project',
    extras: {
      sourceArtifact: 'peaks audit artifact write --kind narrative',
      createdAt: date,
      artifactType: 'narrative'
    }
  });
  const markdown = `${frontmatter}\n\n# ${input.name}\n\n${input.body}\n`;

  if (!options.dryRun) {
    // narrative goes to top-level (no subdir)
    mkdirSync(memoryDir, { recursive: true });
    writeFileSync(filePath, markdown, { mode: 0o644 });
  }

  const index = readMemoryIndex(options.projectRoot);
  const indexPath = join(memoryDir, 'index.json');
  return {
    kind: 'narrative',
    slug,
    title: input.name,
    date,
    filePath,
    memoryDir,
    indexPath,
    indexSynced: index !== null
  };
}
