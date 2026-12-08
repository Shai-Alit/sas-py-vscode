// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import { type VariablesSnapshot } from "../../src/backend/variablesSnapshot";
import { CachingInspector } from "../../src/variables/inspectCache";
import {
  alsoOnRunEnded,
  ended,
  formatBytes,
  isCallable,
  isPrivate,
  noteFor,
  openKind,
  rowFor,
  sharing,
  started,
  type VariableInspector,
  type VariablesSink,
} from "../../src/variables/model";

const SNAPSHOT: VariablesSnapshot = {
  variables: [{ name: "x", type: "int", module: "builtins", value: "41" }],
  omitted: 0,
};
/** Never called here: the model only carries it. */
function inspector(): VariableInspector {
  return {
    busy: false,
    inspect: () => Promise.reject(new Error("not called")),
  };
}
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

    it("keeps the backend of the last run that ended, even one that delivered no snapshot", () => {
      const first = inspector();
      const second = inspector();
      const state = ended(undefined, SNAPSHOT, first);
      assert.equal(state.inspector?.backend, first);
      assert.equal(started(state).inspector, state.inspector);
      assert.equal(ended(started(state), undefined).inspector?.backend, first);
      assert.equal(
        ended(started(state), undefined, second).inspector?.backend,
        second,
      );
      assert.equal(ended(state, LATER, second).inspector?.backend, second);
    });

    it("starts each run's namespace with a fresh cache, seeded with the values it sent back (14c-iii)", () => {
      const backend = inspector();
      const path = { name: "x", steps: [] };
      const first = ended(undefined, SNAPSHOT, backend);
      const second = ended(started(first), {
        ...SNAPSHOT,
        values: [
          {
            name: "x",
            result: {
              kind: "children",
              trail: ["x"],
              type: "list",
              entries: [],
              omitted: 0,
            },
          },
        ],
      });
      assert.ok(second.inspector instanceof CachingInspector);
      assert.notEqual(second.inspector, first.inspector);
      assert.equal(first.inspector?.has({ kind: "children", path }), false);
      assert.equal(second.inspector.has({ kind: "children", path }), true);
    });

    it("hands a run's cache to every other surface on the same backend, keeping their listings (14c-iii)", () => {
      const shared = inspector();
      const notebookA = ended(undefined, SNAPSHOT, shared);
      const notebookB = ended(undefined, LATER, shared);
      const runFile = ended(undefined, SNAPSHOT, inspector());
      const next = ended(started(notebookA), LATER, shared);
      assert.ok(next.inspector);
      assert.notEqual(next.inspector, notebookB.inspector);

      const rebased = sharing(notebookB, next.inspector);
      assert.deepEqual(rebased, { ...notebookB, inspector: next.inspector });
      // Another backend, the run's own surface, or one with no run yet.
      assert.equal(sharing(runFile, next.inspector), undefined);
      assert.equal(sharing(next, next.inspector), undefined);
      assert.equal(sharing(started(undefined), next.inspector), undefined);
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
    it("shows a built-in scalar's type and value, with no size", () => {
      assert.deepEqual(
        rowFor({ name: "x", type: "int", module: "builtins", value: "41" }),
        {
          name: "x",
          type: "int",
          size: "",
          sizeKey: 0,
          value: "41",
          tooltip: "x: int\n41",
          opens: undefined,
        },
      );
    });

    it("shows a container's length, but not a string's, whose value already shows it", () => {
      const list = rowFor({
        name: "l",
        type: "list",
        module: "builtins",
        length: 3,
        value: "[1, 2, 3]",
      });
      assert.equal(list.size, "len 3");
      assert.equal(list.sizeKey, 3);
      assert.equal(list.opens, "children");
      const text = rowFor({
        name: "s",
        type: "str",
        module: "builtins",
        length: 2,
        value: "'hi'",
      });
      assert.equal(text.size, "");
      assert.equal(text.sizeKey, 2);
      assert.equal(text.opens, undefined);
    });

    it("shows an array's dtype, shape and size, sorts it by bytes, and names its module in the tooltip", () => {
      const row = rowFor({
        name: "a",
        type: "ndarray",
        module: "numpy",
        shape: [2000, 500],
        bytes: 8_000_000,
        dtype: "float64",
      });
      assert.equal(row.type, "ndarray[float64]");
      assert.equal(row.size, "(2000, 500)  7.6 MiB");
      assert.equal(row.sizeKey, 8_000_000);
      assert.equal(row.opens, "frame");
      assert.equal(
        row.tooltip,
        "a: numpy.ndarray\nshape (2000, 500)\ndtype float64\n7.6 MiB",
      );
    });

    it("writes a one-dimensional shape as a Python one-tuple, and sorts a size it was not given by item count", () => {
      const row = rowFor({
        name: "s",
        type: "Series",
        module: "pandas.core.series",
        shape: [5],
      });
      assert.equal(row.size, "(5,)");
      assert.equal(row.sizeKey, 5);
    });

    it("shows only the type for anything else", () => {
      assert.deepEqual(
        rowFor({ name: "obj", type: "Thing", module: "__main__" }),
        {
          name: "obj",
          type: "Thing",
          size: "",
          sizeKey: 0,
          value: "",
          tooltip: "obj: __main__.Thing",
          opens: undefined,
        },
      );
    });
  });

  describe("openKind", () => {
    it("opens a non-empty built-in container's children", () => {
      for (const type of ["list", "tuple", "dict", "set", "frozenset"]) {
        assert.equal(
          openKind({ name: "c", type, module: "builtins", length: 2 }),
          "children",
          type,
        );
      }
      assert.equal(
        openKind({ name: "c", type: "dict", module: "builtins", length: 0 }),
        undefined,
      );
    });

    it("opens a DataFrame or Series under either pandas module name (Finding 14.13)", () => {
      for (const module of [
        "pandas",
        "pandas.core.frame",
        "pandas.core.series",
      ]) {
        for (const type of ["DataFrame", "Series"]) {
          assert.equal(openKind({ name: "f", type, module }), "frame");
        }
      }
      assert.equal(
        openKind({ name: "f", type: "DataFrame", module: "pandasish" }),
        undefined,
      );
    });

    it("opens swat's SASDataFrame, and nothing else of that name (Finding 14.23)", () => {
      assert.equal(
        openKind({
          name: "df",
          type: "SASDataFrame",
          module: "swat.dataframe",
        }),
        "frame",
      );
      for (const module of ["swat", "__main__", "swat.dataframe.extra"]) {
        assert.equal(
          openKind({ name: "df", type: "SASDataFrame", module }),
          undefined,
          module,
        );
      }
      assert.equal(
        openKind({ name: "t", type: "CASTable", module: "swat.cas.table" }),
        undefined,
      );
    });

    it("opens a one- or two-dimensional array, and nothing deeper", () => {
      const array = (shape: number[]) =>
        openKind({ name: "a", type: "ndarray", module: "numpy", shape });
      assert.equal(array([3]), "frame");
      assert.equal(array([3, 4]), "frame");
      assert.equal(array([3, 4, 5]), undefined);
      assert.equal(
        openKind({ name: "a", type: "ndarray", module: "numpy" }),
        undefined,
      );
    });

    it("never opens a user's own type, even one named like a container", () => {
      assert.equal(
        openKind({ name: "d", type: "dict", module: "__main__", length: 3 }),
        undefined,
      );
      assert.equal(
        openKind({ name: "o", type: "Thing", module: "__main__" }),
        undefined,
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

describe("variables/model: the sidebar's hide options (14c-iii)", () => {
  it("counts functions and classes, built-in or not, as callables", () => {
    for (const [module, type] of [
      ["builtins", "function"],
      ["builtins", "builtin_function_or_method"],
      ["builtins", "type"],
      ["functools", "partial"],
      ["abc", "ABCMeta"],
      ["enum", "EnumType"],
    ] as const) {
      assert.ok(isCallable({ name: "f", type, module }), `${module}.${type}`);
    }
    for (const [module, type] of [
      ["builtins", "int"],
      ["pandas.core.frame", "DataFrame"],
      ["mymodule", "function"],
    ] as const) {
      assert.ok(!isCallable({ name: "v", type, module }), `${module}.${type}`);
    }
  });

  it("counts a name starting with an underscore as private", () => {
    assert.ok(isPrivate("_x"));
    assert.ok(isPrivate("__dunder__"));
    assert.ok(!isPrivate("x_"));
  });
});

describe("variables/model: alsoOnRunEnded (14d)", () => {
  it("passes every call through, and reports the end of a run that delivered a snapshot after the sink hears it", () => {
    const heard: string[] = [];
    const sink: VariablesSink = {
      runStarted: (surface) => heard.push(`started ${surface}`),
      runEnded: (surface, snapshot, backend) =>
        heard.push(
          `ended ${surface} ${String(snapshot === SNAPSHOT)} ${String(backend !== undefined)}`,
        ),
      forget: (surface) => heard.push(`forget ${surface}`),
      forgetAll: () => heard.push("forgetAll"),
    };
    const both = alsoOnRunEnded(sink, (surface) =>
      heard.push(`told ${surface}`),
    );

    both.runStarted("a");
    both.runEnded("a", SNAPSHOT, inspector());
    both.runEnded("b", undefined);
    both.forget("a");
    both.forgetAll();

    assert.deepEqual(heard, [
      "started a",
      "ended a true true",
      "told a",
      // No snapshot (cancelled, threw, or the capture failed): not told.
      "ended b false false",
      "forget a",
      "forgetAll",
    ]);
  });
});
