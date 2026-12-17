<!-- Copyright © 2026, Sean Ford and the Python on Viya contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Manual test pass — Phase 16 (Folder transfer in both directions)

See [`setup.md`](setup.md) for pre-flight/activation and the tagging legend.

Add numbered items here (`16.1`, `16.2`, …) as slices land, the same way
every other phase file did.

## 16b — Upload Folders...

See `docs/phases/phase-16.md`'s 16b entry and
[ADR-0051](../../adr/0051-folder-upload-merges-into-an-existing-folder.md).

Every item uploads from `docs/dev/manual-tests/fixtures/phase-16/16b/`.
`upload_demo/` holds three files in four folders:

```text
upload_demo/
  readme.txt
  data/
    a.csv
    nested/
      deep/
        b.py
```

### One-time setup

1. Build a `.vsix` from this branch, install it (**Extensions → … →
   Install from VSIX**), then **Reload Window**.
2. Connect to your Viya profile, and check the connection succeeds.
3. In **SAS Content**, under **My Folder**, create a folder called
   `p16_scratch`. Every SAS Content item uploads into it.
4. In **SAS Server**, find a folder you can write to. Every SAS Server item
   uploads into it; the items call it **the server folder**. `/tmp` works
   on most deployments; the root and your home folder may be read-only.
5. **View → Output**, pick **Python on Viya**, and leave it open. If an
   item doesn't do what it says, copy this channel into the report.

**Clean up when done:** delete `p16_scratch` from SAS Content, and the
`upload_demo` and `Upload_Demo` folders and the `big_upload` folder from
the server folder. Run `node docs/dev/manual-tests/fixtures/phase-16/make-big.mjs --remove`
if you made `big_upload`.

### Items

- [x] **16.1** **The menus.** Right-click `p16_scratch` in **SAS Content**,
      then the server folder in **SAS Server**. Both menus show **Upload
      Files...**, **Upload Folders...** and **Download...**, in that order,
      in one group. Right-click a file in either view: **Upload Folders...**
      is not there.
- [x] **16.2** **A new tree in SAS Content.** Right-click `p16_scratch` →
      **Upload Folders...**. The picker picks folders only and allows
      several. Pick `upload_demo` and click **Upload**.
  1. A notification shows progress, then: _Uploaded 3 files to
     "p16_scratch"._
  2. Expand `p16_scratch`: `upload_demo` holds `readme.txt` and `data`,
     `data` holds `a.csv` and `nested`, and `nested/deep` holds `b.py`.
  3. Open `b.py`: it reads `print("deep")`.
- [x] **16.3** **Uploading again merges, and replaces nothing.** Repeat 16.2
      exactly.
  1. The message is an error: _Uploaded 0 of 3 files to "p16_scratch". The
     rest could not be uploaded. See the Python on Viya log for details._
  2. `p16_scratch` still holds one `upload_demo`, not two, and nothing
     inside it has changed.
  3. The log has three lines starting `SAS Content: upload of
     "upload_demo/...`, each saying the file already exists.
- [x] **16.4** **A partial re-run finishes the job.** In SAS Content, delete
      `p16_scratch/upload_demo/data/nested`. Upload `upload_demo` into
      `p16_scratch` again.
  1. The message: _Uploaded 1 of 3 files to "p16_scratch". The rest could
     not be uploaded. See the Python on Viya log for details._
  2. `data/nested/deep/b.py` is back. The log names `readme.txt` and
     `a.csv` as already there.
- [x] **16.5** **SAS Content merges ignoring case.** Rename
      `p16_scratch/upload_demo` to `UPLOAD_DEMO`. Upload `upload_demo` into
      `p16_scratch` again.
  1. `p16_scratch` holds only `UPLOAD_DEMO`; no `upload_demo` was created.
  2. The message counts 0 of 3 uploaded, as in 16.3.
- [x] **16.6** **A new tree on the SAS server.** Right-click the server
      folder → **Upload Folders...**, pick `upload_demo`.
  1. _Uploaded 3 files to "…"_, naming the server folder.
  2. The tree matches 16.2's.
- [x] **16.7** **The SAS server merges exactly.** Repeat 16.6: the message
      counts 0 of 3, and there is still one `upload_demo`. Then rename
      `upload_demo` on the server to `Upload_Demo` and upload again.
  1. _Uploaded 3 files to "…"._
  2. The server folder now holds both `Upload_Demo` and a new
     `upload_demo`: the server's names are case-sensitive (Finding 16.1).
- [x] **16.8** **A file in the way of a folder.** Delete `upload_demo` from
      the server folder. Right-click the server folder → **New File...**,
      name it `upload_demo`. Upload `upload_demo` again.
  1. The message: _Uploaded 0 of 3 files to "…". Could not upload
     "upload_demo". …_ followed by the server's "already exists" sentence.
  2. Nothing else was created. The log has one `SAS Server: upload of
     "upload_demo" failed` line and three warnings saying each file was not
     uploaded because its folder could not be created.
  3. Delete the file `upload_demo`.
- [x] **16.9** **A large folder asks first.** Run
      `node docs/dev/manual-tests/fixtures/phase-16/make-big.mjs`. It prints
      `made 16b/big_upload with 501 files`. Upload `big_upload` into the
      server folder.
  1. A modal asks: _Upload 501 files to "…"?_, with **Upload** and
     **Cancel**. Click **Cancel**: nothing is created, and no message
     follows.
  2. Upload again and click **Upload**. While it runs, click **Cancel** on
     the progress notification. It stops within a file or two, and says
     _Upload to "…" cancelled. N of 501 files were uploaded._ The server's
     `big_upload` holds N files.
- [x] **16.10** **Several folders at once.** In the picker, select both
      `upload_demo` and `big_upload` (Ctrl-click) and upload them into
      `p16_scratch` after deleting what 16.2–16.5 left there. Confirm the
      modal. Both folders arrive, and the message counts 504 files.

## 16c — Download several items

See `docs/phases/phase-16.md`'s 16c entry. Every item downloads into a
fresh, empty local folder, called **the local folder** below; make a new
one for each item (for example `p16c_1`, `p16c_2`, … on your desktop).

### Setup

1. Build a `.vsix` from this branch, install it, **Reload Window**, and
   connect.
2. In **SAS Content**, create `p16_scratch` under **My Folder** if it is
   not there, and upload `docs/dev/manual-tests/fixtures/phase-16/16b/upload_demo`
   into it with **Upload Folders...** (16b). Upload the same folder into
   **the server folder** (16b's setup step 4) too.
3. **View → Output → Python on Viya**, left open.

**Clean up when done:** delete `p16_scratch` from SAS Content, `upload_demo`
from the server folder, and the local folders.

### Items

- [x] **16.11** **The SAS Server menus with several selected.** In **SAS
      Server**, expand `upload_demo`, Ctrl-click `readme.txt` and `data`,
      and right-click one of them. The menu offers **Download...** and
      nothing that changes files: no New, Upload, Rename, Delete or Copy
      Path. Right-click a single item with nothing else selected: the full
      menu is back.
- [x] **16.12** **Several items from SAS Content.** Expand
      `p16_scratch/upload_demo`, select `readme.txt` and `data`, right-click
      → **Download...**. The picker's title reads _Download 2 items_. Pick
      the local folder.
  1. _Downloaded 2 files from 2 items._ with **Show in Folder**, which
     opens the local folder with `readme.txt` selected.
  2. The local folder holds `readme.txt` and `data/a.csv`.
- [x] **16.13** **One question before replacing several.** Repeat 16.12
      into the same local folder.
  1. One modal: _"readme.txt" and 1 more already exist in the folder you
     chose. Replace them?_ Click **Cancel**: nothing changes, and no
     message follows.
  2. Repeat, click **Replace**: _Downloaded 2 files from 2 items._
- [x] **16.14** **An item inside a selected folder comes with it.** Expand
      `upload_demo/data`, select `upload_demo` and `data/a.csv`, download
      into a new local folder.
  1. _Downloaded 3 files from "upload_demo"._
  2. `a.csv` is only at `upload_demo/data/a.csv`, not at the top of the
     local folder.
- [x] **16.15** **Several items from the SAS Server.** In **SAS Server**,
      repeat 16.12 on the server folder's `upload_demo`: same message, same
      files.
- [x] **16.16** **Right-click outside the selection.** In **SAS Server**,
      select `readme.txt` and `data`, then right-click a third item, such
      as `upload_demo` itself, → **Download...**. The picker's title names
      only that item, and only it is downloaded.
- [x] **16.17** **Drag several to move them on the SAS server.** In the
      server folder's `upload_demo`, create a folder `moved` (**New
      Folder...**). Select `readme.txt` and `data`, drag them onto `moved`.
      Both move into it.

## 16d — Drag in from the OS

See `docs/phases/phase-16.md`'s 16d entry. Every item drags from Windows
**File Explorer** (Finder on macOS), with VS Code beside it, except 16.21,
which drags from VS Code's own **Explorer** view. The fixtures are 16b's,
in `docs/dev/manual-tests/fixtures/phase-16/16b/`.

### Setup

1. Build a `.vsix` from this branch, install it, **Reload Window**, and
   connect.
2. In **SAS Content**, create `p16_scratch` under **My Folder** if it is
   not there, and a folder `p16d` inside it. In **SAS Server**, create a
   folder `p16d` in **the server folder** (16b's setup step 4).
3. Open this repository as VS Code's workspace, so 16.21 can drag from
   its **Explorer** view.
4. **View → Output → Python on Viya**, left open.

**Clean up when done:** delete `p16_scratch` from SAS Content and `p16d`
from the server folder, and run
`node docs/dev/manual-tests/fixtures/phase-16/make-big.mjs --remove` if
you made `big_upload`.

### Items

- [x] **16.18** **A folder into SAS Content.** Drag `upload_demo` from File
      Explorer onto `p16_scratch/p16d`.
  1. A notification shows progress, then: _Uploaded 3 files to "p16d"._
  2. `p16d/upload_demo` holds `readme.txt` and `data`, and
     `data/nested/deep` holds `b.py`.
- [x] **16.19** **The same folder again merges.** Repeat 16.18.
  1. _Uploaded 0 of 3 files to "p16d". The rest could not be uploaded. See
     the Python on Viya log for details._
  2. No second `upload_demo` appears. The log has three `SAS Content:
     upload of "upload_demo/…" failed` lines, one per file already there.
- [x] **16.20** **Files and folders mixed.** Open `upload_demo` in File
      Explorer, select `readme.txt` and `data` (Ctrl-click), and drag both
      onto `p16_scratch` in SAS Content.
  1. _Uploaded 3 files to "p16_scratch"._
  2. `p16_scratch` now holds `readme.txt` and `data` beside `p16d`.
- [x] **16.21** **From VS Code's Explorer into the SAS Server.** In VS
      Code's **Explorer** view, drag
      `docs/dev/manual-tests/fixtures/phase-16/16b/upload_demo/readme.txt`
      onto the server folder's `p16d`. _Uploaded 1 file to "p16d"._ It
      appears under `p16d`.
- [x] **16.22** **A folder into the SAS Server.** Drag `upload_demo` from
      File Explorer onto the server folder's `p16d`. _Uploaded 3 files to
      "p16d"._ `p16d/upload_demo/data/nested/deep` holds `b.py`.
- [x] **16.23** **A drop where nothing can go.** Drag `readme.txt` from File
      Explorer onto each of these. Each shows _Can't upload into "…". Drop
      onto a folder you can add files to._, naming what it was dropped on,
      and nothing is created:
  1. the file `p16_scratch/readme.txt` in SAS Content;
  2. **My Favorites**;
  3. the file `p16d/readme.txt` in SAS Server.
- [x] **16.24** **Drags inside the views still move.** In SAS Content, drag
      `p16_scratch/data` onto `p16_scratch/p16d`: it moves there, and no
      upload notification appears. In SAS Server, drag
      `p16d/upload_demo/readme.txt` onto `p16d/upload_demo/data`: it moves.
      Then drag `p16d/upload_demo` from
      SAS Server onto `p16_scratch` in SAS Content: nothing happens, and no
      message appears.
- [x] **16.25** **A large drop asks first.** Run
      `node docs/dev/manual-tests/fixtures/phase-16/make-big.mjs`, then drag
      the `big_upload` folder it made onto the server folder's `p16d`. The
      modal asks _Upload 501 files to "p16d"?_. Click **Cancel**: nothing
      is created, and no message follows.

## Post-release fix — a failed `sd2df` no longer silences the session

### Items

- [x] **16.26** **The run after a failed `sd2df` shows its output.** On a
      fresh session, Run File on a file holding

      ```python
      SAS.submit("proc sql; create view work.bad as select * from nolib.orders; quit;")
      df = SAS.sd2df("work.bad")
      ```

      It ends **Finished with an error.** Its Variables view says the run's
      variables could not be read (expected; not fixed). Then Run File on a file holding
      `print("still here")`. **Expect:** `still here` printed, and the
      Variables view shows this run's variables with no "could not be
      read" banner. Before the fix the second run showed only
      **Finished.**
- [x] **16.27** **The failed run's traceback can be printed.** In the same
      session, before any other `sd2df`, Run File on the snippet from `docs/troubleshooting.md`'s
      "Finished with an error after `SAS.sd2df`" entry. **Expect:** the
      output shows `ERROR: Libref NOLIB is not assigned.` and the
      `ValueError` traceback from `sd2df`.

## Post-release fix — a failed `sd2df` shows its own error

Install a `.vsix` built from the fix's branch and connect to `verde`.
Disconnect first if a session is already open, so each item starts fresh.

### Items

- [x] **16.28** **A failed `sd2df` shows its error.** Run File on a file
      holding

      ```python
      print("before")
      SAS.submit("proc sql; create view work.bad as select * from nolib.orders; quit;")
      df = SAS.sd2df("work.bad")
      ```

      **Expect:** **Finished with an error.**, and the output shows
      `before`, `ERROR: Libref NOLIB is not assigned.` and the `ValueError`
      traceback from `sd2df`. The Variables view shows this run's variables, with no
      "could not be read" banner. Before the fix the output showed only
      "Unhandled Python exception".
- [x] **16.29** **A plain run shows no extra prompts.** Run File on a file
      holding `print("hello")`, then on it again. **Expect:** each run's
      output is the interpreter banner and `hello` (Run File restarts, so
      the banner shows every time, as before), with no more bare `>>>`
      lines than a run showed before the fix.
- [x] **16.30** **A successful `sd2df` stays quiet.** Run File on a file
      holding `df = SAS.sd2df("sashelp.class"); print(len(df))`.
      **Expect:** `19`, and no `NOTE:` lines or socket details (`The file
      SOCK is:`, a host name or IP) in the output.
- [x] **16.31** **A notebook cell shows it too, and `hideLOG(True)` still
      hides it.** In a `.ipynb` on the same profile, run a cell holding the
      three lines from 16.28. **Expect:** the cell's output shows the
      `ERROR:` lines and the traceback. Then run a cell holding
      `SAS.hideLOG(True)` followed by the `sd2df` line from 16.28.
      **Expect:** only "Unhandled Python exception", as before the fix,
      and the next cell (`print("next")`) prints `next`.
- [x] **16.32** **A failed `df2sd` shows its error.** Run File on a file
      holding

      ```python
      import pandas as pd
      SAS.df2sd(pd.DataFrame({"x": [1]}), "nolib.x")
      ```

      **Expect:** **Finished with an error.**, and the output shows
      `ERROR: Libref NOLIB is not assigned.` and `Socket connection failed
      during data transfer.` Before the fix it showed only the socket line.
