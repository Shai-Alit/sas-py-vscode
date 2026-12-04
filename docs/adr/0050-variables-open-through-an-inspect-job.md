<!-- Copyright © 2026, Sean Ford and the Python on Viya contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# ADR-0050 — A variable opens through a small inspect job in its own session, and the Variables view is a webview table

- **Status:** Accepted; amended 2026-12-03 (slice 14c-iii, below)
- **Date:** 2026-12-02
- **Decides:** how the Variables view looks inside a value the last run
  left: a container's children, a DataFrame's columns and rows. Also what
  the view itself is built from.
- **Amends:** [ADR-0015](0015-the-execution-backend-seam.md):
  `ExecutionBackend` gains `inspect`, under the same busy contract as
  `execute`
- **Constrained by:** [ADR-0012](0012-compute-session-lifetime-and-storage.md)
  (a second submission is refused, not queued),
  [ADR-0014](0014-python-is-submitted-as-an-uploaded-file.md) (Python reaches
  the interpreter as an uploaded file), and
  [ADR-0028](0028-data-viewer-is-react-and-ag-grid.md) (the React and
  ag-grid webview build)
- **Executed in:** slice 14c-ii (the "14c-ii scoped" Runbook entry in
  [`docs/phases/phase-14.md`](../phases/phase-14.md))
- **Evidence:** Findings 14.11, 14.12, 14.14 and 14.15 in that file;
  the amendment, Findings 14.16–14.21

## Context

14c's Variables view lists each global's name, type, size and a short
value, from a snapshot that rides at the end of every run. Sean wanted a
table like Spyder's variable explorer, where a double-click opens a
variable: a DataFrame as a whole table, and a dict, list or other nested
value level by level. A snapshot cannot carry a whole frame or every level
of a nested value, so opening one needs a request to the session after the
run.

Two things are fixed by the platform:

- A `TreeView` row has a label and one line of description, with no
  columns, and VS Code gives a tree item no double-click event
  (microsoft/vscode#27823).
- The namespace exists only in the compute session that ran the code. Run
  File's and a notebook's are different sessions (ADR-0035).

## Decision

1. **The sidebar is a webview view.** It shows Name, Type, Size and Value
   columns, sorts locally, and opens a row on double-click or Enter. It is
   built with the data viewer's React and ag-grid stack (ADR-0028), as a
   bundle of its own (`dist/webview/variables.js`), under the data viewer's
   Content-Security-Policy. 14c's model, its notes and its following of
   the active editor are unchanged.

2. **Opening is an inspect job in the session that ran the code.** A run
   hands the view its backend along with its snapshot
   (`VariablesSink.runEnded`), so a request always reaches the session
   whose namespace was listed, and opening a variable never starts a
   session. `ExecutionBackend.inspect(request, signal)` runs one small job:
   a fixed helper reads a JSON request from a fileref and writes its answer
   to a file beside it, read back and deleted. It is the shape
   `probeRuntime` already has. A file, not a macro variable, because a page
   of rows is past Finding 14.11's cap (Finding 14.15).

3. **The request is data, never code.** The global's name, the path below
   it, the sort and the filter reach Python only as JSON the fixed helper
   parses. A path is a list of positions in each container's own order, not
   keys, so integer and tuple keys need no encoding. The answer echoes the
   request's id, so a file an earlier inspection left behind is never read
   as this one's.

4. **It never calls the user's code**, by 14c's rules: types by identity,
   names through `type`'s own descriptors, children only of built-in
   containers matched exactly. A frame's cells come only from built-in
   values, pandas' and NumPy's own scalars and the standard library's dates
   and decimals. Anything else is written, and sorted, as `<TypeName>`.
   The one exception is the filter, which the user typed.

5. **A container opens in an editor tab**: its children as the same table,
   with a breadcrumb, and a double-click on a child container goes a level
   deeper in that tab. **A DataFrame, Series or 1-D or 2-D `ndarray` opens
   in the data viewer** through a new `TableSource` that pages from pandas,
   one job per page, sorted and filtered there. Its filter box takes a
   pandas `DataFrame.query()` expression, and says so. Nothing is copied to
   `WORK`. A viewer runs its inspections one after another, because the
   grid asks for two blocks at once and the session takes one.

6. **A request during a run is refused**, as ADR-0012 refuses any second
   submission. An open tab does not reload itself after a run. It offers
   Refresh, because a reload started the moment a notebook cell ends would
   take the session ahead of the next cell of a Run All, which would then be
   refused as busy. A data viewer revealed between two cells still reads
   its first page and can take that gap; the next cell is then refused as
   busy, which is rare and visible.

## Alternatives considered

- **Copy the frame to `WORK` with `SAS.df2sd` and open that.** It reuses
  the library data viewer as it is, but copies the whole frame on every
  open, loses the index, fails on mixed or nested object columns, and
  leaves a table behind. Paging from pandas costs about 1.7–2.1 s a page on
  a million-row frame (Finding 14.15), which is acceptable.
- **The macro variable 14c uses.** One request instead of four, but a
  page of rows does not fit under its cap, and two transports would be
  twice the code.
- **VS Code's notebook Variables panel.** `NotebookController.
  variableProvider` is still proposed API, which a Marketplace extension
  cannot use, and it would cover notebooks only.
- **Queue a request behind a run.** The server would allow it (Finding
  14.3), but queueing belongs to 14e's concurrency decision.

## Consequences

- `ExecutionBackend` has one more method, under the existing busy
  contract. An inspection holds the busy guard for about half a second plus
  the read, so a Run started in that window is refused as busy.
- Run File restarts the interpreter on every run, so a tab or a data
  viewer opened on Run File's variables reads the new namespace after the
  next run. A frame whose columns changed answers "changed" rather than
  place values under the old headers.
- A container lists at most 1,000 children and counts the rest. A page is
  at most 1,000 rows.
- An open data viewer is not refreshed by a run. Pages it already holds
  stay as they were read, and pages it reads later come from the new
  namespace. A tab, by contrast, offers Refresh and opens nothing until
  then, since a position into a stale listing may point elsewhere.
- Closing a tab or viewer mid-inspection cancels the job on the server, as
  Cancel does for a run. There is no time limit of its own.
- Notebooks share one interpreter per profile (ADR-0035), so a notebook's
  tab can show a value another notebook changed. It shows what is there
  now, under the labels the helper read now.

## Amendment — 2026-12-03 (slice 14c-iii): the request and answer travel as macro variables

**Why.** Opening a small dict took about 3 s and a frame three times that
(Finding 14.16). Python's share was milliseconds; the rest was about ten
requests: the request's fileref write, a log drain to find the job's end,
the `SYSCC` read and the four-request file read.

**What changes**, decided by Sean, 2026-12-03:

1. **Decision 2's transport.** The request travels in the job request's
   `variables`, base64 of its JSON, since `;` arrives as a space (Finding
   14.18); there is no request fileref. The job's end is a long poll on its
   `state` with the create response's ETag (Finding 14.17). The answer and
   the step's `SYSCC` come back in up to ten 60,000-byte macro variables,
   read in one request (Finding 14.17), so Finding 14.11's single-variable
   cap no longer rules a macro variable out. Only an answer past ten
   chunks goes to the file, which is read and deleted as before. The log is
   read only when the helper fails. Each inspection is still one job in
   the session that ran the code, under the same busy contract.
2. **Not every open is a job.** After its snapshot, a run sends back the
   children of small built-in containers and the first 100 rows of small
   frames, 64 KB in all (Finding 14.21), read with the snapshot in the
   same request. Each surface keeps every answer it has seen, these
   included, until the next run in its session. Notebooks on one profile
   share a session (ADR-0035), so a run in any of them starts every one's
   cache afresh. A frame's answer carries its first 200
   rows, so opening one is one job.
3. **A `summary` request**, per column of a frame, under decision 4's
   rules: an `object` column gets counts only.

**What does not change.** Decisions 1, 3, 4, 5 and 6 stand: sorting and
the query still run in pandas on the server (their answers are now kept),
a request during a run is still refused, and a tab still offers Refresh
rather than reloading. The two follow-ups recorded in 14c-ii, queueing
inspections and refreshing an open data viewer, remain open.

**Consequences.**

- A value seen once opens again with no job until the next run, and
  going back up a container's breadcrumb or repeating a sort is
  immediate.
- The kept answers are bounded at 16 million characters per surface, oldest
  dropped first, and are dropped with the next run in the surface's
  session.
- A run's job does a little more: about 50 ms of Python, checked between
  values (a frame that cannot fit is skipped before it is described), and
  up to two more macro variables. Its own result is unaffected; a failure there costs only
  the sent-back values.
