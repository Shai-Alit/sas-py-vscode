# Architecture decision records

Short documents recording decisions that were not obvious, together with the
reasoning and the alternatives that were rejected. The code says *what* the system
does; these say *why* it does it that way, which is the part that gets lost.

## When to write one

When you settle an open decision from `PRODUCTION_PLAN.md` §6, when you choose
between approaches and the losing option was genuinely plausible, or when you
discover a constraint that forecloses an option someone would otherwise try again
later. Negative results count — "we tried X, here is why it doesn't work" saves
the next person the same week.

Not every decision needs one. If the answer is obvious to anyone who reads the
code, skip it.

## How

Copy the structure of an existing record: a status, a date, what it decides,
context, the decision, alternatives considered with the reason each was rejected,
and consequences — including the costs, not just the benefits. Number them
sequentially: `NNNN-short-slug.md`.

Records are **immutable once accepted**. If a decision is reversed, write a new
ADR that supersedes it and update the old one's status to `Superseded by ADR-NNNN`.
Editing history to look wiser than you were defeats the purpose.

If only *part* of an older record is reversed — one paragraph out of several
independent decisions the same ADR made — the new ADR should say so precisely
(`Supersedes: ADR-NNNN's "..." paragraph only`) rather than implying the whole
record is void, and the old ADR's status in the index below should name the
same scope rather than the blanket `Superseded by ADR-NNNN` phrasing. The old
paragraph itself is still never edited — only annotated with a pointer to
what replaced it, same as a full supersession. [ADR-0011](0011-choosing-where-python-runs.md)
and [ADR-0020](0020-run-target-defaults-to-local.md) are the first example of this.

## Index

| ADR | Title | Status |
|---|---|---|
| [0000](0000-repository-licence.md) | Repository licence: Apache-2.0 | Accepted |
| [0001](0001-extension-identity-and-configuration-namespace.md) | Extension identity and configuration namespace | Accepted |
| [0002](0002-workspace-trust-posture.md) | Workspace trust posture: limited | Accepted |
| [0003](0003-extension-host-target.md) | Extension host target: Node-only for now | Accepted |
| [0004](0004-documentation-toolchain.md) | Documentation toolchain: VitePress, external links swept not gated | Accepted |
| [0005](0005-supply-chain-policy.md) | Supply chain: no install scripts, advisories reviewed by identifier with an expiry | Accepted — amended 2026-09-29: every lockfile package's licence is checked against an allow-list fit for shipping, with named exceptions; amended 2026-12-17: `keytar` leaves `allowScripts` and two licence exceptions go (`@vscode/vsce` 4 dropped them) |
| [0006](0006-scanning-posture.md) | Scanning: CodeQL as a committed workflow, and a repo-local scanner for credential shapes | Accepted |
| [0007](0007-connection-profile-storage.md) | Connection profiles: separate storage, a versioned schema, and no secret in settings | Accepted |
| [0008](0008-auth-core-transport-and-security-deltas.md) | Auth core: a `fetch`-shaped transport port, and the security deltas from upstream `auth.ts` | Accepted — its "Viya 3.5 client-id path" section is superseded by [ADR-0022](0022-drop-viya-35-support.md) |
| [0009](0009-coverage-scope.md) | Coverage measures what the unit tier can reach, and the exclusion is a checked rule | Accepted |
| [0010](0010-compute-client-is-hand-written.md) | The Compute client is hand-written against the observed wire shape, not a vendored generated client | Accepted — amended 2026-10-01 by ADR-0047: the SAS Server view composes a session's files URL from a server path |
| [0011](0011-choosing-where-python-runs.md) | Where Python runs is a visible per-workspace target, not a reinterpretation of the run button | Accepted — its "Default: Viya" paragraph is superseded by [ADR-0020](0020-run-target-defaults-to-local.md) |
| [0012](0012-compute-session-lifetime-and-storage.md) | A compute session belongs to a workspace and a profile, and its id is a hint | Accepted — its "one session per (workspace, profile)" framing is narrowed by [ADR-0035](0035-notebook-gets-its-own-compute-session.md) to "one session per (workspace, profile, surface)"; its 900-second reaper is the default a session may now ask to change (Phase 15, amended 2026-12-16); everything else is unchanged |
| [0013](0013-signing-in-opens-a-session.md) | Signing in opens a compute session, and only from the command | Accepted |
| [0014](0014-python-is-submitted-as-an-uploaded-file.md) | Python is submitted as an uploaded file and run with `infile=`, not inlined in a `SUBMIT` block | Accepted — amended 2026-10-01 by ADR-0046: a notebook cell's unmodified file is compiled by a project-owned cell runner |
| [0015](0015-the-execution-backend-seam.md) | The execution backend seam takes opaque bytes and returns a streaming handle | Accepted — amended 2026-10-01 by ADR-0046: `ExecuteOptions` gains `displayResults`; amended 2026-10-01 by ADR-0048: `ExecuteOptions` gains `dataFrameGrid`, and `RichOutput` a grid arm; amended 2026-12-02 by ADR-0050: `ExecutionBackend` gains `inspect` |
| [0016](0016-api-contracts-are-checked-yaml.md) | API contracts are hand-written YAML, not shipped, and checked against the code in both directions | Accepted |
| [0017](0017-the-log-stream-is-a-self-driving-pump.md) | The log stream is a self-driving pump, driven by the log's own long poll | Accepted |
| [0018](0018-the-node-baseline.md) | The Node baseline is derived from `engines.vscode`, not chosen | Accepted — amended 2026-12-01: macOS on Node 24 leaves pull requests; amended 2026-12-07: both macOS legs leave pull requests and run on pushes to `main` |
| [0019](0019-rich-output-is-captured-by-diffing-the-working-directory.md) | Rich output is captured by diffing the session's working directory | Accepted — amended 2026-09-24 by ADR-0038: the ODS body file is captured by name, apart from the diff; amended 2026-10-01 by ADR-0048: the whitelist admits `pyviya_<id>_grid.json` |
| [0020](0020-run-target-defaults-to-local.md) | The run target defaults to Local, not Viya | Accepted |
| [0021](0021-result-panel-webview.md) | The result panel: a singleton CSP-locked `WebviewPanel`, a buffered message protocol, and a ported DOM layer | Accepted |
| [0022](0022-drop-viya-35-support.md) | Viya 3.5 support is dropped | Accepted |
| [0023](0023-release-publishing.md) | Releases publish from a tag to the VS Marketplace and Open VSX | Accepted — its Marketplace-auth decision is amended 2026-09-04: `--oidc` has no policy-registration UI, so the release uses `vsce publish --azure-credential` (see the ADR's own amendments) |
| [0024](0024-notebooks-are-ipynb-native.md) | Notebooks are ipynb-native, not a bespoke format | Accepted |
| [0025](0025-shared-wire-layer.md) | Hypermedia link and error-envelope helpers move to a shared `src/wire/` layer | Accepted |
| [0026](0026-content-adapter-shape.md) | The SAS Content adapter is one concrete class — no factory, no `ContentModel`, no `sortBy` | Accepted |
| [0027](0027-library-adapter-shape.md) | `LibraryAdapter` is one concrete class, session-scoped through `ComputeSessionManager`, not a self-owned connection | Accepted — amended 2026-09-09: no lazy connect, an explicit not-connected state; amended 2026-12-04 (slice 14d): the tree follows the active editor's session, the notebooks' included, and keeps each library's detail between refreshes |
| [0028](0028-data-viewer-is-react-and-ag-grid.md) | The data viewer webview is React + ag-grid-community, not a hand-rolled grid; the dependency stays dev-only | Accepted |
| [0029](0029-sort-view-lifecycle.md) | A server-side sort view is created once per (sort, filter) state and reused across pagination, not recreated per page | Accepted |
| [0030](0030-delete-recycles-content-items.md) | "Delete" recycles a recyclable SAS Content item with no prompt; only an unrecyclable one is permanently deleted behind a modal | Accepted |
| [0031](0031-content-folder-resource-uri.md) | Every SAS Content tree item gets a `resourceUri`, folders included, to fix native drag-and-drop | Accepted — amended 2026-09-11: a live retest disproved the drag-and-drop fix; the `resourceUri` change is kept for its own, narrower reasons (see the ADR's own amendment); amended 2026-09-27 by ADR-0040: its schemes are renamed `pythonOnViyaContent*` |
| [0032](0032-content-cut-paste.md) | Right-click Cut/Paste ships as a SAS Content move interaction, alongside drag-and-drop | Accepted — amended 2026-10-01 by ADR-0045: the clipboard also holds a copied item |
| [0033](0033-cas-adapter-shape.md) | `CasAdapter` is one concrete class built the way `ContentAdapter` is (endpoint plus token, no session), not the way `LibraryAdapter` is | Accepted |
| [0034](0034-table-source-abstraction.md) | The data viewer panel is generalized behind a `TableSource` interface, not forked or forced through `LibraryAdapter`'s view machinery | Accepted |
| [0035](0035-notebook-gets-its-own-compute-session.md) | A notebook cell runs against its own compute session, not Run File's — `PROC PYTHON` has one interpreter namespace per session, so the two surfaces cannot safely share one | Accepted |
| [0036](0036-notebook-html-output-is-sanitized.md) | A notebook cell's `text/html` output is sanitized before render, not CSP-locked — this surface has no webview of its own to set a policy on | Accepted — amended 2026-09-24 by ADR-0038: `<svg>` is dropped with its subtree |
| [0037](0037-ai-agent-integration-approach.md) | Ship an Agent Skill now (Option A); spike an in-process MCP server reachable by Claude Code before committing to it (Option C); hold, defer, or decline the rest | Accepted — amended 2026-09-30 by ADR-0044: the Option C line of work ends, and no MCP work is planned |
| [0038](0038-every-run-is-wrapped-in-a-named-ods-destination.md) | Every run is wrapped in a named ODS HTML5 destination so `SAS.show()` output is shown; its body file has a fixed name and is captured apart from ADR-0019's diff | Accepted — amended 2026-09-25 by ADR-0039: two syntax-check recovery lines now precede the wrapper (three since 2026-12-17); amended 2026-09-30 by ADR-0043: notes are off around it |
| [0039](0039-every-job-switches-syntax-check-mode-off.md) | Every job switches SAS syntax-check mode off (and undoes a SAS-set `OBS=0`) before anything else runs, so one failed SAS step cannot poison the session | Accepted — amended 2026-12-17: the prefix first puts back a log a failed `SAS.sd2df` left redirected |
| [0040](0040-every-uri-scheme-is-the-extensions-own.md) | Every URI scheme this extension registers starts with `pythonOnViya`, never with a name the SAS extension uses, so the two can both activate | Accepted |
| [0041](0041-startup-snippet-is-a-separate-step-in-the-same-job.md) | The Python startup snippet runs as its own `PROC PYTHON` step in the same job as the restart it survives; the user's file stays unmodified | Accepted — amended 2026-09-30 by ADR-0043: a run's job turns notes off and restores the session's setting after; amended 2026-10-01 by ADR-0046: a notebook cell's job gains a figure-flush step after the user's; amended 2026-12-17 by ADR-0052: a run's restart moves into a new step ahead of the snippet's |
| [0042](0042-a-local-mcp-server-for-claude-code.md) | The MCP server for Claude Code is hand-written for the legacy protocol era, off by default, bound to `127.0.0.1`, and reads a per-start secret from a file in the workspace's extension storage | Superseded by ADR-0044: removed 2026-09-30, before any release |
| [0043](0043-every-run-turns-sas-notes-off.md) | Every run turns SAS notes off while it runs and restores the session's setting after, so a `SAS.submit()` graph cannot turn the run's output into dropped `note` lines | Accepted |
| [0044](0044-the-mcp-server-for-claude-code-is-removed.md) | The MCP server for Claude Code is removed before any release, and no MCP work replaces it; the agent skill stays | Accepted |
| [0045](0045-content-copy-paste.md) | Copy shares Cut's clipboard; a file is copied on the server, a folder by recreating it, and a taken name becomes `{base}_Copy{n}{ext}` | Accepted |
| [0046](0046-notebook-cells-display-their-result.md) | A notebook cell displays its last expression and its open figures, as a Jupyter cell does: a cell runner compiles the unmodified file, and a separate step saves open figures | Accepted — amended 2026-10-01 by ADR-0048: a trailing DataFrame is written as a grid payload before the display protocol is tried |
| [0047](0047-sas-server-view-composes-file-paths.md) | The SAS Server view composes a session's files URL from a server path, for its root and for an open file; it borrows the run session and sends the real `ETag` | Accepted |
| [0048](0048-a-trailing-dataframe-is-a-sortable-grid.md) | A notebook cell shows a trailing DataFrame as a sortable grid, from a payload the cell runner writes; the cell output carries the grid and pandas' HTML | Accepted |
| [0049](0049-account-label-names-the-deployment.md) | An account's label names the deployment as well as the person, and a session from a silent lookup is checked against the endpoint before its token is used | Accepted |
| [0050](0050-variables-open-through-an-inspect-job.md) | A variable opens through a small inspect job in its own session, and the Variables view is a webview table | Accepted — amended 2026-12-03 (slice 14c-iii): an inspection's request and answer travel as macro variables, small values ride back with each run, and answers are cached until the next run |
| [0051](0051-folder-upload-merges-into-an-existing-folder.md) | An uploaded folder merges into a folder of the same name, as the target matches names; a file already there is never replaced | Accepted — covers drag-in from the OS too (16d, amended 2026-12-16) |
| [0052](0052-every-run-shows-the-data-transfer-log.md) | Every run turns `sas2py`'s data-transfer log hiding off with `SAS.hideLOG(False)`, in a step that also does the run's restart, so a failed `sd2df` shows its own error | Accepted |
