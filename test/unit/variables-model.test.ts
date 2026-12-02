// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import { type VariablesSnapshot } from "../../src/backend/variablesSnapshot";
import {
  ended,
  formatBytes,
  noteFor,
  rowFor,
  started,
} from "../../src/variables/model";

const SNAPSHOT: VariablesSnapshot = {
  variables: [{ name: "x", type: "int", module: "builtins", value: "41" }],
  omitted: 0,
};
const LATER: VariablesSnapshot = {
  variables: [
    { name: "y", type: "str", module: "builtins", length: 2, value: "'hi'" },
  ],
  omitted: 0,
};

describe("variables/model", () => {
  describe("surface state", () => {
    it("marks a fresh surface as running, with nothing to show", () => {
      const state = started(undefined);
      assert.deepEqual(state, { running: true, stale: false });
      assert.deepEqual(noteFor(state), { kind: "running", hasSnapshot: false });
    });

    it("keeps the last snapshot on screen while the next run is in flight", () => {
      const state = started(ended(undefined, SNAPSHOT));
      assert.equal(state.snapshot, SNAPSHOT);
      assert.deepEqual(noteFor(state), { kind: "running", hasSnapshot: true });
    });

    it("replaces the snapshot when a run delivers one, clearing a stale mark", () => {
      const stale = ended(started(ended(undefined, SNAPSHOT)), undefined);
      assert.equal(stale.stale, true);
      const fresh = ended(started(stale), LATER);
      assert.deepEqual(fresh, {
        snapshot: LATER,
        running: false,
        stale: false,
      });
      assert.deepEqual(noteFor(fresh), { kind: "none" });
    });

    it("keeps the older snapshot, marked stale, when a run delivers none", () => {
      const state = ended(started(ended(undefined, SNAPSHOT)), undefined);
      assert.deepEqual(state, {
        snapshot: SNAPSHOT,
        running: false,
        stale: true,
      });
      assert.deepEqual(noteFor(state), { kind: "stale" });
    });

    it("says the list could not be read when a first run delivers none", () => {
      const state = ended(started(undefined), undefined);
      assert.deepEqual(state, { running: false, stale: true });
      assert.deepEqual(noteFor(state), { kind: "unread" });
    });

    it("notes names that did not fit, and an empty namespace", () => {
      assert.deepEqual(noteFor(ended(undefined, { ...SNAPSHOT, omitted: 7 })), {
        kind: "omitted",
        count: 7,
      });
      assert.deepEqual(
        noteFor(ended(undefined, { variables: [], omitted: 0 })),
        {
          kind: "no-names",
        },
      );
      assert.deepEqual(noteFor(undefined), { kind: "empty" });
    });
  });

  describe("rowFor", () => {
    it("shows a built-in scalar's type and value", () => {
      assert.deepEqual(
        rowFor({ name: "x", type: "int", module: "builtins", value: "41" }),
        {
          label: "x",
          description: "int  41",
          tooltip: "x: int\n41",
        },
      );
    });

    it("shows a container's length, but not a string's, whose value already shows it", () => {
      assert.equal(
        rowFor({
          name: "l",
          type: "list",
          module: "builtins",
          length: 3,
          value: "[1, 2, 3]",
        }).description,
        "list  len 3  [1, 2, 3]",
      );
      assert.equal(
        rowFor({
          name: "s",
          type: "str",
          module: "builtins",
          length: 2,
          value: "'hi'",
        }).description,
        "str  'hi'",
      );
    });

    it("shows an array's dtype, shape and size, and its module in the tooltip", () => {
      const row = rowFor({
        name: "a",
        type: "ndarray",
        module: "numpy",
        shape: [2000, 500],
        bytes: 8_000_000,
        dtype: "float64",
      });
      assert.equal(row.description, "ndarray[float64]  (2000, 500)  7.6 MiB");
      assert.equal(
        row.tooltip,
        "a: numpy.ndarray\nshape (2000, 500)\ndtype float64\n7.6 MiB",
      );
    });

    it("writes a one-dimensional shape as a Python one-tuple, and omits a size it was not given", () => {
      assert.equal(
        rowFor({
          name: "s",
          type: "Series",
          module: "pandas.core.series",
          shape: [5],
        }).description,
        "Series  (5,)",
      );
    });

    it("shows only the type for anything else", () => {
      assert.deepEqual(
        rowFor({ name: "obj", type: "Thing", module: "__main__" }),
        {
          label: "obj",
          description: "Thing",
          tooltip: "obj: __main__.Thing",
        },
      );
    });
  });

  describe("formatBytes", () => {
    it("uses bytes below a kibibyte and one decimal above", () => {
      assert.equal(formatBytes(0), "0 B");
      assert.equal(formatBytes(1023), "1023 B");
      assert.equal(formatBytes(1024), "1.0 KiB");
      assert.equal(formatBytes(24_128), "23.6 KiB");
      assert.equal(formatBytes(3 * 1024 ** 3), "3.0 GiB");
      assert.equal(formatBytes(2 * 1024 ** 5), "2048.0 TiB");
    });
  });
});
