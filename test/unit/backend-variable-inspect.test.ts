// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import { answerText } from "../../src/backend/helperProtocol";
import {
  encodeInspectRequest,
  INSPECT_ANSWER_PREFIX,
  INSPECT_FILEREF_NAME,
  INSPECT_SOURCE,
  INSPECT_STEP,
  INSPECT_SYSCC_NAME,
  MAX_ANSWER_CHUNKS,
  parseInspectResult,
  parsePrefetchedValues,
} from "../../src/backend/variableInspect";

const ID = "1d4a";

function answer(body: Record<string, unknown>, id = ID): string {
  return JSON.stringify({ format: 1, id, ...body });
}

describe("backend/variableInspect (14c-ii)", () => {
  describe("the step", () => {
    it("saves SYSCC, clears the last answer, runs the helper, and puts SYSCC back", () => {
      assert.equal(INSPECT_ANSWER_PREFIX, "PYVIYA_IA");
      assert.equal(MAX_ANSWER_CHUNKS, 10);
      assert.deepEqual(INSPECT_STEP, [
        "%let PYVIYA_INSPUSERCC=&syscc;",
        `%let ${INSPECT_SYSCC_NAME}=;`,
        "%let PYVIYA_IAN=;",
        "%let PYVIYA_IA0=;",
        "%let PYVIYA_IA1=;",
        "%let PYVIYA_IA2=;",
        "%let PYVIYA_IA3=;",
        "%let PYVIYA_IA4=;",
        "%let PYVIYA_IA5=;",
        "%let PYVIYA_IA6=;",
        "%let PYVIYA_IA7=;",
        "%let PYVIYA_IA8=;",
        "%let PYVIYA_IA9=;",
        `%let PYVIYA_IPATH=%sysfunc(pathname(${INSPECT_FILEREF_NAME}));`,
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
    it("writes the request as base64 JSON with the id the answer must echo", () => {
      const encoded = encodeInspectRequest(
        { kind: "children", path: { name: "d'\";x é", steps: [2, 0] } },
        ID,
      );
      // Only base64's own characters: no `;`, which a job's variables turn
      // into a space (Finding 14.18), nor a quote or `&`.
      assert.match(encoded, /^[A-Za-z0-9+/]+=*$/);
      assert.deepEqual(
        JSON.parse(Buffer.from(encoded, "base64").toString("utf8")),
        {
          kind: "children",
          path: { name: "d'\";x é", steps: [2, 0] },
          id: ID,
        },
      );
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

    it("reads a frame's first rows, each as wide as its columns", () => {
      const columns = [
        { field: "i0", label: "", dtype: "int64", numeric: true },
        { field: "c0", label: "x", dtype: "float64", numeric: true },
      ];
      const frame = {
        kind: "frame",
        trail: ["df"],
        type: "DataFrame",
        columns,
        rowCount: 2,
        signature: "abc",
      };
      assert.deepEqual(
        parseInspectResult(
          answer({
            ...frame,
            firstRows: [
              [0, 1.5],
              [1, null],
            ],
          }),
          ID,
        ),
        {
          ...frame,
          firstRows: [
            [0, 1.5],
            [1, null],
          ],
        },
      );
      assert.equal(
        parseInspectResult(answer({ ...frame, firstRows: [[0]] }), ID),
        undefined,
      );
      assert.equal(
        parseInspectResult(answer({ ...frame, firstRows: "no" }), ID),
        undefined,
      );
    });

    it("reads a column summary, keeping only the statistics sent", () => {
      assert.deepEqual(
        parseInspectResult(
          answer({
            kind: "summary",
            trail: ["df"],
            type: "DataFrame",
            rowCount: 4,
            columns: [
              {
                field: "c0",
                label: "x",
                dtype: "float64",
                count: 3,
                nulls: 1,
                min: 0.5,
                max: 9,
                mean: 3.25,
                std: 1.5,
              },
              {
                field: "c1",
                label: "s",
                dtype: "object",
                count: 4,
                nulls: 0,
                unique: 2,
                top: "a",
              },
              { field: "c2", label: "o", dtype: "object", error: "TypeError" },
            ],
            omitted: 7,
          }),
          ID,
        ),
        {
          kind: "summary",
          trail: ["df"],
          type: "DataFrame",
          rowCount: 4,
          columns: [
            {
              field: "c0",
              label: "x",
              dtype: "float64",
              count: 3,
              nulls: 1,
              min: 0.5,
              max: 9,
              mean: 3.25,
              std: 1.5,
            },
            {
              field: "c1",
              label: "s",
              dtype: "object",
              count: 4,
              nulls: 0,
              unique: 2,
              top: "a",
            },
            { field: "c2", label: "o", dtype: "object", error: "TypeError" },
          ],
          omitted: 7,
        },
      );
    });

    it("refuses a column summary with any field out of shape", () => {
      const summary = {
        kind: "summary",
        trail: ["df"],
        type: "DataFrame",
        rowCount: 1,
        omitted: 0,
      };
      const column = { field: "c0", label: "x", dtype: "int64" };
      for (const bad of [
        { ...summary, columns: {} },
        { ...summary, columns: [{ ...column, count: -1 }] },
        { ...summary, columns: [{ ...column, unique: 1.5 }] },
        { ...summary, columns: [{ ...column, min: { x: 1 } }] },
        { ...summary, columns: [{ ...column, error: 1 }] },
        { ...summary, columns: [{ label: "x", dtype: "int64" }] },
        { ...summary, columns: [], omitted: -1 },
        { ...summary, columns: [], rowCount: "1" },
      ]) {
        assert.equal(
          parseInspectResult(answer(bad), ID),
          undefined,
          JSON.stringify(bad),
        );
      }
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

  describe("parsePrefetchedValues (14c-iii)", () => {
    const children = {
      kind: "children",
      trail: ["d"],
      type: "dict",
      entries: [{ name: "'a'", type: "int", module: "builtins", value: "1" }],
      omitted: 0,
    };
    const frame = {
      kind: "frame",
      trail: ["df"],
      type: "DataFrame",
      columns: [{ field: "i0", label: "", dtype: "int64", numeric: true }],
      rowCount: 1,
      signature: "s",
      firstRows: [[0]],
    };

    it("reads each global's children or frame", () => {
      assert.deepEqual(
        parsePrefetchedValues(
          JSON.stringify({
            format: 1,
            values: [
              { name: "d", result: children },
              { name: "df", result: frame },
            ],
          }),
        ),
        [
          { name: "d", result: children },
          { name: "df", result: frame },
        ],
      );
    });

    it("refuses the lot when any value is out of shape", () => {
      for (const values of [
        [{ name: "x", result: { kind: "rows", rows: [], count: 0 } }],
        [{ name: "x", result: { kind: "error", reason: "missing" } }],
        [{ name: 1, result: children }],
        [{ name: "d", result: { ...children, omitted: -1 } }],
        [{ name: "d" }],
        {},
      ]) {
        assert.equal(
          parsePrefetchedValues(JSON.stringify({ format: 1, values })),
          undefined,
          JSON.stringify(values),
        );
      }
      assert.equal(
        parsePrefetchedValues(JSON.stringify({ format: 2, values: [] })),
        undefined,
      );
      assert.equal(parsePrefetchedValues("not json"), undefined);
    });
  });

  describe("answerText (14c-iii)", () => {
    const P = "PYVIYA_IA";

    it("joins the chunks the count names, in order", () => {
      assert.deepEqual(
        answerText(
          new Map([
            [`${P}N`, "3"],
            [`${P}2`, "c"],
            [`${P}0`, "a"],
            [`${P}1`, "b"],
            [`${P}CC`, "0"],
          ]),
          P,
          10,
        ),
        { kind: "text", text: "abc" },
      );
    });

    it("says the answer is in a file", () => {
      assert.deepEqual(answerText(new Map([[`${P}N`, "F"]]), P, 10), {
        kind: "file",
      });
    });

    it("finds no answer when the count or a chunk is missing or out of range", () => {
      for (const values of [
        new Map<string, string>(),
        new Map([[`${P}N`, ""]]),
        new Map([[`${P}N`, "0"]]),
        new Map([[`${P}N`, "x"]]),
        new Map([
          [`${P}N`, "11"],
          [`${P}0`, "a"],
        ]),
        new Map([
          [`${P}N`, "2"],
          [`${P}0`, "a"],
        ]),
        new Map([
          [`${P}N`, "2"],
          [`${P}0`, "a"],
          [`${P}1`, ""],
        ]),
      ]) {
        assert.deepEqual(
          answerText(values, P, 10),
          { kind: "none" },
          JSON.stringify([...values]),
        );
      }
    });
  });
});
