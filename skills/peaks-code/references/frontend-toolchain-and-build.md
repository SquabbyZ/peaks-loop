# Frontend toolchain, build and supply chain (W1, W2, W5, W8)

Reference only: read when a frontend slice chooses a package manager, configures Vite, sets
up lint/format hooks, or changes dependencies. Project stack and gates stay authoritative.

## Package managers and lockfiles (W1)

- **Model:** npm / yarn classic flatten `node_modules` by hoisting, which allows ghost
  imports (importing an undeclared package works until an upgrade breaks it). yarn 4 PnP uses
  a `.pnp.cjs` table and zip cache (best isolation, worst tool compatibility; no
  `node_modules`, harder to debug). pnpm uses a content-addressed global store plus symlinks
  and a strict `node_modules`; a ghost import fails immediately with
  `ERR_MODULE_NOT_FOUND`. A real monorepo moved from pnpm to npm grew from 800 MB to 6.8 GB.
- **Selection rule:** new projects, monorepos and strong engineering setups use pnpm; yarn 4
  PnP only for teams that can absorb compatibility work; older compatibility-sensitive
  projects stay on npm 10 with strict `npm ci`; never start new work on yarn 1.
- **Lockfile rules:** commit it; CI installs with the frozen command (`npm ci`,
  `yarn install --frozen-lockfile`, yarn 4 `--immutable`, `pnpm install --frozen-lockfile`);
  one package manager per repository, never mixed. To resolve a lock conflict, delete the
  lock and reinstall, then commit the new lock (pnpm can use `--merge-lock-file`).
- **Workspaces:** root `pnpm-workspace.yaml`; internal references use `workspace:*` (which
  `pnpm pack` rewrites to the real version; `workspace:^` / `workspace:~` are the range
  variants). pnpm 9.5+ `catalog:` keeps one shared dependency version in one place.
- **peerDependencies:** npm 7+ installs missing peers automatically; yarn 4 and pnpm warn
  instead. `auto-install-peers=true` is recommended; `strict-peer-dependencies` follows
  team maturity.
- **Install scripts are an attack surface:** npm runs all scripts (may use
  `ignore-scripts`); yarn 4 has `enableScripts: false`; pnpm 9 requires approval —
  `pnpm.onlyBuiltDependencies` is an explicit allowlist (esbuild, sharp, …). CI may use
  `pnpm install --frozen-lockfile --ignore-scripts`, but an allowlist is safer.
- **Audit:** `audit --production` checks runtime dependencies; a high advisory on an
  indirect dev dependency is not automatically a production problem — check whether it is
  on a runtime path before panicking.

## Vite engineering (W2)

- **Two chains:** dev = esbuild dependency pre-bundling plus native ESM without bundling;
  build = Rollup + esbuild transform + Terser + tree-shaking. "Works in dev, breaks in
  prod" usually comes from this difference.
- **Usual mismatch sources:** CommonJS dependencies (fix `optimizeDeps.include` and
  `build.commonjsOptions.include`); dynamic import with a variable path (switch to
  `import.meta.glob`); env replacement timing (dev runtime vs build time); `base` path
  (sub-path deployments need `base`, otherwise assets 404).
- **Config couplings:** `resolve.alias` must match tsconfig `paths` (TS only checks types;
  the runtime bundler maps names); `server.proxy` needs `changeOrigin: true`, `rewrite` and
  `configure` when cookie domain matters; `define` values must be `JSON.stringify(...)`.
- **Environment variables:** load order `.env` → `.env.local` → `.env.[mode]` →
  `.env.[mode].local`; `.local` files are gitignored; only `VITE_`-prefixed values reach the
  client; never put secrets in `VITE_`. `loadEnv(mode, cwd, '')` loads all prefixes;
  `--mode staging` gives a second environment.
- **Assets and CSS:** `.module.css` gives CSS Modules (`localsConvention: 'camelCaseOnly'`);
  `?inline`, `?url`, `?worker` imports; `assetsInlineLimit` defaults to 4 KB; `public/`
  files get no hash (only favicon/robots); business images import through the bundler for
  hashed filenames; `vite-plugin-svgr` turns SVGs into components.
- **Code splitting:** the default vendor chunk can reach 1–2 MB; use `manualChunks` by large
  dependency (react, antd, echarts) or business area; 100–300 KB per chunk; do not split
  too finely; look at `rollup-plugin-visualizer` before deciding.
- **Production build:** `sourcemap: 'hidden'` (generated, not referenced; upload to Sentry);
  hashed filenames for long CDN cache; `minify: 'terser'` (about 5–10% smaller than esbuild);
  `drop_console` / `drop_debugger` where the policy allows; CDN externals are risky if the
  CDN is unreliable in the target market.
- **Dev-works / prod-white-screen checklist:** console and network → source map → CommonJS
  dependency → dynamic import to glob → `VITE_` prefix → `base` → compare
  `vite build --mode development`.

## Code quality toolchain (W5)

- **Division:** ESLint checks quality, Prettier formats, Husky owns git hooks, lint-staged
  checks only staged files, commitlint checks commit messages.
- **Do not plug Prettier into ESLint as a plugin:** use `eslint-config-prettier` to turn off
  conflicting rules; run ESLint and Prettier separately, joined by lint-staged.
- **Flat Config pitfalls:** `ignores` must be the first separate config object; there is no
  `root` field; `prettierConfig` goes last. Enable type-aware rules with
  `languageOptions.parserOptions.project`. Useful rules: `no-console` (allow warn/error),
  `no-debugger` error, `import/order`, `consistent-type-imports`.
- **Prettier baseline:** single quotes, no semicolons, trailing commas all, print width 100,
  2 spaces, `endOfLine: 'lf'` (Windows CRLF trap); add `.prettierignore`.
- **Husky v9 + lint-staged:** `pnpm exec husky init` creates `.husky/pre-commit`; the file
  needs no shebang. lint-staged runs `eslint --fix --max-warnings 0` and `prettier --write`
  on staged files and re-adds them; a full check runs in CI.
- **commitlint:** `@commitlint/config-conventional`, types feat/fix/docs/style/refactor/perf/
  test/chore/revert/ci/build, subject max 100, subject-case disabled;
  `.husky/commit-msg` runs `commitlint --edit $1`.
- **Performance numbers (1500-file project):** no cache + type rules 95 s; cache 18 s; no
  type rules 35 s; no type rules + cache 8 s; lint-staged on 10 changed files 2 s. Use
  `--cache --cache-location node_modules/.cache/eslint/`, scope to `eslint src/`, and turn
  type-aware rules on in CI only (`CI === 'true'`).
- **IDE alignment:** commit `.editorconfig` and `.vscode/settings.json` +
  `extensions.json` so a fresh clone formats the same way. CI runs `eslint . --cache
  --max-warnings 0`, `prettier . --check`, `tsc --noEmit` in parallel. Emergency local
  `--no-verify` is allowed for a human; CI has no escape hatch.

## Dependency governance and supply chain security (W8)

- **Scale:** a typical Next.js 14 `node_modules` is 512 MB with 1,847 `package.json` files
  while direct dependencies are only 30–50 — every install trusts 1,800 accounts.
- **Version policy:** `~` patch, `^` minor, `^0.x` special; business libraries use `^`;
  security-sensitive libraries (crypto, auth) are pinned exactly; internal packages use
  `workspace:*`; never `*` or `latest`.
- **Automated updates:** Renovate is the most flexible (schedule weekday 03:00,
  `prConcurrentLimit: 5`, patch auto-merge, minor grouped for Monday review, major manual,
  framework packages (react/next/vue) never auto-merged, vulnerability fixes immediate,
  weekend lock maintenance); Dependabot is enough for small repos; Snyk for commercial
  scanning.
- **Audit triage:** `pnpm audit --audit-level high` in CI weekly and on dependency PRs;
  separate runtime direct dependencies (must fix), dev dependencies (can they be exploited?)
  and non-runtime indirect dependencies (attack surface).
- **Attack patterns to know:** maintainer compromise (colors/faker 2022, event-stream 2018),
  typo-squatting (`lodahs`), postinstall scripts (`curl | sh`), dependency confusion (a
  company `@scope` package fetched from the public registry at a higher version).
- **Baseline defences:** block install scripts in CI (`ignore-scripts=true` or
  `NPM_CONFIG_IGNORE_SCRIPTS=true`) with a `pnpm.onlyBuiltDependencies` allowlist for native
  modules; `.npmrc` maps `@scope:registry` to the internal registry; `pnpm.overrides` pins a
  vulnerable transitive dependency; Socket.dev/Snyk PR checks; lockfile changes are always
  reviewed; publish with OIDC + `--provenance`.
- **Licence and SBOM:** allow MIT/ISC/BSD/Apache; MPL/LGPL with care; GPL/AGPL usually not for
  commercial products. `license-checker-rseidelsohn --onlyAllow 'MIT;ISC;Apache-2.0'` as a CI
  gate. CycloneDX (`@cyclonedx/cyclonedx-npm`) writes an SBOM artifact with 365-day
  retention for compliance.
- **Incident SOP:** stop CI/deploy → make the internal registry read-only → locate the
  polluted version by git log → revert the lock or add an override → clear
  `node_modules`, pnpm store and caches → everyone reinstalls with frozen lock → inspect
  logs/processes/artifacts → post-mortem and update defences.

## Checklist

- Lockfile committed; CI uses the frozen install command; one package manager only.
- Secrets never use the public client env prefix.
- ESLint/Prettier/Husky/commitlint configured with CI fallback; type-aware lint only in CI.
- Install scripts blocked or allowlisted; scoped registry; licence allowlist; SBOM artifact.
- `sourcemap: 'hidden'` plus upload-then-delete; `base` and alias paths match tsconfig.
- Bundle analysis precedes chunking; each chunk 100–300 KB; no accidental full-library import.

## Anti-patterns

- Deleting or skipping the lockfile update to "make CI pass".
- `eslint-plugin-prettier` running in the same pass as lint rules.
- Putting API secrets in `VITE_` variables.
- Hoping pnpm/yarn strictness away with `shamefully-hoist`.
- Merging dependency updates without reading the lockfile diff.

## Sources

Maintainer's collected articles (2026-12-16): 前端工程化 W1 包管理器深度对比, W2 Vite 工程化完整指南,
W5 代码质量工具链全套落地, W8 前端依赖治理与供应链安全.
