import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  detectFrontendEvidence,
  readRootBin
} from '../../../../src/services/scan/frontend-evidence.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';

const ws = withTmpWorkspacePerTest('peaks-frontend-evidence-');

function writeManifest(content: string): string {
  const root = ws().path;
  writeFileSync(join(root, 'package.json'), content, 'utf8');
  return root;
}

describe('readRootBin', () => {
  it('when package.json is absent, should return false', async () => {
    // given: a project root with no manifest at all
    const projectRoot = ws().path;
    // when: the bin probe runs
    const hasBin = await readRootBin(projectRoot);
    // then: an absent manifest is not a CLI claim
    expect(hasBin).toBe(false);
  });

  it('when package.json is not valid JSON, should return false', async () => {
    // given: a manifest that cannot be parsed
    const projectRoot = writeManifest('{ "bin": ');
    // when: the bin probe runs
    const hasBin = await readRootBin(projectRoot);
    // then: an unreadable manifest yields no bin evidence
    expect(hasBin).toBe(false);
  });

  it('when bin is an empty object, should return false', async () => {
    // given: a manifest whose bin object names no command
    const projectRoot = writeManifest(JSON.stringify({ bin: {} }));
    // when: the bin probe runs
    const hasBin = await readRootBin(projectRoot);
    // then: an empty bin is not a CLI claim
    expect(hasBin).toBe(false);
  });

  it('when bin is a non-empty object, should return true', async () => {
    // given: the object form peaks itself uses
    const projectRoot = writeManifest(JSON.stringify({ bin: { peaks: './bin/peaks.js' } }));
    // when: the bin probe runs
    const hasBin = await readRootBin(projectRoot);
    // then: a named command is a CLI claim
    expect(hasBin).toBe(true);
  });

  it('when bin is a non-empty string, should return true', async () => {
    // given: the single-command string form
    const projectRoot = writeManifest(JSON.stringify({ bin: './bin/peaks.js' }));
    // when: the bin probe runs
    const hasBin = await readRootBin(projectRoot);
    // then: a path string is a CLI claim
    expect(hasBin).toBe(true);
  });
});

describe('detectFrontendEvidence', () => {
  it('when a nested web manifest declares react, should name it with the nested path', async () => {
    // given: a root manifest without frontend deps and web/package.json declaring react
    // when: the frontend evidence probe runs
    // then: the nested framework dependency is the evidence, with its path
    const root = ws().path;
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ dependencies: { typescript: '^5' } })
    );
    const webDir = join(root, 'web');
    mkdirSync(webDir, { recursive: true });
    writeFileSync(
      join(webDir, 'package.json'),
      JSON.stringify({ dependencies: { react: '^18.0.0' } })
    );
    const evidence = await detectFrontendEvidence(root, { typescript: '^5' });
    expect(evidence).toBe('react (web/package.json)');
  });

  it('when only postcss is declared at the root, should report no frontend evidence', async () => {
    // given: a root manifest whose only style dep is the build tool postcss
    // when: the frontend evidence probe runs
    // then: postcss alone is not frontend evidence
    const root = writeManifest(JSON.stringify({ dependencies: { postcss: '^8.0.0' } }));
    const evidence = await detectFrontendEvidence(root, { postcss: '^8.0.0' });
    expect(evidence).toBeNull();
  });
});
