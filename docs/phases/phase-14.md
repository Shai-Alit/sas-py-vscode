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
- ☐ 14c-ii — a Spyder-style Variables table: a sortable grid in the
  sidebar, and a double-click that opens a variable (decided, Sean,
  2026-12-02); probes P9 and P10 done.
- ☐ 14d — the SAS Libraries tree refreshed by every run, following the
  active editor's session (decided); probe P6 done (Finding 14.10).
- ☐ 14e — Sean's concurrency decision, then its ADR.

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
