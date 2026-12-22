// tests/unit/services/scan/orphan-cli-orphans.test.ts
//
// Behavior coverage for the CLI subcommand orphan phase: declaration parsing
// from `src/cli/commands` files (excluding index files, missing content and
// parent commands), cross-file quoted-string usage counting, and orphan
// reporting with its reason text.
//
// Dimensions covered: behavior, render, a11y (orphan reason wording).
// Omitted:
//   - integration: pure in-memory file maps and virtual paths; no fs/process edge

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  declaredCommandsOf,
  findCliSubcommandOrphans
} from '../../../../src/services/scan/orphan-cli-orphans.js';

declareDimensions(
  'tests/unit/services/scan/orphan-cli-orphans.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'pure in-memory file maps and virtual paths; no filesystem or process edge'
    }
  ]
);

describe('behavior — declaredCommandsOf parsing rules', () => {
  it('when files sit outside cli commands or end with index.ts, should ignore them', () => {
    // given: command declarations in an unrelated file, a nested index, a root index and a real command file
    // when: declaredCommandsOf scans the files
    // then: only the real command file contributes a declaration
    const files = [
      'src/services/other.ts',
      'src/cli/commands/index.ts',
      'src/cli/commands/sub/index.ts',
      'src/cli/commands/demo.ts'
    ];
    const contents = new Map([
      ['src/services/other.ts', ".command('wrong')"],
      ['src/cli/commands/index.ts', ".command('indexed')"],
      ['src/cli/commands/sub/index.ts', ".command('nested-index')"],
      ['src/cli/commands/demo.ts', ".command('demo')"]
    ]);

    const declared = declaredCommandsOf(files, contents);

    expect([...declared.keys()]).toEqual(['demo']);
    expect(declared.get('demo')).toEqual({ sourceFile: 'src/cli/commands/demo.ts' });
  });

  it('when a command file has missing or empty content, should skip it without throwing', () => {
    // given: a file absent from the content map and a file with empty content
    // when: declaredCommandsOf scans the files
    // then: the declared map stays empty
    const files = ['src/cli/commands/missing.ts', 'src/cli/commands/empty.ts'];

    expect(declaredCommandsOf(files, new Map([['src/cli/commands/empty.ts', '']])).size).toBe(0);
  });

  it('when a file declares single and double quoted commands, should parse all and skip parents', () => {
    // given: a file with single quote, double quote, parent command and invalid-name declarations
    // when: declaredCommandsOf scans it
    // then: both valid non-parent names are kept in declaration order
    const content = [
      "program.command('alpha').description('a');",
      'program.command("beta-two").description("b");',
      "program.command('scan').description('parent');",
      "program.command('Upper').description('bad');"
    ].join('\n');

    const declared = declaredCommandsOf(
      ['src/cli/commands/mixed.ts'],
      new Map([['src/cli/commands/mixed.ts', content]])
    );

    expect([...declared.keys()]).toEqual(['alpha', 'beta-two']);
  });

  it('when the same command is declared in two files, should keep the later source file', () => {
    // given: two command files both declaring the same subcommand
    // when: declaredCommandsOf scans both
    // then: the second file becomes the recorded source
    const declared = declaredCommandsOf(
      ['src/cli/commands/one.ts', 'src/cli/commands/two.ts'],
      new Map([
        ['src/cli/commands/one.ts', ".command('shared')"],
        ['src/cli/commands/two.ts', ".command('shared')"]
      ])
    );

    expect(declared.get('shared')).toEqual({ sourceFile: 'src/cli/commands/two.ts' });
  });

  it('when the same command repeats in one file, should retain it once', () => {
    // given: one file declaring the same command twice
    // when: declaredCommandsOf scans it
    // then: the map has a single entry
    const declared = declaredCommandsOf(
      ['src/cli/commands/repeat.ts'],
      new Map([['src/cli/commands/repeat.ts', ".command('dup'); .command('dup');"]])
    );

    expect(declared.size).toBe(1);
    expect(declared.has('dup')).toBe(true);
  });
});

describe('behavior — findCliSubcommandOrphans usage counting', () => {
  it('when a command is never referenced elsewhere, should report it as an orphan', () => {
    // given: a declared command whose only mention is its own declaration file
    // when: findCliSubcommandOrphans runs over the contents
    // then: the orphan record names the command, source file and reason
    const declared = new Map([['lonely', { sourceFile: 'src/cli/commands/lonely.ts' }]]);
    const contents = new Map([
      ['src/cli/commands/lonely.ts', ".command('lonely')"],
      ['src/cli/commands/index.ts', "import './lonely.js';"]
    ]);

    expect(findCliSubcommandOrphans(declared, contents)).toEqual([
      {
        name: 'lonely',
        sourceFile: 'src/cli/commands/lonely.ts',
        reason: 'declared in src/cli/commands/lonely.ts but not referenced in any other file'
      }
    ]);
  });

  it('when a command is referenced in another file with either quote style, should not be orphaned', () => {
    // given: three declared commands referenced by single quotes, double quotes and both
    // when: findCliSubcommandOrphans runs
    // then: none of them are reported
    const declared = new Map([
      ['single-ref', { sourceFile: 'src/cli/commands/a.ts' }],
      ['double-ref', { sourceFile: 'src/cli/commands/b.ts' }],
      ['many-ref', { sourceFile: 'src/cli/commands/c.ts' }]
    ]);
    const contents = new Map([
      ['src/other/one.ts', "const a = 'single-ref';"],
      ['src/other/two.ts', 'const b = "double-ref";'],
      ['src/other/three.ts', 'call(\'many-ref\'); call("many-ref");']
    ]);

    expect(findCliSubcommandOrphans(declared, contents)).toEqual([]);
  });

  it('when a command name only appears unquoted or inside a longer word, should still report it', () => {
    // given: a declared command mentioned without surrounding quotes
    // when: findCliSubcommandOrphans counts quoted string matches
    // then: the unquoted mention does not clear the orphan
    const declared = new Map([['bare', { sourceFile: 'src/cli/commands/bare.ts' }]]);
    const contents = new Map([['src/other/ref.ts', 'const bare = somethingElse;']]);

    expect(findCliSubcommandOrphans(declared, contents).map((o) => o.name)).toEqual(['bare']);
  });

  it('when there are no declared commands, should return an empty orphan list', () => {
    // given: an empty declared map and some file contents
    // when: findCliSubcommandOrphans runs
    // then: no orphan records are produced
    expect(findCliSubcommandOrphans(new Map(), new Map([['a.ts', '.command("x")']]))).toEqual([]);
  });
});

describe('render — orphan record shape', () => {
  it('when an orphan is returned, should expose exactly name, sourceFile and reason', () => {
    // given: one unreferenced declared command
    // when: findCliSubcommandOrphans runs
    // then: the record keys match the published shape
    const [orphan] = findCliSubcommandOrphans(
      new Map([['x', { sourceFile: 'src/cli/commands/x.ts' }]]),
      new Map()
    );

    expect(Object.keys(orphan ?? {}).sort()).toEqual(['name', 'reason', 'sourceFile']);
    expect(orphan?.reason).toContain('not referenced in any other file');
  });
});
