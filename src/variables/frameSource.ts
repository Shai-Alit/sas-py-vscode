// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * A pandas DataFrame, Series or NumPy array, opened in the data viewer
 * (14c-ii, ADR-0050). Each call is one inspection in the session that holds
 * the value: `open` reads the columns, and every page of rows is its own
 * small job, sorted and filtered by pandas there (probe P10, Finding
 * 14.15). Nothing is copied to `WORK`.
 *
 * The inspector is looked up afresh on every call, so a page asked for after
 * a later run reads the namespace that run left. If the frame's columns have
 * changed since, the helper answers `changed` rather than misplace values
 * under the old headers.
 *
 * Its calls run one after another. The grid asks for two blocks at once,
 * and a session takes one inspection at a time, so the second would
 * otherwise be refused as busy.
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
import {
  type FrameProblem,
  problemOf,
  toFrameSort,
  toSourceColumns,
  toSourceRows,
} from "./frameModel";
import {
  describeInspectProblem,
  localiseInspectProblem,
  sessionGoneText,
} from "./messages";
import { type VariableInspector } from "./model";

export class FrameTableSource implements TableSource {
  readonly key: string;
  readonly logPrefix = "Variables";
  readonly filterPlaceholder = vscode.l10n.t(
    "Filter rows (pandas query expression, such as x > 5) — press Enter to apply",
  );
  private columns: readonly SourceColumn[] = [];
  private signature = "";
  /** The last call queued; the next waits for it. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    surface: string,
    private readonly path: VariablePath,
    readonly title: string,
    private readonly inspectorFor: () => VariableInspector | undefined,
  ) {
    this.key = `variables\u0000${surface}\u0000${JSON.stringify(path)}`;
  }

  open(
    signal?: AbortSignal,
  ): Promise<TableSourceResult<{ readonly rowCount: number | undefined }>> {
    return this.serial(() => this.openNow(signal));
  }

  private async openNow(
    signal?: AbortSignal,
  ): Promise<TableSourceResult<{ readonly rowCount: number | undefined }>> {
    const inspector = this.inspectorFor();
    if (inspector === undefined) return gone();
    const result = await inspector.inspect(
      { kind: "frame", path: this.path },
      signal,
    );
    if (!result.ok) {
      return {
        ok: false,
        message: localiseBackendProblem(result.problem),
        logDetail: result.reason,
      };
    }
    if (result.value.kind !== "frame") return refused(problemOf(result.value));
    this.columns = toSourceColumns(result.value.columns);
    this.signature = result.value.signature;
    return { ok: true, value: { rowCount: result.value.rowCount } };
  }

  getColumns(): Promise<TableSourceResult<readonly SourceColumn[]>> {
    return Promise.resolve({ ok: true, value: this.columns });
  }

  getRows(
    window: SourceRowWindow,
    sort: readonly SourceSortSpec[],
    filter: string,
    signal?: AbortSignal,
  ): Promise<TableSourceResult<SourceRowsPage>> {
    return this.serial(() => this.getRowsNow(window, sort, filter, signal));
  }

  private async getRowsNow(
    window: SourceRowWindow,
    sort: readonly SourceSortSpec[],
    filter: string,
    signal?: AbortSignal,
  ): Promise<TableSourceResult<SourceRowsPage>> {
    const inspector = this.inspectorFor();
    if (inspector === undefined) return gone();
    const result = await inspector.inspect(
      {
        kind: "rows",
        path: this.path,
        signature: this.signature,
        start: window.start,
        limit: window.limit,
        sort: toFrameSort(sort),
        query: filter,
      },
      signal,
    );
    if (!result.ok) {
      return {
        ok: false,
        message: localiseBackendProblem(result.problem),
        logDetail: result.reason,
      };
    }
    if (result.value.kind !== "rows") return refused(problemOf(result.value));
    return {
      ok: true,
      value: {
        rows: toSourceRows(result.value.rows),
        count: result.value.count,
      },
    };
  }

  /** Runs `task` once every call queued before it has settled. */
  private serial<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Nothing to release: an inspection leaves nothing behind. */
  close(): Promise<void> {
    return Promise.resolve();
  }
}

function refused(problem: FrameProblem): {
  readonly ok: false;
  readonly message: string;
  readonly logDetail: string;
} {
  return {
    ok: false,
    message: localiseInspectProblem(problem),
    logDetail: describeInspectProblem(problem),
  };
}

/** The session that ran it is no longer the one in use: signed out, or
 * another profile chosen. */
function gone(): {
  readonly ok: false;
  readonly message: string;
  readonly logDetail: string;
} {
  return {
    ok: false,
    message: sessionGoneText(),
    logDetail: "no session holds this variable's namespace any more",
  };
}
