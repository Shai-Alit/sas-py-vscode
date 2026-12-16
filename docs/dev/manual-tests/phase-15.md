<!-- Copyright © 2026, Sean Ford and the Python on Viya contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Manual test pass — Phase 15 (Session idle timeout and keep-alive)

See [`setup.md`](setup.md) for pre-flight/activation and the tagging legend.

Add numbered items here (`15.1`, `15.2`, …) as slices land, the same way
every other phase file did.

## 15b — the session idle timeout

See `docs/phases/phase-15.md`'s 15b entry.

### One-time setup

1. Build a `.vsix` from this branch and install it
   (**Extensions → … → Install from VSIX**), then **Reload Window**.
2. Sign in to a Viya 4 profile; call it **P** below. Open **Output →
   Python on Viya** and keep it visible: every item reads the log.
3. Start with no timeout anywhere: **P** has no `idleTimeoutMinutes`, and
   `Python on Viya › Session: Idle Timeout Minutes` is `0`.

### Items

- [x] **15.1** **The default sends nothing.** Run **Python on Viya:
      Disconnect from SAS Viya**, then run any `.py` file with **Run
      File**.
      **Expect:** the run works, and the log has `Started a SAS Viya
      session…` and no line about an idle timeout.
- [x] **15.2** **The command is where users look.** Open the Command
      Palette and type `idle`; then open the **Python on Viya** Commands
      view.
      **Expect:** **Python on Viya: Set Session Idle Timeout** in the
      palette, and **Set Session Idle Timeout** (watch icon) in the
      Commands view's connection group, between **Switch Connection
      Profile** and **Add Connection Profile**.
- [x] **15.3** **Set it for this profile.** Run the command. Pick
      **Connection profile "P"** (its description reads `now uses the
      setting`), enter `120`, and choose **Disconnect** on the message
      that follows. Run the file again.
      **Expect:** the log says `Connection profile "P" now asks for an
      idle timeout of 120 minutes…`, and after `Started a SAS Viya
      session…`, `This session may sit idle for 120 minutes before SAS
      Viya ends it (connection profile "P").` **Settings (JSON)** shows
      `"idleTimeoutMinutes": 120` inside **P**.
- [x] **15.4** **Saving leaves the running session alone.** With the
      session from 15.3 still running, run the command for **P** again
      and enter `30`. On the message that follows, do **not** choose
      **Disconnect**: close it. Run the file again.
      **Expect:** the log says `Connection profile "P" now asks for an
      idle timeout of 30 minutes.`, and **Settings (JSON)** shows
      `"idleTimeoutMinutes": 30` inside **P**. The value is saved either
      way; closing the message only skips the disconnect. The run adds
      no new `Started…` line and no idle-timeout line: the session
      already running is reused and keeps 120. **Before 15.5**, run the
      command for **P**, enter `120`, and choose **Disconnect**.
- [x] **15.5** **The profile wins over all profiles.** Check that **P**
      is at `120` (the end of 15.4). Run the command, pick **All
      connection profiles**, enter `45`, and choose **Disconnect**. Run
      the file.
      **Expect:** the log adds `Connection profile "P" has its own idle
      timeout, which wins over this setting.`, and the run says
      `120 minutes … (connection profile "P")`, not 45. Now run the
      command for **P**, leave the box empty, choose **Disconnect**, and
      run the file: `45 minutes …
      (pythonOnViya.session.idleTimeoutMinutes)`.
- [x] **15.6** **Add and Edit ask for it.** Run **Edit Connection
      Profile** on **P**. After the compute context, the idle-timeout box
      is empty (P has none since 15.5); enter `0` and accept the rest.
      Disconnect and run the file.
      **Expect:** no idle-timeout line, even though the setting is still
      45: a profile's `0` keeps the deployment's own. **Add Connection
      Profile** asks the same question after the compute context.
- [x] **15.7** **Bad values are refused.** In the command's minutes box,
      type `-5`, then `481`, then `abc`.
      **Expect:** each time, `Enter a whole number of minutes from 0 to
      480, or leave it empty.` and the box stays open; press Escape and
      nothing changes. Then open **Preferences: Open User Settings
      (JSON)**, set `"pythonOnViya.session.idleTimeoutMinutes": -5`,
      remove **P**'s `idleTimeoutMinutes`, disconnect and run the file:
      the run works on the server's default, and the log warns that the
      setting is `-5`, not a whole number from 0 to 480. Set it back to
      `0`. Then set **P**'s `"idleTimeoutMinutes": -5` by hand: **P** is
      skipped, and the log says `idleTimeoutMinutes must be a whole number
      from 0 to 480`. Run **Add Connection Profile** for a throwaway
      profile **Q**: **P** is still in `settings.json`, `-5` and all.
      Delete **Q**, and remove **P**'s `idleTimeoutMinutes` by hand.
- [x] **15.8** **A notebook outlives the default fifteen minutes.** Set
      **P** to `20` with the command and disconnect. Open a new `.ipynb`,
      pick the **Python on Viya** kernel, and run a cell with `x = 42`.
      The log shows the 20-minute line. Leave VS Code alone for **17
      minutes**, then run a cell with `print(x)`.
      **Expect:** `42`, with no "The SAS Viya session ended" error. (This
      is the customer's case. To see the contrast, set **P** to `0`,
      disconnect, run `x = 42` again and wait 19 minutes, not 17: the
      server ended a session up to about 100 s past its timeout in
      Finding 15.5. The error then names **Python on Viya: Set Session
      Idle Timeout**.)

Afterwards, clear **P**'s value with the command, and set the setting
back to `0`.
