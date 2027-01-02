// tests/unit/_setup/index.ts
//
// Single setupFiles entrypoint referenced by vitest.config.ts. Individual
// helpers (tmp workspace, fake clock, IO capture) live in sibling files and
// are NOT auto-registered here — they are opt-in per test file via
// `withTmpWorkspacePerTest()` / `freezeTimeAt()` / `makeCapturedIo()`.
//
// Why: auto-registering them would force every test file to pay the
// mkdtemp + fake-timer cost, including pure utility tests that touch no
// time and no fs. Opt-in keeps the bulk of the suite at <1s.
//
// The codegraph binary spawned by `createCodegraphInvocation` is pointed at
// `tests/unit/_setup/codegraph-stub.cjs` unless the caller already set
// `PEAKS_CODEGRAPH_BIN`, so tests that trigger a real `codegraph init` /
// `index` / `files` spawn do not pay the upstream binary's multi-second cost.
// Tests that need the real upstream binary clear the env var with
// `withEnv('PEAKS_CODEGRAPH_BIN', undefined)` before building an invocation.

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CODEGRAPH_BIN_ENV = 'PEAKS_CODEGRAPH_BIN';
const CODEGRAPH_STUB_PATH = resolve(dirname(fileURLToPath(import.meta.url)), 'codegraph-stub.cjs');

if (process.env[CODEGRAPH_BIN_ENV] === undefined) {
  process.env[CODEGRAPH_BIN_ENV] = CODEGRAPH_STUB_PATH;
}
