// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * The Variables view (14c): the Python globals the last run left, for the
 * surface the active editor belongs to.
 *
 * A thin shell. State changes and everything shown are decided in
 * `./model.ts`; this file turns them into a `TreeView` and follows the active
 * editor. A notebook editor selects that notebook's surface; a Python text
 * editor selects Run File's. Anything else (an output panel, a settings
 * page) leaves the view where it was, so clicking away does not empty it.
 */

import * as vscode from "vscode";

import { type VariableEntry } from "../backend/variablesSnapshot";
import {
  ended,
  noteFor,
  rowFor,
  RUN_FILE_SURFACE,
  started,
  type SurfaceState,
  type VariablesSink,
  type ViewNote,
} from "./model";

export const VARIABLES_VIEW_ID = "pythonOnViya.variablesView";

/** The tree provider and the {@link VariablesSink} the run paths report to. */
export class VariablesView
  implements
    vscode.TreeDataProvider<VariableEntry>,
    VariablesSink,
    vscode.Disposable
{
  private readonly changed = new vscode.EventEmitter<undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly surfaces = new Map<string, SurfaceState>();
  private surface: string = RUN_FILE_SURFACE;
  private view: vscode.TreeView<VariableEntry> | undefined;

  attach(view: vscode.TreeView<VariableEntry>): void {
    this.view = view;
    this.render();
  }

  runStarted(surface: string): void {
    this.surfaces.set(surface, started(this.surfaces.get(surface)));
    if (surface === this.surface) this.render();
  }

  runEnded(
    surface: string,
    snapshot: Parameters<VariablesSink["runEnded"]>[1],
  ): void {
    this.surfaces.set(surface, ended(this.surfaces.get(surface), snapshot));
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
    if (surface === this.surface) this.render();
  }

  forgetAll(): void {
    this.surfaces.clear();
    this.render();
  }

  getTreeItem(entry: VariableEntry): vscode.TreeItem {
    const row = rowFor(entry);
    const item = new vscode.TreeItem(row.label);
    item.description = row.description;
    item.tooltip = row.tooltip;
    // Rows have no children yet: expanding one is a later slice's job.
    item.collapsibleState = vscode.TreeItemCollapsibleState.None;
    item.id = `${this.surface}\u0000${entry.name}`;
    return item;
  }

  getChildren(entry?: VariableEntry): VariableEntry[] {
    if (entry !== undefined) return [];
    return [...(this.surfaces.get(this.surface)?.snapshot?.variables ?? [])];
  }

  dispose(): void {
    this.changed.dispose();
  }

  private render(): void {
    if (this.view !== undefined) {
      const message = messageFor(noteFor(this.surfaces.get(this.surface)));
      // `message` takes `undefined` to clear itself, but its declared type
      // is `string`; an empty string clears it the same way.
      this.view.message = message ?? "";
      this.view.description =
        this.surface === RUN_FILE_SURFACE
          ? vscode.l10n.t("Run File")
          : notebookLabel(this.surface);
    }
    this.changed.fire(undefined);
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

function notebookLabel(surface: string): string {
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

/** Registers the Variables view and returns the sink the run paths report
 * to. Every disposable goes on `context.subscriptions`. */
export function registerVariablesView(
  context: vscode.ExtensionContext,
): VariablesSink {
  const provider = new VariablesView();
  const view = vscode.window.createTreeView(VARIABLES_VIEW_ID, {
    treeDataProvider: provider,
  });
  provider.attach(view);
  const follow = (): void => {
    provider.show(
      activeSurface(
        vscode.window.activeNotebookEditor,
        vscode.window.activeTextEditor,
      ),
    );
  };
  follow();
  context.subscriptions.push(
    provider,
    view,
    vscode.window.onDidChangeActiveNotebookEditor(follow),
    vscode.window.onDidChangeActiveTextEditor(follow),
    vscode.workspace.onDidCloseNotebookDocument((notebook) => {
      provider.forget(notebook.uri.toString());
    }),
  );
  return provider;
}
