// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * The Variables table's browser bootstrap (14c-ii, ADR-0050): the sidebar's
 * webview view and a container's tab both load it. It shows whatever the
 * host's last `show` message holds (`src/variables/webviewMessages.ts`) and
 * sends back a double-click, a breadcrumb click or Refresh.
 *
 * The ag-grid usage follows `dataViewerEntry.tsx` (ADR-0028): the same
 * modules, the legacy theme and its two stylesheets, and the same check of
 * every message's origin. Unlike the data viewer, every row is already
 * here, so the grid uses the client-side row model and sorts locally; Size
 * sorts by bytes or item count rather than by its text.
 *
 * **This file imports only types from `webviewMessages.ts`, never a
 * runtime value**, as `dataViewerEntry.tsx` does for its model.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";

import {
  AllCommunityModule,
  ModuleRegistry,
  type CellKeyDownEvent,
  type ColDef,
  type GetRowIdParams,
  type RowDoubleClickedEvent,
} from "ag-grid-community";
import { AgGridReact } from "ag-grid-react";

import "ag-grid-community/styles/ag-grid.css";
import "ag-grid-community/styles/ag-theme-alpine.css";

import type {
  GridRow,
  GridText,
  ShowMessage,
  VariablesWebviewMessage,
} from "../variables/webviewMessages";

declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
};

ModuleRegistry.registerModules([AllCommunityModule]);

const vscode = acquireVsCodeApi();

function send(message: VariablesWebviewMessage): void {
  vscode.postMessage(message);
}

/** The origins VS Code's own webview host posts from — see
 * `dataViewerEntry.tsx` for why a looser check is wrong. */
function isTrustedOrigin(origin: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "vscode-webview:" ||
    (parsed.protocol === "https:" &&
      parsed.hostname.endsWith(".vscode-webview.net"))
  );
}

function columnDefs(text: GridText): ColDef<GridRow>[] {
  return [
    {
      field: "name",
      headerName: text.name,
      sortable: true,
      // `initialSort`, not `sort`: a later `show` must not undo a sort the
      // user chose.
      initialSort: "asc",
      tooltipValueGetter: (params) =>
        params.data?.opens === true
          ? `${params.data.tooltip}\n\n${text.openHint}`
          : params.data?.tooltip,
      cellClass: (params) =>
        params.data?.opens === true
          ? "python-on-viya-variables-opens"
          : undefined,
    },
    { field: "type", headerName: text.type, sortable: true },
    {
      field: "size",
      headerName: text.size,
      sortable: true,
      comparator: (_a, _b, nodeA, nodeB) =>
        (nodeA.data?.sizeKey ?? 0) - (nodeB.data?.sizeKey ?? 0),
    },
    {
      field: "value",
      headerName: text.value,
      sortable: true,
      flex: 1,
      tooltipField: "value",
    },
  ];
}

function open(row: GridRow | undefined): void {
  if (row?.opens === true) send({ type: "open", id: row.id });
}

function Trail(props: { readonly trail: readonly string[] }) {
  const { trail } = props;
  return (
    <nav className="python-on-viya-variables-trail" aria-label="breadcrumb">
      {trail.map((label, depth) => (
        <span key={depth}>
          {depth > 0 && <span aria-hidden="true">› </span>}
          {depth < trail.length - 1 ? (
            <button
              type="button"
              onClick={() => {
                send({ type: "trail", depth });
              }}
            >
              {label}
            </button>
          ) : (
            <span aria-current="location">{label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

function VariablesApp() {
  const [shown, setShown] = useState<ShowMessage | undefined>(undefined);

  useEffect(() => {
    const listener = (event: MessageEvent<unknown>) => {
      if (!isTrustedOrigin(event.origin)) return;
      const message = event.data as ShowMessage | null | undefined;
      if (
        message === undefined ||
        message === null ||
        typeof message !== "object" ||
        message.type !== "show"
      ) {
        return;
      }
      setShown(message);
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, []);

  // Sent once the listener is attached; the host replays its last `show`.
  useEffect(() => {
    send({ type: "ready" });
  }, []);

  const onRowDoubleClicked = useCallback(
    (event: RowDoubleClickedEvent<GridRow>) => {
      open(event.data);
    },
    [],
  );
  const onCellKeyDown = useCallback((event: CellKeyDownEvent<GridRow>) => {
    const key = (event.event as KeyboardEvent | null | undefined)?.key;
    if (key === "Enter") open(event.data);
  }, []);
  const getRowId = useCallback(
    (params: GetRowIdParams<GridRow>) => params.data.id,
    [],
  );

  // Rebuilt only when the text changes, so new rows keep the user's sort.
  const textKey = shown === undefined ? "" : JSON.stringify(shown.text);
  const columns = useMemo(
    () => (shown === undefined ? [] : columnDefs(shown.text)),
    [textKey],
  );

  if (shown === undefined) return null;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      {shown.trail !== undefined && <Trail trail={shown.trail} />}
      {(shown.note !== undefined || shown.stale === true) && (
        <div
          className={
            shown.problem
              ? "python-on-viya-variables-problem"
              : "python-on-viya-variables-note"
          }
          role={shown.problem ? "alert" : "status"}
          style={{ flex: "0 0 auto" }}
        >
          {shown.note}{" "}
          {shown.stale === true && (
            <button
              type="button"
              className="python-on-viya-variables-refresh"
              onClick={() => {
                send({ type: "refresh" });
              }}
            >
              {shown.text.refresh}
            </button>
          )}
        </div>
      )}
      <div style={{ flex: "1 1 auto", minHeight: 0 }}>
        <AgGridReact<GridRow>
          className="ag-theme-alpine"
          theme="legacy"
          columnDefs={columns}
          rowData={[...shown.rows]}
          getRowId={getRowId}
          onRowDoubleClicked={onRowDoubleClicked}
          onCellKeyDown={onCellKeyDown}
          rowSelection={{ mode: "singleRow", checkboxes: false }}
          tooltipShowDelay={500}
          suppressDragLeaveHidesColumns
        />
      </div>
    </div>
  );
}

const root = document.getElementById("root");
if (root !== null) {
  createRoot(root).render(<VariablesApp />);
}
