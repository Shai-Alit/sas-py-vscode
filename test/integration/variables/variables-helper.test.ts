// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

import { type PrefetchedValue } from "../../../src/backend/backend";
import { answerText } from "../../../src/backend/helperProtocol";
import { parsePrefetchedValues } from "../../../src/backend/variableInspect";
import {
  MAX_PREFETCH_BYTES,
  MAX_SNAPSHOT_BYTES,
  parseVariablesSnapshot,
  PREFETCH_PREFIX,
  PREFETCH_SLOTS,
  VARIABLES_BYTES,
  VARIABLES_MACRO_NAME,
  type VariablesSnapshot,
} from "../../../src/backend/variablesSnapshot";

/**
 * Runs the Variables view's helper (14c) under a local Python 3, with a
 * stand-in `SAS` object, to check what it does rather than what its source
 * says. The unit tier does no I/O, so this lives here. It skips when no
 * Python 3 is on the PATH; every GitHub-hosted runner has one.
 *
 * The globals are the cases the 14c adversarial review reproduced: a
 * metaclass whose `__eq__`, `__getattribute__` and instances' `__len__`
 * must never be called, a `range` whose `len()` raises, a type whose
 * `__module__` is `None`, and an entry too large to fit ahead of small ones.
 * Stand-in pandas classes cover both module names pandas reports (Finding
 * 14.13).
 *
 * Since 14c-iii the helper also sends back the values of small containers
 * and frames under `PYVIYA_VARSP`, so the stand-in records every `symput`.
 */

const PRELUDE = `
import json
calls = []
class _FakeSAS:
    macros = {}
    def symput(self, name, value):
        self.macros[name] = str(value)
SAS = _FakeSAS()
sas2py = object()
class Meta(type):
    def __eq__(cls, other):
        calls.append("eq")
        return True
    __hash__ = type.__hash__
    def __getattribute__(cls, attr):
        if attr in ("__name__", "__qualname__", "__module__", "__mro__"):
            calls.append("getattribute " + attr)
        return type.__getattribute__(cls, attr)
class Weird(metaclass=Meta):
    def __len__(self):
        calls.append("len")
        return 1
    def __iter__(self):
        calls.append("iter")
        return iter([])
    def __repr__(self):
        calls.append("repr")
        return "weird"
weird = Weird()
big_range = range(2 ** 64)
NoModule = type("NoModule", (), {})
NoModule.__module__ = None
no_module = NoModule()
globals()["a" + "n" * 40000] = 1
z_small = 2
pair = (1,)
text = "h\\u00e9llo & 100% \\"q\\"; " * 20
huge = 10 ** 5000
mapping = {weird: weird, "k": [1, 2]}
`;

const EPILOGUE = `
print(json.dumps({
    "macros": SAS.macros,
    "calls": calls,
    "helper_left": "_pyviya_variables" in globals(),
}))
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

interface HelperRun {
  readonly macros: Readonly<Record<string, string>>;
  readonly calls: readonly string[];
  readonly helper_left: boolean;
  /** The snapshot's own variable. */
  readonly value: string;
}

/** Runs the helper; `isolated` (`-I`) unless a case needs the user's
 * site-packages for pandas. */
function runHelper(
  python: string,
  prelude: string,
  isolated = true,
): HelperRun {
  const program = `${prelude}\n${new TextDecoder().decode(VARIABLES_BYTES)}\n${EPILOGUE}`;
  const result = spawnSync(python, isolated ? ["-I", "-"] : ["-"], {
    input: program,
    encoding: "utf8",
    timeout: 20_000,
  });
  assert.equal(result.status, 0, result.stderr);
  const run = JSON.parse(result.stdout) as Omit<HelperRun, "value">;
  return { ...run, value: run.macros[VARIABLES_MACRO_NAME] ?? "" };
}

/** A namespace with nothing in it but the stand-in and a list. */
const BARE =
  "class _FakeSAS:\n    macros = {}\n    def symput(self, name, value):\n        self.macros[name] = str(value)\nSAS = _FakeSAS()\nimport json\ncalls = []\n";

/** The values the run sent back, by name, or `undefined` for none. */
function sentBack(
  run: HelperRun,
): ReadonlyMap<string, PrefetchedValue["result"]> | undefined {
  const answer = answerText(
    new Map(Object.entries(run.macros)),
    PREFETCH_PREFIX,
    PREFETCH_SLOTS,
  );
  if (answer.kind !== "text") return undefined;
  assert.ok(answer.text.length <= MAX_PREFETCH_BYTES, "within the budget");
  const values = parsePrefetchedValues(answer.text);
  assert.ok(values, answer.text.slice(0, 200));
  return new Map(values.map((value) => [value.name, value.result]));
}

describe("variables helper under a real Python (14c)", function () {
  this.timeout(30_000);
  const python = findPython();

  before(function () {
    if (python === undefined) this.skip();
  });

  function snapshotOf(run: HelperRun): VariablesSnapshot {
    const snapshot = parseVariablesSnapshot(run.value);
    assert.ok(snapshot, run.value);
    return snapshot;
  }

  it("lists every name without calling user code, and removes itself", () => {
    const run = runHelper(python ?? "", PRELUDE);
    assert.ok(run.value !== "", "the snapshot was set");
    assert.deepEqual(run.calls, []);
    assert.equal(run.helper_left, false);
    assert.ok(/^[\x20-\x7e]*$/.test(run.value), "the JSON is ASCII");

    const byName = new Map(
      snapshotOf(run).variables.map((entry) => [entry.name, entry]),
    );
    for (const hidden of [
      "SAS",
      "sas2py",
      "json",
      "__name__",
      "_pyviya_variables",
    ]) {
      assert.ok(!byName.has(hidden), hidden);
    }
    assert.deepEqual(byName.get("weird"), {
      name: "weird",
      type: "Weird",
      module: "__main__",
    });
    assert.deepEqual(byName.get("big_range"), {
      name: "big_range",
      type: "range",
      module: "builtins",
    });
    assert.equal(byName.get("no_module")?.module, "?");
    assert.equal(byName.get("pair")?.value, "(1,)");
    assert.equal(byName.get("huge")?.value, "<int>");
    assert.equal(
      byName.get("mapping")?.value,
      "{<Weird>: <Weird>, 'k': [1, 2]}",
    );
    assert.ok(byName.get("text")?.value?.startsWith('\'héllo & 100% "q"; '));
  });

  it("skips an entry too large to fit and still lists the smaller names after it", () => {
    const snapshot = snapshotOf(runHelper(python ?? "", PRELUDE));
    assert.equal(snapshot.omitted, 1);
    assert.ok(snapshot.variables.some((entry) => entry.name === "z_small"));
  });

  it("stays under the byte cap however many names there are", () => {
    const run = runHelper(
      python ?? "",
      `${PRELUDE}\nfor index in range(2000):\n    globals()["v%04d" % index] = "x" * 80\n`,
    );
    assert.ok(run.value.length <= MAX_SNAPSHOT_BYTES, String(run.value.length));
    const snapshot = snapshotOf(run);
    assert.ok(snapshot.omitted > 1000);
    assert.equal(snapshot.variables[0]?.name, "Meta");
  });

  it("reports shape and bytes for pandas 3's and pandas 2's module names alike", () => {
    // Stand-ins: the helper reads `shape` and `memory_usage` only on a type
    // named DataFrame or Series from a pandas module, never by duck typing.
    const frames = [
      "class _Usage(list):",
      "    def sum(self):",
      "        return sum(self)",
      "def _frame(module, name, shape, usage):",
      "    kind = type(name, (), {",
      "        'shape': shape,",
      "        'memory_usage': lambda self, index, deep: usage,",
      "    })",
      "    kind.__module__ = module",
      "    return kind()",
      "frame3 = _frame('pandas', 'DataFrame', (1000, 3), _Usage([128, 8000, 8000, 8000]))",
      "frame2 = _frame('pandas.core.frame', 'DataFrame', (1000, 3), _Usage([128, 8000, 8000, 8000]))",
      "series3 = _frame('pandas', 'Series', (1000,), 8128)",
      "lookalike = _frame('pandas_extra', 'DataFrame', (1, 1), _Usage([1]))",
    ].join("\n");
    const byName = new Map(
      snapshotOf(
        runHelper(python ?? "", `${PRELUDE}\n${frames}\n`),
      ).variables.map((entry) => [entry.name, entry]),
    );
    for (const [name, module] of [
      ["frame3", "pandas"],
      ["frame2", "pandas.core.frame"],
    ] as const) {
      assert.deepEqual(byName.get(name), {
        name,
        type: "DataFrame",
        module,
        shape: [1000, 3],
        bytes: 24_128,
      });
    }
    assert.deepEqual(byName.get("series3"), {
      name: "series3",
      type: "Series",
      module: "pandas",
      shape: [1000],
      bytes: 8128,
    });
    assert.deepEqual(byName.get("lookalike"), {
      name: "lookalike",
      type: "DataFrame",
      module: "pandas_extra",
    });
  });

  it("lists only the user's names beside the interpreter's own", () => {
    const run = runHelper(python ?? "", BARE);
    assert.deepEqual(snapshotOf(run), {
      variables: [
        { name: "_FakeSAS", type: "type", module: "builtins" },
        {
          name: "calls",
          type: "list",
          module: "builtins",
          length: 0,
          value: "[]",
        },
      ],
      omitted: 0,
    });
  });

  describe("the values sent back with the snapshot (14c-iii)", () => {
    it("sends a non-empty container's children, without calling user code", () => {
      const run = runHelper(python ?? "", PRELUDE);
      assert.deepEqual(run.calls, []);
      const sent = sentBack(run);
      assert.ok(sent);
      const mapping = sent.get("mapping");
      assert.equal(mapping?.kind, "children");
      assert.deepEqual(
        mapping.entries.map((entry) => entry.name),
        ["<Weird>", "'k'"],
      );
      assert.deepEqual(sent.get("pair"), {
        kind: "children",
        trail: ["pair"],
        type: "tuple",
        entries: [{ name: "[0]", type: "int", module: "builtins", value: "1" }],
        omitted: 0,
      });
      // Not a container, or an empty one: nothing to send.
      for (const name of ["text", "weird", "big_range", "calls", "z_small"]) {
        assert.ok(!sent.has(name), name);
      }
    });

    it("sends none when nothing fits, and stays within its budget when much would", () => {
      assert.equal(sentBack(runHelper(python ?? "", BARE)), undefined);
      const run = runHelper(
        python ?? "",
        `${PRELUDE}\nfor index in range(40):\n    globals()["list%02d" % index] = list(range(400))\n`,
      );
      const sent = sentBack(run);
      assert.ok(sent);
      // Each is about 25 KB, so only some fit; those that do are whole.
      assert.ok(sent.size >= 1 && sent.size < 40, String(sent.size));
      const first = sent.get("list00");
      assert.equal(first?.kind, "children");
      assert.equal(first.entries.length, 400);
    });

    it("skips a frame too wide to fit before describing it, and still sends a later one", () => {
      // Stand-ins: the helper reads `index` first when it describes a
      // frame, so a call there means it was described.
      const frames = [
        "def _frame(shape, label):",
        "    def index(self):",
        "        calls.append(label)",
        "        raise AttributeError(label)",
        "    kind = type('DataFrame', (), {'shape': shape, 'index': property(index)})",
        "    kind.__module__ = 'pandas'",
        "    return kind()",
        "a_wide = _frame((1000, 2000), 'a_wide described')",
        "b_narrow = _frame((10, 2), 'b_narrow described')",
      ].join("\n");
      const run = runHelper(python ?? "", `${BARE}${frames}\n`);
      assert.deepEqual(run.calls, ["b_narrow described"]);
    });

    it("sends a DataFrame's description with its first hundred rows", function () {
      const probe = spawnSync(python ?? "", ["-c", "import pandas"], {
        encoding: "utf8",
      });
      if (probe.status !== 0) this.skip();
      const run = runHelper(
        python ?? "",
        `${PRELUDE}\nimport pandas as pd\ndf = pd.DataFrame({"x": range(250), "y": ["s"] * 250})\n`,
        false,
      );
      assert.deepEqual(run.calls, []);
      const frame = sentBack(run)?.get("df");
      assert.equal(frame?.kind, "frame");
      assert.equal(frame.rowCount, 250);
      assert.equal(frame.firstRows?.length, 100);
      assert.deepEqual(frame.firstRows[99], [99, 99, "s"]);
    });

    it("lists and sends swat's SASDataFrame through the DataFrame it holds (Finding 14.23)", function () {
      const probe = spawnSync(python ?? "", ["-c", "import pandas"], {
        encoding: "utf8",
      });
      if (probe.status !== 0) this.skip();
      // A stand-in with SASDataFrame's module and name, whose overrides
      // record a call: the helper reads it only as a plain DataFrame. One
      // of the same name in the user's own module gets its type alone.
      const sasFrame = [
        "import pandas as pd",
        "class SASDataFrame(pd.DataFrame):",
        "    @property",
        "    def _constructor(self):",
        "        calls.append('_constructor')",
        "        return SASDataFrame",
        "    def __getitem__(self, key):",
        "        calls.append('__getitem__')",
        "        return super().__getitem__(key)",
        "    def memory_usage(self, *args, **kwargs):",
        "        calls.append('memory_usage')",
        "        return super().memory_usage(*args, **kwargs)",
        "    def __len__(self):",
        "        calls.append('__len__')",
        "        return super().__len__()",
        "Lookalike = type('SASDataFrame', (SASDataFrame,), {})",
        "SASDataFrame.__module__ = 'swat.dataframe'",
        "sdf = SASDataFrame({'x': range(250), 'y': ['s'] * 250})",
        "lookalike = Lookalike({'x': [1]})",
        "Spoof = type('SASDataFrame', (), {'__iter__': lambda self: calls.append('__iter__') or iter([]), '__len__': lambda self: calls.append('__len__') or 0})",
        "Spoof.__module__ = 'swat.dataframe'",
        "spoof = Spoof()",
        "plain_bytes = int(pd.DataFrame({'x': range(250), 'y': ['s'] * 250}).memory_usage(index=True, deep=False).sum())",
        "calls.clear()",
      ].join("\n");
      const run = runHelper(python ?? "", `${PRELUDE}\n${sasFrame}\n`, false);
      assert.deepEqual(run.calls, []);
      const byName = new Map(
        snapshotOf(run).variables.map((entry) => [entry.name, entry]),
      );
      const plainBytes = Number(byName.get("plain_bytes")?.value);
      assert.ok(plainBytes > 0);
      assert.deepEqual(byName.get("sdf"), {
        name: "sdf",
        type: "SASDataFrame",
        module: "swat.dataframe",
        shape: [250, 2],
        bytes: plainBytes,
      });
      assert.deepEqual(byName.get("lookalike"), {
        name: "lookalike",
        type: "SASDataFrame",
        module: "__main__",
      });
      // The right name and module but not a pandas.DataFrame: type alone.
      assert.deepEqual(byName.get("spoof"), {
        name: "spoof",
        type: "SASDataFrame",
        module: "swat.dataframe",
      });
      const sent = sentBack(run);
      const frame = sent?.get("sdf");
      assert.equal(frame?.kind, "frame");
      assert.equal(frame.type, "SASDataFrame");
      assert.equal(frame.rowCount, 250);
      assert.equal(frame.firstRows?.length, 100);
      assert.deepEqual(frame.firstRows[99], [99, 99, "s"]);
      assert.ok(!sent?.has("lookalike"));
      assert.ok(!sent?.has("spoof"));
    });
  });
});
