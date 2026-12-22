// tests/unit/services/slice/slice-decompose-import-edges.test.ts
//
// Branch coverage for dependency-edge collection: direct, relative-fallback,
// bare and unresolved import edges; self-edge and duplicate suppression; and
// manifest package-dependency edges with self, missing-package, multi-unit,
// ownerless and file-level-edge skip branches.
//
// Dimensions covered:
//   - behavior:    edge classification, deduplication and manifest coupling
//   - render:      emitted edge shape, weights and evidence text
//   - integration: real temp workspace manifests read from disk
//   - a11y:        omitted — no CLI text or user-facing error surface

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { buildDependencyEdges } from '../../../../src/services/slice/slice-decompose-import-edges.js';
import type {
  DependencyEdge,
  ImportEdge,
  WorkUnit
} from '../../../../src/services/slice/slice-decompose-types.js';

declareDimensions(
  'tests/unit/services/slice/slice-decompose-import-edges.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'no CLI text, exit code or user-facing error surface' }]
);

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-import-edges-'));
  roots.push(root);
  return root;
}

function write(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function workUnit(id: string, files: string[]): WorkUnit {
  return {
    id,
    label: id,
    files,
    loc: files.length,
    testsAdded: 0,
    filePath: files[0] ?? '',
    candidates: []
  };
}

function file(...segments: string[]): string {
  return join(...segments);
}

function edge(from: string, to: string, evidence = "import x from './x.js'"): ImportEdge {
  return { from, to, evidence };
}

function makeWorkspace(
  packages: Record<
    string,
    { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
  >
): string {
  const root = tempRoot();
  write(root, 'package.json', JSON.stringify({ private: true, workspaces: ['packages/*'] }));
  for (const [dir, manifest] of Object.entries(packages)) {
    write(
      root,
      `packages/${dir}/package.json`,
      JSON.stringify({
        name: `pkg-${dir}`,
        ...(manifest.dependencies === undefined ? {} : { dependencies: manifest.dependencies }),
        ...(manifest.devDependencies === undefined
          ? {}
          : { devDependencies: manifest.devDependencies })
      })
    );
    write(root, `packages/${dir}/src/index.ts`, 'export const x = 1;\n');
  }
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('(behavior) import edges classify, deduplicate and drop self edges', () => {
  it('when import endpoints match work-unit files, should emit one structural edge and dedupe repeats', () => {
    // given: two direct import edges with the same endpoints
    // when: buildDependencyEdges runs
    // then: exactly one imports edge with weight 10 and structural confidence is kept
    const root = tempRoot();
    const a = file('src', 'a.ts');
    const b = file('src', 'b.ts');
    const a2 = file('src', 'a2.ts');
    const wus = [workUnit('W1', [a, a2]), workUnit('W2', [b])];
    const edges = buildDependencyEdges(
      wus,
      [edge(a, b, "import { b } from './b.js'"), edge(a2, b), edge(a, b)],
      root
    );
    const imported = edges.filter((candidate) => candidate.from === 'W1');
    expect(imported).toHaveLength(1);
    expect(imported[0]).toEqual({
      from: 'W1',
      to: 'W2',
      kind: 'imports',
      weight: 10,
      evidence: "import { b } from './b.js'",
      isSemantic: false,
      confidence: 'structural'
    });
  });

  it('when an import points at the same work unit, should drop the self edge', () => {
    // given: an import from and to two files in the same work unit
    // when: buildDependencyEdges runs
    // then: no edge is emitted
    const root = tempRoot();
    const a = file('src', 'a.ts');
    const b = file('src', 'b.ts');
    const wus = [workUnit('W1', [a, b])];
    expect(buildDependencyEdges(wus, [edge(a, b)], root)).toEqual([]);
  });

  it('when the target is unresolved directly, should resolve relative .js and .jsx evidence', () => {
    // given: edges whose targets are absent but whose evidence names b.js and B.jsx
    // when: buildDependencyEdges runs
    // then: each resolves to the matching work-unit file
    const root = tempRoot();
    const a = file('src', 'a.ts');
    const b = file('src', 'b.ts');
    const upper = file('src', 'B.tsx');
    const wus = [workUnit('W1', [a]), workUnit('W2', [b]), workUnit('W3', [upper])];
    const jsEdges = buildDependencyEdges(
      wus,
      [edge(a, file('src', 'missing.ts'), "import { b } from './b.js'")],
      root
    );
    expect(jsEdges).toHaveLength(1);
    expect(jsEdges[0]).toMatchObject({ from: 'W1', to: 'W2', kind: 'imports' });
    const jsxEdges = buildDependencyEdges(
      wus,
      [edge(a, file('src', 'missing.ts'), "import B from './B.jsx'")],
      root
    );
    expect(jsxEdges).toHaveLength(1);
    expect(jsxEdges[0]).toMatchObject({ from: 'W1', to: 'W3', kind: 'imports' });
  });

  it('when the target evidence has no extension, should resolve the exact relative path', () => {
    // given: a target file without an extension and evidence importing ./plain
    // when: buildDependencyEdges runs
    // then: the resolved path matches the work unit and emits the edge
    const root = tempRoot();
    const a = file('src', 'a.ts');
    const plain = file('src', 'plain');
    const wus = [workUnit('W1', [a]), workUnit('W2', [plain])];
    const edges = buildDependencyEdges(
      wus,
      [edge(a, file('src', 'missing'), "import x from './plain'")],
      root
    );
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ from: 'W1', to: 'W2' });
  });

  it('when evidence is unparseable or a bare package, should fall back to the source and drop the self edge', () => {
    // given: evidence with no from clause and evidence importing a bare package
    // when: buildDependencyEdges runs
    // then: the fallback resolves to the source work unit and self edges are dropped
    const root = tempRoot();
    const a = file('src', 'a.ts');
    const wus = [workUnit('W1', [a])];
    const noMatch = buildDependencyEdges(
      wus,
      [edge(a, file('src', 'missing.ts'), 'side-effect only')],
      root
    );
    const bare = buildDependencyEdges(
      wus,
      [edge(a, file('src', 'missing.ts'), "import x from '@scope/pkg'")],
      root
    );
    expect(noMatch).toEqual([]);
    expect(bare).toEqual([]);
  });

  it('when the source is missing directly, should use evidence resolution for the source work unit', () => {
    // given: an edge whose from is absent but evidence resolves to W1 and to is W2
    // when: buildDependencyEdges runs
    // then: the edge is emitted from the resolved source work unit
    const root = tempRoot();
    const sourceFile = file('src', 'b.ts');
    const target = file('src', 'target.ts');
    const wus = [workUnit('W1', [sourceFile]), workUnit('W2', [target])];
    const edges = buildDependencyEdges(
      wus,
      [edge(file('src', 'missing.ts'), target, "import x from './b.js'")],
      root
    );
    expect(edges).toEqual([
      {
        from: 'W1',
        to: 'W2',
        kind: 'imports',
        weight: 10,
        evidence: "import x from './b.js'",
        isSemantic: false,
        confidence: 'structural'
      }
    ]);
  });

  it('when neither endpoint resolves, or the target stays unresolved, should drop the edge', () => {
    // given: an edge resolving to no work unit and one with only a resolved source
    // when: buildDependencyEdges runs
    // then: both are dropped without edges
    const root = tempRoot();
    const a = file('src', 'a.ts');
    const wus = [workUnit('W1', [a])];
    const neither = buildDependencyEdges(
      wus,
      [
        edge(
          file('src', 'missing.ts'),
          file('src', 'other-missing.ts'),
          "import x from './nope.js'"
        )
      ],
      root
    );
    const targetMissing = buildDependencyEdges(
      wus,
      [edge(a, file('src', 'other-missing.ts'), "import x from './nope.js'")],
      root
    );
    expect(neither).toEqual([]);
    expect(targetMissing).toEqual([]);
  });

  it('when both from and to are missing but resolve to one work unit, should drop the resulting self edge', () => {
    // given: two missing endpoints whose evidence resolves to W1
    // when: buildDependencyEdges runs
    // then: the classified edge is self-referential and is dropped
    const root = tempRoot();
    const b = file('src', 'b.ts');
    const wus = [workUnit('W1', [b])];
    const edges = buildDependencyEdges(
      wus,
      [edge(file('src', 'x.ts'), file('src', 'y.ts'), "import b from './b.js'")],
      root
    );
    expect(edges).toEqual([]);
  });
});

describe('(integration) package.json dependencies serialize work units', () => {
  it('when a package declares self, workspace and external dependencies, should emit only real workspace pairs', () => {
    // given: app depending on itself, dep, an idle workspace package and an external package
    // when: buildDependencyEdges runs with app and dep work units plus an ownerless unit
    // then: exactly one package-dependency edge points from app to dep
    const root = makeWorkspace({
      app: {
        dependencies: {
          'pkg-app': '1.0.0',
          'pkg-dep': '1.0.0',
          'pkg-idle': '1.0.0',
          'external-lib': '1.0.0'
        }
      },
      dep: {},
      idle: {}
    });
    const appWu = file('packages', 'app', 'src', 'index.ts');
    const depWu = file('packages', 'dep', 'src', 'index.ts');
    const edges = buildDependencyEdges(
      [workUnit('W1', [appWu]), workUnit('W2', [depWu]), workUnit('W9', ['root.ts'])],
      [],
      root
    );
    expect(edges).toEqual([
      {
        from: 'W1',
        to: 'W2',
        kind: 'package-dependency',
        weight: 4,
        evidence: 'package.json: pkg-app depends on pkg-dep',
        isSemantic: false,
        confidence: 'structural'
      }
    ]);
  });

  it('when a package holds several work units, should create all cross-product dependency edges', () => {
    // given: app with two work units depending on dep with two work units
    // when: buildDependencyEdges runs
    // then: all four app-to-dep combinations are emitted
    const root = makeWorkspace({ app: { dependencies: { 'pkg-dep': '1.0.0' } }, dep: {} });
    const appA = file('packages', 'app', 'src', 'a.ts');
    const appB = file('packages', 'app', 'src', 'b.ts');
    const depA = file('packages', 'dep', 'src', 'a.ts');
    const depB = file('packages', 'dep', 'src', 'b.ts');
    const wus = [
      workUnit('W1', [appA]),
      workUnit('W2', [appB]),
      workUnit('W3', [depA]),
      workUnit('W4', [depB])
    ];
    const edges = buildDependencyEdges(wus, [], root);
    expect(edges.map((candidate) => `${candidate.from}->${candidate.to}`).sort()).toEqual([
      'W1->W3',
      'W1->W4',
      'W2->W3',
      'W2->W4'
    ]);
    expect(edges.every((candidate) => candidate.kind === 'package-dependency')).toBe(true);
  });

  it('when a file-level import already couples the packages, should skip the manifest edge', () => {
    // given: app depends on dep and an existing import edge in each direction
    // when: buildDependencyEdges runs for forward and reverse import edges
    // then: no package-dependency edge is added in either case
    const root = makeWorkspace({ app: { dependencies: { 'pkg-dep': '1.0.0' } }, dep: {} });
    const appWu = file('packages', 'app', 'src', 'index.ts');
    const depWu = file('packages', 'dep', 'src', 'index.ts');
    const wus = [workUnit('W1', [appWu]), workUnit('W2', [depWu])];
    const forward = buildDependencyEdges(
      wus,
      [edge(appWu, depWu, "import x from 'pkg-dep'")],
      root
    );
    expect(forward).toHaveLength(1);
    expect(forward[0]?.kind).toBe('imports');
    const reverse = buildDependencyEdges(
      wus,
      [edge(depWu, appWu, "import x from 'pkg-app'")],
      root
    );
    expect(reverse).toHaveLength(1);
    expect(reverse[0]?.kind).toBe('imports');
  });

  it('when an import edge leaves the package pair, should still add the manifest edge', () => {
    // given: app depends on dep, plus import edges between app and an idle package
    // when: buildDependencyEdges runs
    // then: the unrelated imports do not suppress the app-to-dep package edge
    const root = makeWorkspace({
      app: { dependencies: { 'pkg-dep': '1.0.0' } },
      dep: {},
      idle: {}
    });
    const appWu = file('packages', 'app', 'src', 'index.ts');
    const depWu = file('packages', 'dep', 'src', 'index.ts');
    const idleWu = file('packages', 'idle', 'src', 'index.ts');
    const wus = [workUnit('W1', [appWu]), workUnit('W2', [depWu]), workUnit('W3', [idleWu])];
    const edges = buildDependencyEdges(wus, [edge(appWu, idleWu), edge(idleWu, appWu)], root);
    const packageEdges = edges.filter((candidate) => candidate.kind === 'package-dependency');
    expect(packageEdges).toHaveLength(1);
    expect(packageEdges[0]).toMatchObject({ from: 'W1', to: 'W2' });
  });

  it('when two packages depend on each other, should ignore the first manifest edge and add both directions', () => {
    // given: app depends on dep and dep depends on app with no source imports
    // when: buildDependencyEdges runs
    // then: both package-dependency directions are emitted
    const root = makeWorkspace({
      app: { dependencies: { 'pkg-dep': '1.0.0' } },
      dep: { dependencies: { 'pkg-app': '1.0.0' } }
    });
    const appWu = file('packages', 'app', 'src', 'index.ts');
    const depWu = file('packages', 'dep', 'src', 'index.ts');
    const edges = buildDependencyEdges(
      [workUnit('W1', [appWu]), workUnit('W2', [depWu])],
      [],
      root
    );
    expect(edges).toHaveLength(2);
    expect(edges.map((candidate) => `${candidate.from}->${candidate.to}`).sort()).toEqual([
      'W1->W2',
      'W2->W1'
    ]);
    expect(edges.every((candidate) => candidate.kind === 'package-dependency')).toBe(true);
  });

  it('when fewer than two workspace packages exist, should emit no package edges', () => {
    // given: a project root with no package.json manifest
    // when: buildDependencyEdges runs with no import edges
    // then: the edge list is empty
    const root = tempRoot();
    const wu = workUnit('W1', [file('src', 'a.ts')]);
    expect(buildDependencyEdges([wu], [], root)).toEqual([]);
  });
});

describe('(render) edge shape stays consistent across kinds', () => {
  it('when edges are emitted, should always use structural confidence and non-semantic flags', () => {
    // given: a workspace with one manifest dependency and one source import
    // when: buildDependencyEdges runs
    // then: both kinds carry the documented flags and differing weights
    const root = makeWorkspace({ app: { dependencies: { 'pkg-dep': '1.0.0' } }, dep: {} });
    const appWu = file('packages', 'app', 'src', 'index.ts');
    const depWu = file('packages', 'dep', 'src', 'index.ts');
    const rootWu = 'root.ts';
    const edges: DependencyEdge[] = buildDependencyEdges(
      [workUnit('W1', [appWu]), workUnit('W2', [depWu]), workUnit('W3', [rootWu])],
      [edge(rootWu, depWu, "import x from 'pkg-dep'")],
      root
    );
    const imports = edges.find((candidate) => candidate.kind === 'imports');
    const manifest = edges.find((candidate) => candidate.kind === 'package-dependency');
    expect(imports).toMatchObject({ weight: 10, isSemantic: false, confidence: 'structural' });
    expect(manifest).toMatchObject({ weight: 4, isSemantic: false, confidence: 'structural' });
    expect(imports?.from).toBe('W3');
    expect(manifest?.evidence).toContain('depends on');
  });
});
