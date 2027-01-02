// tests/unit/_setup/codegraph-stub.cjs
//
// A tiny stand-in for the upstream `@colbymchenry/codegraph` binary, invoked as
// `node codegraph-stub.cjs <subcommand> ...` with cwd = project root. The unit
// setup points `PEAKS_CODEGRAPH_BIN` here so tests that trigger a real
// `codegraph init` / `index` / `files` spawn do not pay the upstream binary's
// multi-second cost. It writes only inside `<cwd>/.codegraph/`.
'use strict';

const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const FILES_PAYLOAD = [
  { path: 'src/index.ts', language: 'typescript', nodeCount: 2, size: 64 },
  { path: 'README.md', language: 'markdown', nodeCount: 0, size: 32 }
];

function runInit() {
  const codegraphDir = join(process.cwd(), '.codegraph');
  mkdirSync(codegraphDir, { recursive: true });
  writeFileSync(join(codegraphDir, 'codegraph.db'), 'sqlite-stub\n', 'utf8');
}

function main() {
  const subcommand = process.argv[2];

  if (subcommand === 'init') {
    runInit();
    return;
  }

  if (subcommand === 'files') {
    process.stdout.write(JSON.stringify(FILES_PAYLOAD));
    return;
  }

  if (subcommand === 'index') {
    return;
  }

  process.stdout.write('{}');
}

main();
