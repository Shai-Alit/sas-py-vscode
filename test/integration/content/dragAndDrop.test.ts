// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import * as vscode from "vscode";

import type { ConnectionProblemNode } from "../../../src/connectionProblemNode";
import type { ContentAdapter } from "../../../src/content/adapter";
import type { ContentResult } from "../../../src/content/client";
import { SasContentDragAndDropController } from "../../../src/content/contentDragAndDrop";
import { CONTENT_VIEW_ID } from "../../../src/content/contentExplorer";
import type { ContentItem } from "../../../src/content/types";

/**
 * The drag-and-drop move controller (6c-ii), constructed directly with a stub
 * adapter — the same pattern `fileSystem.test.ts` / `tree.test.ts` use for the
 * other `vscode` shells, since this file imports `vscode` and the coverage gate
 * does not see it. Whether a drop is a move is `test/unit/content-move.test.ts`;
 * the `PUT` wire shape is `test/unit/content-adapter.test.ts`.
 */

const MIME = "application/vnd.pythononviya.sascontent";

function fakeLog(): { channel: vscode.LogOutputChannel; errors: string[] } {
  const errors: string[] = [];
  const channel = {
    error: (message: string) => errors.push(message),
    info: () => undefined,
    warn: () => undefined,
    debug: () => undefined,
    trace: () => undefined,
    append: () => undefined,
    appendLine: () => undefined,
  } as unknown as vscode.LogOutputChannel;
  return { channel, errors };
}

const fileMember: ContentItem = {
  id: "m1",
  name: "model.py",
  type: "child",
  contentType: "file",
  uri: "/files/files/m1",
  parentFolderUri: "/folders/folders/src",
  links: [
    { rel: "self", href: "/folders/folders/src/members/m1", method: "GET" },
  ],
};

const targetFolder: ContentItem = {
  id: "dest",
  name: "Destination",
  type: "child",
  contentType: "folder",
  uri: "/folders/folders/dest",
  links: [
    { rel: "self", href: "/folders/folders/dest/members/dest", method: "GET" },
  ],
};

type MoveItem = ContentAdapter["moveItem"];
type AddToFavorites = ContentAdapter["addToFavorites"];

interface Harness {
  controller: SasContentDragAndDropController;
  state: { refreshed: number; revealed: ContentItem[] };
  errors: string[];
}

const favoritesNotCalled: AddToFavorites = () => {
  throw new Error("addToFavorites should not be called");
};

function controllerWith(
  moveItem: MoveItem,
  addToFavorites: AddToFavorites = favoritesNotCalled,
): Harness {
  const { channel, errors } = fakeLog();
  const state = { refreshed: 0, revealed: [] as ContentItem[] };
  const controller = new SasContentDragAndDropController({
    adapter: () => ({ moveItem, addToFavorites }) as unknown as ContentAdapter,
    refresh: () => {
      state.refreshed += 1;
    },
    reveal: (item) => {
      state.revealed.push(item);
      return Promise.resolve();
    },
    log: channel,
    viewId: CONTENT_VIEW_ID,
  });
  return { controller, state, errors };
}

const problemNode: ConnectionProblemNode = {
  kind: "connectionProblem",
  message: "Could not load SAS Content.",
  retryCommand: "pythonOnViya.refreshContentExplorer",
};

const notCalled: MoveItem = () => {
  throw new Error("moveItem should not be called");
};

function droppedInto(target: ContentItem | undefined, holder: Harness) {
  return dropItems(target, holder, [fileMember]);
}

function dropItems(
  target: ContentItem | undefined,
  holder: Harness,
  items: ContentItem[],
) {
  const transfer = new vscode.DataTransfer();
  transfer.set(MIME, new vscode.DataTransferItem(items));
  const tokenSource = new vscode.CancellationTokenSource();
  return holder.controller
    .handleDrop(target, transfer, tokenSource.token)
    .finally(() => {
      tokenSource.dispose();
    });
}

/** Runs `body` with `vscode.window.showErrorMessage` stubbed to record its
 * calls, restoring it afterwards. */
async function withErrorMessageStub(
  body: (shown: string[]) => Promise<void>,
): Promise<void> {
  const shown: string[] = [];
  const original = vscode.window.showErrorMessage;
  (vscode.window as { showErrorMessage: unknown }).showErrorMessage = (
    message: string,
  ) => {
    shown.push(message);
    return Promise.resolve(undefined);
  };
  try {
    await body(shown);
  } finally {
    (vscode.window as { showErrorMessage: unknown }).showErrorMessage =
      original;
  }
}

const memberNamed = (id: string): ContentItem => ({
  ...fileMember,
  id,
  name: `${id}.py`,
  uri: `/files/files/${id}`,
  links: [
    { rel: "self", href: `/folders/folders/src/members/${id}`, method: "GET" },
  ],
});

const rejected = {
  ok: false,
  reason: "rejected",
  problem: {
    code: "content-rejected",
    error: { status: 409, detail: "name clash" },
  },
} as ContentResult<ContentItem>;

describe("SAS Content drag-and-drop move", () => {
  it("handleDrag puts only draggable items on the transfer", () => {
    const { controller } = controllerWith(notCalled);
    const transfer = new vscode.DataTransfer();
    const rootListingFolder: ContentItem = {
      id: "top",
      name: "Top",
      type: "folder",
      links: [],
    };

    controller.handleDrag([fileMember, rootListingFolder], transfer);

    const payload = transfer.get(MIME)?.value as ContentItem[] | undefined;
    assert.ok(payload);
    assert.deepEqual(
      payload.map((i) => i.id),
      ["m1"],
    );
  });

  it("handleDrag sets nothing when no dragged item is draggable", () => {
    const { controller } = controllerWith(notCalled);
    const transfer = new vscode.DataTransfer();
    controller.handleDrag(
      [{ id: "t", name: "Top", type: "folder", links: [] }],
      transfer,
    );
    assert.equal(transfer.get(MIME), undefined);
  });

  it("handleDrag filters a ConnectionProblemNode out of the source (11c B1)", () => {
    const { controller } = controllerWith(notCalled);

    const mixed = new vscode.DataTransfer();
    controller.handleDrag([problemNode, fileMember], mixed);
    const payload = mixed.get(MIME)?.value as ContentItem[] | undefined;
    assert.ok(payload);
    assert.deepEqual(
      payload.map((i) => i.id),
      ["m1"],
    );

    const alone = new vscode.DataTransfer();
    controller.handleDrag([problemNode], alone);
    assert.equal(alone.get(MIME), undefined);
  });

  it("handleDrop rejects a ConnectionProblemNode target and never calls the adapter (11c B1)", async () => {
    const holder = controllerWith(notCalled);
    const transfer = new vscode.DataTransfer();
    transfer.set(MIME, new vscode.DataTransferItem([fileMember]));
    const tokenSource = new vscode.CancellationTokenSource();
    try {
      await holder.controller.handleDrop(
        problemNode,
        transfer,
        tokenSource.token,
      );
    } finally {
      tokenSource.dispose();
    }
    assert.equal(holder.state.refreshed, 0);
    assert.equal(holder.errors.length, 0);
  });

  it("handleDrop moves the dragged member into the target folder, then refreshes", async () => {
    const moves: { id: string; dest: string }[] = [];
    const holder = controllerWith((item, dest) => {
      moves.push({ id: item.id, dest });
      return Promise.resolve({
        ok: true,
        value: { ...item, parentFolderUri: dest },
      } as ContentResult<ContentItem>);
    });

    await droppedInto(targetFolder, holder);

    assert.deepEqual(moves, [{ id: "m1", dest: "/folders/folders/dest" }]);
    assert.equal(holder.state.refreshed, 1);
    assert.equal(holder.errors.length, 0);
    // 6c-iii: the moved member (id stable) is revealed in its new home.
    assert.deepEqual(
      holder.state.revealed.map((i) => i.id),
      ["m1"],
    );
  });

  it("handleDrop completes a move even when the token's onCancellationRequested is missing (finding 6.16)", async () => {
    // Reproduces the VS Code 1.109 RPC bug directly: mainThreadTreeViews.ts's
    // $handleDrop puts `token` in a non-final argument position, so it
    // crosses the extension-host boundary JSON-serialized and arrives with
    // MutableToken's prototype getters stripped — no `onCancellationRequested`
    // method, `isCancellationRequested` reading `undefined`. Before the fix,
    // handleDrop subscribed to this token unconditionally and threw
    // synchronously before any move ran; this token shape is what a real drop
    // actually receives on that VS Code version.
    const brokenToken = {
      isCancellationRequested: undefined,
    } as unknown as vscode.CancellationToken;
    const moves: { id: string; dest: string }[] = [];
    const holder = controllerWith((item, dest) => {
      moves.push({ id: item.id, dest });
      return Promise.resolve({
        ok: true,
        value: { ...item, parentFolderUri: dest },
      } as ContentResult<ContentItem>);
    });
    const transfer = new vscode.DataTransfer();
    transfer.set(MIME, new vscode.DataTransferItem([fileMember]));

    await holder.controller.handleDrop(targetFolder, transfer, brokenToken);

    assert.deepEqual(moves, [{ id: "m1", dest: "/folders/folders/dest" }]);
    assert.equal(holder.state.refreshed, 1);
  });

  it("handleDrop still subscribes to a well-formed token's onCancellationRequested (degrades conditionally, not permanently)", async () => {
    // The fix above must not remove the tree view's own cancel affordance
    // outright — only skip it when the token is genuinely broken (finding
    // 6.16). A real `vscode.CancellationTokenSource`'s `token` always has a
    // working `onCancellationRequested`, so handleDrop must still subscribe
    // to it and abort an in-flight move when it fires.
    const tokenSource = new vscode.CancellationTokenSource();
    let capturedSignal: AbortSignal | undefined;
    const holder = controllerWith((item, dest, signal) => {
      capturedSignal = signal;
      // `cancel()` on a real CancellationTokenSource fires its subscribers
      // synchronously, so if handleDrop subscribed to this token, the
      // AbortController it owns is already aborted before this stub returns.
      tokenSource.cancel();
      return Promise.resolve({
        ok: true,
        value: { ...item, parentFolderUri: dest },
      } as ContentResult<ContentItem>);
    });
    const transfer = new vscode.DataTransfer();
    transfer.set(MIME, new vscode.DataTransferItem([fileMember]));

    await holder.controller.handleDrop(
      targetFolder,
      transfer,
      tokenSource.token,
    );

    assert.equal(capturedSignal?.aborted, true);
    tokenSource.dispose();
  });

  it("handleDrop skips a drop that is not a move and never calls the adapter", async () => {
    const holder = controllerWith(notCalled);
    // Target is a file — moveObjection → "target-not-a-folder".
    await droppedInto(fileMember, holder);
    assert.equal(holder.state.refreshed, 0);
  });

  it("handleDrop surfaces a move failure and still refreshes", async () => {
    const holder = controllerWith(() =>
      Promise.resolve({
        ok: false,
        reason: "rejected",
        problem: {
          code: "content-rejected",
          error: {
            status: 400,
            detail: "A folder cannot be moved or copied into itself.",
          },
        },
      } as ContentResult<ContentItem>),
    );

    await droppedInto(targetFolder, holder);

    assert.equal(holder.state.refreshed, 1);
    assert.equal(holder.errors.length, 1);
    // Nothing moved, so nothing to reveal.
    assert.equal(holder.state.revealed.length, 0);
  });

  it("handleDrop does nothing when dropped on empty space", async () => {
    const holder = controllerWith(notCalled);
    await droppedInto(undefined, holder);
    assert.equal(holder.state.refreshed, 0);
  });

  it("multi-item drop: moves the good ones past a failing one, logs every failure, shows the first, refreshes once", async () => {
    const moved: string[] = [];
    const holder = controllerWith((item, dest) => {
      if (item.id === "bad1" || item.id === "bad2")
        return Promise.resolve(rejected);
      moved.push(item.id);
      return Promise.resolve({
        ok: true,
        value: { ...item, parentFolderUri: dest },
      } as ContentResult<ContentItem>);
    });

    await withErrorMessageStub(async (shown) => {
      await dropItems(targetFolder, holder, [
        memberNamed("good1"),
        memberNamed("bad1"),
        memberNamed("good2"),
        memberNamed("bad2"),
      ]);

      // The loop continued past each failure and moved every good item.
      assert.deepEqual(moved, ["good1", "good2"]);
      // Every failure went to the log…
      assert.equal(holder.errors.length, 2);
      // …but only the first is surfaced as a dialog.
      assert.equal(shown.length, 1);
    });

    // One refresh for the whole batch, whatever the mix of outcomes.
    assert.equal(holder.state.refreshed, 1);
    // The first item that actually moved is the one revealed — not the first
    // dragged (which failed).
    assert.deepEqual(
      holder.state.revealed.map((i) => i.id),
      ["good1"],
    );
  });

  it("multi-item drop: filters out the objectionable items and moves only the valid ones", async () => {
    const moved: string[] = [];
    const holder = controllerWith((item, dest) => {
      moved.push(item.id);
      return Promise.resolve({
        ok: true,
        value: { ...item, parentFolderUri: dest },
      } as ContentResult<ContentItem>);
    });

    await dropItems(targetFolder, holder, [
      memberNamed("keep"),
      { ...memberNamed("recycled"), inRecycleBin: true },
      { ...memberNamed("noop"), parentFolderUri: "/folders/folders/dest" },
    ]);

    assert.deepEqual(moved, ["keep"]);
    assert.equal(holder.state.refreshed, 1);
  });

  it("handleDrop skips a recycled item and never calls the adapter", async () => {
    const holder = controllerWith(notCalled);
    const transfer = new vscode.DataTransfer();
    transfer.set(
      MIME,
      new vscode.DataTransferItem([{ ...fileMember, inRecycleBin: true }]),
    );
    const tokenSource = new vscode.CancellationTokenSource();
    await holder.controller.handleDrop(
      targetFolder,
      transfer,
      tokenSource.token,
    );
    assert.equal(holder.state.refreshed, 0);
    tokenSource.dispose();
  });
});

/**
 * A drop on the My Favorites delegate adds to favourites instead of moving
 * (12q, upstream parity). Which items qualify is `NodePresentation.
 * favoriteAction`, unit-tested in `test/unit/content-presentation.test.ts`;
 * the `POST` wire shape is `test/unit/content-adapter.test.ts`.
 */
describe("SAS Content drop on My Favorites", () => {
  const myFavorites: ContentItem = {
    id: "fav",
    name: "My Favorites",
    type: "favoritesFolder",
    uri: "/folders/folders/fav",
    links: [{ rel: "self", href: "/folders/folders/fav", method: "GET" }],
  };

  const added = { ok: true, value: undefined } as ContentResult<void>;

  it("adds the dragged member to favourites, never moves it, and refreshes", async () => {
    const adds: string[] = [];
    const holder = controllerWith(notCalled, (item) => {
      adds.push(item.id);
      return Promise.resolve(added);
    });

    await droppedInto(myFavorites, holder);

    assert.deepEqual(adds, ["m1"]);
    assert.equal(holder.state.refreshed, 1);
    assert.equal(holder.errors.length, 0);
    // The member did not move, so there is nothing to reveal.
    assert.equal(holder.state.revealed.length, 0);
  });

  it("skips an item that is already a favourite and never calls the adapter", async () => {
    const holder = controllerWith(notCalled);
    await dropItems(myFavorites, holder, [
      { ...fileMember, isInMyFavorites: true },
    ]);
    assert.equal(holder.state.refreshed, 0);
  });

  it("adds only the items not already favourites from a mixed drop", async () => {
    const adds: string[] = [];
    const holder = controllerWith(notCalled, (item) => {
      adds.push(item.id);
      return Promise.resolve(added);
    });

    await dropItems(myFavorites, holder, [
      memberNamed("new1"),
      { ...memberNamed("already"), isInMyFavorites: true },
      memberNamed("new2"),
    ]);

    assert.deepEqual(adds, ["new1", "new2"]);
    assert.equal(holder.state.refreshed, 1);
  });

  it("adds the good ones past a failing one, logs every failure, shows the first, refreshes once", async () => {
    const adds: string[] = [];
    const holder = controllerWith(notCalled, (item) => {
      if (item.id === "bad") {
        return Promise.resolve(rejected as unknown as ContentResult<void>);
      }
      adds.push(item.id);
      return Promise.resolve(added);
    });

    await withErrorMessageStub(async (shown) => {
      await dropItems(myFavorites, holder, [
        memberNamed("bad"),
        memberNamed("good"),
      ]);
      assert.deepEqual(adds, ["good"]);
      assert.equal(holder.errors.length, 1);
      assert.equal(shown.length, 1);
    });
    assert.equal(holder.state.refreshed, 1);
  });

  it("stops the batch when the tree view's token is cancelled, and reports nothing for it", async () => {
    const tokenSource = new vscode.CancellationTokenSource();
    const adds: string[] = [];
    const holder = controllerWith(notCalled, (item, signal) => {
      adds.push(item.id);
      // A real `cancel()` fires its subscribers synchronously, so the abort
      // signal handed to this call is already aborted when it returns.
      tokenSource.cancel();
      return Promise.resolve(
        signal?.aborted === true
          ? (rejected as unknown as ContentResult<void>)
          : added,
      );
    });
    const transfer = new vscode.DataTransfer();
    transfer.set(
      MIME,
      new vscode.DataTransferItem([
        memberNamed("first"),
        memberNamed("second"),
      ]),
    );

    await withErrorMessageStub(async (shown) => {
      await holder.controller.handleDrop(
        myFavorites,
        transfer,
        tokenSource.token,
      );
      assert.equal(shown.length, 0);
    });

    assert.deepEqual(adds, ["first"]);
    assert.equal(holder.errors.length, 0);
    assert.equal(holder.state.refreshed, 1);
    tokenSource.dispose();
  });
});

/**
 * A drop from the OS file explorer or VS Code's Explorer view (16d): VS Code
 * puts a `text/uri-list` on the transfer, and the controller uploads it
 * through 16b's `uploadLocalItems`, which `transfer.test.ts` covers in
 * depth. These tests drive the drop against a real temporary directory and
 * stub the notifications.
 */
describe("SAS Content drop from the OS (16d)", () => {
  const URI_LIST = "text/uri-list";
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pyviya-drop-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  interface UploadHarness {
    controller: SasContentDragAndDropController;
    calls: string[];
    refreshed: number;
    warns: string[];
  }

  /** A controller over an adapter recording each upload call; `moveItem`
   * records a move. */
  function uploadController(): UploadHarness {
    const holder = {
      calls: [] as string[],
      refreshed: 0,
      warns: [] as string[],
    } as UploadHarness;
    const sub = (parent: ContentItem, name: string): ContentItem => ({
      ...targetFolder,
      id: `${parent.id}/${name}`,
      name,
    });
    const adapter: Partial<ContentAdapter> = {
      getChildItems: (parent) => {
        holder.calls.push(`list ${parent.id}`);
        return Promise.resolve({ ok: true, value: [] });
      },
      createFolder: (parent, name) => {
        holder.calls.push(`folder ${parent.id} ${name}`);
        return Promise.resolve({ ok: true, value: sub(parent, name) });
      },
      createFile: (parent, name) => {
        holder.calls.push(`file ${parent.id} ${name}`);
        return Promise.resolve({ ok: true, value: sub(parent, name) });
      },
      moveItem: (item, dest) => {
        holder.calls.push(`move ${item.id} ${dest}`);
        return Promise.resolve({
          ok: true,
          value: { ...item, parentFolderUri: dest },
        } as ContentResult<ContentItem>);
      },
    };
    const log = {
      error: () => undefined,
      warn: (message: string) => holder.warns.push(message),
      info: () => undefined,
      debug: () => undefined,
      trace: () => undefined,
      append: () => undefined,
      appendLine: () => undefined,
    } as unknown as vscode.LogOutputChannel;
    holder.controller = new SasContentDragAndDropController({
      adapter: () => adapter as ContentAdapter,
      refresh: () => {
        holder.refreshed += 1;
      },
      reveal: () => Promise.resolve(),
      log,
      viewId: CONTENT_VIEW_ID,
    });
    return holder;
  }

  /** Drops `transfer` on `target` with the notifications stubbed, and
   * returns what they showed. */
  async function dropOn(
    holder: UploadHarness,
    target: ContentItem,
    transfer: vscode.DataTransfer,
  ): Promise<{ info: string[]; errors: string[] }> {
    const shown = { info: [] as string[], errors: [] as string[] };
    const win = vscode.window as unknown as Record<string, unknown>;
    const originals = {
      info: win.showInformationMessage,
      error: win.showErrorMessage,
    };
    win.showInformationMessage = (message: string) => {
      shown.info.push(message);
      return Promise.resolve(undefined);
    };
    win.showErrorMessage = (message: string) => {
      shown.errors.push(message);
      return Promise.resolve(undefined);
    };
    const tokenSource = new vscode.CancellationTokenSource();
    try {
      await holder.controller.handleDrop(target, transfer, tokenSource.token);
    } finally {
      tokenSource.dispose();
      win.showInformationMessage = originals.info;
      win.showErrorMessage = originals.error;
    }
    return shown;
  }

  function uriList(...lines: string[]): vscode.DataTransfer {
    const transfer = new vscode.DataTransfer();
    transfer.set(URI_LIST, new vscode.DataTransferItem(lines.join("\r\n")));
    return transfer;
  }

  /** `proj/a.txt` and a loose `loose.txt` under the test's directory. */
  function localItems(): { proj: vscode.Uri; loose: vscode.Uri } {
    const proj = path.join(dir, "proj");
    fs.mkdirSync(proj);
    fs.writeFileSync(path.join(proj, "a.txt"), "A");
    const loose = path.join(dir, "loose.txt");
    fs.writeFileSync(loose, "L");
    return { proj: vscode.Uri.file(proj), loose: vscode.Uri.file(loose) };
  }

  it("declares text/uri-list beside its own MIME, and drags only its own", () => {
    const { controller } = uploadController();
    assert.deepEqual(controller.dropMimeTypes, [MIME, URI_LIST]);
    assert.deepEqual(controller.dragMimeTypes, [MIME]);
  });

  it("uploads a dropped folder and file into the folder, then refreshes", async () => {
    const holder = uploadController();
    const { proj, loose } = localItems();

    const shown = await dropOn(
      holder,
      targetFolder,
      uriList(proj.toString(), loose.toString()),
    );

    assert.deepEqual(holder.calls, [
      "list dest",
      "folder dest proj",
      "file dest/proj a.txt",
      "file dest loose.txt",
    ]);
    assert.deepEqual(shown.info, ['Uploaded 2 files to "Destination".']);
    assert.deepEqual(shown.errors, []);
    assert.equal(holder.refreshed, 1);
  });

  it("uploads into My Folder and into a favourite folder", async () => {
    const holder = uploadController();
    const { loose } = localItems();
    const myFolder: ContentItem = { ...targetFolder, type: "myFolder" };
    const favourite: ContentItem = { ...targetFolder, isInMyFavorites: true };

    await dropOn(holder, myFolder, uriList(loose.toString()));
    await dropOn(holder, favourite, uriList(loose.toString()));

    assert.deepEqual(holder.calls, [
      "file dest loose.txt",
      "file dest loose.txt",
    ]);
  });

  it("moves, and uploads nothing, when the drag carries the tree's own items too", async () => {
    const holder = uploadController();
    const { loose } = localItems();
    const transfer = uriList(loose.toString());
    transfer.set(MIME, new vscode.DataTransferItem([fileMember]));

    await dropOn(holder, targetFolder, transfer);

    assert.deepEqual(holder.calls, ["move m1 /folders/folders/dest"]);
  });

  it("refuses a drop on something that takes no upload, says so, and calls nothing", async () => {
    const holder = uploadController();
    const { loose } = localItems();
    const favorites: ContentItem = {
      id: "fav",
      name: "My Favorites",
      type: "favoritesFolder",
      links: [],
    };
    const recycled: ContentItem = { ...targetFolder, inRecycleBin: true };
    const errors: string[] = [];

    for (const target of [fileMember, favorites, recycled]) {
      const shown = await dropOn(holder, target, uriList(loose.toString()));
      errors.push(...shown.errors);
    }

    assert.deepEqual(errors, [
      'Can\'t upload into "model.py". Drop onto a folder you can add files to.',
      'Can\'t upload into "My Favorites". Drop onto a folder you can add files to.',
      'Can\'t upload into "Destination". Drop onto a folder you can add files to.',
    ]);
    assert.deepEqual(holder.calls, []);
  });

  it("ignores this extension's own items arriving only as URIs, whatever the target", async () => {
    const holder = uploadController();

    const onFolder = await dropOn(
      holder,
      targetFolder,
      uriList(
        "pythonOnViyaContentFolder:/a.example.com/folders/folders/x",
        "pythonOnViyaServer:/profile-1/tmp/x.py",
      ),
    );
    const onFile = await dropOn(
      holder,
      fileMember,
      uriList("pythonOnViyaContentFolder:/a.example.com/folders/folders/x"),
    );

    assert.deepEqual(holder.calls, []);
    assert.deepEqual(
      [onFolder, onFile],
      [
        { info: [], errors: [] },
        { info: [], errors: [] },
      ],
    );
  });

  it("leaves out a comment and a line that is not a URI, logs the latter, and uploads the rest", async () => {
    const holder = uploadController();
    const { loose } = localItems();

    const shown = await dropOn(
      holder,
      targetFolder,
      uriList("# dropped", "not a scheme:x", loose.toString()),
    );

    assert.deepEqual(holder.calls, ["file dest loose.txt"]);
    assert.deepEqual(shown.info, ['Uploaded 1 file to "Destination".']);
    assert.equal(holder.warns.length, 1);
    assert.match(holder.warns[0] ?? "", /"not a scheme:x" is not a URI/);
  });

  it("logs a list it cannot read, and sends nothing", async () => {
    const holder = uploadController();
    const unreadable = new vscode.DataTransferItem("");
    unreadable.asString = () => Promise.reject(new Error("gone"));
    const transfer = new vscode.DataTransfer();
    transfer.set(URI_LIST, unreadable);

    const shown = await dropOn(holder, targetFolder, transfer);

    assert.deepEqual(holder.calls, []);
    assert.deepEqual(shown, { info: [], errors: [] });
    assert.match(holder.warns[0] ?? "", /could not be read: Error: gone/);
  });

  it("uploads an item dropped with its own folder, or dropped twice, only once", async () => {
    const holder = uploadController();
    const { proj, loose } = localItems();
    const inner = vscode.Uri.joinPath(proj, "a.txt");

    const shown = await dropOn(
      holder,
      targetFolder,
      uriList(
        inner.toString(),
        proj.toString(),
        loose.toString(),
        loose.toString(),
      ),
    );

    assert.deepEqual(holder.calls, [
      "list dest",
      "folder dest proj",
      "file dest/proj a.txt",
      "file dest loose.txt",
    ]);
    assert.deepEqual(shown.info, ['Uploaded 2 files to "Destination".']);
  });

  it("names a folder dropped with a trailing slash by its own name", async () => {
    const holder = uploadController();
    const { proj } = localItems();

    await dropOn(holder, targetFolder, uriList(`${proj.toString()}/`));

    assert.deepEqual(holder.calls, [
      "list dest",
      "folder dest proj",
      "file dest/proj a.txt",
    ]);
  });
});
