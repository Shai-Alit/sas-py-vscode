<!-- Copyright © 2026, Sean Ford and the Python on Viya contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Manual test pass — Phase 14 (Workspace insight and concurrency)

See [`setup.md`](setup.md) for pre-flight/activation and the tagging legend.

Add numbered items here (`14.1`, `14.2`, …) as slices land, the same way
every other phase file did.

## 14b — the "stub only" warning is quieted

See `docs/phases/phase-14.md`'s 14b entry. Build a `.vsix` from this
branch and install it. Open a local folder as the workspace (not a loose
file), with the Python and Pylance extensions installed and a local
interpreter selected. Pick a package that is installed on the Viya profile
but **not** locally — **Show Environment**'s "only on this Viya profile"
list names them — and write a `.py` file with `import <that package>`.
Start each item from a workspace whose `.vscode/settings.json` has neither
`python.analysis.stubPath` nor `python.analysis.diagnosticSeverityOverrides`,
and whose `.pythonOnViya` folder is deleted, unless the item says
otherwise.

- [ ] **14.1** **A fresh workspace.** Run **Python on Viya: Refresh
  Environment Info**, then **Restart Language Server** from the
  notification. **Expect:** `.vscode/settings.json` has
  `"python.analysis.stubPath": ".pythonOnViya/typings"` and
  `"python.analysis.diagnosticSeverityOverrides": {
  "reportMissingModuleSource": "none" }`, and the import has no squiggle at
  all — neither red nor yellow. Hover it: no `reportMissingModuleSource`.
- [ ] **14.2** **Other rules are kept.** Before refreshing, add
  `"python.analysis.diagnosticSeverityOverrides": { "reportUnusedImport":
  "warning" }` to the workspace settings. Refresh. **Expect:** the object
  now holds both `reportUnusedImport: "warning"` and
  `reportMissingModuleSource: "none"`.
- [ ] **14.3** **The user's own choice stands.** Before refreshing, set
  `"python.analysis.diagnosticSeverityOverrides": {
  "reportMissingModuleSource": "warning" }` in the workspace settings.
  Refresh and restart the language server. **Expect:** that value is
  unchanged, the import shows the yellow "stub file found" warning, and
  the **Python on Viya** log has no line about it.
- [ ] **14.4** **Set at user scope only.** Remove the rule from the
  workspace settings and put
  `"python.analysis.diagnosticSeverityOverrides": {
  "reportMissingModuleSource": "information" }` in your **user** settings
  instead. Refresh. **Expect:** the workspace settings get `stubPath` but
  no `diagnosticSeverityOverrides` entry. Remove the user setting
  afterwards.
- [ ] **14.5** **Stubs turned off.** Set
  `pythonOnViya.pylanceStubs.enabled` to `false` and refresh. **Expect:**
  neither `stubPath` nor `diagnosticSeverityOverrides` is written.
