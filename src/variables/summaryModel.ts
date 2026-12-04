// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * A frame's column summary (14c-iii) as the data viewer's table: one row
 * per column of the frame. Kept free of `vscode` so the unit tier covers
 * it; `./summarySource.ts` is the shell.
 *
 * The whole summary arrives in one inspection, so the viewer's sort and
 * filter run here, on the rows already held: the filter keeps the columns
 * whose name contains it, ignoring case.
 */

import { type SummaryColumn } from "../backend/backend";
import {
  type SourceColumn,
  type SourceRowsPage,
  type SourceRowWindow,
  type SourceSortSpec,
} from "../data/tableSource";

/** The summary table's columns, in order. */
export const SUMMARY_FIELDS = [
  "column",
  "dtype",
  "count",
  "nulls",
  "unique",
  "min",
  "max",
  "mean",
  "std",
  "top",
  "note",
] as const;

export type SummaryField = (typeof SUMMARY_FIELDS)[number];

/** The ones the data viewer right-aligns. */
const NUMERIC_FIELDS: ReadonlySet<SummaryField> = new Set([
  "count",
  "nulls",
  "unique",
  "mean",
  "std",
]);

/** The grid's columns, with the headers `labels` gives. */
export function summaryColumns(
  labels: Readonly<Record<SummaryField, string>>,
): readonly SourceColumn[] {
  return SUMMARY_FIELDS.map((field) => ({
    name: field,
    label: labels[field],
    type: NUMERIC_FIELDS.has(field) ? "FLOAT" : "CHAR",
  }));
}

/** One row per summarised column, its cells in {@link SUMMARY_FIELDS}'
 * order. A statistic the helper did not send is `null`. */
export function summaryRows(
  columns: readonly SummaryColumn[],
): readonly (readonly unknown[])[] {
  return columns.map((column) => [
    column.label,
    column.dtype,
    column.count ?? null,
    column.nulls ?? null,
    column.unique ?? null,
    column.min ?? null,
    column.max ?? null,
    column.mean ?? null,
    column.std ?? null,
    column.top ?? null,
    column.error ?? null,
  ]);
}

/** The page `window` asks for, after the filter and the sort. */
export function summaryPage(
  rows: readonly (readonly unknown[])[],
  window: SourceRowWindow,
  sort: readonly SourceSortSpec[],
  filter: string,
): SourceRowsPage {
  const needle = filter.trim().toLowerCase();
  let kept =
    needle === ""
      ? [...rows]
      : rows.filter((row) => String(row[0]).toLowerCase().includes(needle));
  const order = sort
    .map((spec) => ({
      at: SUMMARY_FIELDS.indexOf(spec.key as SummaryField),
      sign: spec.direction === "descending" ? -1 : 1,
    }))
    .filter((each) => each.at !== -1);
  if (order.length > 0) {
    kept = kept
      .map((row, position) => ({ row, position }))
      .sort((a, b) => {
        for (const { at, sign } of order) {
          const left = a.row[at];
          const right = b.row[at];
          // An absent value goes last whichever way the column sorts.
          const absent = Number(isAbsent(left)) - Number(isAbsent(right));
          if (absent !== 0) return absent;
          const compared = compareCells(left, right);
          if (compared !== 0) return compared * sign;
        }
        return a.position - b.position;
      })
      .map((each) => each.row);
  }
  return {
    rows: kept
      .slice(window.start, window.start + window.limit)
      .map((cells) => ({ cells })),
    count: kept.length,
  };
}

/** Orders two cells: numbers by value before text, text by the user's
 * locale, an absent value last. */
export function compareCells(a: unknown, b: unknown): number {
  const absentA = isAbsent(a);
  const absentB = isAbsent(b);
  if (absentA || absentB) return absentA === absentB ? 0 : absentA ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "number") return -1;
  if (typeof b === "number") return 1;
  return String(a).localeCompare(String(b));
}

function isAbsent(value: unknown): boolean {
  return value === null || value === undefined;
}
