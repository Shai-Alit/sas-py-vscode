// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

// Makes, or with `--remove` deletes, `16b/big_upload/`: one folder holding
// 501 small files, one more than Upload Folders sends without asking
// (`UPLOAD_CONFIRM_THRESHOLD` in `src/content/upload.ts`). Run from
// anywhere: `node <path>/make-big.mjs`. It only ever touches
// `16b/big_upload/` next to this file; the folder is not committed.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const big = join(dirname(fileURLToPath(import.meta.url)), "16b", "big_upload");

rmSync(big, { recursive: true, force: true });
if (process.argv.includes("--remove")) {
  console.log("removed 16b/big_upload");
} else {
  mkdirSync(big, { recursive: true });
  for (let i = 1; i <= 501; i += 1) {
    writeFileSync(
      join(big, `file_${String(i).padStart(3, "0")}.txt`),
      `${String(i)}\n`,
    );
  }
  console.log("made 16b/big_upload with 501 files");
}
