// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * How a frame the inspect helper describes (14c-ii) maps onto the data
 * viewer's `TableSource` vocabulary (`src/data/tableSource.ts`), kept free
 * of `vscode` so the unit tier covers it. `./frameSource.ts` is the shell.
 */

import {
  type FrameColumn,
  type FrameSort,
  type InspectResult,
} from "../backend/backend";
import {
  type SourceColumn,
  type SourceRow,
  type SourceSortSpec,
} from "../data/tableSource";

/** The `type` the data viewer right-aligns (`dataViewerEntry.tsx`). */
const NUMERIC_TYPE = "FLOAT";
const TEXT_TYPE = "CHAR";

/** A frame's columns as the grid's: the field id as `name`, the label with
 * its dtype as `label`. An index level with no name reads as its dtype
 * alone. */
export function toSourceColumns(
  columns: readonly FrameColumn[],
): readonly SourceColumn[] {
  return columns.map((column) => ({
    name: column.field,
    label:
      column.label === ""
        ? `(${column.dtype})`
        : `${column.label} (${column.dtype})`,
    type: column.numeric ? NUMERIC_TYPE : TEXT_TYPE,
  }));
}

/** The grid's sort, in the helper's terms. A field is passed through: the
 * helper refuses one it does not know as `changed`. */
export function toFrameSort(
  sort: readonly SourceSortSpec[],
): readonly FrameSort[] {
  return sort.map((spec) => ({
    field: spec.key,
    descending: spec.direction === "descending",
  }));
}

/** A page's rows as the grid's. */
export function toSourceRows(
  rows: readonly (readonly unknown[])[],
): readonly SourceRow[] {
  return rows.map((cells) => ({ cells }));
}

/** What went wrong, for the shell to put into words: an answer about the
 * value (`InspectFailure`'s reasons), or an answer of the wrong kind. */
export type FrameProblem =
  | Extract<InspectResult, { kind: "error" }>
  | { readonly kind: "unexpected"; readonly answered: string };

/** The problem to report for a result that is not the kind asked for. */
export function problemOf(result: InspectResult): FrameProblem {
  return result.kind === "error"
    ? result
    : { kind: "unexpected", answered: result.kind };
}
