# Doctor check catalog (peaks-doctor skill reference)

Slice L3.2 ships 69 doctor checks. The most user-relevant ones:

## L2 audit (slice #2)

- **`L2:audit:cli-backed`** — count of red lines whose catalog match has a real enforcer
- **`L2:audit:prose-only`** — count of red lines that need a future enforcer

## L3.2 (slice #9)

- **`L3:l3-orphan-sessions`** — directories in `.peaks/_runtime/` that fail `isValidSessionId`. Recover with `peaks workspace clean`.
- **`L3:l3-memory-health`** — `.peaks/memory/index.json` must be well-formed JSON with a `schema_version` field and an array `entries`. Recovers by re-running `peaks memory extract`.

## Build / workspace

- **`build:dist-version-matches-source`** — `dist/src/shared/version.js` matches the source `package.json` version
- **`build:workspace-layout-canonical`** — `.peaks/` follows the canonical `._archive` / `_runtime` / `_sub_agents` layout
- **`build:workspace-migrate-not-needed`** — when the layout is already canonical
- **`build:debt-summary`** — read-only debt budget read off the gate baseline artifact: file-size over-cap count and excess lines (enforced ceiling plus shadow remainder), tolerated ESLint findings/errors, the live gated count against its ceiling, and the top five over-cap paths. Reported as a warning at or under the published ceilings, and as an error only when the live gated count is above its ceiling. A number it cannot read is reported as `unmeasured`, never 0; it never runs a second lint and never refactors the accepted debt.

## Integration (third-party hooks)

- **`integration:gateguard-peaks-conflict`** — warns when `gateguard-fact-force` is installed without a `.peaks/**` skip pattern (the 3rd-party hook would block all peaks-qa .peaks/ artifact writes)
- **`integration:ecc-hooks-schema-drift`** — warns (cosmetic, never fails the run) when the 3rd-party ECC plugin's `hooks/hooks.json` carries keys Claude Code ignores (`$schema` at the root; `description` + `id` per matcher group), which is what prints `ecc: hooks.json: unknown keys ... ignored` at startup

## Skills

- **`skill:<required-skill>`** — each required skill (peaks-ide, peaks-prd, peaks-rd, peaks-qa, peaks-sc, peaks-code, peaks-sop, peaks-txt, peaks-ui, peaks-doctor) must be installed in the bundled skills dir

## Doctor self

- **`doctor-self:check-id-pattern`** — all check IDs match the `doctor-report.schema.json` regex pattern (prevents typos like `L3:l3-orphan-sesions`)
