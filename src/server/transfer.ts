// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * What a download from the SAS Server view writes: the server's
 * {@link DownloadTree} for `src/content/transfer.ts`'s planner, which 13a
 * wrote for SAS Content and 13p-ii made generic.
 *
 * **This module must never import `vscode`.**
 *
 * An item is keyed by its path. Every listed item is a file or a folder
 * (Finding 13.22), so nothing is left out as `not-a-file`. A folder more than
 * {@link MAX_SERVER_DOWNLOAD_DEPTH} names deep is left out as `too-deep`:
 * the listing does not say which folders are symbolic links, so a link back
 * to a parent would otherwise be walked until the paths grew too long. Links
 * were not probed.
 */

import {
  planTreeDownload,
  planTreeDownloads,
  type DownloadPlan,
  type DownloadTree,
  type SelectionPlan,
} from "../content/transfer";
import { type UploadRules } from "../content/upload";
import {
  type CallOptions,
  type ServerAdapter,
  type ServerFailure,
  type ServerResult,
} from "./adapter";
import { joinServerPath } from "./path";
import { type ServerItem } from "./types";

/** The deepest folder a download walks into, counting the chosen item as
 * one. */
export const MAX_SERVER_DOWNLOAD_DEPTH = 32;

/** What the tree needs from an adapter. */
export type ServerListingAdapter = Pick<ServerAdapter, "getChildren">;

/** The SAS Server view's {@link DownloadTree}. A listing cut short at the
 * adapter's page limit is downloaded as far as it was listed, and the folder
 * is reported as `listing-truncated` so the summary says something was left
 * out. */
export function serverDownloadTree(
  adapter: ServerListingAdapter,
): DownloadTree<ServerItem, ServerItem, ServerFailure> {
  return {
    nameOf: (item) => item.name,
    isFolder: (item) => item.isDirectory,
    itemKey: (item) => item.path,
    // Asked only of an item `isFolder` said no to, and every such item is a
    // file with its own `getFile` link.
    fileSource: (item) => item,
    listChildren: async (folder, signal) => {
      const options: CallOptions = signal === undefined ? {} : { signal };
      const listing = await adapter.getChildren(folder, options);
      return listing.ok
        ? {
            ok: true,
            value: listing.value.items,
            truncated: listing.value.truncated,
          }
        : listing;
    },
    maxDepth: MAX_SERVER_DOWNLOAD_DEPTH,
  };
}

/** The longest name, in UTF-8 bytes, the SAS server creates (Finding 16.3:
 * 255 bytes was created, 256 refused with `errorCode 5455`). */
export const MAX_SERVER_NAME_BYTES = 255;

/**
 * What a folder upload cannot send to the SAS server as it is (Finding
 * 16.3): a name over {@link MAX_SERVER_NAME_BYTES}, which the server refuses
 * without saying why, and a name ending in a space, which it creates without
 * the space, so the item would land under another name. Only ASCII names
 * were probed; the limit is counted in UTF-8 bytes, as the file system under
 * the server counts it.
 */
export const serverUploadRules: UploadRules = {
  nameObjection: (name) => {
    if (new TextEncoder().encode(name).byteLength > MAX_SERVER_NAME_BYTES) {
      return "name-too-long";
    }
    if (name.endsWith(" ")) return "name-trailing-space";
    return undefined;
  },
};

/**
 * The folder already called `name` in `parent`, read by its path rather than
 * found in a listing, or `undefined` when there is none (ADR-0051):
 *
 * - A listing hides names starting with `.` unless the view shows hidden
 *   files, and a read by path finds them either way (Finding 16.5). A
 *   re-run of an upload holding `.git` or `.vscode` must merge into them.
 * - The server's names are case-sensitive (Finding 16.1), and so is a path.
 * - One read per folder, never a listing of the parent cut short at the
 *   view's page limit.
 *
 * A file at that path is not a folder to merge into: the create that
 * follows fails with the server's `409` and is reported. A missing path is
 * `path-not-found` (Finding 16.5's `404`), which means "none".
 */
export async function findServerFolder(
  adapter: Pick<ServerAdapter, "stat">,
  parent: ServerItem,
  name: string,
  signal?: AbortSignal,
): Promise<ServerResult<ServerItem | undefined>> {
  const options: CallOptions = signal === undefined ? {} : { signal };
  const found = await adapter.stat(joinServerPath(parent.path, name), options);
  if (found.ok) {
    return {
      ok: true,
      value: found.value.isDirectory ? found.value : undefined,
    };
  }
  return found.problem.code === "path-not-found"
    ? { ok: true, value: undefined }
    : found;
}

/** Whether **Upload Files...** and **Upload Folders...** are offered on
 * `item`, and so whether a drop from the OS lands in it (16d): a folder the
 * server does not mark read-only (Finding 13.34). This mirrors those
 * commands' `when` clause in `package.json`. */
export function acceptsServerUpload(item: ServerItem): boolean {
  return item.isDirectory && !item.readOnly;
}

/** Whether the SAS server treats two names as one: only when they are
 * identical (Finding 16.1). */
export function sameServerName(a: string, b: string): boolean {
  return a === b;
}

/** Plans the download of `item` from the SAS server. */
export async function planServerDownload(
  adapter: ServerListingAdapter,
  item: ServerItem,
  signal?: AbortSignal,
): Promise<ServerResult<DownloadPlan<ServerItem>>> {
  return await planTreeDownload(serverDownloadTree(adapter), item, signal);
}

/** Plans the download of several chosen items from the SAS server (16c). */
export async function planServerDownloads(
  adapter: ServerListingAdapter,
  items: readonly ServerItem[],
  signal?: AbortSignal,
): Promise<ServerResult<SelectionPlan<ServerItem>>> {
  return await planTreeDownloads(serverDownloadTree(adapter), items, signal);
}
