---
name: home-rooted-global-state-path-check-must-bound-the-home-segment-to-one-path-component
description: Home-rooted global-state path check must bound the home segment to one path component
metadata:
  type: rule
  sourceArtifact: .peaks/_runtime/2026-12-29-session-518718/txt/handoff.md
---

The `peaks-current-directory-scope` hook's `is_global_path` classifies only home-rooted `.claude` / `.peaks` paths whose parent is exactly ONE home segment (`~/.claude`, `~/.peaks`, `$HOME/...`, `${HOME}/...`, `/Users/<single-segment>/.claude|.peaks`, `/home/<single-segment>/...`, and the Windows `C:/Users/<single-segment>/...` / `C:\Users\<single-segment>\...` forms). Shell `case` globs cannot express this because `*` spans `/` — a project-local absolute path like `/Users/alice/work/repo/.peaks/x` matched `/Users/*/.peaks/*` and was wrongly refused (exit 2 with `PEAKS_CURRENT_DIRECTORY_SCOPE`). Use anchored Bash ERE regexes (`^/(home|Users)/[^/\\]+/\.(claude|peaks)(/.*)?$` and a Windows form with `[\\/]+` to accept JSON-escaped doubled backslashes), keeping Bash 3.2 compatibility; tests live in `tests/unit/hooks/feedback-promoted-pretool-hooks.test.ts`.
