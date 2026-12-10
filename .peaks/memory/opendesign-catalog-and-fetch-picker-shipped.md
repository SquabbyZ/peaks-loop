---
name: opendesign-catalog-and-fetch-picker-shipped
description: OpenDesign catalog and fetch picker — shipped
metadata:
  type: project
  sourceArtifact: .peaks/_runtime/2026-12-10-session-b23b7e/txt/handoff-rid-od-catalog.md
---

`peaks design system catalog/fetch` and `design template catalog/fetch` shipped with local-first scanning and a fixed-repository GitHub fallback. The official template directory is `design-templates/`, not `templates/`; the session-runtime cache may keep the internal `templates/` layout. The person sees 3–5 plain-language candidates and picks; the LLM never asks for a slug, an id or a path. GitHub directory listing is rate-limited (blocked with a local-clone next action); raw slug fetch is fixed-host and size-capped. No `od` install. QA passed; commit `832a78b0`. Stage new files before running the gate baseline so `git ls-files` sees them (the previous slice's post-commit trap).
