// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * The messages between the Variables table's webviews and the host (14c-ii,
 * ADR-0050): the sidebar's, and a container's editor tab. One React bundle,
 * `src/webview/variablesEntry.tsx`, serves both.
 *
 * **Types only, with no imports.** The webview's type space
 * (`tsconfig.webview.json`) reads this file, and anything it imported would
 * be checked there too. `./webviewModel.ts` builds and checks the messages.
 *
 * Same handshake as the data viewer's (`src/data/dataViewerModel.ts`,
 * ADR-0028): the webview says `ready` once its listener is attached, and the
 * host answers with the current {@link ShowMessage}, again on every `ready`,
 * since a hidden webview is reloaded from scratch.
 *
 * Since 14c-iii a row carries what the name filter, the sidebar's hide
 * options and the right-click menu need, so all three work in the webview
 * with no round trip. A right-click puts a {@link VariableMenuContext} on
 * the row (VS Code's `data-vscode-context`), which the menu's commands
 * receive.
 */

/** One row as the grid shows it. `id` names it in an {@link OpenMessage}:
 * the global's name in the sidebar, the child's position in a tab. */
export interface GridRow {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly size: string;
  readonly sizeKey: number;
  readonly value: string;
  readonly tooltip: string;
  /** Whether a double-click opens it. */
  readonly opens: boolean;
  /** What it opens as, for the right-click menu: empty for nothing. */
  readonly opensAs: "children" | "frame" | "";
  /** Its name starts with `_`. */
  readonly isPrivate: boolean;
  /** It is a function or a class. */
  readonly isCallable: boolean;
}

/** The sidebar's hide options, kept by the host across sessions. */
export interface FilterOptions {
  readonly hidePrivate: boolean;
  readonly hideCallables: boolean;
}

/**
 * What a right-click on a row tells the menu (VS Code merges it into the
 * context its `when` clauses and commands see). `variableScope` names the
 * webview, from {@link ShowMessage.scope}; `variableId` the row, as
 * {@link GridRow.id}.
 */
export interface VariableMenuContext {
  readonly webviewSection: "variable";
  readonly variableScope: string;
  readonly variableId: string;
  readonly variableOpens: "children" | "frame" | "";
  readonly variableHasValue: boolean;
}

/** The grid's column headers and other fixed text, localised by the host. */
export interface GridText {
  readonly name: string;
  readonly type: string;
  readonly size: string;
  readonly value: string;
  /** The tooltip of a row that a double-click opens. */
  readonly openHint: string;
  /** The Refresh button's label. */
  readonly refresh: string;
  /** The name filter's placeholder. */
  readonly filter: string;
  /** The sidebar's hide options' labels. */
  readonly hidePrivate: string;
  readonly hideCallables: string;
  /** How many rows show, when a filter hides some: `{0}` shown of `{1}`. */
  readonly shownOf: string;
}

/** Host → webview: everything the webview shows. */
export interface ShowMessage {
  readonly type: "show";
  /** Names this webview to the right-click menu's commands: `sidebar`, or
   * a container tab's own. */
  readonly scope: string;
  readonly text: GridText;
  readonly rows: readonly GridRow[];
  /** A sentence above the grid, or `undefined` for none. */
  readonly note: string | undefined;
  /** Whether {@link note} reports a failure rather than a state. */
  readonly problem: boolean;
  /** A tab's breadcrumb, from the global's name down. Absent in the
   * sidebar. */
  readonly trail?: readonly string[];
  /** Whether a tab offers Refresh: a later run may have changed what it
   * shows. */
  readonly stale?: boolean;
  /** The sidebar's hide options. Absent in a tab, which has none. */
  readonly options?: FilterOptions;
}

export type VariablesHostMessage = ShowMessage;

/** Webview → host. `open` is a double-click on a row; `trail` a click on
 * the breadcrumb's `depth`th label (0 is the global itself); `refresh` the
 * Refresh button; `options` a change to the sidebar's hide options. */
export type VariablesWebviewMessage =
  | { readonly type: "ready" }
  | OpenMessage
  | { readonly type: "trail"; readonly depth: number }
  | { readonly type: "refresh" }
  | { readonly type: "options"; readonly options: FilterOptions };

export interface OpenMessage {
  readonly type: "open";
  readonly id: string;
}
