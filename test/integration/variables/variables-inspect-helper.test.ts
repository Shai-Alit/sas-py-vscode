// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  type InspectRequest,
  type InspectResult,
} from "../../../src/backend/backend";
import {
  encodeInspectRequest,
  INSPECT_BYTES,
  INSPECT_RESULT_FILE_NAME,
  parseInspectResult,
} from "../../../src/backend/variableInspect";

/**
 * Runs the inspect helper (14c-ii) under a local Python 3, with a stand-in
 * `SAS` object, to check what it does rather than what its source says. The
 * unit tier does no I/O, so this lives here. It skips when no Python 3 is on
 * the PATH, and its pandas cases skip when pandas is not installed.
 *
 * Every user object here records any call the helper makes on it: a
 * `__repr__`, `__str__`, `__eq__`, `__lt__` or `__len__`. None may happen,
 * except through the `query` the user typed.
 */

const PRELUDE = `
import json, sys
calls = []
class _FakeSAS:
    def __init__(self, path):
        self.path = path
    def symget(self, name):
        return self.path + "  "
SAS = _FakeSAS(sys.argv[1])
sas2py = object()
class Ugly:
    def __repr__(self):
        calls.append("repr")
        return "ugly"
    def __str__(self):
        calls.append("str")
        return "ugly"
    def __eq__(self, other):
        calls.append("eq")
        return False
    def __lt__(self, other):
        calls.append("lt")
        return True
    def __len__(self):
        calls.append("len")
        return 1
    __hash__ = object.__hash__
class MyDict(dict):
    pass
ugly = Ugly()
nested = {"a": [1, {"deep": (2, 3)}], 7: "seven", (1, 2): None, "s": {5}, ugly: ugly}
subclassed = MyDict(a=1)
many = list(range(1500))
text = "x"
`;

const PANDAS_PRELUDE = `
import pandas as pd, numpy as np
frame = pd.DataFrame(
    {
        "x": [3, 1, 2],
        "name": ["c", "a", "b"],
        "obj": [ugly, 1, "z"],
        "when": pd.to_datetime(["2020-01-01", None, "2021-05-05"]),
        "f": [1.5, float("nan"), float("inf")],
        "big": [2 ** 60, 1, 2],
    },
    index=pd.Index(["r1", "r2", "r3"], name="rid"),
)
series = pd.Series([10, 20], name="v")
array = np.arange(6).reshape(2, 3)
cube = np.zeros((2, 2, 2))
holder = {"inner": frame}
import decimal
odd = pd.DataFrame(
    {
        "arr": pd.Series([np.array([1.0, 2.0]), np.array([3.0]), np.zeros((2, 2))], dtype=object),
        "cat": pd.Categorical(["hi", "lo", "mid"], categories=["lo", "mid", "hi"], ordered=True),
        "dec": [decimal.Decimal("10"), decimal.Decimal("9"), decimal.Decimal("9.5")],
        "when": pd.Series([np.datetime64("2020-01-01T00:00:00.000000001"), None, np.datetime64("NaT")], dtype=object),
    }
)
pivot = pd.DataFrame({"y": np.array([2020, 2021], dtype="int64"), "v": [1, 2]}).set_index("y").T
`;

const EPILOGUE = `
print(json.dumps({"calls": calls, "helper_left": "_pyviya_inspect" in globals()}))
`;

/** A Python 3 on the PATH, or `undefined`. */
function findPython(): string | undefined {
  for (const command of ["python3", "python"]) {
    const probe = spawnSync(command, ["--version"], { encoding: "utf8" });
    if (
      probe.status === 0 &&
      `${probe.stdout}${probe.stderr}`.includes("Python 3.")
    ) {
      return command;
    }
  }
  return undefined;
}

function hasPandas(python: string): boolean {
  return (
    spawnSync(python, ["-c", "import pandas, numpy"], { encoding: "utf8" })
      .status === 0
  );
}

interface Inspection {
  readonly result: InspectResult | undefined;
  readonly calls: readonly string[];
  readonly helperLeft: boolean;
}

function inspect(
  python: string,
  request: InspectRequest,
  withPandas = false,
): Inspection {
  const folder = mkdtempSync(join(tmpdir(), "pyviya-inspect-"));
  try {
    const requestPath = join(folder, "pyvinreq");
    const id = "test-id";
    const program = [
      PRELUDE,
      withPandas ? PANDAS_PRELUDE : "",
      `open(SAS.path, "wb").write(${JSON.stringify(
        new TextDecoder().decode(encodeInspectRequest(request, id)),
      )}.encode("utf-8"))`,
      // Only the helper's own calls count, not the prelude's.
      "calls.clear()",
      new TextDecoder().decode(INSPECT_BYTES),
      EPILOGUE,
    ].join("\n");
    // Not `-I`: pandas may live in the user's site-packages.
    const run = spawnSync(python, ["-", requestPath], {
      input: program,
      encoding: "utf8",
      timeout: 30_000,
    });
    assert.equal(run.status, 0, run.stderr);
    const after = JSON.parse(run.stdout) as {
      calls: string[];
      helper_left: boolean;
    };
    const answer = spawnSync(
      python,
      [
        "-c",
        "import sys; print(open(sys.argv[1]).read())",
        join(folder, INSPECT_RESULT_FILE_NAME),
      ],
      { encoding: "utf8" },
    );
    return {
      result: parseInspectResult(answer.stdout, id),
      calls: after.calls,
      helperLeft: after.helper_left,
    };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

describe("inspect helper under a real Python (14c-ii)", function () {
  this.timeout(60_000);
  const python = findPython();

  before(function () {
    if (python === undefined) this.skip();
  });

  function run(request: InspectRequest, withPandas = false): Inspection {
    assert.ok(python);
    const inspection = inspect(python, request, withPandas);
    assert.deepEqual(inspection.calls, [], "no user code was called");
    assert.equal(inspection.helperLeft, false, "the helper removed its name");
    return inspection;
  }

  it("lists a dict's children by key, never touching a user key or value", () => {
    const { result } = run({
      kind: "children",
      path: { name: "nested", steps: [] },
    });
    assert.equal(result?.kind, "children");
    assert.deepEqual(result.trail, ["nested"]);
    assert.deepEqual(
      result.entries.map((entry) => [entry.name, entry.type]),
      [
        ["'a'", "list"],
        ["7", "str"],
        ["(1, 2)", "NoneType"],
        ["'s'", "set"],
        ["<Ugly>", "Ugly"],
      ],
    );
  });

  it("follows positions down through a dict and a list", () => {
    const { result } = run({
      kind: "children",
      path: { name: "nested", steps: [0, 1] },
    });
    assert.equal(result?.kind, "children");
    assert.deepEqual(result.trail, ["nested", "'a'", "[1]"]);
    assert.deepEqual(
      result.entries.map((entry) => [entry.name, entry.value]),
      [["'deep'", "(2, 3)"]],
    );
  });

  it("lists at most a thousand children and counts the rest", () => {
    const { result } = run({
      kind: "children",
      path: { name: "many", steps: [] },
    });
    assert.equal(result?.kind, "children");
    assert.equal(result.entries.length, 1000);
    assert.equal(result.entries[999]?.name, "[999]");
    assert.equal(result.omitted, 500);
  });

  it("refuses a path that leads nowhere, into a non-container, or into a dict subclass", () => {
    const refusals: [InspectRequest, string][] = [
      [{ kind: "children", path: { name: "nope", steps: [] } }, "missing"],
      [{ kind: "children", path: { name: "nested", steps: [99] } }, "missing"],
      [{ kind: "children", path: { name: "nested", steps: [-1] } }, "missing"],
      [
        { kind: "children", path: { name: "text", steps: [] } },
        "not-container",
      ],
      [
        { kind: "children", path: { name: "ugly", steps: [0] } },
        "not-container",
      ],
      [
        { kind: "children", path: { name: "subclassed", steps: [] } },
        "not-container",
      ],
      [{ kind: "frame", path: { name: "nested", steps: [] } }, "not-frame"],
    ];
    for (const [request, reason] of refusals) {
      assert.deepEqual(
        run(request).result,
        { kind: "error", reason },
        JSON.stringify(request),
      );
    }
  });

  describe("with pandas", function () {
    before(function () {
      if (python === undefined || !hasPandas(python)) this.skip();
    });

    function frameOf(name: string, steps: number[] = []) {
      const { result } = run({ kind: "frame", path: { name, steps } }, true);
      assert.equal(result?.kind, "frame", JSON.stringify(result));
      return result;
    }

    function rows(
      name: string,
      signature: string,
      extra: Partial<Extract<InspectRequest, { kind: "rows" }>> = {},
    ): InspectResult | undefined {
      return run(
        {
          kind: "rows",
          path: { name, steps: [] },
          signature,
          start: 0,
          limit: 100,
          sort: [],
          query: "",
          ...extra,
        },
        true,
      ).result;
    }

    it("describes a DataFrame's index and columns", () => {
      const frame = frameOf("frame");
      assert.equal(frame.rowCount, 3);
      assert.deepEqual(
        frame.columns.map((column) => [
          column.field,
          column.label,
          column.numeric,
        ]),
        [
          ["i0", "rid", false],
          ["c0", "x", true],
          ["c1", "name", false],
          ["c2", "obj", false],
          ["c3", "when", false],
          ["c4", "f", true],
          ["c5", "big", true],
        ],
      );
    });

    it("writes each cell as a JSON scalar, a user object only by its type's name", () => {
      const frame = frameOf("frame");
      const page = rows("frame", frame.signature);
      assert.equal(page?.kind, "rows");
      assert.equal(page.count, 3);
      assert.deepEqual(page.rows[0]?.slice(0, 4), ["r1", 3, "c", "<Ugly>"]);
      assert.match(String(page.rows[0][4]), /^2020-01-01/);
      assert.deepEqual(page.rows[1]?.slice(4, 6), [null, null]);
      assert.equal(page.rows[2]?.[5], "inf");
      assert.equal(
        page.rows[0][6],
        "1152921504606846976",
        "2**60, past 2**53, as text",
      );
    });

    it("filters with the user's query, then sorts, then pages", () => {
      const frame = frameOf("frame");
      const page = rows("frame", frame.signature, {
        query: "x > 1",
        sort: [{ field: "c0", descending: true }],
        start: 1,
        limit: 1,
      });
      assert.deepEqual(page, {
        kind: "rows",
        rows: [["r3", 2, "b", "z", "2021-05-05 00:00:00", "inf", 2]],
        count: 2,
      });
    });

    it("sorts by an index level", () => {
      const frame = frameOf("frame");
      const page = rows("frame", frame.signature, {
        sort: [{ field: "i0", descending: true }],
      });
      assert.equal(page?.kind, "rows");
      assert.deepEqual(
        page.rows.map((row) => row[0]),
        ["r3", "r2", "r1"],
      );
    });

    it("refuses a bad query, an unsortable column, a changed frame and an unknown field", () => {
      const frame = frameOf("frame");
      const query = rows("frame", frame.signature, { query: "x >" });
      assert.equal(query?.kind, "error");
      assert.equal(query.reason, "query");
      const sort = rows("frame", frame.signature, {
        sort: [{ field: "c2", descending: false }],
      });
      assert.equal(sort?.kind === "error" ? sort.reason : "", "sort");
      assert.deepEqual(rows("frame", "not-the-signature"), {
        kind: "error",
        reason: "changed",
      });
      assert.deepEqual(
        rows("frame", frame.signature, {
          sort: [{ field: "c99", descending: false }],
        }),
        { kind: "error", reason: "changed" },
      );
    });

    it("opens a Series and a two-dimensional array as frames, and refuses a three-dimensional one", () => {
      const series = frameOf("series");
      assert.deepEqual(
        series.columns.map((column) => column.label),
        ["", "v"],
      );
      const array = frameOf("array");
      assert.equal(array.columns.length, 4);
      const page = rows("array", array.signature, { start: 1 });
      assert.deepEqual(page, { kind: "rows", rows: [[1, 3, 4, 5]], count: 2 });
      assert.deepEqual(
        run({ kind: "frame", path: { name: "cube", steps: [] } }, true).result,
        { kind: "error", reason: "not-frame" },
      );
    });

    it("writes an array held in a cell by its type, and a datetime64 as text", () => {
      const frame = frameOf("odd");
      const page = rows("odd", frame.signature);
      assert.deepEqual(page, {
        kind: "rows",
        rows: [
          [0, "<ndarray>", "hi", "10", "2020-01-01T00:00:00.000000001"],
          [1, "<ndarray>", "lo", "9", null],
          [2, "<ndarray>", "mid", "9.5", null],
        ],
        count: 3,
      });
    });

    it("sorts a categorical by its categories' order and a Decimal by its value", () => {
      const frame = frameOf("odd");
      for (const field of ["c1", "c2"]) {
        const page = rows("odd", frame.signature, {
          sort: [{ field, descending: false }],
        });
        assert.equal(page?.kind, "rows");
        assert.deepEqual(
          page.rows.map((row) => row[0]),
          [1, 2, 0],
          field,
        );
      }
    });

    it("labels columns named by NumPy values with those values, so the signature sees them", () => {
      const frame = frameOf("pivot");
      assert.deepEqual(
        frame.columns.map((column) => column.label),
        ["", "2020", "2021"],
      );
    });

    it("answers an empty page for a start past the end", () => {
      const frame = frameOf("frame");
      assert.deepEqual(rows("frame", frame.signature, { start: 10 }), {
        kind: "rows",
        rows: [],
        count: 3,
      });
    });

    it("opens a frame found inside a dict", () => {
      const frame = frameOf("holder", [0]);
      assert.deepEqual(frame.trail, ["holder", "'inner'"]);
    });
  });
});
