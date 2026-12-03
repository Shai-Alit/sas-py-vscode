// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import {
  encodeInspectRequest,
  INSPECT_FILEREF_NAME,
  INSPECT_REQUEST_FILEREF_NAME,
  INSPECT_SOURCE,
  INSPECT_STEP,
  INSPECT_SYSCC_NAME,
  parseInspectResult,
} from "../../src/backend/variableInspect";

const ID = "1d4a";

function answer(body: Record<string, unknown>, id = ID): string {
  return JSON.stringify({ format: 1, id, ...body });
}

describe("backend/variableInspect (14c-ii)", () => {
  describe("the step", () => {
    it("saves SYSCC, points the helper at the request, runs it, and puts SYSCC back", () => {
      assert.deepEqual(INSPECT_STEP, [
        "%let PYVIYA_INSPUSERCC=&syscc;",
        `%let PYVIYA_INSPREQ=%sysfunc(pathname(${INSPECT_REQUEST_FILEREF_NAME}));`,
        "%let syscc=0;",
        `proc python infile=${INSPECT_FILEREF_NAME};`,
        "run;",
        `%let ${INSPECT_SYSCC_NAME}=&syscc;`,
        "%let syscc=&PYVIYA_INSPUSERCC;",
      ]);
    });

    it("removes the helper's own name from the namespace however it ends", () => {
      assert.deepEqual(INSPECT_SOURCE.slice(-4), [
        "try:",
        "    _pyviya_inspect()",
        "finally:",
        '    globals().pop("_pyviya_inspect", None)',
      ]);
    });
  });

  describe("encodeInspectRequest", () => {
    it("writes the request as JSON with the id the answer must echo", () => {
      const bytes = encodeInspectRequest(
        { kind: "children", path: { name: "d'\"x", steps: [2, 0] } },
        ID,
      );
      assert.deepEqual(JSON.parse(new TextDecoder().decode(bytes)), {
        kind: "children",
        path: { name: "d'\"x", steps: [2, 0] },
        id: ID,
      });
    });
  });

  describe("parseInspectResult", () => {
    it("reads a container's children", () => {
      assert.deepEqual(
        parseInspectResult(
          answer({
            kind: "children",
            trail: ["d", "'a'"],
            type: "list",
            entries: [
              { name: "[0]", type: "int", module: "builtins", value: "1" },
            ],
            omitted: 4,
          }),
          ID,
        ),
        {
          kind: "children",
          trail: ["d", "'a'"],
          type: "list",
          entries: [
            { name: "[0]", type: "int", module: "builtins", value: "1" },
          ],
          omitted: 4,
        },
      );
    });

    it("reads a frame's columns and a page of rows", () => {
      const columns = [
        { field: "i0", label: "", dtype: "int64", numeric: true },
        { field: "c0", label: "x", dtype: "object", numeric: false },
      ];
      assert.deepEqual(
        parseInspectResult(
          answer({
            kind: "frame",
            trail: ["df"],
            type: "DataFrame",
            columns,
            rowCount: 3,
            signature: "abc",
          }),
          ID,
        ),
        {
          kind: "frame",
          trail: ["df"],
          type: "DataFrame",
          columns,
          rowCount: 3,
          signature: "abc",
        },
      );
      assert.deepEqual(
        parseInspectResult(
          answer({
            kind: "rows",
            rows: [
              [0, "a"],
              [1, null],
              [2, true],
            ],
            count: 3,
          }),
          ID,
        ),
        {
          kind: "rows",
          rows: [
            [0, "a"],
            [1, null],
            [2, true],
          ],
          count: 3,
        },
      );
    });

    it("reads a refusal, with or without its detail", () => {
      assert.deepEqual(
        parseInspectResult(answer({ kind: "error", reason: "missing" }), ID),
        { kind: "error", reason: "missing" },
      );
      assert.deepEqual(
        parseInspectResult(
          answer({ kind: "error", reason: "query", detail: "SyntaxError" }),
          ID,
        ),
        { kind: "error", reason: "query", detail: "SyntaxError" },
      );
    });

    it("refuses an answer to another request, or of another format", () => {
      const body = { kind: "error", reason: "missing" };
      assert.equal(parseInspectResult(answer(body, "other"), ID), undefined);
      assert.equal(
        parseInspectResult(JSON.stringify({ format: 2, id: ID, ...body }), ID),
        undefined,
      );
      assert.equal(parseInspectResult("not json", ID), undefined);
      assert.equal(parseInspectResult("[]", ID), undefined);
    });

    it("refuses an answer with any field out of shape", () => {
      const bad: Record<string, unknown>[] = [
        { kind: "other" },
        { kind: "error", reason: "unknown" },
        { kind: "error", reason: "query", detail: 3 },
        { kind: "children", trail: [], type: "list", entries: [], omitted: 0 },
        {
          kind: "children",
          trail: ["d"],
          type: "list",
          entries: {},
          omitted: 0,
        },
        {
          kind: "children",
          trail: ["d"],
          type: "list",
          entries: [{ name: "x" }],
          omitted: 0,
        },
        {
          kind: "children",
          trail: ["d"],
          type: "list",
          entries: [],
          omitted: -1,
        },
        {
          kind: "frame",
          trail: ["df"],
          type: "DataFrame",
          columns: [{ field: "x0", label: "", dtype: "int64", numeric: true }],
          rowCount: 1,
          signature: "s",
        },
        {
          kind: "frame",
          trail: ["df"],
          type: "DataFrame",
          columns: [{ field: "c0", label: "", dtype: "int64", numeric: "no" }],
          rowCount: 1,
          signature: "s",
        },
        {
          kind: "frame",
          trail: ["df"],
          type: "DataFrame",
          columns: [],
          rowCount: 1,
        },
        { kind: "rows", rows: [[{ nested: 1 }]], count: 1 },
        { kind: "rows", rows: [1], count: 1 },
        { kind: "rows", rows: [], count: 1.5 },
      ];
      for (const body of bad) {
        assert.equal(
          parseInspectResult(answer(body), ID),
          undefined,
          JSON.stringify(body),
        );
      }
    });
  });
});
