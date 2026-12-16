// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Upload local files into a SAS Content folder, and download a SAS Content
 * file or folder to local disk (13a) — the two directions Phase 6's
 * `pythonOnViyaContent:` `FileSystemProvider` and tree did not cover. The SAS
 * Server view uploads and downloads through the same two functions (13p-ii).
 *
 * Structure follows: `uploadResource` / `uploadUrisToTarget` /
 * `downloadContentItems` in sassoftware/vscode-sas-extension (Apache-2.0) —
 * read for what they do, not transcribed. 13a uploaded files only, several at
 * a time, and downloaded a file or a whole folder. 16b adds **Upload
 * Folders...** ({@link uploadFolders}): upstream offers files and folders
 * from one picker on macOS only, since the other platforms' pickers cannot
 * pick both, so this extension has two commands everywhere. What it sends is
 * planned by `src/content/upload.ts`, unit-tested; a folder whose name is
 * already taken is merged into, not refused (ADR-0051), which upstream does
 * not do. 16c downloads a multi-selection ({@link downloadItems}), where 13a
 * downloaded one item: upstream's `downloadContentItems` does too. 16d
 * uploads what is dragged in from the OS: both views' drag-and-drop
 * controllers read the drop with {@link droppedLocalItems} and send it
 * through {@link uploadLocalItems}, as **Upload Folders...** does.
 *
 * A thin `vscode` shell. {@link uploadFiles} and {@link downloadItems} talk to
 * a view only through a {@link TransferEndpoint}: create a file with its
 * bytes, plan a download, read a file's bytes, and word a problem. SAS
 * Content's endpoint is {@link contentTransferEndpoint}, over
 * `ContentAdapter.createFile` and `downloadFileContent` and
 * `src/content/transfer.ts`'s `planDownloads`; the SAS Server view's is in
 * `src/server/serverCommands.ts`. What a folder download writes is decided by
 * the shared planner, unit-tested. This file picks the files or the
 * destination, reads and writes the local disk through `vscode.workspace.fs`,
 * shows progress, and reports.
 *
 * Every file is attempted even when an earlier one fails, so one name clash
 * does not strand the rest; the summary says how many made it, and the log
 * has each failure's technical sentence. Cancel stops before the next file,
 * and the summary then says it was cancelled and, for more than one file,
 * how many made it, rather than reading as if the job had finished.
 */

import * as vscode from "vscode";

import {
  isConnectionProblemNode,
  type ConnectionProblemNode,
} from "../connectionProblemNode";
import { MAX_TRANSFER_BYTES, type ContentAdapter } from "./adapter";
import { type ContentCommandDeps } from "./contentCommands";
import { type ContentResult } from "./client";
import { localiseContentProblem, reportNoTarget } from "./messages";
import { describeContentProblem, type ContentProblem } from "./problems";
import {
  isDownloadable,
  isSafeLocalName,
  planDownloads,
  type SelectionPlan,
  type SkipReason,
} from "./transfer";
import { isContainer, type ContentItem } from "./types";
import {
  findExistingFolder,
  isOwnScheme,
  outermostItems,
  pathKey,
  planTreeUpload,
  sameNameIgnoringCase,
  uriListEntries,
  UPLOAD_CONFIRM_THRESHOLD,
  type LocalKind,
  type LocalTree,
  type UploadRules,
  type UploadSkipReason,
} from "./upload";

/** Registers the three commands. Every disposable goes on `context.subscriptions`. */
export function registerContentTransferCommands(
  context: vscode.ExtensionContext,
  deps: ContentCommandDeps,
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "pythonOnViya.uploadToContentFolder",
      (item?: ContentItem) => upload(deps, item),
    ),
    vscode.commands.registerCommand(
      "pythonOnViya.uploadFolderToContentFolder",
      (item?: ContentItem) => uploadFolder(deps, item),
    ),
    vscode.commands.registerCommand(
      "pythonOnViya.downloadContentItem",
      (
        item?: ContentItem,
        selected?: readonly (ContentItem | ConnectionProblemNode)[],
      ) => download(deps, item, selected),
    ),
  );
}

/** A view call's outcome, as both adapters' results satisfy it. */
export type TransferOutcome<T, P> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problem: P };

/**
 * What {@link uploadFiles}, {@link uploadFolders} and {@link downloadItems}
 * need from a view. `I` is an item in its tree, `S` what a file's bytes are
 * read from, `P` a problem.
 */
export interface TransferEndpoint<I, S, P> {
  /** Starts each log line, as `SAS Content` or `SAS Server`. */
  readonly logLabel: string;
  /** The largest file an upload sends. */
  readonly maxUploadBytes: number;
  /** Why a file over {@link maxUploadBytes} was not uploaded. */
  readonly uploadTooLarge: string;
  readonly log: vscode.LogOutputChannel;
  nameOf(item: I): string;
  /** Creates `name` in `folder` holding `bytes`. A name already taken is
   * refused, not overwritten. */
  createFile(
    folder: I,
    name: string,
    bytes: Uint8Array,
    signal: AbortSignal,
  ): Promise<TransferOutcome<unknown, P>>;
  /** The names a folder upload cannot send as they are. */
  readonly uploadRules: UploadRules;
  /** Whether the server treats `a` and `b` as the same folder name. */
  sameName(a: string, b: string): boolean;
  /** The folder already called `name` in `parent`, as {@link sameName}
   * matches it, or `undefined` when there is none (ADR-0051). */
  findFolder(
    parent: I,
    name: string,
    signal: AbortSignal,
  ): Promise<TransferOutcome<I | undefined, P>>;
  /** Creates a folder called `name` in `parent`. */
  createFolder(
    parent: I,
    name: string,
    signal: AbortSignal,
  ): Promise<TransferOutcome<I, P>>;
  /** Plans the download of the chosen items, as `planTreeDownloads` does. */
  planDownload(
    items: readonly I[],
    signal: AbortSignal,
  ): Promise<TransferOutcome<SelectionPlan<S>, P>>;
  readFile(
    source: S,
    signal: AbortSignal,
  ): Promise<TransferOutcome<Uint8Array, P>>;
  /** Why `item` cannot be downloaded at all, as a sentence for the user, or
   * `undefined` when it can. Checked before the folder picker opens. In a
   * multi-selection, an item with an objection is left out and reported. */
  downloadObjection(item: I): string | undefined;
  /** The problem as a sentence for the user. */
  problemMessage(problem: P): string;
  /** The problem as a log fragment. */
  describeProblem(problem: P): string;
  /** Reloads `folder` in the tree after an upload. */
  refresh(folder: I): void;
}

/** SAS Content's {@link TransferEndpoint}. Used by the commands and by the
 * drag-and-drop controller (16d). */
export function contentTransferEndpoint(
  deps: Pick<ContentCommandDeps, "log" | "refresh">,
  adapter: ContentAdapter,
): TransferEndpoint<ContentItem, string, ContentProblem> {
  // A folder's listing, kept for the one command or drop this endpoint serves, so a
  // merge lists each folder that was already there once, however many
  // folders it uploads into it. Folders the upload creates are never listed
  // (`uploadLocalItems`).
  const listings = new Map<
    ContentItem,
    Promise<ContentResult<readonly ContentItem[]>>
  >();
  return {
    logLabel: "SAS Content",
    maxUploadBytes: MAX_TRANSFER_BYTES,
    uploadTooLarge: vscode.l10n.t(
      "It is larger than the {0} MB SAS Viya accepts for one file.",
      String(MAX_TRANSFER_BYTES / (1024 * 1024)),
    ),
    log: deps.log,
    nameOf: (item) => item.name,
    createFile: (folder, name, bytes, signal) =>
      adapter.createFile(folder, name, signal, bytes),
    // Only `/` is known to be refused, and no local name holds it. SAS
    // Content's other name limits were not probed (phase-16.md, "Not
    // probed").
    uploadRules: { nameObjection: () => undefined },
    sameName: sameNameIgnoringCase,
    findFolder: async (parent, name, signal) => {
      let pending = listings.get(parent);
      if (pending === undefined) {
        pending = adapter.getChildItems(parent, signal);
        listings.set(parent, pending);
      }
      const listing = await pending;
      if (!listing.ok) return listing;
      return {
        ok: true,
        value: findExistingFolder(listing.value, name, {
          isFolder: isContainer,
          nameOf: (item) => item.name,
          sameName: sameNameIgnoringCase,
        }),
      };
    },
    createFolder: (parent, name, signal) =>
      adapter.createFolder(parent, name, signal),
    planDownload: (items, signal) => planDownloads(adapter, items, signal),
    readFile: async (href, signal) => {
      const result = await adapter.downloadFileContent(href, signal);
      return result.ok ? { ok: true, value: result.value.bytes } : result;
    },
    downloadObjection: (item) => {
      if (item.inRecycleBin === true) {
        return vscode.l10n.t(
          '"{0}" is in the Recycle Bin. Restore it to download it.',
          item.name,
        );
      }
      if (!isDownloadable(item)) {
        return vscode.l10n.t(
          '"{0}" can\'t be downloaded. Only files and folders can be.',
          item.name,
        );
      }
      if (!isSafeLocalName(item.name)) {
        return vscode.l10n.t(
          '"{0}" can\'t be saved under that name on this computer. Rename it in SAS Content first.',
          item.name,
        );
      }
      return undefined;
    },
    problemMessage: transferProblemMessage,
    describeProblem: describeContentProblem,
    refresh: (folder) => {
      deps.refresh(folder);
    },
  };
}

/** "Upload Files…" on a SAS Content folder. */
export async function upload(
  deps: ContentCommandDeps,
  folder: ContentItem | undefined,
): Promise<void> {
  const adapter = deps.adapter();
  if (adapter === undefined || folder === undefined) {
    reportNoTarget(adapter);
    return;
  }
  await uploadFiles(contentTransferEndpoint(deps, adapter), folder);
}

/** "Upload Folders…" on a SAS Content folder. */
export async function uploadFolder(
  deps: ContentCommandDeps,
  folder: ContentItem | undefined,
): Promise<void> {
  const adapter = deps.adapter();
  if (adapter === undefined || folder === undefined) {
    reportNoTarget(adapter);
    return;
  }
  await uploadFolders(contentTransferEndpoint(deps, adapter), folder);
}

/** "Download…" on a SAS Content file or folder, or on several (16c). */
export async function download(
  deps: ContentCommandDeps,
  item: ContentItem | undefined,
  selected?: readonly (ContentItem | ConnectionProblemNode)[],
): Promise<void> {
  const adapter = deps.adapter();
  if (adapter === undefined || item === undefined) {
    reportNoTarget(adapter);
    return;
  }
  // A failed folder's problem node can be selected with real items; it is
  // not an item, so it is not part of the download.
  const items = selectionOf<ContentItem | ConnectionProblemNode>(
    item,
    selected,
  ).filter((node): node is ContentItem => !isConnectionProblemNode(node));
  await downloadItems(contentTransferEndpoint(deps, adapter), items);
}

/**
 * What a tree's context-menu command acts on (16c): the whole selection when
 * the clicked item is part of it, otherwise the clicked item alone. VS Code
 * passes the clicked item first and the selection second. This is upstream's
 * `treeViewSelections` rule.
 */
export function selectionOf<T>(
  clicked: T,
  selected: readonly T[] | undefined,
): readonly T[] {
  return selected?.includes(clicked) === true ? selected : [clicked];
}

/** One file that did not transfer, and the localised reason. */
interface Failure {
  readonly name: string;
  readonly message: string;
}

/**
 * Picks one or more local files and creates each in `folder` with its bytes.
 * A name already taken in the folder is refused by the endpoint, not
 * overwritten.
 */
export async function uploadFiles<I, S, P>(
  endpoint: TransferEndpoint<I, S, P>,
  folder: I,
): Promise<void> {
  const folderName = endpoint.nameOf(folder);
  const picked = await vscode.window.showOpenDialog({
    title: vscode.l10n.t('Upload files to "{0}"', folderName),
    openLabel: vscode.l10n.t("Upload"),
    canSelectFiles: true,
    canSelectFolders: false,
    canSelectMany: true,
  });
  if (picked === undefined || picked.length === 0) return;

  const failures: Failure[] = [];
  let uploaded = 0;
  // Set inside the progress callback, which the compiler does not follow.
  let cancelled = false as boolean;
  const fail = (name: string, message: string, technical: string): void => {
    failures.push({ name, message });
    endpoint.log.error(
      vscode.l10n.t(
        '{0}: upload of "{1}" failed: {2}',
        endpoint.logLabel,
        name,
        technical,
      ),
    );
  };

  await withTransferProgress(
    vscode.l10n.t('Uploading to "{0}"', folderName),
    async (progress, signal) => {
      for (const [index, uri] of picked.entries()) {
        if (aborted(signal)) {
          cancelled = true;
          return;
        }
        const name = localName(uri);
        progress.report({
          message: vscode.l10n.t(
            "{0} ({1} of {2})",
            name,
            String(index + 1),
            String(picked.length),
          ),
          increment: 100 / picked.length,
        });

        const sent = await sendFile(
          endpoint,
          folder,
          uri,
          name,
          name,
          signal,
          fail,
        );
        if (sent === "cancelled") {
          cancelled = true;
          return;
        }
        if (sent === "sent") uploaded += 1;
      }
    },
  );

  endpoint.refresh(folder);

  if (cancelled) {
    let message: string;
    // `cancelled` is set only before a file starts or when its own upload was
    // aborted, so with one file picked nothing was uploaded, and there is no
    // count worth giving.
    if (picked.length === 1) {
      message = vscode.l10n.t('Upload to "{0}" cancelled.', folderName);
    } else if (failures.length === 0) {
      message = vscode.l10n.t(
        'Upload to "{0}" cancelled. {1} of {2} files were uploaded.',
        folderName,
        String(uploaded),
        String(picked.length),
      );
    } else {
      message = vscode.l10n.t(
        'Upload to "{0}" cancelled. {1} of {2} files were uploaded, and {3} could not be. See the Python on Viya log for details.',
        folderName,
        String(uploaded),
        String(picked.length),
        String(failures.length),
      );
    }
    void vscode.window.showInformationMessage(message);
    return;
  }

  const first = failures[0];
  if (first === undefined) {
    // No failure and no cancel: every picked file was uploaded.
    void vscode.window.showInformationMessage(
      uploaded === 1
        ? vscode.l10n.t('Uploaded 1 file to "{0}".', folderName)
        : vscode.l10n.t(
            'Uploaded {0} files to "{1}".',
            String(uploaded),
            folderName,
          ),
    );
    return;
  }
  let message: string;
  if (picked.length === 1) {
    message = vscode.l10n.t(
      'Could not upload "{0}". {1}',
      first.name,
      first.message,
    );
  } else if (failures.length === 1) {
    message = vscode.l10n.t(
      'Uploaded {0} of {1} files to "{2}". Could not upload "{3}". {4}',
      String(uploaded),
      String(picked.length),
      folderName,
      first.name,
      first.message,
    );
  } else {
    message = vscode.l10n.t(
      'Uploaded {0} of {1} files to "{2}". The rest could not be uploaded. See the Python on Viya log for details.',
      String(uploaded),
      String(picked.length),
      folderName,
    );
  }
  void vscode.window.showErrorMessage(message);
}

/** A local item's name as it is spelled on disk. `Uri.path` is already
 * decoded (only `toString()` percent-encodes). A trailing `/`, which a
 * dropped URI may carry, is not part of the name. */
function localName(uri: vscode.Uri): string {
  const path = uri.path.replace(/\/+$/, "");
  return path.slice(path.lastIndexOf("/") + 1);
}

/**
 * Reads `uri` and creates it as `name` in `folder`. A failure is passed to
 * `fail` under `label` (the name, or for a folder upload the path from the
 * target down). `"cancelled"` when the create was aborted by Cancel.
 */
async function sendFile<I, S, P>(
  endpoint: TransferEndpoint<I, S, P>,
  folder: I,
  uri: vscode.Uri,
  name: string,
  label: string,
  signal: AbortSignal,
  fail: (name: string, message: string, technical: string) => void,
): Promise<"sent" | "failed" | "cancelled"> {
  let bytes: Uint8Array;
  try {
    // `stat` first, so a file far over the limit is never read into
    // memory at all; the length is checked again after the read in case
    // the file grew in between.
    const stat = await vscode.workspace.fs.stat(uri);
    if (stat.size > endpoint.maxUploadBytes) {
      fail(label, endpoint.uploadTooLarge, `${String(stat.size)} bytes`);
      return "failed";
    }
    bytes = await vscode.workspace.fs.readFile(uri);
  } catch (error) {
    fail(
      label,
      vscode.l10n.t("It could not be read from this computer."),
      String(error),
    );
    return "failed";
  }
  if (bytes.byteLength > endpoint.maxUploadBytes) {
    fail(label, endpoint.uploadTooLarge, `${String(bytes.byteLength)} bytes`);
    return "failed";
  }

  const result = await endpoint.createFile(folder, name, bytes, signal);
  if (result.ok) return "sent";
  if (aborted(signal)) return "cancelled";
  fail(
    label,
    endpoint.problemMessage(result.problem),
    endpoint.describeProblem(result.problem),
  );
  return "failed";
}

/** What a `vscode.FileType` is to an upload. A link is a `link` unless
 * `follow`, when it is what it points at. */
function kindOfType(type: vscode.FileType, follow: boolean): LocalKind {
  if (!follow && (type & vscode.FileType.SymbolicLink) !== 0) return "link";
  if ((type & vscode.FileType.Directory) !== 0) return "folder";
  if ((type & vscode.FileType.File) !== 0) return "file";
  return "other";
}

/** The local disk as `src/content/upload.ts` reads it, through
 * `vscode.workspace.fs`, so a remote workspace's files are read where they
 * live. */
const localDisk: LocalTree<vscode.Uri> = {
  nameOf: localName,
  kindOf: async (uri) => {
    const kind = kindOfType((await vscode.workspace.fs.stat(uri)).type, true);
    // Following the link has already resolved it, so `link` cannot come back.
    return kind === "link" ? "other" : kind;
  },
  list: async (folder) =>
    (await vscode.workspace.fs.readDirectory(folder)).map(([name, type]) => ({
      name,
      kind: kindOfType(type, false),
      entry: vscode.Uri.joinPath(folder, name),
    })),
};

/** What VS Code puts on a drop from the OS file explorer or from its own
 * Explorer view (`DataTransfer.get`'s documentation). */
export const URI_LIST_MIME = "text/uri-list";

/**
 * The local files and folders a drop carries (16d), from its
 * {@link URI_LIST_MIME} item. A line that is not a URI is logged and left
 * out. So is a URI in one of this extension's own schemes (`isOwnScheme`):
 * a SAS Content or SAS Server item, which an upload does not copy between
 * the views. Such a drop was ignored before 16d, and still is. An item
 * inside another dropped item, or dropped twice, is left out
 * (`outermostItems`): it is uploaded once, in its folder.
 *
 * The URIs are not read here. {@link uploadLocalItems} reads them through
 * `vscode.workspace.fs`, so in a remote window a drag from VS Code's
 * Explorer is read on the remote machine, where those files live. Upstream
 * reads a drop's `fsPath` with Node's `fs`, which cannot. A drag from the
 * local OS file manager into a remote window is not handled: its `file:`
 * paths name the local machine but would be read on the remote one (not
 * tried; phase-16.md, 16d).
 */
export async function droppedLocalItems(
  dropped: vscode.DataTransferItem,
  log: vscode.LogOutputChannel,
  logLabel: string,
): Promise<vscode.Uri[]> {
  let text: string;
  try {
    text = await dropped.asString();
  } catch (error) {
    log.warn(
      vscode.l10n.t(
        "{0}: the dropped items could not be read: {1}",
        logLabel,
        String(error),
      ),
    );
    return [];
  }
  const uris: vscode.Uri[] = [];
  for (const entry of uriListEntries(text)) {
    let uri: vscode.Uri;
    try {
      // Strict, so a line with no scheme is refused rather than read as a
      // `file:` path.
      uri = vscode.Uri.parse(entry, true);
    } catch {
      log.warn(
        vscode.l10n.t(
          '{0}: a dropped item was left out: "{1}" is not a URI',
          logLabel,
          entry,
        ),
      );
      continue;
    }
    if (isOwnScheme(uri.scheme)) {
      log.debug(
        vscode.l10n.t(
          "{0}: handleDrop — {1} is an item from this extension's own views, not uploaded",
          logLabel,
          entry,
        ),
      );
      continue;
    }
    uris.push(uri);
  }
  return outermostItems(
    uris,
    (uri) => `${uri.scheme}://${uri.authority}${uri.path}`,
  );
}

/**
 * Picks one or more local folders and uploads each, with everything inside
 * it, into `folder` (16b).
 */
export async function uploadFolders<I, S, P>(
  endpoint: TransferEndpoint<I, S, P>,
  folder: I,
): Promise<void> {
  const picked = await vscode.window.showOpenDialog({
    title: vscode.l10n.t('Upload folders to "{0}"', endpoint.nameOf(folder)),
    openLabel: vscode.l10n.t("Upload"),
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: true,
  });
  if (picked === undefined || picked.length === 0) return;
  await uploadLocalItems(endpoint, folder, picked);
}

/** A placed folder: where it is in the target, and whether this upload
 * created it, in which case it holds nothing this upload did not put there
 * and need not be listed. */
interface Placed<I> {
  readonly item: I;
  readonly isNew: boolean;
}

/**
 * Uploads local files and folders into `target`: plans them
 * (`planTreeUpload`), asks first above {@link UPLOAD_CONFIRM_THRESHOLD}
 * files, then creates each folder — or merges into one already there of
 * that name, as {@link TransferEndpoint.sameName} matches it (ADR-0051) —
 * and sends each file into its folder.
 *
 * A folder that cannot be created or found fails, and nothing below it is
 * sent; its files count toward the total but not as uploaded, and the log
 * names each. Every other file is attempted, as {@link uploadFiles} does.
 */
export async function uploadLocalItems<I, S, P>(
  endpoint: TransferEndpoint<I, S, P>,
  target: I,
  roots: readonly vscode.Uri[],
): Promise<void> {
  const targetName = endpoint.nameOf(target);
  const plan = await withTransferProgress(
    vscode.l10n.t('Reading what to upload to "{0}"', targetName),
    (_progress, signal) =>
      planTreeUpload(localDisk, roots, endpoint.uploadRules, signal),
  );
  if (plan === undefined) {
    void vscode.window.showInformationMessage(
      vscode.l10n.t('Upload to "{0}" cancelled.', targetName),
    );
    return;
  }

  const total = plan.files.length;
  if (total > UPLOAD_CONFIRM_THRESHOLD) {
    const go = vscode.l10n.t("Upload");
    const answer = await vscode.window.showWarningMessage(
      vscode.l10n.t('Upload {0} files to "{1}"?', String(total), targetName),
      {
        modal: true,
        detail: vscode.l10n.t(
          "A folder that is already there is added to. A file that is already there is not replaced.",
        ),
      },
      go,
    );
    if (answer !== go) return;
  }

  for (const skip of plan.skipped) {
    endpoint.log.warn(
      vscode.l10n.t(
        '{0}: "{1}" was not uploaded: {2}',
        endpoint.logLabel,
        skip.path.join("/"),
        describeUploadSkip(skip.reason),
      ),
    );
  }
  const skipped = plan.skipped.length;

  const failures: Failure[] = [];
  let uploaded = 0;
  // Set inside the progress callback, which the compiler does not follow.
  let cancelled = false as boolean;
  const fail = (name: string, message: string, technical: string): void => {
    failures.push({ name, message });
    endpoint.log.error(
      vscode.l10n.t(
        '{0}: upload of "{1}" failed: {2}',
        endpoint.logLabel,
        name,
        technical,
      ),
    );
  };

  await withTransferProgress(
    vscode.l10n.t('Uploading to "{0}"', targetName),
    async (progress, signal) => {
      const placed = new Map<string, Placed<I>>([
        [pathKey([]), { item: target, isNew: false }],
      ]);
      // The folders this upload placed in each folder, so two local names
      // the server treats as one (`Data` and `data` on SAS Content) land in
      // the same folder rather than racing to create it. Keyed by the
      // placed parent itself, not its local path: `Sub` and `SUB` merged
      // into one folder share one list, so `Sub/x` and `SUB/X` merge too.
      const placedIn = new Map<Placed<I>, { name: string; at: Placed<I> }[]>();

      for (const path of plan.folders) {
        if (aborted(signal)) {
          cancelled = true;
          return;
        }
        const parent = placed.get(pathKey(path.slice(0, -1)));
        // Its parent failed, and was reported; nothing below it is sent.
        if (parent === undefined) continue;
        const name = path[path.length - 1] ?? "";
        progress.report({
          message: vscode.l10n.t("Creating {0}", path.join("/")),
        });
        const siblings = placedIn.get(parent) ?? [];
        let here = siblings.find((s) => endpoint.sameName(s.name, name))?.at;
        if (here === undefined && !parent.isNew) {
          const found = await endpoint.findFolder(parent.item, name, signal);
          if (!found.ok) {
            if (aborted(signal)) {
              cancelled = true;
              return;
            }
            fail(
              path.join("/"),
              endpoint.problemMessage(found.problem),
              endpoint.describeProblem(found.problem),
            );
            continue;
          }
          if (found.value !== undefined) {
            here = { item: found.value, isNew: false };
          }
        }
        if (here === undefined) {
          const made = await endpoint.createFolder(parent.item, name, signal);
          if (!made.ok) {
            if (aborted(signal)) {
              cancelled = true;
              return;
            }
            fail(
              path.join("/"),
              endpoint.problemMessage(made.problem),
              endpoint.describeProblem(made.problem),
            );
            continue;
          }
          here = { item: made.value, isNew: true };
        }
        placed.set(pathKey(path), here);
        siblings.push({ name, at: here });
        placedIn.set(parent, siblings);
      }

      for (const [index, file] of plan.files.entries()) {
        if (aborted(signal)) {
          cancelled = true;
          return;
        }
        const label = file.path.join("/");
        progress.report({
          message: vscode.l10n.t(
            "{0} ({1} of {2})",
            label,
            String(index + 1),
            String(total),
          ),
          increment: 100 / total,
        });
        const parent = placed.get(pathKey(file.path.slice(0, -1)));
        if (parent === undefined) {
          endpoint.log.warn(
            vscode.l10n.t(
              '{0}: "{1}" was not uploaded: its folder could not be created',
              endpoint.logLabel,
              label,
            ),
          );
          continue;
        }
        const sent = await sendFile(
          endpoint,
          parent.item,
          file.source,
          file.path[file.path.length - 1] ?? "",
          label,
          signal,
          fail,
        );
        if (sent === "cancelled") {
          cancelled = true;
          return;
        }
        if (sent === "sent") uploaded += 1;
      }
    },
  );

  endpoint.refresh(target);

  if (cancelled) {
    let message: string;
    if (total <= 1) {
      message = vscode.l10n.t('Upload to "{0}" cancelled.', targetName);
    } else if (failures.length === 0) {
      message = vscode.l10n.t(
        'Upload to "{0}" cancelled. {1} of {2} files were uploaded.',
        targetName,
        String(uploaded),
        String(total),
      );
    } else {
      message = vscode.l10n.t(
        'Upload to "{0}" cancelled. {1} of {2} files were uploaded, and {3} could not be. See the Python on Viya log for details.',
        targetName,
        String(uploaded),
        String(total),
        String(failures.length),
      );
    }
    void vscode.window.showInformationMessage(withLeftOut(message, skipped));
    return;
  }

  const first = failures[0];
  if (first === undefined && plan.folders.length === 0 && total === 0) {
    // Everything chosen was left out, so nothing at all was sent.
    void vscode.window.showErrorMessage(
      withLeftOut(
        vscode.l10n.t('Nothing was uploaded to "{0}".', targetName),
        skipped,
      ),
    );
    return;
  }
  if (first === undefined) {
    let summary: string;
    if (total === 0) {
      summary = vscode.l10n.t(
        'Uploaded to "{0}". There were no files, so only folders were added.',
        targetName,
      );
    } else if (uploaded === 1) {
      summary = vscode.l10n.t('Uploaded 1 file to "{0}".', targetName);
    } else {
      summary = vscode.l10n.t(
        'Uploaded {0} files to "{1}".',
        String(uploaded),
        targetName,
      );
    }
    void vscode.window.showInformationMessage(withLeftOut(summary, skipped));
    return;
  }
  let message: string;
  if (failures.length === 1 && total <= 1 && uploaded === 0) {
    message = vscode.l10n.t(
      'Could not upload "{0}". {1}',
      first.name,
      first.message,
    );
  } else if (failures.length === 1) {
    message = vscode.l10n.t(
      'Uploaded {0} of {1} files to "{2}". Could not upload "{3}". {4}',
      String(uploaded),
      String(total),
      targetName,
      first.name,
      first.message,
    );
  } else {
    message = vscode.l10n.t(
      'Uploaded {0} of {1} files to "{2}". The rest could not be uploaded. See the Python on Viya log for details.',
      String(uploaded),
      String(total),
      targetName,
    );
  }
  void vscode.window.showErrorMessage(withLeftOut(message, skipped));
}

/** One chosen item the download leaves out before planning, and why. */
interface Objection {
  readonly name: string;
  readonly reason: string;
}

/**
 * Picks a local folder and writes each of `items` into it under its own name
 * — a folder with everything below it. 13a downloaded one item; 16c passes a
 * multi-selection.
 *
 * In order: an item the endpoint objects to is refused, or with others chosen
 * left out and reported; the folder is picked; the download is planned
 * (`planTreeDownloads`), which drops an item already inside another chosen
 * folder; one question asks before replacing whatever of those names is
 * already there; then the folders are created and the files written.
 * Replacing a folder overwrites the files the download brings and leaves
 * everything else in it alone.
 */
export async function downloadItems<I, S, P>(
  endpoint: TransferEndpoint<I, S, P>,
  items: readonly I[],
): Promise<void> {
  const chosen: I[] = [];
  const objections: Objection[] = [];
  for (const item of items) {
    const reason = endpoint.downloadObjection(item);
    if (reason === undefined) chosen.push(item);
    else objections.push({ name: endpoint.nameOf(item), reason });
  }
  const [first] = chosen;
  if (first === undefined) {
    const [objection] = objections;
    if (objection === undefined) return;
    if (objections.length === 1) {
      void vscode.window.showErrorMessage(objection.reason);
      return;
    }
    for (const each of objections) {
      endpoint.log.warn(
        vscode.l10n.t(
          '{0}: "{1}" was not downloaded. {2}',
          endpoint.logLabel,
          each.name,
          each.reason,
        ),
      );
    }
    void vscode.window.showErrorMessage(
      vscode.l10n.t(
        "None of the {0} selected items can be downloaded. See the Python on Viya log for why.",
        String(objections.length),
      ),
    );
    return;
  }
  const firstName = endpoint.nameOf(first);
  const several = chosen.length > 1;

  const picked = await vscode.window.showOpenDialog({
    title: several
      ? vscode.l10n.t("Download {0} items", String(chosen.length))
      : vscode.l10n.t('Download "{0}"', firstName),
    openLabel: vscode.l10n.t("Download Here"),
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
  });
  const destination = picked?.[0];
  if (destination === undefined) return;

  const progressTitle = several
    ? vscode.l10n.t("Downloading {0} items", String(chosen.length))
    : vscode.l10n.t('Downloading "{0}"', firstName);
  // Set inside the progress callbacks, which the compiler does not follow.
  let cancelled = false as boolean;
  const planned = await withTransferProgress(
    progressTitle,
    async (_progress, signal) => {
      const result = await endpoint.planDownload(chosen, signal);
      if (aborted(signal)) cancelled = true;
      return result;
    },
  );
  if (cancelled) {
    void vscode.window.showInformationMessage(
      several
        ? vscode.l10n.t(
            "Download of {0} items cancelled.",
            String(chosen.length),
          )
        : vscode.l10n.t('Download of "{0}" cancelled.', firstName),
    );
    return;
  }
  if (!planned.ok) {
    endpoint.log.error(
      vscode.l10n.t(
        '{0}: download of "{1}" failed: {2}',
        endpoint.logLabel,
        several ? vscode.l10n.t("{0} items", String(chosen.length)) : firstName,
        endpoint.describeProblem(planned.problem),
      ),
    );
    const reason = endpoint.problemMessage(planned.problem);
    void vscode.window.showErrorMessage(
      several
        ? vscode.l10n.t(
            "Could not download {0} items. {1}",
            String(chosen.length),
            reason,
          )
        : vscode.l10n.t('Could not download "{0}". {1}', firstName, reason),
    );
    return;
  }
  const plan = planned.value;

  // What the summary names: the one item written, or how many. Two chosen
  // items where one holds the other write one.
  const only =
    plan.roots.length <= 1 ? (plan.roots[0] ?? firstName) : undefined;
  const count = String(plan.roots.length);

  const present: string[] = [];
  try {
    for (const root of plan.roots) {
      if (await exists(vscode.Uri.joinPath(destination, root))) {
        present.push(root);
      }
    }
  } catch (error) {
    endpoint.log.error(
      vscode.l10n.t(
        '{0}: download of "{1}" failed: {2}',
        endpoint.logLabel,
        only ?? firstName,
        String(error),
      ),
    );
    void vscode.window.showErrorMessage(
      only !== undefined
        ? vscode.l10n.t(
            'Could not download "{0}". The folder you chose could not be checked.',
            only,
          )
        : vscode.l10n.t(
            "Could not download {0} items. {1}",
            count,
            vscode.l10n.t("The folder you chose could not be checked."),
          ),
    );
    return;
  }
  const [firstPresent] = present;
  if (firstPresent !== undefined) {
    const replace = vscode.l10n.t("Replace");
    const answer = await vscode.window.showWarningMessage(
      present.length === 1
        ? vscode.l10n.t(
            '"{0}" already exists in the folder you chose. Replace it?',
            firstPresent,
          )
        : vscode.l10n.t(
            '"{0}" and {1} more already exist in the folder you chose. Replace them?',
            firstPresent,
            String(present.length - 1),
          ),
      {
        modal: true,
        detail: vscode.l10n.t(
          "Files with the same names are overwritten. Nothing else there is deleted.",
        ),
      },
      replace,
    );
    if (answer !== replace) return;
  }

  const failures: Failure[] = [];
  let written = 0;
  let total = 0;
  let skipped = 0;
  // Set inside the progress callback, which the compiler does not follow.
  let stopped = false as boolean;
  let folderFailed = false as boolean;
  const fail = (name: string, message: string, technical: string): void => {
    failures.push({ name, message });
    endpoint.log.error(
      vscode.l10n.t(
        '{0}: download of "{1}" failed: {2}',
        endpoint.logLabel,
        name,
        technical,
      ),
    );
  };

  await withTransferProgress(progressTitle, async (progress, signal) => {
    let current: readonly string[] = [];
    try {
      for (const folder of plan.folders) {
        if (aborted(signal)) {
          stopped = true;
          return;
        }
        current = folder;
        await vscode.workspace.fs.createDirectory(
          vscode.Uri.joinPath(destination, ...folder),
        );
      }
    } catch (error) {
      // Nothing is written once a folder fails. With one item that item is
      // named; with several, the log names the folder that failed.
      folderFailed = true;
      fail(
        only ?? current.join("/"),
        vscode.l10n.t("A folder could not be created on this computer."),
        String(error),
      );
      return;
    }

    // Counted only once the folders exist, so a download that stops before
    // then reports no file count and nothing left out.
    for (const objection of objections) {
      endpoint.log.warn(
        vscode.l10n.t(
          '{0}: "{1}" was not downloaded. {2}',
          endpoint.logLabel,
          objection.name,
          objection.reason,
        ),
      );
    }
    for (const skip of plan.skipped) {
      endpoint.log.warn(
        vscode.l10n.t(
          '{0}: "{1}" was not downloaded: {2}',
          endpoint.logLabel,
          skip.path.join("/"),
          describeSkip(skip.reason),
        ),
      );
    }
    skipped = objections.length + plan.skipped.length;
    total = plan.files.length;

    for (const [index, file] of plan.files.entries()) {
      if (aborted(signal)) {
        stopped = true;
        return;
      }
      const name = file.path.join("/");
      progress.report({
        message: vscode.l10n.t(
          "{0} ({1} of {2})",
          name,
          String(index + 1),
          String(total),
        ),
        increment: 100 / total,
      });

      const result = await endpoint.readFile(file.source, signal);
      if (!result.ok) {
        if (aborted(signal)) {
          stopped = true;
          return;
        }
        fail(
          name,
          endpoint.problemMessage(result.problem),
          endpoint.describeProblem(result.problem),
        );
        continue;
      }
      try {
        await vscode.workspace.fs.writeFile(
          vscode.Uri.joinPath(destination, ...file.path),
          result.value,
        );
        written += 1;
      } catch (error) {
        fail(
          name,
          vscode.l10n.t("It could not be written to this computer."),
          String(error),
        );
      }
    }
  });

  if (stopped) {
    let message: string;
    // `stopped` is set only before a file starts or when its own fetch was
    // aborted, so with one file or none nothing was downloaded, and there is
    // no count worth giving.
    if (total <= 1) {
      message =
        only !== undefined
          ? vscode.l10n.t('Download of "{0}" cancelled.', only)
          : vscode.l10n.t("Download of {0} items cancelled.", count);
    } else if (failures.length === 0) {
      message =
        only !== undefined
          ? vscode.l10n.t(
              'Download of "{0}" cancelled. {1} of {2} files were downloaded.',
              only,
              String(written),
              String(total),
            )
          : vscode.l10n.t(
              "Download of {0} items cancelled. {1} of {2} files were downloaded.",
              count,
              String(written),
              String(total),
            );
    } else {
      message =
        only !== undefined
          ? vscode.l10n.t(
              'Download of "{0}" cancelled. {1} of {2} files were downloaded, and {3} could not be. See the Python on Viya log for details.',
              only,
              String(written),
              String(total),
              String(failures.length),
            )
          : vscode.l10n.t(
              "Download of {0} items cancelled. {1} of {2} files were downloaded, and {3} could not be. See the Python on Viya log for details.",
              count,
              String(written),
              String(total),
              String(failures.length),
            );
    }
    void vscode.window.showInformationMessage(withLeftOut(message, skipped));
    return;
  }

  const firstFailure = failures[0];
  if (firstFailure !== undefined) {
    let message: string;
    if (folderFailed && only === undefined) {
      message = vscode.l10n.t(
        "Could not download {0} items. {1}",
        count,
        firstFailure.message,
      );
    } else if (total <= 1) {
      message = vscode.l10n.t(
        'Could not download "{0}". {1}',
        firstFailure.name,
        firstFailure.message,
      );
    } else if (failures.length === 1) {
      message =
        only !== undefined
          ? vscode.l10n.t(
              'Downloaded {0} of {1} files from "{2}". Could not download "{3}". {4}',
              String(written),
              String(total),
              only,
              firstFailure.name,
              firstFailure.message,
            )
          : vscode.l10n.t(
              'Downloaded {0} of {1} files from {2} items. Could not download "{3}". {4}',
              String(written),
              String(total),
              count,
              firstFailure.name,
              firstFailure.message,
            );
    } else {
      message =
        only !== undefined
          ? vscode.l10n.t(
              'Downloaded {0} of {1} files from "{2}". The rest could not be downloaded. See the Python on Viya log for details.',
              String(written),
              String(total),
              only,
            )
          : vscode.l10n.t(
              "Downloaded {0} of {1} files from {2} items. The rest could not be downloaded. See the Python on Viya log for details.",
              String(written),
              String(total),
              count,
            );
    }
    void vscode.window.showErrorMessage(withLeftOut(message, skipped));
    return;
  }
  // Nothing written and nothing skipped is a folder tree with no files in it:
  // its folders were still created, so it gets a summary like any other.
  let summary: string;
  if (written === 0 && skipped === 0) {
    summary =
      only !== undefined
        ? vscode.l10n.t(
            'Downloaded "{0}". It has no files, so only its folders were created.',
            only,
          )
        : vscode.l10n.t(
            "Downloaded {0} items. They have no files, so only their folders were created.",
            count,
          );
  } else if (written === 1) {
    summary =
      only !== undefined
        ? vscode.l10n.t('Downloaded 1 file from "{0}".', only)
        : vscode.l10n.t("Downloaded 1 file from {0} items.", count);
  } else {
    summary =
      only !== undefined
        ? vscode.l10n.t(
            'Downloaded {0} files from "{1}".',
            String(written),
            only,
          )
        : vscode.l10n.t(
            "Downloaded {0} files from {1} items.",
            String(written),
            count,
          );
  }
  const reveal = vscode.l10n.t("Show in Folder");
  const choice = await vscode.window.showInformationMessage(
    withLeftOut(summary, skipped),
    reveal,
  );
  if (choice === reveal) {
    await vscode.commands.executeCommand(
      "revealFileInOS",
      vscode.Uri.joinPath(destination, plan.roots[0] ?? firstName),
    );
  }
}

/**
 * Run `work` behind a cancellable notification, and return what it returns.
 * Cancel aborts the signal the adapter calls are given; the loops check it
 * between files, so a file already on the wire is abandoned and nothing
 * after it starts. Also used by a copy's paste (`contentCopy.ts`, 13b).
 */
export async function withTransferProgress<T>(
  title: string,
  work: (
    progress: vscode.Progress<{ message?: string; increment?: number }>,
    signal: AbortSignal,
  ) => Promise<T>,
): Promise<T> {
  return await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title,
      cancellable: true,
    },
    async (progress, token) => {
      const controller = new AbortController();
      const sub = token.onCancellationRequested(() => {
        controller.abort();
      });
      // A token cancelled already may deliver its event only later.
      if (token.isCancellationRequested) controller.abort();
      try {
        return await work(progress, controller.signal);
      } finally {
        sub.dispose();
      }
    },
  );
}

/** `signal.aborted`, read through a call so the compiler does not carry a
 * narrowing from one check across the `await` that can change it. */
function aborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

/**
 * Whether anything already exists at `uri` on local disk. `stat` rejects
 * `FileNotFound` for a missing path — the answer, not an error. Anything else
 * (a permission problem) is rethrown for the caller to report.
 */
async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch (error) {
    if (
      error instanceof vscode.FileSystemError &&
      error.code === "FileNotFound"
    ) {
      return false;
    }
    throw error;
  }
}

/**
 * {@link localiseContentProblem}, with two changes for a transfer:
 *
 * - Its `content-too-large` sentence is about opening a file in the editor,
 *   which a download is not.
 * - A refusal whose envelope put its sentence in `message` and nothing human
 *   in `details` quotes that sentence. The Files service's blocked-type
 *   refusal is shaped that way (Finding 13.8: `details` holds only `path:`),
 *   and "refused (HTTP 400)" alone would not tell the user why their file
 *   was turned away.
 */
export function transferProblemMessage(problem: ContentProblem): string {
  if (problem.code === "content-too-large") {
    return vscode.l10n.t(
      "It is larger than the {0} MB this extension downloads.",
      String(Math.floor(problem.limitBytes / (1024 * 1024))),
    );
  }
  if (
    problem.code === "content-rejected" &&
    problem.error.status === 400 &&
    problem.error.detail === undefined &&
    problem.error.message !== undefined
  ) {
    return vscode.l10n.t("SAS Viya refused it: {0}", problem.error.message);
  }
  return localiseContentProblem(problem);
}

/** `message`, then how many items a download or a copy left out, when any
 * were. */
export function withLeftOut(message: string, skipped: number): string {
  if (skipped === 0) return message;
  return skipped === 1
    ? vscode.l10n.t(
        "{0} 1 item was left out. See the Python on Viya log for which, and why.",
        message,
      )
    : vscode.l10n.t(
        "{0} {1} items were left out. See the Python on Viya log for which, and why.",
        message,
        String(skipped),
      );
}

function describeUploadSkip(reason: UploadSkipReason): string {
  switch (reason) {
    case "symbolic-link":
      return vscode.l10n.t(
        "it is a symbolic link, and an upload does not follow links inside a folder",
      );
    case "not-a-file":
      return vscode.l10n.t("it is neither a file nor a folder");
    case "unreadable":
      return vscode.l10n.t("it could not be read on this computer");
    case "name-too-long":
      return vscode.l10n.t(
        "its name is longer than the 255 bytes the SAS server allows",
      );
    case "name-trailing-space":
      return vscode.l10n.t(
        "its name ends in a space, which the SAS server would drop",
      );
  }
}

function describeSkip(reason: SkipReason): string {
  switch (reason) {
    case "not-a-file":
      return vscode.l10n.t("it is not a file");
    case "unsafe-name":
      return vscode.l10n.t(
        "its name can't be used for a file on this computer",
      );
    case "duplicate-name":
      return vscode.l10n.t(
        "another item downloaded into the same folder has that name",
      );
    case "already-listed":
      return vscode.l10n.t(
        "it is the same folder as one already downloaded elsewhere in the tree",
      );
    case "too-deep":
      return vscode.l10n.t(
        "it is nested too deeply to download; a link may loop back to a folder above it",
      );
    case "listing-truncated":
      return vscode.l10n.t(
        "only part of it was; the folder has more entries than can be listed, and the rest were left out",
      );
  }
}
