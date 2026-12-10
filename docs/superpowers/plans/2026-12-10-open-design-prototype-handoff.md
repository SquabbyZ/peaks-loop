# OpenDesign Prototype Handoff Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In a Claude CLI session, a person can hand `peaks-design` an OpenDesign prototype (a local/loopback/LAN link, or a local HTML/PNG) plus a locally running frontend URL, and get a durable snapshot, per-viewport first-screen pixel evidence, and a read-only OpenDesign design-system inspection that the skill can map into the project contract.

**Architecture:** Two deterministic CLI primitives on the existing `design` parent — `prototype capture` and `system inspect` — built from the existing seams: `classifyPrototypeSource` for URL/path policy, `launchLayoutBrowser` + `settlePage` for Chromium capture, `servePrototype` for local HTML, `compareImages` for the pixel diff, and `parseCss`/`buildVariableTable` for `tokens.css`. The skills orchestrate the person-facing flow; the commands never call `od`, never install anything, and never write a gate verdict.

**Tech Stack:** TypeScript ESM (`.js` specifiers), Commander, Vitest, Playwright (pinned `1.65.2`), `pixelmatch`/`pngjs` via the existing `image-diff` core, Node 24 `node:fs`/`node:path`/`node:http`.

**Spec:** `docs/superpowers/specs/2026-12-10-open-design-prototype-handoff-design.md`

## Global Constraints

- **Human-NL-Choice-Only.** The person pastes a link, picks, or describes; the LLM runs every `peaks` command. No user-facing message may require a CLI verb, hand-authored JSON, or a form field outside a picker.
- **No AI attribution trailer.** Every commit in this plan uses a plain message; `Co-Authored-By: Claude`, `Co-Authored-By: Anthropic`, or any equivalent trailer is forbidden (`.peaks/memory/redline-no-claude-co-author.md`).
- **Runtime-only artifacts.** Snapshots, screenshots, storage state and diff reports live under `.peaks/_runtime/<sessionId>/design/prototypes/<slug>/`. Never write `.peaks/<YYYY-MM-DD-*>/`; never commit runtime screenshots.
- **No public fetch in Phase 1.** A public HTTPS prototype URL returns `DESIGN_PROTOTYPE_URL_PUBLIC_DEFERRED`; the LLM screenshots it at 390/834/1280 and passes a local PNG (or an OpenDesign export). Direct public fetch is Phase 2.
- **LAN is opt-in.** A private/LAN host is allowed only when its exact host is passed as `--allow-private-host`. Link-local, metadata (`169.254.0.0/16`), `0.0.0.0`, multicast and reserved addresses are refused even when allowlisted.
- **Auth is optional and secret.** `--storage-state <file>` may be supplied; the file is read, never logged, never written into a report, and never copied into `meta.json` beyond `auth: "storage-state"`. No storage state + a login wall = `blocked`.
- **First screen only.** Capture is viewport-sized (`fullPage: false`). The built-in diff compares same-size viewport PNGs with `fit: 'none'`; a dimension mismatch is a refusal, never a silent resize. Tall/whole-page comparison stays with `peaks design diff` on user-selected crops.
- **Advisory, not a gate.** `prototype capture` and `system inspect` never produce `design-conformance` or `DESIGN_FIDELITY` evidence. `peaks design check --gate` remains the only design gate.
- **No `od`, no MCP, no installer.** The adapter reads the OpenDesign package files the person provides. It does not execute OpenDesign, install its MCP/plugin/skill, or change agent settings.
- **File caps.** `src/**` files ≤ 300 lines, `tests/**` ≤ 500. No new `any`; use explicit types or `unknown` with narrowing. Tests start with the BDD triple (three consecutive comment lines) and declare dimensions with `declareDimensions`.
- **Verification commands.** `npx vitest run <file>`, then `pnpm test:unit`, `pnpm lint`, `pnpm build`; long full runs redirect to a file and check `$?` (never pipe to `tail`).

## Review Focus

- **LAN/metadata boundary:** a private host must not become reachable without `--allow-private-host`, and the allowlist must never launder `169.254.169.254`, `0.0.0.0`, link-local or reserved addresses. Test the exact host-string comparison.
- **Login-wall honesty:** an auth-gated app without a storage state must be `blocked`, not a screenshot of a login page scored as a diff. Test a password field with a short body, a `/login` path, and a text-rich page that is genuinely public.
- **Path safety:** a prototype file, a storage-state file, a snapshot `--out` and every manifest-declared package file must stay inside their allowed root. Test `..`, absolute paths and (on POSIX) a symlink escape.
- **Dimension mismatch:** two same-viewport captures can still differ by a device-scale or scrollbar pixel; the diff must refuse with the named code, never resize silently. Test a 1-pixel difference.
- **New-command gates:** a new `.command('<name>')` that no skill references fails `scripts/audit-capability-usage.mjs --check`; a command example in a skill/doc that does not resolve fails `tests/unit/standards/doc-command-claims.test.ts`. Add the skill references in the same slice as the commands.

---

### Task 1: Prototype source classification and host policy

**Files:**
- Create: `src/services/design/prototype/prototype-source.ts`
- Modify: `src/services/design/url-trust.ts` (export the existing `isPrivateHost`)
- Test: `tests/unit/design/prototype-source.test.ts`

**Interfaces:**
- Consumes: `resolveInsideProject`, `inspectScreenshot` from `../screenshot-inventory.js`; `sha256Hex` from `../fidelity-evidence.js`; `isLoopbackUrl` and the newly exported `isPrivateHost` from `../url-trust.js`.
- Produces:
  ```ts
  export type PrototypeSourceOk =
    | { ok: true; kind: 'html'; ref: string; absolutePath: string; bytes: Buffer; sha256: string }
    | { ok: true; kind: 'image'; ref: string; absolutePath: string; bytes: Buffer; sha256: string; width: number; height: number; format: 'png' | 'jpeg' | 'webp' }
    | { ok: true; kind: 'url'; ref: string; url: string; host: string; loopback: boolean; allowedPrivate: boolean };
  export type PrototypeSourceFailure = { ok: false; code: string; message: string; actions: string[] };
  export type PrototypeSource = PrototypeSourceOk | PrototypeSourceFailure;
  export const PROTOTYPE_SOURCE_CODES: {
    usage: 'DESIGN_PROTOTYPE_USAGE';
    pathUnsafe: 'DESIGN_PROTOTYPE_PATH_UNSAFE';
    unsupported: 'DESIGN_PROTOTYPE_UNSUPPORTED';
    tooLarge: 'DESIGN_PROTOTYPE_TOO_LARGE';
    invalidImage: 'DESIGN_PROTOTYPE_INVALID_IMAGE';
    urlUnsafe: 'DESIGN_PROTOTYPE_URL_UNSAFE';
    urlPrivate: 'DESIGN_PROTOTYPE_URL_PRIVATE';
    publicDeferred: 'DESIGN_PROTOTYPE_URL_PUBLIC_DEFERRED';
  };
  export function classifyPrototypeSource(input: {
    projectRoot: string;
    value: string;
    allowPrivateHosts?: readonly string[];
  }): PrototypeSource;
  export function shouldAllowRequest(url: string, allowPrivateHosts: readonly string[]): boolean;
  ```
- File caps: HTML and images 5 MiB and 2 MiB respectively (reuse `SCREENSHOT_SIZE_CAP_BYTES` for images).

- [ ] **Step 1: Write the failing test**

Create `tests/unit/design/prototype-source.test.ts` with the BDD triple and `declareDimensions('tests/unit/design/prototype-source.test.ts', ['behavior', 'a11y'])`. Cover:
```ts
it('accepts a loopback URL', () => {
  // given: a local prototype preview
  // when: the source is classified
  // then: it is a url source
  const result = classifyPrototypeSource({ projectRoot: project(), value: 'http://localhost:5173/' });
  expect(result.ok).toBe(true);
  if (result.ok) expect(result.kind).toBe('url');
});

it('refuses a private host unless it is allowlisted', () => {
  // given: a LAN URL and an empty allowlist
  // when: the source is classified
  // then: it is refused with urlPrivate
  const refused = classifyPrototypeSource({ projectRoot: project(), value: 'http://192.168.1.10:3000/' });
  expect(refused.ok).toBe(false);
  if (!refused.ok) expect(refused.code).toBe(PROTOTYPE_SOURCE_CODES.urlPrivate);

  const allowed = classifyPrototypeSource({
    projectRoot: project(),
    value: 'http://192.168.1.10:3000/',
    allowPrivateHosts: ['192.168.1.10']
  });
  expect(allowed.ok).toBe(true);
  if (allowed.ok) expect(allowed.allowedPrivate).toBe(true);
});

it('always refuses metadata and link-local hosts, even when allowlisted', () => {
  // given: a metadata URL with an allowlist entry
  // when: the source is classified
  // then: it is refused as unsafe
  const result = classifyPrototypeSource({
    projectRoot: project(),
    value: 'http://169.254.169.254/latest/meta-data',
    allowPrivateHosts: ['169.254.169.254']
  });
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.code).toBe(PROTOTYPE_SOURCE_CODES.urlUnsafe);
});

it('defers a public HTTPS URL in phase 1', () => {
  // given: a public prototype link
  // when: the source is classified
  // then: it is deferred with a next action
  const result = classifyPrototypeSource({ projectRoot: project(), value: 'https://example.com/p' });
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.code).toBe(PROTOTYPE_SOURCE_CODES.publicDeferred);
    expect(result.actions.length).toBeGreaterThan(0);
  }
});
```
Also cover: credentials (`http://u:p@host/` → `urlUnsafe`), a local `.html` inside the project (`kind: 'html'`, sha256), a `../` escape (`pathUnsafe`), a PNG (`kind: 'image'`, width/height), an unsupported `.pdf` (`unsupported`), an HTML file over 5 MiB (`tooLarge`), and `shouldAllowRequest` for a loopback host, an allowlisted LAN host, a non-allowlisted LAN host and a metadata host.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/unit/design/prototype-source.test.ts`
Expected: FAIL — the module does not exist.

- [ ] **Step 3: Implement `src/services/design/prototype/prototype-source.ts`**

Export `isPrivateHost` from `src/services/design/url-trust.ts` (add `export` only; no behavior change). In the new module:
- Parse a URL with `new URL`; reject non-`http(s)`, credentials and empty host as `urlUnsafe`.
- Unbracket the host; `isLoopbackUrl(value)` → `{ kind: 'url', loopback: true, allowedPrivate: false }`.
- `isPrivateHost(host)` or `host` in `allowPrivateHosts` (exact, case-insensitive) → allowed only when allowlisted; otherwise `urlPrivate`. The metadata/link-local check runs **before** the allowlist and always returns `urlUnsafe`.
- Public `https:` → `publicDeferred` with the next action “截图或导出为本地 HTML/PNG 后用 `--prototype <file>`”.
- A non-URL value: `resolveInsideProject(projectRoot, value)`; missing → `pathUnsafe`. `.html`/`.htm` read with a 5 MiB cap → `kind: 'html'`. `.png`/`.jpg`/`.jpeg`/`.webp` → `inspectScreenshot` then read bytes → `kind: 'image'` with its dimensions. Anything else → `unsupported`.
- `shouldAllowRequest`: parse the URL; loopback → true; exact allowlist match → true; `isPrivateHost` or metadata/link-local → false; public → true.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/unit/design/prototype-source.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/services/design/prototype/prototype-source.ts src/services/design/url-trust.ts tests/unit/design/prototype-source.test.ts
git commit -m "feat(design): classify prototype sources with a LAN opt-in"
```

---

### Task 2: Chromium capture, blank/login detection and storage state

**Files:**
- Modify: `src/services/design/layout/layout-geometry.ts` (add optional Playwright methods to the local types)
- Create: `src/services/design/prototype/prototype-capture.ts`
- Test: `tests/unit/design/prototype-capture.test.ts`

**Interfaces:**
- Consumes: `launchLayoutBrowser`, `PlaywrightBrowser` from `../layout/layout-geometry.js`; `settlePage` from `../layout/layout-readiness.js`; `shouldAllowRequest` from `./prototype-source.js`.
- Produces:
  ```ts
  export type PrototypeCaptureInput = {
    url: string;
    viewport: { width: number; height: number };
    allowPrivateHosts: readonly string[];
    storageStatePath?: string;
    screenshotPath: string;
    launch?: () => Promise<PrototypeBrowser>;
  };
  export type PrototypeCaptureResult =
    | { ok: true; title: string; finalUrl: string; html: string; screenshotPath: string }
    | { ok: false; code: string; message: string };
  export const PROTOTYPE_CAPTURE_CODES: {
    failed: 'DESIGN_PROTOTYPE_CAPTURE_FAILED';
    blank: 'DESIGN_PROTOTYPE_BLANK';
    loginWall: 'DESIGN_PROTOTYPE_LOGIN_WALL';
  };
  export function capturePrototypePage(input: PrototypeCaptureInput): Promise<PrototypeCaptureResult>;
  ```
- Local Playwright types to extend (optional methods, so existing callers are unaffected):
  ```ts
  route?(pattern: string, handler: (route: { request(): { url(): string }; abort(): Promise<void>; continue(): Promise<void> }) => void): Promise<void>;
  content?(): Promise<string>;
  title?(): Promise<string>;
  url?(): string;
  newContext?(options: { viewport: Viewport; deviceScaleFactor?: number; storageState?: string }): Promise<{ newPage(): Promise<PlaywrightPage>; close(): Promise<void> }>;
  ```
- Capture policy: `newPage` when no storage state; `newContext` when a storage state is supplied. `settlePage(page, false)`, then evaluate `{ textLength, hasPassword, title }`. `textLength === 0` → `blank`; `hasPassword && textLength < 300` → `loginWall`; a final path matching `/login|signin|sign-in|auth/i` plus a password field → `loginWall`. A browser launch or navigation failure → `failed` with `npx playwright install chromium` in the message.
- Missing page methods are values, not silent skips: no `screenshot` → `failed`; no `content` → `page.evaluate('document.documentElement.outerHTML')`; no `title`/`url` → `''` / the input URL. A `storageStatePath` with no `newContext` → `failed` (the browser seam cannot honour the login state).

- [ ] **Step 1: Write the failing test**

Create `tests/unit/design/prototype-capture.test.ts` with the BDD triple and `declareDimensions(..., ['behavior', 'a11y'])`. Use a fake browser/page; no real Chromium. Cover:
```ts
it('captures a viewport screenshot and returns the title and html', async () => {
  // given: a page that renders text
  // when: the prototype is captured
  // then: the screenshot is written and the html is returned
  const result = await capturePrototypePage({
    url: 'http://localhost:5173/',
    viewport: { width: 1280, height: 800 },
    allowPrivateHosts: [],
    screenshotPath: join(root, '1280x800.png'),
    launch: async () => fakeBrowser(fakePage({ textLength: 120 }))
  });
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.title).toBe('Prototype');
    expect(result.html).toContain('hello');
    expect(existsSync(result.screenshotPath)).toBe(true);
  }
});

it('blocks a blank page', async () => {
  // given: a page with no visible text
  // when: the prototype is captured
  // then: the result is blank, not a pass
  const result = await capturePrototypePage({ /* ... */ launch: async () => fakeBrowser(fakePage({ textLength: 0 })) });
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.code).toBe(PROTOTYPE_CAPTURE_CODES.blank);
});

it('blocks a login wall with a password field and a short body', async () => {
  // given: a 100-character login page with a password field
  // when: the prototype is captured
  // then: the result is a login wall
  const result = await capturePrototypePage({ /* ... */ launch: async () => fakeBrowser(fakePage({ textLength: 100, hasPassword: true })) });
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.code).toBe(PROTOTYPE_CAPTURE_CODES.loginWall);
});

it('loads a storage state through a browser context', async () => {
  // given: a storage-state file
  // when: the prototype is captured
  // then: newContext receives the storage state
  const newContext = vi.fn(async () => ({ newPage: async () => page, close: async () => {} }));
  await capturePrototypePage({ /* ... */ storageStatePath: 'state.json', launch: async () => ({ newContext, close: async () => {} }) });
  expect(newContext).toHaveBeenCalledWith(expect.objectContaining({ storageState: 'state.json' }));
});

it('aborts a metadata subresource and allows a public one', async () => {
  // given: a route handler registered by the capture
  // when: a metadata URL is requested
  // then: abort is called; a public URL continues
  // (invoke the handler with two fake routes and assert abort/continue)
});
```
Also cover: a browser launch failure → `failed`; a final URL/path with `/login` and a password field → `loginWall`; a 300-character public page with a password field → not a login wall (the threshold is strict).

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/unit/design/prototype-capture.test.ts`
Expected: FAIL — the module does not exist.

- [ ] **Step 3: Implement `src/services/design/prototype/prototype-capture.ts`**

Extend the local Playwright types in `layout-geometry.ts` with the optional methods listed above. In the new module:
- Launch with `input.launch ?? launchLayoutBrowser`; on failure return `failed`.
- Create the page: `newPage({ viewport, deviceScaleFactor: 1 })`, or `newContext({ viewport, deviceScaleFactor: 1, storageState: input.storageStatePath })` then `context.newPage()`.
- Register `page.route('**/*', handler)` with `shouldAllowRequest(route.request().url(), input.allowPrivateHosts)`; abort when false, continue when true.
- `goto`, `settlePage(page, false)`, read `title`/`url`/`content`/`evaluate` for the blank check, write `page.screenshot({ path: input.screenshotPath, type: 'png' })` (viewport, not fullPage), and close in `finally`.
- Return `title`/`finalUrl`/`html`/`screenshotPath`; a blank/login wall returns the code before the screenshot is kept (delete the partial file? keep it for diagnosis but do not report it; the plan can leave it).

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/unit/design/prototype-capture.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/services/design/layout/layout-geometry.ts src/services/design/prototype/prototype-capture.ts tests/unit/design/prototype-capture.test.ts
git commit -m "feat(design): capture prototype viewports with login and blank guards"
```

---

### Task 3: Snapshot directory and metadata

**Files:**
- Create: `src/services/design/prototype/prototype-snapshot.ts`
- Test: `tests/unit/design/prototype-snapshot.test.ts`

**Interfaces:**
- Consumes: `resolveInsideProject` from `../screenshot-inventory.js`; `isSinglePathSegment` from `../../session/getSessionDir.js`; `normalizePath`/`isInsidePath` from `../../../shared/path-utils.js`.
- Produces:
  ```ts
  export type SnapshotPaths = {
    dir: string; indexPath: string; metaPath: string;
    screenshotsDir: string; implementationDir: string; diffDir: string;
  };
  export type SnapshotMeta = {
    schemaVersion: 1;
    source: { kind: 'html' | 'image' | 'url'; ref: string; sha256: string };
    finalUrl: string | null;
    title: string | null;
    capturedAt: string;
    viewports: { width: number; height: number; file: string; implementationFile: string | null }[];
    implementation: { url: string; auth: 'none' | 'storage-state' } | null;
    allowPrivateHosts: string[];
  };
  export function slugify(value: string, fallback: string): string;
  export function defaultSnapshotDir(projectRoot: string, sessionId: string, slug: string): string;
  export function prepareSnapshotDir(input: { projectRoot: string; sessionId: string; slugSource: string; out?: string }): SnapshotPaths | null;
  export function writeSnapshotMeta(paths: SnapshotPaths, meta: SnapshotMeta): void;
  ```
- `prepareSnapshotDir` refuses a non-single-segment session id and an `--out` that escapes the project. It creates the four directories and returns `null` on any refusal.
- `slugify`: lowercase, `[^a-z0-9]+` → `-`, trim `-`, cap 40 chars, fallback when empty.
- Collision: if the directory exists, append `-2`, `-3`, ….
- `SnapshotMeta.source.sha256`: a file/image source uses the file's sha256; a URL source uses `sha256Hex(capturedHtml)` (the orchestration computes it after capture). The title is recorded in `meta.json`; the directory slug comes from `--slug` → file basename → URL host+path, so no rename-after-capture step.

- [ ] **Step 1: Write the failing test**

Create `tests/unit/design/prototype-snapshot.test.ts` with the BDD triple and `declareDimensions(..., ['behavior', 'a11y'])`. Cover:
```ts
it('derives a safe slug and a runtime directory', () => {
  // given: a page title with spaces and punctuation
  // when: the snapshot directory is prepared
  // then: the slug is safe and the directory is under the session runtime
  expect(slugify('Neutral Modern — Dashboard!', 'prototype')).toBe('neutral-modern-dashboard');
  const root = project();
  const paths = prepareSnapshotDir({ projectRoot: root, sessionId: 'sid-1', slugSource: 'My Page' });
  expect(paths).not.toBeNull();
  if (paths === null) return;
  expect(paths.dir).toContain(join('.peaks', '_runtime', 'sid-1', 'design', 'prototypes', 'my-page'));
  expect(existsSync(paths.screenshotsDir)).toBe(true);
});

it('appends a suffix on collision', () => {
  // given: an existing snapshot directory
  // when: the same slug is prepared again
  // then: the directory gains a suffix
  const first = prepareSnapshotDir({ projectRoot: root, sessionId: 'sid-1', slugSource: 'same' });
  const second = prepareSnapshotDir({ projectRoot: root, sessionId: 'sid-1', slugSource: 'same' });
  expect(second?.dir).not.toBe(first?.dir);
  expect(second?.dir.endsWith('same-2')).toBe(true);
});

it('refuses an --out that escapes the project', () => {
  // given: an output path outside the project
  // when: the snapshot directory is prepared
  // then: it refuses
  expect(prepareSnapshotDir({ projectRoot: root, sessionId: 'sid-1', slugSource: 'x', out: '../escape' })).toBeNull();
});

it('writes a meta document with the source and viewports', () => {
  // given: prepared paths and meta
  // when: the meta is written
  // then: the JSON round-trips with the source sha256
  // ...
});
```
Also cover a session id with a path separator (`'../x'` → `null`).

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/unit/design/prototype-snapshot.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `prototype-snapshot.ts`**

Use `mkdirSync(..., { recursive: true })`; `writeFileSync(metaPath, JSON.stringify(meta, null, 2))`. Use `isInsidePath` after `resolve`/`stableRealPath` for `--out`. Return `null` on refusal; the caller turns it into `DESIGN_PROTOTYPE_REQUIRES_SESSION` or `DESIGN_PROTOTYPE_PATH_UNSAFE`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/unit/design/prototype-snapshot.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/services/design/prototype/prototype-snapshot.ts tests/unit/design/prototype-snapshot.test.ts
git commit -m "feat(design): write runtime prototype snapshots and metadata"
```

---

### Task 4: Pixel diff, orchestration and `design prototype capture`

**Files:**
- Create: `src/services/design/prototype/prototype-diff.ts`
- Create: `src/services/design/prototype/prototype-run.ts`
- Create: `src/cli/commands/design-prototype-command.ts`
- Modify: `src/cli/commands/_register.ts` (import + registration after `design-fidelity-command`)
- Test: `tests/unit/design/prototype-diff.test.ts`, `tests/unit/cli/design-prototype-command.test.ts`

**Interfaces:**
- Consumes: `compareImages` from `../image-diff.js`; `buildFidelityEmbedding`/`renderImageDiffHtml` from `../image-diff-html.js`; `imageDiffJson`/`renderImageDiffMarkdown` from `../image-diff-report.js`; `servePrototype` from `../layout/fidelity-static-server.js`; `activeSessionId` from `../acceptance.js`; `viewportList` from `../design-layout-shared.js`.
- Produces:
  ```ts
  export type PrototypeDiffInput = {
    projectRoot: string; expected: string; actual: string; outDir: string;
    viewport: { width: number; height: number };
  };
  export type PrototypeDiffResult =
    | { ok: true; mismatchPct: number; verdict: string; diffPixels: number; diffImage: string; reportPath: string; htmlReportPath: string; resultPath: string }
    | { ok: false; code: string; message: string };
  export function runPrototypeDiff(input: PrototypeDiffInput): Promise<PrototypeDiffResult>;
  export type PrototypeRunDeps = {
    classify: typeof classifyPrototypeSource;
    capture: typeof capturePrototypePage;
    serve: typeof servePrototype;
    diff: typeof runPrototypeDiff;
    now: () => Date;
  };
  export type DesignPrototypeCaptureOptions = {
    project: string; prototype: string; implementation?: string;
    allowPrivateHost?: string[]; storageState?: string; out?: string;
    viewport?: string; slug?: string; json?: boolean;
  };
  export function runDesignPrototypeCapture(options: DesignPrototypeCaptureOptions, io: ProgramIO, deps?: PrototypeRunDeps): Promise<void>;
  export function registerDesignPrototypeCommand(program: Command, io: ProgramIO): void;
  ```
- CLI surface: `peaks design prototype capture` with `--project`, `--prototype`, `--implementation`, `--allow-private-host` (repeatable), `--storage-state`, `--out`, `--viewport`, `--slug`, `--json`.
- Exit codes: success `0`; any source/capture/session/diff refusal `2`; unexpected `1`. A diff refusal writes no success envelope; snapshots already written remain on disk and are named in the failure message.
- Runner refusal codes beyond Task 1's: `DESIGN_PROTOTYPE_REQUIRES_SESSION`, `DESIGN_PROTOTYPE_USAGE`, `DESIGN_PROTOTYPE_STORAGE_STATE_INVALID`, `DESIGN_PROTOTYPE_PATH_UNSAFE`.
- Envelope data on success:
  ```ts
  { advisory: true, snapshotDir, metaPath, source: { kind, ref, sha256 }, prototype: { title, finalUrl, screenshots }, implementation: { url, screenshots } | null, viewports: [{ viewport, mismatchPct, verdict, diffImage, reportPath, resultPath }] }
  ```
- If `--implementation` is absent, snapshot only (`viewports: []`). If the source is an image, use the image dimensions as the single viewport; otherwise use the `--viewport` list (default `390x844,834x1112,1280x800`).

- [ ] **Step 1: Write the failing tests**

`tests/unit/design/prototype-diff.test.ts` (BDD triple, `['behavior', 'a11y']`):
```ts
it('reports a mismatch and writes four artifacts', async () => {
  // given: two same-size PNGs with a four-pixel block difference
  // when: the prototype diff runs
  // then: the mismatch is reported and every artifact exists
  const expected = writePng(root, 'expected.png', 0);
  const actual = writePng(root, 'actual.png', 4);
  const result = await runPrototypeDiff({ projectRoot: root, expected, actual, outDir: 'diff', viewport: { width: 40, height: 20 } });
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.mismatchPct).toBeGreaterThan(0);
    expect(existsSync(join(root, result.diffImage))).toBe(true);
    expect(existsSync(join(root, result.reportPath))).toBe(true);
  }
});

it('refuses images that differ in size instead of resizing', async () => {
  // given: a 40x20 expected and a 41x20 actual
  // when: the prototype diff runs
  // then: it refuses with the dimensions code
  // ...
});
```

`tests/unit/cli/design-prototype-command.test.ts` (BDD triple, `['render', 'behavior', 'integration', 'a11y']`):
```ts
it('registers design prototype capture with every input flag', () => {
  // given: the registered design commands
  // when: the help is rendered
  // then: every input appears
  const help = prototypeCommand().helpInformation();
  expect(help).toContain('--prototype <url|file>');
  expect(help).toContain('--implementation <url>');
  expect(help).toContain('--allow-private-host <host>');
  expect(help).toContain('--storage-state <file>');
});

it('snapshots an image source and skips the implementation diff', async () => {
  // given: a PNG prototype and no implementation URL
  // when: the runner executes with injected deps
  // then: the envelope is advisory and has no viewports
  // ...
});

it('serves a local HTML source and captures every viewport', async () => {
  // given: a local HTML file and an injected static server
  // when: the runner executes
  // then: capture is called once per viewport and the meta is written
  // ...
});
```
Also cover: a missing session with no `--out` → exit 2 with `DESIGN_PROTOTYPE_REQUIRES_SESSION`; a capture refusal → exit 2 and no success envelope; an implementation URL that is refused by `checkedUrl` → exit 2.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/unit/design/prototype-diff.test.ts tests/unit/cli/design-prototype-command.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `prototype-diff.ts`, `prototype-run.ts`, `design-prototype-command.ts` and register**

- `prototype-diff.ts`: call `compareImages({ projectRoot, expected, actual, fit: 'none' })`; on failure return `{ ok: false, code, message }`. On success write `diff.png`, `report.md`, `report.html`, `result.json` in `outDir` using the existing renderers; return repo-relative paths.
- `prototype-run.ts`:
  1. `classifyPrototypeSource({ projectRoot, value: options.prototype, allowPrivateHosts: options.allowPrivateHost ?? [] })`; on failure print `fail('design.prototype.capture', code, message, { projectRoot }, actions)` and set exit 2.
  2. Resolve the session with `activeSessionId(projectRoot)`; if none and no `--out`, refuse `DESIGN_PROTOTYPE_REQUIRES_SESSION`.
  3. Parse `--viewport` with `viewportList`; invalid → `DESIGN_PROTOTYPE_USAGE`. Resolve the slug source: `options.slug` → file basename → URL host+path; the page title is meta only.
  4. `prepareSnapshotDir`; `null` → refuse `DESIGN_PROTOTYPE_PATH_UNSAFE`.
  5. If `--storage-state` is given: `resolveInsideProject(projectRoot, storageState)`; stat ≤ 2 MiB; parse the JSON and require `cookies` or `origins`; on failure refuse `DESIGN_PROTOTYPE_PATH_UNSAFE` or `DESIGN_PROTOTYPE_STORAGE_STATE_INVALID`. Never log or copy its contents.
  6. For `kind: 'html'`: `servePrototype(source.bytes)`; on failure refuse; capture each viewport against `service.url`; write `index.html`; close in `finally`. `servePrototype` answers only `/` and `/index.html`, so this path is for **standalone HTML**; if the export references external assets, ask for a standalone export or use a local URL.
     For `kind: 'url'`: capture each viewport.
     For `kind: 'image'`: copy the image to `prototype.<ext>`; the single viewport is its dimensions.
  7. Capture the implementation at the same viewports when `--implementation` is given; `checkedUrl(options.implementation, projectRoot, null)` refuses an untrusted URL. Use the same blank/login guard.
  8. Diff each viewport; on refusal refuse the command with the code. A URL source's `meta.source.sha256` is `sha256Hex(html)` from the first capture.
  9. Write `meta.json`; print the success envelope.
- `design-prototype-command.ts`: follow `registerDesignFidelityCommand` — find the existing `design` parent, add `design.command('prototype')`, then `prototype.command('capture')` with the options and `addJsonOption`.
- `_register.ts`: import `registerDesignPrototypeCommand`, add `['design-prototype-command', registerDesignPrototypeCommand]` after `design-fidelity-command`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/unit/design/prototype-diff.test.ts tests/unit/cli/design-prototype-command.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/services/design/prototype/prototype-diff.ts src/services/design/prototype/prototype-run.ts src/cli/commands/design-prototype-command.ts src/cli/commands/_register.ts tests/unit/design/prototype-diff.test.ts tests/unit/cli/design-prototype-command.test.ts
git commit -m "feat(design): add prototype capture with viewport pixel evidence"
```

---

### Task 5: OpenDesign manifest, DESIGN.md and token parsing

**Files:**
- Create: `src/services/design/open-design/manifest.ts`
- Create: `src/services/design/open-design/design-md.ts`
- Create: `src/services/design/open-design/tokens.ts`
- Test: `tests/unit/design/open-design-manifest.test.ts`, `tests/unit/design/open-design-tokens.test.ts`

**Interfaces:**
- Consumes: `parseCss` from `../audit/css-blocks.js`; `buildVariableTable`, `resolveVariable` from `../audit/css-variables.js`.
- Produces:
  ```ts
  export type OpenDesignManifest = {
    schemaVersion: 'od-design-system-project/v1';
    id: string; name: string; category: string; description?: string;
    source: Record<string, unknown>;
    files: { design: 'DESIGN.md'; tokens: 'tokens.css'; designTokens?: string; tailwind?: string; components?: string };
    usage?: string; componentsManifest?: string;
    preview?: { dir: string; pages: { path: string; role?: string; title?: string }[] };
    sourceFiles?: Record<string, string>;
  };
  export function parseOpenDesignManifest(raw: string): { ok: true; manifest: OpenDesignManifest } | { ok: false; errors: string[] };
  export function extractDesignMd(markdown: string): { title: string | null; headings: string[]; summary: string | null };
  export const REQUIRED_TOKENS: readonly string[];
  export function readOpenDesignTokens(css: string): {
    tokens: Record<string, string>;
    unresolvedExpressions: string[];
    missingRequiredTokens: string[];
  };
  ```
- Manifest validation: `schemaVersion` exact, `id` `/^[a-z0-9-]+$/`, non-empty `name`/`category`, `files.design === 'DESIGN.md'`, `files.tokens === 'tokens.css'`; every declared path is relative, has no `..`/absolute/NUL/backslash escape, and is unique. Optional fields are validated only when present.
- Token parsing: `parseCss('tokens.css', css)` → `variables`; `buildVariableTable`; for each variable, resolve `var(--x)` recursively; a `color-mix()` or other unresolvable expression goes into `unresolvedExpressions` and keeps its raw value in `tokens`. `missingRequiredTokens` is the difference between `REQUIRED_TOKENS` and the resolved token keys.
- `REQUIRED_TOKENS` is a small list (not the full upstream schema): `--bg`, `--surface`, `--fg`, `--muted`, `--border`, `--accent`, `--accent-on`, `--success`, `--warn`, `--danger`, `--font-display`, `--font-body`, `--text-xs`…`--text-4xl`, `--space-1`…`--space-6`, `--radius-sm`, `--radius-md`.

- [ ] **Step 1: Write the failing tests**

`open-design-manifest.test.ts` (BDD triple, `['behavior', 'a11y']`):
```ts
it('accepts the canonical manifest shape', () => {
  // given: a manifest with the fixed design and tokens files
  // when: it is parsed
  // then: the id and files survive
  const result = parseOpenDesignManifest(JSON.stringify(validManifest()));
  expect(result.ok).toBe(true);
  if (result.ok) expect(result.manifest.files.tokens).toBe('tokens.css');
});

it('refuses an id that is not slug-shaped', () => {
  // given: an id with a slash
  // when: it is parsed
  // then: the errors name the id
  // ...
});

it('refuses a declared path that escapes the package', () => {
  // given: usage: '../outside.md'
  // when: it is parsed
  // then: the errors name the path
  // ...
});
```

`open-design-tokens.test.ts`:
```ts
it('resolves an alias to its referenced value', () => {
  // given: --fg-2: var(--fg)
  // when: the tokens are read
  // then: --fg-2 resolves to the --fg value
  const result = readOpenDesignTokens(':root { --fg: #111; --fg-2: var(--fg); }');
  expect(result.tokens['--fg-2']).toBe('#111');
});

it('keeps a color-mix expression unresolved', () => {
  // given: --accent-hover: color-mix(in oklab, var(--accent), black 8%)
  // when: the tokens are read
  // then: the expression is named and not treated as a resolved color
  // ...
});

it('reports a missing required token', () => {
  // given: a :root without --accent
  // when: the tokens are read
  // then: --accent is in missingRequiredTokens
  // ...
});
```
Also cover `extractDesignMd`: an H1 title, H2 headings, a blockquote summary.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/unit/design/open-design-manifest.test.ts tests/unit/design/open-design-tokens.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the three modules**

Use `JSON.parse` with a `Record<string, unknown>` narrowing. Keep path validation in one `isSafeRelativePath` helper. For tokens, use the existing CSS parser; a recursive `resolveValue(name, table, seen)` with a seen-set returns `{ ok: true; value }` or `{ ok: false; expression: string }`; cycles are an unresolved expression. `extractDesignMd` uses `/^#\s+(.+)$/m`, `/^##\s+(.+)$/gm`, and the first `^>\s+(.+)$` line as the summary.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/unit/design/open-design-manifest.test.ts tests/unit/design/open-design-tokens.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/services/design/open-design/manifest.ts src/services/design/open-design/design-md.ts src/services/design/open-design/tokens.ts tests/unit/design/open-design-manifest.test.ts tests/unit/design/open-design-tokens.test.ts
git commit -m "feat(design): parse OpenDesign design-system packages"
```

---

### Task 6: Package inspection and `design system inspect`

**Files:**
- Create: `src/services/design/open-design/inspect.ts`
- Create: `src/cli/commands/design-system-command.ts`
- Modify: `src/cli/commands/_register.ts`
- Test: `tests/unit/design/open-design-inspect.test.ts`, `tests/unit/cli/design-system-command.test.ts`
- Fixture: `tests/fixtures/design/open-design/minimal/` (`manifest.json`, `DESIGN.md`, `tokens.css`; synthesized, not copied upstream)

**Interfaces:**
- Consumes: `parseOpenDesignManifest`, `extractDesignMd`, `readOpenDesignTokens`.
- Produces:
  ```ts
  export type OpenDesignInspection = {
    schemaVersion: 1;
    id: string; name: string; category: string; description: string | null;
    source: Record<string, unknown>;
    tokens: Record<string, string>;
    unresolvedExpressions: string[];
    missingRequiredTokens: string[];
    sections: string[];
    files: Record<string, string>;
    provenance: { path: string; sha256: string; license: string | null };
  };
  export type OpenDesignInspectResult =
    | { ok: true; inspection: OpenDesignInspection }
    | { ok: false; code: string; message: string; actions: string[] };
  export function inspectOpenDesignPackage(input: { packageDir: string }): Promise<OpenDesignInspectResult>;
  export function runDesignSystemInspect(options: { project: string; path: string; json?: boolean }, io: ProgramIO): Promise<void>;
  export function registerDesignSystemCommand(program: Command, io: ProgramIO): void;
  ```
- `inspectOpenDesignPackage`: resolve `packageDir` with `stableRealPath`; require a directory; read `manifest.json` (≤ 1 MiB), parse; require the folder name to equal `manifest.id`; read `DESIGN.md` (≤ 1 MiB) and `tokens.css` (≤ 1 MiB); verify every declared file exists, is a regular file, and its realpath is inside the package dir; reject symlinks via `lstatSync().isSymbolicLink()`; hash the canonical trio for `provenance.sha256`; find `LICENSE`/`LICENSE.md`/`NOTICE` for `provenance.license`.
- `runDesignSystemInspect`: `ok('design.system.inspect', inspection)` / `fail(..., code, message, { packageDir }, actions)`, exit 2 on refusal.
- CLI: `peaks design system inspect --project <path> --path <package-dir> [--json]`; register after `design-prototype-command` in `_register.ts`.
- Codes: `DESIGN_SYSTEM_MANIFEST_INVALID`, `DESIGN_SYSTEM_FILE_MISSING`, `DESIGN_SYSTEM_PATH_UNSAFE`, `DESIGN_SYSTEM_TOO_LARGE`.

- [ ] **Step 1: Write the failing tests**

`open-design-inspect.test.ts` (BDD triple, `['behavior', 'integration', 'a11y']`):
```ts
it('inspects a valid package and reports its tokens and sections', async () => {
  // given: a synthesized package with manifest, DESIGN.md and tokens.css
  // when: the package is inspected
  // then: the id, tokens and H2 sections are returned
  const result = await inspectOpenDesignPackage({ packageDir: packageDir() });
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.inspection.id).toBe('minimal');
    expect(result.inspection.tokens['--accent']).toBe('#2f6feb');
    expect(result.inspection.sections).toContain('Visual Theme & Atmosphere');
  }
});

it('refuses a folder id that does not match the manifest id', () => { /* ... */ });
it('refuses a declared file that escapes the package', () => { /* ... */ });
it('refuses a missing tokens.css', () => { /* ... */ });
```
The fixture is a 20-line synthetic package; do not copy the upstream `default` package into `tests/`.

`design-system-command.test.ts` (BDD triple, `['render', 'behavior', 'a11y']`): register the design commands + `registerDesignSystemCommand`, assert `design system inspect` help contains `--path <package-dir>` and `--project <path>`, and the runner prints an advisory envelope for the fixture.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/unit/design/open-design-inspect.test.ts tests/unit/cli/design-system-command.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `inspect.ts`, `design-system-command.ts` and register**

Use `readFileSync` with stat caps; `stableRealPath`/`isInsidePath` for containment; `lstatSync` for symlinks. `design-system-command.ts` follows the same “find the existing `design` parent” pattern; add `['design-system-command', registerDesignSystemCommand]` after the prototype command in `_register.ts`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/unit/design/open-design-inspect.test.ts tests/unit/cli/design-system-command.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/services/design/open-design/inspect.ts src/cli/commands/design-system-command.ts src/cli/commands/_register.ts tests/unit/design/open-design-inspect.test.ts tests/unit/cli/design-system-command.test.ts tests/fixtures/design/open-design/minimal
git commit -m "feat(design): inspect OpenDesign design-system packages read-only"
```

---

### Task 7: Skill sections and reference

**Files:**
- Modify: `skills/peaks-design/SKILL.md`
- Modify: `skills/peaks-race-design/SKILL.md`
- Create: `skills/peaks-design/references/open-design-handoff.md`
- Test: `tests/unit/standards/doc-command-claims.test.ts`, `tests/unit/standards/plain-language-judgment.test.ts`

**Interfaces:**
- Consumes: the two commands from Tasks 4 and 6; `references/prototype-to-code.md`, `references/fidelity-diff.md`, `references/design-critique.md`.
- Produces: a person-facing flow that starts with the prototype link + local URL and ends with `peaks design check --gate`.

- [ ] **Step 1: Write the reference document**

`skills/peaks-design/references/open-design-handoff.md` must cover:
- When to use it: the person pastes a prototype link (public/OpenDesign/LAN/local) and a locally running front end, or an OpenDesign design-system folder.
- The exact command shapes:
  ```
  peaks design prototype capture --project . --prototype <url|file> [--implementation <url>] [--allow-private-host <host>] [--storage-state <file>] [--viewport 390x844,834x1112,1280x800] --json
  peaks design system inspect --project . --path <package-dir> --json
  ```
- Public link fallback: the LLM screenshots at 390/834/1280 (or uses OpenDesign export), then passes the local PNG; `prototype capture` never fetches public URLs in Phase 1.
- LAN: exact `--allow-private-host`; metadata/link-local never allowed.
- Auth: optional `--storage-state`; a headed login the person performs in the browser; the state is runtime-only and never logged.
- The snapshot layout and `meta.json` fields; the first-screen-only diff; dimension mismatch is a refusal.
- The design-system mapping: `styleBaseline: open-design/<slug>`; `tokens.css` → `design/tokens.json` four groups; `color-mix`/dark values stay in contract prose; user confirmation before writing; `.bak` first.
- Refusal codes and the rule “blocked is not a pass”.
- Gate discipline: `peaks design check --gate` remains authoritative; capture/diff/critique are advisory.

- [ ] **Step 2: Add the `peaks-design` section**

Add a section after “Prototype → code (direction + fidelity, not a refusal)”:
```
## OpenDesign prototype handoff (link + local app)
```
Summarize the flow in 8–12 bullets: the person speaks; the LLM runs `peaks design prototype capture`; public links are screenshotted first; LAN needs the exact host; login uses storage state; the design-system package is read with `peaks design system inspect`; the contract proposal is user-confirmed; implementation is dispatched to `peaks-rd`/`peaks-ui`; re-capture and critique; `peaks design check --gate` decides delivery.

- [ ] **Step 3: Add the `peaks-race-design` section**

Add a fast-lane section after “Restoring one page from a prototype”: the same commands, one page, in-window implementation, re-capture after each round; hand multi-route/shared-component work to `peaks-design`.

- [ ] **Step 4: Run the documentation tests**

Run: `npx vitest run tests/unit/standards/doc-command-claims.test.ts tests/unit/standards/plain-language-judgment.test.ts`
Expected: PASS. If the plain-language ratchet fails, rewrite the new judgment text in everyday language; do not raise the baseline (it is shrink-only).

- [ ] **Step 5: Commit**

```bash
git add skills/peaks-design/SKILL.md skills/peaks-race-design/SKILL.md skills/peaks-design/references/open-design-handoff.md
git commit -m "docs(skills): document the OpenDesign prototype handoff"
```

---

### Task 8: Baselines, full verification and manual acceptance

**Files:**
- Modify: `.peaks/lint/gate-baseline.json` (generated)
- Modify: `.peaks/lint/capability-usage-baseline.json` (generated, only if `--check` reports a change)
- Modify: `.peaks/lint/plain-language-baseline.json` (only if the ratchet requires; prefer rewording)

- [ ] **Step 1: Run the unit suite**

Run: `pnpm test:unit > .peaks/_runtime/prototype-unit.log 2>&1; echo "EXIT=$?"` (redirect, never pipe).
Expected: `EXIT=0`. If a timing/flake test fails, re-run that file alone and record it; do not call a flake a pass.

- [ ] **Step 2: Run the capability and doc gates**

Run:
```bash
node scripts/audit-capability-usage.mjs --check
npx vitest run tests/unit/standards/doc-command-claims.test.ts tests/unit/standards/plain-language-judgment.test.ts
```
Expected: exit 0. If `audit-capability-usage` reports `prototype`/`system` as unreferenced, add the missing `peaks design …` example to the skill (preferred) or update the baseline with `node scripts/audit-capability-usage.mjs --update` and record why.

- [ ] **Step 3: Regenerate the gate baseline and lint**

Run:
```bash
node .husky/peaks-gate-baseline.mjs
pnpm lint
pnpm build
```
Expected: exit 0. The new `src/**` files must have clean rows under the 300-line cap; the new tests under 500.

- [ ] **Step 3b: Check the coverage floor**

Run: `pnpm test:coverage:vitest > .peaks/_runtime/prototype-coverage.log 2>&1; echo "EXIT=$?"`.
Expected: `EXIT=0` and the reported lines percentage at or above `45.68` (`.peaks/lint/coverage-floor.json`). If the floor fails, add tests for the new branches; do not lower the floor.

- [ ] **Step 4: Manual acceptance with the real inputs**

- `peaks design system inspect --project . --path .peaks/_runtime/od-handoff-2026-12-10/open-design-handoff/design-system/default --json` → exit 0; the envelope names the `default` package, its tokens and its sections. (This is a real package, used read-only; it is not committed.)
- A local prototype (the synthesized fixture or the person's exported HTML/PNG) + a local dev URL: `peaks design prototype capture` writes the snapshot, the three viewport pairs and the diff reports.
- A public link: the LLM screenshots it at 390/834/1280 and passes the PNG; the command does not fetch it.
- A login-gated local page: without `--storage-state`, the capture is `blocked` with `DESIGN_PROTOTYPE_LOGIN_WALL`; with a state, the page is captured.
- When the person's real `2.png` design system and prototype arrive, repeat the two commands and compare the hotspot grid to the screenshot.

- [ ] **Step 5: Commit**

```bash
git add .peaks/lint/gate-baseline.json .peaks/lint/capability-usage-baseline.json .peaks/lint/plain-language-baseline.json
git commit -m "chore(design): refresh the gates for the prototype handoff"
```

---

## Self-Review

- **Spec coverage:** Source/capture/snapshot = Tasks 1–3; implementation capture + diff = Task 4; storage state/login = Tasks 2/4; LAN opt-in = Task 1; design-system inspect = Tasks 5–6; skill flow = Task 7; security/gates/acceptance = Task 8. Public direct fetch is explicitly Phase 2, as the spec says.
- **Step scan:** Every task starts with a failing test, a run, an implementation signature, a pass run and a commit. No step says “handle edge cases” without a named input.
- **Type consistency:** `PrototypeSourceOk`, `SnapshotPaths`, `PrototypeDiffResult`, `OpenDesignManifest` and `OpenDesignInspection` are defined once and referenced by name in later tasks.
- **Review Focus:** The five risk lines (LAN/metadata, login wall, path safety, dimension mismatch, new-command gates) each have a test in Tasks 1, 2, 3, 4 and 8.
- **Proportion:** The plan names interfaces and assertions; it does not transcribe the implementation bodies.
