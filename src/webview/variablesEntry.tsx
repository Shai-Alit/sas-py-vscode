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
 * Since 14c-iii the name filter and the sidebar's hide options run here, as
 * an ag-grid external filter over the rows already held; a change to a hide
 * option is also sent to the host, which keeps it. A right-click puts the
 * row's `VariableMenuContext` on its element as `data-vscode-context`, so
 * VS Code's `webview/context` menu shows the commands that fit it.
 *
 * **This file imports only types from `webviewMessages.ts`, never a
 * runtime value**, as `dataViewerEntry.tsx` does for its model.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import {
  AllCommunityModule,
  ModuleRegistry,
  type CellKeyDownEvent,
  type ColDef,
  type GetRowIdParams,
  type IRowNode,
  type RowDoubleClickedEvent,
} from "ag-grid-community";
import { AgGridReact } from "ag-grid-react";

import "ag-grid-community/styles/ag-grid.css";
import "ag-grid-community/styles/ag-theme-alpine.css";

import type {
  FilterOptions,
  GridRow,
  GridText,
  ShowMessage,
  VariableMenuContext,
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

/** What the grid's external filter keeps. */
interface RowFilter {
  readonly needle: string;
  readonly options: FilterOptions | undefined;
}

function keeps(filter: RowFilter, row: GridRow | undefined): boolean {
  if (row === undefined) return false;
  if (filter.options?.hidePrivate === true && row.isPrivate) return false;
  if (filter.options?.hideCallables === true && row.isCallable) return false;
  return filter.needle === "" || row.name.toLowerCase().includes(filter.needle);
}

function isFiltering(filter: RowFilter): boolean {
  return (
    filter.needle !== "" ||
    filter.options?.hidePrivate === true ||
    filter.options?.hideCallables === true
  );
}

/** Puts the right-clicked row's menu context on its element, before VS Code
 * reads it from there. */
function markMenuTarget(
  target: EventTarget | null,
  scope: string,
  rows: readonly GridRow[],
): void {
  if (!(target instanceof Element)) return;
  const element = target.closest("[row-id]");
  const id = element?.getAttribute("row-id");
  const row = rows.find((each) => each.id === id);
  if (element === null || row === undefined) return;
  const context: VariableMenuContext = {
    webviewSection: "variable",
    variableScope: scope,
    variableId: row.id,
    variableOpens: row.opensAs,
    variableHasValue: row.value !== "",
  };
  element.setAttribute("data-vscode-context", JSON.stringify(context));
}

function Toolbar(props: {
  readonly text: GridText;
  readonly needle: string;
  readonly onNeedle: (needle: string) => void;
  readonly options: FilterOptions | undefined;
  readonly shown: number;
  readonly total: number;
  readonly filtering: boolean;
}) {
  const { text, needle, onNeedle, options, shown, total, filtering } = props;
  const toggle = (change: Partial<FilterOptions>) => {
    if (options !== undefined) {
      send({ type: "options", options: { ...options, ...change } });
    }
  };
  return (
    <div className="python-on-viya-variables-toolbar">
      <input
        type="search"
        placeholder={text.filter}
        aria-label={text.filter}
        value={needle}
        onChange={(event) => {
          onNeedle(event.target.value);
        }}
      />
      {options !== undefined && (
        <>
          <label>
            <input
              type="checkbox"
              checked={options.hidePrivate}
              onChange={(event) => {
                toggle({ hidePrivate: event.target.checked });
              }}
            />
            {text.hidePrivate}
          </label>
          <label>
            <input
              type="checkbox"
              checked={options.hideCallables}
              onChange={(event) => {
                toggle({ hideCallables: event.target.checked });
              }}
            />
            {text.hideCallables}
          </label>
        </>
      )}
      {filtering && (
        <span className="python-on-viya-variables-count" role="status">
          {text.shownOf
            .replace("{0}", String(shown))
            .replace("{1}", String(total))}
        </span>
      )}
    </div>
  );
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
  const [needle, setNeedle] = useState("");
  const [displayed, setDisplayed] = useState(0);
  const grid = useRef<AgGridReact<GridRow>>(null);
  // The grid's filter callbacks are created once, so they read the current
  // filter through a ref.
  const filter = useRef<RowFilter>({ needle: "", options: undefined });
  filter.current = {
    needle: needle.trim().toLowerCase(),
    options: shown?.options,
  };
  const optionsKey = JSON.stringify(shown?.options ?? null);
  useEffect(() => {
    grid.current?.api?.onFilterChanged();
  }, [needle, optionsKey]);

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
  const isExternalFilterPresent = useCallback(
    () => isFiltering(filter.current),
    [],
  );
  const doesExternalFilterPass = useCallback(
    (node: IRowNode<GridRow>) => keeps(filter.current, node.data),
    [],
  );
  const onModelUpdated = useCallback(() => {
    setDisplayed(grid.current?.api?.getDisplayedRowCount() ?? 0);
  }, []);

  // Rebuilt only when the text changes, so new rows keep the user's sort.
  const textKey = shown === undefined ? "" : JSON.stringify(shown.text);
  const columns = useMemo(
    () => (shown === undefined ? [] : columnDefs(shown.text)),
    [textKey],
  );

  if (shown === undefined) return null;

  return (
    <div
      style={{ display: "flex", flexDirection: "column", height: "100%" }}
      data-vscode-context={JSON.stringify({
        preventDefaultContextMenuItems: true,
      })}
      onContextMenuCapture={(event) => {
        markMenuTarget(event.target, shown.scope, shown.rows);
      }}
    >
      {shown.trail !== undefined && <Trail trail={shown.trail} />}
      <Toolbar
        text={shown.text}
        needle={needle}
        onNeedle={setNeedle}
        options={shown.options}
        shown={displayed}
        total={shown.rows.length}
        filtering={isFiltering(filter.current)}
      />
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
          ref={grid}
          className="ag-theme-alpine"
          theme="legacy"
          columnDefs={columns}
          rowData={[...shown.rows]}
          getRowId={getRowId}
          isExternalFilterPresent={isExternalFilterPresent}
          doesExternalFilterPass={doesExternalFilterPass}
          onModelUpdated={onModelUpdated}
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
