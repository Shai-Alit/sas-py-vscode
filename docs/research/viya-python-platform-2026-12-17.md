# Python on SAS Viya as a first-class platform — research memo

**Date:** 2026-12-17
**Status:** research only. This is input to decisions, not a decision. No
phase, slice or ADR was created. Only the read-only probes in §14 have run (§14.1).
Nothing here is a probe finding. Where this memo cites a finding, the finding
is the evidence; where it cites the web, the claim is a documented shape and
stays a hypothesis until a probe confirms it (`CLAUDE.md`, "Don't guess about
Viya — probe it").

**Two questions, researched the same day in two sessions:**

- **Part A — what SAS could change** in PROC PYTHON, the Compute service and
  the Viya Python runtime to make Viya a first-class Python platform. Written
  for a conversation inside SAS.
- **Part B — what this extension could build** on Viya services that already
  exist, so Python developers get what they expect from Databricks- or
  Snowflake-class tooling. Written for this project's own planning.

Part C combines both sessions' research on what users say, and §14 lists the
probes the two parts need before either acts.

**How it was produced.** Twelve research passes in total, run in parallel:

- **Part A (eight passes):**
  - four read this repository's own evidence: ADRs 0000–0051, the
    `python-on-viya` skill, and every phase file's Probe findings;
  - four used web search: what SAS ships today, how competitors deliver
    remote Python, which open standards fit Viya's architecture, and what
    users complain about.
- **Part B (four passes, all web search):** developer features of the data
  and notebook platforms, developer features of the ML/MLOps platforms, what
  Python developers expect in general, and which Viya services and REST APIs
  an extension could build on.

Finding numbers refer to `docs/phases/phase-N.md`. Every finding was measured
against one Viya 4 deployment (LTS 2026.03 and Stable 2026.06, Python
3.12.12). The memo carries no deployment-identifying detail. Claims a pass
could not confirm are marked **[unconfirmed]**.

---

## 1. Summary

**The root cause (Part A).** Every Python route SAS ships ends up as PROC
PYTHON text inside a SAS job, driving an interactive interpreter whose only
output channel is the SAS log. That covers Data and AI Studio, Python flow
steps, the official VS Code notebooks, scheduled Python jobs, saspy and this
extension. The Compute `jobRequest` schema has no language field, no Python
job type, no streaming or kernel endpoint and no interrupt.

Almost every gap this project measured follows from that:

- no structured success signal;
- no rich-output channel;
- no interrupt;
- no variable inspection or debugger;
- log noise;
- SAS session state leaking into Python.

Clients rebuild the missing pieces themselves: this extension in ADR-0039,
0041, 0043 and 0046, and upstream's new `SAS.notebook.cleanOutput`. Two
independent clients rebuilding the same scaffolding is the strongest argument
for moving it server-side.

**The competitive bar.** Databricks, Snowflake, Posit, SageMaker,
Fabric/Azure ML, Google and Palantir now all offer three things:

- a Jupyter-compatible kernel;
- an IDE that attaches to the remote interpreter, so the language server and
  debugger see the server's real environment;
- self-service package installs through a channel the admin governs.

SAS already ships that experience in Viya Workbench, which is single-user and
has no CAS.

**The extension's opportunity (Part B).** Viya already has strong back-end
services that Python developers want but cannot reach from their editor: Job
Execution, scheduling, authentication-domain credentials, Model Manager and
MAS, the Information Catalog and CAS profiling. The official SAS extension
now runs Python cells too, so remote execution alone no longer sets this
extension apart. The gap it can own is a Databricks Connect-style experience
on full Viya: local VS Code, with Viya's data, jobs, models and governance
one click away.

**Routes around PROC PYTHON (§15).** CAS Gateway, MAS/PyMAS and Batch
commands all run Python without PROC PYTHON. None of them replaces it for
interactive work: each gives up the SAS session, or CAS, or both. The
realistic shape is a hybrid. PROC PYTHON stays the interactive backend, and
the others are added behind ADR-0015's execution-backend seam.

**What happens next either way.** The probes in §14 and §15. Several
recommendations in both parts rest on documented shapes nobody has measured
yet.

---

# Part A — What SAS could change

## 2. What SAS already ships, so it isn't re-proposed

- **PROC PYTHON:**
  - Options `INFILE=`, `RESTART`, `TERMINATE` and `ECHO`.
  - `TIMEOUT=`, which limits only the connect handshake, not execution time
    (Finding 58).
  - Block forms `SUBMIT/ENDSUBMIT` and `INTERACTIVE/ENDINTERACTIVE`.
    According to the docs, `INTERACTIVE` gives chronological output and
    continues past errors **[unprobed — §14 P2]**.
  - The parser also accepts `COMMAND` and `SRC` (Finding 93), which the docs
    don't list.
- **Callback object:**
  - `submit`, `symget`/`symput`, `sasfnc`.
  - `sd2df`/`df2sd`, with the `datetimes=`, `outfmts=`, `labels=` and
    `char_lengths=` options.
  - `pyplot`, `renderImage`, `show` (2025.03), `showMLA` (2025.05).
  - `logMessage`, `hideLOG`/`printLOG`/`clearLOG`.
- **Configuration:**
  - sas-pyconfig profiles, exposed through separate compute contexts.
  - `PROC_PYPATH`, `MAS_PYPATH`, `DM_PYPATH`.
  - The `PYTHON` and `SOCKET` LOCKDOWN access methods.
- **Viya Workbench:** VS Code, JupyterLab, venv/uv, pip, GPU, `sasviya.ml`.
  It has no CAS and is not part of a Viya deployment.
- **Data and AI Studio** (SAS Studio's name since 2026.06):
  - a Python editor and a Python Program flow step;
  - "Schedule as a job" for a Python program;
  - **Viya Copilot for Code Assistance**, which handles SAS and Python, with
    R added in 2026.09 **[one pass read the R line as "coming soon"]**.
- **SAS Viya Copilot VS Code extension:** SAS code only.
- **Upstream `vscode-sas-extension` v1.22.0 (2026-12-08):**
  - `.sasnb` notebooks with Python, R and SQL cells;
  - export, and Convert to Flow;
  - running a `.py` from SAS Content;
  - `SAS.notebook.cleanOutput`, the same client-side scaffolding as
    ADR-0046.
- **SAS Viya MCP Server:** open source, about 140 tools, v1.25.1. It runs SAS
  code but has no Python-native tool.
- **Data engines and Python in CAS:**
  - Parquet and DuckDB LIBNAME engines. SAS's own blog (2026-09-14) steers
    users toward them rather than `sd2df`/`df2sd`.
  - The CAS Gateway action set and PROC GATEWAY run Python inside CAS.
- **Compute REST features:**
  - long polling (`state?wait=` with an ETag, `log?timeout=`);
  - `codeUri` job submission **[unprobed — §14 P3]**.

No published PROC PYTHON roadmap covers streaming output, a kernel API,
debugging or per-user environments.

## 3. What this project measured

Ranked by how often each behaviour recurred across the four internal passes
and how much it costs a Python developer.

| # | Behaviour (measured) | Findings / ADRs | Cost to the developer |
|---|---|---|---|
| 1 | Python can only be delivered safely as an uploaded file. An inline `endsubmit;` inside a Python string ends the block and can poison the session's tokenizer across jobs; later jobs report `completed` having run nothing | 31, 33, 34–36, 59, 64, 72, 94; ADR-0014 | About 4 round trips before Python starts; silent failure |
| 2 | Job state is not a success signal (see below) | 33, 37, 70, 12.19, 12.22, 13.14, 13.17, 13.38, 13.40, 13.43, 13.45, 14.11 | Success pieced together from macro variables |
| 3 | Cancel doesn't interrupt Python; even session `DELETE` waits for the statement | 75, 76, 14.5 | No Ctrl-C; runaway code holds the session |
| 4 | Unhandled exceptions are log text plus `SYSCC=1012`, with harness `<stdin>` frames and the user's file shown as `<string>` | 3, 4, 39 | Client parses tracebacks out of the log |
| 5 | No display channel (see below) | 11.3, 12.14–12.18, 13.13, 13.15, 61–69; ADR-0019, 0038, 0046 | Rich output only via files and directory diffing |
| 6 | stdout is held until the PROC PYTHON step ends, even with `flush=True` | 13.3 | No progress for long jobs |
| 7 | Python output is mixed into the SAS log without structure (see below) | 5, 13.1, 13.2, 47, 52, 62, 74, 93; ADR-0043 | Lost tracebacks; noise; unparseable long lines |
| 8 | One SAS error (syntax-check mode, `OBS=0`) stops all later Python, including `proc python restart` | 12.5, 12.19; ADR-0039 | Session silently dead to Python |
| 9 | A failed `SAS.sd2df` leaves the SAS log redirected to `sas2py.log`, so every later run shows only "Finished.", and its own error goes into that file | 16.7, 16.8, 13.41; ADR-0039 (amended) | Silent session; the user can't see why the read failed |
| 10 | Introspection costs a whole job, about 2.7 s for 2 ms of Python work. A macro variable caps at 64 KB, `;` is mangled in job variables, and inspection queues behind a run | 14.3, 14.7, 14.11, 14.14–14.19; ADR-0050 | No live variables pane |
| 11 | One interpreter namespace per session. Restart takes about 3.4 s, re-emits the banner and wipes startup code | 38, 12.4, 12.13; ADR-0035, 0041 | Two sessions per user; slow Run File |
| 12 | No API for the Python version or packages; contexts differ; users can't install | 10.1–10.7 | Fake stubs for IntelliSense; admin tickets |
| 13 | `SAS_SERVICES_TOKEN` is never refreshed; there is no ambient CAS credential; an inline token leaked via the source echo | 8.5, 8.6, 12.9, 12.25 | CAS from Python breaks after about 1 h; leak risk |
| 14 | `sd2df` loads the whole table; a bad column name hangs the session; no type-mapping contract | 7.11, 7.14, 7.19, 13.41 | Out-of-memory risk; dtype surprises |
| 15 | An out-of-memory kill surfaces as HTTP 500, then a bare 404; dead sessions are indistinguishable | 9, 12, 17, 29, 73 | "Session ended", with no reason |
| 16 | Session cold start takes 7–9 s; the warm "Reusable" context runs as a shared identity | 23, 38, 14.1, 14.2 | Slow first run, or no isolation |

What rows 2, 5 and 7 cover:

- **Row 2, job state:**
  - `infile=` without `run;` never closes its step;
  - `SYSCC` is sticky and `SYSERRORTEXT` never resets;
  - `SAS.submit` returns 0 on failure and `sd2df` returns `None`;
  - a failed `libname` leaves the job "successful".
- **Row 5, display:**
  - the last expression is discarded;
  - `plt.show()` does nothing (agg backend);
  - `SAS.show` needs an open ODS destination, defaults to SVG and ships
    32 KB of unscoped CSS;
  - the body file stays locked after a cancel.
- **Row 7, log:**
  - Python stdout is retyped as `note` after SGPLOT inside `SAS.submit`;
  - stdout and stderr aren't distinguished;
  - the banner and `>>>` appear on every interpreter start;
  - lines wrap at LINESIZE.

**Closed since first measured:** the 900 s idle reaper is client-settable via
`sessionInactiveTimeout`, up to 480 minutes for an ordinary user (15.1, 15.4,
15.5, 15.9).

**The cost shows in this repository's history.** The founding "never wrap
user code" rule (ADR-0014) has been amended three times (ADR-0039, 0041,
0046). Every job now carries all of this, each piece with its own probes and
log-splitting rule:

- a session-recovery prefix: syntax-check reset, `OBS` restore and
  `proc printto` (as of Finding 16.7);
- a NOTES save and restore;
- an ODS wrapper;
- `%let` SYSCC capture;
- an AST cell runner;
- a figure-flush step;
- reserved filerefs and macro variables.

## 4. Tier 0 — fix PROC PYTHON's sharp edges (small; one cadence release)

None of these needs a new transport. Each removes a silent failure or a piece
of client scaffolding.

1. **Script mode with no banner and no prompts.** A `MODE=SCRIPT` (or
   `NOBANNER NOPROMPT`) option that runs the file as `__main__` with `runpy`
   semantics, compiled with its real filename and with the harness frames
   hidden (5, 39, 74, 93).
2. **A self-closing `INFILE=` step.** A job's terminal state should mean
   every step it opened has closed (70).
3. **Python-aware block termination for `SUBMIT`.** Respect Python string
   state, or offer a heredoc or length-prefixed form. Also **reset tokenizer
   state at every Compute job boundary** (31, 33, 64).
4. **Exempt PROC PYTHON and `restart` from syntax-check mode**, or ship a
   Python-oriented context with `NOSYNTAXCHECK`, and report when a session
   is in syntax-check mode (12.5, 12.19).
5. **`sd2df` and `df2sd` restore any log redirect they set, on every path**,
   and put their error in the job's log, not in `sas2py.log` (16.7).
6. **Never retype Python output.** Stable log line types (`pythonStdout`,
   `pythonStderr`) that no procedure inside `SAS.submit` can change (13.1,
   52, 93).
7. **Stream stdout as it is written** in `INFILE=`/SUBMIT mode. The docs
   confirm SUBMIT output is batched to step end, with callback output first
   (13.3).
8. **Don't wrap Python output at LINESIZE**, or mark continuations (62,
   14.19).
9. **A bridge that fails loudly:**
   - `SAS.submit` returns `SYSERR` or raises (opt-in);
   - `sd2df` on a missing table, an oversized `symput` and a failed
     `libname` raise Python exceptions;
   - an invalid column name fails fast rather than hanging (13.38, 13.41,
     13.43, 13.45, 14.11).
10. **`SystemExit` is a normal exit with a status**, not a crashed subprocess
    (phase 3 Runbook, `unittest.main()`).
11. **`SAS.show` that works without ODS ceremony** (12.14–12.18):
    - PNG by default;
    - no implicit `title2`;
    - scoped CSS;
    - misspelled keyword arguments rejected;
    - no locked body file after a cancel.
12. **Mask secrets in every echo path**: `password=` in the `SAS.submit`
    echo, plus an option to suppress the source echo (8.6, 12.1, 13.44).
13. **Documentation fixes:**
    - the full option list, including `COMMAND` and `SRC`;
    - `TIMEOUT=`'s placement and meaning;
    - that `SRC=` is a path;
    - `SYSCC` per-job reset semantics;
    - the job-state vocabulary;
    - the `sas2py.log` redirect (34, 58, 59, 93, 16.7).

## 5. Tier 1 — a Python-aware Compute job contract (medium)

The most leverage short of a kernel: keep the job model, but stop making
clients scrape the SAS log.

- **A Python job type.** `POST /compute/sessions/{id}/jobs` with
  `{"language":"python","source":"...","mode":"script"|"cell","namespace":"default"}`.
  Retires the upload-ETag-`PUT`-fileref sequence and the tokenizer hazard
  (34–36, 72, 94).
- **A structured outcome on the job resource** (33, 70, 12.22):
  - `pythonStatus`: `ok`, `error`, `interrupted` or `killed`;
  - `exception`: `{type, message, frames}`;
  - `syscc` and `executedStatements`;
  - per-step results for multi-step jobs;
  - `state: error` on an unhandled exception.
- **A typed results collection** of `{seq, stream, mimeBundle, ts}`
  records, where `stream` is stdout, stderr, display or error:
  - a shipped matplotlib backend and IPython-style
    `display()`/`displayhook`;
  - `mode: "cell"` evaluates the last expression with IPython `run_cell`
    semantics;
  - retires ADR-0019, 0038, 0046 and 0048, and upstream's `cleanOutput`
    heuristics.
- **Push, not poll.** SSE or a WebSocket per job carrying log lines, results
  and a terminal event (ADR-0017; 27, 28, 48, 49).
- **An interrupt that interrupts** (76, 14.5):
  - delivers SIGINT, raising `KeyboardInterrupt`, and keeps the namespace;
  - the job stays `running` until the statement stops;
  - session `DELETE` escalates to a kill;
  - a separate execution-time limit.
- **Named interpreters per session**, each with its own restart (38,
  ADR-0035).
- **A Python startup hook** per context or at session create, re-run after
  every restart, plus a namespace clear cheaper than a 3.4 s restart (12.4,
  38).
- **Busy semantics:** `409` with `Retry-After` instead of silent blocking
  (7.3, 7.5, 14.3).
- **Honest lifecycle errors:** `410 Gone` with a reason (idle-timeout,
  deleted, node-lost or out-of-memory); an out-of-memory kill as a named
  terminal state; the memory limit and usage exposed (9, 29, 73).

## 6. Tier 2 — a Jupyter-protocol kernel on a Compute session (large)

Every internal pass and the protocols pass named this the highest-leverage
change. It is also the capability every competitor has.

**The design:**

- PROC PYTHON, or the Compute server, gains a kernel mode. The existing
  Python subprocess runs `ipykernel` instead of a line-fed REPL, with the
  `SAS` callback still injected, so WORK, librefs, macro variables and the
  SAS session stay available.
- An in-pod bridge maps the ZMQ channels to a SASLogon-authenticated
  WebSocket, for example `/compute/sessions/{id}/kernel/channels`.
- A Jupyter-Server-compatible REST subset (`/api/kernels`,
  `/api/kernelspecs`, `/api/sessions`), with kernelspecs mapped to compute
  contexts. The wire format is the `v1.kernel.websocket.jupyter.org`
  subprotocol.

**What it unlocks without further work:**

- execute replies that carry status, replacing SYSCC;
- `stream`, `display_data`, `execute_result` and `error` messages;
- `interrupt_request`, plus `complete_request` and `inspect_request` against
  live objects;
- debugging through Jupyter's `debug_request` (debugpy);
- `input()`;
- every Jupyter client, unchanged: VS Code Jupyter, JupyterLab,
  nbclient/papermill, and jupyter-mcp-server for agents.

VS Code integration reduces to an extension that implements the Jupyter
extension's `JupyterServerProvider` API with a SASLogon bearer header. That
is the pattern Google's Colab VS Code extension uses.

**Governance it must keep:**

- every `execute_request` is audited: user, client or agent id, code hash,
  environment lock hash;
- kernels are owner-only by default;
- **client-supplied pod spec values are never accepted** (an Enterprise
  Gateway CVE-class issue);
- LOCKDOWN still applies;
- debugger authorization equals execute authorization;
- no pod ports are exposed;
- kernel reaping respects `sessionInactiveTimeout`.

**Alternative considered: an SSH tunnel to the pod.** Databricks, Snowflake
and SageMaker give a full remote VS Code this way. It gives the deepest IDE
experience but sits poorly with shared-tenancy Compute pods, and it is closer
to what Workbench already is.

## 7. Tier 3 — governed self-service environments (medium to large)

This is the top user complaint (§13) and the biggest competitive gap. The
pattern competitors converged on: **admins control the channel, not each
install.**

1. **Versioned base runtimes.**
   - sas-pyconfig profiles become versioned environments.
   - Each publishes its interpreter version, platform tags and a **PEP 751
     `pylock.toml`** via REST, for example
     `/compute/contexts/{id}/pythonEnvironment`. That would replace Phase
     10's stub workaround (10.1–10.7).
   - `.pyi` stubs ship for `SAS` and `sasviya`.
2. **Per-session or per-project overlays.**
   - A uv-resolved overlay venv on top of the base, from `pyproject.toml`,
     `pylock.toml` or PEP 723 inline metadata.
   - It resolves **only** against an admin-configured Artifactory or Nexus
     mirror, enforced by egress NetworkPolicy.
   - A content-addressed cache, keyed by lock hash, so the second session
     starts warm.
   - SAS-critical packages (`swat`, `sasviya`, `sas2py`) are pinned and
     protected.
3. **A supported `%pip` equivalent**, with audit, and the resolved lock
   recorded on the session and job for lineage.
4. **GPU-capable compute contexts** via launcher pod templates. GPU for PROC
   PYTHON is undocumented today.

The governance model to borrow is Snowflake's: egress closed by default, with
admin-granted exceptions.

## 8. Tier 4 — Arrow-native data movement (small to large)

- **Small: Arrow callbacks and a type-mapping contract.**
  - `SAS.sd2arrow(table, columns=, where=, batch_size=)` returning a
    `RecordBatchReader` or an Arrow PyCapsule stream, plus `SAS.arrow2sd`.
  - A **published type-mapping contract**: DATE, DATETIME and TIME; special
    missing `.A`–`.Z`; formats and labels; encoding; trailing blanks; int64
    limits.
  - A `logicalType` on column metadata (7.14, 7.19).
  - Push `where=` and `columns=` down (7.11).
- **Medium: in-pod shared-memory Arrow IPC.** This removes the socket
  serialisation behind the "Socket connection failed" errors users report.
- **Large: a CAS Arrow Flight / Flight SQL endpoint** behind SASLogon, plus
  an ADBC driver. Row-level security is applied server-side and every read is
  audited.
- **Python-native SAS Content access:** `SAS.open(path)`, or SAS Content
  mounted into the pod (6.11).

## 9. Credentials, agents and REST consistency

- **Credentials:**
  - `SAS.get_token()` returning a fresh token;
  - `SAS.cas()` returning a pre-authenticated swat connection;
  - swat accepting a token-provider callable (8.4, 8.5, 12.9, 12.25).
- **Python tools in the official SAS MCP server:**
  - `python_execute`, `python_interrupt`, `python_variables`,
    `python_env_manifest` and `table_to_arrow`;
  - built on Tier 1 or Tier 2, with structured results and tiered
    authorization.
- **REST consistency:**
  - link `type` values usable verbatim (6, 14, 15.3);
  - CAS-style stateless `sortBy` and `where` on Compute `rows`
    (7.15–7.18);
  - deterministic casManagement ordering (8.9);
  - real Files API statuses (13.25, 13.32);
  - a consistent empty-`If-Match` rule (13.26, 16.4);
  - `413` for oversized uploads (13.7);
  - OpenAPI documents for Scheduler, Job Flow Scheduling and Credentials,
    which are absent from developer.sas.com.

## 10. Sequencing for SAS

1. **Now:**
   - Tier 0;
   - the environment-manifest resource and stubs;
   - `SAS.get_token()`.
2. **Next:**
   - Tier 1;
   - `SAS.sd2arrow` with the type contract;
   - Python tools in the MCP server.
3. **Then:**
   - the kernel endpoint (Tier 2), with debugging;
   - overlay environments (Tier 3).
4. **Later:**
   - CAS Flight and ADBC;
   - GPU contexts.

**Positioning.** Workbench stays the single-user, laptop-like experience.
Enterprise Viya gets the same protocols (Jupyter, DAP, PEP 751, Arrow), so
the same tools work against both.

---

# Part B — What this extension could build

## 11. The Viya services an extension could stand on

From the Viya capability pass. Endpoint paths are as documented and
**unprobed**.

| Capability | In Viya? | REST surface (documented) | Notes |
|---|---|---|---|
| Run a `.py` as a background job | Yes | Job Execution `POST /jobExecution/jobs`; Job Definitions `/jobDefinitions/definitions` | Python runs as a Compute job wrapping PROC PYTHON |
| Scheduling | Yes | Job Flow Scheduling `/jobFlowScheduling/...`, Scheduler | **Not on developer.sas.com**; admin docs only |
| Batch | Yes | Batch API; `sas-viya batch` CLI | The CLI can submit Python programs "when configured" |
| Secrets | Partial | Credentials `/credentials/domains/{d}/...` | Admin-documented only; Python has no secret API |
| Model registry | Yes | Model Repository `/modelRepository/...` | python-sasctl `pzmm.import_model` takes MLflow details |
| Real-time deploy | Yes | Model Publish; Micro Analytic Score `/microanalyticScore/modules/...` | Python through PyMAS and DS2; container destinations too |
| Score tests, monitoring, model cards | Yes | Score Definitions/Execution, Model Management | Python scoring through CAS Gateway since LTS 2025.03 |
| Experiment tracking | **No** | none | Nothing like MLflow Tracking; MLflow is only an import source |
| Catalog search and profiles | Yes | Catalog `/catalog/search`, `/catalog/instances` | Public since 2023.10 |
| Data profiling | Yes | CAS `dataDiscovery.profile` action | Callable from swat |
| Git | Partial | none public | Studio clones to the SAS Server file system only |
| Python data apps (Streamlit, Dash) | **No** | none | No hosting found |
| GPU for PROC PYTHON | Undocumented | — | GPU is CAS- and Workbench-centric |
| Copilot API | **No public API** | — | The VS Code Copilot extension handles SAS code only |

## 12. Ranked opportunities for the extension

Ranked by value to Python developers × size of the gap in Viya × feasibility
in a REST-only extension. Each needs its own scoping, ADR and probes before
it becomes a phase. None is committed.

**Tier 1 — high value; Viya has the back end, the IDE doesn't.**

1. **Background jobs and scheduling from the editor.**
   - A "Run as Viya job" command whose run survives closing the laptop.
   - A Jobs view that reattaches to or tails a job's log, with run history.
   - "Schedule…" (daily, weekly or cron).
   - Parameters declared in the file appear as a form when run
     interactively and come from job arguments when scheduled.
   - Every platform reviewed has this.
   - Viya side: Job Execution is public; the scheduling APIs need probing
     (§14 P9, P11).
2. **Secrets: `viya.secret("name")`, with the value redacted in output.**
   - Reuses the never-logged fileref upload path that Insert CAS Connection
     Snippet already uses (Finding 8.6).
   - Databricks and Colab both have this.
   - It is the cheapest item on the list. Probe P12 first.
3. **Experiment tracking, with a run-comparison view.**
   - If `mlflow` is in the server environment, point it at a server folder
     and add an Experiments view that reads it.
   - Otherwise, a small logging API stored in SAS Content.
   - Viya has no equivalent.
4. **Register a model from the editor and get a REST endpoint.**
   - Right-click a model in the Variables view, register it in Model
     Manager, publish it to MAS, and return a ready test call.
   - Needs `sasctl` in the server environment (§14 P6, P10).

**Tier 2 — strong expectations, moderate effort.**

5. **SQL cells that return a DataFrame**, via PROC SQL or FedSQL, with Python
   variable substitution.
6. **A one-click data profile** in the data viewer and the DataFrame grid,
   via CAS `dataDiscovery.profile` or the Catalog's stored profiles.
7. **A data-aware AI assistant.**
   - Library, CAS and catalog schemas plus the server package list, fed to
     Copilot through VS Code's language-model tools API.
   - SAS's Copilot VS Code extension handles SAS code only.
   - Re-read ADR-0037 and ADR-0044 first: this is a different design from
     the removed MCP server.
8. **Choose your Python environment.**
   - A compute-context picker is cheap, because environments are contexts
     (10.6).
   - The bigger ask, a per-project package overlay, depends on what the
     deployment permits (§14 P7, P8). Present it as something admins can allow,
     not as a workaround.

**Tier 3 — worth considering.**

9. **pytest against Viya data**, shown in VS Code's Test Explorer.
10. **Post-mortem debugging.** Capture the failing frame's locals into the
    Variables view. A breakpoint debugger needs Part A's Tier 2.
11. **Local git as the source of truth, deployed to SAS Content or the
    server.** Builds on Phase 16's folder transfer.
12. **Run history with timings.**

**Not worth chasing now:**

- hosting Streamlit or Dash apps, because Viya has nowhere to run them;
- GPU selection, because it is undocumented for PROC PYTHON;
- cost dashboards, which had no evidence of demand.

**The other session's recommendation for a first phase:** items 1 and 2
together, with experiment tracking (3) as the follow-up.

### How the two parts connect

Several extension ideas get much better, or only become possible, with a Part
A change:

| Extension item | Possible today? | Becomes first-class with |
|---|---|---|
| 1. Background jobs | Yes (Job Execution) | Tier 1 structured outcome; Python job type |
| 2. Secrets | Yes (fileref path) | `SAS.get_token()`-style platform secret access |
| 8. Package overlay | Depends on P8 | Tier 3 overlays |
| 9. Remote pytest | Partly (run as job, parse output) | Tier 1 structured outcome |
| 10. Debugging | Post-mortem only | Tier 2 kernel + debugpy |
| 5. SQL cells | Yes | Tier 4 Arrow results |

---

# Part C — What users say and expect

## 13. Combined user evidence

The SAS-specific pass searched SAS Communities, GitHub, Stack Overflow, SAS
KB articles and conference papers. The general-expectations pass used surveys
(JetBrains 2024 and 2025, Stack Overflow 2025), Hacker News and practitioner
blogs. Reddit was not indexed by the search tool in either session.

**Python on Viya specifically, ranked:**

1. Users can't install or upgrade packages themselves. It is admin-only and
   the process is unclear to them.
2. Opaque "Unhandled Python exception" errors. SAS KB0044417 (pandas 3.0) has
   "no workaround".
3. Large-table transfer through `sd2df`, `df2sd` and saspy `to_df` is slow
   and memory-hungry.
4. LOCKDOWN, `PROC_PYPATH` and socket setup are hard to set up and diagnose.
5. Reaching CAS through swat inside Studio. A SAS-authored Communities
   article says users "lose motivation".
6. Cryptic "Socket connection failed" errors on wide data or long names.
7. Python and package versions lag or break.
8. Type mapping: dates and missing values.
9. Sessions time out or hang.
10. PROC PYTHON can't sit inside a macro.

**What Python developers expect from any platform** (survey-backed where
marked):

- **VS Code with Jupyter as home base** (survey).
- **Per-project packages, increasingly through uv** (survey), with lockfiles.
- **Breakpoint debugging of remote code**, and pytest against platform data.
- **Git-first plain `.py` files.**
- **Variables, data and plots panes**, plus schema browsing.
- **Secrets kept out of code.**
- **A schema-aware AI assistant** (survey).
- **No waiting on IT.** A curated mirror is acceptable when it is
  self-service.

**What developers dislike about SAS generally:**

- cost and licensing;
- lock-in;
- weak code sharing;
- macro debugging;
- a shrinking talent pool;
- a web IDE weaker than modern editors.

The editor-side items are within this extension's reach. Cost and lock-in are
not.

**What users praise, and the recommendations should preserve:**

- the callback bridge (`symget`, `sd2df`, `submit`);
- PROC PYTHON on 9.4M9;
- mixed-language notebooks;
- Workbench's ready-made environment;
- SAS staff who answer on Communities and GitHub.

**An evidence gap.** Almost no public complaint about the banner and `>>>`
noise, or about missing debugging, was found. That may be survivorship:
developers who want those things use a laptop or Workbench instead. It is not
demonstrated demand.

---

## 14. Suggested probes

The read-only probes (P7, P11, P12, P13, P15, the `GET` half of P10, and the MAS and Batch reads for §15) ran
on 2026-12-17. §14.1 has their results. None of the others has run.

Each probe is phrased as the question it settles. A probe that settles its
question for the code that will rely on it becomes a numbered finding in the
phase file current at that time, in the same pull request as that code. §14.1
explains why the 2026-12-17 results are recorded here rather than as
findings.

- **Read-only** probes are `GET`s.
- **Runs code** probes submit a job to a compute session or call a CAS
  action. Under `CLAUDE.md` they are described to the developer and approved
  before they run.
- Never call a secret-returning endpoint.

**Already planned elsewhere, so not repeated here:** the four `sd2df` probes
in `docs/phases/phase-16.md`'s "Next slice (planned)" Runbook entry. They
cover `sas2py.log` append versus overwrite, `df2sd`'s use of the file, the
type of printed lines, and deleting the file between runs.

**Settled, so not repeated:**

- cancel does not interrupt Python (76, 14.5);
- the idle timeout is client-settable (15.1–15.9);
- `SAS.show` needs an open ODS destination (12.14).

| # | Question | Kind | Feeds |
|---|---|---|---|
| P1 | Type fidelity round trip through `sd2df`/`df2sd` (see below) | Runs code | A Tier 4; user pain #8 |
| P2 | Does `INTERACTIVE`/`ENDINTERACTIVE` (with and without `ECHO`), given the same code an `INFILE=` run gets, stream output chronologically, show the banner and `>>>`, and continue past an exception? What do SYSCC and the job state read afterwards? | Runs code | A Tier 0 items 1 and 7; could retire client scaffolding today |
| P3 | Can a job be submitted by `codeUri` pointing at an uploaded file, and does `proc python infile=` accept a FILESRVC fileref directly, removing Finding 35's round trips? | Runs code | A Tier 1; extension latency |
| P4 | Does Python's `sys.stderr` reach the job log distinguishable from stdout (line `type`, ordering)? | Runs code | A Tier 0 item 6 |
| P5 | On the current releases, what do `SYSERR`, `SYSCC` and `SYSERRORTEXT` read after (a) an unhandled exception, (b) a failing `SAS.submit`, (c) a failing `sd2df`? Did the 2022 "SYSERR is set on failure" fix ship? | Runs code | A Tier 0 item 9; user pain #2 |
| P6 | Which of `sasviya`, `mlflow`, `sasctl`, `debugpy`, `ipykernel`, `pyarrow`, `duckdb` and `polars` are installed in each compute context's Python, and at what versions? Use the existing environment probe (Finding 10.6) per context | Runs code | B items 3, 4, 10; A Tier 2/4 feasibility |
| P7 | Do the compute contexts differ in interpreter or package set, and does the context resource expose anything Python-specific? (`GET /compute/contexts`, `GET /compute/contexts/{id}`) | Read-only | B item 8; A Tier 3 |
| P8 | From inside PROC PYTHON as an ordinary user: is `site-packages` or `HOME` writable? Is a `pip install --target` into WORK importable? Can the pod reach a package index? The egress attempt goes to the public index only, with no credentials | Runs code (and egress: approve explicitly) | B item 8; A Tier 3 |
| P9 | Does a Job Execution job running PROC PYTHON survive the submitting client disconnecting? What do its state, log and output resources look like? Can the extension list and tail it later? | Runs code | B item 1 |
| P10 | Can an ordinary user reach Model Repository (`GET /modelRepository/repositories`) and MAS (`GET /microanalyticScore/modules`)? With `sasctl` present (P6), can a model be registered from PROC PYTHON? | Read-only, then runs code | B item 4 |
| P11 | Are Job Flow Scheduling and Scheduler reachable for an ordinary user, and what do their collections look like? (`GET` only; no flow is created) | Read-only | B item 1 |
| P12 | Can an ordinary user list authentication domains (`GET /credentials/domains`) and their own credential entries? (Never `GET .../secrets`) | Read-only | B item 2 |
| P13 | Does `GET /catalog/search?q=...` work for an ordinary user, and does `/catalog/instances` return stored table profiles? | Read-only | B items 6, 7 |
| P14 | What does CAS `dataDiscovery.profile` return for a small table, and how long does it take? | Runs code (CAS action) | B item 6 |
| P15 | Do any compute contexts or launcher templates carry GPU resource requests? (`GET` the contexts' attributes) | Read-only | A Tier 3 item 4 |

**What P1 covers.** DATE, DATETIME and TIME; special missing `.A`–`.Z`;
NaN and NaT; multibyte UTF-8; blank-padded and 32,767-character strings; a
3,000-column frame; a long table name; and peak memory on a large table.

### 14.1 Results of the read-only probes, 2026-12-17

**Recorded here, not as findings.** The probe token had assumed the
`SASAdministrators` group (checked from its scope claim, without printing
it). So every result below shows what an **administrator** can reach. It
does not answer P10–P13's actual question, which is whether an **ordinary
user** can. No code relies on these results yet. When one of Part B's items
is scoped, re-run its probe with an ordinary user's token and record the
result as a finding in that phase's file.

All of these were `GET`s against one Viya 4 deployment. Nothing was created
or changed.

- **P7 (compute contexts).** `GET /compute/contexts` returns 13 contexts,
  and `GET /compute/contexts/{id}` was read with
  `application/vnd.sas.compute.context+json` for each.
  - No context resource carries any Python-specific field.
  - The keys seen are `attributes` (for example `reuseServerProcesses`,
    `runServerAs`), `environment` (`options`, `autoExecLines`),
    `launchContext` and, on the SAS Studio context, `resources`.
  - Nothing in any context's JSON mentions Python, a `*PYPATH` variable or
    a GPU.
  - **Settled for this deployment:** a client cannot learn a context's
    interpreter or packages from the context resource. It still has to run
    the environment probe (Finding 10.6). That is the gap Part A §7 item 1
    proposes to close.
- **P15 (GPU).** `GET /launcher/contexts?limit=50` returns 23 launcher
  contexts. None of their JSON mentions `gpu` or `nvidia`, and neither did
  any compute context. **Settled for this deployment:** no GPU-configured
  launcher context exists. Whether one *could* be configured is not settled.
- **P10 (models, read-only half).**
  - `GET /modelRepository/repositories` → `200`, 4 repositories.
  - `GET /microanalyticScore/modules` → `200`, 242 modules. The items carry
    `language`, `stepIds`, `scope` and `revision`.
  - Ordinary-user access is **not settled**.
- **P9 (read-only part, not the probe itself).**
  - `GET /jobExecution/jobs?limit=1` → `200`.
  - The items carry `state`, `elapsedTime`, `heartbeatInterval`,
    `heartbeatTimeStamp`, `logLocation`, `results`, `jobRequest` and
    `submittedByApplication`, which is the material a Jobs view would list.
  - The collection advertises `submitJob`, `submitJobs` and `updateStates`.
  - Whether a job survives its client disconnecting still needs the
    runs-code probe.
- **P11 (scheduling).** Both services exist and respond on this Viya 4
  deployment, although developer.sas.com does not list them.
  - `GET /jobFlowScheduling/` (`application/vnd.sas.api+json`) → `200`. It
    advertises `createScheduler`, `getScheduledFlows`, `triggerFlow`,
    `getFlowInstances`, `createFlow` and related links.
  - `/jobFlowScheduling/flows` → 7 flows, whose items carry `triggers`,
    `triggerType`, `scheduleId`, `schedulerId`, `jobs`, `dependencies`.
  - `/jobFlowScheduling/jobs` → 26 jobs, carrying `jobRequestUri` and
    `priority`.
  - `GET /scheduler/` advertises `jobs`, `createJob`, `history`.
  - `/scheduler/jobs` → 89 jobs, carrying `request`, `triggers`, `runAs`,
    `jobTimeOut`.
  - Ordinary-user access is **not settled**.
- **P12 (credentials, without secrets).** `GET /credentials/` advertises only
  `domains`. `GET /credentials/domains` → `200`, 113 domains, whose items
  carry `id`, `type`, `description` and timestamps. No `.../secrets`
  endpoint was called. Ordinary-user access, and whether a user can list
  their own entries, are **not settled**.
- **P13 (catalog).**
  - `GET /catalog/search?q=CLASS` with
    `Accept: application/vnd.sas.collection+json` → **`406 Not
    Acceptable`**.
  - The same request with `application/json`, `*/*` or
    `application/vnd.sas.metadata.search.collection+json` → `200`. The
    response is typed `application/vnd.sas.metadata.search.collection+json`.
    It held 195 hits, whose items carry `name`, `type`, `typeLabel`,
    `score`, `attributes` and `registeredType`.
  - `GET /catalog/instances` → `200`, 331,939 instances.
  - This is a documentation-versus-server point worth keeping: catalog
    search has its own collection media type and refuses the generic one.
  - Stored table profiles (`level=dataDictionaryAndProfile`) and
    ordinary-user access are **not settled**.
- **MAS module sources and Batch (for §15).**
  - **MAS sources.**
    - `GET /microanalyticScore/modules` → 242 modules, all with
      `language: ds2` and `scope: public`.
    - The module's `source` link advertises
      `application/vnd.sas.microanalytic.module.source`. Sent verbatim as
      `Accept`, that type gets **`406`**. With the `+json` suffix, or as
      `application/json`, it gets `200`. This is the same link-type pattern
      as Findings 14 and 15.3, now seen in a third service.
    - At least five module sources wrap PyMAS.
  - **Batch.**
    - `GET /batch/` advertises `createJobCommandBatch`,
      `createJobCommandInteractive`, `createJobSASBatch` and
      `createJobSASLineMode`, among others.
    - `GET /batch/contexts` → 2 contexts, `default` and `default-cmd`.
      Neither mentions Python.

**Source reads, not probes**, which settle claims in this memo:

- how upstream's `SAS.notebook.cleanOutput` decides when to auto-display,
  read from the `sassoftware/vscode-sas-extension` source;
- whether `sas-mcp-server`'s latest release added any Python tool;
- the 2026.09 release notes on whether Copilot handles R (the two passes
  disagree).

---

## 15. Routes to Python that don't go through PROC PYTHON

**Asked on 2026-12-17.** Can Python run on Viya without PROC PYTHON, the way
Intelligent Decisioning runs it, and what would that cost in CAS and Compute
access?

**The short answer** is yes, but none of the routes replaces PROC PYTHON for
interactive development.

- The Compute REST API has no route around PROC PYTHON. Its `jobRequest`
  carries SAS code (`code` or `codeUri`) and has no language field.
- Other services do run Python without it. SAS's own guide, _SAS Viya
  Platform: Integration with External Languages_, has separate chapters for
  running Python programs in batch, for Python with FERMI, and for Python with
  SAS Micro Analytic Service.
- Every one of those routes gives up the SAS session (WORK, librefs, macro
  variables and the `SAS` callback object), or CAS, or both. Most of them also
  give up keeping Python state from one run to the next.

### The routes

| Route | How it's reached | Where Python runs | CAS access | SAS-session access | State between calls | What comes back |
|---|---|---|---|---|---|---|
| **PROC PYTHON** (today) | Compute jobs | A subprocess of the SAS Compute server | Through swat with a token (12.9, 12.25) | Full (`SAS` callbacks) | Persists for the session (38) | The SAS log (§3) |
| **CAS Gateway** (`gateway.runLang`; PROC GATEWAY) | A CAS action on a CAS session: swat, or the CAS REST API **[REST shape unprobed]** | One or more Python sessions on CAS workers and threads | **Native.** `gateway.read_table`/`write_table` take pandas or Arrow, partitioned across sessions | **None.** All data must be in CAS; it "cannot point to SAS 9 libraries on disk" | "Your data is not preserved between runs" | Structured: `gateway.return_table`, `gateway.return_result`. Where `print()` and exceptions go is undocumented |
| **MAS PyMAS** (how Intelligent Decisioning runs Python) | `POST /microanalyticScore/modules` publishes a DS2 module that wraps the Python; `POST .../modules/{m}/steps/{s}` executes it | A Python process MAS manages (`MAS_PYPATH`); "compile once, execute many" | None built in (the code could call swat itself) | None | The module process persists, but the contract is a function call | Typed JSON outputs, declared in an `"Output: ..."` docstring on an `execute(...)` function |
| **Batch commands** (`sas-viya batch`; Batch API) | Batch API jobs | A batch server pod, running a command such as `python script.py` | Through swat, if the pod is configured for it **[unprobed]** | None | None; each job is a fresh run | The job's files and output |
| **DS2 PyMAS / FCMP Python objects** | PROC DS2 or PROC FCMP (Compute); DS2 in CAS | A Python process that MAS manages | Row-wise, through DS2 in CAS | Yes, called from SAS code | Per-function | Function return values |
| **Model Studio Open Source Code node** | The Model Studio UI only (`DM_PYPATH`) | — | Pipeline data | — | — | Pipeline outputs |
| **Local Python + swat + Compute REST** (this extension's local run target, ADR-0020) | The client machine | The developer's laptop | Through swat | Compute only through REST or saspy, with no `SAS` callbacks | Local | Local |

**What the read-only probes showed on this deployment** (2026-12-17, admin
token; see §14.1):

- **Batch.** `GET /batch/` advertises `createJobCommandBatch` and
  `createJobCommandInteractive` as operations separate from
  `createJobSASBatch` and `createJobSASLineMode`. There is a batch context
  named `default-cmd`. Whether `python` is on the batch pod's path is
  **unprobed**.
- **MAS.** Every MAS module reports `language: ds2`, including the ones that
  wrap Python, which fits the documented PyMAS design. A scan of module
  sources (`GET .../modules/{id}/source`) found at least five whose DS2
  wraps PyMAS: `py.publish(`, plus a `def execute` in the embedded Python.
  So Python reaches MAS on this deployment the way Intelligent Decisioning
  publishes it. The scan's totals are not reliable, because some source reads
  failed, so "at least five" is the claim.

### Can these routes reach libnames and CAS data?

This is the deciding question. The key fact is that **a libname is a
SAS-session object**. It exists only inside a Compute (or Batch SAS) server
that ran the `LIBNAME` statement. Python can read a libref's tables
in-process only if it runs inside that session. Every other route needs a
second path to the same data.

| Route | SAS libnames (Compute librefs) | CAS tables |
|---|---|---|
| **PROC PYTHON** | **Yes, in-process**: `SAS.sd2df`/`df2sd` and `SAS.submit` (7.11) | Yes, through swat with a token (8.5; it goes stale, 12.25) |
| **CAS Gateway** | **No.** The guide says all data must be in CAS and the action "cannot point to SAS 9 libraries on disk." The data has to be loaded into a caslib first, by SAS code or by a caslib defined over the same source | **Yes, natively and in parallel**: `gateway.read_table`/`write_table`, as pandas or Arrow, from any caslib the user can read |
| **MAS PyMAS** | **No.** The function sees only its arguments | **No**, not built in. The Python could open its own swat connection, but MAS gives it no user token **[unconfirmed]** |
| **Batch commands** | **No.** No SAS session runs | Only through swat, and only if the batch pod supplies a host, a certificate and a token **[unprobed]** |
| **DS2 PyMAS / FCMP Python** | Indirectly: the *SAS code* calling the function reads the libref, and the Python sees one row's arguments at a time | Indirectly, the same way, through DS2 running in CAS |
| **Local Python + swat + REST** | **Only over REST.** Compute's data API pages rows (this extension's data viewer, ADR-0027), or saspy, both at transfer cost and needing a Compute session | Yes, through swat |

**What that means in practice:**

- **Data that lives in or can be loaded into CAS** can be reached without
  PROC PYTHON. CAS Gateway is the strongest route for it. Many sources that
  sites expose as librefs (databases, Parquet, SAS data sets on shared
  storage) can also be exposed as caslibs. Whether a given site has done so is
  a site decision, not something the extension controls.
- **Data reachable only through a Compute libref** keeps PROC PYTHON as the
  only in-process route. That covers WORK, a libref assigned in the user's own
  session, and a SAS/ACCESS engine configured only on Compute. The
  alternatives are to load it into CAS first (one SAS step), or to page it
  over REST.
- **So no route both drops PROC PYTHON and keeps full libname access.** That
  is a structural limit, not a gap in the research. Part A's kernel proposal
  (Tier 2) keeps the `SAS` object for exactly this reason. Its design runs the
  kernel inside the SAS session rather than beside it.

### What this means for the CAS-and-Compute concern

1. **No single route keeps both CAS and the SAS session except PROC
   PYTHON.** PROC PYTHON keeps the session and reaches CAS through swat.
   Every alternative gives up the session.
2. **CAS Gateway keeps CAS, and on data access it is better than PROC
   PYTHON.**
   - Reads and writes are Arrow-native and parallel.
   - Results come back as structured tables and dictionaries, not log text.
   - It gives up Compute, librefs and the `SAS` object, and nothing carries
     over between runs.
   - It fits data-parallel work on CAS tables, not a REPL.
3. **MAS keeps neither.** It is the right tool for deploying a function, not
   for developing one. It could back Part B item 4 (register a model and get
   an endpoint).
4. **Batch commands keep neither, but they are real background Python.** They
   could back Part B item 1 (background jobs) without wrapping Python in a SAS
   job, if `python` is available in the batch pod.

**So the realistic shape is a hybrid, not a replacement:**

- **PROC PYTHON** stays the interactive backend.
- **CAS Gateway** becomes a second backend for CAS-heavy work.
- **Batch commands** (or Job Execution) handle runs that must outlive the
  editor.

ADR-0015's execution-backend seam was designed for exactly this kind of
addition. Each backend would need its own ADR and probes before it is built.

### What this changes in Part A

- **CAS Gateway is a precedent.** It proves SAS already ships a Python
  execution surface that returns structured results rather than log text, and
  moves data as Arrow. Tier 1 (structured outcome, typed results) and Tier 4
  (Arrow) would extend an existing pattern into Compute, not invent one.
- **MAS is a second precedent.** It already manages a persistent Python
  process outside the SAS log. That is evidence the process model a Tier 2
  kernel needs already exists inside Viya.

### Probes these routes need

All of these run code, so each is described to the developer and approved
first.

| # | Question | Kind | Feeds |
|---|---|---|---|
| P16 | As an ordinary user, through swat and then the CAS REST API: does `loadActionSet("gateway")` succeed? Does `gateway.runLang` run a trivial Python snippet? Where do its `print()` output and an unhandled exception appear in the action's response? How long does a call take, and does `return_result` come back typed? | Runs code (CAS action) | This section; possible second backend |
| P17 | Does a `createJobCommandBatch` job on `default-cmd` find `python` on its path? Which interpreter and packages does it see? Where does its stdout land, and can the job be listed and its output fetched later? | Runs code (batch job) | Part B item 1 |
| P18 | Can an ordinary user publish a PyMAS module (create it, execute one step, then delete it) through the MAS REST API? What do an exception and `print()` look like in the step's response? | Runs code (create and delete a module) | Part B item 4 |

---

## Appendix — principal sources

**SAS documentation and APIs**

- PROC PYTHON syntax, options, concepts and callbacks (Viya docs v_079):
  - https://go.documentation.sas.com/doc/en/pgmsascdc/v_079/proc/p1iycdzbxw2787n178ysea5ghk6l.htm
  - https://go.documentation.sas.com/doc/en/pgmsascdc/v_079/proc/n0asd2rsj9aedgn1828aptww56of.htm
  - https://go.documentation.sas.com/doc/en/pgmsascdc/v_079/proc/p1m1pc8yl1crtkn165q2d4njnip1.htm
  - https://go.documentation.sas.com/doc/en/pgmsascdc/v_079/proc/n1x71i41z1ewqsn19j6k9jxoi5fa.htm
- Compute REST API v24: https://developer.sas.com/rest-apis/compute
- Job Execution: https://developer.sas.com/rest-apis/jobExecution/createJob
- Credentials (admin guide):
  https://documentation.sas.com/api/collections/sasadmincdc/v_058/docsets/calcredentials/content/calcredentials.pdf
- Catalog: https://developer.sas.com/rest-apis/catalog/docs/overview
- CAS Gateway action set details:
  https://go.documentation.sas.com/doc/en/pgmsascdc/v_079/caspg/p1l6rncqa8tu8jn1pd05x8r1nwop.htm
- SAS Viya Platform: Integration with External Languages (contents):
  https://documentation.sas.com/doc/en/dplyexternlang/latest/titlepage.htm
- Python in Intelligent Decisioning (PyMAS):
  https://communities.sas.com/t5/SAS-Communities-Library/How-to-Use-Python-Code-in-SAS-Intelligent-Decisioning/ta-p/853591
- PROC GATEWAY and the CAS Gateway action (PharmaSUG 2025):
  https://pharmasug.org/proceedings/2025/AP/PharmaSUG-2025-AP-141.pdf
- Batch plug-in (programs, open-source programs and commands):
  https://documentation.sas.com/api/collections/pgmsascdc/v_062/docsets/gsub/content/gsub.pdf
- SAS Configurator for Open Source:
  https://communities.sas.com/t5/SAS-Communities-Library/Using-the-SAS-Configurator-for-Open-Source-to-Build-Python-and-R/ta-p/842310

**SAS products and announcements**

- "Python your way" series:
  - https://blogs.sas.com/content/sgf/2026/08/13/python-your-way-6-ways-to-run-python-in-sas-viya
  - https://blogs.sas.com/content/sgf/2026/09/14/python-sas-viya-vscode
- Upstream extension changelog:
  https://raw.githubusercontent.com/sassoftware/vscode-sas-extension/main/CHANGELOG.md
- SAS Viya MCP Server: https://github.com/sassoftware/sas-mcp-server
- Viya Workbench: https://www.sas.com/en_us/software/viya/workbench.html
- python-sasctl: https://sassoftware.github.io/python-sasctl/api/pzmm/import_model.html

**Open standards**

- Jupyter:
  - WebSocket protocol:
    https://jupyter-server.readthedocs.io/en/latest/developers/websocket-protocols.html
  - Gateway Provisioners: https://github.com/jupyter-server/gateway_provisioners
  - VS Code Jupyter server-provider API:
    https://github.com/microsoft/vscode-jupyter/blob/main/src/api.d.ts
  - debugger protocol:
    https://jupyter.org/enhancement-proposals/jupyter-debugger-protocol
- PEP 751: https://peps.python.org/pep-0751

**Competitors**

- Databricks:
  - SSH tunnel: https://docs.databricks.com/aws/en/dev-tools/ssh-tunnel
  - serverless dependencies:
    https://docs.databricks.com/gcp/en/compute/serverless/dependencies
  - pytest: https://docs.databricks.com/aws/en/dev-tools/vscode-ext/pytest
- Snowflake:
  - Remote Development:
    https://docs.snowflake.com/en/user-guide/vscode-ext-remote-development
  - Container Runtime packages:
    https://docs.snowflake.com/en/developer-guide/snowflake-ml/notebooks-on-spcs
- Fabric notebooks in VS Code:
  https://learn.microsoft.com/en-us/fabric/data-engineering/author-notebook-with-vs-code
- Palantir VS Code: https://www.palantir.com/docs/foundry/vs-code/overview
- Posit Workbench Jobs:
  https://docs.rstudio.com/ide/server-pro/user/rstudio-pro/guide/workbench-jobs.html
- MLflow Tracking: https://mlflow.org/docs/latest/ml/tracking

**User voice**

- SAS Communities:
  - https://communities.sas.com/t5/SAS-Viya/Proc-python-issues-in-SAS-Viya/td-p/986924
  - https://communities.sas.com/t5/SAS-Data-Science/How-does-SAS-Handle-errors-when-using-the-proc-python-function/td-p/824386
  - https://communities.sas.com/t5/SAS-Communities-Library/Hotwire-your-SWAT-inside-SAS-Studio/ta-p/835956
- saspy issue on large-table transfer: https://github.com/sassoftware/saspy/issues/298
- PharmaSUG 2026 paper:
  https://pharmasug.org/proceedings/2026/PO/PharmaSUG-2026-PO-392.pdf
- Surveys and threads:
  - https://lp.jetbrains.com/python-developers-survey-2024
  - https://survey.stackoverflow.co/2025/technology
  - https://workplace.stackexchange.com/questions/173117/restricted-from-installing-my-own-python-libraries
- SAS KB0044417.
