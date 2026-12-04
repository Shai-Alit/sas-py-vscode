// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * A frame's column summary, opened in the data viewer (14c-iii): one row
 * per column, with its count of values and of nulls and, where pandas can
 * work them out without calling user code, its distinct values, extremes,
 * mean, standard deviation and most frequent value (`VALUE_SOURCE`'s
 * `summary` in `../backend/helperProtocol.ts`).
 *
 * `open` is one inspection in the session that holds the frame, through
 * the surface's `CachingInspector`, so reopening it before the next run
 * costs nothing. Sorting and filtering happen here, on the rows already
 * held (`./summaryModel.ts`).
 */

import * as vscode from "vscode";

import { type VariablePath } from "../backend/backend";
import { localiseBackendProblem } from "../backend/messages";
import {
  type SourceColumn,
  type SourceRowsPage,
  type SourceRowWindow,
  type SourceSortSpec,
  type TableSource,
  type TableSourceResult,
} from "../data/tableSource";
import { problemOf } from "./frameModel";
import {
  describeInspectProblem,
  localiseInspectProblem,
  sessionGoneText,
} from "./messages";
import { type VariableInspector } from "./model";
import {
  summaryColumns,
  summaryPage,
  summaryRows,
  type SummaryField,
} from "./summaryModel";

export class SummaryTableSource implements TableSource {
  readonly key: string;
  readonly logPrefix = "Variables";
  readonly title: string;
  readonly filterPlaceholder = vscode.l10n.t(
    "Filter columns by name — press Enter to apply",
  );
  private rows: readonly (readonly unknown[])[] = [];

  constructor(
    surface: string,
    private readonly path: VariablePath,
    title: string,
    private readonly inspectorFor: () => VariableInspector | undefined,
  ) {
    this.key = `variables-summary\u0000${surface}\u0000${JSON.stringify(path)}`;
    this.title = vscode.l10n.t("{0} (column summary)", title);
  }

  async open(
    signal?: AbortSignal,
  ): Promise<TableSourceResult<{ readonly rowCount: number | undefined }>> {
    const inspector = this.inspectorFor();
    if (inspector === undefined) {
      return {
        ok: false,
        message: sessionGoneText(),
        logDetail: "no session holds this variable's namespace any more",
      };
    }
    const result = await inspector.inspect(
      { kind: "summary", path: this.path },
      signal,
    );
    if (!result.ok) {
      return {
        ok: false,
        message: localiseBackendProblem(result.problem),
        logDetail: result.reason,
      };
    }
    if (result.value.kind !== "summary") {
      const problem = problemOf(result.value);
      return {
        ok: false,
        message: localiseInspectProblem(problem),
        logDetail: describeInspectProblem(problem),
      };
    }
    this.rows = summaryRows(result.value.columns);
    return { ok: true, value: { rowCount: this.rows.length } };
  }

  getColumns(): Promise<TableSourceResult<readonly SourceColumn[]>> {
    return Promise.resolve({ ok: true, value: summaryColumns(headers()) });
  }

  getRows(
    window: SourceRowWindow,
    sort: readonly SourceSortSpec[],
    filter: string,
  ): Promise<TableSourceResult<SourceRowsPage>> {
    return Promise.resolve({
      ok: true,
      value: summaryPage(this.rows, window, sort, filter),
    });
  }

  /** Nothing to release: the summary is held here, not on the server. */
  close(): Promise<void> {
    return Promise.resolve();
  }
}

function headers(): Readonly<Record<SummaryField, string>> {
  return {
    column: vscode.l10n.t("Column"),
    dtype: vscode.l10n.t("dtype"),
    count: vscode.l10n.t("Non-null"),
    nulls: vscode.l10n.t("Null"),
    unique: vscode.l10n.t("Distinct"),
    min: vscode.l10n.t("Min"),
    max: vscode.l10n.t("Max"),
    mean: vscode.l10n.t("Mean"),
    std: vscode.l10n.t("Std"),
    top: vscode.l10n.t("Most frequent"),
    note: vscode.l10n.t("Note"),
  };
}
