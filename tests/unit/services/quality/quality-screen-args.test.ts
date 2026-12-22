// tests/unit/services/quality/quality-screen-args.test.ts
//
// Clipy screen evidence argument validation and argv construction: per-action
// option allow-lists, value validation for recording ids, share URLs, queries,
// URLs, bundle paths, statuses, interaction types and limits, plus the exact
// argv each action builds. Dimensions covered: behavior, render, integration, a11y.
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { QualityInputError } from '../../../../src/services/quality/quality-types.js';
import type { ClipyScreenAction } from '../../../../src/services/quality/quality-tool-types.js';
import {
  assertClipyScreenOptions,
  buildClipyScreenArgs,
  clipyAction
} from '../../../../src/services/quality/quality-screen-args.js';

declareDimensions('tests/unit/services/quality/quality-screen-args.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const PROJECT_ROOT = join(tmpdir(), 'peaks-quality-screen-project');
const REC = 'rec-1';

function thrown(fn: () => unknown): QualityInputError {
  try {
    fn();
  } catch (error) {
    if (error instanceof QualityInputError) return error;
    throw error;
  }
  throw new Error('expected QualityInputError to be thrown');
}

function args(options: Parameters<typeof buildClipyScreenArgs>[1]): string[] {
  return buildClipyScreenArgs(PROJECT_ROOT, options);
}

describe('behavior — screenAction selection and option allow-lists', () => {
  it('when screenAction is missing, should refuse with the required code', () => {
    // given: no screenAction at all
    // when: the action is read
    // then: the refusal is REQUIRED with a clear message
    const error = thrown(() => clipyAction({}));
    expect(error.code).toBe('QUALITY_TOOL_OPTION_REQUIRED');
    expect(error.message).toContain('screenAction is required');
  });

  it('when screenAction is unknown, should refuse with the invalid code', () => {
    // given: a bogus action cast to the union
    // when: the action is read
    // then: the refusal names the invalid action
    const options = { screenAction: 'bogus' as ClipyScreenAction };
    const error = thrown(() => clipyAction(options));
    expect(error.code).toBe('QUALITY_TOOL_OPTION_INVALID');
    expect(error.message).toBe('unknown clipy screen action: bogus');
  });

  it('when an option is not allowed for the action, should refuse it as unsupported', () => {
    // given: options attached to actions that do not accept them
    // when: validation runs
    // then: each unsupported key is named with the action
    const listError = thrown(() =>
      assertClipyScreenOptions({ screenAction: 'list', recording: REC })
    );
    expect(listError.code).toBe('QUALITY_TOOL_OPTION_UNSUPPORTED');
    expect(listError.message).toBe('recording is not supported by the clipy screen action list');
    const transcriptError = thrown(() =>
      assertClipyScreenOptions({
        screenAction: 'transcript',
        recording: REC,
        errorsOnly: true
      })
    );
    expect(transcriptError.code).toBe('QUALITY_TOOL_OPTION_UNSUPPORTED');
    const queryError = thrown(() =>
      assertClipyScreenOptions({ screenAction: 'context-read', bundlePath: 'b', query: 'q' })
    );
    expect(queryError.message).toContain('query is not supported by the clipy screen action');
  });
});

describe('behavior — recording, query and url validation', () => {
  it('when a recording action has no subject, should refuse as required', () => {
    // given: show with undefined and with an empty string
    // when: each is validated
    // then: both refusals mention the action and the subject
    for (const recording of [undefined, '']) {
      const error = thrown(() => args({ screenAction: 'show', recording }));
      expect(error.code).toBe('QUALITY_TOOL_OPTION_REQUIRED');
      expect(error.message).toBe(
        'the show action needs a recording id or share URL as its subject'
      );
    }
  });

  it('when a recording value is too long or has control characters, should be malformed', () => {
    // given: a 2049-char id, a newline and a DEL character
    // when: each is validated
    // then: every case is INVALID with the malformed message
    for (const recording of ['a'.repeat(2049), 'rec\n1', 'rec\u007f']) {
      const error = thrown(() => args({ screenAction: 'show', recording }));
      expect(error.code).toBe('QUALITY_TOOL_OPTION_INVALID');
      expect(error.message).toBe('recording is malformed');
    }
  });

  it('when a recording is neither an id nor an https share URL, should be invalid', () => {
    // given: a spaced value, a leading dash and an http URL
    // when: each is validated
    // then: all are refused by the shape check
    for (const recording of ['bad id', '-bad', 'http://share.example.com/r']) {
      const error = thrown(() => args({ screenAction: 'show', recording }));
      expect(error.code).toBe('QUALITY_TOOL_OPTION_INVALID');
      expect(error.message).toBe('recording must be a bare recording id or an https share URL');
    }
  });

  it('when a recording is a valid id or https URL, should accept both', () => {
    // given: a bare id starting with a digit and an uppercase-scheme https URL
    // when: both are built
    // then: both are accepted as the recording argument
    expect(args({ screenAction: 'show', recording: '1rec_A-z' })).toEqual([
      'show',
      '1rec_A-z',
      '--json'
    ]);
    expect(args({ screenAction: 'show', recording: 'HTTPS://share.example.com/r/abc' })[1]).toBe(
      'HTTPS://share.example.com/r/abc'
    );
  });

  it('when a search action has no query, should refuse as required', () => {
    // given: search and memory-search with undefined and empty queries
    // when: validated
    // then: each refusal names its action
    const searchError = thrown(() => args({ screenAction: 'search', query: undefined }));
    expect(searchError.code).toBe('QUALITY_TOOL_OPTION_REQUIRED');
    expect(searchError.message).toBe('the search action needs a search query as its subject');
    const memoryError = thrown(() => args({ screenAction: 'memory-search', query: '' }));
    expect(memoryError.message).toBe(
      'the memory-search action needs a search query as its subject'
    );
  });

  it('when a query is too long, has control chars or starts with a dash, should be invalid', () => {
    // given: overlong, newline and dash-prefixed queries
    // when: each is validated
    // then: all are refused with the query rule
    for (const query of ['q'.repeat(501), 'a\tb', '-flag', '\u0001']) {
      const error = thrown(() => args({ screenAction: 'search', query }));
      expect(error.code).toBe('QUALITY_TOOL_OPTION_INVALID');
      expect(error.message).toContain('must not start with "-"');
    }
  });

  it('when a query is valid, should accept the 500-char boundary and inner spaces', () => {
    // given: a 500-character query and a phrase with a space
    // when: built
    // then: both are passed through untouched
    expect(args({ screenAction: 'search', query: 'q'.repeat(500) })).toEqual([
      'search',
      'q'.repeat(500),
      '--json'
    ]);
    expect(args({ screenAction: 'search', query: 'login screen' })[1]).toBe('login screen');
  });

  it('when recheck has no url, should refuse as required', () => {
    // given: recheck with undefined and empty url
    // when: validated
    // then: both refusals point at --url
    for (const url of [undefined, '']) {
      const error = thrown(() => args({ screenAction: 'recheck', recording: REC, url }));
      expect(error.code).toBe('QUALITY_TOOL_OPTION_REQUIRED');
      expect(error.message).toBe('recheck needs --url <start-url>');
    }
  });

  it('when the recheck url is overlong, has control chars or is not http(s), should be invalid', () => {
    // given: overlong, tab-bearing, ftp and space-bearing urls
    // when: each is validated
    // then: all fail the url rule
    for (const url of [
      `https://x.test/${'a'.repeat(2048)}`,
      'https://x.test/\ta',
      'ftp://x.test',
      'https://x.test/a b'
    ]) {
      const error = thrown(() => args({ screenAction: 'recheck', recording: REC, url }));
      expect(error.code).toBe('QUALITY_TOOL_OPTION_INVALID');
      expect(error.message).toBe('--url must be an http(s) URL without spaces');
    }
  });

  it('when the recheck url is http or https, should accept both schemes', () => {
    // given: http and https urls
    // when: built
    // then: both are placed after --url
    expect(args({ screenAction: 'recheck', recording: REC, url: 'http://app.test/start' })).toEqual(
      ['recheck', REC, '--url', 'http://app.test/start', '--json']
    );
    expect(
      args({ screenAction: 'recheck', recording: REC, url: 'https://app.test/start' })[3]
    ).toBe('https://app.test/start');
  });
});

describe('behavior — bundle, status, interaction types and limit validation', () => {
  it('when context-read has no bundle path, should refuse as required', () => {
    // given: undefined and empty bundle paths
    // when: validated
    // then: both refusal messages name the action
    for (const bundlePath of [undefined, '']) {
      const error = thrown(() => args({ screenAction: 'context-read', bundlePath }));
      expect(error.code).toBe('QUALITY_TOOL_OPTION_REQUIRED');
      expect(error.message).toBe('context-read needs a local Clipy bundle path as its subject');
    }
  });

  it('when a bundle path has control characters, should be malformed', () => {
    // given: a bundle path containing a newline
    // when: validated
    // then: it is refused as malformed
    const error = thrown(() => args({ screenAction: 'context-read', bundlePath: 'bundle\nrec' }));
    expect(error.code).toBe('QUALITY_TOOL_OPTION_INVALID');
    expect(error.message).toBe('bundle path is malformed');
  });

  it('when a bundle path escapes the project, should refuse as unsafe', () => {
    // given: a relative traversal outside the project root
    // when: built
    // then: the path-safety refusal is thrown
    const error = thrown(() =>
      args({ screenAction: 'context-read', bundlePath: join('..', 'outside') })
    );
    expect(error.code).toBe('QUALITY_TOOL_PATH_UNSAFE');
    expect(error.message).toBe('the bundle path must stay inside the project');
  });

  it('when diagnostics receives a bad status, should refuse it', () => {
    // given: invalid status spellings
    // when: validated
    // then: each is refused with the status rule
    for (const httpStatus of ['6xx', 'error', '5x5', '20']) {
      const error = thrown(() => args({ screenAction: 'diagnostics', recording: REC, httpStatus }));
      expect(error.code).toBe('QUALITY_TOOL_OPTION_INVALID');
      expect(error.message).toBe('--status must look like 5xx, 404 or failed');
    }
  });

  it('when interactions receives bad types, should refuse them', () => {
    // given: uppercase, overlong and punctuation-bearing type lists
    // when: validated
    // then: each is refused with the types rule
    for (const interactionTypes of ['Click', 'click,', 'click, typing', 'a'.repeat(201)]) {
      const error = thrown(() =>
        args({ screenAction: 'interactions', recording: REC, interactionTypes })
      );
      expect(error.code).toBe('QUALITY_TOOL_OPTION_INVALID');
      expect(error.message).toBe(
        '--types must be comma-separated lowercase event names such as click,typing'
      );
    }
  });

  it('when list receives a bad limit, should refuse it', () => {
    // given: NaN, fractional, zero and over-cap limits
    // when: validated
    // then: each is refused with the limit rule
    for (const limit of [Number.NaN, 1.5, 0, 501]) {
      const error = thrown(() => args({ screenAction: 'list', limit }));
      expect(error.code).toBe('QUALITY_TOOL_OPTION_INVALID');
      expect(error.message).toBe('--limit must be an integer between 1 and 500');
    }
  });

  it('when list receives the 1 and 500 boundaries, should accept both', () => {
    // given: the smallest and largest valid limits
    // when: built
    // then: both appear as -n values before --json
    expect(args({ screenAction: 'list', limit: 1 })).toEqual(['list', '-n', '1', '--json']);
    expect(args({ screenAction: 'list', limit: 500 })).toEqual(['list', '-n', '500', '--json']);
  });
});

describe('render — each action builds its exact argv', () => {
  it('when list runs without a limit, should omit the -n flag', () => {
    // given: a bare list action
    // when: built
    // then: the argv is list --json
    expect(args({ screenAction: 'list' })).toEqual(['list', '--json']);
  });

  it('when memory-search runs, should emit the two-word memory search argv', () => {
    // given: a memory-search query
    // when: built
    // then: the argv starts with memory search
    expect(args({ screenAction: 'memory-search', query: 'auth flow' })).toEqual([
      'memory',
      'search',
      'auth flow',
      '--json'
    ]);
  });

  it('when context-read runs inside the project, should resolve the bundle path', () => {
    // given: a relative bundle path inside the project
    // when: built
    // then: the resolved absolute path is the final argument
    expect(args({ screenAction: 'context-read', bundlePath: 'bundle/rec' })).toEqual([
      'context',
      'read',
      resolve(PROJECT_ROOT, 'bundle/rec')
    ]);
  });

  it('when a plain recording action runs, should emit action, recording and --json', () => {
    // given: show, summary and moments actions
    // when: built
    // then: each uses the generic recording argv
    expect(args({ screenAction: 'show', recording: REC })).toEqual(['show', REC, '--json']);
    expect(args({ screenAction: 'summary', recording: REC })).toEqual(['summary', REC, '--json']);
    expect(args({ screenAction: 'moments', recording: REC })).toEqual(['moments', REC, '--json']);
  });

  it('when context or transcript runs, should handle their special flags', () => {
    // given: context without flags and transcript with marksOnly true and false
    // when: built
    // then: context omits --json while transcript toggles --marks-only
    expect(args({ screenAction: 'context', recording: REC })).toEqual(['context', REC]);
    expect(args({ screenAction: 'transcript', recording: REC, marksOnly: true })).toEqual([
      'transcript',
      REC,
      '--marks-only',
      '--json'
    ]);
    expect(args({ screenAction: 'transcript', recording: REC, marksOnly: false })).toEqual([
      'transcript',
      REC,
      '--json'
    ]);
  });

  it('when diagnostics flags are unset, should emit only the base argv', () => {
    // given: diagnostics with no optional flags
    // when: built
    // then: no flag and no --status are present
    expect(args({ screenAction: 'diagnostics', recording: REC })).toEqual([
      'diagnostics',
      REC,
      '--json'
    ]);
  });

  it('when diagnostics flags are all set, should emit them in order before --json', () => {
    // given: diagnostics with errors, console, network and a valid status
    // when: built
    // then: every flag appears and --json stays last
    expect(
      args({
        screenAction: 'diagnostics',
        recording: REC,
        errorsOnly: true,
        consoleLogs: true,
        networkOnly: true,
        httpStatus: '5xx'
      })
    ).toEqual([
      'diagnostics',
      REC,
      '--errors',
      '--console',
      '--network',
      '--status',
      '5xx',
      '--json'
    ]);
  });

  it('when diagnostics receives explicit false flags, should omit them', () => {
    // given: diagnostics with false booleans and a numeric status
    // when: built
    // then: only --status is emitted from the option set
    expect(
      args({
        screenAction: 'diagnostics',
        recording: REC,
        errorsOnly: false,
        consoleLogs: false,
        networkOnly: false,
        httpStatus: '404'
      })
    ).toEqual(['diagnostics', REC, '--status', '404', '--json']);
  });

  it('when interactions has no types, should omit --types', () => {
    // given: interactions with interactionTypes undefined
    // when: built
    // then: the argv has no --types pair
    expect(args({ screenAction: 'interactions', recording: REC })).toEqual([
      'interactions',
      REC,
      '--json'
    ]);
  });

  it('when interactions has valid types, should emit them before --json', () => {
    // given: a comma-separated lowercase type list
    // when: built
    // then: --types carries the list verbatim
    expect(
      args({ screenAction: 'interactions', recording: REC, interactionTypes: 'click,typing' })
    ).toEqual(['interactions', REC, '--types', 'click,typing', '--json']);
  });

  it('when recheck sets plan and noUpload, should append both flags', () => {
    // given: recheck with plan, noUpload and a url
    // when: built
    // then: both flags appear before --json
    expect(
      args({
        screenAction: 'recheck',
        recording: REC,
        url: 'https://app.test',
        plan: true,
        noUpload: true
      })
    ).toEqual(['recheck', REC, '--url', 'https://app.test', '--plan', '--no-upload', '--json']);
  });

  it('when recheck sets neither plan nor noUpload, should omit both flags', () => {
    // given: recheck with false plan and noUpload
    // when: built
    // then: only the url pair precedes --json
    expect(
      args({
        screenAction: 'recheck',
        recording: REC,
        url: 'https://app.test',
        plan: false,
        noUpload: false
      })
    ).toEqual(['recheck', REC, '--url', 'https://app.test', '--json']);
  });
});

describe('a11y — refusals carry stable codes and readable messages', () => {
  it('when buildClipyScreenArgs refuses an option, should throw QualityInputError', () => {
    // given: a show action carrying an unsupported query
    // when: build is called
    // then: the thrown error has a stable name and code
    const error = thrown(() => args({ screenAction: 'show', recording: REC, query: 'q' }));
    expect(error).toBeInstanceOf(QualityInputError);
    expect(error.name).toBe('QualityInputError');
    expect(error.code).toBe('QUALITY_TOOL_OPTION_UNSUPPORTED');
    expect(error.message).toContain('not supported by the clipy screen action show');
  });
});
