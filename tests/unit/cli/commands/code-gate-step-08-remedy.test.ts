// tests/unit/cli/commands/code-gate-step-08-remedy.test.ts
//
// The Step 0.8 remedy arm: stdin payload reading (TTY, streamed chunks, malformed
// input, stream error, settled guard, timeout) and the allow document printed
// for a remedy-command verdict.

import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  printGateStep08RemedyCommand,
  readHookCommand
} from '../../../../src/cli/commands/code-gate-step-08-remedy.js';

declareDimensions('tests/unit/cli/commands/code-gate-step-08-remedy.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type FakeStdin = EventEmitter & {
  isTTY?: boolean;
  setEncoding: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
};

function fakeStdin(emits: Array<[string, unknown[]]>, isTTY = false): FakeStdin {
  const fake = new EventEmitter() as FakeStdin;
  fake.isTTY = isTTY;
  fake.setEncoding = vi.fn();
  fake.pause = vi.fn();
  const originalOn = fake.on.bind(fake);
  let scheduled = false;
  fake.on = ((event: string, listener: (...args: unknown[]) => void) => {
    originalOn(event, listener);
    if (!scheduled) {
      scheduled = true;
      queueMicrotask(() => {
        for (const [name, args] of emits) fake.emit(name, ...args);
      });
    }
    return fake;
  }) as typeof fake.on;
  return fake;
}

async function withFakeStdin<T>(fake: FakeStdin, fn: () => Promise<T>): Promise<T> {
  const descriptor = Object.getOwnPropertyDescriptor(process, 'stdin');
  Object.defineProperty(process, 'stdin', { value: fake, configurable: true });
  try {
    return await fn();
  } finally {
    if (descriptor) Object.defineProperty(process, 'stdin', descriptor);
  }
}

type Envelope = {
  ok: boolean;
  command: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
});

function parseEnvelope(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

describe('(behavior) hook payload command extraction', () => {
  it('when stdin is a TTY, should resolve undefined without reading the stream', async () => {
    // given: a fake TTY stdin
    // when: readHookCommand runs
    // then: the stream is never encoded or read and the result is undefined
    const fake = fakeStdin([], true);

    const result = await withFakeStdin(fake, () => readHookCommand());

    expect(result).toBeUndefined();
    expect(fake.setEncoding).not.toHaveBeenCalled();
    expect(fake.pause).not.toHaveBeenCalled();
  });

  it('when stdin streams Buffer and string chunks then end, should parse tool_input', async () => {
    // given: a payload split across a Buffer chunk and a string chunk
    // when: readHookCommand runs
    // then: the concatenated JSON yields tool_input.command
    const fake = fakeStdin([
      ['data', [Buffer.from('{"tool_input":')]],
      ['data', ['{"command":"peaks code detect-job --isJob false"}}']],
      ['end', []]
    ]);

    const result = await withFakeStdin(fake, () => readHookCommand());

    expect(result).toBe('peaks code detect-job --isJob false');
    expect(fake.setEncoding).toHaveBeenCalledWith('utf8');
    expect(fake.pause).toHaveBeenCalled();
  });

  it('when the payload uses input.command instead of tool_input, should fall back to it', async () => {
    // given: a hook payload with an input object and no tool_input
    // when: readHookCommand runs
    // then: input.command is returned
    const fake = fakeStdin([
      ['data', ['{"input":{"command":"git status"}}']],
      ['end', []]
    ]);

    const result = await withFakeStdin(fake, () => readHookCommand());

    expect(result).toBe('git status');
  });

  it('when stdin carries malformed JSON, should resolve undefined', async () => {
    // given: a non-JSON stdin payload
    // when: readHookCommand runs
    // then: parsing failure becomes undefined and the stream is paused
    const fake = fakeStdin([
      ['data', ['{not-json']],
      ['end', []]
    ]);

    const result = await withFakeStdin(fake, () => readHookCommand());

    expect(result).toBeUndefined();
    expect(fake.pause).toHaveBeenCalledTimes(1);
  });

  it('when the payload has no tool_input or input object, should resolve undefined', async () => {
    // given: a valid JSON object carrying neither command container
    // when: readHookCommand runs
    // then: there is no command to extract
    const fake = fakeStdin([
      ['data', ['{"other":true}']],
      ['end', []]
    ]);

    const result = await withFakeStdin(fake, () => readHookCommand());

    expect(result).toBeUndefined();
  });

  it('when the payload has an empty tool_input object, should resolve undefined', async () => {
    // given: a valid JSON object whose tool_input omits command
    // when: readHookCommand runs
    // then: pluckString returns undefined
    const fake = fakeStdin([
      ['data', ['{"tool_input":{}}']],
      ['end', []]
    ]);

    const result = await withFakeStdin(fake, () => readHookCommand());

    expect(result).toBeUndefined();
  });

  it('when the stream errors, should resolve undefined', async () => {
    // given: a fake non-TTY stdin emitting only an error
    // when: readHookCommand runs
    // then: the stream error is absorbed and the result is undefined
    const fake = fakeStdin([['error', [new Error('stream failed')]]]);

    const result = await withFakeStdin(fake, () => readHookCommand());

    expect(result).toBeUndefined();
    expect(fake.pause).toHaveBeenCalledTimes(1);
  });

  it('when end and error both fire after data, should settle once with the data', async () => {
    // given: a fake stdin that emits data, end and then an error
    // when: readHookCommand runs
    // then: the end listener wins and the later error does not pause twice
    const fake = fakeStdin([
      ['data', ['{"tool_input":{"command":"echo hi"}}']],
      ['end', []],
      ['error', [new Error('late error')]]
    ]);

    const result = await withFakeStdin(fake, () => readHookCommand());

    expect(result).toBe('echo hi');
    expect(fake.pause).toHaveBeenCalledTimes(1);
  });
});

describe('(integration) stream timeout and timer cleanup', () => {
  it('when no end event arrives before the timeout, should resolve undefined', async () => {
    // given: a non-TTY stdin that emits nothing and a shimmed setTimeout
    // when: readHookCommand runs and the timer fires
    // then: the timeout resolves an empty payload without hanging
    vi.spyOn(globalThis, 'clearTimeout').mockImplementation(
      (() => undefined) as typeof clearTimeout
    );
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      handler: () => void
    ) => {
      queueMicrotask(handler);
      return { unref: vi.fn() } as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout);
    const fake = fakeStdin([]);

    const result = await withFakeStdin(fake, () => readHookCommand());

    expect(result).toBeUndefined();
    expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 2_000);
    expect(fake.pause).toHaveBeenCalledTimes(1);
  });
});

describe('(render) and (a11y) remedy allow document', () => {
  it('when hint actions are present, should emit one JSON document and next lines on stderr', () => {
    // given: a remedy verdict and one context hint
    // when: printGateStep08RemedyCommand runs
    // then: stdout is one allow envelope and stderr carries both next action lines
    const { io, captured } = makeCapturedIo();

    printGateStep08RemedyCommand(
      { kind: 'allow-remedy-command', reason: 'remedy reason' },
      ['hint one'],
      io
    );

    const envelope = parseEnvelope(captured);
    const parsed = JSON.parse(captured.text()) as Record<string, unknown>;
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('code.gate-step-08');
    expect(envelope.data).toEqual({
      allow: true,
      mode: 'remedy-command',
      decision: null,
      nextSlice: null
    });
    expect(envelope.nextActions).toEqual(['remedy reason', 'hint one']);
    expect(parsed).not.toHaveProperty('decision');
    expect(captured.stderr.join('')).toBe('next: remedy reason\nnext: hint one\n');
    expect(process.exitCode).toBe(0);
  });

  it('when no hint actions are present, should emit only the verdict reason action', () => {
    // given: a remedy verdict and an empty hint list
    // when: printGateStep08RemedyCommand runs
    // then: the envelope and stderr mention only the verdict reason
    const { io, captured } = makeCapturedIo();

    printGateStep08RemedyCommand({ kind: 'allow-remedy-command', reason: 'only reason' }, [], io);

    expect(parseEnvelope(captured).nextActions).toEqual(['only reason']);
    expect(captured.stderr.join('')).toBe('next: only reason\n');
  });
});
