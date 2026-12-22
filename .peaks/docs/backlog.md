# peaks-loop Backlog (active index)

> Updated 2026-12-22. The historical backlog (8710 lines, sections §0–§23) was split into
> per-section archive files beside this index so a new entry starts in a readable file.
> The archive content is preserved in the `backlog-archive-*.md` files;
> the conversation/issue history that produced it lives there, not here.

## How to use this file

- Add NEW open items under **Open items** below, with a date, the measured evidence and
  the owner/next action. Keep one item per bullet.
- When an item is fixed, move its summary to the archive section for that period and
  shrink the ratchet/baseline it paid down. Do not rewrite the historical evidence.
- A debt number is owned by its baseline file; this index points at it and never copies a
  number that can drift. Read the baseline for the current value.

## Open items

- **Command surface triage** — 134 unreferenced registered commands remain after the
  2026-12-22 cleanup (terminal wired, legacy/placeholder and v2.15 review CLIs removed).
  Categories and evidence live in `docs/capability-triage.md`; decide the remaining
  pending/internal families there rather than re-listing them here.
- **Quality debt baselines (shrink-only)** — ESLint tolerated findings, silent-warning
  catch ceilings and comment-hygiene rows are tracked in `.peaks/lint/gate-baseline.json`.
  Clear file-by-file and shrink the ceiling; never raise it.
- **BDD test-style debt** — 614 files / 4787 violating calls recorded in
  `.peaks/lint/bdd-test-style-baseline.json` (shrink-only). New or edited tests must
  conform; legacy suites pay down one file at a time.
- **Coverage floor** — line floor over `src/**` in `.peaks/lint/coverage-floor.json`
  (read the artifact for the current value, population size and measurement date; the
  2026-12-22 raises replaced the stale 45.68% seed with measured full-suite results over
  2323 rows). Raise only from a measured report (`--raise`). Waves 1–23 (2026-12-22/23:
  688 new test files / 8845 new cases across parsers, renderers, CLI commands, services
  and shared helpers; 1862 files / 20995 tests passing) measured **94.89% lines / 94.10%
  statements / 90.41% branches / 95.74% functions**; the line floor was raised to 94.39%
  and the target set by the person (all four metrics at 90%+) is met. Branches have the
  thinnest margin (0.41 pp) and remain the first backlog target for future coverage work.
- **Test duration / load-sensitive suites** — ceiling in
  `.peaks/lint/test-duration-ceiling.json`; CLI subprocess suites carry explicit
  120–240s timeouts so a loaded host does not turn a real pass into a 30s timeout.
- **CI runner capacity (external)** — a GitHub-hosted macOS runner can be cancelled
  before acquisition; rerun the failed job; all other CI jobs are independent gates.

## Archive index

| Section | File |
| --- | --- |
| Preamble / revision history | [backlog-archive-00-preamble.md](backlog-archive-00-preamble.md) |
| 0. The shape (why these exist) | [backlog-archive-01.md](backlog-archive-01.md) |
| 1. Needs a decision, not an implementation | [backlog-archive-02.md](backlog-archive-02.md) |
| 2. Real defects, verified — one now fixed, the rest not | [backlog-archive-03.md](backlog-archive-03.md) |
| 3. File-size debt (**ACCEPTED 2026-10-19 — tracked, not paid down**) | [backlog-archive-04.md](backlog-archive-04.md) |
| 4. Smaller, recorded | [backlog-archive-05.md](backlog-archive-05.md) |
| 5. Method notes (carried forward, not defects) | [backlog-archive-06.md](backlog-archive-06.md) |
| 6. 开放项:`unidentified reformatter`（2026-09-19，四次） | [backlog-archive-07.md](backlog-archive-07.md) |
| 2.19 Gate H is satisfiable by an enforcement stub that enforces nothing (found 2026-10-01) | [backlog-archive-08.md](backlog-archive-08.md) |
| 2.20 `repo-citation-integrity` strips `:NN`, so a line-anchored citation can be wrong and green (found 2026-10-01, C wave 5) | [backlog-archive-09.md](backlog-archive-09.md) |
| 7. Drained from the 2026-10-10 session handoff (2026-10-12) | [backlog-archive-10.md](backlog-archive-10.md) |
| 8. Two hooks that refuse work they were not written to refuse (found 2026-10-13) | [backlog-archive-11.md](backlog-archive-11.md) |
| 9. Drained from the 2026-10-12 session — race gate-2, the ESM sweep, the artifact contract (2026-10-13) | [backlog-archive-12.md](backlog-archive-12.md) |
| 10. Drained from the 2026-10-15 session — a host that cannot loop back, three escapes closed, and four gate frictions one small slice walked into (2026-10-15) | [backlog-archive-13.md](backlog-archive-13.md) |
| 11. Drained from the 2026-10-15 session, second slice — a 1,593-line deletion that the *process* fought harder than the code (2026-10-15) | [backlog-archive-14.md](backlog-archive-14.md) |
| 12. Drained from the 2026-10-15 session, third slice — the stub was the honest one, and this session's real defect is a counting one (2026-10-15) | [backlog-archive-15.md](backlog-archive-15.md) |
| 13. Drained from the 2026-10-15/16 session, the last three slices — and the one finding that outranks them (2026-10-16) | [backlog-archive-16.md](backlog-archive-16.md) |
| 14. The A–F sweep (2026-10-16/17) — six slices, and the one thing they all had in common | [backlog-archive-17.md](backlog-archive-17.md) |
| 15. The ③/④ governance closure (2026-10-17) — the loosening, kept and bounded | [backlog-archive-18.md](backlog-archive-18.md) |
| 16. The 2026-10-18 evaluation follow-up — a shrink-only ratchet, a derived gate builder, and two expired soft gates | [backlog-archive-19.md](backlog-archive-19.md) |
| Decision record — 2026-10-19 (user rulings + technical dispositions) | [backlog-archive-20.md](backlog-archive-20.md) |
| 17. The Step 0.8 Job-shape gate (2026-10-19) | [backlog-archive-21.md](backlog-archive-21.md) |
| ��20 �� D6.e �� deferral �� production �������루2026-10-21 ʵ�⣩ | [backlog-archive-22.md](backlog-archive-22.md) |
| 18. The race batch mode (2026-10-21/22) — three findings from the 4.1.13/4.1.14/4.1.15 releases | [backlog-archive-23.md](backlog-archive-23.md) |
| 19. The §18.1 slice (2026-10-22) — what the repair left open | [backlog-archive-24.md](backlog-archive-24.md) |
| 21. The 2026-10-23 session — a downstream machine's stale skill, and five smaller holes the same session found (2026-10-23) | [backlog-archive-25.md](backlog-archive-25.md) |
| 22. The 2026-10-26/28 observability session — the measurement layer shipped, the evolution layer did not (2026-10-28) | [backlog-archive-26.md](backlog-archive-26.md) |
| 23. Twelve gate defects found while implementing §22.1 / §22.3 / §22.4 / §22.10 (2026-10-28) | [backlog-archive-27.md](backlog-archive-27.md) |

## Archive policy

The archive files are read-only history. A citation such as `backlog.md §9.48` refers
to the matching heading in the archive file named in the table above. Do not edit an
archive file to change a verdict; add a new dated item in this index instead.
