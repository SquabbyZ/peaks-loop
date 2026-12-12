/**
 * API-standard case drafts: required missing, type, boundary and optional
 * fields; one case per error code; invalid input never 200; auth missing,
 * expired and unauthorized; idempotency and concurrency.
 *
 * Each draft is handed back through the caller's factory so IDs stay in one
 * stable order.
 */

import type {
  CaseSeed,
  GeneratedCase,
  RequirementAnalysis
} from './quality-testcase-generate-types.js';

type CaseDraft = Omit<GeneratedCase, 'id'>;
type Make = (seed: CaseSeed) => CaseDraft;

const KEYS = {
  required: 'data.id -> non-empty',
  error: 'data.code -> the documented error code',
  record: 'data.id -> unchanged',
  count: 'data.total -> exactly one record'
} as const;

function endpointOf(analysis: RequirementAnalysis): { method: string; path: string } {
  return analysis.endpoints[0] ?? { method: 'POST', path: '/resource' };
}

function apiCase(
  make: Make,
  analysis: RequirementAnalysis,
  seed: {
    title: string;
    steps: string[];
    expected: string;
    assertions: string;
    tags: string[];
    priority: string;
    httpStatus: string;
    businessCode: string;
    keyFields: string;
    testData: string;
    source: string;
  }
): CaseDraft {
  const endpoint = endpointOf(analysis);
  return make({
    ...seed,
    preconditions: `The API is reachable and a valid test token exists; endpoint ${endpoint.method} ${endpoint.path}.`,
    cleanup: 'Delete any record created by the case.',
    type: 'api',
    httpStatus: seed.httpStatus,
    businessCode: seed.businessCode,
    keyFields: seed.keyFields
  });
}

function fieldDrafts(analysis: RequirementAnalysis, make: Make): CaseDraft[] {
  const call = `${endpointOf(analysis).method} ${endpointOf(analysis).path}`;
  return [
    apiCase(make, analysis, {
      source: 'api',
      title: `${call} rejects a missing required field`,
      steps: [
        'Send the body without fieldA -> the request is refused',
        'Read the error envelope -> code 1001 is returned'
      ],
      expected: 'The request is refused -> HTTP 400, code 1001',
      assertions: 'HTTP status = 400; business code = 1001; data.field -> required',
      tags: ['C08'],
      priority: 'P0',
      httpStatus: '400',
      businessCode: '1001',
      keyFields: KEYS.error,
      testData: 'fieldA=; fieldB=10'
    })
  ];
}

function validationDrafts(analysis: RequirementAnalysis, make: Make): CaseDraft[] {
  const call = `${endpointOf(analysis).method} ${endpointOf(analysis).path}`;
  return [
    apiCase(make, analysis, {
      source: 'api',
      title: `${call} rejects a wrong field type`,
      steps: [
        'Send fieldA as a number -> the request is refused',
        'Read the error envelope -> code 1002 is returned'
      ],
      expected: 'The type error is refused -> HTTP 400, code 1002',
      assertions: 'HTTP status = 400; business code = 1002; data.field -> type mismatch',
      tags: ['C09'],
      priority: 'P1',
      httpStatus: '400',
      businessCode: '1002',
      keyFields: KEYS.error,
      testData: 'fieldA=123; fieldB=10'
    }),
    apiCase(make, analysis, {
      source: 'api',
      title: `${call} rejects the boundary max+1 field length`,
      steps: [
        `Send fieldA with ${analysis.boundaryValue + 1} characters -> the request is refused`,
        'Read the error envelope -> code 1003 is returned'
      ],
      expected: 'The boundary overflow is refused -> HTTP 400, code 1003',
      assertions: 'HTTP status = 400; business code = 1003; data.field -> too long',
      tags: ['C09'],
      priority: 'P1',
      httpStatus: '400',
      businessCode: '1003',
      keyFields: KEYS.error,
      testData: `fieldA=${'x'.repeat(analysis.boundaryValue + 1)}; fieldB=10`
    })
  ];
}

function optionalDraft(analysis: RequirementAnalysis, make: Make): CaseDraft[] {
  const call = `${endpointOf(analysis).method} ${endpointOf(analysis).path}`;
  return [
    apiCase(make, analysis, {
      source: 'api',
      title: `${call} accepts an omitted optional field`,
      steps: [
        'Send the body without the optional field -> the request is accepted',
        'Read the response -> code 0 is returned'
      ],
      expected: 'The optional field is omitted and the request succeeds -> HTTP 200, code 0',
      assertions: 'HTTP status = 200; business code = 0; data.id -> non-empty',
      tags: ['C09'],
      priority: 'P2',
      httpStatus: '200',
      businessCode: '0',
      keyFields: KEYS.required,
      testData: 'fieldA=valid-value'
    })
  ];
}

function errorDrafts(analysis: RequirementAnalysis, make: Make): CaseDraft[] {
  const call = `${endpointOf(analysis).method} ${endpointOf(analysis).path}`;
  return [
    apiCase(make, analysis, {
      source: 'api',
      title: `${call} reports the duplicate business error`,
      steps: [
        'Create a record -> HTTP 200',
        'Create the same record again -> the request is refused with code 1004'
      ],
      expected: 'The duplicate is refused -> HTTP 409, code 1004',
      assertions: 'HTTP status = 409; business code = 1004; data.id -> the existing record',
      tags: ['C10'],
      priority: 'P1',
      httpStatus: '409',
      businessCode: '1004',
      keyFields: KEYS.error,
      testData: 'fieldA=duplicate-value; fieldB=10'
    }),
    apiCase(make, analysis, {
      source: 'api',
      title: `${call} returns a non-200 status for invalid input`,
      steps: [
        'Send an invalid payload -> the request is refused',
        'Read the HTTP status -> it is not 200'
      ],
      expected: 'Invalid input never returns 200 -> HTTP 400',
      assertions: 'HTTP status = 400; business code = 1001; data -> the validation error',
      tags: ['C10'],
      priority: 'P1',
      httpStatus: '400',
      businessCode: '1001',
      keyFields: KEYS.error,
      testData: 'fieldA=; fieldB=not-a-number'
    })
  ];
}

function authMissingDraft(analysis: RequirementAnalysis, make: Make): CaseDraft[] {
  const call = `${endpointOf(analysis).method} ${endpointOf(analysis).path}`;
  return [
    apiCase(make, analysis, {
      source: 'api',
      title: `${call} refuses a missing auth header`,
      steps: [
        'Send the request without Authorization -> the request is refused',
        'Read the error -> code 2001 is returned'
      ],
      expected: 'A missing auth header is refused -> HTTP 401, code 2001',
      assertions: 'HTTP status = 401; business code = 2001; data.reason -> auth missing',
      tags: ['C11'],
      priority: 'P0',
      httpStatus: '401',
      businessCode: '2001',
      keyFields: KEYS.error,
      testData: 'authorization=missing'
    })
  ];
}

function authRoleDrafts(analysis: RequirementAnalysis, make: Make): CaseDraft[] {
  const call = `${endpointOf(analysis).method} ${endpointOf(analysis).path}`;
  return [
    apiCase(make, analysis, {
      source: 'api',
      title: `${call} refuses an expired token`,
      steps: [
        'Send an expired token -> the request is refused',
        'Read the error -> code 2002 is returned'
      ],
      expected: 'The expired token is refused -> HTTP 401, code 2002',
      assertions: 'HTTP status = 401; business code = 2002; data.reason -> token expired',
      tags: ['C11'],
      priority: 'P1',
      httpStatus: '401',
      businessCode: '2002',
      keyFields: KEYS.error,
      testData: 'token=expired-synthetic-token'
    }),
    apiCase(make, analysis, {
      source: 'api',
      title: `${call} refuses an unauthorized role`,
      steps: [
        'Send a viewer token -> the request is refused',
        'Read the error -> code 2003 is returned'
      ],
      expected: 'The unauthorized role is refused -> HTTP 403, code 2003',
      assertions: 'HTTP status = 403; business code = 2003; data.reason -> forbidden role',
      tags: ['C11'],
      priority: 'P1',
      httpStatus: '403',
      businessCode: '2003',
      keyFields: KEYS.error,
      testData: 'role=viewer'
    })
  ];
}

function concurrencyDrafts(analysis: RequirementAnalysis, make: Make): CaseDraft[] {
  const call = `${endpointOf(analysis).method} ${endpointOf(analysis).path}`;
  return [
    apiCase(make, analysis, {
      source: 'api',
      title: `${call} is idempotent for the same request key`,
      steps: [
        'Send the request with idempotency-key K -> HTTP 200, record R',
        'Send the same request with key K -> the same record is returned'
      ],
      expected: 'The repeated request returns the same record -> HTTP 200, one record',
      assertions:
        'HTTP status = 200; business code = 0; data.id -> the same record; the record count is one',
      tags: ['C12'],
      priority: 'P1',
      httpStatus: '200',
      businessCode: '0',
      keyFields: KEYS.record,
      testData: 'idempotencyKey=K-1; fieldA=valid-value'
    }),
    apiCase(make, analysis, {
      source: 'api',
      title: `${call} handles concurrent creates without duplicates`,
      steps: [
        'Send two concurrent creates with the same key -> one succeeds and one conflicts',
        'Read the record count -> exactly one record exists'
      ],
      expected: 'Concurrency leaves one record -> one HTTP 200 and one HTTP 409',
      assertions:
        'HTTP status = 200 then 409; business code = 0 then 1004; data.total -> exactly one record',
      tags: ['C12'],
      priority: 'P1',
      httpStatus: '200',
      businessCode: '0',
      keyFields: KEYS.count,
      testData: 'idempotencyKey=K-2; concurrency=2'
    })
  ];
}

export function apiDrafts(analysis: RequirementAnalysis, make: Make): CaseDraft[] {
  if (analysis.endpoints.length === 0) return [];
  return [
    ...fieldDrafts(analysis, make),
    ...validationDrafts(analysis, make),
    ...optionalDraft(analysis, make),
    ...errorDrafts(analysis, make),
    ...authMissingDraft(analysis, make),
    ...authRoleDrafts(analysis, make),
    ...concurrencyDrafts(analysis, make)
  ];
}
