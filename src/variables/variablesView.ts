// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * The Variables view: the Python globals the last run left, for the surface
 * the active editor belongs to, as a sortable table (14c; a webview since
 * 14c-ii, ADR-0050). A double-click opens a variable: a container in a tab of
 * its own (`./containerPanel.ts`), a frame in the data viewer
 * (`./frameSource.ts`).
 *
 * A thin shell. State changes and everything shown are decided in
 * `./model.ts` and `./webviewModel.ts`; this file turns them into messages
 * for the webview and follows the active editor. A notebook editor selects
 * that notebook's surface; a Python text editor selects Run File's. Anything
 * else (an output panel, a settings page) leaves the view where it was, so
 * clicking away does not empty it.
 *
 * Not a `TreeView`: a tree row has no columns, and VS Code gives a tree item
 * no double-click (microsoft/vscode#27823).
 */

import * as vscode from "vscode";

import { type VariableEntry, type VariablePath } from "../backend/backend";
import { ContainerPanels, type ContainerWebviewPanel } from "./containerPanel";
import { FrameTableSource } from "./frameSource";
import { gridText } from "./messages";
import { SummaryTableSource } from "./summarySource";
import {
  ended,
  noteFor,
  openKind,
  RUN_FILE_SURFACE,
  sharing,
  started,
  type SurfaceState,
  type VariableInspector,
  type VariablesSink,
  type ViewNote,
} from "./model";
import { variablesHtml, type VariablesWebviewPort } from "./webviewHtml";
import {
  DEFAULT_FILTER_OPTIONS,
  type FilterOptions,
  globalRows,
  type ShowMessage,
  SIDEBAR_SCOPE,
  toFilterOptions,
  toMenuTarget,
  toWebviewMessage,
} from "./webviewModel";
import { type DataViewerPanelManager } from "../data/dataViewerPanel";

export const VARIABLES_VIEW_ID = "pythonOnViya.variablesView";

/** The right-click menu's commands (14c-iii). */
export const COPY_NAME_COMMAND = "pythonOnViya.variables.copyName";
export const COPY_VALUE_COMMAND = "pythonOnViya.variables.copyValue";
export const SHOW_SUMMARY_COMMAND = "pythonOnViya.variables.showSummary";

/** Where the sidebar's hide options are kept, in global state. */
const OPTIONS_KEY = "pythonOnViya.variables.filterOptions";

/** Where the sidebar's hide options are kept: `context.globalState`, or a
 * stand-in in a test. */
export interface FilterOptionsStore {
  get(key: string): unknown;
  update(key: string, value: unknown): Thenable<void>;
}

/** The parts of a `vscode.WebviewView` the view uses, so a test can stand
 * in for one: the real view id is registered by the extension under test. */
export interface VariablesWebviewView {
  readonly webview: VariablesWebviewPort & {
    options: vscode.WebviewOptions;
    html: string;
    postMessage(message: unknown): Thenable<boolean>;
    onDidReceiveMessage(
      listener: (message: unknown) => void,
    ): vscode.Disposable;
  };
  description?: string | undefined;
  onDidDispose(listener: () => void): vscode.Disposable;
}

/** The webview view provider and the {@link VariablesSink} the run paths
 * report to. */
export class VariablesView
  implements vscode.WebviewViewProvider, VariablesSink, vscode.Disposable
{
  private readonly surfaces = new Map<string, SurfaceState>();
  private surface: string = RUN_FILE_SURFACE;
  private view: VariablesWebviewView | undefined;
  private ready = false;
  private viewSubscriptions: vscode.Disposable[] = [];
  private readonly namespaceChanged = new vscode.EventEmitter<
    string | undefined
  >();
  /** Fires a surface whose namespace may have changed, or `undefined` for
   * every surface's: a run ended, or the view forgot it. */
  readonly onDidChangeNamespace = this.namespaceChanged.event;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly onOpen: (surface: string, entry: VariableEntry) => void,
    private readonly store?: FilterOptionsStore,
  ) {}

  /** The sidebar's hide options, as last chosen. */
  options(): FilterOptions {
    return (
      toFilterOptions(this.store?.get(OPTIONS_KEY)) ?? DEFAULT_FILTER_OPTIONS
    );
  }

  /** The surface shown now. */
  get shownSurface(): string {
    return this.surface;
  }

  /** The global `name` in the surface shown now, if it is listed. */
  entryNamed(name: string): VariableEntry | undefined {
    return this.surfaces
      .get(this.surface)
      ?.snapshot?.variables.find((each) => each.name === name);
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.attach(view);
  }

  attach(view: VariablesWebviewView): void {
    for (const subscription of this.viewSubscriptions) subscription.dispose();
    this.view = view;
    this.ready = false;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.extensionUri, "dist", "webview"),
      ],
    };
    view.webview.html = variablesHtml(
      view.webview,
      this.extensionUri,
      "sidebar",
    );
    this.viewSubscriptions = [
      view.webview.onDidReceiveMessage((message) => {
        this.receive(message);
      }),
      view.onDidDispose(() => {
        if (this.view === view) {
          this.view = undefined;
          this.ready = false;
        }
      }),
    ];
    this.render();
  }

  /** The backend of `surface`'s last run, if one has ended. */
  inspectorFor(surface: string): VariableInspector | undefined {
    return this.surfaces.get(surface)?.inspector;
  }

  runStarted(surface: string): void {
    this.surfaces.set(surface, started(this.surfaces.get(surface)));
    if (surface === this.surface) this.render();
  }

  runEnded(
    surface: string,
    snapshot: Parameters<VariablesSink["runEnded"]>[1],
    inspector?: VariableInspector,
  ): void {
    const state = ended(this.surfaces.get(surface), snapshot, inspector);
    this.surfaces.set(surface, state);
    this.namespaceChanged.fire(surface);
    // Notebooks on one profile share a backend (ADR-0035): the run changed
    // their namespace too.
    const latest = state.inspector;
    if (latest !== undefined) {
      for (const [other, each] of [...this.surfaces]) {
        const shared = sharing(each, latest);
        if (shared === undefined) continue;
        this.surfaces.set(other, shared);
        this.namespaceChanged.fire(other);
      }
    }
    if (surface === this.surface) this.render();
  }

  /** Shows `surface`, or keeps the current one when `undefined`. */
  show(surface: string | undefined): void {
    if (surface === undefined || surface === this.surface) return;
    this.surface = surface;
    this.render();
  }

  /** A closed notebook's state is dropped: its session's namespace is not
   * reachable from the view again. */
  forget(surface: string): void {
    this.surfaces.delete(surface);
    this.namespaceChanged.fire(surface);
    if (surface === this.surface) this.render();
  }

  forgetAll(): void {
    this.surfaces.clear();
    this.namespaceChanged.fire(undefined);
    this.render();
  }

  /** What the webview is sent for the surface shown now. */
  message(): ShowMessage {
    const state = this.surfaces.get(this.surface);
    const note = noteFor(state);
    return {
      type: "show",
      scope: SIDEBAR_SCOPE,
      text: gridText(),
      rows: globalRows(state?.snapshot?.variables ?? []),
      note: messageFor(note),
      problem: note.kind === "stale" || note.kind === "unread",
      options: this.options(),
    };
  }

  /** The view's title suffix: Run File, or the notebook's file name. */
  description(): string {
    return this.surface === RUN_FILE_SURFACE
      ? vscode.l10n.t("Run File")
      : notebookLabel(this.surface);
  }

  dispose(): void {
    for (const subscription of this.viewSubscriptions) subscription.dispose();
    this.viewSubscriptions = [];
    this.namespaceChanged.dispose();
  }

  private receive(raw: unknown): void {
    const message = toWebviewMessage(raw);
    if (message === undefined) return;
    if (message.type === "ready") {
      this.ready = true;
      this.render();
      return;
    }
    if (message.type === "options") {
      void this.store?.update(OPTIONS_KEY, message.options);
      this.render();
      return;
    }
    if (message.type !== "open") return;
    const entry = this.entryNamed(message.id);
    if (entry !== undefined && openKind(entry) !== undefined) {
      this.onOpen(this.surface, entry);
    }
  }

  private render(): void {
    const view = this.view;
    if (view === undefined) return;
    view.description = this.description();
    if (this.ready) void view.webview.postMessage(this.message());
  }
}

function messageFor(note: ViewNote): string | undefined {
  switch (note.kind) {
    case "none":
      return undefined;
    case "empty":
      return vscode.l10n.t(
        "Run a Python file or notebook cell on SAS Viya to see the variables it leaves.",
      );
    case "no-names":
      return vscode.l10n.t("The last run left no variables.");
    case "running":
      return note.hasSnapshot
        ? vscode.l10n.t("Running… showing the variables from the previous run.")
        : vscode.l10n.t("Running…");
    case "stale":
      return vscode.l10n.t(
        "The last run's variables could not be read, so these are from an earlier run.",
      );
    case "unread":
      return vscode.l10n.t("The last run's variables could not be read.");
    case "omitted":
      return note.count === 1
        ? vscode.l10n.t(
            "1 more variable is not shown: the list is limited in size.",
          )
        : vscode.l10n.t(
            "{0} more variables are not shown: the list is limited in size.",
            note.count,
          );
  }
}

/** A notebook surface's file name. A surface key is the notebook's URI as
 * `Uri.toString()` wrote it, but `Uri.parse` can still throw on a malformed
 * one; the raw key then stands in for the name rather than failing the
 * view's whole render over a title. */
export function notebookLabel(surface: string): string {
  try {
    const path = vscode.Uri.parse(surface).path;
    const name = path.slice(path.lastIndexOf("/") + 1);
    return name === "" ? surface : name;
  } catch {
    return surface;
  }
}

/** The surface the active editor belongs to, or `undefined` if it belongs to
 * none. */
export function activeSurface(
  notebookEditor: vscode.NotebookEditor | undefined,
  textEditor: vscode.TextEditor | undefined,
): string | undefined {
  if (notebookEditor !== undefined) {
    return notebookEditor.notebook.uri.toString();
  }
  if (textEditor?.document.languageId === "python") {
    // A notebook cell's own text editor is a Python editor too; its
    // notebook editor is the active one, handled above.
    return textEditor.document.uri.scheme === "vscode-notebook-cell"
      ? undefined
      : RUN_FILE_SURFACE;
  }
  return undefined;
}

/** What {@link registerVariablesView} needs besides the context. */
export interface VariablesViewDeps {
  readonly dataViewerPanels: DataViewerPanelManager;
  readonly log: vscode.LogOutputChannel;
  /** Where the sidebar's hide options are kept; `context.globalState`
   * when absent. */
  readonly filterOptions?: FilterOptionsStore | undefined;
  /** Stands in for the container tabs' panels, in a test. */
  readonly createContainerPanel?:
    ((title: string) => ContainerWebviewPanel) | undefined;
}

/** Opens what a double-click asked for, unless the surface's session is
 * busy: then it says so, and opens nothing. */
export function variableOpener(
  view: Pick<VariablesView, "inspectorFor">,
  containers: Pick<ContainerPanels, "open">,
  openFrame: (surface: string, path: VariablePath, title: string) => void,
): (surface: string, entry: VariableEntry) => void {
  return (surface, entry) => {
    if (view.inspectorFor(surface)?.busy === true) {
      void vscode.window.showInformationMessage(
        vscode.l10n.t(
          "A run is in progress. Open {0} again when it has finished.",
          entry.name,
        ),
      );
      return;
    }
    const path: VariablePath = { name: entry.name, steps: [] };
    switch (openKind(entry)) {
      case "children":
        void containers.open(surface, path);
        return;
      case "frame":
        openFrame(surface, path, entry.name);
        return;
      case undefined:
        return;
    }
  };
}

/** Registers the Variables view and returns the sink the run paths report
 * to. Every disposable goes on `context.subscriptions`. */
export function registerVariablesView(
  context: vscode.ExtensionContext,
  deps: VariablesViewDeps,
): VariablesSink {
  // The view needs its opener and the opener needs the view; a double-click
  // reaches this callback only after registration has finished.
  const view = new VariablesView(
    context.extensionUri,
    (surface, entry) => {
      opener(surface, entry);
    },
    deps.filterOptions ?? context.globalState,
  );
  const openFrame = (
    surface: string,
    path: VariablePath,
    title: string,
  ): void => {
    void deps.dataViewerPanels.open(
      new FrameTableSource(surface, path, title, () =>
        view.inspectorFor(surface),
      ),
    );
  };
  const containers = new ContainerPanels(context.extensionUri, {
    inspectorFor: (surface) => view.inspectorFor(surface),
    openFrame,
    createPanel: deps.createContainerPanel,
    log: deps.log,
  });
  const opener = variableOpener(view, containers, openFrame);
  const rowFor = menuRows(view, containers);

  const follow = (): void => {
    view.show(
      activeSurface(
        vscode.window.activeNotebookEditor,
        vscode.window.activeTextEditor,
      ),
    );
  };
  follow();
  context.subscriptions.push(
    view,
    containers,
    vscode.window.registerWebviewViewProvider(VARIABLES_VIEW_ID, view),
    view.onDidChangeNamespace((surface) => {
      containers.markStale(surface);
    }),
    vscode.window.onDidChangeActiveNotebookEditor(follow),
    vscode.window.onDidChangeActiveTextEditor(follow),
    vscode.workspace.onDidCloseNotebookDocument((notebook) => {
      view.forget(notebook.uri.toString());
    }),
    vscode.commands.registerCommand(COPY_NAME_COMMAND, (context: unknown) => {
      const row = rowFor(context);
      if (row !== undefined) {
        void vscode.env.clipboard.writeText(row.entry.name);
      }
    }),
    vscode.commands.registerCommand(COPY_VALUE_COMMAND, (context: unknown) => {
      const value = rowFor(context)?.entry.value;
      if (value !== undefined) void vscode.env.clipboard.writeText(value);
    }),
    vscode.commands.registerCommand(
      SHOW_SUMMARY_COMMAND,
      (context: unknown) => {
        const row = rowFor(context);
        if (row === undefined || openKind(row.entry) !== "frame") return;
        if (!row.current) {
          void vscode.window.showInformationMessage(
            vscode.l10n.t(
              "This listing is out of date. Refresh it, then try again.",
            ),
          );
          return;
        }
        if (view.inspectorFor(row.surface)?.busy === true) {
          void vscode.window.showInformationMessage(
            vscode.l10n.t(
              "A run is in progress. Open {0} again when it has finished.",
              row.entry.name,
            ),
          );
          return;
        }
        void deps.dataViewerPanels.open(
          new SummaryTableSource(row.surface, row.path, row.title, () =>
            view.inspectorFor(row.surface),
          ),
        );
      },
    ),
  );
  return view;
}

/** A row the right-click menu acts on: where its value sits, and the title
 * a view of it gets. */
export interface MenuRow {
  readonly surface: string;
  readonly path: VariablePath;
  readonly entry: VariableEntry;
  readonly title: string;
  /** Positions from the listing still lead to the value. */
  readonly current: boolean;
}

/** Finds the row a menu command's context names, in the sidebar or in a
 * container tab, or `undefined` if it names none still shown. */
export function menuRows(
  view: Pick<VariablesView, "shownSurface" | "entryNamed">,
  containers: Pick<ContainerPanels, "rowAt">,
): (context: unknown) => MenuRow | undefined {
  return (context) => {
    const target = toMenuTarget(context);
    if (target === undefined) return undefined;
    if (target.scope === SIDEBAR_SCOPE) {
      const entry = view.entryNamed(target.id);
      return entry === undefined
        ? undefined
        : {
            surface: view.shownSurface,
            path: { name: entry.name, steps: [] },
            entry,
            title: entry.name,
            current: true,
          };
    }
    const row = containers.rowAt(target.scope, target.id);
    return row === undefined
      ? undefined
      : {
          surface: row.surface,
          path: row.path,
          entry: row.entry,
          title: row.title,
          current: row.current,
        };
  };
}
