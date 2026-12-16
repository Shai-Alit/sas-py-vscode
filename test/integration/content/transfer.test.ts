// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import * as vscode from "vscode";

import {
  MAX_TRANSFER_BYTES,
  type ContentAdapter,
  type FileContent,
} from "../../../src/content/adapter";
import type { ContentResult } from "../../../src/content/client";
import type { ContentCommandDeps } from "../../../src/content/contentCommands";
import { CONTENT_VIEW_ID } from "../../../src/content/contentExplorer";
import {
  download,
  upload,
  uploadFolder,
} from "../../../src/content/contentTransfer";
import type { ContentItem } from "../../../src/content/types";
import type { ConnectionProblemNode } from "../../../src/connectionProblemNode";

/**
 * Upload and download (13a) — the `vscode` shell in `contentTransfer.ts`,
 * driven with a stub adapter against a real temporary directory, the same
 * direct-construction pattern `cutPaste.test.ts` uses. The dialogs and
 * notifications are stubbed; `vscode.workspace.fs` is the real one (the API
 * freezes it), so a local-disk failure is made with a real path that cannot be
 * written. A test that cancels swaps the progress notification for one whose
 * Cancel it presses itself, through `Harness.cancel`.
 */

const folder: ContentItem = {
  id: "dest",
  name: "Destination",
  type: "child",
  contentType: "folder",
  uri: "/folders/folders/dest",
  links: [
    { rel: "members", href: "/folders/folders/dest/members", method: "GET" },
  ],
};

const file: ContentItem = {
  id: "m1",
  name: "model.py",
  type: "child",
  contentType: "file",
  uri: "/files/files/f1",
  links: [],
};

interface Harness {
  deps: ContentCommandDeps;
  refreshed: (ContentItem | undefined)[];
  errors: string[];
  warns: string[];
  info: string[];
  warnings: string[];
  errorToasts: string[];
  /** What the stubbed open dialog returns. */
  pick: vscode.Uri[] | undefined;
  /** What the stubbed warning modal answers. */
  confirm: string | undefined;
  /** What the stubbed information message answers. */
  infoAnswer: string | undefined;
  /** Commands run through `vscode.commands.executeCommand`, with their argument. */
  commands: { command: string; arg: unknown }[];
  dialogs: number;
  /** Replace the progress notification with one `cancel` can cancel. */
  fakeProgress: boolean;
  /** Press Cancel on the faked progress notification. */
  cancel: () => void;
}

function harness(adapter: Partial<ContentAdapter> | undefined): Harness {
  const holder: Harness = {
    refreshed: [],
    errors: [],
    warns: [],
    info: [],
    warnings: [],
    errorToasts: [],
    pick: undefined,
    confirm: undefined,
    infoAnswer: undefined,
    commands: [],
    dialogs: 0,
    fakeProgress: false,
    cancel: () => {
      throw new Error("set fakeProgress to cancel");
    },
    deps: undefined as unknown as ContentCommandDeps,
  };
  const log = {
    error: (message: string) => holder.errors.push(message),
    warn: (message: string) => holder.warns.push(message),
    info: () => undefined,
    debug: () => undefined,
    trace: () => undefined,
    append: () => undefined,
    appendLine: () => undefined,
  } as unknown as vscode.LogOutputChannel;
  holder.deps = {
    adapter: () => adapter as ContentAdapter | undefined,
    activeEndpoint: () => "https://a.example.com",
    refresh: (item) => {
      holder.refreshed.push(item);
    },
    reveal: () => Promise.resolve(),
    log,
    viewId: CONTENT_VIEW_ID,
  };
  return holder;
}

/** Stubs the dialog and notification functions for the life of `body`. */
async function withStubs(
  holder: Harness,
  body: () => Promise<void>,
): Promise<void> {
  const win = vscode.window as unknown as Record<string, unknown>;
  const cmds = vscode.commands as unknown as Record<string, unknown>;
  const names = [
    "showOpenDialog",
    "showInformationMessage",
    "showWarningMessage",
    "showErrorMessage",
    "withProgress",
  ] as const;
  const originals = names.map((name) => win[name]);
  const originalExecute = cmds.executeCommand;
  cmds.executeCommand = (command: string, arg: unknown) => {
    holder.commands.push({ command, arg });
    return Promise.resolve(undefined);
  };
  if (holder.fakeProgress) {
    const listeners: (() => void)[] = [];
    const token = {
      isCancellationRequested: false,
      onCancellationRequested: (listener: () => void) => {
        listeners.push(listener);
        return { dispose: () => undefined };
      },
    };
    holder.cancel = () => {
      token.isCancellationRequested = true;
      listeners.forEach((listener) => {
        listener();
      });
    };
    win.withProgress = (
      _options: unknown,
      task: (progress: unknown, token: unknown) => Promise<unknown>,
    ) => task({ report: () => undefined }, token);
  }
  win.showOpenDialog = () => {
    holder.dialogs += 1;
    return Promise.resolve(holder.pick);
  };
  win.showInformationMessage = (message: string) => {
    holder.info.push(message);
    return Promise.resolve(holder.infoAnswer);
  };
  win.showWarningMessage = (message: string) => {
    holder.warnings.push(message);
    return Promise.resolve(holder.confirm);
  };
  win.showErrorMessage = (message: string) => {
    holder.errorToasts.push(message);
    return Promise.resolve(undefined);
  };
  try {
    await body();
  } finally {
    names.forEach((name, i) => {
      win[name] = originals[i];
    });
    cmds.executeCommand = originalExecute;
  }
}

function ok<T>(value: T): ContentResult<T> {
  return { ok: true, value };
}

/** What the adapter returns for a request its signal aborted. */
function abortedResult<T>(): ContentResult<T> {
  return {
    ok: false,
    reason: "aborted",
    problem: { code: "content-unreachable", detail: "aborted" },
  };
}

function bytesOf(text: string): FileContent {
  return {
    bytes: new TextEncoder().encode(text),
    etag: undefined,
    contentType: undefined,
  };
}

describe("SAS Content upload and download (13a)", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pyviya-transfer-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  describe("upload", () => {
    it("creates each picked file with its bytes, refreshes the folder, and says how many", async () => {
      fs.writeFileSync(path.join(dir, "a.py"), "print('a')\n");
      fs.writeFileSync(path.join(dir, "b.csv"), Buffer.from([0, 255, 10]));
      const created: { name: string; bytes: number[] }[] = [];
      const holder = harness({
        createFile: (_parent, name, _signal, content) => {
          created.push({ name, bytes: [...(content ?? [])] });
          return Promise.resolve(ok({ ...file, name }));
        },
      });
      holder.pick = [
        vscode.Uri.file(path.join(dir, "a.py")),
        vscode.Uri.file(path.join(dir, "b.csv")),
      ];

      await withStubs(holder, () => upload(holder.deps, folder));

      assert.deepEqual(created, [
        { name: "a.py", bytes: [...new TextEncoder().encode("print('a')\n")] },
        { name: "b.csv", bytes: [0, 255, 10] },
      ]);
      assert.deepEqual(holder.refreshed, [folder]);
      assert.deepEqual(holder.info, ['Uploaded 2 files to "Destination".']);
      assert.deepEqual(holder.errorToasts, []);
    });

    it("names an uploaded file as it is spelled on disk, not percent-encoded", async () => {
      // `Uri.path` is the decoded path; only `toString()` percent-encodes.
      const name = "My résumé 100%.py";
      fs.writeFileSync(path.join(dir, name), "x");
      const created: string[] = [];
      const holder = harness({
        createFile: (_parent, newName) => {
          created.push(newName);
          return Promise.resolve(ok({ ...file, name: newName }));
        },
      });
      holder.pick = [vscode.Uri.file(path.join(dir, name))];

      await withStubs(holder, () => upload(holder.deps, folder));

      assert.deepEqual(created, [name]);
    });

    it("keeps going after one file fails, then reports the count and logs the failure", async () => {
      fs.writeFileSync(path.join(dir, "taken.py"), "x");
      fs.writeFileSync(path.join(dir, "free.py"), "y");
      const attempted: string[] = [];
      const holder = harness({
        createFile: (_parent, name) => {
          attempted.push(name);
          return Promise.resolve(
            name === "taken.py"
              ? {
                  ok: false,
                  reason: "taken",
                  problem: {
                    code: "content-name-rejected",
                    message: 'An item named "taken.py" already exists.',
                  },
                }
              : ok({ ...file, name }),
          );
        },
      });
      holder.pick = [
        vscode.Uri.file(path.join(dir, "taken.py")),
        vscode.Uri.file(path.join(dir, "free.py")),
      ];

      await withStubs(holder, () => upload(holder.deps, folder));

      assert.deepEqual(attempted, ["taken.py", "free.py"]);
      assert.equal(holder.errorToasts.length, 1);
      assert.match(
        holder.errorToasts[0] ?? "",
        /Uploaded 1 of 2 files to "Destination"\. Could not upload "taken\.py"\. That name can't be used\./,
      );
      assert.equal(holder.errors.length, 1);
      assert.match(holder.errors[0] ?? "", /taken\.py/);
    });

    it("quotes the service's own sentence when a single file is refused as a blocked type", async () => {
      fs.writeFileSync(path.join(dir, "tool.exe"), "MZ");
      const holder = harness({
        createFile: () =>
          Promise.resolve({
            ok: false,
            reason: "blocked",
            problem: {
              code: "content-rejected",
              error: {
                status: 400,
                message:
                  'The file "tool.exe" has a file type of "application/x-msdownload", which is blocked.',
              },
            },
          }),
      });
      holder.pick = [vscode.Uri.file(path.join(dir, "tool.exe"))];

      await withStubs(holder, () => upload(holder.deps, folder));

      assert.equal(holder.errorToasts.length, 1);
      assert.match(holder.errorToasts[0] ?? "", /Could not upload "tool\.exe"/);
      assert.match(holder.errorToasts[0] ?? "", /which is blocked/);
    });

    it("reports a file that cannot be read from disk without calling the adapter", async () => {
      const holder = harness({
        createFile: () => {
          throw new Error("createFile should not be called");
        },
      });
      holder.pick = [vscode.Uri.file(path.join(dir, "missing.py"))];

      await withStubs(holder, () => upload(holder.deps, folder));

      assert.match(holder.errorToasts[0] ?? "", /could not be read/);
    });

    it("refuses a file over the limit from its size alone, without reading or sending it", async () => {
      // Sparse: the size is set without writing the bytes.
      const big = path.join(dir, "big.bin");
      fs.closeSync(fs.openSync(big, "w"));
      fs.truncateSync(big, MAX_TRANSFER_BYTES + 1);
      const holder = harness({
        createFile: () => {
          throw new Error("createFile should not be called");
        },
      });
      holder.pick = [vscode.Uri.file(big)];

      await withStubs(holder, () => upload(holder.deps, folder));

      assert.deepEqual(holder.errorToasts, [
        'Could not upload "big.bin". It is larger than the 100 MB SAS Viya accepts for one file.',
      ]);
      assert.equal(holder.errors.length, 1);
      assert.match(holder.errors[0] ?? "", /104857601 bytes/);
    });

    it("sends the rest to the log when more than one file fails", async () => {
      for (const name of ["a.py", "b.py", "c.py"]) {
        fs.writeFileSync(path.join(dir, name), name);
      }
      const holder = harness({
        createFile: (_parent, name) =>
          Promise.resolve(
            name === "b.py"
              ? ok({ ...file, name })
              : {
                  ok: false,
                  reason: "taken",
                  problem: {
                    code: "content-name-rejected",
                    message: `An item named "${name}" already exists.`,
                  },
                },
          ),
      });
      holder.pick = ["a.py", "b.py", "c.py"].map((name) =>
        vscode.Uri.file(path.join(dir, name)),
      );

      await withStubs(holder, () => upload(holder.deps, folder));

      assert.deepEqual(holder.errorToasts, [
        'Uploaded 1 of 3 files to "Destination". The rest could not be uploaded. See the Python on Viya log for details.',
      ]);
      assert.equal(holder.errors.length, 2);
    });

    it("stops at a cancel, starts nothing after it, and says it was cancelled", async () => {
      for (const name of ["a.py", "b.py", "c.py"]) {
        fs.writeFileSync(path.join(dir, name), name);
      }
      const attempted: string[] = [];
      const holder = harness({
        createFile: (_parent, name, signal) => {
          attempted.push(name);
          if (name === "b.py") {
            holder.cancel();
            assert.equal(signal?.aborted, true);
            return Promise.resolve(abortedResult<ContentItem>());
          }
          return Promise.resolve(ok({ ...file, name }));
        },
      });
      holder.fakeProgress = true;
      holder.pick = ["a.py", "b.py", "c.py"].map((name) =>
        vscode.Uri.file(path.join(dir, name)),
      );

      await withStubs(holder, () => upload(holder.deps, folder));

      assert.deepEqual(attempted, ["a.py", "b.py"]);
      assert.deepEqual(holder.errorToasts, []);
      assert.deepEqual(holder.errors, []);
      assert.deepEqual(holder.info, [
        'Upload to "Destination" cancelled. 1 of 3 files were uploaded.',
      ]);
      assert.deepEqual(holder.refreshed, [folder]);
    });

    it("says only that a single-file upload was cancelled, with no count", async () => {
      fs.writeFileSync(path.join(dir, "a.py"), "a");
      const holder = harness({
        createFile: () => {
          holder.cancel();
          return Promise.resolve(abortedResult<ContentItem>());
        },
      });
      holder.fakeProgress = true;
      holder.pick = [vscode.Uri.file(path.join(dir, "a.py"))];

      await withStubs(holder, () => upload(holder.deps, folder));

      assert.deepEqual(holder.errorToasts, []);
      assert.deepEqual(holder.info, ['Upload to "Destination" cancelled.']);
    });

    it("does nothing when the dialog is dismissed", async () => {
      const holder = harness({
        createFile: () => {
          throw new Error("createFile should not be called");
        },
      });
      holder.pick = undefined;

      await withStubs(holder, () => upload(holder.deps, folder));

      assert.equal(holder.dialogs, 1);
      assert.deepEqual(holder.refreshed, []);
      assert.deepEqual(holder.info, []);
      assert.deepEqual(holder.errorToasts, []);
    });

    it("asks the user to sign in, without a dialog, when there is no session", async () => {
      const holder = harness(undefined);

      await withStubs(holder, () => upload(holder.deps, folder));

      assert.equal(holder.dialogs, 0);
      assert.match(holder.errorToasts[0] ?? "", /Sign in to SAS Viya/);
    });
  });

  describe("upload folders (16b)", () => {
    function subFolder(parent: ContentItem, name: string): ContentItem {
      return { ...folder, id: `${parent.id}/${name}`, name };
    }

    it("merges into a folder of the same name ignoring case, and creates what is missing", async () => {
      const proj = path.join(dir, "proj");
      fs.mkdirSync(path.join(proj, "sub"), { recursive: true });
      fs.mkdirSync(path.join(proj, "sub2"));
      fs.writeFileSync(path.join(proj, "a.txt"), "A");
      fs.writeFileSync(path.join(proj, "sub", "b.txt"), "B");
      fs.writeFileSync(path.join(proj, "sub2", "c.txt"), "C");
      const existing = subFolder(folder, "PROJ");
      const calls: string[] = [];
      const holder = harness({
        getChildItems: (parent) => {
          calls.push(`list ${parent.id}`);
          // A file of the same name does not count: only a folder is merged
          // into (Finding 16.2).
          return Promise.resolve(
            ok(parent === folder ? [{ ...file, name: "proj" }, existing] : []),
          );
        },
        createFolder: (parent, name) => {
          calls.push(`folder ${parent.id} ${name}`);
          return Promise.resolve(ok(subFolder(parent, name)));
        },
        createFile: (parent, name) => {
          calls.push(`file ${parent.id} ${name}`);
          return Promise.resolve(ok({ ...file, name }));
        },
      });
      holder.pick = [vscode.Uri.file(proj)];

      await withStubs(holder, () => uploadFolder(holder.deps, folder));

      // `PROJ` is listed once for both of its new folders.
      assert.deepEqual(calls, [
        "list dest",
        "list dest/PROJ",
        "folder dest/PROJ sub",
        "folder dest/PROJ sub2",
        "file dest/PROJ a.txt",
        "file dest/PROJ/sub b.txt",
        "file dest/PROJ/sub2 c.txt",
      ]);
      assert.deepEqual(holder.info, ['Uploaded 3 files to "Destination".']);
      assert.deepEqual(holder.refreshed, [folder]);
    });

    it("stops at a cancel, sends nothing after it, and says how many made it", async () => {
      const proj = path.join(dir, "proj");
      fs.mkdirSync(proj);
      for (const name of ["a.txt", "b.txt", "c.txt"]) {
        fs.writeFileSync(path.join(proj, name), name);
      }
      const sent: string[] = [];
      const holder = harness({
        getChildItems: () => Promise.resolve(ok([])),
        createFolder: (parent, name) =>
          Promise.resolve(ok(subFolder(parent, name))),
        createFile: (_parent, name) => {
          sent.push(name);
          if (name === "b.txt") holder.cancel();
          return Promise.resolve(
            name === "b.txt" ? abortedResult<ContentItem>() : ok(file),
          );
        },
      });
      holder.fakeProgress = true;
      holder.pick = [vscode.Uri.file(proj)];

      await withStubs(holder, () => uploadFolder(holder.deps, folder));

      assert.deepEqual(sent, ["a.txt", "b.txt"]);
      assert.deepEqual(holder.info, [
        'Upload to "Destination" cancelled. 1 of 3 files were uploaded.',
      ]);
    });

    it("says only that it was cancelled when Cancel comes while the folders are being read", async () => {
      const proj = path.join(dir, "proj");
      fs.mkdirSync(proj);
      fs.writeFileSync(path.join(proj, "a.txt"), "A");
      const holder = harness({});
      holder.fakeProgress = true;
      holder.pick = [vscode.Uri.file(proj)];

      await withStubs(holder, async () => {
        holder.cancel();
        await uploadFolder(holder.deps, folder);
      });

      assert.deepEqual(holder.info, ['Upload to "Destination" cancelled.']);
      assert.deepEqual(holder.refreshed, []);
    });

    it("creates the folders of a tree with no files, and says there were none", async () => {
      fs.mkdirSync(path.join(dir, "empty", "inner"), { recursive: true });
      const made: string[] = [];
      const holder = harness({
        getChildItems: () => Promise.resolve(ok([])),
        createFolder: (parent, name) => {
          made.push(name);
          return Promise.resolve(ok(subFolder(parent, name)));
        },
      });
      holder.pick = [vscode.Uri.file(path.join(dir, "empty"))];

      await withStubs(holder, () => uploadFolder(holder.deps, folder));

      assert.deepEqual(made, ["empty", "inner"]);
      assert.deepEqual(holder.info, [
        'Uploaded to "Destination". There were no files, so only folders were added.',
      ]);
    });

    it("reports a folder whose listing fails, and sends nothing into it", async () => {
      const proj = path.join(dir, "proj");
      fs.mkdirSync(proj);
      fs.writeFileSync(path.join(proj, "a.txt"), "A");
      let created = 0;
      const holder = harness({
        getChildItems: () =>
          Promise.resolve<ContentResult<readonly ContentItem[]>>({
            ok: false,
            reason: "refused",
            problem: {
              code: "content-rejected",
              error: { status: 403, message: "Forbidden" },
            },
          }),
        createFile: () => {
          created += 1;
          return Promise.resolve(ok(file));
        },
      });
      holder.pick = [vscode.Uri.file(proj)];

      await withStubs(holder, () => uploadFolder(holder.deps, folder));

      assert.equal(created, 0);
      assert.match(holder.errorToasts[0] ?? "", /^Could not upload "proj"\. /);
      assert.match(holder.errors[0] ?? "", /^SAS Content: upload of "proj"/);
      assert.match(
        holder.warns[0] ?? "",
        /^SAS Content: "proj\/a\.txt" was not uploaded: its folder could not be created/,
      );
    });

    it("puts two chosen folders of one name into one folder, created once", async () => {
      for (const side of ["one", "two"]) {
        fs.mkdirSync(path.join(dir, side, "proj"), { recursive: true });
        fs.writeFileSync(path.join(dir, side, "proj", `${side}.txt`), side);
      }
      const calls: string[] = [];
      const holder = harness({
        getChildItems: (parent) => {
          calls.push(`list ${parent.id}`);
          return Promise.resolve(ok([]));
        },
        createFolder: (parent, name) => {
          calls.push(`folder ${parent.id} ${name}`);
          return Promise.resolve(ok(subFolder(parent, name)));
        },
        createFile: (parent, name) => {
          calls.push(`file ${parent.id} ${name}`);
          return Promise.resolve(ok({ ...file, name }));
        },
      });
      holder.pick = [
        vscode.Uri.file(path.join(dir, "one", "proj")),
        vscode.Uri.file(path.join(dir, "two", "proj")),
      ];

      await withStubs(holder, () => uploadFolder(holder.deps, folder));

      assert.deepEqual(calls, [
        "list dest",
        "folder dest proj",
        "file dest/proj one.txt",
        "file dest/proj two.txt",
      ]);
      assert.deepEqual(holder.info, ['Uploaded 2 files to "Destination".']);
    });

    it("merges a subfolder reached through two spellings of one merged folder", async () => {
      // `Sub` and `SUB` merge into one new folder; `Sub/x` and `SUB/X` must
      // then merge as well, not create `X` beside `x` (a 409 on SAS Content,
      // Finding 13.11). Two chosen roots, so the test runs on a
      // case-insensitive file system too.
      fs.mkdirSync(path.join(dir, "one", "Sub", "x"), { recursive: true });
      fs.mkdirSync(path.join(dir, "two", "SUB", "X"), { recursive: true });
      fs.writeFileSync(path.join(dir, "one", "Sub", "x", "a.txt"), "A");
      fs.writeFileSync(path.join(dir, "two", "SUB", "X", "b.txt"), "B");
      const calls: string[] = [];
      const holder = harness({
        getChildItems: (parent) => {
          calls.push(`list ${parent.id}`);
          return Promise.resolve(ok([]));
        },
        createFolder: (parent, name) => {
          calls.push(`folder ${parent.id} ${name}`);
          return Promise.resolve(ok(subFolder(parent, name)));
        },
        createFile: (parent, name) => {
          calls.push(`file ${parent.id} ${name}`);
          return Promise.resolve(ok({ ...file, name }));
        },
      });
      holder.pick = [
        vscode.Uri.file(path.join(dir, "one", "Sub")),
        vscode.Uri.file(path.join(dir, "two", "SUB")),
      ];

      await withStubs(holder, () => uploadFolder(holder.deps, folder));

      assert.deepEqual(calls, [
        "list dest",
        "folder dest Sub",
        "folder dest/Sub x",
        "file dest/Sub/x a.txt",
        "file dest/Sub/x b.txt",
      ]);
      assert.deepEqual(holder.info, ['Uploaded 2 files to "Destination".']);
    });

    it("says nothing was uploaded when everything chosen was left out, and logs why", async () => {
      const holder = harness({});
      holder.pick = [vscode.Uri.file(path.join(dir, "gone"))];

      await withStubs(holder, () => uploadFolder(holder.deps, folder));

      assert.deepEqual(holder.errorToasts, [
        'Nothing was uploaded to "Destination". 1 item was left out. See the Python on Viya log for which, and why.',
      ]);
      assert.deepEqual(holder.warns, [
        'SAS Content: "gone" was not uploaded: it could not be read on this computer',
      ]);
      assert.deepEqual(holder.info, []);
    });

    it("sends the rest to the log when more than one file fails", async () => {
      const proj = path.join(dir, "proj");
      fs.mkdirSync(proj);
      fs.writeFileSync(path.join(proj, "a.txt"), "A");
      fs.writeFileSync(path.join(proj, "b.txt"), "B");
      const holder = harness({
        getChildItems: () => Promise.resolve(ok([])),
        createFolder: (parent, name) =>
          Promise.resolve(ok(subFolder(parent, name))),
        createFile: () =>
          Promise.resolve<ContentResult<ContentItem>>({
            ok: false,
            reason: "taken",
            problem: {
              code: "content-rejected",
              error: { status: 409, message: "Taken" },
            },
          }),
      });
      holder.pick = [vscode.Uri.file(proj)];

      await withStubs(holder, () => uploadFolder(holder.deps, folder));

      assert.deepEqual(holder.errorToasts, [
        'Uploaded 0 of 2 files to "Destination". The rest could not be uploaded. See the Python on Viya log for details.',
      ]);
      assert.equal(holder.errors.length, 2);
    });

    it("counts a failure in the summary of an upload cancelled later", async () => {
      const proj = path.join(dir, "proj");
      fs.mkdirSync(proj);
      for (const name of ["a.txt", "b.txt", "c.txt"]) {
        fs.writeFileSync(path.join(proj, name), name);
      }
      const holder = harness({
        getChildItems: () => Promise.resolve(ok([])),
        createFolder: (parent, name) =>
          Promise.resolve(ok(subFolder(parent, name))),
        createFile: (_parent, name) => {
          if (name === "a.txt") {
            return Promise.resolve<ContentResult<ContentItem>>({
              ok: false,
              reason: "taken",
              problem: {
                code: "content-rejected",
                error: { status: 409, message: "Taken" },
              },
            });
          }
          holder.cancel();
          return Promise.resolve(abortedResult<ContentItem>());
        },
      });
      holder.fakeProgress = true;
      holder.pick = [vscode.Uri.file(proj)];

      await withStubs(holder, () => uploadFolder(holder.deps, folder));

      assert.deepEqual(holder.info, [
        'Upload to "Destination" cancelled. 0 of 3 files were uploaded, and 1 could not be. See the Python on Viya log for details.',
      ]);
    });

    it("says it was cancelled, not that it failed, when Cancel aborts a folder's create", async () => {
      const proj = path.join(dir, "proj");
      fs.mkdirSync(proj);
      fs.writeFileSync(path.join(proj, "a.txt"), "A");
      fs.writeFileSync(path.join(proj, "b.txt"), "B");
      let sent = 0;
      const holder = harness({
        getChildItems: () => Promise.resolve(ok([])),
        createFolder: () => {
          holder.cancel();
          return Promise.resolve(abortedResult<ContentItem>());
        },
        createFile: () => {
          sent += 1;
          return Promise.resolve(ok(file));
        },
      });
      holder.fakeProgress = true;
      holder.pick = [vscode.Uri.file(proj)];

      await withStubs(holder, () => uploadFolder(holder.deps, folder));

      assert.equal(sent, 0);
      assert.deepEqual(holder.info, [
        'Upload to "Destination" cancelled. 0 of 2 files were uploaded.',
      ]);
      assert.deepEqual(holder.errorToasts, []);
    });

    it("says it was cancelled, not that it failed, when Cancel aborts a folder's listing", async () => {
      const proj = path.join(dir, "proj");
      fs.mkdirSync(proj);
      fs.writeFileSync(path.join(proj, "a.txt"), "A");
      const holder = harness({
        getChildItems: () => {
          holder.cancel();
          return Promise.resolve(abortedResult<readonly ContentItem[]>());
        },
      });
      holder.fakeProgress = true;
      holder.pick = [vscode.Uri.file(proj)];

      await withStubs(holder, () => uploadFolder(holder.deps, folder));

      assert.deepEqual(holder.info, ['Upload to "Destination" cancelled.']);
      assert.deepEqual(holder.errorToasts, []);
    });

    it("asks the user to sign in, without a dialog, when there is no session", async () => {
      const holder = harness(undefined);
      await withStubs(holder, () => uploadFolder(holder.deps, folder));
      assert.equal(holder.dialogs, 0);
      assert.equal(holder.errorToasts.length, 1);
    });
  });

  describe("download", () => {
    it("writes a file into the chosen folder under its own name", async () => {
      const holder = harness({
        downloadFileContent: (href) => {
          assert.equal(href, "/files/files/f1");
          return Promise.resolve(ok(bytesOf("print('hi')\n")));
        },
      });
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () => download(holder.deps, file));

      assert.equal(
        fs.readFileSync(path.join(dir, "model.py"), "utf8"),
        "print('hi')\n",
      );
      assert.deepEqual(holder.info, ['Downloaded 1 file from "model.py".']);
      assert.deepEqual(holder.warnings, []);
      assert.deepEqual(holder.commands, []);
    });

    it("reveals the downloaded item when the user chooses Show in Folder", async () => {
      const holder = harness({
        downloadFileContent: () => Promise.resolve(ok(bytesOf("x"))),
      });
      holder.pick = [vscode.Uri.file(dir)];
      holder.infoAnswer = "Show in Folder";

      await withStubs(holder, () => download(holder.deps, file));

      assert.equal(holder.commands.length, 1);
      const [revealed] = holder.commands;
      assert.equal(revealed?.command, "revealFileInOS");
      assert.ok(revealed.arg instanceof vscode.Uri);
      assert.equal(
        revealed.arg.fsPath.toLowerCase(),
        path.join(dir, "model.py").toLowerCase(),
      );
    });

    it("writes a folder tree, leaves out what is not a file, and says so", async () => {
      const sub: ContentItem = {
        id: "m-sub",
        name: "data",
        type: "child",
        contentType: "folder",
        uri: "/folders/folders/sub",
        links: [],
      };
      const flow: ContentItem = {
        id: "m-flow",
        name: "etl.flw",
        type: "child",
        contentType: "dataFlow",
        uri: "/dataFlows/dataFlows/x",
        links: [],
      };
      const holder = harness({
        getChildItems: (parent) =>
          Promise.resolve(
            ok(
              parent.id === "dest"
                ? [sub, flow, { ...file, name: "main.py" }]
                : [{ ...file, name: "in.csv", uri: "/files/files/f2" }],
            ),
          ),
        downloadFileContent: (href) =>
          Promise.resolve(ok(bytesOf(href.endsWith("f2") ? "a,b\n" : "x"))),
      });
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () => download(holder.deps, folder));

      assert.equal(
        fs.readFileSync(
          path.join(dir, "Destination", "data", "in.csv"),
          "utf8",
        ),
        "a,b\n",
      );
      assert.equal(
        fs.readFileSync(path.join(dir, "Destination", "main.py"), "utf8"),
        "x",
      );
      assert.equal(
        fs.existsSync(path.join(dir, "Destination", "etl.flw")),
        false,
      );
      assert.equal(holder.info.length, 1);
      assert.match(holder.info[0] ?? "", /Downloaded 2 files/);
      assert.match(holder.info[0] ?? "", /1 item was left out\./);
      assert.equal(holder.warns.length, 1);
      assert.match(holder.warns[0] ?? "", /etl\.flw/);
    });

    it("counts more than one left-out item in the plural", async () => {
      const flow = (name: string): ContentItem => ({
        id: `m-${name}`,
        name,
        type: "child",
        contentType: "dataFlow",
        uri: `/dataFlows/dataFlows/${name}`,
        links: [],
      });
      const holder = harness({
        getChildItems: () =>
          Promise.resolve(
            ok([flow("a.flw"), flow("b.flw"), { ...file, name: "main.py" }]),
          ),
        downloadFileContent: () => Promise.resolve(ok(bytesOf("x"))),
      });
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () => download(holder.deps, folder));

      assert.equal(holder.info.length, 1);
      assert.match(holder.info[0] ?? "", /2 items were left out\./);
    });

    it("says so, and offers Show in Folder, when a folder tree has no files", async () => {
      const empty: ContentItem = {
        id: "m-empty",
        name: "empty",
        type: "child",
        contentType: "folder",
        uri: "/folders/folders/empty",
        links: [],
      };
      const holder = harness({
        getChildItems: (parent) =>
          Promise.resolve(ok(parent.id === "dest" ? [empty] : [])),
        downloadFileContent: () => {
          throw new Error("downloadFileContent should not be called");
        },
      });
      holder.pick = [vscode.Uri.file(dir)];
      holder.infoAnswer = "Show in Folder";

      await withStubs(holder, () => download(holder.deps, folder));

      assert.ok(
        fs.statSync(path.join(dir, "Destination", "empty")).isDirectory(),
      );
      assert.deepEqual(holder.info, [
        'Downloaded "Destination". It has no files, so only its folders were created.',
      ]);
      assert.equal(holder.commands.length, 1);
      assert.equal(holder.commands[0]?.command, "revealFileInOS");
    });

    it("leaves an existing local file alone when the user does not confirm", async () => {
      fs.writeFileSync(path.join(dir, "model.py"), "mine");
      const holder = harness({
        downloadFileContent: () => {
          throw new Error("downloadFileContent should not be called");
        },
      });
      holder.pick = [vscode.Uri.file(dir)];
      holder.confirm = undefined;

      await withStubs(holder, () => download(holder.deps, file));

      assert.equal(holder.warnings.length, 1);
      assert.match(holder.warnings[0] ?? "", /already exists/);
      assert.equal(fs.readFileSync(path.join(dir, "model.py"), "utf8"), "mine");
    });

    it("overwrites an existing local file when the user chooses Replace", async () => {
      fs.writeFileSync(path.join(dir, "model.py"), "mine");
      const holder = harness({
        downloadFileContent: () => Promise.resolve(ok(bytesOf("theirs"))),
      });
      holder.pick = [vscode.Uri.file(dir)];
      holder.confirm = "Replace";

      await withStubs(holder, () => download(holder.deps, file));

      assert.equal(
        fs.readFileSync(path.join(dir, "model.py"), "utf8"),
        "theirs",
      );
    });

    it("refuses an item whose name cannot be a local file name, before any dialog", async () => {
      const holder = harness({});

      await withStubs(holder, () =>
        download(holder.deps, { ...file, name: "a\\b.py" }),
      );

      assert.equal(holder.dialogs, 0);
      assert.match(
        holder.errorToasts[0] ?? "",
        /can't be saved under that name/,
      );
    });

    it("refuses a data flow, which is neither a file nor a folder, before any dialog", async () => {
      const holder = harness({});

      await withStubs(holder, () =>
        download(holder.deps, {
          ...file,
          name: "etl.flw",
          contentType: "dataFlow",
          uri: "/dataFlows/dataFlows/x",
        }),
      );

      assert.equal(holder.dialogs, 0);
      assert.deepEqual(holder.errorToasts, [
        '"etl.flw" can\'t be downloaded. Only files and folders can be.',
      ]);
    });

    it("words a too-large file as a download limit, not an editor one", async () => {
      const holder = harness({
        downloadFileContent: () =>
          Promise.resolve({
            ok: false,
            reason: "too large",
            problem: {
              code: "content-too-large",
              limitBytes: 100 * 1024 * 1024,
            },
          }),
      });
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () => download(holder.deps, file));

      assert.equal(holder.errorToasts.length, 1);
      assert.match(
        holder.errorToasts[0] ?? "",
        /Could not download "model\.py"\. It is larger than the 100 MB this extension downloads\./,
      );
      assert.equal(fs.existsSync(path.join(dir, "model.py")), false);
    });

    it("keeps going past a failed file in a folder, then gives the count and the reason", async () => {
      const holder = harness({
        getChildItems: () =>
          Promise.resolve(
            ok([
              { ...file, name: "a.py", uri: "/files/files/fa" },
              { ...file, name: "b.py", uri: "/files/files/fb" },
            ]),
          ),
        downloadFileContent: (href) =>
          Promise.resolve(
            href.endsWith("fa")
              ? {
                  ok: false,
                  reason: "gone",
                  problem: {
                    code: "content-rejected",
                    error: { status: 404 },
                  },
                }
              : ok(bytesOf("b")),
          ),
      });
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () => download(holder.deps, folder));

      assert.equal(
        fs.readFileSync(path.join(dir, "Destination", "b.py"), "utf8"),
        "b",
      );
      assert.equal(holder.errorToasts.length, 1);
      assert.match(
        holder.errorToasts[0] ?? "",
        /Downloaded 1 of 2 files from "Destination"\. Could not download "Destination\/a\.py"\./,
      );
    });

    it("counts a left-out item in the summary when a file also fails", async () => {
      const holder = harness({
        getChildItems: () =>
          Promise.resolve(
            ok([
              {
                ...file,
                name: "etl.flw",
                contentType: "dataFlow",
                uri: "/dataFlows/dataFlows/x",
              },
              { ...file, name: "a.py", uri: "/files/files/fa" },
              { ...file, name: "b.py", uri: "/files/files/fb" },
            ]),
          ),
        downloadFileContent: (href) =>
          Promise.resolve(
            href.endsWith("fa")
              ? {
                  ok: false,
                  reason: "gone",
                  problem: {
                    code: "content-rejected",
                    error: { status: 404 },
                  },
                }
              : ok(bytesOf("b")),
          ),
      });
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () => download(holder.deps, folder));

      assert.equal(holder.errorToasts.length, 1);
      assert.match(
        holder.errorToasts[0] ?? "",
        /^Downloaded 1 of 2 files from "Destination"\. .* 1 item was left out\. See the Python on Viya log for which, and why\.$/,
      );
      assert.equal(holder.warns.length, 1);
    });

    it("sends the rest to the log when more than one file in a folder fails", async () => {
      const holder = harness({
        getChildItems: () =>
          Promise.resolve(
            ok(
              ["a", "b", "c"].map((name) => ({
                ...file,
                name: `${name}.py`,
                uri: `/files/files/f${name}`,
              })),
            ),
          ),
        downloadFileContent: (href) =>
          Promise.resolve(
            href.endsWith("fb")
              ? ok(bytesOf("b"))
              : {
                  ok: false,
                  reason: "gone",
                  problem: {
                    code: "content-rejected",
                    error: { status: 404 },
                  },
                },
          ),
      });
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () => download(holder.deps, folder));

      assert.deepEqual(holder.errorToasts, [
        'Downloaded 1 of 3 files from "Destination". The rest could not be downloaded. See the Python on Viya log for details.',
      ]);
      assert.equal(holder.errors.length, 2);
    });

    it("reports a local folder that cannot be created, before fetching or counting anything", async () => {
      // A file where the folder has to go: Replace is confirmed, and creating
      // the folder then fails. Two files and a data flow in the plan, so a
      // count taken before the folders exist would show as "0 of 2" and a
      // left-out item.
      fs.writeFileSync(path.join(dir, "Destination"), "in the way");
      const holder = harness({
        getChildItems: () =>
          Promise.resolve(
            ok([
              {
                ...file,
                name: "etl.flw",
                contentType: "dataFlow",
                uri: "/dataFlows/dataFlows/x",
              },
              { ...file, name: "a.py", uri: "/files/files/fa" },
              { ...file, name: "b.py", uri: "/files/files/fb" },
            ]),
          ),
        downloadFileContent: () => {
          throw new Error("downloadFileContent should not be called");
        },
      });
      holder.pick = [vscode.Uri.file(dir)];
      holder.confirm = "Replace";

      await withStubs(holder, () => download(holder.deps, folder));

      assert.deepEqual(holder.errorToasts, [
        'Could not download "Destination". A folder could not be created on this computer.',
      ]);
      assert.equal(holder.errors.length, 1);
      assert.deepEqual(holder.warns, []);
    });

    it("reports a file that cannot be written to local disk", async () => {
      // A folder where the file has to go.
      fs.mkdirSync(path.join(dir, "model.py"));
      const holder = harness({
        downloadFileContent: () => Promise.resolve(ok(bytesOf("x"))),
      });
      holder.pick = [vscode.Uri.file(dir)];
      holder.confirm = "Replace";

      await withStubs(holder, () => download(holder.deps, file));

      assert.deepEqual(holder.errorToasts, [
        'Could not download "model.py". It could not be written to this computer.',
      ]);
      assert.deepEqual(holder.info, []);
    });

    it("stops at a cancel, fetches nothing after it, and says it was cancelled and what was left out", async () => {
      const fetched: string[] = [];
      const holder = harness({
        getChildItems: () =>
          Promise.resolve(
            ok([
              {
                ...file,
                name: "etl.flw",
                contentType: "dataFlow",
                uri: "/dataFlows/dataFlows/x",
              },
              ...["a", "b", "c"].map((name) => ({
                ...file,
                name: `${name}.py`,
                uri: `/files/files/f${name}`,
              })),
            ]),
          ),
        downloadFileContent: (href, signal) => {
          fetched.push(href);
          if (href.endsWith("fb")) {
            holder.cancel();
            assert.equal(signal?.aborted, true);
            return Promise.resolve(abortedResult<FileContent>());
          }
          return Promise.resolve(ok(bytesOf("a")));
        },
      });
      holder.fakeProgress = true;
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () => download(holder.deps, folder));

      assert.deepEqual(fetched, ["/files/files/fa", "/files/files/fb"]);
      assert.equal(
        fs.readFileSync(path.join(dir, "Destination", "a.py"), "utf8"),
        "a",
      );
      assert.equal(fs.existsSync(path.join(dir, "Destination", "c.py")), false);
      assert.deepEqual(holder.errorToasts, []);
      assert.deepEqual(holder.errors, []);
      assert.deepEqual(holder.info, [
        'Download of "Destination" cancelled. 1 of 3 files were downloaded. 1 item was left out. See the Python on Viya log for which, and why.',
      ]);
      assert.equal(holder.warns.length, 1);
    });

    it("says a download cancelled while listing its folder was cancelled", async () => {
      const holder = harness({
        getChildItems: () => {
          holder.cancel();
          return Promise.resolve(abortedResult<readonly ContentItem[]>());
        },
        downloadFileContent: () => {
          throw new Error("downloadFileContent should not be called");
        },
      });
      holder.fakeProgress = true;
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () => download(holder.deps, folder));

      assert.deepEqual(holder.errorToasts, []);
      assert.deepEqual(holder.info, ['Download of "Destination" cancelled.']);
    });

    it("creates no folder when cancelled after the listing, and says it was cancelled", async () => {
      const holder = harness({
        getChildItems: () => {
          // The listing itself completes; the cancel lands right after it.
          holder.cancel();
          return Promise.resolve(
            ok([
              { ...file, name: "a.py", uri: "/files/files/fa" },
              { ...file, name: "b.py", uri: "/files/files/fb" },
            ]),
          );
        },
        downloadFileContent: () => {
          throw new Error("downloadFileContent should not be called");
        },
      });
      holder.fakeProgress = true;
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () => download(holder.deps, folder));

      assert.equal(fs.existsSync(path.join(dir, "Destination")), false);
      assert.deepEqual(holder.errorToasts, []);
      assert.deepEqual(holder.warns, []);
      assert.deepEqual(holder.info, ['Download of "Destination" cancelled.']);
    });

    it("says only that a single-file download was cancelled, with no count", async () => {
      const holder = harness({
        downloadFileContent: () => {
          holder.cancel();
          return Promise.resolve(abortedResult<FileContent>());
        },
      });
      holder.fakeProgress = true;
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () => download(holder.deps, file));

      assert.equal(fs.existsSync(path.join(dir, "model.py")), false);
      assert.deepEqual(holder.errorToasts, []);
      assert.deepEqual(holder.info, ['Download of "model.py" cancelled.']);
    });

    it("reports a folder listing failure as one failed download", async () => {
      const holder = harness({
        getChildItems: () =>
          Promise.resolve({
            ok: false,
            reason: "forbidden",
            problem: { code: "forbidden", error: { status: 403 } },
          }),
      });
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () => download(holder.deps, folder));

      assert.equal(holder.errorToasts.length, 1);
      assert.match(
        holder.errorToasts[0] ?? "",
        /Could not download "Destination"/,
      );
      assert.equal(holder.errors.length, 1);
    });
  });
  describe("download several (16c)", () => {
    function fileNamed(name: string, id: string): ContentItem {
      return { ...file, id: `m-${id}`, name, uri: `/files/files/${id}` };
    }

    function folderNamed(name: string, id: string): ContentItem {
      return {
        ...folder,
        id,
        name,
        uri: `/folders/folders/${id}`,
      };
    }

    it("writes each selected item under its own name, and counts the items", async () => {
      const holder = harness({
        getChildItems: () => Promise.resolve(ok([fileNamed("main.py", "f2")])),
        downloadFileContent: (href) =>
          Promise.resolve(ok(bytesOf(href.endsWith("f2") ? "main" : "top"))),
      });
      holder.pick = [vscode.Uri.file(dir)];
      holder.infoAnswer = "Show in Folder";

      await withStubs(holder, () =>
        download(holder.deps, file, [file, folder]),
      );

      assert.equal(fs.readFileSync(path.join(dir, "model.py"), "utf8"), "top");
      assert.equal(
        fs.readFileSync(path.join(dir, "Destination", "main.py"), "utf8"),
        "main",
      );
      assert.deepEqual(holder.info, ["Downloaded 2 files from 2 items."]);
      assert.equal(holder.commands.length, 1);
      const [revealed] = holder.commands;
      assert.ok(revealed?.arg instanceof vscode.Uri);
      assert.equal(
        revealed.arg.fsPath.toLowerCase(),
        path.join(dir, "model.py").toLowerCase(),
      );
    });

    it("acts on the clicked item alone when it is not part of the selection", async () => {
      const holder = harness({
        getChildItems: () => {
          throw new Error("getChildItems should not be called");
        },
        downloadFileContent: () => Promise.resolve(ok(bytesOf("x"))),
      });
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () => download(holder.deps, file, [folder]));

      assert.deepEqual(holder.info, ['Downloaded 1 file from "model.py".']);
      assert.equal(fs.existsSync(path.join(dir, "Destination")), false);
    });

    it("downloads a selected file inside a selected folder once, inside the folder", async () => {
      const inner = fileNamed("main.py", "f2");
      const holder = harness({
        getChildItems: () => Promise.resolve(ok([inner])),
        downloadFileContent: () => Promise.resolve(ok(bytesOf("x"))),
      });
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () =>
        download(holder.deps, inner, [inner, folder]),
      );

      assert.ok(fs.existsSync(path.join(dir, "Destination", "main.py")));
      assert.equal(fs.existsSync(path.join(dir, "main.py")), false);
      assert.deepEqual(holder.info, ['Downloaded 1 file from "Destination".']);
    });

    it("asks once before replacing several items already there, and writes nothing when declined", async () => {
      fs.writeFileSync(path.join(dir, "model.py"), "mine");
      fs.mkdirSync(path.join(dir, "Destination"));
      const holder = harness({
        getChildItems: () => Promise.resolve(ok([])),
        downloadFileContent: () => {
          throw new Error("downloadFileContent should not be called");
        },
      });
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () =>
        download(holder.deps, file, [file, folder]),
      );

      assert.deepEqual(holder.warnings, [
        '"model.py" and 1 more already exist in the folder you chose. Replace them?',
      ]);
      assert.equal(fs.readFileSync(path.join(dir, "model.py"), "utf8"), "mine");
      assert.deepEqual(holder.info, []);
    });

    it("leaves out a recycled item in the selection, and says so", async () => {
      const recycled: ContentItem = {
        ...folderNamed("old", "old"),
        inRecycleBin: true,
      };
      const holder = harness({
        downloadFileContent: () => Promise.resolve(ok(bytesOf("x"))),
      });
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () =>
        download(holder.deps, file, [file, recycled]),
      );

      assert.deepEqual(holder.info, [
        'Downloaded 1 file from "model.py". 1 item was left out. See the Python on Viya log for which, and why.',
      ]);
      assert.deepEqual(holder.warns, [
        'SAS Content: "old" was not downloaded. "old" is in the Recycle Bin. Restore it to download it.',
      ]);
    });

    it("refuses a recycled item chosen alone, before any dialog", async () => {
      const holder = harness({});

      await withStubs(holder, () =>
        download(holder.deps, { ...file, inRecycleBin: true }),
      );

      assert.equal(holder.dialogs, 0);
      assert.deepEqual(holder.errorToasts, [
        '"model.py" is in the Recycle Bin. Restore it to download it.',
      ]);
    });

    it("reports a second selected item of the same name as left out", async () => {
      const holder = harness({
        downloadFileContent: () => Promise.resolve(ok(bytesOf("x"))),
      });
      holder.pick = [vscode.Uri.file(dir)];
      const twin = fileNamed("MODEL.py", "f9");

      await withStubs(holder, () => download(holder.deps, file, [file, twin]));

      assert.deepEqual(holder.info, [
        'Downloaded 1 file from "model.py". 1 item was left out. See the Python on Viya log for which, and why.',
      ]);
      assert.equal(holder.warns.length, 1);
      assert.match(holder.warns[0] ?? "", /"MODEL\.py" was not downloaded/);
    });

    it("says several folders with no files were created as folders only", async () => {
      const holder = harness({
        getChildItems: () => Promise.resolve(ok([])),
      });
      holder.pick = [vscode.Uri.file(dir)];
      const other = folderNamed("Other", "other");

      await withStubs(holder, () =>
        download(holder.deps, folder, [folder, other]),
      );

      assert.ok(fs.statSync(path.join(dir, "Other")).isDirectory());
      assert.deepEqual(holder.info, [
        "Downloaded 2 items. They have no files, so only their folders were created.",
      ]);
    });

    it("counts one file from several items in the singular", async () => {
      const holder = harness({
        getChildItems: () => Promise.resolve(ok([])),
        downloadFileContent: () => Promise.resolve(ok(bytesOf("x"))),
      });
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () =>
        download(holder.deps, file, [file, folder]),
      );

      assert.deepEqual(holder.info, ["Downloaded 1 file from 2 items."]);
    });

    it("words a failed listing for several items in the plural", async () => {
      const holder = harness({
        getChildItems: () =>
          Promise.resolve({
            ok: false,
            reason: "forbidden",
            problem: { code: "forbidden", error: { status: 403 } },
          }),
      });
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () =>
        download(holder.deps, folder, [folder, file]),
      );

      assert.equal(holder.errorToasts.length, 1);
      assert.match(
        holder.errorToasts[0] ?? "",
        /^Could not download 2 items\. /,
      );
      assert.equal(holder.errors.length, 1);
    });

    it("says a cancel while listing several items cancelled them", async () => {
      const holder = harness({
        getChildItems: () => {
          holder.cancel();
          return Promise.resolve(abortedResult<readonly ContentItem[]>());
        },
      });
      holder.fakeProgress = true;
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () =>
        download(holder.deps, folder, [folder, file]),
      );

      assert.deepEqual(holder.info, ["Download of 2 items cancelled."]);
    });

    it("gives the count of several items when one file fails, and when more do", async () => {
      const three = [
        fileNamed("a.py", "fa"),
        fileNamed("b.py", "fb"),
        fileNamed("c.py", "fc"),
      ];
      for (const failing of [["fa"], ["fa", "fc"]]) {
        const holder = harness({
          downloadFileContent: (href) =>
            Promise.resolve(
              failing.some((id) => href.endsWith(id))
                ? {
                    ok: false,
                    reason: "gone",
                    problem: {
                      code: "content-rejected",
                      error: { status: 404 },
                    },
                  }
                : ok(bytesOf("x")),
            ),
        });
        holder.pick = [vscode.Uri.file(dir)];

        await withStubs(holder, () => download(holder.deps, three[0], three));

        assert.equal(holder.errorToasts.length, 1);
        if (failing.length === 1) {
          assert.match(
            holder.errorToasts[0] ?? "",
            /^Downloaded 2 of 3 files from 3 items\. Could not download "a\.py"\./,
          );
        } else {
          assert.equal(
            holder.errorToasts[0],
            "Downloaded 1 of 3 files from 3 items. The rest could not be downloaded. See the Python on Viya log for details.",
          );
        }
        for (const name of ["a.py", "b.py", "c.py"]) {
          fs.rmSync(path.join(dir, name), { force: true });
        }
      }
    });

    it("gives the count of several items when cancelled partway, with and without a failure", async () => {
      const three = [
        fileNamed("a.py", "fa"),
        fileNamed("b.py", "fb"),
        fileNamed("c.py", "fc"),
      ];
      for (const firstFails of [false, true]) {
        const holder = harness({
          downloadFileContent: (href) => {
            if (href.endsWith("fb")) {
              holder.cancel();
              return Promise.resolve(abortedResult<FileContent>());
            }
            return Promise.resolve(
              firstFails
                ? {
                    ok: false,
                    reason: "gone",
                    problem: {
                      code: "content-rejected",
                      error: { status: 404 },
                    },
                  }
                : ok(bytesOf("x")),
            );
          },
        });
        holder.fakeProgress = true;
        holder.pick = [vscode.Uri.file(dir)];

        await withStubs(holder, () => download(holder.deps, three[0], three));

        assert.deepEqual(holder.info, [
          firstFails
            ? "Download of 3 items cancelled. 0 of 3 files were downloaded, and 1 could not be. See the Python on Viya log for details."
            : "Download of 3 items cancelled. 1 of 3 files were downloaded.",
        ]);
        fs.rmSync(path.join(dir, "a.py"), { force: true });
      }
    });

    it("ignores a problem node selected with real items", async () => {
      const problem: ConnectionProblemNode = {
        kind: "connectionProblem",
        message: "SAS Viya could not be reached.",
        retryCommand: "pythonOnViya.refreshContentExplorer",
      };
      const holder = harness({
        downloadFileContent: () => Promise.resolve(ok(bytesOf("x"))),
      });
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () =>
        download(holder.deps, file, [file, problem]),
      );

      assert.deepEqual(holder.info, ['Downloaded 1 file from "model.py".']);
      assert.deepEqual(holder.warns, []);
    });

    it("says none can be downloaded, before any dialog, when every selected item is refused", async () => {
      const holder = harness({});
      const a: ContentItem = { ...file, inRecycleBin: true };
      const b: ContentItem = {
        ...folderNamed("old", "old"),
        inRecycleBin: true,
      };

      await withStubs(holder, () => download(holder.deps, a, [a, b]));

      assert.equal(holder.dialogs, 0);
      assert.deepEqual(holder.errorToasts, [
        "None of the 2 selected items can be downloaded. See the Python on Viya log for why.",
      ]);
      assert.equal(holder.warns.length, 2);
    });

    it("names the count, and logs the folder, when a folder cannot be created for several items", async () => {
      fs.writeFileSync(path.join(dir, "Other"), "in the way");
      const holder = harness({
        getChildItems: () => Promise.resolve(ok([])),
        downloadFileContent: () => {
          throw new Error("downloadFileContent should not be called");
        },
      });
      holder.pick = [vscode.Uri.file(dir)];
      holder.confirm = "Replace";
      const other = folderNamed("Other", "other");

      await withStubs(holder, () => download(holder.deps, file, [file, other]));

      assert.deepEqual(holder.errorToasts, [
        "Could not download 2 items. A folder could not be created on this computer.",
      ]);
      assert.equal(holder.errors.length, 1);
      assert.match(holder.errors[0] ?? "", /download of "Other" failed/);
    });

    it("says the chosen folder could not be checked, for one item and for several", async () => {
      for (const several of [false, true]) {
        const holder = harness({
          getChildItems: () => Promise.resolve(ok([])),
        });
        // No file system serves this scheme, so checking for an existing
        // item fails with something other than "not found".
        holder.pick = [vscode.Uri.parse("pyviya-none:/destination")];

        await withStubs(holder, () =>
          download(holder.deps, file, several ? [file, folder] : undefined),
        );

        assert.deepEqual(holder.errorToasts, [
          several
            ? "Could not download 2 items. The folder you chose could not be checked."
            : 'Could not download "model.py". The folder you chose could not be checked.',
        ]);
        assert.equal(holder.errors.length, 1);
      }
    });

    it("says only that several items were cancelled when there was one file to fetch", async () => {
      const holder = harness({
        getChildItems: () => Promise.resolve(ok([])),
        downloadFileContent: () => {
          holder.cancel();
          return Promise.resolve(abortedResult<FileContent>());
        },
      });
      holder.fakeProgress = true;
      holder.pick = [vscode.Uri.file(dir)];

      await withStubs(holder, () =>
        download(holder.deps, file, [file, folder]),
      );

      assert.deepEqual(holder.info, ["Download of 2 items cancelled."]);
    });
  });
});
