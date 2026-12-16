// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import {
  findExistingFolder,
  isOwnScheme,
  outermostItems,
  pathKey,
  planTreeUpload,
  sameNameIgnoringCase,
  uriListEntries,
  UPLOAD_CONFIRM_THRESHOLD,
  type LocalEntry,
  type LocalKind,
  type LocalTree,
  type UploadRules,
} from "../../src/content/upload";

/**
 * 16b's upload planning over a fake local disk: a map from a path to what is
 * there. The shell's `vscode.workspace.fs` reading is
 * `test/integration/content/transfer.test.ts`.
 */

type Node =
  | { kind: "file" }
  | { kind: "link" }
  | { kind: "other" }
  | { kind: "folder"; children: Record<string, Node> }
  | { kind: "unreadable-folder" };

/** A local tree whose locations are `/`-joined paths into `root`. */
function disk(
  root: Record<string, Node>,
  opts: { failKindOf?: string; onList?: (path: string) => void } = {},
): LocalTree<string> {
  const at = (path: string): Node | undefined => {
    let children: Record<string, Node> = root;
    let node: Node | undefined;
    for (const name of path.split("/")) {
      node = children[name];
      if (node === undefined) return undefined;
      children = node.kind === "folder" ? node.children : {};
    }
    return node;
  };
  const kindOf = (node: Node): LocalKind =>
    node.kind === "unreadable-folder" ? "folder" : node.kind;
  return {
    nameOf: (path) => path.slice(path.lastIndexOf("/") + 1),
    kindOf: (path) => {
      if (path === opts.failKindOf) {
        return Promise.reject(new Error("EACCES"));
      }
      const node = at(path);
      assert.ok(node !== undefined, `no ${path}`);
      const kind = kindOf(node);
      assert.notEqual(kind, "link", "a chosen item is followed");
      return Promise.resolve(kind as Exclude<LocalKind, "link">);
    },
    list: (path) => {
      opts.onList?.(path);
      const node = at(path);
      if (node?.kind === "unreadable-folder") {
        return Promise.reject(new Error("EACCES"));
      }
      assert.equal(node?.kind, "folder");
      const entries: LocalEntry<string>[] = Object.entries(node.children).map(
        ([name, child]) => ({
          name,
          kind: kindOf(child),
          entry: `${path}/${name}`,
        }),
      );
      // Reversed, so the plan's sorting is what puts them in order.
      return Promise.resolve(entries.reverse());
    },
  };
}

const anything: UploadRules = { nameObjection: () => undefined };

const file: Node = { kind: "file" };

function folder(children: Record<string, Node>): Node {
  return { kind: "folder", children };
}

describe("content/upload", () => {
  describe("planTreeUpload", () => {
    it("plans a chosen file as one file at the top, with no folder", async () => {
      const plan = await planTreeUpload(
        disk({ "a.py": file }),
        ["a.py"],
        anything,
      );
      assert.deepEqual(plan, {
        folders: [],
        files: [{ path: ["a.py"], source: "a.py" }],
        skipped: [],
      });
    });

    it("walks a folder recursively, parents before children, in name order", async () => {
      const local = disk({
        proj: folder({
          "z.txt": file,
          sub: folder({ "b.txt": file, empty: folder({}) }),
          "a.txt": file,
        }),
      });
      const plan = await planTreeUpload(local, ["proj"], anything);
      assert.deepEqual(plan?.folders, [
        ["proj"],
        ["proj", "sub"],
        ["proj", "sub", "empty"],
      ]);
      assert.deepEqual(plan.files, [
        { path: ["proj", "a.txt"], source: "proj/a.txt" },
        { path: ["proj", "sub", "b.txt"], source: "proj/sub/b.txt" },
        { path: ["proj", "z.txt"], source: "proj/z.txt" },
      ]);
      assert.deepEqual(plan.skipped, []);
    });

    it("places several chosen items side by side at the top", async () => {
      const local = disk({ one: folder({ "x.txt": file }), two: folder({}) });
      const plan = await planTreeUpload(local, ["one", "two"], anything);
      assert.deepEqual(plan?.folders, [["one"], ["two"]]);
      assert.deepEqual(
        plan.files.map((f) => f.path),
        [["one", "x.txt"]],
      );
    });

    it("leaves out a symbolic link inside a folder, and anything that is not a file", async () => {
      const local = disk({
        proj: folder({
          loop: { kind: "link" },
          fifo: { kind: "other" },
          "ok.txt": file,
        }),
      });
      const plan = await planTreeUpload(local, ["proj"], anything);
      assert.deepEqual(
        plan?.files.map((f) => f.path),
        [["proj", "ok.txt"]],
      );
      assert.deepEqual(plan.skipped, [
        { path: ["proj", "fifo"], reason: "not-a-file" },
        { path: ["proj", "loop"], reason: "symbolic-link" },
      ]);
    });

    it("leaves out a folder that cannot be listed, and plans nothing below it", async () => {
      const local = disk({
        proj: folder({ locked: { kind: "unreadable-folder" }, "a.txt": file }),
      });
      const plan = await planTreeUpload(local, ["proj"], anything);
      assert.deepEqual(plan?.folders, [["proj"]]);
      assert.deepEqual(
        plan.files.map((f) => f.path),
        [["proj", "a.txt"]],
      );
      assert.deepEqual(plan.skipped, [
        { path: ["proj", "locked"], reason: "unreadable" },
      ]);
    });

    it("leaves out a chosen item it cannot even stat, and goes on to the next", async () => {
      const local = disk({ gone: file, "b.txt": file }, { failKindOf: "gone" });
      const plan = await planTreeUpload(local, ["gone", "b.txt"], anything);
      assert.deepEqual(
        plan?.files.map((f) => f.path),
        [["b.txt"]],
      );
      assert.deepEqual(plan.skipped, [
        { path: ["gone"], reason: "unreadable" },
      ]);
    });

    it("leaves out a name the target refuses, and does not descend into such a folder", async () => {
      const listed: string[] = [];
      const local = disk(
        {
          proj: folder({
            "bad ": folder({ "inner.txt": file }),
            "long.txt": file,
            "good.txt": file,
          }),
        },
        { onList: (path) => listed.push(path) },
      );
      const rules: UploadRules = {
        nameObjection: (name) =>
          name.endsWith(" ")
            ? "name-trailing-space"
            : name === "long.txt"
              ? "name-too-long"
              : undefined,
      };
      const plan = await planTreeUpload(local, ["proj"], rules);
      assert.deepEqual(
        plan?.files.map((f) => f.path),
        [["proj", "good.txt"]],
      );
      assert.deepEqual(plan.skipped, [
        { path: ["proj", "bad "], reason: "name-trailing-space" },
        { path: ["proj", "long.txt"], reason: "name-too-long" },
      ]);
      assert.deepEqual(listed, ["proj"]);
    });

    it("applies the target's name rules to a chosen item too", async () => {
      const plan = await planTreeUpload(disk({ "x ": file }), ["x "], {
        nameObjection: () => "name-trailing-space",
      });
      assert.deepEqual(plan, {
        folders: [],
        files: [],
        skipped: [{ path: ["x "], reason: "name-trailing-space" }],
      });
    });

    it("returns nothing once aborted, between chosen items", async () => {
      const controller = new AbortController();
      const local = disk({ a: folder({}), b: folder({}) });
      const plan = await planTreeUpload(
        {
          ...local,
          list: (path) => {
            controller.abort();
            return local.list(path);
          },
        },
        ["a", "b"],
        anything,
        controller.signal,
      );
      assert.equal(plan, undefined);
    });

    it("stops walking once aborted inside a folder, and returns nothing", async () => {
      const controller = new AbortController();
      const listed: string[] = [];
      const local = disk(
        { proj: folder({ one: folder({}), two: folder({}) }) },
        {
          onList: (path) => {
            listed.push(path);
            if (path === "proj/one") controller.abort();
          },
        },
      );
      const plan = await planTreeUpload(
        local,
        ["proj"],
        anything,
        controller.signal,
      );
      assert.equal(plan, undefined);
      assert.deepEqual(listed, ["proj", "proj/one"]);
    });

    it("plans nothing when aborted before it starts", async () => {
      const controller = new AbortController();
      controller.abort();
      const plan = await planTreeUpload(
        disk({ "a.py": file }),
        ["a.py"],
        anything,
        controller.signal,
      );
      assert.equal(plan, undefined);
    });
  });

  describe("findExistingFolder", () => {
    interface Item {
      name: string;
      folder: boolean;
    }
    const tree = {
      isFolder: (item: Item) => item.folder,
      nameOf: (item: Item) => item.name,
      sameName: sameNameIgnoringCase,
    };

    it("finds a folder by name, as the target matches names", () => {
      const data = { name: "Data", folder: true };
      assert.equal(findExistingFolder([data], "data", tree), data);
    });

    it("ignores a file of the same name, and answers undefined when no folder matches", () => {
      const items = [
        { name: "data", folder: false },
        { name: "other", folder: true },
      ];
      assert.equal(findExistingFolder(items, "data", tree), undefined);
    });

    it("matches exactly when the target's names are case-sensitive", () => {
      const items = [{ name: "Data", folder: true }];
      assert.equal(
        findExistingFolder(items, "data", {
          ...tree,
          sameName: (a, b) => a === b,
        }),
        undefined,
      );
    });
  });

  describe("helpers", () => {
    it("compares names ignoring case", () => {
      assert.equal(sameNameIgnoringCase("ABC", "abc"), true);
      assert.equal(sameNameIgnoringCase("abc", "abd"), false);
    });

    it("keys a path so that names cannot run into each other", () => {
      assert.notEqual(pathKey(["a", "bc"]), pathKey(["ab", "c"]));
      assert.equal(pathKey([]), "");
    });

    it("asks above 500 files, Sean's 2026-12-16 call", () => {
      assert.equal(UPLOAD_CONFIRM_THRESHOLD, 500);
    });
  });

  describe("a drop's uri-list (16d)", () => {
    it("reads one URI per line, CRLF or LF, in order", () => {
      assert.deepEqual(
        uriListEntries("file:///c%3A/a\r\nfile:///c%3A/b\nfile:///c%3A/c"),
        ["file:///c%3A/a", "file:///c%3A/b", "file:///c%3A/c"],
      );
    });

    it("leaves out blank lines and comments, and trims each line", () => {
      assert.deepEqual(
        uriListEntries("# from the OS\r\n\r\n  file:///x  \r\n#file:///y\r\n"),
        ["file:///x"],
      );
      assert.deepEqual(uriListEntries(""), []);
    });

    it("keeps only the outermost of the dropped items, once each, in order", () => {
      const key = (s: string): string => s;
      assert.deepEqual(
        outermostItems(
          [
            "file:///c:/a/b.txt",
            "file:///c:/a",
            "file:///c:/ab",
            "file:///c:/a/",
            "file:///c:/z",
            "file:///c:/z",
          ],
          key,
        ),
        ["file:///c:/a", "file:///c:/ab", "file:///c:/z"],
      );
    });

    it("keeps items that only share a path on another machine or scheme", () => {
      assert.deepEqual(
        outermostItems(
          ["file:///a", "vscode-remote://ssh/a/b", "file://host/a/b"],
          (s) => s,
        ),
        ["file:///a", "vscode-remote://ssh/a/b", "file://host/a/b"],
      );
    });

    it("knows this extension's own schemes, whatever their case", () => {
      for (const scheme of [
        "pythonOnViyaContent",
        "pythonOnViyaContentFolder",
        "pythonOnViyaContentReadOnly",
        "pythonOnViyaServer",
        "pythonOnViyaServerFolder",
        "pythononviyaserver",
      ]) {
        assert.equal(isOwnScheme(scheme), true, scheme);
      }
      for (const scheme of ["file", "vscode-remote", "untitled", "python"]) {
        assert.equal(isOwnScheme(scheme), false, scheme);
      }
    });
  });
});
