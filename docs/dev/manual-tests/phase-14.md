<!-- Copyright © 2026, Sean Ford and the Python on Viya contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Manual test pass — Phase 14 (Workspace insight and concurrency)

See [`setup.md`](setup.md) for pre-flight/activation and the tagging legend.

Add numbered items here (`14.1`, `14.2`, …) as slices land, the same way
every other phase file did.

## 14b — the "stub only" warning is quieted

See `docs/phases/phase-14.md`'s 14b entry.

Each item opens a ready-made folder under
`docs/dev/manual-tests/fixtures/phase-14/`. Those folders already hold the
test file and any starting settings, so you never create a folder or type
JSON. Items 14.4 and 14.5 change **user** settings, and do it through the
Settings UI.

### One-time setup

1. Build a `.vsix` from this branch and install it
   (**Extensions → … → Install from VSIX**), then **Reload Window**. The
   Python and Pylance extensions must also be installed.
2. Connect to your Viya profile (status bar profile item), and check the
   connection succeeds.
3. Check that `sas_kernel` is on the Viya profile but **not** in the local
   interpreter you will pick. **Python on Viya: Show Environment** lists it
   under "only on this Viya profile". If your profile lacks it, use any
   package from that list: edit `test_import.py` in each fixture folder to
   import it (mind that the list shows pip **distribution** names —
   `SAS_kernel` → `import sas_kernel`, `PyYAML` → `import yaml`,
   `Pillow` → `import PIL`).

### For every item

- **Open:** **File → Open Folder** on the fixture folder the item names.
  Check the Explorer header shows that folder's name (`14.1`, `14.2`, …).
  Never run these items with this repository's root open — the refresh
  writes into the open folder's `.vscode/settings.json`.
- **Interpreter:** if the status bar shows no interpreter, run
  **Python: Select Interpreter** and pick any local one.
- **"Run Refresh Environment Info"** means: open the Command Palette
  (**View → Command Palette**, or `Ctrl+Shift+P`), type `Refresh
  Environment`, and pick **Python on Viya: Refresh Environment Info**. It
  has no button anywhere else. It asks Viya again for the list of Python
  packages installed there, compares it with your local interpreter, and
  writes stubs and settings for the packages that are only on Viya — the
  part these items test. It needs a live connection, takes a few seconds,
  and opens the package list in an editor tab when done; you can close
  that tab.
- **Output:** **View → Output**, pick **Python on Viya** in the dropdown,
  and leave it open. If an item doesn't do what it says, copy this
  channel's contents into the report.
- **Reset when done** (also before re-running an item): in the fixture
  window, **Terminal → New Terminal** — it opens in the fixture folder —
  and run:

  ```sh
  node ../reset.mjs
  ```

  It prints `reset 14.1`, `reset 14.2`, `reset 14.3`. It deletes each
  fixture's `.pythonOnViya/` and `.vscode/` and rewrites `test_import.py`
  and the starting `.vscode/settings.json` — nothing else, so it can't
  remove a fixture. It works in PowerShell and bash. Then run **Python:
  Restart Language Server** so Pylance forgets the deleted stubs.

### Items

- [x] **14.1** **A fresh workspace.** Open `fixtures/phase-14/14.1` (it holds
  only `test_import.py`).
  1. Open `test_import.py`. `import sas_kernel` shows a squiggle — expected
     before any refresh.
  2. Run **Python on Viya: Refresh Environment Info**. The status bar
     shows "Checking the Python environment on SAS Viya…" while it runs.
  3. A notification appears offering **Restart Language Server** and
     **Reload Window**. Click **Restart Language Server**.

  **Expect:** the Explorer now shows `.vscode/` and `.pythonOnViya/`;
  `.pythonOnViya/typings/sas_kernel/` exists; `.vscode/settings.json`
  contains

  ```json
  {
    "python.analysis.stubPath": ".pythonOnViya/typings",
    "python.analysis.diagnosticSeverityOverrides": {
      "reportMissingModuleSource": "none"
    }
  }
  ```

  and `import sas_kernel` has no squiggle — neither red nor yellow.

  **If no notification appears or the folders aren't created:** stop and
  report the **Python on Viya** output channel contents — the item has
  failed, and the next items depend on it.

- [x] **14.2** **Other rules are kept.** Open `fixtures/phase-14/14.2`. Its
  `.vscode/settings.json` already sets one unrelated rule,
  `"reportUnusedImport": "warning"`.
  1. Run **Refresh Environment Info**.

  **Expect:** `.vscode/settings.json`'s `diagnosticSeverityOverrides`
  object now holds both `"reportUnusedImport": "warning"` and
  `"reportMissingModuleSource": "none"`, and `stubPath` was added.
- [x] **14.3** **The user's own choice stands.** Open
  `fixtures/phase-14/14.3`. Its `.vscode/settings.json` already sets
  `"reportMissingModuleSource": "warning"`.
  1. Run **Refresh Environment Info**, then **Restart Language Server**
     from the notification.
  2. Before looking at the squiggle, check the refresh did its part:
     `.pythonOnViya/typings/sas_kernel/` exists, and
     `.vscode/settings.json` now also has
     `"python.analysis.stubPath": ".pythonOnViya/typings"`. If either is
     missing, stop: that is the failure — report it with the **Python on
     Viya** channel contents.

  **Expect:** `"reportMissingModuleSource"` is still `"warning"`;
  `import sas_kernel` shows a **yellow** squiggle whose hover mentions a
  stub file / `reportMissingModuleSource`; the **Python on Viya** channel
  has no line about the override.

  **If there is no yellow squiggle**, note in the report whether
  `.vscode/settings.json` still says `"warning"`, then narrow it down:
  delete the whole `diagnosticSeverityOverrides` entry (leave `stubPath`),
  save, and run **Python: Restart Language Server**. Record whether a
  yellow squiggle appears now. If it still doesn't, Pylance is not
  reporting the "stub only" warning for these generated stubs at all, and
  the failure is in 14b's premise, not in the setting handling.

- [x] **14.4** **Set at user scope only.** Open `fixtures/phase-14/14.1`
  (reset first if 14.1 left files behind).
  1. Open the Settings UI (**File → Preferences → Settings**, or
     `Ctrl+,`) and select the **User** tab.
  2. Search for `diagnosticSeverityOverrides`. Pylance's setting has no
     form here — click **Edit in settings.json** under it. VS Code opens
     your user `settings.json` with the setting already inserted; inside
     its `{ }` type `"reportMissingModuleSource": "information"`. Save.
  3. Run **Refresh Environment Info**.

  **Expect:** the fixture's `.vscode/settings.json` has `stubPath` but
  **no** `diagnosticSeverityOverrides` entry.

  4. Undo step 2: delete the setting you added from user `settings.json`.
- [x] **14.5** **Stubs turned off.** Open `fixtures/phase-14/14.1` (reset
  first).
  1. Settings UI → **User** tab → search `pylanceStubs`. Untick
     **Python On Viya › Pylance Stubs: Enabled**.
  2. Run **Refresh Environment Info**.

  **Expect:** no notification, and neither `.vscode/` nor
  `.pythonOnViya/` is created in the fixture folder.

  3. Tick the box again.

## 14c — the Variables view

See `docs/phases/phase-14.md`'s 14c entry and [The Variables view](../../variables.md).

### One-time setup

1. Build a `.vsix` from this branch and install it
   (**Extensions → … → Install from VSIX**), then **Reload Window**.
2. **File → Open Folder** on `docs/dev/manual-tests/fixtures/phase-14/14c`.
3. Connect to your Viya profile. The profile's Python must have `numpy` and
   `pandas` (verde's does: pandas 3.0.5, Finding 14.13).
4. Open the **Python on Viya** sidebar from the activity bar. The
   **Variables** view sits under **Commands**. Before any run it says *Run a
   Python file or notebook cell on SAS Viya to see the variables it
   leaves.*, and its title reads **Run File**.
5. Keep **View → Output → Python on Viya** open; paste it into any failure
   report.

### Items

- [x] **14.6** **Run File fills the view.** Open `variables_demo.py` and run
      **Python on Viya: Run File**.

  **Expect**, as soon as the run ends and with no click:
  - Rows, alphabetical: `Slow`, `answer`, `array`, `flag`, `frame`,
    `greeting`, `helper`, `huge`, `nothing`, `numbers`, `pair`, `ratio`,
    `series`, `settings`, `slow`, `tags`. No `json`, `time`, `np`, `pd`,
    `SAS`, `sas2py` or `sys`.
  - `answer` reads `int  41`; `pair` reads `tuple  len 1  (1,)`;
    `numbers` reads `list  len 5000000  [0, 1, 2, …` (cut short);
    `greeting` shows the start of the text with `é`, `&`, `%` and the quotes
    intact; `huge` reads `int  <int>`.
  - `array` reads `ndarray[float64]  (2000, 500)  7.6 MiB`; `frame` reads
    `DataFrame  (1000, 3)` and a size; `series` reads `Series  (1000,)`
    and a size.
  - `slow` reads just `Slow`, and the run did **not** take 3 extra seconds
    (the view never called its `__repr__`).
  - Hovering `frame` shows `frame: pandas.DataFrame` (pandas 3; under
    pandas 2 it reads `pandas.core.frame.DataFrame`) and `shape (1000, 3)`.
  - The run's output shows only what the program printed: no lines from
    the helper.

- [x] **14.7** **Run File replaces the list.** Edit `variables_demo.py`:
      delete the `answer = 41` line, save, and run **Run File** again.

  **Expect:** while it runs, the view says *Running… showing the variables
  from the previous run.* and still lists `answer`. When it ends, `answer`
  is gone (Run File starts a fresh interpreter). Undo the edit afterwards.

- [x] **14.8** **A notebook has its own list, and it accumulates.** Open
      `variables_demo.ipynb`, pick the **Python on Viya** kernel, and run
      the first cell, then the second.

  **Expect:** the view's title changes to `variables_demo.ipynb`. After the
  first cell it lists `first` and `items`; after the second, `first`,
  `items` and `second`. Click into `variables_demo.py`: the title goes back
  to **Run File** and shows 14.6's list. Click back into the notebook: its
  list is back.

- [x] **14.9** **A cancelled cell leaves the list marked stale.** In the
      notebook, run the third cell (it sleeps 20 s) and stop it with the
      cell's **Interrupt** button after a few seconds.

  **Expect:** during the run the view says it is running and still shows
  `first`, `items`, `second`. After the interrupt it says *The last run's
  variables could not be read, so these are from an earlier run.* and
  still lists them. Wait 20 s, run the second cell again: the note goes
  away.

- [x] **14.10** **Past the size limit, the rest are counted, and the run
      still succeeds.** Open `many_variables.py` and run **Run File**.

  **Expect:** the run reports success (not a failure, and no `SYSCC=1012`
  in the output); the view lists `value_000`, `value_001`, … up to a few
  hundred, and says *N more variables are not shown: the list is limited
  in size.* with N filling the gap to 600.

- [x] **14.11** **A failing program still updates the list.** Add a last
      line `1 / 0` to `variables_demo.py` and run **Run File**.

  **Expect:** the run fails with `ZeroDivisionError` as usual, and the view
  still shows 14.6's names (they were all assigned before the error). Undo
  the edit afterwards.

- [x] **14.12** **Reset Python State empties Run File's list.** After 14.6,
      run **Python on Viya: Reset Python State** with `variables_demo.py`
      open.

  **Expect:** when the reset finishes, the view's list is empty and it
  says *Run a Python file or notebook cell on SAS Viya to see the
  variables it leaves.* Switch to the notebook: its list is still there.

## 14c-ii — opening a variable

See `docs/phases/phase-14.md`'s 14c-ii entries,
[ADR-0050](../../adr/0050-variables-open-through-an-inspect-job.md) and
[The Variables view](../../variables.md#opening-a-variable).

### One-time setup

1. Build a `.vsix` from this branch, install it and **Reload Window**, as
   for 14c.
2. **File → Open Folder** on
   `docs/dev/manual-tests/fixtures/phase-14/14c-ii`, and connect. The
   profile's Python needs `numpy` and `pandas`.
3. Open `inspect_demo.py` and run **Python on Viya: Run File**. The run
   takes a few seconds (it builds a 300,000-row frame). `Loud`'s methods
   each sleep ten seconds, so any pause of about ten seconds in the items
   below means the extension called one: report it.
4. Keep **View → Output → Python on Viya** open.

### Items

- [x] **14.13** **The sidebar is a table.** **Expect:** the Variables view
      shows Name, Type, Size and Value columns. Clicking a heading sorts by
      it, and clicking again reverses it. Sorting by Size puts `cube`
      before `big`. Hovering `settings` shows its full type and
      *Double-click to open*; hovering `loud` does not offer to open.

- [x] **14.14** **A dict opens in a tab, and goes deeper.** Double-click
      `settings`.

  **Expect:** within a couple of seconds an editor tab titled `settings`
  lists `'name'`, `'sizes'`, `'nested'`, `7`, `(1, 2)` and `'object'`.
  `'object'` reads type `Loud` with no value, with no ten-second pause.
  Double-click `'nested'`, then `'deep'`: the tab's title and breadcrumb
  read `settings › 'nested' › 'deep'`, and it lists `'deeper'`. Double-click
  `'deeper'`: three items, the last a `tuple`. Click `settings` in the
  breadcrumb: back to the top level. Double-click `settings` in the sidebar
  again: the same tab comes forward, not a second one.

- [x] **14.15** **A long list is cut at 1,000.** Double-click `many`.
      **Expect:** a tab listing `[0]` … `[999]`, with the note *500 more
      items are not shown: only the first 1000 are listed.*

- [x] **14.16** **A DataFrame opens in the data viewer.** Double-click
      `people`.

  **Expect:** a data viewer tab with columns `rid`, `age`, `name`,
  `joined`, `score` and `thing`, each heading with its dtype in brackets,
  and four rows. `r2`'s `joined` and `score` are empty; `r3`'s `score` reads
  `inf`; `thing` reads `<Loud>`, `1`, `text` and `2024-01-02`, with no
  ten-second pause. The filter box's placeholder mentions a pandas query
  expression.
  - Sort by `age`, then descending: `Cy`, `Ana`, then the two 27s.
  - Sort by `rid` descending: `r4` first.
  - Type `age > 30` in the filter and press Enter: `Ana` and `Cy` only.
    Then `age >`: an error from pandas, and no rows. Clear the filter.
  - Sort by `thing`: a message that pandas could not sort by this column,
    with no ten-second pause.

    STF - 12/3/2026 - sorting takes 5-6 seconds which is unacceptably long. so does the query.

- [x] **14.17** **Paging a large frame.** Double-click `big`.
      **Expect:** 300,000 rows. Drag the scrollbar to the end: the last row
      is `n` = 299999 within a few seconds. Sort `half` descending:
      149999.5 first. Filter `n % 100000 == 0`: three rows.

      STF - 12/3/2026 - took 10-15 seconds for the scroll to the end to show.

- [x] **14.18** **The other frame kinds, and what does not open.**
      **Expect:** `series` opens with `rid` and `age`; `matrix` opens with
      an index column and four columns of 0–11. Double-click `holder`, then
      its `'inner'` row: the data viewer opens on the same four rows as
      14.16. Double-clicking `cube` or `loud` does nothing.

- [x] **14.19** **Refused during a run.** Leave the `settings` tab open.
      Open `slow_run.py` and run **Run File** (it sleeps 20 s); while it
      runs, double-click `settings` in the sidebar.

  **Expect:** an information message, *A run is in progress. Open settings
  again when it has finished.*, and nothing opens. When the run ends, the
  sidebar no longer lists `settings`, and the `settings` tab shows a
  **Refresh** button. Click it: the tab says *This variable no longer
  exists. A later run may have removed or changed it.*

- [x] **14.20** **A notebook's variables open in its own session.** Open
      `../14c/variables_demo.ipynb`, pick the **Python on Viya** kernel,
      run its first two cells, and double-click `items` in the sidebar.
      **Expect:** a tab listing the notebook's `items`. Switch to
      `inspect_demo.py`, run **Run File** again, and double-click
      `settings`: it opens from Run File's session, not the notebook's.

## 14c-iii — opening a variable made fast

See `docs/phases/phase-14.md`'s entry "14c-iii — opening a variable made
fast", ADR-0050's 2026-12-03 amendment, and
[The Variables view](../../variables.md#finding-and-copying).

### One-time setup

1. Build a `.vsix` from this branch, install it and **Reload Window**, as
   for 14c.
2. **File → Open Folder** on
   `docs/dev/manual-tests/fixtures/phase-14/14c-iii`, and connect. The
   profile's Python needs `numpy` and `pandas`.
3. Open `fast_demo.py` and run **Python on Viya: Run File**. `Loud`'s
   methods each sleep ten seconds, as in 14c-ii: a pause of about ten
   seconds anywhere below means the extension called one. Report it.
4. Keep **View → Output → Python on Viya** open. Nothing below should add
   a warning to it.

### Items

- [x] **14.21** **Small values open at once; others in about a second.**
      Double-click `settings`.
      **Expect:** its tab lists its items with no noticeable wait: its top
      level came back with the run. Double-click `'nested'`, then
      `'deep'`: about a second each. Click `settings` in the breadcrumb,
      then double-click `'nested'` again: both immediate, since they were
      already seen. Double-click `many`: about a second, since its 1,000
      listed items are too many to come back with the run; close its tab
      and double-click it again: at once. Run **Run File** again, click
      **Refresh** in the `settings` tab, and double-click `'nested'`:
      about a second, since a run starts afresh.

- [x] **14.22** **A frame opens in one step, and repeats are instant.**
      Double-click `big`.
      **Expect:** the data viewer shows its first rows at once (its first
      100 came back with the run); the next hundred arrive within about a
      second. Scroll back to the top: no wait.
      Sort `half` descending: about a second, 149999.5 first. Sort
      ascending, then descending again: the second descending sort is
      immediate. Filter `n % 100000 == 0` and press Enter: three rows.
      Clear the filter and set it again: immediate. Scrolling to the end
      takes a few seconds, as before.

- [x] **14.23** **The name filter.** In the sidebar, type `PE` in the box
      above the table.
      **Expect:** only `people` is listed, and the count beside the box
      reads *1 of* the total. Clear the box: everything is back, and the
      count disappears. Open `settings` and type `n` in its tab's box:
      `'name'` and `'nested'` only.

- [x] **14.24** **The hide options are kept.** Tick **Hide \_private
      names** and **Hide functions and classes**.
      **Expect:** `_scratch` disappears with the first; `helper`, `Loud`
      and `Shape` with the second; `loud` (an instance) stays. Run **Run
      File** again: still hidden. **Reload Window** and run again: the
      boxes are still ticked. Untick both.

- [x] **14.25** **Copy Name and Copy Value.** Right-click `settings` in the
      sidebar and choose **Copy Name**, then paste into an editor: it
      reads `settings`. Right-click `answer`, **Copy Value**, paste: `41`.
      **Expect:** also, right-click `loud`: **Copy Value** is not offered
      (it shows no value) and there is no pause. The menu shows none of
      VS Code's Cut, Copy and Paste. In `settings`'s tab, right-click
      `'name'` and **Copy Value**: `'demo'`.

- [x] **14.26** **Show Column Summary.** Right-click `people` and choose
      **Show Column Summary**.
      **Expect:** a data viewer tab titled *people (column summary)*, one
      row per column. `age`: non-null 4, null 0, min 27, max 45, mean
      33.25. `score`: null 1, max `inf`. `name`: distinct 4. `thing`:
      non-null 4 and nothing else, with no ten-second pause. Sort by Null
      descending: `joined` and `score` first. Type `sc` in the filter and
      press Enter: `score` only. **Show Column Summary** is not offered on
      `settings`, and on `holder`'s tab it is offered on `'inner'`.

- [x] **14.27** **Refused while stale or running.** Leave `holder`'s tab
      open. Open `slow_run.py` and run **Run File** (it sleeps 20 s);
      while it runs, right-click `people` in the sidebar and choose **Show
      Column Summary**.
      **Expect:** *A run is in progress. Open people again when it has
      finished.*, and nothing opens. When the run ends, right-click
      `'inner'` in `holder`'s tab and choose **Show Column Summary**: *This
      listing is out of date. Refresh it, then try again.*

- [x] **14.28** **A run in one notebook refreshes what another opens.**
      Notebooks on one profile share a session, so a run in either changes
      what both would open. Open `shared_a.ipynb`, pick the **Python on
      Viya** kernel and run its first cell only. Open `shared_b.ipynb`,
      pick the same kernel and run its cell. With B active, double-click
      `shared`, then `box`, in the sidebar.
      **Expect:** `shared` opens with `v` from 0; `box`'s tab lists
      `'old'`. Close the `shared` viewer, leave `box`'s tab open, switch to
      A and run its second cell. Switch back to B: its sidebar still lists
      what B's own run saw. Double-click `shared`: `v` starts at 1000 (A's
      run sent the new frame back, so it opens at once). Scroll past row
      200: values run on from 1200, never back to 200 or below. `box`'s
      tab shows a **Refresh** button; click it: `'new'`.

## 14d — the libraries trees refreshed by every run

See `docs/phases/phase-14.md`'s entry "14d — the libraries trees refreshed
by every run" and [Browsing SAS libraries](../../browsing-sas-libraries.md#which-session-it-shows).

### One-time setup

1. Build a `.vsix` from this branch, install it and **Reload Window**, as
   for 14c.
2. **File → Open Folder** on
   `docs/dev/manual-tests/fixtures/phase-14/14d`, and connect. Open no
   notebook yet: 14.30 needs the notebooks' session not yet started.
3. Open the **SAS Libraries** and **CAS** views and keep both visible.
4. Keep **View → Output → Python on Viya** open. Nothing below should add
   a warning to it.

### Items

- [x] **14.29** **A run's libref and table appear when it ends.** Open
      `libs_demo.py`. Expand `WORK` in SAS Libraries; the view's title
      reads *Run File*. Run **Python on Viya: Run File**.
      **Expect:** about a second after the run ends, without pressing
      Refresh, the tree lists `P14D`, and `WORK` lists `FROM_RUN_FILE`
      (still expanded). Click `FROM_RUN_FILE`: the data viewer shows 3
      rows. Run `libs_clear.py`: `P14D` and `FROM_RUN_FILE` disappear the
      same way.

- [x] **14.30** **The tree follows the active editor's session.** Open
      `libs_notebook.ipynb` and pick the **Python on Viya** kernel.
      **Expect:** the view's title reads *libs_notebook.ipynb*, and the tree
      shows *This notebook has no SAS Viya session yet. Run a cell to start
      one, then refresh.* Run the cell: when it ends the tree lists the
      notebook session's libraries, and `WORK` lists `FROM_NOTEBOOK`. Click
      it: the data viewer shows 2 rows. Switch to `libs_demo.py`: the title
      reads *Run File* and `WORK` does not list `FROM_NOTEBOOK`. Run
      **Run File** while the tree shows Run File's session: `WORK` lists
      `FROM_RUN_FILE`. Switch back to the notebook: `WORK` lists
      `FROM_NOTEBOOK` and not `FROM_RUN_FILE`. Run `libs_clear.py` to
      finish.

- [x] **14.31** **The CAS tree refreshes after a run.** In the CAS view,
      expand the server and `CASUSER`. Run `cas_demo.py`.
      **Expect:** when the run ends, without pressing Refresh, `CASUSER`
      lists `P14D_CAS`. Run `cas_clear.py`: it disappears the same way.

## Post-release fix — a `SASDataFrame` in the Variables view

See `docs/phases/phase-14.md`'s entry "Post-release fix — a
`SASDataFrame` in the Variables view" and Finding 14.23.

### One-time setup

1. Build a `.vsix` from this branch, install it and **Reload Window**, as
   for 14c.
2. **File → Open Folder** on
   `docs/dev/manual-tests/fixtures/phase-14/sasdf`, and connect. The
   profile's Python needs `pandas` and `swat`.
3. Keep **View → Output → Python on Viya** open. Nothing below should add
   a warning to it.

### Items

- [x] **14.32** **A `SASDataFrame` has a size and opens.** Open
      `sasdf_demo.py` and run **Python on Viya: Run File**.
      **Expect:** in the Variables view, `sdf` reads `SASDataFrame` with
      `300 × 3` and a size in memory, the same size as `plain` (a
      `DataFrame`). Hover over `sdf`: the type reads
      `swat.dataframe.SASDataFrame` and says it can be opened.
      Double-click it: the data viewer opens at once with its 300 rows,
      the index first, then `month`, `net_sales` and `region`. Sort by
      `net_sales` descending: row 299 comes first. Filter with
      `region == "west"`: 100 rows. Right-click `sdf` → **Show Column
      Summary**: three rows, `net_sales` with its minimum, maximum and
      mean.
