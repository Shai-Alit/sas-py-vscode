// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

// Puts the Phase 14 manual-test fixture folders back to their starting
// state. Run from anywhere: `node <path>/reset.mjs`. It only ever touches
// `test_import.py`, `.vscode/` and `.pythonOnViya/` inside the three
// fixture folders next to this file — nothing else.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

// Uses the import, so Pylance's unused-import diagnostic can't add a
// squiggle of its own and be mistaken for the one under test.
const testFile = "import sas_kernel\n\nprint(sas_kernel)\n";

/** Each fixture's starting `.vscode/settings.json`, or `undefined` for none. */
const fixtures = {
  14.1: undefined,
  14.2: {
    "python.analysis.diagnosticSeverityOverrides": {
      reportUnusedImport: "warning",
    },
  },
  14.3: {
    "python.analysis.diagnosticSeverityOverrides": {
      reportMissingModuleSource: "warning",
    },
  },
};

for (const [name, settings] of Object.entries(fixtures)) {
  const folder = join(here, name);
  mkdirSync(folder, { recursive: true });
  rmSync(join(folder, ".pythonOnViya"), { recursive: true, force: true });
  rmSync(join(folder, ".vscode"), { recursive: true, force: true });
  writeFileSync(join(folder, "test_import.py"), testFile);
  if (settings !== undefined) {
    mkdirSync(join(folder, ".vscode"));
    writeFileSync(
      join(folder, ".vscode", "settings.json"),
      `${JSON.stringify(settings, null, 2)}\n`,
    );
  }
  process.stdout.write(`reset ${name}\n`);
}
