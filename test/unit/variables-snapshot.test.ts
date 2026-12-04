// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import {
  isVariablesBoundary,
  MAX_SNAPSHOT_BYTES,
  parseVariablesSnapshot,
  VARIABLES_BOUNDARY_STATEMENT,
  VARIABLES_BYTES,
  VARIABLES_FILEREF_NAME,
  VARIABLES_MACRO_NAME,
  VARIABLES_SOURCE,
  VARIABLES_STEP,
  VARIABLES_SYSCC_NAME,
} from "../../src/backend/variablesSnapshot";

describe("backend/variablesSnapshot", () => {
  describe("the step", () => {
    it("saves SYSCC first, clears the snapshot, runs the helper, and puts SYSCC back", () => {
      assert.deepEqual(VARIABLES_STEP, [
        VARIABLES_BOUNDARY_STATEMENT,
        `%let ${VARIABLES_MACRO_NAME}=;`,
        // 14c-iii: the values sent back with the snapshot, cleared too.
        "%let PYVIYA_VARSPN=;",
        "%let PYVIYA_VARSP0=;",
        "%let PYVIYA_VARSP1=;",
        "%let syscc=0;",
        `proc python infile=${VARIABLES_FILEREF_NAME};`,
        "run;",
        `%let ${VARIABLES_SYSCC_NAME}=&syscc;`,
        "%let syscc=&PYVIYA_VARSUSERCC;",
      ]);
      assert.equal(
        VARIABLES_BOUNDARY_STATEMENT,
        "%let PYVIYA_VARSUSERCC=&syscc;",
      );
    });

    it("keeps every SAS name within 8 characters for a fileref and 32 for a macro variable", () => {
      assert.ok(VARIABLES_FILEREF_NAME.length <= 8);
      for (const name of [
        VARIABLES_MACRO_NAME,
        VARIABLES_SYSCC_NAME,
        "PYVIYA_VARSUSERCC",
      ]) {
        assert.ok(name.length <= 32, name);
      }
    });

    it("recognises only the boundary's source echo, whatever line number SAS puts in front", () => {
      assert.ok(
        isVariablesBoundary({
          type: "source",
          line: `81   ${VARIABLES_BOUNDARY_STATEMENT}  `,
        }),
      );
      assert.ok(
        !isVariablesBoundary({
          type: "normal",
          line: VARIABLES_BOUNDARY_STATEMENT,
        }),
      );
      assert.ok(
        !isVariablesBoundary({ type: "source", line: "81   %let x=1;" }),
      );
    });
  });

  describe("the helper", () => {
    const source = VARIABLES_SOURCE.join("\n");

    it("is uploaded as its source lines, newline-terminated UTF-8", () => {
      assert.equal(new TextDecoder().decode(VARIABLES_BYTES), `${source}\n`);
    });

    it("caps the snapshot at MAX_SNAPSHOT_BYTES, well under the macro variable's 65,534-byte limit (Finding 14.11)", () => {
      assert.ok(MAX_SNAPSHOT_BYTES * 2 <= 65_534);
      assert.ok(source.includes(`> ${String(MAX_SNAPSHOT_BYTES)}:`));
    });

    it("writes the macro variable the backend reads, and removes its own name", () => {
      assert.ok(source.includes(`SAS.symput("${VARIABLES_MACRO_NAME}",`));
      assert.ok(source.includes('globals().pop("_pyviya_variables", None)'));
    });

    it("hides the interpreter's own names (Finding 14.8)", () => {
      assert.ok(
        source.includes(
          'hidden = {"SAS", "sas2py", "sys", "_pyviya_variables"}',
        ),
      );
    });

    it("never asks a value for its class, its repr or its length unless the type is a built-in (Finding 14.7)", () => {
      assert.ok(!source.includes("__class__"));
      assert.ok(!source.includes("isinstance("));
      // Types are compared by identity only: `in` would fall back to `==`,
      // which a metaclass can define.
      assert.ok(!source.includes("kind in "));
      assert.ok(!source.includes("kind.__"));
      // `len()` appears only behind an exact built-in type check. What the
      // helper actually does is checked under a real Python in the
      // integration tier (variables-helper.test.ts).
      const lengthLines = VARIABLES_SOURCE.filter(
        (line) =>
          line.includes("len(value)") && !line.includes("len(value) > room"),
      );
      // Each behind its own check: `describe`'s and the prefetch's
      // `one_of(kind, …)` of built-ins, `children`'s `kind is dict` and the
      // like (anything else is refused first), and `cell`'s `kind is str`.
      assert.deepEqual(
        lengthLines.map((line) => line.trim()),
        [
          'extra["length"] = len(value)',
          'return {"kind": "children", "trail": trail, "type": text(qualname_of(kind)), "entries": entries, "omitted": len(value) - len(entries)}',
          'return value if len(value) <= 1000 else value[:1000] + "…"',
          "if len(value) == 0:",
        ],
      );
    });
  });

  describe("parseVariablesSnapshot", () => {
    const entry = { name: "x", type: "int", module: "builtins", value: "41" };

    it("parses a snapshot with every optional field", () => {
      const array = {
        name: "a",
        type: "ndarray",
        module: "numpy",
        shape: [2000, 500],
        bytes: 8_000_000,
        dtype: "float64",
      };
      const list = {
        name: "l",
        type: "list",
        module: "builtins",
        length: 3,
        value: "[1, 2, 3]",
      };
      assert.deepEqual(
        parseVariablesSnapshot(
          JSON.stringify({
            format: 1,
            omitted: 4,
            variables: [entry, array, list],
          }),
        ),
        { variables: [entry, array, list], omitted: 4 },
      );
    });

    it("drops fields it does not know", () => {
      const parsed = parseVariablesSnapshot(
        JSON.stringify({
          format: 1,
          omitted: 0,
          variables: [{ ...entry, extra: true }],
        }),
      );
      assert.deepEqual(parsed?.variables, [entry]);
    });

    it("parses an empty namespace", () => {
      assert.deepEqual(
        parseVariablesSnapshot('{"format":1,"omitted":0,"variables":[]}'),
        { variables: [], omitted: 0 },
      );
    });

    const rejected: readonly (readonly [string, string])[] = [
      ["an empty value", ""],
      ["whitespace", "  "],
      ["text that is not JSON", "{nope"],
      ["an array", "[]"],
      ["null", "null"],
      ["another format", '{"format":2,"omitted":0,"variables":[]}'],
      ["a negative omitted count", '{"format":1,"omitted":-1,"variables":[]}'],
      [
        "a fractional omitted count",
        '{"format":1,"omitted":1.5,"variables":[]}',
      ],
      [
        "variables that are not an array",
        '{"format":1,"omitted":0,"variables":{}}',
      ],
      [
        "an entry that is not an object",
        '{"format":1,"omitted":0,"variables":[1]}',
      ],
      [
        "an entry with no name",
        '{"format":1,"omitted":0,"variables":[{"type":"int","module":"builtins"}]}',
      ],
      [
        "an entry with no type",
        '{"format":1,"omitted":0,"variables":[{"name":"x","module":"builtins"}]}',
      ],
      [
        "an entry with no module",
        '{"format":1,"omitted":0,"variables":[{"name":"x","type":"int"}]}',
      ],
      [
        "a negative length",
        '{"format":1,"omitted":0,"variables":[{"name":"x","type":"list","module":"builtins","length":-1}]}',
      ],
      [
        "a non-numeric byte count",
        '{"format":1,"omitted":0,"variables":[{"name":"x","type":"t","module":"m","bytes":"1"}]}',
      ],
      [
        "a dtype that is not text",
        '{"format":1,"omitted":0,"variables":[{"name":"x","type":"t","module":"m","dtype":1}]}',
      ],
      [
        "a value that is not text",
        '{"format":1,"omitted":0,"variables":[{"name":"x","type":"t","module":"m","value":1}]}',
      ],
      [
        "a shape that is not an array",
        '{"format":1,"omitted":0,"variables":[{"name":"x","type":"t","module":"m","shape":3}]}',
      ],
      [
        "a shape with a negative size",
        '{"format":1,"omitted":0,"variables":[{"name":"x","type":"t","module":"m","shape":[3,-1]}]}',
      ],
    ];
    for (const [label, text] of rejected) {
      it(`rejects ${label}`, () => {
        assert.equal(parseVariablesSnapshot(text), undefined);
      });
    }
  });
});
