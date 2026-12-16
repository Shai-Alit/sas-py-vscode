// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Drag-and-drop move for the SAS Content tree — this repository's first
 * `TreeDragAndDropController`. 6c-ii.
 *
 * A thin `vscode` shell, the same shape as `src/content/contentCommands.ts`:
 * every real decision is elsewhere and unit-tested — whether a drop is a valid
 * move is `src/content/contentMove.ts`, the `PUT` body and its wire shape are
 * `src/content/adapter.ts` (`moveItem`, finding 6.10). This file wires the
 * controller onto the view, filters the drag to the items the tree lets you
 * pick up (`NodePresentation.draggable`), and runs the moves behind a
 * cancellable progress spinner.
 *
 * A drop on the My Favorites delegate is not a move: it adds each dragged item
 * to favourites through the same adapter mutation as **Add to My Favorites**
 * (12q, upstream parity). A drop on the Recycle Bin still does nothing.
 *
 * ## A move within this tree, or an upload from outside it (16d)
 *
 * A drag starting here carries one private MIME, so a move only happens
 * when the drag starts and ends inside this view. The drop also accepts
 * `text/uri-list`, which VS Code fills for a drag from the OS file explorer
 * or from its own Explorer view, as upstream's controller does. Those files
 * and folders are uploaded into the target through **Upload Folders...**'s
 * engine (`uploadLocalItems`, 16b), into the folders **Upload Files...** is
 * offered on (`acceptsUpload`). VS Code can add `text/uri-list` to a drag
 * of this tree's own items too, since every item has a `resourceUri` (not
 * observed here; ADR-0031 records how a `resourceUri` assumption about
 * drag-and-drop once proved wrong), so the private MIME is read first: a
 * drag within the tree is a move whichever way that falls. Items
 * from this extension's views arriving only as URIs are left out
 * (`droppedLocalItems`), so a drag from the SAS Server view does nothing
 * here, as before.
 *
 * ## Refresh is a full reload
 *
 * A move changes two folders — the source and the destination — so a full
 * `onDidChangeTreeData` is fired rather than two targeted ones. The moved
 * member keeps its `id` across the move (finding 6.10), so VS Code still keeps
 * the rest of the user's expansion state. Upstream refreshes the whole tree
 * here too. After the reload the first item moved is revealed (6c-iii): its id
 * is stable, so `TreeView.reveal` places it under its new parent, expanding the
 * destination if it was collapsed.
 *
 * ## Every early return is logged (added 2026-09-11, ADR-0031)
 *
 * `handleDrag`/`handleDrop` are called by VS Code, not this project's own
 * code, so a silent early return here previously left no trail at all —
 * exactly the gap that made the Phase 6→7/8 housekeeping checkpoint's live
 * drag-and-drop investigation slow: real drops were being rejected with no
 * way to see why. Each guard now logs at `debug` what it decided and why,
 * matching this project's own "failures are diagnosable" standard elsewhere.
 * These are genuine per-attempt traces, not incidental debugging left behind
 * — keep them.
 *
 * ## The real root cause: a VS Code RPC bug, not `resourceUri` (finding 6.16)
 *
 * ADR-0031's `resourceUri` fix did not actually fix drag-and-drop — ship-then
 * -retest found it live-identical to before. The real defect, found from VS
 * Code 1.109 source: `handleDrop`'s `token` argument crosses the
 * extension-host RPC boundary JSON-serialized (it is not the last argument,
 * so `rpcProtocol.ts`'s cancellation-token marshalling never pops it), which
 * strips `MutableToken`'s prototype-getter `onCancellationRequested`.
 * `handleDrop` was firing correctly on every real attempt all along and
 * throwing `token.onCancellationRequested is not a function` immediately
 * afterward, inside the `withProgress` callback below, before any move ran —
 * invisible in the extension's own output channel because DevTools logs the
 * throw to the *browser* console, not `vscode.window.createOutputChannel`.
 * See the fix at the `subs` array below.
 */

import * as vscode from "vscode";

import { type ContentAdapter } from "./adapter";
import { type ContentResult } from "./client";
import { moveObjection } from "./contentMove";
import {
  contentTransferEndpoint,
  droppedLocalItems,
  uploadLocalItems,
  URI_LIST_MIME,
} from "./contentTransfer";
import { localiseContentProblem } from "./messages";
import { acceptsUpload, nodePresentationOf } from "./presentation";
import { describeContentProblem } from "./problems";
import { type ContentTreeNode } from "./contentTree";
import { isFavoritesDelegate, resourceHrefOf, type ContentItem } from "./types";
import { isConnectionProblemNode } from "../connectionProblemNode";

/**
 * The drag payload — private to this view, so a drop only lands from a drag
 * that started here.
 *
 * A same-tree drop is documented as working with any custom mime type here
 * (`@types/vscode`'s `DataTransferItem.value` docs), and a throwaway test
 * extension confirmed it in practice, so this was briefly swapped to VS
 * Code's own "recommended" `application/vnd.code.tree.<treeidlowercase>`
 * format during the Phase 6->7/8 housekeeping investigation (2026-09-11) on
 * the theory that it mattered for a tree this shape — it did not change
 * anything, live-tested, so it was reverted here. The actual cause was a
 * broken `CancellationToken` marshalled across the extension-host RPC
 * boundary (finding 6.16), unrelated to this constant or to `resourceUri`
 * (ADR-0031).
 */
const CONTENT_MIME = "application/vnd.pythononviya.sascontent";

/** What the controller needs from its surroundings — supplied by
 * `src/content/contentExplorer.ts`, matching `ContentCommandDeps`. */
export interface ContentDragAndDropDeps {
  /** The adapter for the active deployment, or `undefined` when signed out. */
  adapter: () => ContentAdapter | undefined;
  /** Reload the tree after a move (or an attempt that failed partway). */
  refresh: () => void;
  /** Show and select a node after a move (6c-iii). Best-effort — resolves
   * whether or not `TreeView.reveal` could place it. */
  reveal: (item: ContentItem) => Thenable<void>;
  /** The shared channel; the technical sentence for every failure goes here. */
  log: vscode.LogOutputChannel;
  /** The tree view id, for the progress spinner's location. */
  viewId: string;
}

export class SasContentDragAndDropController implements vscode.TreeDragAndDropController<ContentTreeNode> {
  readonly dragMimeTypes = [CONTENT_MIME];
  readonly dropMimeTypes = [CONTENT_MIME, URI_LIST_MIME];

  /** Set once `handleDrop` has logged that `token.onCancellationRequested`
   * is missing (finding 6.16), so a session with many broken drops logs it
   * only once rather than on every attempt. */
  private loggedBrokenToken = false;

  constructor(private readonly deps: ContentDragAndDropDeps) {}

  handleDrag(
    source: readonly ContentTreeNode[],
    dataTransfer: vscode.DataTransfer,
  ): void {
    // The 11c `ConnectionProblemNode` (B1) is never a real content item —
    // excluded before `nodePresentationOf`, which is typed against
    // `ContentItem` only.
    const draggable = source.filter(
      (item): item is ContentItem =>
        !isConnectionProblemNode(item) && nodePresentationOf(item).draggable,
    );
    this.deps.log.debug(
      vscode.l10n.t(
        "SAS Content: handleDrag — {0} of {1} source item(s) draggable",
        draggable.length,
        source.length,
      ),
    );
    if (draggable.length === 0) return;
    dataTransfer.set(CONTENT_MIME, new vscode.DataTransferItem(draggable));
  }

  async handleDrop(
    target: ContentTreeNode | undefined,
    dataTransfer: vscode.DataTransfer,
    token: vscode.CancellationToken,
  ): Promise<void> {
    // A drop on empty space, or on the 11c `ConnectionProblemNode` (B1) —
    // never a real folder — has nowhere to move into.
    if (target === undefined || isConnectionProblemNode(target)) {
      this.deps.log.debug(
        vscode.l10n.t("SAS Content: handleDrop — no target, ignored"),
      );
      return;
    }

    const adapter = this.deps.adapter();
    if (adapter === undefined) {
      this.deps.log.debug(
        vscode.l10n.t("SAS Content: handleDrop — no active adapter, ignored"),
      );
      return;
    }

    // `DataTransferItem.value` is `any`. This is not a wire boundary — the
    // payload only ever comes from this controller's own `handleDrag` under a
    // private MIME within one window, and those items already passed through
    // `readContentItem` when the tree built them (and carry the synthetic
    // `inRecycleBin` flag, which `readContentItem` would strip). So the guard
    // is a shallow one: confirm it is a non-empty array so a malformed payload
    // drops the drop rather than throwing into VS Code's DnD host; the elements
    // are not re-validated per item.
    const payload: unknown = dataTransfer.get(CONTENT_MIME)?.value;
    if (!Array.isArray(payload) || payload.length === 0) {
      // Not a drag from this tree: files and folders from outside it, to
      // upload (16d).
      const dropped = dataTransfer.get(URI_LIST_MIME);
      if (dropped !== undefined) {
        await this.uploadDropped(adapter, target, dropped);
        return;
      }
      this.deps.log.debug(
        vscode.l10n.t(
          "SAS Content: handleDrop — no {0} payload on the data transfer, ignored",
          CONTENT_MIME,
        ),
      );
      return;
    }
    const dragged = payload as ContentItem[];

    // A drop on My Favorites adds rather than moves (12q), as upstream's
    // `handleContentItemDrop` does. `moveObjection` still rejects this target
    // as `target-not-a-folder`, so this branch comes first.
    if (isFavoritesDelegate(target)) {
      await this.addToFavorites(adapter, dragged, target, token);
      return;
    }

    const destination = resourceHrefOf(target);
    if (destination === undefined) {
      this.deps.log.debug(
        vscode.l10n.t(
          'SAS Content: handleDrop — target "{0}" has no resolvable resource href, ignored',
          target.name,
        ),
      );
      return;
    }

    // Keep only the drops that are moves on their face; the server rejects the
    // one case this cannot see (a folder into its own descendant — finding
    // 6.10).
    const movable = dragged.filter(
      (item) => moveObjection(item, target) === undefined,
    );
    const [firstItem] = movable;
    if (firstItem === undefined) {
      // Names the objection for every dragged item, so a real-world rejection
      // reason (e.g. every item read as "not-a-member") is visible instead of
      // a silent no-op.
      const reasons = dragged
        .map((item) => `${item.name}: ${String(moveObjection(item, target))}`)
        .join("; ");
      this.deps.log.debug(
        vscode.l10n.t(
          'SAS Content: handleDrop — nothing movable onto "{0}" ({1})',
          target.name,
          reasons,
        ),
      );
      return;
    }

    const { problems, firstDone: firstMoved } = await this.runEach(
      movable,
      movable.length === 1
        ? vscode.l10n.t('Moving "{0}"…', firstItem.name)
        : vscode.l10n.t("Moving {0} items…", movable.length),
      token,
      (item, signal) => adapter.moveItem(item, destination, signal),
    );

    // A multi-item move that failed partway has still changed the server, so
    // reload whatever the outcome.
    this.deps.refresh();
    if (firstMoved !== undefined) await this.deps.reveal(firstMoved);
    if (problems.length > 0) {
      void vscode.window.showErrorMessage(problems[0] ?? "");
    }
  }

  /**
   * Upload the local files and folders a drop from outside the tree carries
   * into `target` (16d), as **Upload Folders...** would. The upload has its
   * own cancellable progress notification, so the tree view's `token`
   * (Finding 6.16) is not used.
   */
  private async uploadDropped(
    adapter: ContentAdapter,
    target: ContentItem,
    dropped: vscode.DataTransferItem,
  ): Promise<void> {
    const roots = await droppedLocalItems(
      dropped,
      this.deps.log,
      "SAS Content",
    );
    if (roots.length === 0) {
      this.deps.log.debug(
        vscode.l10n.t(
          "SAS Content: handleDrop — nothing to upload on the {0} data transfer, ignored",
          URI_LIST_MIME,
        ),
      );
      return;
    }
    if (!acceptsUpload(target)) {
      this.deps.log.debug(
        vscode.l10n.t(
          'SAS Content: handleDrop — "{0}" takes no upload, refused',
          target.name,
        ),
      );
      void vscode.window.showErrorMessage(
        vscode.l10n.t(
          'Can\'t upload into "{0}". Drop onto a folder you can add files to.',
          target.name,
        ),
      );
      return;
    }
    await uploadLocalItems(
      contentTransferEndpoint(this.deps, adapter),
      target,
      roots,
    );
  }

  /**
   * Add every dragged item that **Add to My Favorites** would be offered for
   * (`NodePresentation.favoriteAction === "add"`, 6d-i) — so an item already
   * in My Favorites is skipped, not added twice. Nothing is revealed after:
   * the dragged item has not moved, and its favourite is a different tree
   * node (a `reference` member of the delegate).
   */
  private async addToFavorites(
    adapter: ContentAdapter,
    dragged: readonly ContentItem[],
    target: ContentItem,
    token: vscode.CancellationToken,
  ): Promise<void> {
    const addable = dragged.filter(
      (item) => nodePresentationOf(item).favoriteAction === "add",
    );
    const [firstItem] = addable;
    if (firstItem === undefined) {
      const reasons = dragged
        .map(
          (item) => `${item.name}: ${nodePresentationOf(item).favoriteAction}`,
        )
        .join("; ");
      this.deps.log.debug(
        vscode.l10n.t(
          'SAS Content: handleDrop — nothing to add to "{0}" ({1})',
          target.name,
          reasons,
        ),
      );
      return;
    }

    const { problems } = await this.runEach(
      addable,
      addable.length === 1
        ? vscode.l10n.t('Adding "{0}" to My Favorites…', firstItem.name)
        : vscode.l10n.t("Adding {0} items to My Favorites…", addable.length),
      token,
      (item, signal) => adapter.addToFavorites(item, signal),
    );

    // Reload whatever the outcome, as a move does: a batch that failed partway
    // has still added the items before the failure.
    this.deps.refresh();
    if (problems.length > 0) {
      void vscode.window.showErrorMessage(problems[0] ?? "");
    }
  }

  /**
   * Run `operation` on each item in turn behind one cancellable progress
   * spinner on the view, collecting the localised message of every failure
   * (each is also logged) and the first success's value. A cancel stops the
   * batch, and a failure caused by that cancel is not reported.
   */
  private runEach<T>(
    items: readonly ContentItem[],
    title: string,
    token: vscode.CancellationToken,
    operation: (
      item: ContentItem,
      signal: AbortSignal,
    ) => Promise<ContentResult<T>>,
  ): Thenable<{ problems: string[]; firstDone: T | undefined }> {
    return vscode.window.withProgress(
      {
        location: { viewId: this.deps.viewId },
        title,
        cancellable: true,
      },
      async (_progress, progressToken) => {
        const controller = new AbortController();
        const cancelled = () =>
          token.isCancellationRequested ||
          progressToken.isCancellationRequested;
        // `token` (the tree view's own CancellationToken, passed into
        // handleDrop by VS Code) is gated rather than subscribed to
        // unconditionally. On VS Code 1.109, mainThreadTreeViews.ts's
        // $handleDrop puts it in a non-final argument position, so
        // rpcProtocol.ts's "pop a trailing cancellation token" marshalling
        // never intercepts it — it crosses the extension-host RPC boundary as
        // plain JSON instead, which drops MutableToken's prototype getters.
        // The extension host receives a bare `{ _isCancelled, _emitter }`
        // object with no `onCancellationRequested` method, so subscribing
        // unconditionally throws before any move can run (finding 6.16). The
        // `typeof` guard below skips the subscription only when the method is
        // genuinely missing, rather than dropping it outright — a fixed VS
        // Code, or any future runtime that hands over a well-formed token,
        // starts honouring the tree view's own cancel affordance again with
        // no further change here. `progressToken` — built locally in the
        // extension host by extHostProgress.ts, so it never crosses RPC — is
        // always safe to subscribe to and backs the one cancellation
        // affordance the user can rely on today regardless.
        const subs = [
          progressToken.onCancellationRequested(() => {
            controller.abort();
          }),
        ];
        if (typeof token.onCancellationRequested === "function") {
          subs.push(
            token.onCancellationRequested(() => {
              controller.abort();
            }),
          );
        } else if (!this.loggedBrokenToken) {
          this.loggedBrokenToken = true;
          this.deps.log.debug(
            vscode.l10n.t(
              "SAS Content: handleDrop — the tree view's own CancellationToken has no onCancellationRequested method this session (VS Code RPC marshalling bug, finding 6.16); its cancel affordance is unavailable, the progress notification's Cancel button still works",
            ),
          );
        }
        const problems: string[] = [];
        let firstDone: T | undefined;
        try {
          for (const item of items) {
            if (cancelled()) break;
            const result = await operation(item, controller.signal);
            if (result.ok) {
              firstDone ??= result.value;
              continue;
            }
            // A failure whose cause is that cancel stays silent — the user
            // asked to stop. Every other failure is logged and collected.
            if (cancelled()) break;
            this.deps.log.error(
              vscode.l10n.t(
                "SAS Content: {0}",
                describeContentProblem(result.problem),
              ),
            );
            problems.push(localiseContentProblem(result.problem));
          }
        } finally {
          for (const sub of subs) sub.dispose();
        }
        return { problems, firstDone };
      },
    );
  }
}
