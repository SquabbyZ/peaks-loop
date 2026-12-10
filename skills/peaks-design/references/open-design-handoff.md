# OpenDesign prototype handoff (link + local app)

Use this when the person has a prototype (an OpenDesign share link, a local/loopback preview,
an exported HTML/PNG, or an OpenDesign design-system folder) and a locally running front end,
and wants the page implemented or brought back to the prototype.

The person speaks or picks. The LLM runs every command. The person never types `peaks …`, `od …`,
or hand-authors JSON.

## The flow

1. **Get the prototype into a local, reproducible form.**
   - A **local HTML/PNG** inside the project: pass it directly with `--prototype <file>`.
   - A **loopback URL** (`localhost` / `127.0.0.1`): pass it directly.
   - A **LAN/private URL** (for example `http://192.168.1.10:3000`): pass the exact host with
     `--allow-private-host <host>`. Without that flag the command refuses; metadata/link-local
     addresses are refused even with the flag.
   - A **public HTTPS link**: Phase 1 does not fetch it. Open it in the browser at 390x844,
     834x1112 and 1280x800, save the three PNGs (or use OpenDesign's export), and pass the PNGs
     as local files. This keeps the SSRF surface in the person's own browser session.
2. **Capture the prototype and the local app at the same viewports.**
   ```
   peaks design prototype capture --project . \
     --prototype <url|file> --implementation http://localhost:<port> \
     [--allow-private-host <host>] [--storage-state <file>] --json
   ```
   The command writes `index.html` (or the image), per-viewport screenshots, `meta.json`, the
   implementation screenshots, and a first-screen diff report under
   `.peaks/_runtime/<sessionId>/design/prototypes/<slug>/`.
3. **If the page is behind a login**, obtain a Playwright storage state with a headed browser
   login the person performs in the browser, store it under the runtime directory, and pass
   `--storage-state <file>`. The state is a secret: never log it, never put it in `meta.json`,
   never commit it. Without a state, a login wall is `blocked`, not a screenshot to score.
4. **If the person has an OpenDesign design-system folder**, read it read-only:
   ```
   peaks design system inspect --project . --path <package-dir> --json
   ```
   The envelope carries the id/name/category, parsed `tokens.css` values, missing required
   tokens, `DESIGN.md` H2 sections, provenance and license. Nothing is written.
5. **Propose the contract change to the person.** Map the tokens to the project's
   `design/tokens.json` four groups (`color`, `space`, `font`, `radius`). Keep `color-mix()`
   expressions and dark-theme values in the contract prose, not the DTCG file. Record
   `styleBaseline: open-design/<slug>` in `design/contract.md` and the package path, sha256 and
   license in the provenance. Show the diff; after the person confirms, edit the contract and
   copy the old files to `.bak` first. Never silently overwrite an existing contract.
6. **Implement.** In the governance lane, dispatch `peaks-rd` for `src/**`/`tests/**` and
   `peaks-ui` for the visual artifact. This window does not edit `src/**`.
7. **Re-capture and judge.** Run the same capture, read the mismatch % and the hottest grid
   cells back to the person, then run `peaks design critique` with the prototype screenshot as
   `--design`. Fix the hotspots by cause (spacing, type, colour, asset), not by eye.
8. **Delivery still belongs to the gate.** `peaks design check --gate` is the only design gate.
   Capture, diff and critique are advisory evidence; a `blocked` capture is not a pass.

## Catalog and picker (optional)

When the person has not named a system or a template, run the catalog; never ask for a slug, an
id or a filesystem path.

- `peaks design system catalog --dir <local> [--source local|github|auto]` — scan the local
  `design-systems/*/manifest.json` first; when it is absent or empty, list the official
  `nexu-io/open-design` repository via the GitHub API. Each entry carries
  `id/name/category/description/path/source`.
- `peaks design system fetch --slug <slug> [--dir <local>]` — local-first; when absent, fetch
  `manifest.json`, `DESIGN.md` and `tokens.css` from the fixed official repo into the runtime;
  validate the manifest; record sha256/source/license.
- `peaks design template catalog` / `fetch --slug` — the same local-first/GitHub-fallback path; a
  default template fetch takes `SKILL.md` and `references/`; assets are opt-in (`--with-assets`)
  and capped.
- Show 3–5 candidates in everyday language (name, category, one line, why it suits the page); the
  person picks; "你帮我选" gets one recommendation with a reason, then a confirmation.
- The GitHub directory listing uses the unauthenticated API (about 60 requests/hour). A rate limit
  is `blocked` with a next action (provide a local clone/dir, or fetch a known slug); never a
  fabricated catalog. A raw `fetch --slug` is not subject to that listing limit.
- Runtime cache only; no repository writes; the package/template is read-only.

## Snapshot layout

```
.peaks/_runtime/<sessionId>/design/prototypes/<slug>/
  index.html                 # a local HTML source (standalone HTML; assets are not served)
  prototype.png              # an image source
  meta.json                  # source, sha256, final URL, title, capturedAt, viewports, implementation
  screenshots/<WxH>.png      # prototype viewports
  implementation/<WxH>.png   # local app viewports
  diff/<WxH>/diff.png       # pixel diff
  diff/<WxH>/report.md|html|json  # mismatch %, hotspot grid, top regions
```

`meta.source.sha256` is the file hash for an image source, and the captured-DOM hash for an
HTML/URL source. The snapshot is runtime-only. Do not commit it. `--out` is an opt-in for a
synthetic/redacted copy; the person confirms it first.

## Refusal codes (blocked is not a pass)

| code | meaning |
|---|---|
| `DESIGN_PROTOTYPE_URL_PUBLIC_DEFERRED` | a public HTTPS link in Phase 1: screenshot it locally and pass the PNG |
| `DESIGN_PROTOTYPE_URL_PRIVATE` | a LAN/private host without `--allow-private-host` |
| `DESIGN_PROTOTYPE_URL_UNSAFE` | credentials, non-http(s), metadata/link-local/reserved address |
| `DESIGN_PROTOTYPE_PATH_UNSAFE` | a file or `--out` escapes the project |
| `DESIGN_PROTOTYPE_TOO_LARGE` | HTML > 5 MiB or image > 2 MiB |
| `DESIGN_PROTOTYPE_UNSUPPORTED` | not HTML/PNG/JPEG/WebP |
| `DESIGN_PROTOTYPE_BLANK` | the page rendered no visible text |
| `DESIGN_PROTOTYPE_LOGIN_WALL` | a password field with a short body, or a login path; no storage state |
| `DESIGN_PROTOTYPE_CAPTURE_FAILED` | browser launch/navigation failed; install Chromium or fix the URL |
| `DESIGN_DIFF_DIMENSIONS` | prototype and implementation screenshots differ in size; re-capture at one viewport |
| `DESIGN_SYSTEM_*` | the package manifest/file/path/size is invalid |

## What not to do

- Do not run `od`, install the OpenDesign MCP/plugin/skill, or change agent settings.
- Do not fetch a public prototype URL in Phase 1; use the browser screenshot fallback.
- Do not compare full pages: capture is viewport-sized; for a tall page use section crops with
  `peaks design diff`.
- Do not put the storage state into a report, a commit, or a message.
- Do not read a blocked capture or a missing design system as a pass.
- Do not vendor the OpenDesign package or copy its `DESIGN.md` wholesale into the contract.
