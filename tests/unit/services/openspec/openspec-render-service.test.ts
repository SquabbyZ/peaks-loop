// tests/unit/services/openspec/openspec-render-service.test.ts
//
// Direct coverage for the OpenSpec change renderer: schema validation, markdown
// rendering, optional task/design files, apply vs preview and overwrite safety.
//
// Dimensions covered: behavior, integration, render, a11y.

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  OpenSpecRenderRequestInvalidError,
  renderOpenSpecChange,
  type OpenSpecRenderRequest
} from '../../../../src/services/openspec/openspec-render-service.js';

declareDimensions('tests/unit/services/openspec/openspec-render-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-openspec-render-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function baseRequest(overrides: Partial<OpenSpecRenderRequest> = {}): OpenSpecRenderRequest {
  return {
    changeId: 'demo-change',
    why: 'Because it matters',
    whatChanges: ['Add the file'],
    acceptanceCriteria: ['It renders'],
    ...overrides
  };
}

describe('behavior — schema validation and previews', () => {
  it('when a valid request is previewed, should return files without writing anything', async () => {
    // given: a valid request and a temp openspec root
    // when: rendered with apply false (default)
    // then: the result is a preview and no directory appears on disk
    const openspecRoot = tempDir();
    const result = await renderOpenSpecChange(baseRequest(), { openspecRoot });
    expect(result.applied).toBe(false);
    expect(result.changeId).toBe('demo-change');
    expect(result.changeRoot).toBe(join(openspecRoot, 'changes', 'demo-change'));
    expect(result.files.map((file) => file.path)).toEqual([
      join(openspecRoot, 'changes', 'demo-change', 'proposal.md')
    ]);
    expect(existsSync(result.changeRoot)).toBe(false);
  });

  it('when the request violates the shipped schema, should throw the typed invalid error', async () => {
    // given: a request missing required fields and a bad changeId pattern
    // when: rendered against the default schema
    // then: the typed error exposes every schema issue in its message
    const openspecRoot = tempDir();
    const invalid = {
      changeId: '../escape',
      whatChanges: ['ok']
    } as unknown as OpenSpecRenderRequest;
    await expect(renderOpenSpecChange(invalid, { openspecRoot })).rejects.toThrow(
      OpenSpecRenderRequestInvalidError
    );
    try {
      await renderOpenSpecChange(invalid, { openspecRoot });
    } catch (error) {
      const typed = error as OpenSpecRenderRequestInvalidError;
      expect(typed.name).toBe('OpenSpecRenderRequestInvalidError');
      expect(typed.issues.length).toBeGreaterThan(0);
      expect(typed.message).toContain('OpenSpec render request failed schema validation:');
      expect(typed.message).toContain('/changeId: string does not match pattern');
      expect(typed.message).toContain('missing required property: why');
      expect(typed.message).toContain('missing required property: acceptanceCriteria');
    }
  });

  it('when the schema file is absent, should fall back to changeId validation', async () => {
    // given: a schema path that does not exist and both bad and good changeIds
    // when: rendered
    // then: bad ids throw the named message and good ids preview normally
    const openspecRoot = tempDir();
    const missingSchema = join(openspecRoot, 'does-not-exist.schema.json');
    await expect(
      renderOpenSpecChange(baseRequest({ changeId: '../bad' }), {
        openspecRoot,
        schemaPath: missingSchema
      })
    ).rejects.toThrow('changeId ../bad does not match [A-Za-z0-9][A-Za-z0-9._-]*');
    const ok = await renderOpenSpecChange(baseRequest({ changeId: 'good-id' }), {
      openspecRoot,
      schemaPath: missingSchema
    });
    expect(ok.applied).toBe(false);
    expect(ok.changeId).toBe('good-id');
  });
});

describe('render — proposal, tasks and design markdown', () => {
  it('when optional lists are empty or missing, should render the _None_ placeholder', async () => {
    // given: a request with an empty why and no optional lists
    // when: previewed
    // then: every empty section uses _None_
    const openspecRoot = tempDir();
    const result = await renderOpenSpecChange(
      baseRequest({
        why: '',
        whatChanges: [],
        acceptanceCriteria: [],
        outOfScope: [],
        dependencies: [],
        risks: []
      }),
      { openspecRoot }
    );
    const proposal = result.files[0]?.content ?? '';
    expect(proposal).toContain('# Change: demo-change');
    expect(proposal).toContain('## Why\n\n_None_\n');
    expect(proposal).toContain('## What Changes\n\n_None_\n');
    expect(proposal).toContain('## Out of Scope\n\n_None_\n');
    expect(proposal).toContain('## Dependencies\n\n_None_\n');
    expect(proposal).toContain('## Risks\n\n_None_\n');
    expect(proposal).toContain('## Acceptance Criteria\n\n_None_\n');
  });

  it('when lists carry items, should render bullets in every section', async () => {
    // given: a request with content in every bullet list
    // when: previewed
    // then: each item appears under its section heading
    const openspecRoot = tempDir();
    const result = await renderOpenSpecChange(
      baseRequest({
        outOfScope: ['Not this'],
        dependencies: ['Dep A'],
        risks: ['Risk 1']
      }),
      { openspecRoot }
    );
    const proposal = result.files[0]?.content ?? '';
    expect(proposal).toContain('- Add the file');
    expect(proposal).toContain('## Out of Scope\n\n- Not this\n');
    expect(proposal).toContain('## Dependencies\n\n- Dep A\n');
    expect(proposal).toContain('## Risks\n\n- Risk 1\n');
    expect(proposal).toContain('- It renders');
  });

  it('when tasks and design are supplied, should add tasks.md and design.md with checkboxes', async () => {
    // given: a request carrying task sections (with done items) and a design body
    // when: previewed
    // then: three files are built and the task checkboxes reflect todo vs done
    const openspecRoot = tempDir();
    const result = await renderOpenSpecChange(
      baseRequest({
        tasks: [
          { heading: 'Build', todos: ['todo one'], doneItems: ['done one'] },
          { heading: 'Empty', todos: [] }
        ],
        design: '# Design\nraw'
      }),
      { openspecRoot }
    );
    expect(result.files.map((file) => file.path.split(/[\\/]/).at(-1))).toEqual([
      'proposal.md',
      'tasks.md',
      'design.md'
    ]);
    const tasks = result.files[1]?.content ?? '';
    expect(tasks).toContain('# Tasks');
    expect(tasks).toContain('## Build');
    expect(tasks).toContain('- [ ] todo one');
    expect(tasks).toContain('- [x] done one');
    expect(tasks).toContain('## Empty');
    expect(result.files[2]?.content).toBe('# Design\nraw');
  });
});

describe('integration — apply, overwrite protection and schema caching', () => {
  it('when apply is true, should write the rendered files under the openspec root', async () => {
    // given: a valid request with tasks and design
    // when: rendered with apply true
    // then: every file exists on disk with the previewed content
    const openspecRoot = tempDir();
    const request = baseRequest({
      tasks: [{ heading: 'T', todos: ['do'] }],
      design: 'design body'
    });
    const result = await renderOpenSpecChange(request, { openspecRoot, apply: true });
    expect(result.applied).toBe(true);
    for (const file of result.files) {
      expect(readFileSync(file.path, 'utf8')).toBe(file.content);
    }
  });

  it('when the change directory already exists, should refuse unless overwrite is true', async () => {
    // given: an existing change directory with an old proposal
    // when: rendered once without overwrite and once with overwrite
    // then: the first call throws and the second replaces the file
    const openspecRoot = tempDir();
    const request = baseRequest();
    const first = await renderOpenSpecChange(request, { openspecRoot, apply: true });
    const proposalPath = first.files[0]?.path ?? '';
    writeFileSync(proposalPath, 'stale', 'utf8');
    await expect(renderOpenSpecChange(request, { openspecRoot, apply: true })).rejects.toThrow(
      'Refusing to render: change directory already exists'
    );
    const replaced = await renderOpenSpecChange(request, {
      openspecRoot,
      apply: true,
      overwrite: true
    });
    expect(replaced.applied).toBe(true);
    expect(readFileSync(proposalPath, 'utf8')).toContain('# Change: demo-change');
  });

  it('when a custom schema path is reused, should cache the parsed schema and reload a different path', async () => {
    // given: two tiny schemas in temp files
    // when: rendered twice with the first path and once with the second
    // then: the first schema rejects a missing note while the second accepts it
    const openspecRoot = tempDir();
    const schemaOne = join(openspecRoot, 'one.schema.json');
    const schemaTwo = join(openspecRoot, 'two.schema.json');
    writeFileSync(
      schemaOne,
      JSON.stringify({
        type: 'object',
        required: ['changeId', 'why', 'whatChanges'],
        properties: { changeId: { type: 'string' } }
      }),
      'utf8'
    );
    writeFileSync(
      schemaTwo,
      JSON.stringify({
        type: 'object',
        required: ['changeId', 'why'],
        properties: { changeId: { type: 'string' } }
      }),
      'utf8'
    );
    const invalid = {
      changeId: 'x',
      why: '',
      acceptanceCriteria: []
    } as unknown as OpenSpecRenderRequest;
    await expect(
      renderOpenSpecChange(baseRequest(), { openspecRoot, schemaPath: schemaOne })
    ).resolves.toMatchObject({ applied: false });
    await expect(
      renderOpenSpecChange(baseRequest(), { openspecRoot, schemaPath: schemaOne })
    ).resolves.toMatchObject({ applied: false });
    await expect(
      renderOpenSpecChange(invalid, { openspecRoot, schemaPath: schemaOne })
    ).rejects.toThrow(OpenSpecRenderRequestInvalidError);
    const accepted = await renderOpenSpecChange(invalid, {
      openspecRoot,
      schemaPath: schemaTwo
    });
    expect(accepted.applied).toBe(false);
  });
});

describe('a11y — errors read clearly to the person running the command', () => {
  it('when apply fails on an existing directory, should include the directory path', async () => {
    // given: an existing change directory
    // when: apply runs without overwrite
    // then: the refusal names the exact path to inspect
    const openspecRoot = tempDir();
    const request = baseRequest();
    const preview = await renderOpenSpecChange(request, { openspecRoot });
    await renderOpenSpecChange(request, { openspecRoot, apply: true });
    await expect(renderOpenSpecChange(request, { openspecRoot, apply: true })).rejects.toThrow(
      preview.changeRoot
    );
  });

  it('when the fallback changeId check fails, should name both the id and the pattern', async () => {
    // given: an invalid id and a missing schema file
    // when: rendered
    // then: the message includes the rejected id and the accepted pattern
    const openspecRoot = tempDir();
    await expect(
      renderOpenSpecChange(baseRequest({ changeId: 'bad/id' }), {
        openspecRoot,
        schemaPath: join(openspecRoot, 'missing.json')
      })
    ).rejects.toThrow('changeId bad/id does not match [A-Za-z0-9][A-Za-z0-9._-]*');
  });
});
