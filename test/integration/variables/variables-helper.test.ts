// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

import {
  MAX_SNAPSHOT_BYTES,
  parseVariablesSnapshot,
  VARIABLES_BYTES,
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
 */

const PRELUDE = `
import json
calls = []
class _FakeSAS:
    def symput(self, name, value):
        self.name = name
        self.value = value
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
    "name": SAS.name,
    "value": SAS.value,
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
  readonly name: string;
  readonly value: string;
  readonly calls: readonly string[];
  readonly helper_left: boolean;
}

function runHelper(python: string, prelude: string): HelperRun {
  const program = `${prelude}\n${new TextDecoder().decode(VARIABLES_BYTES)}\n${EPILOGUE}`;
  const result = spawnSync(python, ["-I", "-"], {
    input: program,
    encoding: "utf8",
    timeout: 20_000,
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout) as HelperRun;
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
    assert.equal(run.name, "PYVIYA_VARS");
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
    const run = runHelper(
      python ?? "",
      "class _FakeSAS:\n    def symput(self, name, value):\n        self.name = name\n        self.value = value\nSAS = _FakeSAS()\nimport json\ncalls = []\n",
    );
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
});
