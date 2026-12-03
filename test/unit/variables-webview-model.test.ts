// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import { type VariableEntry } from "../../src/backend/backend";
import {
  firstRowsPage,
  toFrameSort,
  toSourceColumns,
  toSourceRows,
  problemOf,
} from "../../src/variables/frameModel";
import {
  childPosition,
  childRows,
  globalRows,
  toFilterOptions,
  toMenuTarget,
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
        opensAs: "children",
        isPrivate: false,
        isCallable: false,
      });
    });

    it("marks what the hide options and the right-click menu need (14c-iii)", () => {
      const [frame, hidden, fn] = globalRows([
        {
          name: "df",
          type: "DataFrame",
          module: "pandas.core.frame",
          shape: [3, 2],
        },
        { name: "_n", type: "int", module: "builtins", value: "1" },
        { name: "f", type: "function", module: "builtins" },
      ]);
      assert.deepEqual(
        [frame?.opensAs, frame?.isPrivate, frame?.isCallable],
        ["frame", false, false],
      );
      assert.deepEqual(
        [hidden?.opensAs, hidden?.isPrivate, hidden?.isCallable],
        ["", true, false],
      );
      assert.deepEqual([fn?.opensAs, fn?.isCallable], ["", true]);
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

describe("variables/webviewModel: filter options and the right-click menu (14c-iii)", () => {
  it("accepts a change to the hide options, and nothing out of shape", () => {
    const options = { hidePrivate: true, hideCallables: false };
    assert.deepEqual(toWebviewMessage({ type: "options", options }), {
      type: "options",
      options,
    });
    for (const bad of [
      undefined,
      {},
      { hidePrivate: "yes", hideCallables: false },
      { hidePrivate: true },
    ]) {
      assert.equal(
        toWebviewMessage({ type: "options", options: bad }),
        undefined,
      );
      assert.equal(toFilterOptions(bad), undefined);
    }
    // Only the two flags are kept, whatever else came with them.
    assert.deepEqual(toFilterOptions({ ...options, extra: 1 }), options);
  });

  it("reads the row a menu command was given from its context", () => {
    assert.deepEqual(
      toMenuTarget({
        webviewSection: "variable",
        variableScope: "tab:3",
        variableId: "2",
        variableOpens: "frame",
        webview: "pythonOnViya.variableContainer",
      }),
      { scope: "tab:3", id: "2" },
    );
    for (const bad of [
      undefined,
      "sidebar",
      { webviewSection: "other", variableScope: "s", variableId: "x" },
      { webviewSection: "variable", variableScope: 1, variableId: "x" },
      { webviewSection: "variable", variableScope: "s" },
    ]) {
      assert.equal(toMenuTarget(bad), undefined, JSON.stringify(bad));
    }
  });
});

describe("variables/frameModel: firstRowsPage (14c-iii)", () => {
  const FIRST = [
    [0, "a"],
    [1, "b"],
    [2, "c"],
  ];

  it("serves a window the first rows cover, counting every row", () => {
    assert.deepEqual(firstRowsPage(FIRST, 10, { start: 1, limit: 2 }, [], ""), {
      rows: [{ cells: [1, "b"] }, { cells: [2, "c"] }],
      count: 10,
    });
  });

  it("serves a window past the end when the first rows are all there are", () => {
    assert.deepEqual(
      firstRowsPage(FIRST, 3, { start: 0, limit: 100 }, [], ""),
      {
        rows: FIRST.map((cells) => ({ cells })),
        count: 3,
      },
    );
  });

  it("leaves to the session a window past them, a sort or a filter", () => {
    assert.equal(
      firstRowsPage(FIRST, 10, { start: 2, limit: 2 }, [], ""),
      undefined,
    );
    assert.equal(
      firstRowsPage(
        FIRST,
        3,
        { start: 0, limit: 2 },
        [{ key: "c0", direction: "ascending" }],
        "",
      ),
      undefined,
    );
    assert.equal(
      firstRowsPage(FIRST, 3, { start: 0, limit: 2 }, [], "c0 > 1"),
      undefined,
    );
  });
});
