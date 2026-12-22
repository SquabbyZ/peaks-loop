// tests/unit/cli/commands/audit-artifact-runners.test.ts
//
// `peaks audit artifact write` runners: all four kinds, --dry-run, index-sync
// advice, the three preflight refusals, malformed input handling and both
// output surfaces.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { runArtifactWrite } from '../../../../src/cli/commands/audit-artifact-runners.js';
import { PROJECT_PATH_HINT } from '../../../../src/cli/commands/audit-command-shared.js';

declareDimensions('tests/unit/cli/commands/audit-artifact-runners.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-audit-artifact-cmd-'));
  roots.push(root);
  return root;
}

function writeInput(root: string, name: string, text: string): string {
  const dir = join(root, 'inputs');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, text, 'utf8');
  return path;
}

function parseEnvelope(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

function validDecisionText(): string {
  return JSON.stringify({
    totalRedLines: 1,
    cliBacked: 1,
    partial: 0,
    proseOnly: 0,
    audit: [
      {
        id: 'rl-1',
        rule: 'Rule One',
        source: 'catalog',
        backing: 'cli-backed',
        enforcerRef: null
      }
    ],
    enforcerFindings: []
  });
}

describe('(behavior) artifact write kinds and custom options', () => {
  it('when --kind prompt is written, should persist the body with custom name and rid', () => {
    // given: a project and a prompt body file
    // when: runArtifactWrite runs with --name, --description, --rid and --json
    // then: the prompt writer records the artifact under the rid slug
    const root = makeProject();
    const input = writeInput(root, 'prompt.md', 'Audit prompt body line');
    const { io, captured } = makeCapturedIo();

    runArtifactWrite(
      {
        project: root,
        kind: 'prompt',
        input,
        name: 'Audit Prompt Name',
        description: 'A prompt description',
        rid: 'rid-42',
        json: true
      },
      io
    );

    const envelope = parseEnvelope(captured);
    const data = envelope.data as { kind: string; title: string; slug: string; filePath: string };
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('audit.artifact.write');
    expect(data.kind).toBe('prompt');
    expect(data.title).toBe('Audit Prompt Name');
    expect(data.slug).toContain('rid-42');
    expect(readFileSync(data.filePath, 'utf8')).toContain('# Audit Prompt Name');
  });

  it('when --kind machine-output is written without name, should default from the input basename', () => {
    // given: a machine-output JSON file
    // when: runArtifactWrite runs without --name or --description
    // then: the title is the basename and the default description names the kind
    const root = makeProject();
    const input = writeInput(root, 'machine.json', '{"verdict":"ok"}');
    const { io, captured } = makeCapturedIo();

    runArtifactWrite({ project: root, kind: 'machine-output', input, json: true }, io);

    const envelope = parseEnvelope(captured);
    const data = envelope.data as { kind: string; title: string; filePath: string };
    expect(envelope.ok).toBe(true);
    expect(data.kind).toBe('machine-output');
    expect(data.title).toBe('machine.json');
    const body = readFileSync(data.filePath, 'utf8');
    expect(body).toContain('Audit artifact (machine-output) archived');
    expect(body).toContain('```json');
  });

  it('when --kind narrative is written with --dry-run, should report the path and write nothing', () => {
    // given: a project whose memory index is unreadable as a directory
    // when: narrative dry-run runs
    // then: no artifact lands and the advice says the index was not regenerated
    const root = makeProject();
    mkdirSync(join(root, '.peaks', 'memory', 'index.json'), { recursive: true });
    const input = writeInput(root, 'note.md', 'Narrative body');
    const { io, captured } = makeCapturedIo();

    runArtifactWrite({ project: root, kind: 'narrative', input, dryRun: true, json: true }, io);

    const envelope = parseEnvelope(captured);
    const data = envelope.data as { filePath: string; indexSynced: boolean };
    expect(envelope.ok).toBe(true);
    expect(existsSync(data.filePath)).toBe(false);
    expect(data.indexSynced).toBe(false);
    expect(envelope.nextActions[1]).toContain('Memory index NOT regenerated');
  });

  it('when --kind decision receives invalid JSON, should refuse AUDIT_ARTIFACT_INPUT_INVALID', () => {
    // given: a decision input that is not a RedLineAudit document
    // when: runArtifactWrite runs with --kind decision
    // then: the refusal names the field shape and exits 1
    const root = makeProject();
    const input = writeInput(root, 'bad-decision.json', '{"totalRedLines":1}');
    const { io, captured } = makeCapturedIo();

    runArtifactWrite({ project: root, kind: 'decision', input, json: true }, io);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('AUDIT_ARTIFACT_INPUT_INVALID');
    expect(envelope.message).toContain('decision input is not a RedLineAudit');
    expect(envelope.nextActions[0]).toContain('Inspect the named field');
    expect(process.exitCode).toBe(1);
  });

  it('when machine-output input is not valid JSON, should refuse WRITE_FAILED', () => {
    // given: a machine-output input file containing plain text
    // when: runArtifactWrite runs
    // then: the writer error becomes WRITE_FAILED with the machine-output remedy
    const root = makeProject();
    const input = writeInput(root, 'bad.json', 'not json at all');
    const { io, captured } = makeCapturedIo();

    runArtifactWrite({ project: root, kind: 'machine-output', input, json: true }, io);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('WRITE_FAILED');
    expect(envelope.message).toContain('input.json is not valid JSON');
    expect(envelope.nextActions[0]).toContain('ensure --input is valid JSON');
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) artifact write preflight refusals', () => {
  it('when the project path is missing, should refuse PROJECT_NOT_FOUND', () => {
    // given: a temp root and a nonexistent project path
    // when: runArtifactWrite runs
    // then: the refusal carries the project-path hint and the neutral kind
    const root = makeProject();
    const { io, captured } = makeCapturedIo();

    runArtifactWrite(
      { project: join(root, 'missing'), kind: 'narrative', input: 'any.md', json: true },
      io
    );

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('PROJECT_NOT_FOUND');
    expect(envelope.nextActions).toEqual([PROJECT_PATH_HINT]);
    expect((envelope.data as { kind: string }).kind).toBe('narrative');
    expect(process.exitCode).toBe(1);
  });

  it('when --kind is unknown, should refuse INVALID_KIND in JSON and text modes', () => {
    // given: a valid project and input file with an unsupported kind
    // when: runArtifactWrite runs once with --json and once without
    // then: both refuse INVALID_KIND, naming the four supported kinds
    const root = makeProject();
    const input = writeInput(root, 'note.md', 'Body');
    const jsonRun = makeCapturedIo();
    runArtifactWrite({ project: root, kind: 'bogus', input, json: true }, jsonRun.io);
    const envelope = parseEnvelope(jsonRun.captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_KIND');
    expect(envelope.message).toContain('Supported: decision, prompt, machine-output, narrative');
    expect(envelope.nextActions[0]).toContain('decision | prompt | machine-output | narrative');
    expect(process.exitCode).toBe(1);

    process.exitCode = 0;
    const textRun = makeCapturedIo();
    runArtifactWrite({ project: root, kind: 'bogus', input }, textRun.io);
    expect(textRun.captured.stdout).toEqual([]);
    expect(textRun.captured.stderrText()).toContain('INVALID_KIND:');
    expect(process.exitCode).toBe(1);
  });

  it('when --input does not exist, should refuse INPUT_NOT_FOUND with the supplied kind', () => {
    // given: a valid project and a nonexistent input file
    // when: runArtifactWrite runs with --kind prompt
    // then: the refusal names the missing input and keeps prompt as the kind
    const root = makeProject();
    const missing = join(root, 'inputs', 'absent.md');
    const { io, captured } = makeCapturedIo();

    runArtifactWrite({ project: root, kind: 'prompt', input: missing, json: true }, io);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INPUT_NOT_FOUND');
    expect(envelope.message).toContain(`--input file not found: ${missing}`);
    expect((envelope.data as { kind: string }).kind).toBe('prompt');
    expect(envelope.nextActions[0]).toContain('Verify the --input path is correct');
    expect(process.exitCode).toBe(1);
  });
});

describe('(render) artifact file content and envelope advice', () => {
  it('when a decision artifact is written, should emit the decision record shape', () => {
    // given: a structurally valid RedLineAudit JSON input
    // when: runArtifactWrite runs with --kind decision
    // then: the file carries decision frontmatter and the ok envelope lists both actions
    const root = makeProject();
    const input = writeInput(root, 'decision.json', validDecisionText());
    const { io, captured } = makeCapturedIo();

    runArtifactWrite({ project: root, kind: 'decision', input, json: true }, io);

    const envelope = parseEnvelope(captured);
    const data = envelope.data as { kind: string; filePath: string };
    expect(envelope.ok).toBe(true);
    expect(data.kind).toBe('decision');
    expect(data.filePath).toContain(join('memory', 'audit-decisions'));
    const body = readFileSync(data.filePath, 'utf8');
    expect(body).toContain('  artifactType: decision');
    expect(envelope.nextActions[0]).toBe('Artifact written via decision writer.');
    expect(envelope.nextActions[1]).toMatch(/Memory index/);
  });

  it('when a prompt artifact is written normally, should report the regenerated index advice', () => {
    // given: a fresh project with no memory index yet
    // when: runArtifactWrite runs for a prompt
    // then: the writer syncs the memory index and says so
    const root = makeProject();
    const input = writeInput(root, 'prompt.md', 'Prompt body');
    const { io, captured } = makeCapturedIo();

    runArtifactWrite({ project: root, kind: 'prompt', input, json: true }, io);

    const envelope = parseEnvelope(captured);
    const data = envelope.data as { indexSynced: boolean };
    expect(envelope.ok).toBe(true);
    expect(data.indexSynced).toBe(true);
    expect(envelope.nextActions[1]).toContain('Memory index regenerated');
  });
});

describe('(integration) real artifact files under the project memory tree', () => {
  it('when narrative is written without --dry-run, should create the markdown file on disk', () => {
    // given: a project and narrative markdown input
    // when: runArtifactWrite runs for narrative
    // then: the report path exists and contains the body and frontmatter
    const root = makeProject();
    const input = writeInput(root, 'narrative.md', 'Narrative body text');
    const { io, captured } = makeCapturedIo();

    runArtifactWrite({ project: root, kind: 'narrative', input, name: 'Report', json: true }, io);

    const envelope = parseEnvelope(captured);
    const data = envelope.data as { filePath: string };
    expect(envelope.ok).toBe(true);
    expect(existsSync(data.filePath)).toBe(true);
    const body = readFileSync(data.filePath, 'utf8');
    expect(body).toContain('# Report');
    expect(body).toContain('Narrative body text');
    expect(body).toContain('artifactType: narrative');
  });
});

describe('(a11y) human and machine output surfaces', () => {
  it('when a record is written in text mode, should print the data JSON and next lines', () => {
    // given: a project and narrative input in non-JSON mode
    // when: runArtifactWrite runs
    // then: stdout carries the record JSON followed by next-action lines
    const root = makeProject();
    const input = writeInput(root, 'note.md', 'Body');
    const { io, captured } = makeCapturedIo();

    runArtifactWrite({ project: root, kind: 'narrative', input }, io);

    expect(captured.stderrText()).toBe('');
    expect(captured.text()).toContain('"kind": "narrative"');
    expect(captured.text()).toContain('next: Artifact written via narrative writer.');
    expect(process.exitCode).toBe(0);
  });

  it('when a refusal is rendered in text mode, should name the code and next action on stderr', () => {
    // given: a nonexistent input file
    // when: runArtifactWrite runs without --json
    // then: stderr names INPUT_NOT_FOUND and the next-action hint, with empty stdout
    const root = makeProject();
    const { io, captured } = makeCapturedIo();

    runArtifactWrite({ project: root, kind: 'narrative', input: join(root, 'absent.md') }, io);

    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('INPUT_NOT_FOUND: --input file not found:');
    expect(captured.stderrText()).toContain('Verify the --input path is correct');
    expect(process.exitCode).toBe(1);
  });
});
