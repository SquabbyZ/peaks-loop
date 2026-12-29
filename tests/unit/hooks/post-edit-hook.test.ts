/**
 * Edit-time format + lint hook (`peaks hooks post-edit`): payload + skip rules,
 * project-config-driven Prettier/ESLint detection, format-then-report order,
 * lint exit-2 contract, warnings-only/clean silence, and the `postEditHook`
 * opt-out.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../_setup/io.js';
import { runHooksPostEdit } from '../../../src/cli/commands/hooks-post-edit-command.js';
import { detectProjectTools, runPostEditHook } from '../../../src/services/hooks/post-edit-hook.js';
import {
  loadPreferences,
  savePreferences
} from '../../../src/services/preferences/preferences-service.js';
import {
  formatPostEditReport,
  parseEslintFindings
} from '../../../src/services/hooks/post-edit-report.js';

declareDimensions('tests/unit/hooks/post-edit-hook.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const PRETTIER_STUB = `const fs = require('node:fs');
const log = process.env.PEAKS_TEST_STUB_LOG;
if (log) fs.appendFileSync(log, JSON.stringify({ tool: 'prettier', args: process.argv.slice(2) }) + '\\n');
const target = process.argv[process.argv.length - 1];
const text = fs.readFileSync(target, 'utf8');
if (process.env.PEAKS_TEST_PRETTIER_FAIL === '1') {
  fs.writeFileSync(target, 'CORRUPTED BY FAILED FORMATTER');
  process.exit(1);
}
fs.writeFileSync(target, text.trim().split(/\\n+/).map((l) => l.replace(/\\s+/g, ' ').trim()).join('\\n') + '\\n');
`;

const ESLINT_STUB = `const fs = require('node:fs');
const log = process.env.PEAKS_TEST_STUB_LOG;
if (log) fs.appendFileSync(log, JSON.stringify({ tool: 'eslint', args: process.argv.slice(2) }) + '\\n');
process.stdout.write(process.env.PEAKS_TEST_ESLINT_OUTPUT || '[]');
process.exit(process.env.PEAKS_TEST_ESLINT_EXIT === '1' ? 1 : 0);
`;

const roots: string[] = [];

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-post-edit-'));
  roots.push(root);
  return root;
}

function writeFile(root: string, rel: string, content: string): string {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return abs;
}

function installStub(root: string, tool: 'prettier' | 'eslint'): void {
  const rel =
    tool === 'prettier'
      ? 'node_modules/prettier/bin/prettier.cjs'
      : 'node_modules/eslint/bin/eslint.js';
  writeFile(root, rel, tool === 'prettier' ? PRETTIER_STUB : ESLINT_STUB);
}

function logPath(root: string): string {
  return join(root, 'stub-log.jsonl');
}

function readLog(root: string): Array<{ tool: string; args: string[] }> {
  const path = logPath(root);
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as { tool: string; args: string[] });
}

function payloadFor(filePath: string): unknown {
  return { tool_name: 'Edit', tool_input: { file_path: filePath } };
}

function eslintOutput(messages: Array<Record<string, unknown>>): string {
  return JSON.stringify([{ filePath: 'ignored', messages }]);
}

afterEach(() => {
  process.exitCode = 0;
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

describe('render — output shape', () => {
  it('when lint errors exist, should emit the report on stderr and nothing on stdout', async () => {
    // given: a project with an ESLint config and a stub binary reporting one error
    // when: the hook command runs through its stdin seam
    // then: exit 2, empty stdout, stderr names file, rule id, line and message
    const root = makeProject();
    writeFile(root, '.eslintrc.json', '{}');
    installStub(root, 'eslint');
    const target = writeFile(root, 'src/a.ts', 'const x = 1;\n');
    withEnv('PEAKS_TEST_STUB_LOG', logPath(root));
    withEnv(
      'PEAKS_TEST_ESLINT_OUTPUT',
      eslintOutput([
        { ruleId: 'no-unused-vars', severity: 2, line: 3, column: 5, message: 'unused var' }
      ])
    );
    withEnv('PEAKS_TEST_ESLINT_EXIT', '1');
    process.exitCode = 0;
    const { io, captured } = makeCapturedIo();
    withEnv('PEAKS_HOOK_STDIN', JSON.stringify(payloadFor(target)));
    await runHooksPostEdit(io, { project: root });
    expect(process.exitCode).toBe(2);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('src/a.ts');
    expect(captured.stderrText()).toContain('3:5 no-unused-vars unused var');
  });

  it('when a clean file is linted, should emit nothing and exit 0', async () => {
    // given: a project with an ESLint config whose stub reports no messages
    // when: the hook command runs
    // then: silent success
    const root = makeProject();
    writeFile(root, '.eslintrc.json', '{}');
    installStub(root, 'eslint');
    const target = writeFile(root, 'src/a.ts', 'const x = 1;\n');
    withEnv('PEAKS_TEST_STUB_LOG', logPath(root));
    withEnv('PEAKS_TEST_ESLINT_OUTPUT', '[]');
    process.exitCode = 0;
    const { io, captured } = makeCapturedIo();
    withEnv('PEAKS_HOOK_STDIN', JSON.stringify(payloadFor(target)));
    await runHooksPostEdit(io, { project: root });
    expect(process.exitCode).toBe(0);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderr).toEqual([]);
  });

  it('when only warnings exist, should emit nothing and exit 0', async () => {
    // given: an ESLint config whose stub reports severity 1 only
    // when: the hook command runs
    // then: warnings are not errors
    const root = makeProject();
    writeFile(root, '.eslintrc.json', '{}');
    installStub(root, 'eslint');
    const target = writeFile(root, 'src/a.ts', 'const x = 1;\n');
    withEnv('PEAKS_TEST_STUB_LOG', logPath(root));
    withEnv(
      'PEAKS_TEST_ESLINT_OUTPUT',
      eslintOutput([{ ruleId: 'no-console', severity: 1, line: 1, column: 1, message: 'warn' }])
    );
    process.exitCode = 0;
    const { io, captured } = makeCapturedIo();
    withEnv('PEAKS_HOOK_STDIN', JSON.stringify(payloadFor(target)));
    await runHooksPostEdit(io, { project: root });
    expect(process.exitCode).toBe(0);
    expect(captured.stderr).toEqual([]);
  });

  it('when the report is long, should cap findings and characters', () => {
    // given: more findings than the row cap, with short messages
    // when: the report is formatted
    // then: it names the count and caps the rows
    const many = Array.from({ length: 30 }, (_, index) => ({
      ruleId: 'rule-x',
      line: index + 1,
      column: 1,
      message: `message ${index}`
    }));
    const report = formatPostEditReport('src/a.ts', many);
    expect(report).toContain('src/a.ts: 30 lint error(s)');
    expect(report).toContain('... 10 more');
    // given: an oversized message that would exceed the character cap
    const long = Array.from({ length: 30 }, (_, index) => ({
      ruleId: 'rule-x',
      line: index + 1,
      column: 1,
      message: `message ${index} ` + 'x'.repeat(300)
    }));
    // when: that report is formatted
    const truncated = formatPostEditReport('src/a.ts', long);
    // then: the bytes are capped
    expect(truncated).toContain('(truncated)');
    expect(truncated.length).toBeLessThan(4200);
  });
});

describe('behavior — payload and skip rules', () => {
  it('when the path is missing or the payload is not an object, should skip silently', () => {
    // given: a project with a configured tool
    // when: no file_path is provided in any shape
    // then: it skips without spawning
    const root = makeProject();
    writeFile(root, '.eslintrc.json', '{}');
    installStub(root, 'eslint');
    for (const payload of [null, {}, { tool_input: {} }, { tool_input: { file_path: 42 } }]) {
      const result = runPostEditHook(root, payload);
      expect(result.action).toBe('skip');
    }
    expect(readLog(root)).toEqual([]);
  });

  it('when the path is outside the project, should skip silently', () => {
    // given: a project and a target file outside it
    // when: the payload names the outside file
    // then: the file is untouched
    const root = makeProject();
    const outside = makeProject();
    const target = writeFile(outside, 'a.ts', 'const x = 1;\n');
    const result = runPostEditHook(root, payloadFor(target));
    expect(result.action).toBe('skip');
    expect(readFileSync(target, 'utf8')).toBe('const x = 1;\n');
  });

  it('when the path is under .peaks or node_modules, should skip silently', () => {
    // given: files inside the two excluded trees
    // when: each is submitted
    // then: no tool ran
    const root = makeProject();
    writeFile(root, '.eslintrc.json', '{}');
    installStub(root, 'eslint');
    const peaksFile = writeFile(root, '.peaks/out.ts', 'const x = 1;\n');
    const modulesFile = writeFile(root, 'node_modules/pkg/a.ts', 'const x = 1;\n');
    expect(runPostEditHook(root, payloadFor(peaksFile)).action).toBe('skip');
    expect(runPostEditHook(root, payloadFor(modulesFile)).action).toBe('skip');
    expect(readLog(root)).toEqual([]);
  });

  it('when the file is missing or a directory or an unsupported extension, should skip', () => {
    // given: a project with a configured tool
    // when: each unsupported target is submitted
    // then: no tool ran
    const root = makeProject();
    writeFile(root, '.eslintrc.json', '{}');
    installStub(root, 'eslint');
    const textFile = writeFile(root, 'notes.txt', 'hello\n');
    writeFile(root, 'src/dir/keep.ts', 'const x = 1;\n');
    expect(runPostEditHook(root, payloadFor(join(root, 'missing.ts'))).action).toBe('skip');
    expect(runPostEditHook(root, payloadFor(join(root, 'src'))).action).toBe('skip');
    expect(runPostEditHook(root, payloadFor(textFile)).action).toBe('skip');
    expect(readLog(root)).toEqual([]);
  });

  it('when tool_input carries extra path keys, should consider only file_path', () => {
    // given: a payload whose other keys name a different file
    // when: the hook runs on that payload
    // then: only file_path is formatted and the other file is untouched
    const root = makeProject();
    writeFile(root, '.prettierrc', '{}');
    installStub(root, 'prettier');
    const target = writeFile(root, 'src/a.ts', 'const   x = 1;\n\n');
    const other = writeFile(root, 'src/other.ts', 'const   y=2;\n\n');
    withEnv('PEAKS_TEST_STUB_LOG', logPath(root));
    const result = runPostEditHook(root, {
      tool_name: 'Edit',
      tool_input: { file_path: target, old_string: other, new_string: other }
    });
    expect(result.action).toBe('clean');
    expect(readFileSync(target, 'utf8')).toBe('const x = 1;\n');
    expect(readFileSync(other, 'utf8')).toBe('const   y=2;\n\n');
  });
});

describe('integration — project tools and preferences', () => {
  it('when a Prettier config and local binary exist, should format the edited file only', () => {
    // given: a project with a Prettier config and stub binary
    // when: the hook runs on the edited file
    // then: the edited file is formatted and nothing else changed
    const root = makeProject();
    writeFile(root, '.prettierrc', '{}');
    installStub(root, 'prettier');
    const target = writeFile(root, 'src/a.ts', 'const   x = 1;\n\n\n');
    const other = writeFile(root, 'src/other.ts', 'const   y = 2;\n\n');
    withEnv('PEAKS_TEST_STUB_LOG', logPath(root));
    const result = runPostEditHook(root, payloadFor(target));
    expect(result.action).toBe('clean');
    expect(result.formatted).toBe(true);
    expect(readFileSync(target, 'utf8')).toBe('const x = 1;\n');
    expect(readFileSync(other, 'utf8')).toBe('const   y = 2;\n\n');
    expect(readLog(root).map((entry) => entry.tool)).toEqual(['prettier']);
  });

  it('when the formatter fails, should leave the edited file untouched and stay silent', () => {
    // given: a Prettier stub that corrupts the file then exits 1
    // when: the hook runs
    // then: the original content is restored and the hook reports clean
    const root = makeProject();
    writeFile(root, '.prettierrc', '{}');
    installStub(root, 'prettier');
    const target = writeFile(root, 'src/a.ts', 'const   x = 1;\n');
    withEnv('PEAKS_TEST_STUB_LOG', logPath(root));
    withEnv('PEAKS_TEST_PRETTIER_FAIL', '1');
    const result = runPostEditHook(root, payloadFor(target));
    expect(result.action).toBe('clean');
    expect(result.formatted).toBe(false);
    expect(readFileSync(target, 'utf8')).toBe('const   x = 1;\n');
  });

  it('when both tools are configured, should format first then lint without --fix', () => {
    // given: Prettier + ESLint configs and stub binaries
    // when: the hook runs
    // then: Prettier ran before ESLint and ESLint never received --fix
    const root = makeProject();
    writeFile(root, '.prettierrc', '{}');
    writeFile(root, '.eslintrc.json', '{}');
    installStub(root, 'prettier');
    installStub(root, 'eslint');
    const target = writeFile(root, 'src/a.ts', 'const   x = 1;\n\n');
    withEnv('PEAKS_TEST_STUB_LOG', logPath(root));
    withEnv('PEAKS_TEST_ESLINT_OUTPUT', '[]');
    const result = runPostEditHook(root, payloadFor(target));
    expect(result.action).toBe('clean');
    const log = readLog(root);
    expect(log.map((entry) => entry.tool)).toEqual(['prettier', 'eslint']);
    const eslintArgs = log[1]?.args ?? [];
    expect(eslintArgs).toContain('--format');
    expect(eslintArgs).toContain('json');
    expect(eslintArgs).not.toContain('--fix');
    expect(readFileSync(target, 'utf8')).toBe('const x = 1;\n');
  });

  it('when the linter reports error severity, should not auto-fix the file', () => {
    // given: an ESLint config whose stub reports an error
    // when: the hook runs
    // then: it reports the error and the file content is unchanged
    const root = makeProject();
    writeFile(root, '.eslintrc.json', '{}');
    installStub(root, 'eslint');
    const original = 'const x = 1;\n';
    const target = writeFile(root, 'src/a.ts', original);
    withEnv('PEAKS_TEST_STUB_LOG', logPath(root));
    withEnv(
      'PEAKS_TEST_ESLINT_OUTPUT',
      eslintOutput([
        { ruleId: 'no-unused-vars', severity: 2, line: 1, column: 7, message: 'unused' }
      ])
    );
    withEnv('PEAKS_TEST_ESLINT_EXIT', '1');
    const result = runPostEditHook(root, payloadFor(target));
    expect(result.action).toBe('report');
    expect(result.lintErrorCount).toBe(1);
    expect(readFileSync(target, 'utf8')).toBe(original);
  });

  it('when no tool config exists, should not spawn any binary', () => {
    // given: stub binaries present but no Prettier or ESLint config
    // when: detection and the hook run
    // then: nothing spawned and the file is untouched
    const root = makeProject();
    installStub(root, 'prettier');
    installStub(root, 'eslint');
    const target = writeFile(root, 'src/a.ts', 'const   x = 1;\n');
    withEnv('PEAKS_TEST_STUB_LOG', logPath(root));
    expect(detectProjectTools(root)).toEqual({ prettier: null, eslint: null });
    const result = runPostEditHook(root, payloadFor(target));
    expect(result.action).toBe('skip');
    expect(readLog(root)).toEqual([]);
    expect(readFileSync(target, 'utf8')).toBe('const   x = 1;\n');
  });

  it('when a config exists but no local binary, should not spawn any binary', () => {
    // given: a Prettier config with no node_modules entry
    // when: the hook runs
    // then: nothing spawned
    const root = makeProject();
    writeFile(root, '.prettierrc', '{}');
    const target = writeFile(root, 'src/a.ts', 'const   x = 1;\n');
    withEnv('PEAKS_TEST_STUB_LOG', logPath(root));
    const result = runPostEditHook(root, payloadFor(target));
    expect(result.action).toBe('skip');
    expect(readLog(root)).toEqual([]);
  });

  it('when package.json carries prettier/eslintConfig fields, should detect the tools', () => {
    // given: a project whose configs live in package.json
    // when: tools are detected
    // then: both commands resolve to the project-local entries
    const root = makeProject();
    writeFile(root, 'package.json', JSON.stringify({ prettier: {}, eslintConfig: {} }));
    installStub(root, 'prettier');
    installStub(root, 'eslint');
    const tools = detectProjectTools(root);
    expect(tools.prettier?.command).toBe(process.execPath);
    expect(tools.eslint?.command).toBe(process.execPath);
  });

  it('when postEditHook is false, should skip without spawning; absent means active', () => {
    // given: a configured project with a preferences file opting out
    // when: the hook runs while opted out
    // then: it skips and spawns nothing
    const root = makeProject();
    writeFile(root, '.prettierrc', '{}');
    installStub(root, 'prettier');
    const target = writeFile(root, 'src/a.ts', 'const   x = 1;\n');
    writeFile(
      root,
      '.peaks/preferences.json',
      JSON.stringify({ schema_version: '2.0.0', postEditHook: false })
    );
    withEnv('PEAKS_TEST_STUB_LOG', logPath(root));
    const disabled = runPostEditHook(root, payloadFor(target));
    expect(disabled.action).toBe('skip');
    expect(disabled.reason).toBe('disabled-by-preference');
    expect(readLog(root)).toEqual([]);
    // when: the key is absent (default)
    writeFile(root, '.peaks/preferences.json', JSON.stringify({ schema_version: '2.0.0' }));
    const enabled = runPostEditHook(root, payloadFor(target));
    // then: the hook is active again
    expect(enabled.action).toBe('clean');
    expect(readLog(root).map((entry) => entry.tool)).toEqual(['prettier']);
  });

  it('when the preference is saved through the service, should default true and reject non-booleans', () => {
    // given: a fresh project with no preferences file
    // when: the preference is saved as false
    // then: the key defaults to true and the schema guard stays intact
    const root = makeProject();
    expect(loadPreferences(root).postEditHook).toBe(true);
    expect(loadPreferences(root).schema_version).toBe('2.0.0');
    savePreferences(root, { postEditHook: false });
    // then: it round-trips as false
    expect(loadPreferences(root).postEditHook).toBe(false);
    // when: a non-boolean is offered
    // then: the write is rejected with PREFERENCES_VALUE_INVALID
    expect(() => savePreferences(root, { postEditHook: 'no' as unknown as boolean })).toThrow(
      /PREFERENCES_VALUE_INVALID: postEditHook must be a boolean/
    );
  });
});

describe('a11y — report wording and parse guards', () => {
  it('when ESLint emits malformed JSON or a fatal parse error, should guard safely', () => {
    // given: malformed JSON and a fatal message with a null rule id
    // when: each output is parsed for error-severity findings
    // then: malformed input yields no findings; a fatal parse error is named
    expect(parseEslintFindings('not json')).toEqual([]);
    const parsed = parseEslintFindings(
      JSON.stringify([
        { messages: [{ ruleId: null, fatal: true, severity: 2, line: 1, message: 'bad' }] }
      ])
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.ruleId).toBe('parse-error');
  });

  it('when the CLI seam receives a malformed payload, should exit 0 silently', async () => {
    // given: the PEAKS_HOOK_STDIN seam carrying non-JSON text
    // when: the command runs
    // then: nothing emitted, exit 0
    process.exitCode = 0;
    const { io, captured } = makeCapturedIo();
    withEnv('PEAKS_HOOK_STDIN', 'not json');
    await runHooksPostEdit(io, { project: makeProject() });
    expect(process.exitCode).toBe(0);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderr).toEqual([]);
  });
});
