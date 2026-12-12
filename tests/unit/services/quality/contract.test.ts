// tests/unit/services/quality/contract.test.ts
//
// Slice D: the OpenAPI contract check reuses `peaks api check --diff`.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { loadQualityConfig } from '../../../../src/services/quality/quality-config.js';
import { runContractCheck } from '../../../../src/services/quality/quality-contract.js';
import type { QualityCheckReport } from '../../../../src/services/quality/quality-types.js';

const NOW = new Date('2026-12-12T01:00:00.000Z');

function writeJson(root: string, rel: string, value: unknown): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function openApi(properties: Record<string, unknown>): unknown {
  return {
    openapi: '3.0.0',
    info: { title: 't', version: '1' },
    paths: {
      '/v1/x': {
        get: {
          operationId: 'getX',
          responses: {
            '200': {
              description: 'ok',
              content: {
                'application/json': { schema: { type: 'object', properties } }
              }
            }
          }
        }
      }
    }
  };
}

function prepareContract(root: string, confirmed = true): void {
  writeJson(root, 'base.json', openApi({ id: { type: 'string' } }));
  writeJson(root, 'head.json', openApi({}));
  writeJson(root, '.peaks/quality/config.json', {
    contract: {
      baselinePath: 'base.json',
      currentPath: 'head.json',
      ...(confirmed
        ? { baselineConfirmedBy: 'alice', baselineConfirmedAt: '2026-12-12T00:00:00.000Z' }
        : {})
    }
  });
}

function runContract(root: string): QualityCheckReport {
  return runContractCheck({
    projectRoot: root,
    config: loadQualityConfig(root),
    releaseId: 'rel-1',
    stage: 'build',
    now: NOW
  });
}

describe('OpenAPI contract — AC-D-6', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-contract-');

  it('when the documents are identical, should pass', () => {
    // given: a confirmed baseline equal to the current document
    // when: the existing api check --diff comparison runs
    // then: pass and the compatible/breaking counts are recorded
    const root = ws().path;
    writeJson(root, 'base.json', openApi({ id: { type: 'string' } }));
    writeJson(root, 'head.json', openApi({ id: { type: 'string' } }));
    writeJson(root, '.peaks/quality/config.json', {
      contract: {
        baselinePath: 'base.json',
        currentPath: 'head.json',
        baselineConfirmedBy: 'alice',
        baselineConfirmedAt: '2026-12-12T00:00:00.000Z'
      }
    });
    const report = runContract(root);
    expect(report.status).toBe('pass');
    expect(report.measurements?.contract?.breaking).toBe(0);
  });

  it('when the head removes a response field, should fail with the DIFF code', () => {
    // given: a confirmed baseline and a head that removes a field
    // when: the diff runs
    // then: the breaking change fails and keeps its DIFF code
    const root = ws().path;
    prepareContract(root);
    const report = runContract(root);
    expect(report.status).toBe('fail');
    expect(report.findings?.[0]?.ruleId).toBe('QUALITY_CONTRACT_BREAKING');
    expect(report.findings?.[0]?.message).toMatch(/DIFF00\d/);
  });

  it('when the baseline has no confirmation record, should not run', () => {
    // given: a baseline without a human confirmation
    // when: the check runs
    // then: it is not-run, never a comparison pass
    const root = ws().path;
    prepareContract(root, false);
    const report = runContract(root);
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_CONTRACT_BASELINE_UNCONFIRMED');
  });

  it('when the baseline document is missing, should not run', () => {
    // given: a confirmed config whose baseline file is absent
    // when: the check runs
    // then: it is not-run with the named missing-document code
    const root = ws().path;
    writeJson(root, 'head.json', openApi({}));
    writeJson(root, '.peaks/quality/config.json', {
      contract: {
        baselinePath: 'missing.json',
        currentPath: 'head.json',
        baselineConfirmedBy: 'alice',
        baselineConfirmedAt: '2026-12-12T00:00:00.000Z'
      }
    });
    const report = runContract(root);
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_CONTRACT_DOCUMENT_MISSING');
  });
});
