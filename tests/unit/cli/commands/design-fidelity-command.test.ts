// tests/unit/cli/commands/design-fidelity-command.test.ts
//
// CLI layer of `peaks design fidelity`: option validation/refusals, session
// resolution, prior-record binding merge, evidence-write failures and the
// Commander registration (including the missing-parent guard).
//
// Dimensions covered: render, behavior, integration, a11y.

import { Command } from 'commander';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  IMPLEMENTATION_URL,
  PROTOTYPE_URL,
  baseGeometry,
  captureBoth,
  disposeProjects,
  envelopeOf,
  tempProject
} from '../../design/_fidelity-fixtures.js';
import {
  exitCodeForFidelity,
  registerDesignFidelityCommand,
  runDesignFidelity,
  type DesignFidelityCliOptions
} from '../../../../src/cli/commands/design-fidelity-command.js';

declareDimensions('tests/unit/cli/commands/design-fidelity-command.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const SESSION = 'sid-fidelity';
const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  disposeProjects();
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(withTokens: boolean): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-cli-fidelity-'));
  roots.push(root);
  if (withTokens) {
    mkdirSync(join(root, 'design'), { recursive: true });
    writeFileSync(
      join(root, 'design', 'tokens.json'),
      JSON.stringify({ space: { md: { $value: '16px' } } }),
      'utf8'
    );
  }
  return root;
}

function seedActiveSession(root: string, sessionId: string): void {
  const file = join(root, '.peaks', '_runtime', 'session.json');
  mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
  writeFileSync(
    file,
    JSON.stringify({ sessionId, projectRoot: root, createdAt: '2026-12-22T00:00:00.000Z' }),
    'utf8'
  );
}

function seedCorruptPrior(root: string): void {
  const dir = join(root, '.peaks', '_runtime', SESSION, 'design', 'fidelity');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'root.json'), '{ not json', 'utf8');
}

function optionsOf(root: string, extra: Partial<DesignFidelityCliOptions> = {}) {
  return { project: root, route: '/', sessionId: SESSION, json: true, ...extra };
}

describe('(render) evidence envelope and not-applicable route', () => {
  it('when a clean run passes, should print the pass data and exit zero', async () => {
    // given: a project with spacing tokens and a capture seam that answers both URLs
    // when: the fidelity command runs with a URL prototype and implementation
    // then: the envelope passes, names the evidence file and exits zero
    const root = tempProject();
    const capture = makeCapturedIo();
    const seam = captureBoth(
      IMPLEMENTATION_URL,
      () => baseGeometry(),
      () => baseGeometry()
    ).capture;
    await runDesignFidelity(
      optionsOf(root, {
        prototype: PROTOTYPE_URL,
        implementation: IMPLEMENTATION_URL,
        viewport: '390x844'
      }),
      capture.io,
      seam
    );
    const envelope = envelopeOf(capture.captured.text());
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('design.fidelity');
    const data = envelope.data as Record<string, unknown>;
    expect(data.verdict).toBe('pass');
    expect(String(data.evidencePath)).toContain('root.md');
    expect(process.exitCode).toBe(0);
  });

  it('when no prototype is supplied, should write not-applicable under the active session', async () => {
    // given: a project whose active session binding lives in session.json and dev mode
    // when: the fidelity command runs without --prototype or --session-id
    // then: it writes not-applicable under the active session and exits zero
    const root = makeRoot(true);
    seedActiveSession(root, 'sid-active');
    const capture = makeCapturedIo();
    await runDesignFidelity(
      { project: root, route: '/', mode: 'dev', json: true },
      capture.io,
      () => Promise.reject(new Error('capture must not run'))
    );
    const envelope = envelopeOf(capture.captured.text());
    expect(envelope.ok).toBe(true);
    const data = envelope.data as Record<string, unknown>;
    expect(data.verdict).toBe('not-applicable');
    expect(data.mode).toBe('dev');
    expect(
      existsSync(join(root, '.peaks', '_runtime', 'sid-active', 'design', 'fidelity', 'root.md'))
    ).toBe(true);
    expect(process.exitCode).toBe(0);
  });

  it('when registered under a design parent, should parse options and dispatch the action', async () => {
    // given: a program with an existing design command and a project root
    // when: design fidelity runs through Commander without --prototype
    // then: the action writes the not-applicable evidence for the requested session
    const root = makeRoot(true);
    const { io, captured } = makeCapturedIo();
    const program = new Command('peaks');
    program.command('design');
    registerDesignFidelityCommand(program, io);
    await program.parseAsync(
      ['design', 'fidelity', '/', '--project', root, '--session-id', SESSION, '--json'],
      { from: 'user' }
    );
    const envelope = envelopeOf(captured.text());
    expect(envelope.ok).toBe(true);
    expect((envelope.data as Record<string, unknown>).verdict).toBe('not-applicable');
    expect(
      existsSync(join(root, '.peaks', '_runtime', SESSION, 'design', 'fidelity', 'root.md'))
    ).toBe(true);
  });
});

describe('(behavior) option validation and prior-record binding', () => {
  it('when the mode is invalid, should refuse in text mode and exit two', async () => {
    // given: a --mode value that is neither prod nor dev
    // when: the fidelity command runs without --json
    // then: the refusal lands on stderr with the named code and exit code 2
    const root = makeRoot(false);
    const capture = makeCapturedIo();
    await runDesignFidelity(optionsOf(root, { mode: 'staging', json: false }), capture.io, () =>
      Promise.reject(new Error('capture must not run'))
    );
    expect(capture.captured.stdout).toEqual([]);
    expect(capture.captured.stderrText()).toContain('DESIGN_FIDELITY_MODE_INVALID');
    expect(process.exitCode).toBe(2);
  });

  it('when the viewport list is invalid, should refuse with the named JSON code', async () => {
    // given: a --viewport value that is not a WxH list
    // when: the fidelity command runs with --json
    // then: the JSON refusal names DESIGN_FIDELITY_VIEWPORT_INVALID and exits 2
    const root = makeRoot(false);
    const capture = makeCapturedIo();
    await runDesignFidelity(optionsOf(root, { viewport: '390-wide' }), capture.io, () =>
      Promise.reject(new Error('capture must not run'))
    );
    const envelope = envelopeOf(capture.captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_FIDELITY_VIEWPORT_INVALID');
    expect(process.exitCode).toBe(2);
  });

  it('when the prior record is corrupt and the run passes, should name the prior reason', async () => {
    // given: a corrupt prior evidence JSON and a passing capture pair
    // when: the fidelity command runs with a URL prototype
    // then: the pass carries the unreadable-record reason and exits zero
    const root = tempProject();
    seedCorruptPrior(root);
    const capture = makeCapturedIo();
    const seam = captureBoth(
      IMPLEMENTATION_URL,
      () => baseGeometry(),
      () => baseGeometry()
    ).capture;
    await runDesignFidelity(
      optionsOf(root, {
        prototype: PROTOTYPE_URL,
        implementation: IMPLEMENTATION_URL,
        viewport: '390x844'
      }),
      capture.io,
      seam
    );
    const data = envelopeOf(capture.captured.text()).data as Record<string, unknown>;
    expect(data.verdict).toBe('pass');
    expect(data.reason).toBe('prior record is not valid JSON');
    expect(process.exitCode).toBe(0);
  });

  it('when the prior record is corrupt and the oracle blocks, should join both reasons', async () => {
    // given: a corrupt prior evidence JSON and an unsupported implementation URL
    // when: the fidelity command runs
    // then: the blocked reason carries the oracle reason and the prior reason
    const root = tempProject();
    seedCorruptPrior(root);
    const capture = makeCapturedIo();
    await runDesignFidelity(
      optionsOf(root, {
        prototype: PROTOTYPE_URL,
        implementation: 'ftp://127.0.0.1/reports',
        viewport: '390x844'
      }),
      capture.io,
      () => Promise.reject(new Error('capture must not run'))
    );
    const data = envelopeOf(capture.captured.text()).data as Record<string, unknown>;
    expect(data.verdict).toBe('blocked');
    expect(String(data.reason)).toContain('http or https');
    expect(String(data.reason)).toContain('; prior record is not valid JSON');
    expect(process.exitCode).toBe(2);
  });

  it('when the verdict is fail, blocked or passing, should map the CLI exit code', () => {
    // given: each fidelity verdict value
    // when: exitCodeForFidelity maps them
    // then: fail is 1, blocked is 2 and pass/not-applicable are 0
    expect(exitCodeForFidelity('fail')).toBe(1);
    expect(exitCodeForFidelity('blocked')).toBe(2);
    expect(exitCodeForFidelity('pass')).toBe(0);
    expect(exitCodeForFidelity('not-applicable')).toBe(0);
  });
});

describe('(integration) filesystem refusals and write failures', () => {
  it('when the spacing token contract is missing, should block before capture', async () => {
    // given: a project without design/tokens.json
    // when: the fidelity command runs with prototype and implementation URLs
    // then: it records blocked with the token reason, skips capture and exits 2
    const root = makeRoot(false);
    const capture = makeCapturedIo();
    await runDesignFidelity(
      optionsOf(root, {
        prototype: PROTOTYPE_URL,
        implementation: IMPLEMENTATION_URL,
        viewport: '390x844'
      }),
      capture.io,
      () => Promise.reject(new Error('capture must not run'))
    );
    const data = envelopeOf(capture.captured.text()).data as Record<string, unknown>;
    expect(data.verdict).toBe('blocked');
    expect(String(data.reason)).toContain('spacing token contract');
    expect(process.exitCode).toBe(2);
  });

  it('when a prototype is supplied without an implementation, should block before capture', async () => {
    // given: a project with tokens and a prototype URL but no implementation URL
    // when: the fidelity command runs with --prototype only
    // then: the oracle blocks naming the missing implementation and exits 2
    const root = tempProject();
    const capture = makeCapturedIo();
    await runDesignFidelity(
      optionsOf(root, { prototype: PROTOTYPE_URL, viewport: '390x844' }),
      capture.io,
      () => Promise.reject(new Error('capture must not run'))
    );
    const data = envelopeOf(capture.captured.text()).data as Record<string, unknown>;
    expect(data.verdict).toBe('blocked');
    expect(String(data.reason)).toContain('without --implementation');
    expect(process.exitCode).toBe(2);
  });

  it('when the evidence directory cannot be created, should refuse with the write code', async () => {
    // given: a project whose .peaks path is a file rather than a directory
    // when: the fidelity command runs a not-applicable route
    // then: the evidence write fails cleanly with the named refusal and exit 2
    const root = makeRoot(true);
    writeFileSync(join(root, '.peaks'), 'not a directory', 'utf8');
    const capture = makeCapturedIo();
    await runDesignFidelity(optionsOf(root), capture.io, () =>
      Promise.reject(new Error('capture must not run'))
    );
    const envelope = envelopeOf(capture.captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_FIDELITY_EVIDENCE_WRITE_FAILED');
    expect(process.exitCode).toBe(2);
  });

  it('when capture throws, should refuse with DESIGN_FIDELITY_FAILED and exit 2', async () => {
    // given: a capture seam that throws an error
    // when: the fidelity command runs with valid URLs
    // then: the failure is caught as a named refusal and exit code is 2
    const root = tempProject();
    const capture = makeCapturedIo();
    await runDesignFidelity(
      optionsOf(root, {
        prototype: PROTOTYPE_URL,
        implementation: IMPLEMENTATION_URL,
        viewport: '390x844'
      }),
      capture.io,
      () => Promise.reject(new Error('capture boom'))
    );
    const envelope = envelopeOf(capture.captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_FIDELITY_FAILED');
    expect(envelope.message).toContain('capture boom');
    expect(process.exitCode).toBe(2);
  });
});

describe('(a11y) session resolution and parent-command guard', () => {
  it('when no usable session can be resolved, should refuse with DESIGN_FIDELITY_REQUIRES_SESSION', async () => {
    // given: a project with no active binding and no session id
    // when: the fidelity command runs
    // then: it refuses with the actionable session code and exit 2
    const root = makeRoot(false);
    const capture = makeCapturedIo();
    await runDesignFidelity({ project: root, route: '/', json: true }, capture.io, () =>
      Promise.reject(new Error('capture must not run'))
    );
    const envelope = envelopeOf(capture.captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_FIDELITY_REQUIRES_SESSION');
    expect(envelope.nextActions).toContain('Run this work inside an active peaks session.');
    expect(process.exitCode).toBe(2);
  });

  it('when the explicit session id is not a single path segment, should refuse it', async () => {
    // given: a --session-id carrying a path traversal segment
    // when: the fidelity command runs
    // then: it refuses with DESIGN_FIDELITY_REQUIRES_SESSION and exit 2
    const root = makeRoot(false);
    const capture = makeCapturedIo();
    await runDesignFidelity(
      { project: root, route: '/', sessionId: '../escape', json: true },
      capture.io,
      () => Promise.reject(new Error('capture must not run'))
    );
    const envelope = envelopeOf(capture.captured.text());
    expect(envelope.code).toBe('DESIGN_FIDELITY_REQUIRES_SESSION');
    expect(process.exitCode).toBe(2);
  });

  it('when no design parent command exists, should throw a clear registration error', () => {
    // given: a fresh program without a design command
    // when: registerDesignFidelityCommand tries to mount
    // then: it throws naming the missing parent and required registration order
    const { io } = makeCapturedIo();
    expect(() => registerDesignFidelityCommand(new Command('peaks'), io)).toThrow(
      'no `design` command on this program'
    );
  });
});
