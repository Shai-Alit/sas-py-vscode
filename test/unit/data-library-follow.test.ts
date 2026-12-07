// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import {
  afterClose,
  followTo,
  refreshesAfterRun,
  runTouches,
  sessionOf,
} from "../../src/data/libraryFollow";
import { RUN_FILE_SURFACE } from "../../src/variables/model";

const NOTEBOOK_A = "file:///work/a.ipynb";
const NOTEBOOK_B = "file:///work/b.ipynb";

describe("data/libraryFollow (14d)", () => {
  it("reads Run File's session for Run File, and the notebooks' for any notebook", () => {
    assert.equal(sessionOf(RUN_FILE_SURFACE), "runFile");
    assert.equal(sessionOf(NOTEBOOK_A), "notebook");
  });

  it("counts a run in any notebook while the tree follows another, since they share a session", () => {
    assert.ok(runTouches(NOTEBOOK_A, NOTEBOOK_B));
    assert.ok(runTouches(NOTEBOOK_A, NOTEBOOK_A));
    assert.ok(runTouches(RUN_FILE_SURFACE, RUN_FILE_SURFACE));
  });

  it("ignores a run in the other session", () => {
    assert.ok(!runTouches(RUN_FILE_SURFACE, NOTEBOOK_A));
    assert.ok(!runTouches(NOTEBOOK_A, RUN_FILE_SURFACE));
  });

  it("follows the active editor, re-reading only when the session changes", () => {
    assert.deepEqual(followTo(RUN_FILE_SURFACE, NOTEBOOK_A), {
      surface: NOTEBOOK_A,
      moved: true,
    });
    assert.deepEqual(followTo(NOTEBOOK_A, NOTEBOOK_B), {
      surface: NOTEBOOK_B,
      moved: false,
    });
    assert.deepEqual(followTo(NOTEBOOK_A, RUN_FILE_SURFACE), {
      surface: RUN_FILE_SURFACE,
      moved: true,
    });
  });

  it("stays put for an editor of neither kind, or the one it follows", () => {
    assert.equal(followTo(NOTEBOOK_A, undefined), undefined);
    assert.equal(followTo(NOTEBOOK_A, NOTEBOOK_A), undefined);
  });

  it("leaves a closed notebook it followed for the active editor, or Run File", () => {
    assert.deepEqual(afterClose(NOTEBOOK_A, NOTEBOOK_A, NOTEBOOK_B), {
      surface: NOTEBOOK_B,
      moved: false,
    });
    assert.deepEqual(afterClose(NOTEBOOK_A, NOTEBOOK_A, undefined), {
      surface: RUN_FILE_SURFACE,
      moved: true,
    });
    // VS Code may still report the closing notebook as active.
    assert.deepEqual(afterClose(NOTEBOOK_A, NOTEBOOK_A, NOTEBOOK_A), {
      surface: RUN_FILE_SURFACE,
      moved: true,
    });
  });

  it("ignores a closed notebook it was not following", () => {
    assert.equal(afterClose(NOTEBOOK_A, NOTEBOOK_B, undefined), undefined);
    assert.equal(
      afterClose(RUN_FILE_SURFACE, NOTEBOOK_A, undefined),
      undefined,
    );
  });

  it("refreshes after a run only while visible, and only for its own session", () => {
    assert.ok(refreshesAfterRun(NOTEBOOK_A, NOTEBOOK_B, true));
    assert.ok(!refreshesAfterRun(NOTEBOOK_A, NOTEBOOK_B, false));
    assert.ok(!refreshesAfterRun(NOTEBOOK_A, RUN_FILE_SURFACE, true));
  });
});
