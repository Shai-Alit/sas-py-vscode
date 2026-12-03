// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import { type VariableEntry } from "../../src/backend/backend";
import {
  toFrameSort,
  toSourceColumns,
  toSourceRows,
  problemOf,
} from "../../src/variables/frameModel";
import {
  childPosition,
  childRows,
  globalRows,
  toWebviewMessage,
} from "../../src/variables/webviewModel";

const DICT: VariableEntry = {
  name: "d",
  type: "dict",
  module: "builtins",
  length: 2,
  value: "{'a': 1, 'b': 2}",
};
const NUMBER: VariableEntry = {
  name: "n",
  type: "int",
  module: "builtins",
  value: "7",
};

describe("variables/webviewModel (14c-ii)", () => {
  describe("toWebviewMessage", () => {
    it("accepts each message the webview sends", () => {
      assert.deepEqual(toWebviewMessage({ type: "ready" }), { type: "ready" });
      assert.deepEqual(toWebviewMessage({ type: "refresh" }), {
        type: "refresh",
      });
      assert.deepEqual(toWebviewMessage({ type: "open", id: "d" }), {
        type: "open",
        id: "d",
      });
      assert.deepEqual(toWebviewMessage({ type: "trail", depth: 0 }), {
        type: "trail",
        depth: 0,
      });
    });

    it("refuses anything malformed", () => {
      for (const message of [
        undefined,
        null,
        "ready",
        { type: "open" },
        { type: "open", id: 3 },
        { type: "trail", depth: -1 },
        { type: "trail", depth: 1.5 },
        { type: "trail", depth: "1" },
        { type: "other" },
      ]) {
        assert.equal(
          toWebviewMessage(message),
          undefined,
          JSON.stringify(message),
        );
      }
    });
  });

  describe("rows", () => {
    it("keys a global's row by its name and a child's by its position", () => {
      assert.deepEqual(
        globalRows([DICT, NUMBER]).map((row) => [row.id, row.opens]),
        [
          ["d", true],
          ["n", false],
        ],
      );
      assert.deepEqual(
        childRows([NUMBER, DICT]).map((row) => [row.id, row.name]),
        [
          ["0", "n"],
          ["1", "d"],
        ],
      );
    });

    it("carries the row's columns as the model renders them", () => {
      const [row] = globalRows([DICT]);
      assert.deepEqual(row, {
        id: "d",
        name: "d",
        type: "dict",
        size: "len 2",
        sizeKey: 2,
        value: "{'a': 1, 'b': 2}",
        tooltip: "d: dict\nlen 2\n{'a': 1, 'b': 2}",
        opens: true,
      });
    });
  });

  describe("childPosition", () => {
    it("reads a position back only when it names one of the children", () => {
      assert.equal(childPosition("0", 2), 0);
      assert.equal(childPosition("1", 2), 1);
      assert.equal(childPosition("2", 2), undefined);
      assert.equal(childPosition("-1", 2), undefined);
      assert.equal(childPosition("1e0", 2), undefined);
      assert.equal(childPosition("", 2), undefined);
      assert.equal(childPosition("99999999999999999999", 2), undefined);
    });
  });
});

describe("variables/frameModel (14c-ii)", () => {
  it("names each column by its field and labels it with its dtype", () => {
    assert.deepEqual(
      toSourceColumns([
        { field: "i0", label: "", dtype: "int64", numeric: true },
        { field: "c0", label: "price", dtype: "float64", numeric: true },
        { field: "c1", label: "name", dtype: "str", numeric: false },
      ]),
      [
        { name: "i0", label: "(int64)", type: "FLOAT" },
        { name: "c0", label: "price (float64)", type: "FLOAT" },
        { name: "c1", label: "name (str)", type: "CHAR" },
      ],
    );
  });

  it("passes the grid's sort through as fields and directions", () => {
    assert.deepEqual(
      toFrameSort([
        { key: "c1", direction: "descending" },
        { key: "i0", direction: "ascending" },
      ]),
      [
        { field: "c1", descending: true },
        { field: "i0", descending: false },
      ],
    );
  });

  it("wraps each row's cells", () => {
    assert.deepEqual(
      toSourceRows([
        [1, "a"],
        [null, true],
      ]),
      [{ cells: [1, "a"] }, { cells: [null, true] }],
    );
  });

  it("reports a refusal as itself and an answer of the wrong kind as unexpected", () => {
    assert.deepEqual(problemOf({ kind: "error", reason: "changed" }), {
      kind: "error",
      reason: "changed",
    });
    assert.deepEqual(problemOf({ kind: "rows", rows: [], count: 0 }), {
      kind: "unexpected",
      answered: "rows",
    });
  });
});
