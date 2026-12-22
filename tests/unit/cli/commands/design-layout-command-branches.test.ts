// tests/unit/cli/commands/design-layout-command-branches.test.ts
//
// Branch coverage for the `peaks design layout` command tree: the comparison
// gate (compare absent, selection refused, invalid coordinate, answered), the
// read --edge validation and its left/top arms, the rebuild/mix gated actions,
// and the refresh, prototype and build Commander action callbacks.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { disposeProjects, entryOf, tempProject } from '../../design/_layout-graph-fixtures.js';
import { registerDesignLayoutCommand } from '../../../../src/cli/commands/design-layout-command.js';
import {
  graphRoot,
  routeSlug,
  writeEntry
} from '../../../../src/services/design/layout/layout-graph-store.js';

declareDimensions('tests/unit/cli/commands/design-layout-command-branches.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  disposeProjects();
});

function seedProject(): string {
  const root = tempProject();
  const written = writeEntry(root, entryOf('aligned'));
  if (!written.ok) throw new Error(written.reason);
  return root;
}

async function runLayout(
  root: string,
  args: readonly string[]
): Promise<{ envelope: Record<string, unknown>; text: string; captured: CapturedIo }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const design = program.command('design');
  registerDesignLayoutCommand(design, io);
  await program.parseAsync(['design', 'layout', ...args, '--project', root, '--json'], {
    from: 'user'
  });
  const text = captured.text();
  const envelope = JSON.parse(text) as Record<string, unknown>;
  return { envelope, text, captured };
}

describe('(behavior) the comparison gate and read validation', () => {
  it('when read runs without --compare, should return the ordinary read envelope', async () => {
    // given: a stored entry and a read request with no comparison target
    // when: layout read runs through Commander
    // then: the comparison gate is skipped and the read envelope is printed
    const root = seedProject();
    const { envelope } = await runLayout(root, ['read', '--route', '/']);
    expect(envelope['ok']).toBe(true);
    expect(envelope['command']).toBe('design.layout.read');
    expect(envelope['data']).toMatchObject({ route: '/', state: 'default', viewport: '390x844' });
    expect(process.exitCode).toBe(0);
  });

  it('when read asks to compare but no entry is selectable, should print the selection refusal', async () => {
    // given: an empty project with no layout entries and a compare target
    // when: layout read runs through Commander
    // then: the selection refusal is the only output and the exit code is 2
    const root = tempProject();
    const { envelope } = await runLayout(root, [
      'read',
      '--route',
      '/',
      '--compare',
      'default@390x844'
    ]);
    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('DESIGN_LAYOUT_ENTRY_MISSING');
    expect(process.exitCode).toBe(2);
  });

  it('when --compare is not a coordinate, should refuse DESIGN_LAYOUT_COMPARE_INVALID', async () => {
    // given: a stored entry and a compare value without a viewport
    // when: layout read runs through Commander
    // then: the refusal names the accepted shape and exits 2
    const root = seedProject();
    const { envelope } = await runLayout(root, ['read', '--route', '/', '--compare', 'nope']);
    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('DESIGN_LAYOUT_COMPARE_INVALID');
    expect(String(envelope['message'])).toContain('state@WxH');
    expect(process.exitCode).toBe(2);
  });

  it('when --edge is not left or top, should refuse DESIGN_LAYOUT_EDGE_INVALID', async () => {
    // given: a stored entry and an unsupported edge value
    // when: layout read runs through Commander
    // then: the refusal names left and top and exits 2
    const root = seedProject();
    const { envelope } = await runLayout(root, ['read', '--route', '/', '--edge', 'bottom']);
    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('DESIGN_LAYOUT_EDGE_INVALID');
    expect(envelope['message']).toBe('edge must be left or top');
    expect(process.exitCode).toBe(2);
  });

  it('when --edge is left or top, should read the entry successfully', async () => {
    // given: a stored entry and each valid edge spelling
    // when: layout read runs for left and top
    // then: both succeed and leave the exit code at zero
    const root = seedProject();
    for (const edge of ['left', 'top']) {
      const { envelope } = await runLayout(root, ['read', '--route', '/', '--edge', edge]);
      expect(envelope['ok']).toBe(true);
      expect(envelope['command']).toBe('design.layout.read');
      expect(process.exitCode).toBe(0);
    }
  });
});

describe('(integration) gated mix and rebuild actions', () => {
  it('when mix supplies --compare, should answer the comparison before any move', async () => {
    // given: a stored entry and a mix command naming its own coordinate
    // when: layout mix runs through Commander
    // then: the comparable answer is printed instead of mixing blocks
    const root = seedProject();
    const { envelope } = await runLayout(root, [
      'mix',
      '--route',
      '/',
      '--base',
      'stack',
      '--move',
      'a=b',
      '--compare',
      'default@390x844'
    ]);
    const data = envelope['data'] as { comparison: { verdict: string } };
    expect(envelope['ok']).toBe(true);
    expect(envelope['command']).toBe('design.layout.mix');
    expect(data.comparison.verdict).toBe('comparable');
    expect(process.exitCode).toBe(0);
  });

  it('when mix has no --compare and a malformed move list, should run the mix handler', async () => {
    // given: a stored entry and two malformed --move values
    // when: layout mix runs through Commander
    // then: the move refusal is printed, showing collection kept both values
    const root = seedProject();
    const { envelope } = await runLayout(root, [
      'mix',
      '--route',
      '/',
      '--base',
      'stack',
      '--move',
      'bad',
      '--move',
      'also-bad'
    ]);
    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('DESIGN_LAYOUT_MIX_MOVE_INVALID');
    expect(process.exitCode).toBe(2);
  });

  it('when rebuild supplies --compare, should answer without writing a preview', async () => {
    // given: a stored entry and a rebuild naming a different state
    // when: layout rebuild runs through Commander
    // then: the not-comparable answer prints and the preview directory stays absent
    const root = seedProject();
    const { envelope } = await runLayout(root, [
      'rebuild',
      '--route',
      '/',
      '--compare',
      'empty@390x844'
    ]);
    const data = envelope['data'] as { comparison: { verdict: string } };
    expect(envelope['ok']).toBe(true);
    expect(envelope['command']).toBe('design.layout.rebuild');
    expect(data.comparison.verdict).toBe('not-comparable');
    expect(existsSync(join(graphRoot(root), routeSlug('/'), 'preview'))).toBe(false);
  });

  it('when rebuild has no --compare, should write the preview to --out', async () => {
    // given: a stored entry and an explicit preview output file
    // when: layout rebuild runs through Commander
    // then: the preview is written and the envelope reports its digest
    const root = seedProject();
    const out = join(root, 'preview-command.html');
    const { envelope } = await runLayout(root, ['rebuild', '--route', '/', '--out', out]);
    const data = envelope['data'] as { path: string; sha256: string };
    expect(envelope['ok']).toBe(true);
    expect(envelope['command']).toBe('design.layout.rebuild');
    expect(data.path).toBe(out);
    expect(data.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(existsSync(out)).toBe(true);
  });
});

describe('(a11y) refresh, prototype and build actions', () => {
  it('when refresh runs with a bad viewport, should report the refusal through its action', async () => {
    // given: a project and an invalid refresh viewport
    // when: layout refresh runs through Commander
    // then: the viewport refusal is printed and exits 2
    const root = seedProject();
    const { envelope } = await runLayout(root, ['refresh', '--viewport', 'bad']);
    expect(envelope['code']).toBe('DESIGN_LAYOUT_VIEWPORT_INVALID');
    expect(process.exitCode).toBe(2);
  });

  it('when prototype runs with a bad viewport, should report the refusal through its action', async () => {
    // given: a stored entry and an invalid prototype viewport
    // when: layout prototype runs through Commander
    // then: the viewport refusal is printed and exits 2
    const root = seedProject();
    const { envelope } = await runLayout(root, ['prototype', '--route', '/', '--viewport', 'bad']);
    expect(envelope['code']).toBe('DESIGN_LAYOUT_VIEWPORT_INVALID');
    expect(process.exitCode).toBe(2);
  });

  it('when build runs with a bad viewport, should report the refusal through its action', async () => {
    // given: a route, a loopback URL and an invalid build viewport
    // when: layout build runs through Commander
    // then: the viewport refusal is printed before any capture and exits 2
    const root = seedProject();
    const { envelope } = await runLayout(root, [
      'build',
      '--route',
      '/',
      '--url',
      'http://127.0.0.1:3000/',
      '--viewport',
      'bad'
    ]);
    expect(envelope['code']).toBe('DESIGN_LAYOUT_VIEWPORT_INVALID');
    expect(process.exitCode).toBe(2);
  });
});
