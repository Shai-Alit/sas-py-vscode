# Phase 14 — Workspace insight and concurrency

Bundled for this phase: plan section, runbook punch list, and probe
findings. See `STATUS.md` for where this fits in the overall project,
and the trimmed `PRODUCTION_PLAN.md` / `RUNBOOK.md` at the repo root
for cross-cutting material (architecture, quality gates, the per-slice
loop, conventions).

> **Opened 2026-11-27 (Sean's own call), from a user request.** Phase 13
> was the last planned phase (`PRODUCTION_PLAN.md` §8's 2026-10-02
> amendment): a new phase starts only if Sean adds features. A user asked
> for two things — a way to stop Pylance underlining packages that exist
> only on Viya, and a variable/object viewer — and Sean added both, plus
> research into letting more than one thing happen at once, modelled on how
> a separate application (GEARS) runs work in parallel as Viya background
> jobs. **F1 (the native-SQL helper) is not part of this phase.** It was
> moved to "a Phase 14" on 2026-10-01 before any Phase 14 existed
> (`phase-13.md`'s "F1 moved to Phase 14" entry); that earmark does not
> carry over unless Sean adds it.

---

## Plan

### Phase 14 — Workspace insight and concurrency

**Requirement across this phase (Sean, 2026-11-27): the views that show
what a run produced refresh themselves when a user runs code.** That is the
Variables view (14c, new) and the SAS Libraries tree (Phase 7, refreshed by
14d). A user who runs Python that creates or changes a variable, a `WORK`
table, a table in a library on a mounted directory or a database, or a
libref of its own, sees the change when the run ends, without pressing
Refresh. Today the libraries tree refreshes only on connect, profile
change, sign-out and its Refresh button (`src/data/dataExplorer.ts`), and
nothing in the run path tells it a run ended.

1. **14a — Scoping and probes.** This file: the plan, Findings 14.1–14.10,
   and the concurrency decision put to Sean. Docs only.
2. **14b — Quiet the remaining "stub only" warning.** Phase 10's stub sync
   turns a red `reportMissingImports` into a yellow
   `reportMissingModuleSource` (`docs/python-environment.md`). When it
   writes `python.analysis.stubPath`, it also writes
   `python.analysis.diagnosticSeverityOverrides.reportMissingModuleSource:
   "none"` — merged into whatever that object already holds, and only when
   no scope already sets that key, the same rule
   `src/run/stubPathSetting.ts` applies to `stubPath`. Governed by the
   existing `pythonOnViya.pylanceStubs.enabled`; whether it needs its own
   setting is the slice's first question. Trade-off, documented in
   `docs/python-environment.md`: the override also hides the warning for a
   package that is genuinely only half-installed locally. *Small.*
3. **14c — A Variables view.** A sidebar tree listing the user's Python
   globals — name, type, shape or length, size, and a short value — for the
   surface the active editor belongs to (Run File's session or the
   notebook's, ADR-0035). Design, settled by the probes below:
   - **Captured by every run, not fetched.** A fixed, extension-authored
     helper runs as its own step at the end of every Run File and notebook
     job, the same way `PYVFLUSH` does (`src/backend/cellRunner.ts`), so a
     run's snapshot arrives with the run and the view refreshes with no
     extra round trip (Finding 14.7). It is not a separate "refresh"
     request, so it never meets the one-run-at-a-time refusal.
   - **Never calls user code.** No `repr()` of an arbitrary object, no
     `__len__` on anything but built-ins and known array types: a user
     `__repr__` can be slow or have side effects (Finding 14.7's `Thing`).
     DataFrames and arrays report shape and bytes, not values.
   - **Hides the interpreter's own names** — `SAS`, `sas2py`, `sys` and
     the dunders a fresh `PROC PYTHON` interpreter starts with (Finding
     14.8) — and removes its own name when it finishes, as the cell runner
     already does (Finding 13.16).
   - **Run File restarts the interpreter on every run**
     (`freshNamespace: true`), so its view shows the end state of the last
     run; a notebook's shows the live, accumulating namespace.
   - **Expanding an item** (a dict's keys, a DataFrame's head, opening a
     DataFrame in the data viewer) is a small on-demand job in the same
     session. While a run is in flight, the view shows the last snapshot,
     marked stale; whether an expand request is refused or queued is part
     of the concurrency decision below (Finding 14.3).
   - **VS Code's own notebook Variables panel is not an option.**
     `NotebookController.variableProvider` is still a proposed API
     (`vscode.proposed.notebookVariableProvider.d.ts` on VS Code `main`,
     checked 2026-11-27; absent from the stable `vscode.d.ts`), and a
     Marketplace extension cannot use proposed API. A tree view it is.
   - **Open before building:** how the snapshot travels back — a macro
     variable read through the session's `variables` relation
     (`src/compute/variables.ts`, one request) or a file in the working
     directory excluded from ADR-0019's rich-output diff — and the size
     cap that follows from it. Neither size limit has been probed.
   *Medium.*
4. **14d — The SAS Libraries tree refreshes itself after a run.** Same
   mechanism as 14c: a fixed step at the end of every Run File, notebook
   and interactive-window job reads the run session's own
   `dictionary.libnames` and `dictionary.members`, so the answer covers
   `WORK`, librefs the user's code assigned (`SAS.submit("libname …")`),
   and tables written to a mounted directory or a database, as of the
   moment the run ended. The tree updates from it, re-reading only what
   changed. Needs a "run settled" event from the run path, which does not
   exist yet — both views consume it.
   - **Amended 2026-12-04 (Sean):** no fixed step. When a run ends, the
     tree re-reads through its own REST relations, reusing each library's
     detail it has already read (Finding 14.22), and the CAS tree refreshes
     on the same event. See the Runbook entry "14d".
   - **Which session the tree shows: the active editor's (decided, Sean,
     2026-11-27).** Today it reads only Run File's session
     (`src/extension.ts` passes `sessions`, not `notebookSessions`), so a
     table a notebook writes to `WORK` never appears, even after Refresh —
     an existing gap, not new. From 14d the tree follows the active
     editor's surface — the notebook's session when a notebook is in
     front, Run File's otherwise — as the Variables view does.
   - **The CAS tree** reads CAS directly with no compute session, so
     Python that changes a CAS table through `swat` is not visible to a
     `dictionary` read. Refreshing the CAS tree on the same event is
     cheap; whether it is in scope is part of this slice's first step.
   - **Reading at run end is safe; reading mid-write is not (Finding
     14.10).** Another session sees a finished write to a shared
     directory at once, so a refresh when the run settles shows the
     truth. A table being *rewritten* answers `400`, `errorCode 5316`
     (*A lock is not available*), immediately rather than hanging; a
     table being *created* is simply not listed until it is done. Any
     read that can overlap a write — a manual Refresh while another
     session or a background job writes, or option A's utility session
     — shows 5316 as "being written", not as a failure.
   *Medium.*
5. **14e — Concurrency: the decision.** An architecture-level change
   (`CLAUDE.md`, "Treat architecture-level changes as a deliberate event"):
   ADR-0012 (amended by ADR-0035) holds one session per (workspace,
   profile, surface) and refuses rather than queues a second submission.
   Three ways to let more happen at once were researched, against GEARS's
   implementation and this deployment:

   | Option | Gives | Cost / catch | Evidence |
   |---|---|---|---|
   | **A. A utility session** per profile, for side work | Browsing pre-assigned libraries, the data viewer, Show/Search Environment, and table properties keep working during a run, instead of hanging on the busy session (Finding 7.3) | A second SAS process per profile (~8.7 s to start, 900 s idle reaper). It sees neither the run session's `WORK`, nor librefs the user's code assigned, nor its Python namespace, and no session tells another that anything changed — so it does **not** keep the views current; 14d does that from the run session itself | 14.1, 14.2 |
   | **B. Run in Background** via Job Execution | Several `.py` runs at once, each in its own fresh session; they outlive VS Code; progress readable live from the job's compute session | No shared namespace (a background run is like Run File, never like a notebook); ~10 s overhead per run; a running Python statement cannot be killed (Finding 14.5), so Cancel takes effect only when the current statement ends | 14.4, 14.5, GEARS F3.0.32–33 |
   | **C. SAS/CONNECT helpers** inside one run (GEARS's fan-out) | Parallelism inside one program | **Blocked on this deployment:** a helper runs in `LOCKDOWN` without `AMS=PYTHON` and cannot start PROC PYTHON (Finding 14.6). Needs a Viya administrator change; not buildable here | 14.6, GEARS F3.0.48–49 |

   **Recommendation: B, then A; not C.** 14c and 14d already give the
   "see what my run did" experience without any concurrency, so A shrinks
   to browsing pre-assigned libraries during a long run, with contents only
   as fresh as their last listing — useful, but smaller than it first
   looked. B is the GEARS idea that does transfer — the background job, not
   the helpers — and fits long, independent scripts. C waits on an
   administrator. Sean reviews and decides; the decision becomes an ADR
   amending ADR-0012, and only then are 14f (B) and 14g (A) scoped into
   slices.

   **Decided 2026-12-07 (Sean): none of them.** See the Runbook entry
   "14e decided — no concurrency change".

   Lessons from GEARS that apply whichever is chosen: one writer for shared
   state (here, the extension, never two sessions racing on one file); a
   limit on every wait; no automatic retry of anything that costs money or
   runs user code twice; and log lines a program parses are an interface,
   tagged and kept stable.

### What this phase does not cover

- **A per-user session limit.** Four sessions at once succeeded (Finding
  14.1) and GEARS measured six Job Execution jobs at once on another
  deployment (F3.0.33); the ceiling was not looked for.
- **The extension's own OAuth client and Job Execution.** Every probe here
  used a personal OAuth client's token. Whether the token the extension
  obtains carries Job Execution access is unprobed and must be checked
  before Run in Background builds anything.
- **Reading a finished Job Execution job's log file.** A completed job
  carried a `logLocation` but the probe's read of it found none of its
  markers; the live compute-job log did work (Finding 14.4). The Run in
  Background slice settles which one it reads.

---

## Runbook

### 14a scoped and probed, 2026-11-27

Sean opened Phase 14 from a user request (see the note at the top). This
session read the GEARS runner's design (`docs/design/ws0-foundations.md`
§3.1–3.2 and findings F3.0.32–F3.0.63 in that repository) and probed this
project's test deployment, verde. Probes P1–P5 created and deleted their own
compute sessions and Job Execution jobs with Sean's approval; a sweep
afterwards found only the two sessions that existed before, and no
`pyviya-probe14*` jobs. Every hostname, address and service identity was
scrubbed from what is recorded here.

- ☑ 14a — scoping and probes (Findings 14.1–14.10).
- ☑ 14b — the severity override
  ([PR #258](https://github.com/Shai-Alit/sas-py-vscode/pull/258), squash
  `59788f3`, merged 2026-12-01).
- ☑ 14c — the Variables view, refreshed by every run (snapshot through a
  byte-capped macro variable, Findings 14.11–14.13;
  [PR #260](https://github.com/Shai-Alit/sas-py-vscode/pull/260), squash
  `ef21af6`, merged 2026-12-02).
- ☑ 14c-ii — a Spyder-style Variables table: a sortable grid in the
  sidebar, and a double-click that opens a variable (ADR-0050, Findings
  14.14–14.15; manual items 14.13–14.20 pass;
  [PR #261](https://github.com/Shai-Alit/sas-py-vscode/pull/261), squash
  `8a8cbf5`, merged 2026-12-03).
- ☑ 14c-iii — opening a variable made fast enough to use: the request
  and answer travel as macro variables, values ride back with each run, a
  cache per surface, plus a name filter, hide options, a right-click menu
  and a column summary (ADR-0050 amended, Findings 14.16–14.21; manual
  items 14.21–14.28 pass;
  [PR #262](https://github.com/Shai-Alit/sas-py-vscode/pull/262), squash
  `513078b`, merged 2026-12-04).
- ☑ 14d — the SAS Libraries tree refreshed by every run, following the
  active editor's session (decided), and the CAS tree with it; probes P6
  and P16 done (Findings 14.10, 14.22); manual items 14.29–14.31 pass;
  [PR #263](https://github.com/Shai-Alit/sas-py-vscode/pull/263), squash
  `cb4ba09`, merged 2026-12-07.
- ☑ 14e — decided 2026-12-07 (Sean): none of A, B or C. ADR-0012 stands
  unchanged, so no ADR is written. See the Runbook entry "14e decided".

**Added 2026-11-27, same session (Sean):** both views refresh themselves
when a user runs code — the requirement at the top of the Plan, and slice
14d. Writing it down surfaced an existing gap: the libraries tree reads
only Run File's session, so a notebook's `WORK` tables never appear. Sean
agreed the tree follows the active editor's session, and approved probe
P6, which created a folder at the top of the shared file share, wrote to it
from one session and read from another, then deleted the folder
(`fdelete` `0`, `fileexist` `0` afterwards) and both sessions (Finding
14.10).

### 14b — the "stub only" warning is quieted, 2026-11-28 to 2026-12-01

When the stub sync writes a tree, it also sets
`python.analysis.diagnosticSeverityOverrides.reportMissingModuleSource` to
`"none"` at workspace scope. It does this only if no scope (workspace
folder, workspace or user) already sets that rule, and it keeps any other
rules already in the workspace object. A value that is not an object gets
a log line naming its scope and is left alone. The logic is
`src/run/severityOverrideSetting.ts`, behind a two-method port, so the unit
tier covers the decision, the merge and both failure paths. The
adversarial pass before the push moved the logic there and added the
unreadable-value log line (`80b132a`).

Manual items 14.1–14.5 (`docs/dev/manual-tests/phase-14.md`) pass, but
only after the procedure was rewritten twice. The first version made the
tester create folders and settings by hand. Its git-based reset deleted
the untracked 14.2 fixture. And its test file imported a package without
using it, so Pylance's own unused-import warning looked like the warning
under test. The procedure now uses ready-made folders under
`docs/dev/manual-tests/fixtures/phase-14/` and a `reset.mjs` that removes
only what a refresh creates. It also checks that the stubs and `stubPath`
were written before judging the squiggle.

### 14c — the Variables view, 2026-12-01

Probes P7 and P8 (Sean's approval; each in its own throwaway session,
deleted afterwards, read back `404`) settled the plan's open question,
how the snapshot travels back (Findings 14.11–14.12). Sean chose the
macro variable, capped in Python at 32,000 bytes: two small reads per run
(the step's saved `SYSCC`, then the snapshot), against a `getFile` plus a
conditional `deleteFile` for a file. The cap
matters more than the probe expected. Past 65,534 bytes `SAS.symput`
raises nothing in Python but sets `SYSCC` to 1012, which would fail the
user's run.

`src/backend/variablesSnapshot.ts` holds the helper, its step and the
parser, with no `vscode` import. The step runs last in every Run File, Run
Selection and notebook job, after the figure flush. It saves and restores
`SYSCC` the way the flush does, and clears the macro variable first, so a
failed helper never leaves an earlier run's list behind.
`procPython.ts` uploads the helper once per connection, keeps its log
lines out of the run's output, and reads the snapshot only when the step's
`source` echo was seen. Every capture failure goes to the log and none
changes the run's result. `ExecuteOptions.captureVariables` and
`ExecutionOutcome.variables` carry it across the seam. The snapshot's types
live in `backend.ts`, because the webview build reads that file and must
not reach `../compute/job`.

The view (`src/variables/`) shows one surface at a time, chosen by the
active editor: Run File's session for a Python file, a notebook's own for
a notebook (ADR-0035). A run in flight, or one that delivered no snapshot,
leaves the last list on screen with a note. `model.ts` holds the state and
presentation and is unit-tested. `variablesView.ts` is excluded from unit
coverage and covered by an integration suite.

Expanding a row (a dict's keys, a DataFrame's head) is not in this slice.
It is a job of its own in the same session, so whether it is refused or
queued during a run belongs to 14e's concurrency decision (Finding 14.3).

The adversarial pass before the push (a subagent, at Sean's request) raised
ten findings; each was checked against the code and all were taken. The one
that mattered: the helper's boundary ended the flush's lines, and the
flush's result was read only while still inside them, so in every notebook
cell a failing figure save went unreported and a successful one logged a
false warning. `procPython.ts` now keeps a separate `flushSeen` flag. The
helper now compares types by identity only and reads their names through
`type`'s own descriptors, so a metaclass's `__eq__` or `__getattribute__`
is never called. It lists each name inside a `try`, so `len(range(2**64))`
no longer stops the whole snapshot. It skips an oversized entry rather than
stopping at it. Reset Python State, sign-out and a profile switch now empty
the view. A run cancelled during the read no longer logs a warning. A new
integration suite, `variables-helper.test.ts`, runs the helper under a real
Python against the review's cases, since the unit tier does no I/O.

`npm run verify` green (2,393 unit; coverage 96.79/96.44/96.63/96.79);
integration tier green (680 passing); `npm run check:docs` green. Manual
items 14.7–14.12 (`docs/dev/manual-tests/phase-14.md`) pass (Sean,
2026-12-02). 14.6 was first ticked too, but `frame` and `series` showed no
shape or size. Probe P10, run for the next slice, found why: verde's pandas
3 reports its classes' module as `pandas`, and the helper matched only
`pandas.` and longer (Finding 14.13). The helper now matches both, a new
integration case covers both module names and a lookalike, and 14.6's
hover expectation names both. 14.6 passes on the fixed build (Sean,
2026-12-02).

PR #260's reviews: Codex's one blocking finding on the first push (the
Variables sink bound to `createNotebookExecutionHandlers`'s `diagnostics`
parameter) was wrong on inspection. The call passes `undefined` for
`diagnostics` and the sink fifth, and 14.8 passes. It was answered on the
thread, unchanged. Codex passed the second push. The Claude reviewer raised
one nit: `notebookLabel`'s `catch` in `variablesView.ts` falls back to the
raw surface key without a comment saying why. It is carried into 14c-ii,
which rewrites that file, rather than spending a CI cycle on a comment.
Merged 2026-12-02 as squash `ef21af6`.

### 14c-ii decided, probes P9 and P10, 2026-12-02

Sean wants more than 14c's flat list: a table like Spyder's variable
explorer, where a double-click opens a variable. That matters most for a
DataFrame (the whole table) and for dicts and nested values, which a
one-line preview cannot show. He decided it is its own slice, after 14c
merged. What was established, for the scoping that starts the slice:

- **A tree view cannot do it.** A `TreeView` row is a label and one line of
  description, with no columns, and VS Code gives a tree item no
  double-click event (single click, inline actions and context menus only;
  microsoft/vscode#27823). The Jupyter extension's variable explorer was a
  webview grid whose double-click opened its data viewer, which is the
  shape wanted here.
- **Direction (Sean):** the sidebar becomes a webview view: Name, Type,
  Size and Value columns, sortable, double-click to open. It reuses the
  React + ag-grid webview build (ADR-0028).
- **Recommended, to confirm when scoping.** A DataFrame, Series or
  `ndarray` opens in the Phase 7 data viewer through a new `TableSource`
  that pages from pandas, one small job per page, rather than copying the
  frame to `WORK` with `df2sd` (whole-frame copy, index lost, mixed or
  nested columns can fail, a table left behind). A dict, list, tuple or
  set opens as a key/type/size/value table with a breadcrumb, and a
  double-click goes a level deeper. Drill-down is limited to built-in
  containers and pandas/NumPy objects, since reaching into a user's own
  object can run its code. An open request during a run is refused, as
  ADR-0012 refuses any second submission today; queueing it belongs to
  14e.
- **Probe P9** (Sean's approval; a throwaway `SAS Studio compute context`
  session, deleted, read back `404`): after a Run File-style step
  (`proc python restart infile=`), a separate job saw its globals and read
  a dict's children, a value three levels deep, and a 100,000-row
  DataFrame's dtypes and first 200 rows (`to_json(orient="split")`) into a
  working-directory file. Python time 1.5–2.6 ms; job 0.50–0.57 s; reading
  the file by session → `getFiles` → `getDirectoryMembers` → `getFile`
  1.1–1.2 s. Nothing was left in the namespace.
- **Probe P10** (same approval, a second throwaway session): one 200-row
  page of a 1,000,000 × 20 DataFrame (169 MB) per job, sort or filter
  recomputed each time: 1.7–2.1 s a page, of which sorting adds 0.2–0.3 s
  and `getFile` alone is about 0.4 s. It also found pandas 3 (Finding
  14.13).
- **Findings to write in 14c-ii's PR**, per `CLAUDE.md` (a finding goes in
  with the code relying on it): P9 and P10 above. The full tables are held
  in this clone's git-ignored `test/scratch/phase-14-findings-pending.md`,
  reconciled at the Phase 14 housekeeping checkpoint.
- **Carried in:** the `notebookLabel` comment and a test for that branch,
  from PR #260's review (above).

### 14c-ii scoped, 2026-12-02

Sean confirmed the recommendations above and settled the rest:

- **One slice**, not split: the table, container drill-down and the
  DataFrame viewer land together.
- **The sidebar** is a webview view with Name, Type, Size and Value
  columns, sortable, keeping 14c's per-surface model and notes
  (`src/variables/model.ts`).
- **A container opens in an editor tab**: a dict, list, tuple or set
  shows as a key/type/size/value table with a breadcrumb, and a
  double-click goes a level deeper in that tab.
- **A DataFrame, Series or `ndarray`** opens in the Phase 7 data viewer
  through a new `TableSource` that pages from pandas. Its filter box takes
  a pandas `DataFrame.query()` expression, and says so: the placeholder
  becomes a `TableSource` field rather than the viewer's fixed "SAS WHERE
  clause" text.
- **A request during a run is refused**, as ADR-0012 refuses any second
  submission. Queueing stays with 14e.

How it is built, from the code and probes P9–P10:

- **An inspect job.** Opening, drilling and paging are each one small job
  in the surface's own session, following `probeRuntime`'s shape in
  `procPython.ts`: the busy guard, a fixed helper, a result file in the
  working directory read through `getFiles`, then deleted. A file, not a
  macro variable, because a 200-row page (~50 KB, P10) is past Finding
  14.11's cap. This adds a method to `ExecutionBackend`, a seam change, so
  it gets an ADR.
- **The request is data, never code.** The variable's name, its path, the
  sort and the filter reach Python as JSON the fixed helper reads. Nothing
  the user typed or the namespace holds is spliced into Python source. A
  path is a list of positions, not keys, so integer and tuple keys work.
  A tab opens nothing from a listing that is still loading or that a
  later run has made stale, since a position indexes the listing on
  screen; a stale tab offers Refresh first.
- **It still never calls user code.** Drill-down follows built-in
  containers only, matched by type identity as 14c's helper does. A
  frame's object cells that are not built-ins are written as `<TypeName>`,
  not through P9's `default_handler=str`, which would call a user
  `__str__`. `DataFrame.query()` runs the user's own expression, typed by
  the user, which is their code by choice.

### 14c-ii — the Variables table, 2026-12-02

Built as scoped above; [ADR-0050](../adr/0050-variables-open-through-an-inspect-job.md)
records the decision and amends ADR-0015. P9 and P10 are written up as
Findings 14.14 and 14.15.

- **The seam.** `ExecutionBackend.inspect(request, signal)` takes an
  `InspectRequest` (children, frame or rows) and answers an
  `InspectResult`. It sits under `execute`'s busy contract: a busy
  session, no session or a pre-aborted signal answers at once, and nothing
  reaches the server. A run hands the view its backend with its snapshot
  (`VariablesSink.runEnded(surface, snapshot, backend)`), so an inspection
  always goes to the session whose namespace was listed and never starts
  one.
- **The job** (`src/backend/variableInspect.ts`, no `vscode`). A fixed
  helper is uploaded once per connection as `PYVINSP`. The request, JSON
  with a fresh id, is written to `PYVINREQ`, whose fileref is cached per
  connection. The step saves and restores `SYSCC` like the snapshot's, and
  hands the helper its request's path in a macro variable. The answer is
  `pyviya_inspect.json` beside the request (an absolute path, Finding
  13.19). It is read by the working-directory listing, capped by
  `MAX_CAPTURE_BYTES`, deleted, and accepted only if it echoes the id.
- **The helper never calls user code.** It shares 14c's describing code
  (`DESCRIBE_SOURCE`, now one constant both helpers use). A path is
  positions, not keys. A cell is a JSON scalar: an `int` past 2^53 as text,
  NaN as `null`, infinity as `"inf"`, pandas' and NumPy's scalars through
  their own conversions, and anything else as `<TypeName>`. An object or
  category column is sorted through a stand-in key, so a user `__lt__` is
  never called, a categorical sorts by its categories' order, and a
  `Decimal` by its value; a column pandas cannot order answers "sort".
  `query` runs with an empty local namespace, so `@name` reads the user's
  globals. A frame's columns are hashed into a
  signature that every page sends back, so a frame that changed shape
  answers "changed" rather than filling old headers. Limits: 1,000
  children, 1,000 rows a page, 1,000 characters a cell.
- **The view.** The sidebar is a webview view (`package.json`'s
  `"type": "webview"`) with its own bundle, `dist/webview/variables.js`,
  and the data viewer's CSP. `model.ts` keeps 14c's state and notes and
  adds `openKind`. A container opens in an editor tab
  (`containerPanel.ts`), one per surface and name, with a breadcrumb. A
  tab does not reload after a run. It shows Refresh, because a reload
  started as a notebook cell ends would take the guard ahead of Run All's
  next cell. A DataFrame, Series, or 1-D or 2-D `ndarray` opens in the
  data viewer through `FrameTableSource` (`frameSource.ts`), which runs
  its inspections one at a time, because the grid asks for two blocks
  at once. The viewer's
  filter placeholder is now a `TableSource` field, and this source's names
  pandas' `query()`.
- **A double-click during a run** is refused up front with an information
  message. The trade-off the other way round: an inspection holds the
  guard for about half a second plus the read, so a Run started in that
  window gets the ordinary busy message.
- **Carried in from PR #260:** `notebookLabel`'s fallback now says why it
  returns the raw key, and an integration case covers that branch.

Tests: `backend-variable-inspect.test.ts` (encode and parse),
`variables-webview-model.test.ts` (rows, columns, sort, problems), a
`ProcPythonBackend` suite for the job (busy, cancel, reattach, cap, stale
answer, delete failure), `variables-open.test.ts` (tabs and the frame
source), a rewritten `variables-view.test.ts`, and
`variables-inspect-helper.test.ts`, which runs the helper under a real
Python with objects that record any call made on them.

The adversarial pass (a subagent, at Sean's request, 2026-12-02) raised
twelve findings; each was checked against the code. Taken:

- A NumPy array held in a cell made the helper raise on `.item()`, so
  no page of that frame could be read. Only NumPy scalars are converted
  now, inside a `try`; `datetime64` and `timedelta64` are written as text
  rather than nanosecond integers.
- Column labels that were NumPy or pandas values (a pivot's years) read
  `<int64>`, and the signature could not tell two such frames apart. A
  label is now the cell's text.
- The grid asks for two blocks at once, and the second was refused as
  busy. `FrameTableSource` now queues its own calls.
- An abort freed the guard while the job still ran on the server, so
  the next Run would have queued behind it. An abort now cancels the
  job, as Cancel does for a run, and the guard waits for that.
- A container tab could open a child by a position from a listing that
  was loading or stale. It now ignores a double-click until the listing
  is current.
- A page starting past the end (a frame that shrank) answered
  "missing". It is an empty page now.
- An ordered categorical sorted by label and a `Decimal` as text. Both
  sort as pandas would.
- A failed helper run now sends the helper again next time, in case the
  user's code cleared its filerefs. Smaller items: a log line through
  `l10n.t`, and the corrections to this file and ADR-0050.

Not taken. Sean recorded two as follow-ups, outside this slice
(2026-12-03):

- **Follow-up: queue inspections in the backend.** Two viewers on one
  session, or a double-click in the sidebar while a page loads, still
  meet `busy`, and the sidebar then says "A run is in progress". Queueing
  inside `ProcPythonBackend.inspect`, still refusing during a run, would
  change ADR-0050's "fails with `busy`" contract, so it needs an ADR
  amendment. It sits next to 14e's concurrency decision.
- **Follow-up: refresh an open data viewer after a run.** Pages it holds
  stay as read and later pages read the new namespace, as
  `docs/variables.md` and ADR-0050 now say. A fix needs a new
  host-to-webview "start over" message in the data viewer, which the SAS
  table viewer shares.

A time limit on an inspection was not taken either: closing the tab or
viewer now stops it.

After the fixes: `npm run verify` green (2,428 unit; coverage
96.87/96.34/96.73/96.87); integration tier green (716 passing, the new
helper cases run against pandas 3.0.3); `npm run check:docs` green. Manual
items 14.13–14.20 (`docs/dev/manual-tests/phase-14.md`) pass (Sean,
2026-12-03). Everything works, but slowly enough to need its own slice,
14c-iii, below.

PR #261's reviews raised two findings, both wrong on inspection and
answered on their threads, unchanged. Codex's one blocking finding,
`style-src 'unsafe-inline'` in `webviewHtml.ts`, is the data viewer's
policy under ADR-0028's exception, which that file's header already
states. CodeQL's `js/missing-origin-check` on `variablesEntry.tsx` misses
the `isTrustedOrigin` helper, as alert #8 on `entry.ts` did. The Claude
reviewer found nothing blocking. Every required check passed on the first
push. Merged 2026-12-03 as squash `8a8cbf5`.

### 14c-iii proposed — opening a variable must be fast, 2026-12-03

Sean, after the 14c-ii manual pass: a developer should not wait several
seconds for a small dict or DataFrame to open on a double-click. A sort or
a query on an open frame takes 5–6 s, and going back up a container's
breadcrumb to a level already seen takes as long as the first visit.

**Sean's proposal: values ride back with the run.** When a user runs a
file, the run's own job also writes out the values of its variables, up
to a size limit, beside the snapshot 14c already takes. The output
appears as it does today. Behind the scenes the extension reads those
values back and holds them in memory for that surface. The table, a
container tab and the data viewer read from that copy, so opening,
drilling, going back up and sorting are local. A job goes to Viya only for
a value past the limit, which pages from the server as 14c-ii does now.
The copy is discarded when its session ends. No extra job is added; the
cost is the read, below.

Where the time goes today, read from the code against Findings
14.14–14.15. None of it is yet timed end to end:

- Every inspection is a job (about 0.5 s) plus reading its answer through
  the working directory (session → `getFiles` → `getDirectoryMembers` →
  `getFile`, about 1.1 s), however small the answer (Finding 14.14).
- Opening a frame is three of these, one after another: the `frame`
  request, then the grid's first two 100-row blocks (`cacheBlockSize` in
  `dataViewerEntry.tsx`, shared with SAS tables), which `FrameTableSource`
  runs in turn. That is about 5 s. A sort or a query fetches both blocks
  again, two jobs and the sort (0.2–0.3 s on a million rows, Finding
  14.15): about 3.5 s, short of the 5–6 s Sean saw, so end-to-end timing
  is the first thing to probe.
- `ContainerPanel` keeps no listing once it moves away. Every breadcrumb
  step and every revisit is a new `children` job.

What the proposal would cost, estimated from those findings and to be
confirmed by probe:

- **Writing** the values happens in the run's own job, after the
  snapshot step, so it adds Python time only (serialising, inside the
  helper's limits) and no round trip.
- **Reading** them back is the cost. Values that fit Finding 14.11's
  macro-variable cap can come back the way the snapshot does, for about
  the cost of one more small read. Anything bigger needs the working-
  directory file read: about 1.1 s fixed, then growing with size (6 MB in
  1.6 s, Finding 14.12). The output is already on screen by then, so the
  user does not wait for it. A Run started in that time does, unless the
  read can go on while the session's next job runs. That is unprobed, and
  it matters most for a notebook's Run All, where the next cell starts at
  once. Giving each run's file its own name keeps the next run from
  overwriting it mid-read.
- **Limits**: a cap per variable and per run, chosen by Sean. A value past
  it gets 14c-ii's describe-only row, and opening it pages from the
  server as now.
- **Memory**: the copy is held in the extension host per surface, so the
  per-run cap is also the memory bound. It is replaced by each run and
  discarded by the hooks that already empty the view (Reset Python State,
  sign-out, a profile switch, 14c), plus the session ending or the
  notebook closing.
- **Safety**: it must still never call user code. Every value written
  obeys the helper's existing describe and encode rules, with depth and
  child limits.

Changes that help with or without it (they also speed up the values past
the cap):

- Answer a small inspection through a macro variable, as the snapshot
  does (under Finding 14.11's cap), rather than a file. Most dict and list
  listings would skip the ~1.1 s read.
- Put the first page of rows in the `frame` answer and have the grid ask
  for one block, so opening a frame is one job, not three.
- Keep each container level's listing, and each frame page by sort,
  filter and start, until the next run, so going back up and repeating a
  sort cost nothing.
- For a frame the run brought back, sort locally in the grid. `query()`
  still needs pandas, so a query either runs on the server or the filter
  box offers a local filter for local frames: Sean's choice.

Open, all Sean's: the caps, the query question above, and whether the
read waits for notebooks' Run All. Probes for the scoping: the end-to-end
time of each step above, the serialising time and read time for values of
a few sizes, a macro-variable answer against a file answer, and whether a
`getFile` proceeds while the next job runs in the same session. Serving
the viewer from a local copy changes ADR-0050's "each open is an inspect
job", so the slice amends that ADR. 14c-ii's two follow-ups (queueing inspections, and
refreshing an open data viewer after a run) touch the same code and could
join this slice.

### 14c-iii — opening a variable made fast, 2026-12-03

**Sean's choices** (2026-12-03, after the entry above): probes P11–P15
approved; all four of the features below; neither of 14c-ii's two
follow-ups (they stay follow-ups); values ride back with a run, but only a
small amount, **64 KB a run**; sorting and the query **stay on the
server**, with answers cached until the next run; and the new transport,
amending ADR-0050. P11–P15 are written up as Findings 14.16–14.21.

**Where the time went (Finding 14.16).** An inspection was a fileref
write, a job whose end was found by draining its log, a `SYSCC` read and
the four-request file read: about 3.2 s, of which Python was milliseconds.
Opening a frame was three of them in a row.

**The transport** ([ADR-0050](../adr/0050-variables-open-through-an-inspect-job.md)'s 2026-12-03 amendment):

- The request rides in the job itself, as the job request's `variables`
  (Finding 14.18), base64 of its JSON because `;` arrives as a space. The
  `PYVINREQ` fileref is gone; only the fixed helper is uploaded, once per
  connection.
- The end of the job is a long poll on its `state` with the create
  response's ETag (Finding 14.17), not a drain of its log. The log is read
  only when the helper fails, for its traceback (at most 200 lines).
- The answer and the step's `SYSCC` come back in macro variables,
  `PYVIYA_IA0`…`PYVIYA_IA9`, 60,000 bytes each and counted in
  `PYVIYA_IAN`, read together with one `startsWith` filter (Finding 14.17).
  The helper never cuts next to a blank, as a precaution in case SAS trims
  one from the end of a value (not probed). Past ten chunks the answer goes
  to the file as before, and `PYVIYA_IAN` says `F`. The step clears all
  eleven first, so a failed helper leaves no earlier answer to read.
- Estimated from the findings, not yet timed end to end: a POST
  (0.25 s), the long poll (about 0.5 s from the POST) and one read
  (0.27 s), so about 1 s rather than 3.2 s. Manual item 14.21 times it by
  eye.

**Fewer inspections:**

- **Values ride back with the run.** After the snapshot, 14c's helper
  sends back, in name order, the children of each non-empty built-in
  container and the description and first 100 rows of each pandas
  DataFrame or Series (an `ndarray` only when the run already imported
  pandas). It sends only whole values that fit in 64,000 bytes in all, two
  60,000-byte chunks under `PYVIYA_VARSP`, and stops after 50 ms. One read
  brings back the snapshot, its `SYSCC` and these values, where 14c made
  two reads. A value that does not fit opens with a job, as before.
  Serialising costs milliseconds at this size (Finding 14.21).
- **A cache per surface** (`inspectCache.ts`). Every answer is kept until
  the next run in the surface's session (see the adversarial pass below): a level of a container, a frame, a summary and
  each page by sort, filter and start. It is seeded with the values the run
  sent back. Answers about the value (`missing`, `changed` and the like)
  and failed jobs are not kept. Its limit is 16 million characters of JSON,
  with the oldest answers dropped first.
- **Opening a frame is one job.** The `frame` answer carries its first
  200 rows, and the data viewer serves any unsorted, unfiltered window
  they cover. A sort, a filter or a scroll past them pages from pandas,
  through the cache.

**The features:**

- **A name filter** over the sidebar and every container tab. It keeps
  names containing the text, ignoring case, and shows *3 of 41*.
- **Hide options** in the sidebar: names starting with `_`, and functions
  and classes (built-in functions, methods, classes, `functools.partial`,
  and ABC and Enum classes, by their type). Kept across sessions in global
  state. Both run in the webview; the host only stores the choice.
- **A right-click menu** on a row, through VS Code's `webview/context`
  menu: **Copy Name**, **Copy Value** (the short value the row shows) and,
  on a frame, **Show Column Summary**. The commands are hidden from the
  Command Palette. A tab's row is found again by the tab's own scope id
  and the row's position. The summary is refused while a run is going, or
  when the tab's listing is out of date.
- **A column summary** (`summary` request, `summarySource.ts`), opened in
  the data viewer: for each column (up to 1,000), its dtype, non-null and
  null counts; for numbers, min, max, mean and standard deviation; for
  booleans, categoricals and strings, distinct values and the most
  frequent; for dates and durations, min and max. An `object` column gets
  counts only, because anything more would compare user objects. Sorting
  and the column-name filter run locally.

Two bugs were found while writing the tests and fixed: a descending sort
of the summary put empty cells first, and a frame viewer whose `open`
failed answered later pages from its (empty) first rows instead of
failing.

Tests: `compute-job.test.ts` (`awaitJobEnd`; `createJob`'s `variables`
and ETag), `compute-variables.test.ts` (`readVariables`),
`backend-variable-inspect.test.ts` (the step, the base64 request,
first rows, summaries, prefetched values, `answerText`), a rewritten
`ProcPythonBackend` inspect suite (chunks, the file fallback, a failed
helper's log, a request too long for a job, an abort during the long
poll) and new snapshot cases for the sent-back values,
`variables-inspect-cache.test.ts`, `variables-summary-model.test.ts`, the
model and webview-model suites, and the integration tier: both helpers
under a real Python (chunking, the file fallback, summaries, the 64 KB
budget, a DataFrame's first 100 rows, still no user code called), the
first-rows window, the summary source, a tab's scope and row lookup, and
the sidebar's options and menu contributions.

`npm run verify` green (2,471 unit; coverage 96.94/96.39/96.37/96.94);
integration tier green (738 passing, pandas 3.0.3).

**The adversarial pass** (Sean's, from the cowork clone, 2026-12-03)
raised two findings worth fixing and four small ones. Each was checked
against the code and all six were real; all are folded in:

- **A cache shared one interpreter but was reset per surface.** Every
  notebook on a profile shares one backend (ADR-0035), but a run's end
  replaced only its own surface's cache, so after notebook A changed `df`,
  notebook B opened the old `df` with no job, and a scroll past its first
  rows paged the new one under the same signature. Now every other surface
  on the run's backend takes the run's new cache and is told its namespace
  changed, which marks its container tabs out of date (`model.ts`'s
  `sharing`). Run File's own session is untouched.
- **The 50 ms limit on sent-back values was checked only between values.**
  A frame thousands of columns wide was described in full, its `dtypes`
  rebuilt for every column, before being dropped for not fitting. A frame
  whose columns times first rows cannot fit the room left, at 50 bytes a
  column and 2 a cell (lower bounds), is now skipped before anything
  describes it, and `columns()` reads `dtypes` once.
- An inspection that left no answer while `SYSCC` said nothing failed now
  reads the job's log, sends it to the log channel and reports its
  traceback, rather than a bare "left no answer".
- A job's `canceled` state is compared lower-cased, as `isTerminal` reads
  it.
- The inspect step clears `PYVIYA_IACC` too, so every answer variable is
  cleared first, as its comment says.
- A categorical column's summary counts its integer codes, so categories
  that are user objects are never hashed or compared; the "never calls
  user code" rule now holds for summaries without qualification.

Also noted, not new: an inspection holds the busy guard until it ends or
is cancelled, and `awaitJobEnd` has no time limit of its own, so a slow
filter or a summary of a very large frame keeps the session busy until the
user cancels. That was true with the log drain too; unchanged here.

After the fixes: `npm run verify` green (2,474 unit; coverage
96.95/96.39/96.38/96.95); integration tier green (740 passing). Manual
item 14.28 was added for the shared cache (two notebooks on one
profile). Manual items 14.21–14.28 pass (Sean, 2026-12-04).

**Merged 2026-12-04** as [PR #262](https://github.com/Shai-Alit/sas-py-vscode/pull/262) (squash `513078b`). Codex raised
one Major finding: a frame is cached by its path alone, ignoring
`firstRows`, so a frame sent back with the run would never fetch rows past
its first 100. Checked and not a defect: `firstRowsPage` returns nothing
for a window the cached rows do not cover, and `FrameTableSource` then
pages it with a `rows` job (covered by `variables-webview-model.test.ts`,
and by manual item 14.22's second hundred). Answered on the thread; no
change.

### 14d — the libraries trees refreshed by every run, 2026-12-04

**Sean's choices** (2026-12-04): the tree re-reads through its own REST
relations when a run ends, not through a fixed `dictionary` step in every
job (amending Plan item 4); the CAS tree refreshes on the same event; and
probe P16 approved, written up as Finding 14.22.

**Why not the fixed step.** It would add a SAS step to every run, a new
macro-variable transport, and a `dictionary.members` read that reaches
into every database libref's catalog, every run, whether or not the tree
is open. The REST re-read costs nothing while the tree is hidden, and P16
showed the reads it needs already see what a run did, at once.

**What a run's end does.**

- The run paths report to one sink. `alsoOnRunEnded`
  (`src/variables/model.ts`) passes everything to the Variables view and
  then, for a run that delivered its snapshot, fires the run's surface on
  `runEnds` (`src/extension.ts`). Only such a run counts: its `done`
  settled with an outcome, after the submission guard was released, and
  nothing of it is still running. A cancelled run may leave a statement
  running server-side (Finding 76), behind which a library read would wait
  (Finding 7.3), and a run path that threw before `done` settled may still
  hold the guard. A run whose snapshot alone failed is skipped as well; the
  trees then wait for a manual refresh or the next run.
- **SAS Libraries** refreshes if it is visible and the run ran in the
  session it reads (`src/data/libraryFollow.ts`: Run File's, or the one
  every notebook on the profile shares, ADR-0035). A hidden tree refreshes
  when shown, as before.
- **CAS** refreshes after any such run if it is visible: it reads CAS
  directly, so Python's CAS changes are invisible to a compute-side read.
  It lists global tables only, so a table loaded into the user's own CAS
  session and not promoted is not shown, refreshed or not.

**Cheap enough to do every run** (Finding 14.22). Listing verde's 15
libraries cost 17 requests and 4.7 s, almost all of it one `self` read per
library; the `librefs` collection alone was 0.5 s, and neither collection
carries an `ETag`. `LibraryDetailCache` (`src/data/adapter.ts`) keeps each
library's detail for one session, so a listing follows `self` only for a
libref the session has not listed before, and keeps only those the latest
listing returned. The tree keeps one per session manager, so switching
between Run File and a notebook reuses each. A refresh therefore costs the
`librefs` collection, one read per new libref, and one `tables` read per
expanded library. The Refresh button clears both and reads everything. A
libref the user's code reassigned under the same name keeps its earlier
detail, links included, until then; what its kept `tables` link lists has
not been probed (Finding 14.22).

**Which session it reads.** The tree follows the active editor's surface
with the Variables view's own `activeSurface`, and keeps the last while an
editor of neither kind is in front; when the notebook it follows closes,
it follows the active editor, or Run File's session. Any `jupyter-notebook`
editor counts as a notebook, as in the Variables view. Its title's
description reads *Run File* or the notebook's file name. The decisions
are `libraryFollow.ts`'s pure functions; `dataExplorer.ts` applies them. Opening a table, its properties, a CSV
export and a drag build the same adapter, so they read the session the
tree lists. While a notebook is followed:

- a `not-connected` listing says *This notebook has no SAS Viya session
  yet. Run a cell to start one, then refresh.*, since **Connect** starts
  Run File's session, not the notebooks';
- a listing that finds the session gone does not call `forgetProfile`,
  which would drop Run File's connection. The notebook's next run finds
  its dead session itself. Which session a listing read is judged by the
  adapter that made it, not by what the tree follows when it returns.

Tests: `data-adapter.test.ts` (the detail cache: none re-read in the same
session, only the new one, everything in another session or after
`clear`, only the latest listing kept), `data-library-follow.test.ts`
(following, closing, refreshing), `variables-model.test.ts`
(`alsoOnRunEnded`, only a run with a snapshot), and the tree's integration
suite (the notebook's sentence replaces only `not-connected`'s; both
callbacks are given the adapter whose listing failed).

`npm run verify` green (2,482 unit; coverage 96.96/96.41/96.42/96.96);
integration tier green (742 passing).

**The adversarial pass** (a subagent, at Sean's request, 2026-12-04)
raised six findings and five nits. Each was checked against the code; all
were real, and every one but the last nit is folded in:

- **The wrong session could be forgotten.** Whether to call
  `forgetProfile` was decided from what the tree followed when a listing
  returned, so switching editors mid-listing could drop Run File's healthy
  connection. It is now decided by the adapter that made the listing.
- **A refresh after a cancelled run could hang**, behind a statement still
  running server-side, and **a run path that threw** before `done` settled
  reported its end while the guard was held, leaving a "running" node. Both
  are answered by refreshing only after a run that delivered its snapshot
  (above), with no new parameter through the run paths.
- **Unprobed claims.** The detail cache's comment and this entry stated
  where a reassigned libref's tables are read from; the user pages claimed
  tables written "anywhere" and session-scoped `swat` tables appear. Each
  now says only what Finding 14.22 or the CAS tree's scope supports.
- **The cache thrashed** between Run File and a notebook, one slot for
  both; now one per session manager.
- **The explorer's decisions were untested**, in a file outside coverage;
  they are now pure functions in `libraryFollow.ts` with unit tests.
- Nits folded in: a closed notebook is no longer followed; a hidden tree
  no longer refreshes on an editor switch (it does when shown); the tree
  test pins the sentence it keeps; the user page says any notebook editor
  counts.
- Not changed: a table node from the previous surface, clicked during the
  refresh after an editor switch, is checked for busy against the new
  surface's session, though its reads follow its own session's links. A
  narrow window; recorded here as a known gap.

After the fixes: `npm run verify` green (2,487 unit; coverage
96.96/96.41/96.44/96.96); integration tier green (743 passing). Manual
items 14.29–14.31 pass (Sean, 2026-12-07).

**Merged 2026-12-07** as [PR #263](https://github.com/Shai-Alit/sas-py-vscode/pull/263) (squash `cb4ba09`). Codex
raised nothing. The Claude reviewer raised one blocking finding: no
`CHANGELOG.md` entry under `[Unreleased]`, which `RUNBOOK.md` §F requires
of every PR. Real; added under **Changed** before merge.

### 14e decided — no concurrency change, 2026-12-07

Sean's decision: none of Plan item 5's options is built. 14c and 14d
already deliver what the phase was opened for, the views refreshing
themselves after every run, without any concurrency; option A had shrunk
to browsing pre-assigned libraries during a long run, and neither B nor C
is wanted now. ADR-0012 (as amended by ADR-0035) stands unchanged, so no
ADR is written and 14f/14g are never scoped. What earlier slices deferred
to 14e stays as built: opening or expanding a variable during a run is
refused, not queued. Findings 14.1–14.6 stay on record should the
question come back. **Phase 14 is complete**; its housekeeping
checkpoint (`HOUSEKEEPING.md`) is next.

**Released** 2026-12-07 as `v0.1.8`, from release PR
[#266](https://github.com/Shai-Alit/sas-py-vscode/pull/266), squash
`3177275`: VS Marketplace, Open VSX and the
[GitHub Release](https://github.com/Shai-Alit/sas-py-vscode/releases/tag/v0.1.8).

### Post-release fix — a `SASDataFrame` in the Variables view, 2026-12-08

**Reported** by a user on `v0.1.8`: after a `swat` FedSQL query, `df`
(a `SASDataFrame`) showed no size in the Variables view. It also did not
open. Every check of a frame (`describe`, `frame` and the values sent back
in the helpers, `openKind` in `src/variables/model.ts`) matched pandas'
own module and class names exactly, and `swat`'s subclass has module
`swat.dataframe` (Finding 12.7 measured the type; Finding 14.23 the rest).
Matching exactly was deliberate, so that no subclass override runs, but it
also left out the frame most CAS work produces.

**Fix** (`fix/variables-sasdataframe`): `SASDataFrame` is matched by its
own module and name, and only that class: a user's own class of that name,
or any other subclass, still gets its type alone. A class that takes that
module and name without being a `pandas.DataFrame` subclass, checked by
identity in its own `__mro__`, is refused before pandas can iterate it. It
is read only through
`pandas.DataFrame(value, copy=False)`, the plain frame that shares its data
(Finding 14.23), so none of its overrides (`_constructor`, `__getitem__`
and the rest) runs. The helpers, the values sent back and `openKind` all
accept it, so it gets a shape and size, opens in the data viewer, and has
**Show Column Summary**. `swat` 1.18.1's source was read first: it is the
only pandas subclass `swat` defines. Tests: the helper and inspect-helper
suites each gain a case with a stand-in subclass whose overrides record a
call, plus a name-only spoof that must be refused uncalled, and
`variables-model.test.ts` one for `openKind`. Manual item **14.32** added
and passed against a `.vsix` built from the branch. The adversarial
self-review ran before any push and its findings were folded in. Merged as
[PR #272](https://github.com/Shai-Alit/sas-py-vscode/pull/272), squash
`1a6323d`; Codex's one blocking claim on it (a `NameError` from
`VALUE_SOURCE`) was wrong on inspection, since both helper scripts splice
`DESCRIBE_SOURCE` into the same function first, so nothing changed.

**Released** 2026-12-08 as `v0.1.9`, from release PR
[#273](https://github.com/Shai-Alit/sas-py-vscode/pull/273), squash
`2853fc1`: VS Marketplace, Open VSX and the
[GitHub Release](https://github.com/Shai-Alit/sas-py-vscode/releases/tag/v0.1.9).

---

## Probe findings

Numbered phase-scoped as `14.x` (`CLAUDE.md`'s 2026-09-09 rule), starting
at 14.1; nothing here continues another phase's sequence. All on verde
(Viya 4, `SAS Release V.04.00M0P030926`, Python 3.12.12), 2026-11-27, with
a personal OAuth client's token (see "What this phase does not cover").

### Finding 14.1 — Sessions start in parallel at the cost of one (2026-11-27)

**Documented:** nothing on concurrent session creation.

**Observed:** four `POST /compute/contexts/{id}/sessions` on `SAS Studio
compute context`, sent at once from four threads: each answered in 7.7 s
and reached `idle` at 8.6–8.7 s; all four were ready 9.1 s after the first
request. A trivial job then ran in each in 0.45–0.50 s. Single sessions
later in the session measured 6.7–8.1 s to `idle`.

**What this establishes.** A second session costs one session start, about
8–9 s, not a serial penalty per session, and four at once per user are
allowed. **Not settled:** the ceiling.

### Finding 14.2 — The "Reusable" context starts in 0.5 s because it runs as a service account (2026-11-27)

**Observed:** `GET` of each compute context. `Reusable compute context`
carries `reuseServerProcesses: "true"`, `serverMinAvailable: "2"` and a
`runServerAs` naming a shared service identity (value not recorded). A
session there reached `idle` in 0.5 s, twice, and ran PROC PYTHON.

**What this establishes.** Warm, reused processes make a session nearly
free, but only by running every user's code as one shared identity — files,
permissions and audit all belong to that account. Not acceptable for user
code, and not a way to make option A cheap. The extension keeps using the
profile's own context.

### Finding 14.3 — A second job into a busy session is queued, not refused (2026-11-27)

**Documented:** nothing. Phase 2b left the question open ("whether Compute
even permits the second").

**Observed:** job A (a SAS timestamp, a 15 s Python `time.sleep`, a SAS
timestamp) submitted; 1 s later job B (a SAS timestamp) answered `201`,
`state: pending`, in 0.22 s. B's timestamp was 0.002 s after A's end
timestamp; both completed about 18 s after A's submit. Each job's log held
only its own lines.

**What this establishes.** The server queues jobs per session, in order,
with separate logs. ADR-0012's "refused, not queued" is this extension's
choice, not a server constraint — so a queued request (a Variables expand,
say) is possible, at the price of waiting out whatever is ahead of it.

### Finding 14.4 — Job Execution runs Python here, and its session's live log is readable (2026-11-27)

**Documented:** `POST /jobExecution/jobs` with
`application/vnd.sas.job.execution.job.request+json`, an inline
`jobDefinition` of `type: "Compute"` with `code`, and `_contextName` in
`arguments` (developer.sas.com, "Submit a job request"). **Agrees.**

**Observed:** `GET /jobExecution/` and `/jobDefinitions/` → `200`. A submit
answered `201` in 0.67 s, `state: running`; a job running PROC PYTHON (code
written to a `temp` fileref by a DATA step, then `infile=`) on `SAS Job
Execution compute context` reached `completed` in 10.7 s
(`elapsedTime` 10301). A second job's compute session appeared in the
user's own `GET /compute/sessions` 8.0 s after submit, with only `id`,
`owner`, `version` and `links` (`self`, `alternate`, `delete`) — no name.
That session's `jobs` collection held one job, whose log was readable while
it ran. A completed job carried `logLocation`; a failed one did not.

**What this establishes.** Option B is reachable: a background run needs
one submit, and the same live-log reading the extension already does can
show its progress. **Not settled:** reading `logLocation` after the job
(the probe found no markers there), and whether the extension's own token
has this access.

### Finding 14.5 — A running Python statement cannot be killed, even by deleting the session (2026-11-27)

**Documented:** nothing specific. GEARS F3.0.61 found deleting a Job
Execution job's compute session stops its SAS code within seconds.

**Observed:** a 40 s Python `time.sleep` submitted by `infile=`; 5 s later
`DELETE /compute/sessions/{id}` answered `204` only after **38.1 s** — when
the sleep ended. A Job Execution job's session deleted during a 60 s sleep:
the `DELETE` returned about 62 s later, and the job then read `failed`,
`errorCode 5105` (session not found). `PUT …/jobs/{id}/state?value=canceled`
without `If-Match` → `428` (the path Finding 76's Cancel already handles).

**What this establishes.** Finding 76 seen from the server side: neither a
job cancel nor a session delete interrupts a Python statement in progress.
GEARS's "delete the session to cancel" works for SAS code, not for Python;
a background-run Cancel can only promise to stop at the current statement's
end.

### Finding 14.6 — A SAS/CONNECT helper cannot run PROC PYTHON here (2026-11-27)

**Observed:** from a `SAS Studio compute context` session, `options
sascmd="!sascmd"; signon … wait=yes;` signed on in 8.4 s. In the helper:
`LOCKDOWN`, `NORLANG`, `PROC_PYPATH` unset; `proc python infile=…;` →
`ERROR: Failed due to LOCKDOWN mode without AMS=PYTHON enabled.`, `SYSCC`
`1012`. Signoff was clean.

**What this establishes.** GEARS's conclusion holds here (F3.0.48–49, with
a different error there: no Python installed in the helper's pod). Option C
needs a Viya administrator to enable Python for SAS/CONNECT sessions.

### Finding 14.7 — A globals snapshot costs about 2 ms and no extra round trip (2026-11-27)

**Observed:** after a setup run defining 18 names (an `int`, a 5,000-char
`str`, lists of 3 and 5,000,000 items, a nested `dict`, a 1,000,000 × 3
DataFrame, a 2000 × 500 `ndarray`, a function, a class, an instance whose
`__repr__` sleeps 3 s, a generator, and module imports), a fixed helper
listing every global — type, module, shape or `len`, bytes, a
`reprlib`-bounded value for built-ins only — took **2.2 ms** inside Python
and produced 1,886 bytes of JSON. The job took 0.48 s wall-clock against
0.49 s for a `pass`. The slow-`__repr__` instance cost 0 ms, because the
helper never calls a user `__repr__`. Afterwards no `_pyv` name remained
and `x` was still `41`.

**What this establishes.** The snapshot can ride at the end of every run
at no visible cost, which is 14c's design.

### Finding 14.8 — A fresh interpreter starts with `SAS`, `sas2py` and `sys` (2026-11-27)

**Observed:** `sorted(globals())` in a session's first `infile=` run and
again after `proc python restart` were identical: `SAS`, `sas2py`, `sys`
and the dunders `__annotations__`, `__builtins__`, `__doc__`,
`__loader__`, `__name__`, `__package__`, `__spec__`.

**What this establishes.** The list 14c hides by default. A user's own
`import sys` is indistinguishable from the pre-imported one.

### Finding 14.9 — An inline `submit` block is no place for a probe's output (2026-11-27)

**Observed:** `proc python; submit; … endsubmit; run;` jobs completed with
the interpreter banner in the log but no `print()` output, and a setup step
that failed did so silently (later `SAS.symput` values never arrived). The
same code uploaded and run by `infile=` behaved normally.

**What this establishes.** Nothing new about the product — ADR-0014
already forbids inline code (finding 31) — but a probe that submits Python
inline will mislead. Every Python result above comes from `infile=`.

### Finding 14.10 — A second session sees a finished write at once; a rewrite in progress is a lock error (2026-11-27)

**Documented:** nothing found on cross-session visibility through the
Compute data API. GEARS F3.0.56 saw `Resource is write-locked by another
user` reading a log file another SAS session was writing on a shared
directory.

**Observed** (probe P6, Sean's approval): two `SAS Studio compute context`
sessions, A and B, each with a `V9` libref to the same new folder on the
deployment's shared file share; B read through the same relations the
SAS Libraries tree follows (`librefs` → library `self` → `tables` → table
`self` → `rows`), each read about 1.0–1.8 s.

- A wrote a 5-row table; B's next `tables` listing, 1 s later, listed it
  and its `rows` returned `count=5`.
- 6 s into A writing a **new** 20-row table one row a second: B's listing
  did not include it (`table not listed`). After A's job ended, B listed
  it with `count=20`.
- 6 s into A **rewriting** the existing 5-row table: B's table `GET` →
  `400`, `errorCode 5316`, *Failed to open Data Table*, details
  `ERROR: A lock is not available for P6.SMALL.DATA.` — returned at once,
  not held until the write ended. After A's job ended, B read `count=20`.
- A's Python `SAS.df2sd()` of a 7-row DataFrame into the folder: B read
  `count=7` straight afterwards.

**What this establishes.** No session caches another's view of a shared
directory: a write is visible to the next read once its step ends. A read
during a write either misses a table still being created or gets an
immediate `5316` on one being replaced. A refresh at run end (14d) reads a
consistent state; anything that can read during someone else's write must
treat `5316` as "being written". **Not settled:** a database libref (no
writable one was used), and `WORK`, which is per session by definition.

### Finding 14.11 — A macro variable carries a snapshot intact up to its byte limit; past it, `SYSCC` becomes 1012 (2026-12-01)

**Documented:** a macro variable's value holds at most 65,534 characters
(SAS macro language reference). The Compute API's session `variables`
relation lists them with `name`/`value` (Phase 2b, `src/compute/variables.ts`).

**Observed** (Sean's approval; one throwaway `SAS Studio compute context`
session, deleted afterwards): a Python run by `infile=` called
`SAS.symput` with values of 1,000, 32,767, 65,534, 65,535 and 200,000
characters built from `"`, `'`, `&`, `%`, `;`, `é` and a newline, read
back through the session's `variables` relation with
`?filter=eq(name,'…')`:

- 1,000 and 32,767 characters: `200` in 0.22–0.37 s, every value
  byte-for-byte intact, special characters included. Items carry `links`,
  `name`, `scope`, `value` and `version`.
- 65,534 characters and above: the limit is **65,534 bytes**, not
  characters (`é` is two bytes in UTF-8, so the 65,534-character value was
  69,903 bytes). `SAS.symput` raised nothing in Python. SAS logged
  `ERROR: The length of the value of the macro variable … exceeds the
  maximum length (65534)`, stored a truncated prefix (61,438 characters
  read back), and set **`SYSCC` to 1012**.

**What this establishes.** Documented limit agrees, in bytes. One `GET`
returns a snapshot intact. An oversized one is worse than truncated: it
silently turns a successful run into a failed one, because `SYSCC` is this
extension's success signal (ADR-0014). Anything sent this way must be capped
in UTF-8 bytes inside Python, before `SAS.symput`.

### Finding 14.12 — Python's working directory is the session's `getFiles` directory, and reads a 6 MB file in 1.6 s (2026-12-01)

**Observed** (same approval, a second throwaway session, deleted
afterwards): Python's `os.getcwd()` is the session's own directory under
the compute server's run path. The session's `getFiles` relation resolves
to that same directory (its `name` is the directory name; the link's
`type` lacks `+json`, as finding 14 recorded, and sending it bare as
`Accept` is a `406`). `getDirectoryMembers` listed both files Python had
written, with `size` matching the bytes on disk. `getFile` returned them
intact: 120,008 bytes in 0.43 s, 6,000,009 bytes in 1.61 s. `deleteFile`
without `If-Match` → `428`, the precondition ADR-0019's cleanup already
satisfies.

**What this establishes.** A file is a working route with no size ceiling
short of ADR-0019's 10 MiB fetch cap. It costs a `getFile` and a
conditional `deleteFile` per run on top of the listing ADR-0019 already
does, against one `GET` for a macro variable.

### Finding 14.13 — pandas 3 names its public classes' module `pandas` (2026-12-02)

**Documented:** nothing checked; 14c's helper assumed pandas 2's
`pandas.core.frame` and `pandas.core.series`.

**Observed** (probe P10, Sean's approval, a throwaway `SAS Studio compute
context` session, deleted afterwards, read back `404`): Python 3.12.12,
pandas 3.0.5, NumPy 2.5.3. Read through `type`'s own `__module__`
descriptor, as the helper reads it: `pd.DataFrame` → `pandas`, `pd.Series`
→ `pandas`, `np.ndarray` → `numpy`. A string column's dtype reads `str`
and a `date_range` `datetime64[us]`.

**What this establishes.** The helper's `module.startswith("pandas.")`
failed for every DataFrame and Series on this deployment, so the view gave
them no shape or size; manual item 14.6 missed it the first time. The
helper now accepts `pandas` exactly as well as `pandas.` and longer. A
type's module name differs between library versions, so any later check of
one (14c-ii's included) must allow both.

### Finding 14.14 — A later job reads what a run left, in half a second plus the read (2026-12-02)

**Documented:** nothing on reading an interpreter's globals from a second
job; `PROC PYTHON` keeps one interpreter per session until `restart`.

**Observed** (probe P9, Sean's approval, a throwaway `SAS Studio compute
context` session, deleted afterwards, read back `404`; code reached Python
as a DATA-step-written fileref run with `infile=`, Finding 14.9). After a
Run File-style step (`proc python restart infile=`, 3.9 s), three separate
inspect jobs in the same session each saw its globals. They read a dict's
five children (types, lengths, a DataFrame's shape inside the dict), a
value three levels deep, and a 100,000-row DataFrame's dtypes and first 200
rows, written as `to_json(orient="split")` to a working-directory file
(19 KB). Python time 1.5–2.6 ms; job wall clock 0.50–0.57 s; reading the
file by session → `getFiles` → `getDirectoryMembers` → `getFile`
1.12–1.17 s. Afterwards the helper's name was gone and the run's own
`answer` was still 41. `to_json` wrote a categorical as its label, `None`
as `null`, a datetime as ISO text, and a dict-valued cell as a nested JSON
object (through `default_handler=str`, which 14c-ii does not use, since it
would call a user `__str__`).

**What this establishes.** The namespace a Run File leaves stays readable
by later jobs until the next run restarts it, so a variable can be opened
after its run ends. An inspection costs about half a second of job plus the
read; the four-request read is most of it.

### Finding 14.15 — Paging a million-row DataFrame from pandas costs about 2 s a page (2026-12-02)

**Observed** (probe P10, same approval, a second throwaway session, deleted
afterwards, read back `404`): a 1,000,000 × 20 frame (10 float, 5 int and 3
object-string columns, a datetime and a categorical; 169 MB deep; built in
0.72 s). One 200-row page per job (~50 KB of JSON), the sort or filter
recomputed every time, nothing cached:

| Page | Python | Job | + 4-request read | Total |
|---|---|---|---|---|
| unsorted, row 0 | 2.0 ms | 0.53 s | 1.25 s | 1.78 s |
| unsorted, row 500,000 | 2.3 ms | 0.55 s | 1.16 s | 1.72 s |
| sorted by a float | 297 ms | 0.70 s | 1.22 s | 1.92 s |
| sorted by an object string | 206 ms | 0.52 s | 1.17 s | 1.69 s |
| sorted by two columns | 272 ms | 0.85 s | 1.21 s | 2.06 s |
| filtered (31,940 rows) | 18 ms | 0.51 s | 1.23 s | 1.74 s |
| filtered + sorted (159,011 rows) | 57 ms | 0.51 s | 1.16 s | 1.67 s |

`getFile` alone: 0.38–0.42 s per page.

**What this establishes.** Paging a frame from pandas, one job per page,
is workable at this size: the job floor (~0.5 s) and the read dominate, and
re-sorting a million rows adds only 0.2–0.3 s, so caching the sort order is
an optimisation, not a necessity. A page is far past Finding 14.11's macro
variable cap, so the answer travels as a file. Not settled: object columns
with large values, frames hundreds of columns wide, frames past about 10 M
rows, and a page while the session is busy (it would queue, Finding 14.3;
14c-ii refuses instead).

### Finding 14.16 — An inspection's 3.2 s is round trips, not Python (2026-12-03)

**Observed** (probe P11, Sean's approval, two throwaway `SAS Studio compute
context` sessions, both deleted afterwards, read back `404`). A small `GET`
takes 0.25–0.28 s. A job's floor, its POST plus draining its log until it
is terminal, is 1.05–1.12 s for a SAS-only `%put` and 0.99–1.03 s for a
PROC PYTHON `pass` (POST 0.25 s, the drain 0.75–0.85 s, four requests).
14c-ii's inspection shape (the job writing a 19.5 KB answer file, then the
`SYSCC` read, `getFiles`, `getDirectoryMembers`, `getFile`, the file's
properties and its delete) took 2.69–2.74 s. The fileref's ETag `GET` and
`PUT` before the job, not timed, add about 0.5 s more by the floor.

**What this establishes.** Python's share of an inspection is
milliseconds (Findings 14.14, 14.21); the time is about ten requests at a
quarter of a second each. Cutting requests, not Python, is what makes
opening a variable fast.

### Finding 14.17 — A job's end is one long poll, and many macro variables are one read (2026-12-03)

**Documented:** the job's `state` supports `wait` with `If-None-Match`; the
`variables` collection takes a `filter`.

**Observed** (P11, same sessions). `GET state?wait=5` with
`If-None-Match` set to the ETag the job's `POST` returned answered
`completed` 0.50–0.68 s after the POST, in one `GET`. `variables` with
`filter=in(name,'A','B')` returned both in one `GET` (0.27 s), and
`filter=startsWith(name,'PYVV')&limit=50` returned ten 60,000-byte values,
all intact, in one `GET` (0.72 s).

**What this establishes.** A job's end needs no log drain, and an answer
split across up to ten macro variables, with its `SYSCC` beside it, is one
read. Agrees with the documentation; `wait` without `If-None-Match` was
already known to be inert (Finding 28).

### Finding 14.18 — A job request's `variables` sets macro variables, but `;` arrives as a space (2026-12-03)

**Documented:** a job request may carry `variables`, name–value pairs set
as macro variables before the code runs.

**Observed** (P13, same sessions). `variables: {"PYVREQ": value}` was
accepted, and `SAS.symget("PYVREQ")` read it back. Compared code point by
code point, `"`, `'`, `&`, `%`, `é`, `%nrstr(x)` and `%let` arrived intact;
`;` arrived as a space. `%length` counts bytes (30,000 characters with an
`é` measured 35,000).

**What this establishes.** A request can travel inside its job, with no
fileref write first, provided it avoids `;`. 14c-iii sends base64, which
has none. Not settled: the largest value a job request accepts (14c-iii
stays under 60,000 characters).

### Finding 14.19 — The job log is no channel for an answer (2026-12-03)

**Observed** (P12, same sessions). `print()` lines wrap at 121–123
characters in the job log. Reading 1 MB of printed output took 27.9 s and
5 MB took 143 s (`limit=1000` a page); one log `GET` with `limit=5000` took
0.78 s and with `limit=20000` 1.89 s. A 15 KB JSON answer printed as tagged
100-character lines reassembled exactly.

**What this establishes.** Printing an answer works but costs far more
than macro variables or a file past a few kilobytes, so the log is read
only for a failed helper's traceback.

### Finding 14.20 — A session answers reads while a job runs in it (2026-12-03)

**Observed** (P14, same sessions). During an 8 s job in the same session,
a `variables` read took 0.29 s, `getFiles` 0.27 s,
`getDirectoryMembers` 0.29 s and a 200 KB `getFile` 0.49 s, each while the
job's state read `running`.

**What this establishes.** Reading what one job left does not wait for the
next job in the same session, as Finding 13.23 found for a library
listing. 14c-iii does not rely on it yet (each read
finishes before the guard is released); it matters for 14e.

### Finding 14.21 — Serialising a page costs milliseconds; a whole frame does not (2026-12-03)

**Observed** (P15, same sessions, pandas 3, 20 columns). The first 100
rows: 1.2–1.8 ms (about 19.5 KB) at any frame size. The whole frame: 1,000
rows 3.5 ms (195 KB), 10,000 rows 21 ms (2 MB), 100,000 rows 200 ms
(20 MB), 1,000,000 rows 1.93 s (198 MB). A 1,000-key dict 0.1 ms (13 KB); a
100,000-item list 5 ms (689 KB).

**What this establishes.** Sending a frame's first rows, or a small
container, back with each run costs a run nothing it would notice; sending
whole frames would not, and would not fit a macro variable anyway. Hence
14c-iii's 64 KB budget.

### Finding 14.22 — A run's librefs and `WORK` tables are listed at once; detail reads are the cost (2026-12-04)

**Documented:** nothing on how soon the `DataAccessApi` reflects a libref
or table a job created in the same session, or on conditional reads of
its collections.

**Observed** (probe P16, Sean's approval, one `SAS Studio compute context`
session, deleted afterwards, read back `404`). Reads as the SAS Libraries
tree makes them (`librefs` → each `self`; a library's `tables`):

- A fresh session listed 15 libraries: 17 requests (2 pages, 15 `self`
  reads), 4.65 s in sequence. The `librefs` collection alone: 0.51 s. A
  `WORK` tables listing: 0.25–0.27 s.
- Neither the `librefs` nor a `tables` collection response carried an
  `ETag`, so there is nothing to ask "changed since?" with.
- A job running `PROC PYTHON` whose Python called
  `SAS.submit("libname pyd14 (work);")`, wrote `WORK.P14D_A` through
  `SAS.submit` and `WORK.P14D_B` through `SAS.df2sd` (4.5 s): straight
  afterwards `librefs` listed `PYD14`, and `WORK`'s and `PYD14`'s `tables`
  both listed `P14D_A` and `P14D_B`.
- A second job cleared the libref and deleted both tables: `librefs` no
  longer listed `PYD14`, `WORK` listed nothing, and the cleared libref's
  `tables` answered `404`.

**What this establishes.** A refresh at a run's end shows what the run did
to its own session's librefs and `WORK`, including through Python, with
no wait. Its cost is almost all per-library `self` reads, which is why 14d
keeps each library's detail per session. **Not settled:** a database
libref, and a libref reassigned to another path under the same name.

### Finding 14.23 — `swat`'s `SASDataFrame` reads as a plain DataFrame for nothing (2026-12-08)

**Documented:** `swat`'s reference calls `SASDataFrame` "a simple subclass
of `pandas.DataFrame`" (Finding 12.7 measured that a FedSQL result is
one). `swat` 1.18.1's source (`swat/dataframe.py`) overrides
`_constructor`, `__getitem__`, `__setitem__`, `pop`, `insert` and the
`repr` family, not `shape` or `memory_usage`, and defines no other pandas
subclass.

**Observed** (probe P17, a throwaway `SAS Studio compute context` session,
deleted afterwards, read back `404`): Python 3.12.12, pandas 3.0.5, NumPy
2.5.3, `swat` 1.18.1. A `SASDataFrame` built in `PROC PYTHON`, read
through `type`'s own descriptors as the helper reads it: module
`swat.dataframe`, name and qualified name `SASDataFrame`, `pandas.DataFrame`
second in its MRO. `pandas.DataFrame(value, copy=False)` is a
`pandas.DataFrame` (module `pandas`) of the same shape, dtypes and
`memory_usage` (264 bytes for both, on a 4×4 frame), sharing its memory;
for a 1,000,000-row frame it took 42 µs and still shared memory. Sliced
directly, a `SASDataFrame` answers a `SASDataFrame` (its `_constructor`);
the plain one's `query` and `sort_values` behave as pandas'.

**What this establishes.** The pandas name checks never match a
`SASDataFrame`, so before the fix it got its type alone. Reading it
through `pandas.DataFrame(value, copy=False)` costs nothing measurable,
copies nothing, and leaves no `SASDataFrame` method in the path. **Not
settled:** `swat` versions other than 1.18.1, and a `SASDataFrame` with a
`MultiIndex` from a by-group result.
