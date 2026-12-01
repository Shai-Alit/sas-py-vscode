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
