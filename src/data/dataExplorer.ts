// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Wires the "SAS Libraries" view into the window: the tree data provider, the
 * activity-bar view (a second view inside the container 6a-ii created — the
 * phase file's own coordination note), the refresh command, and the events
 * the tree refreshes on.
 *
 * This file is a registrar, mirroring `src/content/contentExplorer.ts`;
 * its one decision, which session to read (14d), is `./libraryFollow.ts`'s. Building a `LibraryAdapter` is cheap
 * enough (ADR-0027: it holds nothing but a profile id and a reference to
 * `sessions`) that there is no `DataSession`-equivalent cache the way
 * `ContentSession` caches an HTTP client per endpoint — a fresh adapter is
 * constructed on every `currentAdapter()` call, keyed off whichever profile
 * is active *right now*.
 *
 * ## Genuinely session-bound, unlike SAS Content
 *
 * Browsing SAS Content needs only an endpoint and a token. Browsing libraries
 * needs the active profile's actual compute session — ADR-0027 — so this
 * registrar also takes `sessions` (structurally, `ComputeSessionManager`) and
 * refreshes on `onDidChangeConnection`, an event `src/compute/commands.ts`
 * added for exactly this: connecting, disconnecting or a run discovering its
 * own session gone (`forgetProfile`) all change what the tree should show,
 * and none of those already fired an event the content tree needed.
 *
 * ## 7b: `pythonOnViya.openTable`
 *
 * The command `src/data/dataTree.ts`'s table nodes now carry, and
 * `package.json`'s `view/item/context` entry mirrors for the right-click
 * menu. Builds the same `currentAdapter()` a tree refresh would and hands it,
 * together with the clicked `TableItem`, to `panels.open` — so opening a
 * table always uses the adapter for whichever profile is active *at the
 * moment of the click*, the same "read fresh, never cached" rule
 * `currentAdapter` already applies to the tree. No adapter (no active
 * profile) is a silent no-op: a table node cannot exist without one already
 * having populated the tree, so this is unreachable in practice, not a state
 * this command has to explain to the user.
 *
 * ## 7c-ii: `pythonOnViya.showTableProperties`
 *
 * A context-menu-only sibling of `openTable` — same `currentAdapter()`/
 * `TableItem` handoff, this time to `propertiesPanels.open`
 * (`src/data/tablePropertiesPanel.ts`), which renders a static properties/
 * columns view rather than the paged data grid.
 *
 * ## 7c-iii: `pythonOnViya.exportTableToCsv`
 *
 * A third context-menu-only sibling, same `currentAdapter()`/`TableItem`
 * handoff and fire-and-forget/`.catch` shape, this time to `runCsvExport`
 * (`src/data/csvExportCommand.ts`) — a save dialog and a local disk write,
 * not a panel. `runCsvExport` already reports every failure it anticipates
 * itself (a save dialog, an adapter failure, a write failure all end in a
 * logged message and, for anything the user did not just cancel, an error
 * dialog); the `.catch` here exists for the same narrow, unanticipated-throw
 * reason `openTable`'s own doc comment gives, not because this command
 * expects to reach it in practice.
 *
 * ## 14d: the tree follows the active editor, and refreshes after a run
 *
 * The tree reads the session of the surface the active editor belongs to
 * (`./libraryFollow.ts`): a notebook's while one is in front, Run File's
 * otherwise, and keeps the last one while an editor of neither kind is in
 * front. Its description names it, as the Variables view's does. Opening a
 * table, its properties, a CSV export and a drag all use the same adapter,
 * so they read the session the tree lists.
 *
 * When a run that delivered its snapshot ends in the session the tree
 * reads (`alsoOnRunEnded` says why only those), the tree refreshes if it
 * is visible; a hidden tree refreshes when it is next shown, as before. A
 * refresh re-reads the `librefs` collection and each expanded library's
 * tables, but follows a library's `self` link only for a libref the
 * session has not listed before ({@link LibraryDetailCache}, one per
 * session manager; Finding 14.22). The Refresh button forgets that detail
 * and reads everything. When the notebook it follows closes, the tree
 * follows the active editor, or Run File's session.
 *
 * A session that turns out to be gone is forgotten (`forgetProfile`, 11c)
 * only when the listing that found it read Run File's: that handle drops
 * Run File's connection. A notebook's own run finds its dead session and
 * reports it.
 */

import * as vscode from "vscode";

import {
  LibraryAdapter,
  LibraryDetailCache,
  type LibrarySessionSource,
} from "./adapter";
import { runCsvExport } from "./csvExportCommand";
import {
  PYTHON_DROP_SELECTOR,
  SasLibraryDragAndDropController,
} from "./dataDragAndDrop";
import { SasLibraryTreeProvider } from "./dataTree";
import type { DataViewerPanelManager } from "./dataViewerPanel";
import { LibraryTableSource } from "./librarySource";
import type { TablePropertiesPanelManager } from "./tablePropertiesPanel";
import { isTable, type DataItem } from "./types";
import {
  afterClose,
  followTo,
  refreshesAfterRun,
  sessionOf,
  type Move,
} from "./libraryFollow";
import type { ProfileStore } from "../profile/store";
import { RUN_FILE_SURFACE } from "../variables/model";
import { activeSurface, notebookLabel } from "../variables/variablesView";

/** The id of the tree view, matching `package.json`'s `contributes.views`. */
export const DATA_VIEW_ID = "pythonOnViya.dataExplorer";

/** What this module needs from the profile store. */
export type DataProfileSource = Pick<ProfileStore, "active" | "onDidChange">;

/** The events the explorer reacts to besides its own refresh command. */
export interface DataExplorerEvents {
  readonly onDidChangeSessions: vscode.Event<unknown>;
  readonly onDidSignOut: vscode.Event<unknown>;
  /** Fires after `connect`, `disconnect` or `forgetProfile` re-syncs
   * `pythonOnViya.connected` (`src/compute/commands.ts`) — the one event
   * source that tells this tree its session-dependent view of the world may
   * have just changed. */
  readonly onDidChangeConnection: vscode.Event<void>;
  /** (14d) Fires the surface whose run has just ended, once its session
   * is free again (`alsoOnRunEnded`, `src/variables/model.ts`). */
  readonly onDidEndRun: vscode.Event<string>;
}

/**
 * Registers the SAS Libraries explorer. Returns nothing; every disposable is
 * pushed on `context.subscriptions`.
 */
export function registerDataExplorer(
  context: vscode.ExtensionContext,
  profiles: DataProfileSource,
  sessions: LibrarySessionSource,
  /** (14d) The session every notebook on a profile shares (ADR-0035),
   * read while a notebook is the active editor. */
  notebookSessions: LibrarySessionSource,
  log: vscode.LogOutputChannel,
  events: DataExplorerEvents,
  panels: DataViewerPanelManager,
  propertiesPanels: TablePropertiesPanelManager,
  /** (11c, B2) Drops a profile's cached connection and re-syncs
   * `pythonOnViya.connected` — `ComputeCommandHandles.forgetProfile`, the
   * same handle `src/run/commands.ts` already takes for the identical
   * reason. See `SasLibraryTreeProvider`'s own constructor doc comment. */
  forgetProfile: (profileId: string) => void,
): void {
  let surface = RUN_FILE_SURFACE;
  const runFileDetails = new LibraryDetailCache();
  const notebookDetails = new LibraryDetailCache();
  // The adapters built to read the notebooks' session. A listing's failure
  // is judged by the adapter that made it, not by what the tree follows
  // once it returns: the user may have switched editors meanwhile.
  const readingNotebooks = new WeakSet<LibraryAdapter>();
  const currentAdapter = (): LibraryAdapter | undefined => {
    const profileId = profiles.active()?.profile.id;
    if (profileId === undefined) return undefined;
    if (sessionOf(surface) === "runFile") {
      return new LibraryAdapter(sessions, profileId, runFileDetails);
    }
    const adapter = new LibraryAdapter(
      notebookSessions,
      profileId,
      notebookDetails,
    );
    readingNotebooks.add(adapter);
    return adapter;
  };

  const provider = new SasLibraryTreeProvider(
    currentAdapter,
    log,
    (profileId, adapter) => {
      if (!readingNotebooks.has(adapter)) forgetProfile(profileId);
    },
    (adapter) =>
      readingNotebooks.has(adapter)
        ? vscode.l10n.t(
            "This notebook has no SAS Viya session yet. Run a cell to start one, then refresh.",
          )
        : undefined,
  );
  const dragAndDrop = new SasLibraryDragAndDropController();

  const view = vscode.window.createTreeView(DATA_VIEW_ID, {
    treeDataProvider: provider,
    dragAndDropController: dragAndDrop,
  });

  const active = (): string | undefined =>
    activeSurface(
      vscode.window.activeNotebookEditor,
      vscode.window.activeTextEditor,
    );
  const go = (move: Move | undefined): void => {
    if (move === undefined) return;
    surface = move.surface;
    view.description =
      sessionOf(surface) === "notebook"
        ? notebookLabel(surface)
        : vscode.l10n.t("Run File");
    // A hidden tree refreshes when it is next shown.
    if (move.moved && view.visible) provider.refresh();
  };
  const follow = (): void => {
    go(followTo(surface, active()));
  };
  view.description = vscode.l10n.t("Run File");
  follow();

  context.subscriptions.push(
    provider,
    view,
    panels,
    propertiesPanels,
    // 7d: dropping a table from this tree into a `.py` editor inserts a
    // `SAS.sd2df`/`SAS.submit` snippet — `dragAndDrop` plays both the
    // `TreeDragAndDropController` role `view` uses above and this
    // `DocumentDropEditProvider` role, per `dataDragAndDrop.ts`'s own doc
    // comment.
    vscode.languages.registerDocumentDropEditProvider(
      PYTHON_DROP_SELECTOR,
      dragAndDrop,
    ),
    vscode.commands.registerCommand("pythonOnViya.refreshDataExplorer", () => {
      runFileDetails.clear();
      notebookDetails.clear();
      provider.refresh();
    }),
    vscode.commands.registerCommand(
      "pythonOnViya.openTable",
      (item?: DataItem) => {
        if (item === undefined || !isTable(item)) return;
        const adapter = currentAdapter();
        if (adapter === undefined) return;
        // Fire-and-forget from a command handler — `open`'s own promise
        // exists for an integration test to await, not for this call site.
        // Caught, though, not bare `void`: every failure `LibraryAdapter`
        // itself anticipates comes back as a typed `Result` the panel already
        // surfaces in its own UI, but `open` calls through to
        // `ComputeClient.send`, which rethrows whatever `resolveHref` throws
        // that is not a `ForeignLinkError` — the same real, if narrow, gap
        // `sessionManager.ts`'s own `deleteSession` call already has to guard
        // against for exactly this reason. An uncaught rejection here would
        // land in the extension host as an unhandled rejection, visible to
        // no one — logged instead, so an unexpected failure to open a table
        // is at least diagnosable.
        void panels
          .open(new LibraryTableSource(adapter, item, log))
          .catch((error: unknown) => {
            log.error(
              vscode.l10n.t(
                'SAS Libraries: could not open the data viewer panel for "{0}.{1}" ({2})',
                item.libref,
                item.name,
                String(error),
              ),
            );
          });
      },
    ),
    vscode.commands.registerCommand(
      "pythonOnViya.showTableProperties",
      (item?: DataItem) => {
        if (item === undefined || !isTable(item)) return;
        const adapter = currentAdapter();
        if (adapter === undefined) return;
        // Same fire-and-forget/catch shape as `openTable` above, and for the
        // identical reason.
        void propertiesPanels.open(item, adapter).catch((error: unknown) => {
          log.error(
            vscode.l10n.t(
              'SAS Libraries: could not open the table properties panel for "{0}.{1}" ({2})',
              item.libref,
              item.name,
              String(error),
            ),
          );
        });
      },
    ),
    vscode.commands.registerCommand(
      "pythonOnViya.exportTableToCsv",
      (item?: DataItem) => {
        if (item === undefined || !isTable(item)) return;
        const adapter = currentAdapter();
        if (adapter === undefined) return;
        // Same fire-and-forget/catch shape as `openTable` above, and for the
        // identical reason — see this file's own "7c-iii" doc comment for why
        // `runCsvExport` reaching this `.catch` at all is not expected.
        const guardFormulaInjection = vscode.workspace
          .getConfiguration("pythonOnViya")
          .get<boolean>("csvExport.guardFormulaInjection", false);
        void runCsvExport(item, adapter, { log }, guardFormulaInjection).catch(
          (error: unknown) => {
            log.error(
              vscode.l10n.t(
                'SAS Libraries: could not export "{0}.{1}" to CSV ({2})',
                item.libref,
                item.name,
                String(error),
              ),
            );
          },
        );
      },
    ),
    // A signed-in window may not have connected yet when the view first
    // opens; reloading on the first reveal populates the tree without
    // waiting for the user to press refresh — the same reasoning
    // `contentExplorer.ts` gives for its own identical listener.
    view.onDidChangeVisibility((event) => {
      if (event.visible) provider.refresh();
    }),
    profiles.onDidChange(() => {
      provider.refresh();
    }),
    events.onDidChangeSessions(() => {
      provider.refresh();
    }),
    events.onDidSignOut(() => {
      provider.refresh();
    }),
    events.onDidChangeConnection(() => {
      provider.refresh();
    }),
    vscode.window.onDidChangeActiveNotebookEditor(follow),
    vscode.window.onDidChangeActiveTextEditor(follow),
    vscode.workspace.onDidCloseNotebookDocument((notebook) => {
      go(afterClose(surface, notebook.uri.toString(), active()));
    }),
    events.onDidEndRun((ended) => {
      if (refreshesAfterRun(surface, ended, view.visible)) provider.refresh();
    }),
  );
}
