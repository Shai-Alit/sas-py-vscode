<!-- Copyright © 2026, Sean Ford and the Python on Viya contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Manual test pass — Phase 15 (Session idle timeout and keep-alive)

See [`setup.md`](setup.md) for pre-flight/activation and the tagging legend.

Add numbered items here (`15.1`, `15.2`, …) as slices land, the same way
every other phase file did.

## 15b — the idle timeout setting

See `docs/phases/phase-15.md`'s 15b entry.

### One-time setup

1. Build a `.vsix` from this branch and install it
   (**Extensions → … → Install from VSIX**), then **Reload Window**.
2. Sign in to a Viya 4 profile. Open **Output → Python on Viya** and keep
   it visible: every item reads the log.
3. Change the setting through **Settings** (search for
   `idleTimeoutMinutes`), not by typing JSON, except in 15.5.

### Items

- [ ] **15.1** **The default sends nothing.** With
      `Python on Viya › Session: Idle Timeout Minutes` at `0`, run
      **Python on Viya: Disconnect from SAS Viya**, then run any `.py`
      file with **Run File**.
      **Expect:** the run works, and the log has `Started a SAS Viya
      session…` and no line about an idle timeout.
- [ ] **15.2** **The setting is asked for and confirmed.** Set it to
      `120`. Run **Disconnect**, then run the file again.
      **Expect:** after `Started a SAS Viya session…`, the log reads
      `This session may sit idle for 120 minutes before SAS Viya ends it
      (pythonOnViya.session.idleTimeoutMinutes).`
- [ ] **15.3** **A running session keeps its timeout.** Without
      disconnecting, change the setting to `30` and run the file again.
      **Expect:** no new `Started…` line and no idle-timeout line: the
      session already running is reused and keeps 120. The Settings
      description says so.
- [ ] **15.4** **A notebook outlives the default fifteen minutes.** Set
      the setting to `20`. Open a new `.ipynb`, pick the **Python on
      Viya** kernel, and run a cell with `x = 42`. The log shows the
      20-minute line. Leave VS Code alone for **17 minutes**, then run a
      cell with `print(x)`.
      **Expect:** `42`, with no "The SAS Viya session ended" error. (This
      is the customer's case. To see the contrast at `0`, wait 19
      minutes, not 17: the server ended a session up to about 100 s past
      its timeout in Finding 15.5.)
- [ ] **15.5** **A bad hand-edited value is refused and said.** Open
      **Preferences: Open User Settings (JSON)** and set
      `"pythonOnViya.session.idleTimeoutMinutes": -5`. Run
      **Disconnect**, then run the file.
      **Expect:** the run works on the server's default, and the log has a
      warning that the setting is `-5`, not a whole number from 0 to
      480, so the server's own idle timeout applies. Set it back to `0`
      afterwards.
