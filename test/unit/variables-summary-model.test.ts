// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import {
  compareCells,
  SUMMARY_FIELDS,
  summaryColumns,
  summaryPage,
  summaryRows,
} from "../../src/variables/summaryModel";

const ROWS = summaryRows([
  {
    field: "c0",
    label: "Price",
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
    label: "name",
    dtype: "object",
    count: 4,
    nulls: 0,
    unique: 2,
    top: "a",
  },
  { field: "c2", label: "unit_price", dtype: "object", error: "TypeError" },
]);

describe("variables/summaryModel (14c-iii)", () => {
  it("lays one row per column out in the table's order, a missing statistic as null", () => {
    assert.deepEqual(ROWS[0], [
      "Price",
      "float64",
      3,
      1,
      null,
      0.5,
      9,
      3.25,
      1.5,
      null,
      null,
    ]);
    assert.deepEqual(ROWS[2], [
      "unit_price",
      "object",
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      "TypeError",
    ]);
  });

  it("gives the counts and moments numeric columns, with the headers it is handed", () => {
    const labels = Object.fromEntries(
      SUMMARY_FIELDS.map((field) => [field, field.toUpperCase()]),
    ) as Record<(typeof SUMMARY_FIELDS)[number], string>;
    const columns = summaryColumns(labels);
    assert.deepEqual(
      columns.filter((column) => column.type === "FLOAT").map((c) => c.name),
      ["count", "nulls", "unique", "mean", "std"],
    );
    assert.equal(columns[0]?.label, "COLUMN");
    assert.equal(columns.length, SUMMARY_FIELDS.length);
  });

  it("filters by column name, ignoring case, and pages what is left", () => {
    const page = summaryPage(ROWS, { start: 0, limit: 10 }, [], " PRICE ");
    assert.deepEqual(
      page.rows.map((row) => row.cells[0]),
      ["Price", "unit_price"],
    );
    assert.equal(page.count, 2);
    const second = summaryPage(ROWS, { start: 1, limit: 1 }, [], "");
    assert.deepEqual(
      second.rows.map((row) => row.cells[0]),
      ["name"],
    );
    assert.equal(second.count, 3);
  });

  it("sorts by any field, an absent value last either way, ties kept in order", () => {
    const byCount = (direction: "ascending" | "descending") =>
      summaryPage(
        ROWS,
        { start: 0, limit: 10 },
        [{ key: "count", direction }],
        "",
      ).rows.map((row) => row.cells[0]);
    assert.deepEqual(byCount("ascending"), ["Price", "name", "unit_price"]);
    assert.deepEqual(byCount("descending"), ["name", "Price", "unit_price"]);
    assert.deepEqual(
      summaryPage(
        ROWS,
        { start: 0, limit: 10 },
        [
          { key: "dtype", direction: "ascending" },
          { key: "column", direction: "descending" },
        ],
        "",
      ).rows.map((row) => row.cells[0]),
      ["Price", "unit_price", "name"],
    );
    // A key that is not a field changes nothing.
    assert.deepEqual(
      summaryPage(
        ROWS,
        { start: 0, limit: 10 },
        [{ key: "nope", direction: "ascending" }],
        "",
      ).rows.map((row) => row.cells[0]),
      ["Price", "name", "unit_price"],
    );
  });

  it("orders numbers before text and an absent value after both", () => {
    assert.ok(compareCells(1, 2) < 0);
    assert.ok(compareCells(2, "a") < 0);
    assert.ok(compareCells("a", 2) > 0);
    assert.ok(compareCells("a", "b") < 0);
    assert.ok(compareCells(null, "a") > 0);
    assert.ok(compareCells("a", undefined) < 0);
    assert.equal(compareCells(null, undefined), 0);
  });
});
