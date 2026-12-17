<!-- Copyright © 2026, Sean Ford and the Python on Viya contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# ADR-0052 — Every run turns `sas2py`'s data-transfer log hiding off, in a step that also does the run's restart

- **Status:** Accepted
- **Date:** 2026-12-17
- **Decides:** how a run shows why `SAS.sd2df` or `SAS.df2sd` failed
- **Amends:** [ADR-0041](0041-startup-snippet-is-a-separate-step-in-the-same-job.md)
  (a run's restart moves out of the snippet's step and the user's step into
  a new step ahead of both; Reset Python State's job is unchanged)
- **Constrained by:** [ADR-0014](0014-python-is-submitted-as-an-uploaded-file.md)
  (`Program.bytes` reaches the interpreter unmodified, and `SYSCC` is the
  success signal). This ADR does **not** amend it.
- **Executed in:** the post-release fix "show a failed `sd2df`'s own error"
  ([`docs/phases/phase-16.md`](../phases/phase-16.md))
- **Evidence:** Findings 16.7, 16.9, 16.10, 16.11 and 16.12

## Context

`sas2py`, the module behind PROC PYTHON's `SAS` object, hides the SAS log
of its data transfers by default. While `sd2df` or `df2sd` runs, it sends
the log to `sas2py.log` in WORK with `proc printto`, then puts it back.

When `sd2df` fails, for example on a view over a library that is not
assigned, it raises before putting the log back (Finding 16.7). The SAS
`ERROR:` lines that say why, the traceback, and even what the run printed
before the failure all land in that file (Finding 16.9). The run showed
only "Unhandled Python exception". ADR-0039's 2026-12-17 amendment stopped
the redirect from silencing every *later* run, but the run that failed
still hid its own cause, and its Variables snapshot went into the file too.

Two designs were considered:

- **A. Print the file into the failed run's log.** Delete any old
  `sas2py.log` before the user's step, put the log back after it, and when
  the run failed print the file between markers. The file gains about 150
  lines of socket notes per successful transfer and is never overwritten
  (Finding 16.9), and its `ERROR:` lines arrive typed `error` when printed,
  so they would need prefixing or deliberate handling. It also needs marker
  parsing.
- **B. Turn the hiding off.** `SAS.hideLOG(False)` is `sas2py`'s documented
  switch (Finding 16.11). With it off, a failing `sd2df` writes its
  `ERROR:` lines, traceback and the run's output straight into the job's
  log, no file is created, and nothing is left redirected.

B is smaller and puts the error where every other error already goes.

## Decision

**Every `execute()` job runs a step that calls `SAS.hideLOG(False)` before
the startup snippet's step and the user's, and when the run restarts the
interpreter, that step does the restart.** A restarting job becomes:

```sas
options nosyntaxcheck;                                  /* ADR-0039 */
%if %sysfunc(getoption(obs))=0 %then %do; options obs=max; %end;
proc printto; run;                                      /* ADR-0039, 2026-12-17 */
%let PYVIYA_NOTES=%sysfunc(getoption(notes)); options nonotes;  /* ADR-0043 */
<ADR-0038's ODS wrapper>
proc python restart;                                    /* this ADR */
submit;
getattr(SAS, "hideLOG", lambda hide: None)(False)
endsubmit;
run;
proc python infile=PYVSTART; run;                       /* snippet, when seeding */
%let PYVIYA_STARTCC=&syscc; %let syscc=0;
proc python infile=PY000042;  run;                      /* user    */
ods html5(id=vscode) close;
options &PYVIYA_NOTES;
```

A job that does not restart has `proc python;` in place of
`proc python restart;`.

1. **The step does the restart.** A restart creates a new `SAS` object with
   the hiding back on (Finding 16.12), so a call made before it would be
   undone. Neither the snippet's step nor the user's step restarts any more;
   both reuse the interpreter this step started, as the user's step already
   reused the snippet's (Finding 12.22).
2. **The setting lasts one run.** Every run's job turns the hiding off,
   whether or not it restarts. A user's own `SAS.hideLOG(True)` holds for
   the rest of that run. A startup snippet's holds only for the run that
   seeds it, since the step runs before the snippet's; the next run turns
   it off again, and after Reset Python State it holds for no user code at
   all. A user who wants the hiding back calls it in their own code.
3. **The `getattr` keeps a `sas2py` without `hideLOG` from failing every
   run.** The call then does nothing; ADR-0039's `proc printto; run;` still
   stops a failed `sd2df` from silencing later runs.
4. **The step's prompt lines are dropped.** It adds bare `>>>` lines, typed
   `normal` (Finding 16.12). From the `source` echo of its call to the echo
   of the next statement that is not its own `endsubmit;` or `run;`, a line
   that is only a prompt is dropped; anything else it logs is shown. If log
   lines are dropped inside that span, prompts are shown again, so a lost
   echo cannot hide the run's own. When the run restarts, the interpreter
   banner now comes from this step instead of the user's; it is shown as
   before, or kept with the snippet's lines when seeding, as before.
5. **Reset Python State's job is unchanged.** It runs no user code, and the
   next run's job turns the hiding off again.
6. **A failure of the step itself is not told apart.** When seeding, its
   `SYSCC` and any non-prompt lines are counted as the snippet's; otherwise
   they fail the user's run. Accepted: the `getattr` leaves nothing in the
   call to fail, and the statements are the ones Finding 16.12 probed.

## Consequences

- A failed `sd2df` shows its `ERROR:` lines and traceback in the run's
  output, and the run's Variables view works, since nothing is left
  redirected.
- A failing `df2sd` should show its `ERROR:` lines too. It never raised
  (Finding 16.10), so before this its cause was in the file only. This is
  read from `sas2py`'s source (one flag guards both functions' redirect),
  not probed with the hiding off; manual item 16.32 checks it.
- A successful `sd2df` writes about 40 lines of socket notes into the job's
  log (Finding 16.11; `df2sd` presumably similar). All were typed `note`,
  and `logFilter.ts` drops every `note` line, so they are not shown. A run
  also turns notes off (ADR-0043), which may stop them being written; that
  was not probed.
- The call relies on `hideLOG`'s documented meaning. If a later `sas2py`
  changes it, the run falls back to today's behaviour, not to a failure.
- Every run's job gains one short `PROC PYTHON` step. A restart costs the
  same as before; it only moves.
