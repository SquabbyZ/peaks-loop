// tests/unit/services/codegraph/codegraph-bin-override.test.ts
//
// 4-dimension unit test for the `PEAKS_CODEGRAPH_BIN` override in
// `createCodegraphInvocation` (`src/services/codegraph/codegraph-service-invocation.ts`):
// it changes only the script path in `args[0]`, keeps `executable` as
// `process.execPath`, leaves `resolveCodegraphUpstreamLayout()` (and its
// `moduleDir`) untouched, and is re-read at invocation time.
//
// Dimensions covered:
//   - render:      the invocation shape with the override set
//   - behavior:    unset / blank fallback, per-invocation re-read, layout untouched
//   - integration: the unit setupFiles stub as the spawned script, end to end through
//                  `buildCodegraphPreflightBlock` on a fresh tmp project
//   - a11y:        OMITTED — the override adds no human-facing text surface; error
//                  messages are unchanged
//
// Run with: pnpm vitest run tests/unit/services/codegraph/codegraph-bin-override.test.ts

import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withEnv } from '../../_setup/io.js';
import { buildCodegraphPreflightBlock } from '../../../../src/services/codegraph/codegraph-preflight-service.js';
import { createCodegraphInvocation } from '../../../../src/services/codegraph/codegraph-service-invocation.js';
import { resolveCodegraphUpstreamLayout } from '../../../../src/services/codegraph/codegraph-upstream-layout.js';

declareDimensions(
  'tests/unit/services/codegraph/codegraph-bin-override.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'the env override adds no human-facing text surface' }]
);

const STUB_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../_setup/codegraph-stub.cjs'
);

let base: string;
let project: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'peaks-cg-bin-override-'));
  project = join(base, 'project');
  mkdirSync(project, { recursive: true });
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

describe('render — invocation shape under the override', () => {
  it('when PEAKS_CODEGRAPH_BIN is set, should place it at args[0] and keep process.execPath', () => {
    // given: an override script path and a real project directory
    // when: a files invocation is built
    // then: the invocation carries the override first, keeps process.execPath and the subcommand argv
    const fakeScript = join(base, 'fake-codegraph.js');
    withEnv('PEAKS_CODEGRAPH_BIN', fakeScript);

    const invocation = createCodegraphInvocation({
      subcommand: 'files',
      project,
      json: true
    });

    expect(invocation).toEqual({
      executable: process.execPath,
      args: [fakeScript, 'files', '--json'],
      cwd: realpathSync.native(project),
      packageName: '@colbymchenry/codegraph',
      packageVersion: '1.6.7',
      subcommand: 'files'
    });
  });
});

describe('behavior — fallback, re-read and layout isolation', () => {
  it('when PEAKS_CODEGRAPH_BIN is unset or blank, should build args[0] from the real layout', () => {
    // given: the env var unset, empty and whitespace-only
    // when: an invocation is built under each state
    // then: every state falls back to the resolved upstream layout path
    const layoutBinary = resolveCodegraphUpstreamLayout().binaryPath;

    withEnv('PEAKS_CODEGRAPH_BIN', undefined);
    const unset = createCodegraphInvocation({ subcommand: 'status', project });
    withEnv('PEAKS_CODEGRAPH_BIN', '');
    const empty = createCodegraphInvocation({ subcommand: 'status', project });
    withEnv('PEAKS_CODEGRAPH_BIN', '   ');
    const blank = createCodegraphInvocation({ subcommand: 'status', project });

    expect(unset.args[0]).toBe(layoutBinary);
    expect(empty.args[0]).toBe(layoutBinary);
    expect(blank.args[0]).toBe(layoutBinary);
  });

  it('when PEAKS_CODEGRAPH_BIN changes after import, should re-read it per invocation', () => {
    // given: the env toggled after this module was imported
    // when: an invocation is built while unset and then while set
    // then: args[0] follows the current value each time
    withEnv('PEAKS_CODEGRAPH_BIN', undefined);
    const real = createCodegraphInvocation({ subcommand: 'status', project });
    const fakeScript = join(base, 'toggled-codegraph.js');
    withEnv('PEAKS_CODEGRAPH_BIN', fakeScript);
    const overridden = createCodegraphInvocation({ subcommand: 'status', project });

    expect(real.args[0]).toBe(resolveCodegraphUpstreamLayout().binaryPath);
    expect(overridden.args[0]).toBe(fakeScript);
  });

  it('when PEAKS_CODEGRAPH_BIN is set, should leave the upstream layout resolution unchanged', () => {
    // given: the real upstream layout and an override pointing elsewhere
    // when: the override is set and the layout is resolved again
    // then: binaryPath and moduleDir still name the real install
    withEnv('PEAKS_CODEGRAPH_BIN', undefined);
    const before = resolveCodegraphUpstreamLayout();
    const fakeScript = join(base, 'elsewhere-codegraph.js');
    withEnv('PEAKS_CODEGRAPH_BIN', fakeScript);
    const after = resolveCodegraphUpstreamLayout();

    expect(after.binaryPath).toBe(before.binaryPath);
    expect(after.moduleDir).toBe(before.moduleDir);
    expect(after.binaryPath).not.toBe(fakeScript);
  });
});

describe('integration — setupFiles stub and preflight round trip', () => {
  it('when vitest setup has run, should point an imported invocation at the stub script', () => {
    // given: the unit setupFiles entry sets PEAKS_CODEGRAPH_BIN to codegraph-stub.cjs
    // when: an invocation is built without touching the env
    // then: args[0] is that stub path and executable stays process.execPath
    expect(process.env.PEAKS_CODEGRAPH_BIN).toBe(STUB_PATH);

    const invocation = createCodegraphInvocation({ subcommand: 'status', project });

    expect(invocation.args[0]).toBe(STUB_PATH);
    expect(invocation.executable).toBe(process.execPath);
  });

  it('when a fresh tmp project runs the preflight, should return the stub block quickly', async () => {
    // given: a fresh tmp project and the setupFiles stub as the codegraph binary
    // when: buildCodegraphPreflightBlock runs with the default process runner
    // then: the stub init writes codegraph.db and the stub files listing renders a block fast
    const startedAt = Date.now();
    const result = await buildCodegraphPreflightBlock(project);
    const elapsedMs = Date.now() - startedAt;

    expect(existsSync(join(project, '.codegraph', 'codegraph.db'))).toBe(true);
    expect(result.available).toBe(true);
    if (result.available) {
      expect(result.block).toContain('## Codegraph structure');
      expect(result.block).toContain('2 files indexed in the codegraph index:');
      expect(result.fileCount).toBe(2);
    }
    expect(elapsedMs).toBeLessThan(10_000);
  });
});
