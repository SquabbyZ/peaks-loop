// tests/unit/cli/design-prototype-command.test.ts
//
// `peaks design prototype capture`: the registered help surface and the runner,
// with an injected source/capture/serve/diff seam so no test opens a browser.
//
// Dimensions covered:
//   - render:      the registered help and the success envelope
//   - behavior:    image-only, HTML-with-implementation, and refusal exits
//   - integration: real project files and the written meta
//   - a11y:        refusals exit 2 with a stable DESIGN_PROTOTYPE_* code
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import { rgbPng } from '../design/_png-bytes.js';
import { registerDesignCommands } from '../../../src/cli/commands/design-commands.js';
import { registerDesignPrototypeCommand } from '../../../src/cli/commands/design-prototype-command.js';
import { runDesignPrototypeCapture } from '../../../src/services/design/prototype/prototype-run.js';
import type { PrototypeRunDeps } from '../../../src/services/design/prototype/prototype-run-model.js';
import { classifyPrototypeSource } from '../../../src/services/design/prototype/prototype-source.js';

declareDimensions('tests/unit/cli/design-prototype-command.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-design-prototype-'));
  roots.push(root);
  return root;
}

/** The project binding `getSessionIdCanonical` reads. */
function prepareSessionDir(root: string): void {
  const runtime = join(root, '.peaks', '_runtime');
  mkdirSync(runtime, { recursive: true });
  writeFileSync(join(root, '.peaks', 'config.json'), JSON.stringify({ schemaVersion: 1 }), 'utf8');
  writeFileSync(
    join(runtime, 'session.json'),
    JSON.stringify({ sessionId: 'sid-prototype', projectRoot: root }),
    'utf8'
  );
}

function prototypeCommand(): Command {
  const program = new Command();
  const io = makeCapturedIo().io;
  registerDesignCommands(program, io);
  registerDesignPrototypeCommand(program, io);
  const design = program.commands.find((command) => command.name() === 'design');
  const prototype = design?.commands.find((command) => command.name() === 'prototype');
  const capture = prototype?.commands.find((command) => command.name() === 'capture');
  if (capture === undefined) throw new Error('design prototype capture is not registered');
  return capture;
}

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  data: {
    advisory: boolean;
    snapshotDir: string;
    metaPath: string;
    source: { kind: string; sha256: string };
    prototype: { screenshots: string[] };
    implementation: { url: string; screenshots: string[] } | null;
    viewports: { viewport: string; mismatchPct: number }[];
  };
};

function deps(overrides: Partial<PrototypeRunDeps> = {}): PrototypeRunDeps {
  const capture: PrototypeRunDeps['capture'] = async (input) => {
    writeFileSync(input.screenshotPath, Buffer.from('png'));
    return {
      ok: true,
      title: 'Prototype',
      finalUrl: input.url,
      html: '<html><body>hello</body></html>',
      screenshotPath: input.screenshotPath
    };
  };
  const diff: PrototypeRunDeps['diff'] = async (input) => ({
    ok: true,
    mismatchPct: 1.5,
    verdict: 'divergent',
    diffPixels: 12,
    diffImage: join(input.outDir, 'diff.png'),
    reportPath: join(input.outDir, 'report.md'),
    htmlReportPath: join(input.outDir, 'report.html'),
    resultPath: join(input.outDir, 'result.json')
  });
  return {
    classify: classifyPrototypeSource,
    capture,
    serve: async () => ({
      ok: true,
      service: {
        url: 'http://127.0.0.1:43210/',
        loopback: true,
        close: async () => undefined
      }
    }),
    diff,
    now: () => new Date('2026-12-10T00:00:00.000Z'),
    ...overrides
  };
}

describe('Scenario: render — the registered command and the success envelope', () => {
  it('when the command help renders, should list every input flag', () => {
    // given: the registered design prototype capture command
    // when: its help is rendered
    // then: every input the surface accepts appears
    const help = prototypeCommand().helpInformation();
    expect(help).toContain('--project <path>');
    expect(help).toContain('--prototype <url|file>');
    expect(help).toContain('--implementation <url>');
    expect(help).toContain('--allow-private-host <host>');
    expect(help).toContain('--storage-state <file>');
    expect(help).toContain('--out <dir>');
    expect(help).toContain('--viewport <list>');
    expect(help).toContain('--slug <name>');
    expect(help).toContain('--json');
  });

  it('when a PNG source has no implementation, should print an advisory envelope with no viewports', async () => {
    // given: a PNG prototype and a bound session
    // when: the runner executes with injected deps
    // then: the envelope is advisory and no diff ran
    const root = project();
    prepareSessionDir(root);
    writeFileSync(
      join(root, 'prototype.png'),
      rgbPng({ width: 40, height: 20, pixel: () => [1, 2, 3] })
    );
    const { io, captured } = makeCapturedIo();
    await runDesignPrototypeCapture(
      { project: root, prototype: 'prototype.png', json: true },
      io,
      deps()
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('design.prototype.capture');
    expect(envelope.data.advisory).toBe(true);
    expect(envelope.data.viewports).toHaveLength(0);
    expect(envelope.data.source.kind).toBe('image');
    const meta = JSON.parse(readFileSync(join(root, envelope.data.metaPath), 'utf8')) as {
      viewports: { width: number; height: number }[];
    };
    expect(meta.viewports[0]?.width).toBe(40);
  });
});

describe('Scenario: behavior and integration — the HTML path and refusals', () => {
  it('when an HTML source has an implementation, should capture every viewport twice and diff each pair', async () => {
    // given: a local HTML file, a loopback implementation and a bound session
    // when: the runner executes with injected deps
    // then: capture runs for both sides at all three viewports and the meta lists them
    const root = project();
    prepareSessionDir(root);
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>P</title><body>hello</body>');
    const capture = vi.fn<PrototypeRunDeps['capture']>(async (input) => {
      writeFileSync(input.screenshotPath, Buffer.from('png'));
      return {
        ok: true,
        title: 'P',
        finalUrl: input.url,
        html: '<html><body>hello</body></html>',
        screenshotPath: input.screenshotPath
      };
    });
    const diff = vi.fn<PrototypeRunDeps['diff']>(async (input) => ({
      ok: true,
      mismatchPct: 0.4,
      verdict: 'close',
      diffPixels: 3,
      diffImage: join(input.outDir, 'diff.png'),
      reportPath: join(input.outDir, 'report.md'),
      htmlReportPath: join(input.outDir, 'report.html'),
      resultPath: join(input.outDir, 'result.json')
    }));
    const { io, captured } = makeCapturedIo();
    await runDesignPrototypeCapture(
      {
        project: root,
        prototype: 'index.html',
        implementation: 'http://localhost:5173/',
        json: true
      },
      io,
      deps({ capture, diff })
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(capture).toHaveBeenCalledTimes(6);
    expect(diff).toHaveBeenCalledTimes(3);
    expect(envelope.data.viewports.map((entry) => entry.viewport)).toEqual([
      '390x844',
      '834x1112',
      '1280x800'
    ]);
    expect(envelope.data.implementation?.url).toBe('http://localhost:5173/');
    expect(existsSync(join(root, envelope.data.metaPath))).toBe(true);
  });

  it('when no session resolves and no --out is given, should refuse with the requires-session code', async () => {
    // given: a project with no session binding and no --out
    // when: the runner executes
    // then: it exits 2 naming the session requirement
    const root = project();
    writeFileSync(
      join(root, 'prototype.png'),
      rgbPng({ width: 4, height: 4, pixel: () => [0, 0, 0] })
    );
    const { io, captured } = makeCapturedIo();
    await runDesignPrototypeCapture(
      { project: root, prototype: 'prototype.png', json: true },
      io,
      deps()
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_PROTOTYPE_REQUIRES_SESSION');
    expect(process.exitCode).toBe(2);
  });

  it('when the capture refuses, should exit 2 without printing a success envelope', async () => {
    // given: a capture seam that returns a login wall
    // when: the runner executes
    // then: the refusal code is printed and no success data is emitted
    const root = project();
    prepareSessionDir(root);
    writeFileSync(join(root, 'index.html'), '<!doctype html><body>hello</body>');
    const capture: PrototypeRunDeps['capture'] = async (input) => ({
      ok: false,
      code: 'DESIGN_PROTOTYPE_LOGIN_WALL',
      message: `the page needs a storage state (${input.url})`
    });
    const { io, captured } = makeCapturedIo();
    await runDesignPrototypeCapture(
      { project: root, prototype: 'index.html', json: true },
      io,
      deps({ capture })
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_PROTOTYPE_LOGIN_WALL');
    expect(process.exitCode).toBe(2);
  });

  it('when the implementation URL is outside the trust boundary, should refuse before any capture', async () => {
    // given: a public implementation URL and a bound session
    // when: the runner executes
    // then: the URL is refused with the unsafe code
    const root = project();
    prepareSessionDir(root);
    writeFileSync(join(root, 'index.html'), '<!doctype html><body>hello</body>');
    const capture = vi.fn<PrototypeRunDeps['capture']>(async () => {
      throw new Error('capture must not run');
    });
    const { io, captured } = makeCapturedIo();
    await runDesignPrototypeCapture(
      {
        project: root,
        prototype: 'index.html',
        implementation: 'https://example.com/app',
        json: true
      },
      io,
      deps({ capture })
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_PROTOTYPE_URL_UNSAFE');
    expect(capture).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(2);
  });
});
