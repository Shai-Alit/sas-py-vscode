// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * What an upload of local folders will send — the `vscode`-free half of
 * **Upload Folders...** (16b), beside `transfer.ts`'s download planner. SAS
 * Content and the SAS Server view both upload through it.
 *
 * **This module must never import `vscode`.** The shell
 * (`src/content/contentTransfer.ts`) reads the disk through
 * `vscode.workspace.fs` behind a {@link LocalTree}, so every decision about
 * *what* is sent is unit-tested without a filesystem or a server.
 *
 * {@link planTreeUpload} walks each chosen local item into every folder to
 * create (or merge into) and every file to send, each as a path of names
 * relative to the target folder, parents before children. Nothing is sent
 * here.
 *
 * Left out and reported rather than failing the upload:
 *
 * - **A symbolic link inside a chosen folder** is never followed, so a link
 *   back up the tree cannot loop. A chosen item that is itself a link is
 *   followed: the user picked it.
 * - **Anything that is neither a file nor a folder**, such as a device or a
 *   socket.
 * - **A folder that cannot be listed**, with everything below it.
 * - **A name the target refuses or would change** ({@link UploadRules}): on
 *   the SAS Server, a name over 255 bytes, or one ending in a space, which
 *   the server drops without a word (Finding 16.3).
 *
 * A name already taken in the target is not decided here: the shell merges
 * into an existing folder of that name (ADR-0051), and a file whose name is
 * taken is refused by the server, as **Upload Files...** has it.
 *
 * A drop from the OS (16d) goes through the same planner. What the drop
 * carries is read by {@link uriListEntries}, and {@link isOwnScheme} keeps
 * this extension's own items out of it.
 */

/** What a local entry is. A symbolic link is reported as `link` whatever it
 * points at. */
export type LocalKind = "file" | "folder" | "link" | "other";

/** One entry in a local folder's listing. */
export interface LocalEntry<L> {
  readonly name: string;
  readonly kind: LocalKind;
  /** Where to read it from. */
  readonly entry: L;
}

/** What {@link planTreeUpload} needs from the local disk. `L` is a local
 * location, such as a `vscode.Uri`. */
export interface LocalTree<L> {
  nameOf(item: L): string;
  /** What a chosen item is, following a link: the user picked it. */
  kindOf(item: L): Promise<Exclude<LocalKind, "link">>;
  /** A folder's entries, not following links. Rejects when the folder
   * cannot be read. */
  list(folder: L): Promise<readonly LocalEntry<L>[]>;
}

/** Why a local entry was left out of an upload. */
export type UploadSkipReason =
  | "symbolic-link"
  | "not-a-file"
  | "unreadable"
  | "name-too-long"
  | "name-trailing-space";

/** One entry left out of an upload, for the summary and the log. */
export interface UploadSkip {
  /** Names from the target folder down to the entry. */
  readonly path: readonly string[];
  readonly reason: UploadSkipReason;
}

/** One file an upload sends. */
export interface UploadFile<L> {
  /** Names from the target folder down to the file, the file's last. */
  readonly path: readonly string[];
  readonly source: L;
}

/** Everything an upload will do, in order. */
export interface UploadPlan<L> {
  /** Folders to create or merge into, each before anything inside it. */
  readonly folders: readonly (readonly string[])[];
  readonly files: readonly UploadFile<L>[];
  readonly skipped: readonly UploadSkip[];
}

/** What a target refuses. */
export interface UploadRules {
  /** Why `name` cannot be sent as it is, or `undefined` when it can. */
  nameObjection(
    name: string,
  ):
    | Extract<UploadSkipReason, "name-too-long" | "name-trailing-space">
    | undefined;
}

/** Above this many files, an upload asks before it sends anything. Sean's
 * call, 2026-12-16: a folder holding thousands of files, such as a
 * `node_modules`, is easy to pick by mistake. */
export const UPLOAD_CONFIRM_THRESHOLD = 500;

/**
 * Walk `roots` — local files and folders, each placed directly in the target
 * — into an {@link UploadPlan}, or `undefined` once `signal` is aborted.
 * Never rejects: a folder that cannot be read is left out as `unreadable`,
 * and the rest of the plan stands.
 */
export async function planTreeUpload<L>(
  local: LocalTree<L>,
  roots: readonly L[],
  rules: UploadRules,
  signal?: AbortSignal,
): Promise<UploadPlan<L> | undefined> {
  const folders: (readonly string[])[] = [];
  const files: UploadFile<L>[] = [];
  const skipped: UploadSkip[] = [];
  const stopped = (): boolean => signal?.aborted === true;

  const visit = async (
    item: L,
    kind: LocalKind,
    parent: readonly string[],
    name: string,
  ): Promise<void> => {
    if (stopped()) return;
    const path = [...parent, name];
    const objection = rules.nameObjection(name);
    if (objection !== undefined) {
      skipped.push({ path, reason: objection });
      return;
    }
    switch (kind) {
      case "link":
        skipped.push({ path, reason: "symbolic-link" });
        return;
      case "other":
        skipped.push({ path, reason: "not-a-file" });
        return;
      case "file":
        files.push({ path, source: item });
        return;
      case "folder": {
        let entries: readonly LocalEntry<L>[];
        try {
          entries = await local.list(item);
        } catch {
          skipped.push({ path, reason: "unreadable" });
          return;
        }
        folders.push(path);
        // Sorted, in one fixed locale, so the plan and the progress do not
        // depend on the order the disk lists in or on the machine.
        const sorted = [...entries].sort((a, b) =>
          a.name.localeCompare(b.name, "en"),
        );
        for (const child of sorted) {
          await visit(child.entry, child.kind, path, child.name);
        }
        return;
      }
    }
  };

  for (const root of roots) {
    if (stopped()) return undefined;
    const name = local.nameOf(root);
    let kind: LocalKind;
    try {
      kind = await local.kindOf(root);
    } catch {
      skipped.push({ path: [name], reason: "unreadable" });
      continue;
    }
    await visit(root, kind, [], name);
  }
  return stopped() ? undefined : { folders, files, skipped };
}

/**
 * The existing folder among `children` that an upload of a folder called
 * `name` merges into (ADR-0051), or `undefined` when there is none. Only a
 * folder counts: on SAS Content a file and a folder may share a name
 * (Finding 16.2), and on the SAS Server a file in the way makes the folder's
 * create fail (Finding 16.1).
 */
export function findExistingFolder<I>(
  children: readonly I[],
  name: string,
  tree: {
    isFolder(item: I): boolean;
    nameOf(item: I): string;
    sameName(a: string, b: string): boolean;
  },
): I | undefined {
  return children.find(
    (child) => tree.isFolder(child) && tree.sameName(tree.nameOf(child), name),
  );
}

/** SAS Content compares folder names ignoring case (Finding 13.11). */
export function sameNameIgnoringCase(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** The key a path of names is kept under while an upload runs. */
export function pathKey(path: readonly string[]): string {
  return path.join("\u0000");
}

/**
 * The URIs a `text/uri-list` holds (16d), one per line, in order. VS Code
 * separates them with CRLF (`DataTransfer.get`'s documentation); a bare LF
 * is read too. Blank lines and `#` comment lines are left out (RFC 2483,
 * section 5). Nothing is parsed here.
 */
export function uriListEntries(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

/**
 * `items` in order, less any that lies inside another or repeats an earlier
 * one (16d), by `keyOf` (a location such as `scheme://authority/path`; a
 * trailing `/` is ignored). VS Code's Explorer lets a folder and something
 * inside it be dragged together: uploading both would send the inner item
 * twice, once in its folder and once beside it. Keys are compared exactly,
 * case included, as the drag source spells them.
 */
export function outermostItems<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
): T[] {
  const keys = items.map((item) => keyOf(item).replace(/\/+$/, ""));
  return items.filter((_item, index) => {
    const key = keys[index] ?? "";
    return !keys.some((other, at) =>
      other === key ? at < index : key.startsWith(`${other}/`),
    );
  });
}

/**
 * Whether `scheme` is one of this extension's own. Every one starts with
 * `pythonOnViya` (ADR-0040), and a scheme is compared ignoring case
 * (RFC 3986, section 3.1). A drop carries one when a SAS Content or SAS
 * Server item, or an editor open on one, is dragged. Reading it would copy
 * between the views, which an upload does not do (16d).
 */
export function isOwnScheme(scheme: string): boolean {
  return scheme.toLowerCase().startsWith("pythononviya");
}
