// tests/unit/services/quality/quality-testcase-analyze.test.ts
//
// Branch-focused coverage for deterministic requirement analysis: title and
// slug derivation, boundary extraction across English and Chinese patterns,
// state parsing and defaults, API endpoints from text or spec variants, UI
// and performance relevance, and endpoint precedence.
//
// Dimensions:
//   - behavior:    parsing and fallbacks for every input shape
//   - render:      the RequirementAnalysis object shape
//   - integration: OMITTED — analyzeRequirement is pure text/spec analysis
//   - a11y:        OMITTED — no human-facing text surface

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { analyzeRequirement } from '../../../../src/services/quality/quality-testcase-analyze.js';

declareDimensions(
  'tests/unit/services/quality/quality-testcase-analyze.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'the analysis is a pure function of its text and apiSpec' },
    { dim: 'a11y', reason: 'the analysis returns structured fields only' }
  ]
);

describe('behavior — title and slug derivation', () => {
  it('when text begins with blank lines and markdown headings, should use the first non-empty title', () => {
    // given: a requirement whose title carries heading markers, spacing and CRLF
    // when: the requirement is analyzed
    // then: the heading markers and whitespace are stripped and slug is uppercased
    const analysis = analyzeRequirement({ text: '\r\n\r\n##   Login API  \r\nbody line' });

    expect(analysis.title).toBe('Login API');
    expect(analysis.slug).toBe('LOGIN-API');
    expect(analysis.functionPoint).toBe('Login API');
  });

  it('when text is empty or every line is a bare heading, should fall back to requirement and FEATURE', () => {
    // given: empty text and text made only of markdown markers
    // when: each is analyzed
    // then: both fall back to the default title and slug
    const empty = analyzeRequirement({ text: '' });
    const bareHeadings = analyzeRequirement({ text: '#\n##   \n   \n' });

    expect(empty.title).toBe('requirement');
    expect(empty.slug).toBe('REQUIREMENT');
    expect(bareHeadings.title).toBe('requirement');
    expect(bareHeadings.slug).toBe('REQUIREMENT');
  });

  it('when a title has punctuation or exceeds the slug limit, should normalize and truncate it', () => {
    // given: titles with leading punctuation, non-ASCII characters and length over 20
    // when: each is analyzed
    // then: punctuation collapses, truncation keeps 20 chars and non-ASCII falls back
    const punctuated = analyzeRequirement({ text: '# !! Login API !!' });
    const long = analyzeRequirement({ text: '# ABCDEFGHIJKLMNOPQRSTUVWXYZ' });
    const nonAscii = analyzeRequirement({ text: '# 登录/接口' });

    expect(punctuated.slug).toBe('LOGIN-API');
    expect(long.slug).toBe('ABCDEFGHIJKLMNOPQRST');
    expect(long.slug).toHaveLength(20);
    expect(nonAscii.title).toBe('登录/接口');
    expect(nonAscii.slug).toBe('FEATURE');
  });
});

describe('behavior — boundary value extraction', () => {
  it('when each boundary pattern matches, should return the parsed positive number', () => {
    // given: one sample per supported pattern family
    // when: each sample is analyzed
    // then: its boundary value comes from the matching pattern
    const samples: ReadonlyArray<[string, number]> = [
      ['max length: 10', 10],
      ['Maximum size 24 items', 24],
      ['maxCount=7', 7],
      ['最多 30 条', 30],
      ['50 characters', 50],
      ['3 records', 3],
      ['8 个', 8],
      ['9 字符', 9],
      ['limit: 12', 12],
      ['between 4 and 9', 4],
      ['range=6', 6]
    ];

    for (const [text, expected] of samples) {
      expect(analyzeRequirement({ text }).boundaryValue).toBe(expected);
    }
  });

  it('when a matched value is zero or no pattern matches, should skip it or fall back to 10', () => {
    // given: a zero max followed by a valid count, plus plain text
    // when: each is analyzed
    // then: the zero is ignored and the next match wins, otherwise the default is 10
    const zeroThenMatch = analyzeRequirement({ text: 'max 0 20 items' });
    const noMatch = analyzeRequirement({ text: 'plain requirement text' });

    expect(zeroThenMatch.boundaryValue).toBe(20);
    expect(noMatch.boundaryValue).toBe(10);
  });
});

describe('behavior — state parsing and defaults', () => {
  it('when states are listed with commas, slashes or mixed case, should normalize and cap them', () => {
    // given: state declarations with different separators, casing and counts
    // when: each is analyzed
    // then: names are trimmed/lowercased, empty entries dropped and at most five kept
    const normalized = analyzeRequirement({ text: 'states: Draft, ACTIVE, archived' });
    const slash = analyzeRequirement({ text: 'state=a/b' });
    const chineseLabel = analyzeRequirement({ text: '状态: draft, active' });
    const capped = analyzeRequirement({ text: 'statuses: a,b,c,d,e,f' });
    const withGaps = analyzeRequirement({ text: 'states: a,, b ,' });

    expect(normalized.states).toEqual(['draft', 'active', 'archived']);
    expect(slash.states).toEqual(['a', 'b']);
    expect(chineseLabel.states).toEqual(['draft', 'active']);
    expect(capped.states).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(withGaps.states).toEqual(['a', 'b']);
  });

  it('when fewer than two states are declared or no declaration exists, should use default states', () => {
    // given: single-state, empty-state, colon-less and absent declarations
    // when: each is analyzed
    // then: all four fall back to the default state list
    const single = analyzeRequirement({ text: 'status: one' });
    const blanks = analyzeRequirement({ text: 'states:  , , ' });
    const colonless = analyzeRequirement({ text: 'states draft, active' });
    const absent = analyzeRequirement({ text: 'plain text' });

    for (const analysis of [single, blanks, colonless, absent]) {
      expect(analysis.states).toEqual(['draft', 'active', 'archived']);
    }
  });
});

describe('behavior — endpoints from text and specs', () => {
  it('when text contains uppercase HTTP methods, should extract endpoints and ignore lowercase', () => {
    // given: a text listing four uppercase methods and one lowercase decoy
    // when: it is analyzed
    // then: only the four uppercase method/path pairs are returned
    const text = 'GET /users and POST /items/42 then PATCH /a/b DELETE /gone get /ignored';

    const analysis = analyzeRequirement({ text });

    expect(analysis.endpoints).toEqual([
      { method: 'GET', path: '/users' },
      { method: 'POST', path: '/items/42' },
      { method: 'PATCH', path: '/a/b' },
      { method: 'DELETE', path: '/gone' }
    ]);
  });

  it('when text lists more than five endpoints, should cap the extracted list at five', () => {
    // given: six GET endpoints in text
    // when: it is analyzed
    // then: the first five endpoints are kept
    const text = 'GET /1 GET /2 GET /3 GET /4 GET /5 GET /6';

    const analysis = analyzeRequirement({ text });

    expect(analysis.endpoints).toHaveLength(5);
    expect(analysis.endpoints.map((endpoint) => endpoint.path)).toEqual([
      '/1',
      '/2',
      '/3',
      '/4',
      '/5'
    ]);
  });

  it('when apiSpec is an endpoint array, should filter invalid entries, uppercase methods and cap at five', () => {
    // given: an array mixing valid endpoints with nulls, primitives and partial objects
    // when: each spec is analyzed
    // then: only complete string method/path objects survive, with uppercased methods
    const mixedSpec = [
      { method: 'get', path: '/a' },
      null,
      'text',
      5,
      { method: 1, path: '/bad-method' },
      { method: 'GET' },
      { path: '/missing-method' },
      { method: 'POST', path: '/b' }
    ];
    const sixValid = Array.from({ length: 6 }, (_unused, index) => ({
      method: 'get',
      path: `/p${index}`
    }));

    const mixed = analyzeRequirement({ text: 'plain', apiSpec: mixedSpec });
    const capped = analyzeRequirement({ text: 'plain', apiSpec: sixValid });

    expect(mixed.endpoints).toEqual([
      { method: 'GET', path: '/a' },
      { method: 'POST', path: '/b' }
    ]);
    expect(capped.endpoints).toHaveLength(5);
    expect(capped.endpoints.map((endpoint) => endpoint.method)).toEqual([
      'GET',
      'GET',
      'GET',
      'GET',
      'GET'
    ]);
  });

  it('when apiSpec is a paths object, should map supported method keys and stop at five', () => {
    // given: a paths object with mixed valid/invalid method maps and a second at the cap
    // when: both specs are analyzed
    // then: unsupported keys and non-object maps are skipped, and five stop early
    const pathsSpec = {
      paths: {
        '/users': { get: {}, post: {}, options: {}, DELETE: {} },
        '/bad': null,
        '/arr': ['GET'],
        '/str': 'GET',
        '/x': { put: {} }
      }
    };
    const cappedPaths = {
      paths: {
        '/a': { GET: {}, PATCH: {}, DELETE: {} },
        '/b': { GET: {}, PUT: {}, POST: {} }
      }
    };

    const mapped = analyzeRequirement({ text: 'plain', apiSpec: pathsSpec });
    const capped = analyzeRequirement({ text: 'plain', apiSpec: cappedPaths });

    expect(mapped.endpoints).toEqual([
      { method: 'GET', path: '/users' },
      { method: 'POST', path: '/users' },
      { method: 'DELETE', path: '/users' },
      { method: 'PUT', path: '/x' }
    ]);
    expect(capped.endpoints).toEqual([
      { method: 'GET', path: '/a' },
      { method: 'PATCH', path: '/a' },
      { method: 'DELETE', path: '/a' },
      { method: 'GET', path: '/b' },
      { method: 'PUT', path: '/b' }
    ]);
  });

  it('when apiSpec is absent, primitive, empty-endpoints or malformed paths, should return no spec endpoints', () => {
    // given: each non-array spec shape and an empty endpoints array with valid paths
    // when: each spec is analyzed over plain text
    // then: the empty endpoints array suppresses paths, the string paths fall through, and all others yield none
    const cases: ReadonlyArray<unknown> = [
      null,
      'GET /text',
      5,
      true,
      { endpoints: [] as unknown[], paths: { '/p': { GET: {} } } },
      { endpoints: 'not-array', paths: { '/p': { GET: {} } } },
      { endpoints: 'not-array', paths: null },
      { endpoints: 'not-array', paths: 'nope' },
      {}
    ];

    const results = cases.map((apiSpec) => analyzeRequirement({ text: 'plain', apiSpec }));

    expect(results[0]?.endpoints).toEqual([]);
    expect(results[1]?.endpoints).toEqual([]);
    expect(results[2]?.endpoints).toEqual([]);
    expect(results[3]?.endpoints).toEqual([]);
    expect(results[4]?.endpoints).toEqual([]);
    expect(results[5]?.endpoints).toEqual([{ method: 'GET', path: '/p' }]);
    expect(results[6]?.endpoints).toEqual([]);
    expect(results[7]?.endpoints).toEqual([]);
    expect(results[8]?.endpoints).toEqual([]);
  });

  it('when text omits endpoints but mentions api or 接口, should synthesize the default endpoint', () => {
    // given: texts naming the API concept in English and Chinese without method paths
    // when: both are analyzed
    // then: the first two synthesize POST /resource while the non-word match does not
    const english = analyzeRequirement({ text: 'Build an API for users' });
    const chinese = analyzeRequirement({ text: '提供接口能力' });
    const notWord = analyzeRequirement({ text: 'apidocs overview' });

    expect(english.endpoints).toEqual([{ method: 'POST', path: '/resource' }]);
    expect(chinese.endpoints).toEqual([{ method: 'POST', path: '/resource' }]);
    expect(notWord.endpoints).toEqual([]);
  });
});

describe('behavior — precedence, UI and performance relevance', () => {
  it('when spec and text both supply endpoints, should prefer spec over text', () => {
    // given: spec endpoints and a text GET endpoint
    // when: the requirement is analyzed
    // then: only the spec endpoint is used
    const analysis = analyzeRequirement({
      text: 'GET /text',
      apiSpec: { endpoints: [{ method: 'post', path: '/spec' }] }
    });

    expect(analysis.endpoints).toEqual([{ method: 'POST', path: '/spec' }]);
    expect(analysis.performance).toBe(true);
  });

  it('when the spec supplies no endpoint, should fall back to text endpoints', () => {
    // given: a null spec and a text GET endpoint
    // when: the requirement is analyzed
    // then: the endpoint comes from the text
    const analysis = analyzeRequirement({ text: 'GET /text', apiSpec: null });

    expect(analysis.endpoints).toEqual([{ method: 'GET', path: '/text' }]);
  });

  it('when text has UI terms or performance terms, should set the boolean flags accordingly', () => {
    // given: samples with UI terms, performance terms and neither
    // when: each sample is analyzed
    // then: each list sets its flag while the plain text leaves both false
    const uiSamples = ['Build UI', 'a page', 'click the button', 'open a form', '界面', '按钮'];
    const perfSamples = [
      'latency matters',
      'high throughput',
      'preload data',
      'concurrent users',
      '响应时间',
      '并发'
    ];

    const uiResults = uiSamples.map((text) => analyzeRequirement({ text }).ui);
    const perfResults = perfSamples.map((text) => analyzeRequirement({ text }).performance);
    const plain = analyzeRequirement({ text: 'Build apidocs' });

    expect(uiResults.every(Boolean)).toBe(true);
    expect(perfResults.every(Boolean)).toBe(true);
    expect(plain.ui).toBe(false);
    expect(plain.performance).toBe(false);
  });

  it('when a full requirement is analyzed, should populate every analysis field', () => {
    // given: a requirement with a title, Chinese boundary, states, endpoint, UI and latency
    // when: it is analyzed
    // then: the full RequirementAnalysis object is populated deterministically
    const text = [
      '# Checkout API',
      '',
      'POST /orders',
      '最多 20 个',
      'states: new, paid',
      'The 界面 has a button and latency matters.'
    ].join('\n');

    const analysis = analyzeRequirement({ text });

    expect(analysis).toEqual({
      title: 'Checkout API',
      slug: 'CHECKOUT-API',
      functionPoint: 'Checkout API',
      boundaryValue: 20,
      states: ['new', 'paid'],
      endpoints: [{ method: 'POST', path: '/orders' }],
      ui: true,
      performance: true
    });
  });
});
