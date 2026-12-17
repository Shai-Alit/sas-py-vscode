# Status

**Phase 5 (Hardening & first release) is complete.** `v0.1.1` is the first
published release — VS Marketplace, Open VSX, and GitHub Releases. All Phase 5
slices (5a, 5b, 5c-i–5c-iv, 5d-i–5d-iv) are merged; Viya 3.5 support was dropped
along the way ([ADR-0022](docs/adr/0022-drop-viya-35-support.md)).

**Phase 6 (SAS Content explorer) is fully complete and merged — 6a–6e all landed.** A SAS Content tree (My Favorites / My Folder / SAS Content / Recycle Bin) with open/save via a `sasContent:` `FileSystemProvider`, create/rename/move/delete, drag-and-drop, favourites, a recycle bin, and right-click Cut/Paste as a permanent move alternative ([ADR-0030](docs/adr/0030-delete-recycles-content-items.md), [ADR-0031](docs/adr/0031-content-folder-resource-uri.md), [ADR-0032](docs/adr/0032-content-cut-paste.md)). Final merge: 6e as [PR #162](https://github.com/Shai-Alit/sas-py-vscode/pull/162), squash `a74f756`. `npm run verify` green throughout (1580 unit; coverage 95.57/95.51/95.26/95.57). **The Phase 6→7/8 between-phase housekeeping (`HOUSEKEEPING.md`) ran and closed 2026-09-11** — its only open item, the top-level-folder permanent-delete confirmation, closed as a documented, deferred known gap (a Viya deployment-level install-time configuration, not something this codebase or account permissions control) — see `phase-6.md`'s Runbook and `manual-test-pass.md`'s §15 for the full account. The full slice-by-slice narrative that used to live here has moved to `docs/status-archive.md`, per this file's own archival rule — a move that should have happened at the Phase 6→7/8 checkpoint itself but was missed then; caught and fixed at the Phase 8→9 checkpoint instead.

**Phase 7 (Libraries and data viewer) is fully complete — 7a–7d all merged 2026-09-11.** `src/data/` (library/table tree, ADR-0027), the React + ag-grid-community data viewer webview with sort/filter/CSV export (ADR-0028/ADR-0029), the table properties panel, and Python↔SAS-library data exchange via `SAS.sd2df`/`df2sd`/`submit` (7d, no upstream equivalent) are all live. Findings 7.1–7.20 and every phase-specific ADR are in [`docs/phases/phase-7.md`](docs/phases/phase-7.md), which has the full slice-by-slice account. Final merge: 7d as [PR #163](https://github.com/Shai-Alit/sas-py-vscode/pull/163), squash `7b32db0`. `npm run verify` green throughout (1574 unit tests; coverage 95.62%/95.54%/95.38%/95.62% lines/branches/functions/statements). **The Phase 7→8 between-phase housekeeping (`HOUSEKEEPING.md`) ran and closed 2026-09-11** — see the "Phase 7→8 housekeeping" section below for what it found and fixed. The full slice-by-slice narrative that used to live here has moved to [`docs/status-archive.md`](docs/status-archive.md), per this file's own archival rule.

**Phase 8 (CAS and SWAT) is fully complete — 8a–8c all merged 2026-09-14.** A read-only CAS tree (servers, global caslibs, tables, and — once loaded — columns, no compute session needed — [ADR-0033](docs/adr/0033-cas-adapter-shape.md)); `pythonOnViya.insertCasConnectionSnippet` delivers a fresh CAS token via the same never-logged fileref-upload path Python source itself uses, never via inline submitted code (Finding 8.6); and CAS tables open in the same paged, sortable, filterable data-viewer panel Phase 7 built, generalized behind a `TableSource` interface rather than forked or forced through `LibraryAdapter`'s own view machinery ([ADR-0034](docs/adr/0034-table-source-abstraction.md)). Final merge: 8c as [PR #171](https://github.com/Shai-Alit/sas-py-vscode/pull/171), squash `bb80b92`. `npm run coverage` green throughout (1703 unit; coverage 95.92/95.46/95.75/95.92). **The Phase 8→9 between-phase housekeeping (`HOUSEKEEPING.md`) ran and closed 2026-09-14** — see the "Phase 8→9 housekeeping" section below for what it found and fixed. **Three post-merge fixes then landed as [PR #173](https://github.com/Shai-Alit/sas-py-vscode/pull/173), squash `c2478bb`, merged 2026-09-14** — a `dataTable`-relation redirect (Finding 8.14), a CAS filter's error message surfacing an opaque code instead of CAS's own actionable sentence (Finding 8.15), and a tree-icon-refresh fix that live re-confirmation found still did not work, deferred at the time as a known gap — see `phase-8.md`'s "Post-merge fixes, 2026-09-14" Runbook entry for the full account. **That icon gap is now closed (2026-09-15).** `onDidChangeTreeData` resolves a fired element by object identity, never by `TreeItem.id`, so PR #173's state-updated *copy* was discarded silently; `src/cas/casTree.ts` now fires the identical element and overlays the loaded state in `getTreeItem`. Live-confirmed by Sean against a `.vsix` built from the fix, manual-test item 8.28 ticked — see `phase-8.md`'s "Icon-flip gap: root cause found, 2026-09-15" Runbook entry. The full slice-by-slice narrative that used to live here has moved to `docs/status-archive.md`, per this file's own archival rule.

**Phase 9 (Notebooks) is fully complete — 9a–9d all merged or decided,
2026-09-14/15.** ipynb-native execution (no `ms-toolsai.jupyter` dependency)
against the notebook's own compute session
([ADR-0024](docs/adr/0024-notebooks-are-ipynb-native.md)/[ADR-0035](docs/adr/0035-notebook-gets-its-own-compute-session.md)),
cell output rendered via VS Code's own built-in `notebook-renderers`
extension with `text/html` sanitized before it ever reaches that renderer
([ADR-0036](docs/adr/0036-notebook-html-output-is-sanitized.md)), and
Problems-panel diagnostics for a raised cell via this module's own
`DiagnosticCollection`. Final merges: 9a
[PR #172](https://github.com/Shai-Alit/sas-py-vscode/pull/172) squash
`6884e49`; 9b [PR #176](https://github.com/Shai-Alit/sas-py-vscode/pull/176)
squash `9eca850`; 9c [PR #177](https://github.com/Shai-Alit/sas-py-vscode/pull/177)
squash `fa7222f`, merged 2026-09-15 — 9c's own PR review found four
sanitizer bypasses, all fixed and folded in before push. **9d (export)
scoped 2026-09-15 and decided: dropped outright, no code written** — a
`.ipynb` this extension writes is already exportable/convertible by any
ipynb-aware tool with zero help from this extension, and VS Code core
already covers per-output copy/save natively, so there was nothing left to
build (full reasoning in `phase-9.md`'s 9d Runbook entry). `npm run verify`
green throughout (1753 unit tests; coverage 96.04/95.51/95.9/96.04);
`npm run test:integration` green (433 passing). **The Phase 9→10
between-phase housekeeping (`HOUSEKEEPING.md`) ran and closed 2026-09-15** —
see the "Phase 9→10 housekeeping" section below for what it found. The full
slice-by-slice narrative that used to live here has moved to
[`docs/status-archive.md`](docs/status-archive.md), per this file's own
archival rule.

**Phase 10 (Viya environment awareness) is fully complete — 10a and 10b
both merged, 2026-09-15 and 2026-09-16.** Those two slices were the whole
phase. 10a (`docs/phases/phase-10.md`) adds a local/remote package diff to
the existing `Show environment` document (a "Local comparison" section,
PEP 503-normalised so a capitalisation difference alone is never a false
mismatch) and a new filterable `Python on Viya: Search environment`
`QuickPick`, additive to the existing document. Final PR
[#178](https://github.com/Shai-Alit/sas-py-vscode/pull/178), squash
`62cf217`; `npm run verify` green (1771 unit; coverage
96.09/95.57/95.98/96.09), `npm run test:integration` green (436 passing).
10b reflects the remote package set to Pylance via generated catch-all
stubs (`typing/<import-name>/__init__.pyi`) and a managed
`python.analysis.stubPath`, guarding against a stub shadowing an installed
local package, the workspace's own source, and — found only by a
2026-09-16 deep-dive pass after several review rounds — Pylance's own
bundled typeshed (**Finding 10.7**, closed by the new
`src/run/typeshedNames.ts`, a 554-name generated exclusion list). A
"Restart Language Server" remedy was added alongside the original "Reload
Window" one once a full extension-host reload proved too costly (~60–90s,
dropped Viya connection) for what a bare catch-all stub buys (**Findings
10.4/10.5**). Final PR [#182](https://github.com/Shai-Alit/sas-py-vscode/pull/182),
squash `2842722`. `npm run verify` green end to end (1,814 unit tests;
coverage 96.3/95.68/96.08/96.3 lines/branches/functions/statements; `src/run`
at 100% branch coverage; `check:secrets` 502 files), `npm run test:integration`
green (454 passing). Every pre-push adversarial self-review and both of the
developer's own independent passes are folded into the merged branch — the
last of them, 2026-09-16, returned no blocking findings. The full
manual-test board (10.1–10.14) is all green; **Finding 10.3** (a `babel`
diagnostic that a full window reload alone did not clear) stands recorded
but was set aside by the developer, the same day, as a likely mistake in
how that one attempt was run rather than a reproduced defect, once
**Finding 10.5**'s `requests` re-test succeeded under the same shape of
test with the new remedy — not investigated further, not blocking. The full
slice-by-slice narrative that used to live here has moved to
[`docs/status-archive.md`](docs/status-archive.md), per this file's own
archival rule. **The Phase 10→11 between-phase housekeeping
(`HOUSEKEEPING.md`) ran and closed 2026-09-16** — see the "Phase 10→11
housekeeping" section below for what it found.

**Phase 11 (Remaining parity gaps) is done — 11a–11e all merged, 2026-09-17
through 2026-09-21.** The interactive window (11a, F7), the CAS/SWAT SQL
passthrough helper (11b, F9), three pre-release bug fixes (11c, B1/B2/B3),
CAS table properties and CSV export (11d, F2/F3), and session startup via
profile `sasOptions`/`autoExec` (11e) all shipped, each with its own
pre-push adversarial review and manual-test pass — full account in
[`docs/phases/phase-11.md`](docs/phases/phase-11.md). AI-agent integration
and CSV-guard research were scoped into the phase the same day work wrapped,
then moved out again, 2026-09-22, into a new [Phase
12](docs/phases/phase-12.md), which now gates v1.0 in its place
([ADR-0037](docs/adr/0037-ai-agent-integration-approach.md)) — the previous
Phase 12 ("second execution backend", never started) renumbered to [Phase
13](docs/phases/phase-13.md) to make room. `npm run verify` green throughout
(1,856 unit tests; coverage 96.38/95.85/96.16/96.38), `npm run
test:integration` green (495 passing), `npm run check:docs` green. **Three
decided-to-build follow-ups remain open, none started** — a large-table CSV
-export confirmation for SAS library tables, a `CasProblem` for an oversized
CAS response, and surfacing autoExec-error text — each already decided
"build it" but with no slice to land in; folded into Phase 12 as a new
slice, **12f** (labeled 12e at the housekeeping checkpoint; renumbered
12f later the same day, once 12c was inserted ahead of it — see below),
rather than left open-ended (`docs/phases/phase-12.md`). **The Phase 11→12
between-phase
housekeeping (`HOUSEKEEPING.md`) ran and closed 2026-09-22** — see the
"Phase 11→12 housekeeping" section below for what it found. The full
slice-by-slice narrative that used to live here has moved to
[`docs/status-archive.md`](docs/status-archive.md), per this file's own
archival rule.

**Phase 12 (AI-agent integration) is done — every slice merged, decided or
moved, 2026-09-22 through 2026-09-29.** What shipped:

- 12a: the `python-on-viya` Agent Skill.
- 12e: an opt-in CSV formula-injection guard.
- 12f: three Phase 11 follow-ups.
- 12j: inline graphics through an always-on ODS wrapper
  ([ADR-0038](docs/adr/0038-every-run-is-wrapped-in-a-named-ods-destination.md)).
- 12k: a failed SAS step no longer poisons the session
  ([ADR-0039](docs/adr/0039-every-job-switches-syntax-check-mode-off.md)).
- 12l: notebook staleness fixes.
- 12r: URI schemes renamed so this extension and SAS's own can both activate
  ([ADR-0040](docs/adr/0040-every-uri-scheme-is-the-extensions-own.md)).
- 12m: a Python startup snippet
  ([ADR-0041](docs/adr/0041-startup-snippet-is-a-separate-step-in-the-same-job.md)).
- 12n: a reusable CAS connection, with **Refresh CAS Token**.
- 12q: housekeeping, including a licence gate
  ([ADR-0005](docs/adr/0005-supply-chain-policy.md) amended).

12b/12c (the Option C MCP design), 12d, 12g, 12h and 12i settled what they
set out to without product code. **The MCP server (12o, built and parked on
`feat/12o-mcp-server`) and its read-only tools (12p) moved to Phase 13 as
13l/13m on 2026-09-29 (Sean's call)**, so the preview release ships without
them. Findings 12.1–12.26 and bugs B12.1–B12.3 (all fixed) are in
[`docs/phases/phase-12.md`](docs/phases/phase-12.md). Final PR
[#226](https://github.com/Shai-Alit/sas-py-vscode/pull/226), squash
`7063b9c`. `npm run verify` green (2,018 unit; coverage
96.24/96.07/95.96/96.24); `npm run test:integration` green (544 passing).
**The Phase 12→13 between-phase housekeeping (`HOUSEKEEPING.md`) ran and
closed 2026-09-29** — see the "Phase 12→13 housekeeping" section below. The
full slice-by-slice narrative that used to live here has moved to
[`docs/status-archive.md`](docs/status-archive.md), per this file's own
archival rule.

**`v0.1.4` shipped 2026-09-30, the preview release that follows Phase 12.**
It is on the VS Marketplace, Open VSX and
[GitHub Releases](https://github.com/Shai-Alit/sas-py-vscode/releases/tag/v0.1.4),
from release PR [#228](https://github.com/Shai-Alit/sas-py-vscode/pull/228)
(squash `207569e`). That PR also raised the `fast-uri` override to `^3.1.8`
for GHSA-HRR3-GC8F-F4QJ, published the same day. The MCP server is not in it.
A first `v0.1.4` tag, pushed before #228 merged, was stopped by
`release.yml`'s version check before `publish`, then deleted and re-created
on the merge commit. `docs/release-checklist.md`'s D5 now checks for this
before tagging. The post-publish manual pass (D7) is Sean's to run.

**`v0.1.5` shipped 2026-09-30, a patch release for one fix, 13n** (below).
`release.yml` published it to the VS Marketplace and Open VSX and created
the [GitHub Release](https://github.com/Shai-Alit/sas-py-vscode/releases/tag/v0.1.5),
from release PR [#231](https://github.com/Shai-Alit/sas-py-vscode/pull/231)
(squash `ee2fa9e`). `npm run test:integration` (544 passing) and the release
smoke test (`test/smoke/`) were green on the fix before the release. Sean
ran the smoke test again against the published build the same day (D7),
and it passed.

**Phase 13 (Feature completion) is done — every slice merged, decided,
dropped or moved, 2026-09-30 through 2026-10-02. It is the last planned
phase.** What shipped:

- 13n: printed output kept after a `SAS.submit()` graph
  ([ADR-0043](docs/adr/0043-every-run-turns-sas-notes-off.md)), released
  in `v0.1.5`.
- 13a/13b: upload, download, and Copy/Paste in SAS Content
  ([ADR-0045](docs/adr/0045-content-copy-paste.md)).
- 13e/13f: notebook cells display their result
  ([ADR-0046](docs/adr/0046-notebook-cells-display-their-result.md)).
- 13g: a trailing DataFrame shows as a sortable grid
  ([ADR-0048](docs/adr/0048-a-trailing-dataframe-is-a-sortable-grid.md)).
- 13o/13p: the SAS Server view
  ([ADR-0047](docs/adr/0047-sas-server-view-composes-file-paths.md)).
- 13c: the Commands view.
- 13d: the snippet library.
- 13k: polish.

The MCP server (13l) merged and was removed before any release
([ADR-0044](docs/adr/0044-the-mcp-server-for-claude-code-is-removed.md)),
dropping 13j and 13m. 13i (F1) moved to a Phase 14 that is now not planned
(below). Findings 13.1–13.49 are in
[`docs/phases/phase-13.md`](docs/phases/phase-13.md). Final PR
[#245](https://github.com/Shai-Alit/sas-py-vscode/pull/245), squash
`1e92dbd`. `npm run verify` green (2,307 unit; coverage
96.70/96.36/96.66/96.70); `npm run test:integration` green (647 passing).
**The Phase 13 between-phase housekeeping (`HOUSEKEEPING.md`) ran and
closed 2026-10-02** — see the "Phase 13 housekeeping" section below. The
full slice-by-slice narrative that used to live here has moved to
[`docs/status-archive.md`](docs/status-archive.md), per this file's own
archival rule.

**Superseded 2026-12-17: 1.0 ships after all (below).** **There will be no v1.0, and nothing is planned after Phase 13 (Sean's
call, 2026-10-02).** SAS is folding these features into its official SAS VS
Code extension, so this project stays in preview
(`PRODUCTION_PLAN.md` §8's 2026-10-02 amendment). F1's Phase 14 and Phase
13's second-execution-backend section are not planned. A new phase starts
only if Sean adds features to the roadmap later.

**`v0.1.6` shipped 2026-10-02, the preview release carrying Phase 13.**
`release.yml` published it to the VS Marketplace and Open VSX and created
the [GitHub Release](https://github.com/Shai-Alit/sas-py-vscode/releases/tag/v0.1.6),
from release PR [#247](https://github.com/Shai-Alit/sas-py-vscode/pull/247)
(squash `bc2076e`). That PR also added the changelog entry for the
**Commands** view, which 13c's own PR had left out. The post-publish manual
pass (D7) is Sean's to run. With no 1.0 and nothing planned after Phase 13,
there is no next phase; a patch release follows only if a fix is needed.

**[#250](https://github.com/Shai-Alit/sas-py-vscode/issues/250) is fixed and
merged, 2026-10-16, as [PR #251](https://github.com/Shai-Alit/sas-py-vscode/pull/251)
(squash `58b58fa`); the issue is closed.** Editing a
profile's endpoint kept the old deployment's sign-in, and a refused token was
logged as a request sent "without credentials" (Finding 13.50). The likely
root cause turned out to be VS Code treating two deployments signed in as one
person as a single account, fixed under
[ADR-0049](docs/adr/0049-account-label-names-the-deployment.md). The fix and
its record are in `phase-13.md`'s "Post-release fix" Runbook entry; the
adversarial reviews, manual tests 13.89–13.93 and the PR review are done.
[#249](https://github.com/Shai-Alit/sas-py-vscode/pull/249) (the 0.1.7-dev
bump) merged first, squash `54611c6`.

**`v0.1.7` shipped 2026-10-16, a patch release for the #250 fix.**
`release.yml` published it to the VS Marketplace and Open VSX and created
the [GitHub Release](https://github.com/Shai-Alit/sas-py-vscode/releases/tag/v0.1.7),
from release PR [#252](https://github.com/Shai-Alit/sas-py-vscode/pull/252)
(squash `0ecc590`). The post-publish manual pass (D7) is Sean's to run. There
is still no next phase; a patch release follows only if a fix is needed.

**Phase 14 (Workspace insight and concurrency) is complete — 14a–14e all
merged or decided, 2026-11-27 to 2026-12-07.** Opened by Sean from a user
request. A Variables view that refreshes after every run and opens a
variable in a tab or the data viewer
([ADR-0050](docs/adr/0050-variables-open-through-an-inspect-job.md)),
Pylance's "stub only" warning quieted for Viya-only imports, and the SAS
Libraries and CAS trees refreshed after every run, following the active
editor's session ([ADR-0027](docs/adr/0027-library-adapter-shape.md)
amended). 14e decided no concurrency change, so ADR-0012 stands. Findings
14.1–14.23 and the slice-by-slice account are in
[`docs/phases/phase-14.md`](docs/phases/phase-14.md). Final merge: 14d as
[PR #263](https://github.com/Shai-Alit/sas-py-vscode/pull/263), squash
`cb4ba09`. **The Phase 14 housekeeping (`HOUSEKEEPING.md`) ran
2026-12-07** — see the "Phase 14 housekeeping" section below. The full
narrative has moved to [`docs/status-archive.md`](docs/status-archive.md),
per this file's own archival rule.

**Phase 15 (Session idle timeout and keep-alive) is complete — 15a and 15b
merged 2026-12-16.** A session idle timeout of 0 to 480 minutes, per
connection profile or for all profiles with the profile winning, set
through **Python on Viya: Set Session Idle Timeout**
([ADR-0012](docs/adr/0012-compute-session-lifetime-and-storage.md)
amended). Findings 15.1–15.9 and the slice-by-slice account are in
[`docs/phases/phase-15.md`](docs/phases/phase-15.md). Final merge:
[PR #282](https://github.com/Shai-Alit/sas-py-vscode/pull/282), squash
`c68df17`. **The Phase 15 housekeeping (`HOUSEKEEPING.md`) ran
2026-12-16** — see the "Phase 15 housekeeping" section below. The full
narrative has moved to [`docs/status-archive.md`](docs/status-archive.md),
per this file's own archival rule.

**`v0.1.8` shipped 2026-12-07, Phase 14's release.** `release.yml`
published it to the VS Marketplace and Open VSX and created the
[GitHub Release](https://github.com/Shai-Alit/sas-py-vscode/releases/tag/v0.1.8),
from release PR [#266](https://github.com/Shai-Alit/sas-py-vscode/pull/266)
(squash `3177275`). The post-publish manual pass (D7) is Sean's to run. A
patch release follows only if a fix is needed.

**`v0.1.9` shipped 2026-12-08, a patch release.** A user reported that a
`swat` `SASDataFrame` showed no size in the Variables view and did not
open. The fix matches that one class and reads it as the plain DataFrame
it holds (Finding 14.23), merged as
[PR #272](https://github.com/Shai-Alit/sas-py-vscode/pull/272), squash
`1a6323d`. `release.yml` published it to the VS Marketplace and Open VSX
and created the
[GitHub Release](https://github.com/Shai-Alit/sas-py-vscode/releases/tag/v0.1.9),
from release PR [#273](https://github.com/Shai-Alit/sas-py-vscode/pull/273)
(squash `2853fc1`). Full account in
[`docs/phases/phase-14.md`](docs/phases/phase-14.md)'s "Post-release fix"
Runbook entry. The post-publish manual pass (D7) is Sean's to run.

**Phase 16 (Folder transfer in both directions) is complete — 16a–16d
merged 2026-12-16.** **Upload Folders...**, multi-select **Download...**
and drag-in from the OS, in the SAS Content and SAS Server views; a folder
already there merges
([ADR-0051](docs/adr/0051-folder-upload-merges-into-an-existing-folder.md)).
Findings 16.1–16.6 and the slice-by-slice account are in
[`docs/phases/phase-16.md`](docs/phases/phase-16.md). Final merge: 16d as
[PR #286](https://github.com/Shai-Alit/sas-py-vscode/pull/286), squash
`f15eb82`. **The Phase 16 housekeeping (`HOUSEKEEPING.md`) ran
2026-12-16** — see the "Phase 16 housekeeping" section below. The full
narrative has moved to [`docs/status-archive.md`](docs/status-archive.md),
per this file's own archival rule. Nothing is planned after Phase 16: a
new phase starts only if Sean adds features.

**`v0.1.10` shipped 2026-12-16, Phase 15 and Phase 16's release.**
`release.yml` published it to the VS Marketplace and Open VSX and created
the
[GitHub Release](https://github.com/Shai-Alit/sas-py-vscode/releases/tag/v0.1.10),
from release PR [#288](https://github.com/Shai-Alit/sas-py-vscode/pull/288)
(squash `b835b8f`). It carries the session idle timeout (Phase 15),
**Upload Folders...**, multi-select **Download...** and drag-in from the
OS (Phase 16), and the connection-profile save fix. The VS Marketplace
finished its extension validation the same day, with no issues found, and
0.1.10 is available there. `main` is bumped to `0.1.11-dev` with a fresh
`[Unreleased]` section (D8,
[PR #289](https://github.com/Shai-Alit/sas-py-vscode/pull/289), squash
`809520f`). The post-publish manual pass (D7) is Sean's to run. What came
next is below.

**Post-release fix merged, 2026-12-17: a failed `SAS.sd2df` silenced the
session.** Found during the 1.0 audit (manual item 7.39). `sd2df` left
the SAS log redirected after a failed read, so every later run showed
only "Finished." (Finding 16.7). Every job now puts the log back with
`proc printto; run;` (ADR-0039 amended): PR #292, `25a3c84`. Record in
`docs/phases/phase-16.md`'s "Post-release fix" Runbook entry. The same
day PR #291 (`5aadf86`) took the dev-tooling Dependabot group and
`@vscode/vsce` 4, with the lockfile regenerated so Node 22's npm can
install it (ADR-0005 amended). Both ship in the next release.

**Merged, 2026-12-17: a failed `sd2df` shows its own error.**
[PR #296](https://github.com/Shai-Alit/sas-py-vscode/pull/296), squash
`366ffbb`. The probes (Findings 16.9–16.12) found
`sas2py`'s own switch, so instead of printing `sas2py.log` every run calls
`SAS.hideLOG(False)` in a step that also does the run's restart
([ADR-0052](docs/adr/0052-every-run-shows-the-data-transfer-log.md),
Sean's choice). Manual items 16.28–16.32 pass. It ships in 1.0.0. Record
in
`docs/phases/phase-16.md`'s "a failed `sd2df` shows its own error"
Runbook entry.

**`v1.0.0` is being prepared (Sean's call, 2026-12-17), resumed now that
the slice above has merged.** SAS's own extension may take over some of these features,
but that will take years. Until then this is the main Python development
extension for Viya, and the place where improvements for the SAS extension
are tried first. The decision and the audit against the 1.0 criteria are
`PRODUCTION_PLAN.md` §8's 2026-12-17 amendment: every criterion held
except two unrun manual rows. Already on `main`:

- that amendment;
- the corrected `docs/data-access.md` example and its "Trying it without
  a database" DuckDB walkthrough;
- the rewritten manual item 7.39;
- the `docs/variables.md` paragraph for the Phase 14 loose end users meet.

The release branch, still to be cut from `main`, carries only the edits
that must not land before the release:

- **`package.json`:** `version` becomes `1.0.0`, and `"preview": true` is
  removed.
- **`CHANGELOG.md`:** the preamble's "Until `1.0.0`…" sentence becomes the
  semver promise. A breaking change to a command, a setting or a saved
  connection profile comes only in a new major version, with a migration
  note. `[Unreleased]` becomes `## [1.0.0] - <date>`, with a **Changed**
  entry saying it is out of preview and that 1.0.0 adds that promise and
  the `sd2df` fixes already under `[Unreleased]`, nothing else.
- **`README.md`:** the "Status: preview" banner becomes "Status: 1.0,
  maintained", with the same promise.
- **`.github/ISSUE_TEMPLATE/feature_request.yml`:** "the phase order after
  v0.1.0 is driven by demand" becomes "what gets built next is driven by
  demand".
- **`docs/release-checklist.md` D2:** pick the version by semver; preview
  came out with 1.0.0 and stays out.

Done on branch `release/v1.0.0`, 2026-12-17: the edits above (plus the
lockfile's version); a Marketplace listing refresh (description, keywords,
categories, and a README title and Features list), with the kernel-picker
keyword corrected to `notebookKernelJupyterNotebook` (`phase-9.md`); and manual items 7.39 and 8.25 ticked (both passed,
Sean), with their outcome in the §8 amendment. 7.39 now names its code
block. The stash draft is superseded and can be dropped.

Docs checks and the adversarial review (in a subagent) are done and
folded in. To finish: the PR; a release-workflow dry run
(`docs/release-checklist.md` "Dry run") on `release/v1.0.0`, since
`"preview"` is packaging metadata and 1.0.0 is the first release packaged
and published with `@vscode/vsce` 4 and `ovsx` 1.5 (PR #291); then
D4–D8.

1.0.0 waited for the `sd2df` error slice (Sean's call); it ships in it.

**Also open, 2026-12-17:**

- Five moderate Dependabot alerts on `main`, all in dev-only packages:
  two in `glob`, two in `minimatch`, one in `css-what`. Nothing that ships
  is affected; not yet triaged.
- Dependabot PR #270 (msw 3) is held for Sean's decision. msw 3 is
  ESM-only, so the CommonJS test helpers fail TS1479, and its
  `onUnhandledRequest` option is gone. The choice is a separate
  migration, or ignoring the major.

## Phase 5→6 housekeeping — done 2026-09-09

Full write-up in `docs/status-archive.md`; the outcomes:

- **All seven `HOUSEKEEPING.md` checklist items clean or reconciled.** ADRs
  correct (ADR-0023's title/index row now note the 2026-09-04
  `--azure-credential` amendment); `phase-5.md` punch list fully ticked;
  `RUNBOOK.md` / `PRODUCTION_PLAN.md` current (coverage figures match
  `.c8rc.json` 94/94/93/95); no scratch files outstanding; **0 open Dependabot
  alerts** and `scripts/advisory-allowlist.json` empty.
- **Finding 74 closed** by a live probe → **Finding 93** (`phase-5.md`): no
  `PROC PYTHON` option suppresses the interpreter banner or `>>>` prompt
  markers. Decision (Sean): accept and document — `manual-test-pass.md` §6 and
  the user docs reworded to treat them as inherent `PROC PYTHON` output.
- **Full manual test pass ran 2026-09-09** (Sean) against `verde` (SSO) /
  `Innov` (SAS corporate creds) with the published `.vsix` — the first full
  pass since 2026-08-27. Everything passed **except the 5d-i user-provided-CA
  row**, which needs a deployment whose chain the OS distrusts (none available;
  stays deferred). It surfaced one bug:
  - **Fileref collision after reopening VS Code** on a folder with a long-lived
    session — `listFilerefNames` read only the first page of the fileref
    collection, under-seeding Finding 72's counter. **Fixed** (paginate the
    listing; **Finding 94**) in [PR #135](https://github.com/Shai-Alit/sas-py-vscode/pull/135),
    squashed as `9cb7de9`.
- **Also merged:** stale-comment sweep in `src/run`
  ([PR #133](https://github.com/Shai-Alit/sas-py-vscode/pull/133)); the
  housekeeping docs ([PR #132](https://github.com/Shai-Alit/sas-py-vscode/pull/132),
  [PR #134](https://github.com/Shai-Alit/sas-py-vscode/pull/134)); and
  `CLAUDE.md` hardened so the adversarial review always happens **before** a PR
  is opened.

## Phase 7→8 housekeeping — done 2026-09-11

The outcomes:

- **ADRs correct.** [0027](docs/adr/0027-library-adapter-shape.md), [0028](docs/adr/0028-data-viewer-is-react-and-ag-grid.md), [0029](docs/adr/0029-sort-view-lifecycle.md), and [0003](docs/adr/0003-extension-host-target.md)'s 2026-09-11 amendment all read as correct and internally consistent with what shipped. Nothing to fix.
- **One stale punch-list checkbox fixed**: `phase-7.md`'s 7c-iii header had never been flipped to ☑ despite every sub-item under it being done and PR #161 merged — a doc-hygiene slip, corrected.
- **`PRODUCTION_PLAN.md` §3.1's parity table gained a row for 7d** (Python↔library data exchange via `SAS.sd2df`/`df2sd`/`submit`) — a no-upstream-equivalent capability, like the existing CAS/SWAT row, that had no row of its own.
- **`STATUS.md`'s own Phase 7 entry trimmed** per this checkpoint's own rule (both the body narrative and the phase-index row) — the full narrative moved to `docs/status-archive.md`.
- **No scratch/pending files** to reconcile — none existed.
- **Manual test pass**: §10–§13 all fully passed. Two rows in the old §17 (the `PROC PYTHON` SQL-pass-through example; duplicate-drop de-duplication) had been left unrun with no prior explanation. A CSV-export (7c-iii) section was missing from the manual-test tracking doc entirely despite the feature being merged and live-facing; added (items 7.44–7.47) to track it. **The manual-test doc itself was also restructured this session, per Sean's own request** — `docs/dev/manual-test-pass.md` is now a stub; the real content lives at [`docs/dev/manual-tests/`](docs/dev/manual-tests/setup.md), one file per phase plus a `setup.md` and a `misc.md` for phase-agnostic checks, every item numbered (`S.1`, `1.1`, `6.4`, `M.2`, …) instead of a bare bullet. **Sean then ran the new items live, 2026-09-11**: CSV export (7.44–7.47) and duplicate-drop de-duplication (7.43) all pass — see `phase-7.md`'s 7c-iii and 7d Runbook entries. The one remaining open row is the `PROC PYTHON` SQL-pass-through example (`docs/dev/manual-tests/phase-7.md` item 7.39), still unrun.
- **Dependency advisories: clean.** 0 open Dependabot alerts (checked live); `scripts/advisory-allowlist.json`'s `allowed` list is empty and consistent.
- **Phase 8 (next) scoping has drift from Phase 6/7 learnings**, found and partly fixed this session: `phase-8.md`'s stale "should `src/wire/` promotion happen here" question is already resolved (ADR-0025, shipped in 6a) — corrected in place. Findings 87–92 in `phase-8.md`, carried under the old global numbering scheme, are renumbered `8.1`–`8.6` now that Phase 8 is being picked up, per `CLAUDE.md`'s numbering rule. Not fixed, flagged for whoever writes 8b: no connection is drawn yet between Finding 7.3/ADR-0027's "refuse rather than queue" busy-session precedent and an analogous CAS/SWAT concurrency question.
- **Innov cross-check attempted, still open.** Phase 7's Findings 7.10–7.20 were only ever probed against `verde`; a live retry this session found `innovationlab.sas.com` fails DNS resolution outright ("Non-existent domain") — a different symptom than the VPN-timeout signature earlier Phase 7 sessions hit. `verde` itself resolved and responded normally over the same network at the same time. Left open, Sean's call, same as every prior "not probed against Innov" note in `phase-7.md` — not blocking Phase 8.

## Phase 8→9 housekeeping — done 2026-09-14

The outcomes:

- **ADRs correct.** [0033](docs/adr/0033-cas-adapter-shape.md) (`CasAdapter` shape) and [0034](docs/adr/0034-table-source-abstraction.md) (`TableSource` abstraction) both read as correct and internally consistent with what shipped. Nothing to fix.
- **Punch list: clean.** 8b and 8c are fully ticked. 8a's three open items (a second-cadence probe blocked on a stale `innov` credential; the no-`sessionId` reading unconfirmed for a session-scoped caslib, none existing on `verde`; the `sortBy=name` fix unverified for 3 of 4 collections) each already carry a stated reason — left open as documented gaps, not fixed this session.
- **`RUNBOOK.md` / `PRODUCTION_PLAN.md` current.** §3.1's CAS/SWAT parity row reads correctly as-is; `.c8rc.json`'s thresholds (95.8/95.8/95.6/95.4) match the last reported coverage (95.92/95.46/95.75/95.92, cleared with no ratchet raise needed). Nothing to fix.
- **`STATUS.md` trimmed — two phases, not one.** Phase 8's own entry (this checkpoint) was trimmed to a short paragraph and phase-index row, full narrative moved to `docs/status-archive.md`, per the standing rule. **Phase 6's entry was found not to have been trimmed at the Phase 6→7/8 checkpoint** — that checkpoint's own outcomes note only mentions trimming Phase 7's entry, and Phase 6's full 6a–6e narrative was still sitting in both the body text and the phase-index table, with no copy in `status-archive.md`. Fixed at this checkpoint: both phases' full narratives are now archived and both entries read as short summaries.
- **No scratch/pending files** existed to reconcile.
- **Manual test pass: 8a and 8b fully run and passed** (`docs/dev/manual-tests/phase-8.md`) — all ten 8a items pass; all ten 8b items pass or are explicitly noted not independently reachable (§8.13, §8.17). **8c (CAS tables in the data viewer) had no tracking section at all**, despite being merged and live-facing — the same gap the Phase 7→8 checkpoint found and fixed for 7c-iii's CSV export. Added items 8.21–8.27 to track opening a CAS table, JIT-load-on-open, sort/filter, panel reveal/dedup, cross-deployment panel isolation (ADR-0034), dispose, and theme legibility — **not yet run**, left for Sean to run and check off.
- **Dependency advisories: clean.** 0 open Dependabot alerts (checked live via `gh api`); `scripts/advisory-allowlist.json`'s `allowed` list is empty and consistent, nothing near expiry.
- **Phase 9/10 scoping: no drift found.** Grepped both `phase-9.md` and `phase-10.md` for any reference to Phase 8/CAS/`TableSource` work that might now be stale or resolved differently than assumed; no hits in either file. Not edited — Phase 9 is being worked concurrently by another session.

## Phase 9→10 housekeeping — done 2026-09-15

The outcomes:

- **ADRs correct.** [0035](docs/adr/0035-notebook-gets-its-own-compute-session.md)
  (notebook gets its own compute session) and
  [0036](docs/adr/0036-notebook-html-output-is-sanitized.md) (HTML output
  sanitized) both read as correct and internally consistent with what
  shipped. **No amendment needed for [0024](docs/adr/0024-notebooks-are-ipynb-native.md)**
  either — 9d's drop is the payoff that ADR already named for going
  ipynb-native, not a new decision.
- **Punch list: clean.** 9a/9b/9c were already fully ticked. 9d — the one
  item still open — was scoped this session and decided: dropped outright,
  with the reasoning recorded in `phase-9.md`'s own Runbook entry (VS Code
  core already covers per-output copy/save via the bundled `ipynb`
  extension; whole-notebook export is `ms-toolsai.jupyter`'s own feature,
  backed by a local `nbconvert` dependency this project has never taken on
  and declined again here for the same reason 9a declined it for execution).
  Phase 9's punch list is now fully ticked, 9a through 9d.
- **`STATUS.md` trimmed.** Phase 9's own entry (this checkpoint) was cut
  down to a short paragraph and phase-index row; the full 9a–9d narrative,
  plus 9d's own resolution, moved to `docs/status-archive.md`.
- **One doc-consistency gap found and fixed: two Phase 9c gaps that
  `phase-9.md` said were "carried to `phase-11.md`" had never actually
  landed there.** A rejected `appendOutput` mid-stream (notebook closed
  mid-run) skipping `execution.end` (Finding 10), and a stale Problems entry
  for a notebook cell outliving a sign-out (the half of Finding 2 that
  wasn't fixed) — both real, both correctly described in `phase-9.md`, but
  the actual carry-forward into `phase-11.md`'s "Also carried here" list
  never happened. Added this session, dated to this checkpoint rather than
  backdated, with a note that they should have landed with 9c's own merge.
- **No scratch/pending files** existed to reconcile.
- **Manual test pass: fully complete.** Every Phase 9 manual-test item
  (§9.1–§9.14, `docs/dev/manual-tests/phase-9.md`) is checked — none left
  unrun. 9d needs no manual test; nothing shipped to test.
- **Dependency advisories: clean.** 0 open Dependabot alerts (checked live
  via `gh api`); `scripts/advisory-allowlist.json`'s `allowed` list is empty
  and consistent, nothing near expiry.
- **Phase 10 scoping: no drift found.** Grepped `phase-10.md` for references
  to Phase 9/notebook work that might now be stale; the only hits are
  general precedent-citing mentions of Phase 9's own scoping approach (the
  `ms-toolsai.jupyter`-shaped dependency question, the "no probe needed"
  reasoning), nothing that names an ADR-0035/ADR-0036/`BackendCache` detail
  that changed since. **Not edited** — Phase 10 is being worked concurrently
  by another session, per this project's own separate-clone convention.

## Documentation catch-up — done 2026-09-15

A completeness pass, run during Phase 10 at the developer's request, found
that Phase 8's CAS tree and Phase 9's notebooks had shipped with **no**
user-facing documentation (Phase 8 had one page for the Python-side CAS
connection, but it was never wired into `docs/README.md` or the VitePress
nav and so was unreachable; Phase 9 had nothing at all), and that Phase 6's
Cut/Paste move was undocumented too. Fixed in the same session: new
[`docs/browsing-cas.md`](docs/browsing-cas.md) and
[`docs/notebooks.md`](docs/notebooks.md), both registered in
`docs/README.md` and `.vitepress/config.mjs`'s `nav`/`sidebar`; a Cut/Paste
section added to `docs/browsing-sas-content.md`; cross-links added from
`getting-started.md`, `faq.md`, `troubleshooting.md`, `running-python.md`,
`browsing-sas-libraries.md`, and `cas-python-connection.md`. `npm run
check:docs` (reference tables, samples, self-link check, VitePress build)
and `check:secrets` both green throughout. Full accounts are each phase's own
Runbook — see `phase-6.md`'s, `phase-8.md`'s, and `phase-9.md`'s own
"Documentation catch-up, 2026-09-15" entries.

## Phase 10→11 housekeeping — done 2026-09-16

The outcomes:

- **ADRs correct — none needed.** Phase 10 introduced no new ADR; the two
  places its own Runbook said an existing ADR could have been implicated
  both check out as-is: `localPackages.ts`/`localPythonEnvironment.ts` read
  a local interpreter's `site-packages` via `vscode.workspace.fs`, not
  `node:fs`, so [ADR-0003](docs/adr/0003-extension-host-target.md)'s Node
  built-in allow-list needed no amendment (confirmed: `eslint.config.mjs`'s
  `no-restricted-imports` allow-list is unchanged from before this phase);
  and the parity table decision (below) confirms
  [PRODUCTION_PLAN.md](PRODUCTION_PLAN.md) §3.1 already carried a row for
  this phase.
- **Punch list: clean.** 10a and 10b are both fully ticked in
  `phase-10.md`'s Runbook, including the 10b spike item. Nothing open.
- **`RUNBOOK.md` / `PRODUCTION_PLAN.md` current, one stale note fixed.**
  §3.1's parity table already had a row for this phase ("Viya Python
  environment awareness | Phase 3e, extended in Phase 10") from the
  original scoping pass — nothing to add. §4's coverage note was stale: it
  still read "as of 2026-09-10 that's lines 94 / statements 94 / functions
  94 / branches 95", three ratchets out of date against the actual
  `.c8rc.json` (95.8/95.8/95.6/95.4, raised at the Phase 8→9 checkpoint,
  2026-09-14) — corrected. Current coverage (96.3/95.68/96.08/96.3
  lines/branches/functions/statements) clears every threshold with margin;
  no ratchet raise needed this checkpoint, same call the Phase 8→9
  checkpoint made.
- **No scratch/pending files** existed to reconcile.
- **Manual test pass: fully complete.** All fourteen Phase 10 items
  (10.1–10.14, `docs/dev/manual-tests/phase-10.md`) are checked and passed.
  Finding 10.3's open `babel` result (§10.8's first attempt) is recorded,
  not silently dropped, and was already set aside by the developer as a
  likely mistaken run rather than a reproduced defect once Finding 10.5's
  `requests` re-test succeeded under the same shape of test — nothing left
  to schedule here.
- **Dependency advisories: clean.** 0 open Dependabot alerts (checked live
  via `gh api`); `scripts/advisory-allowlist.json`'s `allowed` list is empty
  and consistent, nothing near expiry. One routine, unrelated open PR
  (dependabot's dev-tooling group bump, #175) sits open — not a security
  advisory, no action needed from this checkpoint.
- **Phase 11 scoping: no drift found.** `phase-11.md`'s two Phase 10-sourced
  carried items both already read correctly: the `pythonOnViya.*` stub
  opt-out setting is still an open candidate, and the `workspaceFolderValue`
  item is correctly recorded as closed on the 10b branch itself
  (`c81f9d5`), kept as a one-paragraph record rather than deleted, matching
  how the Phase 8 CAS icon-flip item was handled. `phase-12.md` has no
  reference to Phase 10 at all — nothing to reconcile there.
- **`STATUS.md` trimmed.** Phase 10's own entry (this checkpoint) was cut
  down to a short paragraph and phase-index row; the full 10a/10b
  narrative — spike, both PRs, every review round, the manual-test session,
  and the 2026-09-16 deep-dive pass — moved to `docs/status-archive.md`.

## Phase 11→12 housekeeping — done 2026-09-22

The outcomes:

- **ADRs correct.** [ADR-0037](docs/adr/0037-ai-agent-integration-approach.md)
  and `phase-11.md`'s own F7 write-up (used in place of a standalone ADR, a
  deliberate call already recorded in its 11a Runbook entry) both read as
  correct and internally consistent with what shipped. Nothing to fix.
- **Punch list: 11a–11e complete; three follow-ups scheduled, not fixed
  this session.** Large-table CSV confirmation for SAS library tables, a
  `CasProblem` for an oversized CAS response, and surfacing autoExec-error
  text are each decided ("build it") but unstarted. **First recorded here as
  "carried forward as documented open items," on the model of Phase 8a's
  own three open items — corrected within the same session**: Phase 8a's
  items are each blocked on something external (a stale credential, a
  not-yet-existing environment); these three are not blocked on anything,
  just unscheduled, so "carried forward" understated the gap. Fixed by
  giving them a slice: **12f** (labeled 12e at this checkpoint; renumbered
  12f later the same day, once 12c was inserted ahead of it), in
  `docs/phases/phase-12.md`. See `phase-11.md`'s own "Phase 11→12
  housekeeping" Runbook entry, which also corrects that file's earlier
  "once those land, Phase 11 is done" line.
- **`RUNBOOK.md` / `PRODUCTION_PLAN.md`: one stale claim fixed.** §3.1's
  parity table's "Localisation" row still read `Phase 11 (bundles)`,
  contradicting `phase-11.md`'s own 2026-09-22 decision that non-English
  bundles are not happening at all, ever — corrected. Coverage thresholds
  (`.c8rc.json`, 95.8/95.8/95.6/95.4) are cleared with margin by the last
  reported run (96.38/95.85/96.16/96.38, 11e); no ratchet raise needed.
- **`STATUS.md` trimmed.** Phase 11's own entry (this checkpoint) was cut
  down to a short paragraph and phase-index row; the full 11a–11e
  narrative — every review round and both manual-test sessions — moved to
  `docs/status-archive.md`.
- **No scratch/pending files** existed to reconcile.
- **Manual test pass: complete except one already-documented gap.**
  11.1–11.9 and 11.11–11.28 (`docs/dev/manual-tests/phase-11.md`) all pass;
  11.10 (B1 on the SAS Libraries tree, for a failure that isn't the session
  being gone) stays unchecked with its own recorded reason — nothing new to
  run.
- **Dependency advisories: clean.** 0 open Dependabot alerts (checked live
  via `gh api`); `scripts/advisory-allowlist.json`'s `allowed` list is empty
  and consistent, nothing near expiry. One routine, unrelated open PR
  (dependabot's dev-tooling group bump, #200) sits open — not a security
  advisory, no action needed from this checkpoint.
- **Phase 12 scoping: no drift found.** `phase-12.md`'s four slices at this
  point — 12a, 12b, and what a later 2026-09-22 insertion of 12c renumbered
  to 12d and 12e — read consistently with ADR-0037 and with `phase-11.md`'s
  own account of the AI-agent-integration move; every renumbering
  cross-reference (`docs/adr/0007-connection-profile-storage.md`,
  `phase-3.md`, `PRODUCTION_PLAN.md` §8, `docs/dev/manual-tests/`) already
  points at Phase 13, none stale.

## Phase 12→13 housekeeping — done 2026-09-29

The outcomes:

- **ADRs correct.** 0037–0041 are Accepted, indexed, and cross-linked
  where one amends another. ADR-0005's 12q amendment (licences) is indexed.
  ADR-0037 still reads true after the MCP move: it records 12a/12b as
  executing it and claims no Phase 12 build. Nothing to fix.
- **Punch list complete.** 12a–12n, 12q and 12r are ticked. 12o and 12p
  carry "moved to Phase 13" notes rather than ticks, and B12.1–B12.3 are
  all fixed.
- **Plan current.** `PRODUCTION_PLAN.md` §8's 2026-09-29 amendment records
  the MCP move and that the preview ships without it. Coverage thresholds
  (`.c8rc.json`, 95.8/95.8/95.6/95.4) are cleared by the last run
  (96.24/96.07/95.96/96.24), so no ratchet is needed.
- **`STATUS.md` trimmed.** Phase 12's narrative and its phase-index row
  moved to `docs/status-archive.md`, with links rebased to that folder.
- **No scratch or pending files** existed to reconcile. 12q's Runbook edits
  were held for one PR (#225, which edited the same lines) and applied in
  12q's own PR, not in a scratch file.
- **Manual tests complete.** `docs/dev/manual-tests/phase-12.md` has every
  item passed except 12.27, which was dropped with the sign-out change it
  tested (recorded). Phase 11's last open item, 11.10, was tried in 12q and
  closed as not provokable. No new manual tests are needed: the one
  untested path, 12o's four unrun items, travels with 12o to Phase 13, and
  the 5d-i user-provided-CA row stays carried below.
- **Dependency advisories clean.** Two moderate dev-tree `brace-expansion`
  alerts were cleared by a lockfile refresh (PR #224). 0 alerts are open,
  checked live. `scripts/advisory-allowlist.json`'s `allowed` is empty, so
  nothing can expire. The new licence exceptions carry no expiry by design
  (ADR-0005). Dependabot's grouped dev-tooling PR #200 stays open: it is not
  a security fix, and it fails `npm ci` on Node 22 (lockfile drift). It is
  deliberately left out of v0.1.4 (Sean's call) and is expected to be
  superseded, as #175, #188 and #196 were.
- **Release prep found two `CHANGELOG.md` gaps.** 12f (PR #212) added no
  entry for its three changes. 12l's closed-notebook fix is not listed;
  only its notice change is. Both are to be filled in the v0.1.4 release PR
  (checklist D1), as the v0.1.3 release PR filled its own two gaps.
- **Phase 13 scoping: no drift found.** 13a–13m read consistently with the
  backlog sweep and the MCP move. 13l's pickup steps are in `phase-13.md`,
  and the phase-index row now names 13l–13m.

## Phase 13 housekeeping — done 2026-10-02

There is no Phase 14 to start: nothing is planned after Phase 13 (Sean's
call, the same day). The outcomes:

- **ADRs correct.** 0043–0048 are Accepted and indexed, and 0042 is marked
  superseded by 0044. Every amendment they make to an older ADR (0010,
  0014, 0015, 0019, 0032, 0037, 0038, 0041) is in the index. Nothing to fix.
- **Punch list complete.** 13a–13p are ticked: merged, decided, dropped
  (13j, 13l, 13m) or moved (13i). Four follow-ups from 13a and 13b had no
  slice to land in. With no later phase, they are recorded as known
  limitations, not fixed (Sean's call) — see `phase-13.md`'s "Phase 13
  housekeeping" entry.
- **Plan updated.** `PRODUCTION_PLAN.md` §8 is amended: there will be no
  1.0, and nothing is planned after Phase 13. A line in §8 that had lost its
  `> ` prefix, breaking the "What 1.0 does not require" quote, is fixed.
  Coverage thresholds (`.c8rc.json`, 95.8/95.8/95.6/95.4) are cleared by the
  last run (96.70/96.36/96.66/96.70), so no ratchet is needed.
- **`STATUS.md` trimmed.** Phase 13's narrative and its phase-index row
  moved to `docs/status-archive.md`, with links rebased to that folder.
- **No scratch or pending files** existed to reconcile.
- **Manual tests complete.** Every item in
  `docs/dev/manual-tests/phase-13.md` passed, except 13.1–13.13, which stay
  as 13l's record and are not to be run. Two items still carried a
  hand-written "fail" from their first run (13.57 step 5 and 13.63), though
  both were resolved and passed the same day. The notes now say so. No new
  manual tests are needed: each slice had its own pass, and the release
  checklist's smoke test (D7) covers the release build. The 5d-i
  user-provided-CA row stays carried below.
- **Dependency advisories clean.** 0 open Dependabot alerts, checked live.
  `scripts/advisory-allowlist.json`'s `allowed` is empty, so nothing can
  expire. Dependabot's grouped dev-tooling PR #200 stays open; it is not a
  security fix.
- **1.0 wording swept.** `docs/signing-in.md` and
  `docs/release-checklist.md`'s D2 no longer point at a 1.0.
- **Merged** 2026-10-02 as
  [PR #246](https://github.com/Shai-Alit/sas-py-vscode/pull/246), squash
  `91cf19e`. The Claude reviewer found nothing blocking. Its one nit, a
  moved link in `docs/status-archive.md` whose label still reads
  `docs/phases/phase-13.md`, was left as is: the archive moves text
  verbatim and rebases only the targets, as the Phase 12 section does.

## Phase 14 housekeeping — done 2026-12-07

There is no Phase 15 to start: nothing is planned after Phase 14. The
outcomes:

- **ADRs correct; two index rows brought up to date.** ADR-0050 (new,
  amended by 14c-iii) and ADR-0027 (amended by 14d) were right, but their
  rows in `docs/adr/README.md` read only "Accepted". Both now name their
  amendments, as other rows do, and ADR-0027's own Status line does too.
  ADR-0012 is unchanged by 14e.
- **Punch list complete.** 14a–14e are ticked: merged, or decided (14e).
  Three loose ends had no slice to land in, and are carried forward below,
  unscheduled (Sean's call).
- **Plan updated.** `PRODUCTION_PLAN.md` §8 gets a closing amendment:
  Phase 14 is done, ADR-0012 stands, and nothing is planned after it.
  Coverage thresholds (`.c8rc.json`, 95.8/95.8/95.6/95.4) are cleared by
  the last run (96.96/96.41/96.44/96.96), so no ratchet is needed.
  `RUNBOOK.md` holds nothing Phase 14-specific.
- **CHANGELOG gap closed.** `[Unreleased]` described 14c's Variables view
  but nothing 14c-ii or 14c-iii added: opening a variable, the sortable
  table, the filter, hide options and the right-click menu. An **Added**
  entry now covers them.
- **`STATUS.md` trimmed.** Phase 14's narrative and its phase-index row
  moved to `docs/status-archive.md`, with links rebased to that folder.
- **No scratch or pending files** existed to reconcile.
- **Manual tests complete.** All of 14.1–14.31 pass. Item 14.13 read
  `- x ]` and so rendered without its tick; fixed (`phase-14.md` already
  recorded 14.13–14.20 as passing). No new manual tests are needed: each
  slice had its own items, and 14e built nothing.
- **Dependency advisories: two new, both dev-tree, both handled here.**
  `scripts/check-audit.mjs` was failing on `main`.
  GHSA-3924-r96c-gp9w (minimatch 11.0.9, low; Dependabot #43) reaches
  the tree through eslint and typescript-eslint, whose `^11.0.5` and
  `^11.0.1` ranges admit the fixed 11.0.10, so `npm update minimatch`
  cleared it with a lockfile refresh. GHSA-c6wh-w8c3-cv3g (glob ≤ 14.0.5,
  moderate) is fixed only in 14.0.6, outside every parent's range, the
  same as the two glob entries already carried; it is added to
  `scripts/advisory-allowlist.json` with the same 2027-03-01 expiry. No
  production-tree advisory.
- **Merged** 2026-12-07 as
  [PR #264](https://github.com/Shai-Alit/sas-py-vscode/pull/264), squash
  `0d97009`.

## Phase 15 housekeeping — done 2026-12-16

Phase 16 is already open and running in parallel, so it is the next
phase; nothing else is planned. The outcomes:

- **ADRs: one amendment, one correction, no new ADR.** ADR-0012 treated
  the 900 s reaper as fixed; a session may now ask for its own timeout
  (Findings 15.1, 15.4, 15.5), so it gets a dated amendment and its
  index row says so. ADR-0035's "reaped after 15 idle minutes" now reads
  "after its idle timeout". 15b's choices (the profile wins, 480 minutes
  at most, no keep-alive) stay in `phase-15.md`: none changes how a
  session is held or reattached, so no ADR of their own (Sean's call).
- **Punch list complete.** Every box in `phase-15.md` is ticked; the
  keep-alive (B) is recorded there as an unbuilt fallback, with why.
- **Plan updated.** `PRODUCTION_PLAN.md` gets a closing amendment for
  Phase 15. Coverage (97/96.47/96.5/97) clears the `.c8rc.json`
  thresholds, so no ratchet. `RUNBOOK.md` holds nothing Phase
  15-specific.
- **User docs.** `running-python.md` and `connection-profiles.md` still
  gave fifteen minutes as fixed; both now add "unless you set a longer
  idle timeout". The other pages already named the command.
- **`STATUS.md` trimmed.** Phase 15's narrative and its phase-index row
  moved to `docs/status-archive.md`, with links rebased to that folder.
- **No scratch or pending files** existed to reconcile.
- **Manual tests complete.** 15.1–15.8 all pass (15.4 and 15.5 after a
  rewording, recorded in `phase-15.md`). No new items: the interactive
  window takes the same session path as notebooks (ADR-0035), which 15.8
  covers.
- **Dependency advisories: nothing new.** `scripts/check-audit.mjs`
  passes: production tree clean, 8 dev-tree entries reviewed and in
  date, all expiring 2027-03-01. Dependabot's 5 open alerts (glob ×2,
  minimatch ×2, css-what) are all dev-tree and all on the allow-list.
- **Left open:** Finding 15.9's 480 minutes was confirmed on the second
  deployment only. Probing verde takes a session-creating `POST`, and no
  code depends on it, so it stays a recorded open question.
- **Merged** 2026-12-16 as
  [PR #283](https://github.com/Shai-Alit/sas-py-vscode/pull/283), squash
  `eba9d57`.

## Phase 16 housekeeping — done 2026-12-16

Phase 15 closed earlier the same day, so nothing is open and nothing is
planned; the next step is the `v0.1.10` release. The outcomes:

- **ADRs: one amendment, no new ADR.** ADR-0051 named only **Upload
  Folders...**; 16d's drag-in goes through the same upload and merge, so
  it gets a dated amendment and its index row says so. 16c and 16d
  changed no architecture.
- **16d's three decisions confirmed (Sean).** A drag within a view always
  moves; a drop lands only where **Upload Files...** is offered and is not
  redirected to a file's folder; this extension's own `pythonOnViya*`
  URIs are left out. `phase-16.md`'s 16d entry now says so.
- **Punch list complete.** Every box in `phase-16.md` is ticked, 16d's
  with its merge.
- **Plan updated.** `PRODUCTION_PLAN.md` gets a closing amendment for
  Phase 16. Coverage (97.02/96.48/96.53/97.02) clears the `.c8rc.json`
  thresholds, so no ratchet. `RUNBOOK.md` holds nothing Phase
  16-specific.
- **`STATUS.md` trimmed.** Phase 16's narrative and its phase-index row
  moved to `docs/status-archive.md`, with links rebased to that folder.
- **No scratch or pending files** existed to reconcile.
- **Manual tests complete.** 16.1–16.25 all pass, on Windows. Not run,
  and recorded in `phase-16.md`: a drop in a remote workspace (no remote
  setup; a drag from the local OS into a remote window is a known gap
  upstream shares), and two folders differing only in case (Windows
  cannot hold them; an integration test covers it). Finder on macOS was
  not tried. No new items (Sean's call).
- **Dependency advisories: nothing new.** `scripts/check-audit.mjs`
  passes: production tree clean, 8 dev-tree entries reviewed and in
  date, all expiring 2027-03-01. Dependabot's 5 open alerts (glob ×2,
  minimatch ×2, css-what) are all dev-tree and all on the allow-list.
- **Left open:** Finding 16.3's leading spaces, Finding 16.4's file
  delete, `PUT` and rename with an empty `If-Match`, and Finding 16.6's
  `204` for a free name. Each needs a write on Viya, and no code depends
  on any of them, so they stay recorded open questions.
- **Merged** 2026-12-16 as
  [PR #287](https://github.com/Shai-Alit/sas-py-vscode/pull/287), squash
  `30531ab`.

## Open items carried forward

- **Open VSX namespace claim — closed, confirmed 2026-09-22.** The `shai-alit`
  namespace request was filed and has been granted: `GET
  https://open-vsx.org/api/shai-alit` returns `"verified": true`. The ⚠️
  unverified-publisher warning no longer applies. `PRODUCTION_PLAN.md` §8's
  wording is now amended to record the grant, alongside the Phase 12/13
  renumbering (below).
- **5d-i user-provided-CA live test** — the one unrun `manual-test-pass.md` row
  (§3). Needs a deployment whose certificate chain the OS does not already
  trust. Run it when such an environment exists.
- **Phase 11 (parity gaps): Accounts-menu legibility — closed as a documented
  known limitation, 2026-09-22.** Two profiles for different deployments can
  show an identical `<name> (SAS Viya)` row with nothing distinguishing which
  profile signed in as which; not worth a code fix before 1.0 (Sean's call).
  Documented in `docs/signing-in.md`'s "More than one deployment at once"
  section; full record, including a correction to the original 2026-09-09
  observation once the source confirmed this extension only ever registers
  one provider label, in `docs/phases/phase-11.md`'s "Accounts-menu
  legibility" entry. Related: [#42](https://github.com/Shai-Alit/sas-py-vscode/issues/42).
  §8's 1.0 wording (`PRODUCTION_PLAN.md`) is now updated to record this and
  every other named gap as closed.
- **Hosted docs site** — deliberately **not planned**, and explicitly *not* a
  1.0 gate (`PRODUCTION_PLAN.md` §8, "Definition of done — 1.0"). The VitePress
  build runs as a CI link-check gate; nothing deploys the output. A standalone
  task if ever revisited, not a phase slice.

Three Phase 11 follow-ups (large-table CSV-export confirmation for SAS
library tables, a `CasProblem` for an oversized CAS response, surfacing
autoExec-error text) are **not** listed here: each already carried a
same-day "build it" decision, so — unlike the items above — nothing about
them was actually open except *when*. Fixed by scheduling them rather than
leaving them here: they're **Phase 12 slice 12f** (labeled 12e at the
housekeeping checkpoint; renumbered 12f later the same day, once 12c was
inserted ahead of it) (`docs/phases/phase-12.md`), added at the Phase
11→12 housekeeping checkpoint, 2026-09-22.

- **F11 — Snippets for common Viya patterns, general: genuinely unscoped,
  found 2026-09-22 (PR #204 review).** Named in Phase 11's own original
  one-liner alongside session startup, result panel styling, and
  localisation, but — unlike those three — never got a closure or
  carry-forward decision. What shipped: the narrow F9 CAS/SWAT SQL
  passthrough snippet (11b). The broader library-of-snippets idea was never
  sized, scoped, or decided against; it has no owner now that Phase 11 is
  closed. Not decided here — flagged, not scoped, same treatment as F1/F6.
  See `phase-11.md`'s "New feature candidates" list. **Scheduled
  2026-09-24 as Phase 13 slice 13d** (backlog sweep).

- **Phase 14 loose ends — carried forward unscheduled, 2026-12-07
  (Sean's call at the Phase 14 housekeeping); reclassified as known
  limitations 2026-12-17 for 1.0.** None has a phase; each is
  recorded in [`docs/phases/phase-14.md`](docs/phases/phase-14.md).
  - *Queue inspections in the backend* (14c-ii follow-up). Two viewers
    on one session, or a double-click while a page loads, meet `busy`
    and the sidebar says "A run is in progress". Queueing inside
    `ProcPythonBackend.inspect` changes ADR-0050's "fails with `busy`"
    contract, so it needs an amendment. 14e's decision does not settle
    it: that was about running alongside a run, this is two inspections
    colliding with none running.
  - *Refresh an open data viewer after a run* (14c-ii follow-up). Pages
    already held stay as read; later pages read the new namespace. A fix
    needs a host-to-webview "start over" message in the data viewer,
    which the SAS table viewer shares.
  - *A stale table node checked against the wrong session* (14d known
    gap). Clicked during the refresh after an editor switch, a node from
    the previous surface is checked for busy against the new surface's
    session, though its reads follow its own session's links. A narrow
    window.

- **Open bugs** are listed in the current phase file's "Bugs found in this
  phase" section. Phase 12's three (B12.1–B12.3,
  [`docs/phases/phase-12.md`](docs/phases/phase-12.md)) are all fixed and
  merged (12k, 12e, 12r). Phase 13's go in
  [`docs/phases/phase-13.md`](docs/phases/phase-13.md).

**Superseded 2026-12-17 (note below).** No new GitHub issues are being filed while the project is pre-release /
invite-only — tracked work lives in the phase files and as `fix/` PRs. Revisit
issue tracking once past "preview". That revisit was a named 1.0 gate
(`PRODUCTION_PLAN.md` §8).

> **Superseded 2026-12-17.** Issue tracking is open, with bug-report and
> feature-request templates under `.github/ISSUE_TEMPLATE/`, and users file
> issues there. With 1.0 back on (§8's 2026-12-17 amendment), that gate
> applies again, and it holds.

## Finding-numbering scheme changed 2026-09-09

Probe findings are now numbered per-phase (`N.x`), not one continuing global
sequence — see `CLAUDE.md`'s "Don't guess about Viya — probe it" section for
the full rationale (this project now works phases in parallel from separate
clones, and a continuing global counter can't be claimed safely by two
sessions at once) and the rules for applying it. **Applies from Phase 6
onward:** Phase 6's 6b-and-later findings are `6.1`, `6.2`, …; Phase 7's were
renumbered `7.1`–`7.7` (previously the global 83–86, 95, 96, 102). The old
flat sequence ran through **Finding 101** — findings written under it
(including Phase 6's 78–82 and 97–101) keep their global numbers. Any
already-recorded phase 8–10 findings from their scoping sessions keep their
global numbers until that phase is picked up, then move to `N.x` — not
preemptively.

## History

`docs/status-archive.md` holds the slice-by-slice narrative for Phase 3f
through the `v0.1.1` release and the Phase 5→6 housekeeping — the reasoning
captured in passing, moved out of this file 2026-09-09. Phase 7's own
narrative was appended 2026-09-11 at the Phase 7→8 housekeeping checkpoint.
Phase 6's and Phase 8's own narratives were both appended 2026-09-14 at the
Phase 8→9 housekeeping checkpoint — Phase 6's should have moved at the
Phase 6→7/8 checkpoint but was missed then. Phase 9's own narrative,
9d's resolution included, was appended 2026-09-15 at the Phase 9→10
housekeeping checkpoint. Phase 10's own narrative — 10a, the 10b spike, both
PRs and every review round, the manual-test session, and the 2026-09-16
deep-dive pass — was appended 2026-09-16 at the Phase 10→11 housekeeping
checkpoint. Phase 11's own narrative — 11a–11e, every review round, and both
manual-test sessions — was appended 2026-09-22 at the Phase 11→12
housekeeping checkpoint. Phase 12's own narrative — 12a–12r, the MCP move
to Phase 13, and its phase-index row — was appended 2026-09-29 at the Phase
12→13 housekeeping checkpoint. Phase 13's own narrative — 13a–13p, the
MCP server's removal, and its phase-index row — was appended 2026-10-02 at
the Phase 13 housekeeping checkpoint. Phase 14's own narrative — 14a–14e,
the 14e decision, and its phase-index row — was appended 2026-12-07 at the
Phase 14 housekeeping checkpoint. Per-phase detail
(plan, punch list, probe findings) is bundled in each
`docs/phases/phase-N.md`.

> Update this file when a slice lands, not just at phase boundaries — in the
> same PR that does the work. Keep it lean: it is the only file every session
> should need to open to know where to start. Put slice-by-slice detail in the
> phase file, and move a completed phase's narrative into `status-archive.md`
> at the between-phase boundary rather than letting this file grow without
> bound.

## Phase index

| Phase | Status | File |
|---|---|---|
| 0 — Repository foundation | ✅ done | `docs/phases/phase-0.md` |
| 1 — Auth & connection profiles | ✅ done | `docs/phases/phase-1.md` |
| 2a — Compute core & VS Code shell | ✅ done | `docs/phases/phase-2a.md` |
| 2b — Backend seam, dialects, job log & the pump (covers 2b and 2c) | ✅ done | `docs/phases/phase-2b.md` |
| 3 — Run Python (vertical slice) | ✅ **done, 3a–3f.** Finding 74 (interpreter banner / `>>>`) fully closed 2026-09-09 by Finding 93 — accepted and documented. | `docs/phases/phase-3.md` |
| 4 — Diagnostics | ✅ **done, 4a–4d.** Phase 4→5 housekeeping ran 2026-09-02 (`baacf3c`). | `docs/phases/phase-4.md` |
| 5 — Hardening & first release | ✅ **done — all slices merged; `v0.1.1` is the first published release.** Phase 5→6 housekeeping ran 2026-09-09 (see above). | `docs/phases/phase-5.md` |
| 6 — SAS Content explorer | ✅ **done — 6a–6e all merged.** SAS Content tree, open/save `FileSystemProvider`, create/rename/move/delete, drag-and-drop, favourites, recycle bin, Cut/Paste. Final PR [#162](https://github.com/Shai-Alit/sas-py-vscode/pull/162), squash `a74f756`. `npm run verify` green (1580 unit; coverage 95.57/95.51/95.26/95.57). Phase 6→7/8 housekeeping ran and closed 2026-09-11 (see above). | `docs/phases/phase-6.md` |
| 7 — Libraries and data viewer | ✅ **done — 7a–7d all merged 2026-09-11** (library/table tree, React+ag-grid data viewer with sort/filter/CSV export, table properties panel, Python↔library data exchange via `SAS.sd2df`/`df2sd`/`submit`). Final PR [#163](https://github.com/Shai-Alit/sas-py-vscode/pull/163), squash `7b32db0`. `npm run verify` green (1574 unit; coverage 95.62/95.54/95.38/95.62). Phase 7→8 housekeeping ran and closed 2026-09-11 (see above). | `docs/phases/phase-7.md` |
| 8 — CAS and SWAT | ✅ **done — 8a–8c all merged.** CAS browsing tree ([ADR-0033](docs/adr/0033-cas-adapter-shape.md)), authenticated CAS session helper, CAS tables in the data viewer via a `TableSource` abstraction ([ADR-0034](docs/adr/0034-table-source-abstraction.md)). Final PR [#171](https://github.com/Shai-Alit/sas-py-vscode/pull/171), squash `bb80b92`. `npm run coverage` green (1703 unit; coverage 95.92/95.46/95.75/95.92). Phase 8→9 housekeeping ran and closed 2026-09-14 (see above). Three post-merge fixes landed as [PR #173](https://github.com/Shai-Alit/sas-py-vscode/pull/173), squash `c2478bb`, merged 2026-09-14; its one deferred gap (tree icon refresh) was root-caused and fixed 2026-09-15 — `onDidChangeTreeData` matches a fired element by object identity, not `TreeItem.id` — and live-confirmed, so nothing from Phase 8 is carried forward. | `docs/phases/phase-8.md` |
| 9 — Notebooks | ✅ **done — 9a–9d all merged or decided, 2026-09-14/15.** ipynb-native execution, no `ms-toolsai.jupyter` dependency, against the notebook's own compute session ([ADR-0035](docs/adr/0035-notebook-gets-its-own-compute-session.md)); cell output via VS Code's own built-in `notebook-renderers` extension, `text/html` sanitized first ([ADR-0036](docs/adr/0036-notebook-html-output-is-sanitized.md)); Problems-panel diagnostics for a raised cell. 9d (export) scoped and dropped outright — ipynb's own portability and VS Code core's native per-output commands already cover it. Final PRs [#172](https://github.com/Shai-Alit/sas-py-vscode/pull/172)/[#176](https://github.com/Shai-Alit/sas-py-vscode/pull/176)/[#177](https://github.com/Shai-Alit/sas-py-vscode/pull/177), squash `6884e49`/`9eca850`/`fa7222f`. `npm run verify` green (1753 unit, 96.04/95.51/95.9/96.04); `npm run test:integration` green (433 passing). Phase 9→10 housekeeping ran and closed 2026-09-15 (see above). | `docs/phases/phase-9.md` |
| 10 — Viya environment awareness | ✅ **done — 10a and 10b both merged, 2026-09-15 and 2026-09-16** (local/remote diff + `Search environment` QuickPick; Pylance stub reflection via generated catch-all stubs and a managed `stubPath`, plus a "Restart Language Server" remedy). A 2026-09-16 deep-dive pass found and fixed the last shadowing gap after several review rounds — a generated stub could displace Pylance's own bundled typeshed (Finding 10.7, new `src/run/typeshedNames.ts`). Final PRs [#178](https://github.com/Shai-Alit/sas-py-vscode/pull/178)/[#182](https://github.com/Shai-Alit/sas-py-vscode/pull/182), squash `62cf217`/`2842722`. `npm run verify` green (1,814 unit; coverage 96.3/95.68/96.08/96.3); `npm run test:integration` green (454 passing). Phase 10→11 housekeeping ran and closed 2026-09-16 (see above). | `docs/phases/phase-10.md` |
| 11 — Remaining parity gaps | ✅ **done — 11a–11e all merged, 2026-09-17–21** (interactive window; CAS/SWAT SQL passthrough; pre-release bugs; CAS table properties/CSV export; session startup). AI-agent integration and CSV-guard research moved to Phase 12, 2026-09-22 ([ADR-0037](docs/adr/0037-ai-agent-integration-approach.md)). Three decided-to-build follow-ups (large-table confirmation for SAS library tables, a `CasProblem` for an oversized response, autoExec-error text) folded into Phase 12 as slice 12e, not started. Final PRs [#192](https://github.com/Shai-Alit/sas-py-vscode/pull/192)/[#193](https://github.com/Shai-Alit/sas-py-vscode/pull/193)/[#194](https://github.com/Shai-Alit/sas-py-vscode/pull/194)/[#195](https://github.com/Shai-Alit/sas-py-vscode/pull/195)/[#197](https://github.com/Shai-Alit/sas-py-vscode/pull/197)/[#199](https://github.com/Shai-Alit/sas-py-vscode/pull/199). `npm run verify` green (1,856 unit; coverage 96.38/95.85/96.16/96.38); `npm run test:integration` green (495 passing). Phase 11→12 housekeeping ran and closed 2026-09-22 (see above). | `docs/phases/phase-11.md` |
| 12 — AI-agent integration | ✅ **done — every slice merged, decided or moved, 2026-09-22–29.** Agent Skill, CSV formula guard, inline graphics ([ADR-0038](docs/adr/0038-every-run-is-wrapped-in-a-named-ods-destination.md)), session-poisoning fix ([ADR-0039](docs/adr/0039-every-job-switches-syntax-check-mode-off.md)), scheme rename for coexistence with the SAS extension ([ADR-0040](docs/adr/0040-every-uri-scheme-is-the-extensions-own.md)), Python startup snippet ([ADR-0041](docs/adr/0041-startup-snippet-is-a-separate-step-in-the-same-job.md)), reusable CAS connection, licence gate. 12o/12p (MCP server) moved to Phase 13 as 13l/13m. Final PR [#226](https://github.com/Shai-Alit/sas-py-vscode/pull/226), squash `7063b9c`. `npm run verify` green (2,018 unit; coverage 96.24/96.07/95.96/96.24); `npm run test:integration` green (544 passing). Phase 12→13 housekeeping ran and closed 2026-09-29 (see above). | `docs/phases/phase-12.md` |
| 13 — Feature completion | ✅ **done — every slice merged, decided, dropped or moved, 2026-09-30–10-02; the last planned phase.** SAS Content upload/download and Copy/Paste, notebook cell results and a DataFrame grid, the SAS Server view, the Commands view, a snippet library, polish. The MCP server was removed before any release ([ADR-0044](docs/adr/0044-the-mcp-server-for-claude-code-is-removed.md)). Final PR [#245](https://github.com/Shai-Alit/sas-py-vscode/pull/245), squash `1e92dbd`; released in `v0.1.6`, 2026-10-02. `npm run verify` green (2,307 unit; coverage 96.70/96.36/96.66/96.70); `npm run test:integration` green (647 passing). Phase 13 housekeeping ran and closed 2026-10-02 (see above). | `docs/phases/phase-13.md` |
| 14 — Workspace insight and concurrency | ✅ **done — 14a–14e all merged or decided, 2026-11-27–12-07.** Variables view ([ADR-0050](docs/adr/0050-variables-open-through-an-inspect-job.md)), Pylance "stub only" warning quieted, SAS Libraries and CAS trees refreshed by every run (ADR-0027 amended); 14e: no concurrency change, ADR-0012 stands. Final PR [#263](https://github.com/Shai-Alit/sas-py-vscode/pull/263), squash `cb4ba09`. `npm run verify` green (2,487 unit; coverage 96.96/96.41/96.44/96.96); `npm run test:integration` green (743 passing). Phase 14 housekeeping ran 2026-12-07 (see above). | `docs/phases/phase-14.md` |
| 15 — Session idle timeout and keep-alive | ✅ **done — 15a and 15b merged 2026-12-16.** Session idle timeout per connection profile or for all profiles (0–480 minutes), **Set Session Idle Timeout** command; keep-alive not built; ADR-0012 amended. Final PR [#282](https://github.com/Shai-Alit/sas-py-vscode/pull/282), squash `c68df17`. `npm run verify` green (2,533 unit; coverage 97/96.47/96.5/97). Phase 15 housekeeping ran 2026-12-16 (see above). | `docs/phases/phase-15.md` |
| 16 — Folder transfer in both directions | ✅ **done — 16a–16d merged 2026-12-16.** **Upload Folders...** ([ADR-0051](docs/adr/0051-folder-upload-merges-into-an-existing-folder.md)), multi-select **Download...**, drag-in from the OS, in both the SAS Content and SAS Server views. Final PR [#286](https://github.com/Shai-Alit/sas-py-vscode/pull/286), squash `f15eb82`. `npm run verify` green (2,551 unit; coverage 97.02/96.48/96.53/97.02); `npm run test:integration` green (823 passing). Released in `v0.1.10`, 2026-12-16. Phase 16 housekeeping ran 2026-12-16 (see above). | `docs/phases/phase-16.md` |

Each phase file bundles everything that phase needs: the plan section
(architecture, scope), the runbook punch list (commands, order, barriers), and
the relevant probe findings — so one file is normally all a session needs
beyond this index and the trimmed `RUNBOOK.md` / `PRODUCTION_PLAN.md` cores.

Phase 2b covers what were originally separate "2b" and "2c" labels in the
source runbook — they share one continuous command block in the original
document and don't split cleanly, so they're kept as one phase file here.
