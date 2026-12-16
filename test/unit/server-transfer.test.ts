// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import {
  type CallOptions,
  type MemberListing,
  type ServerAdapter,
  type ServerResult,
} from "../../src/server/adapter";
import {
  acceptsServerUpload,
  findServerFolder,
  MAX_SERVER_DOWNLOAD_DEPTH,
  MAX_SERVER_NAME_BYTES,
  planServerDownload,
  planServerDownloads,
  sameServerName,
  serverUploadRules,
  type ServerListingAdapter,
} from "../../src/server/transfer";
import { type ServerItem } from "../../src/server/types";

/**
 * A SAS Server download plan, through 13a's planner over the server's tree.
 * The listings are stubbed at the adapter's `getChildren`, which
 * `server-adapter.test.ts` covers against the wire.
 */

function item(path: string, isDirectory: boolean): ServerItem {
  return {
    name: path.slice(path.lastIndexOf("/") + 1),
    path,
    isDirectory,
    readOnly: false,
    size: isDirectory ? 4096 : 3,
    modifiedAt: undefined,
    links: [],
  };
}

/** An adapter listing `tree[path]` for each folder, recording what it was
 * asked for and with which options. */
function lister(
  tree: Record<string, readonly ServerItem[] | ServerResult<MemberListing>>,
): ServerListingAdapter & {
  listed: string[];
  options: (CallOptions | undefined)[];
} {
  const listed: string[] = [];
  const options: (CallOptions | undefined)[] = [];
  return {
    listed,
    options,
    getChildren: (folder, callOptions) => {
      listed.push(folder.path);
      options.push(callOptions);
      const entry = tree[folder.path];
      if (entry === undefined) {
        return Promise.reject(new Error(`unexpected listing ${folder.path}`));
      }
      return Promise.resolve(
        Array.isArray(entry)
          ? { ok: true, value: { items: entry, truncated: false } }
          : (entry as ServerResult<MemberListing>),
      );
    },
  };
}

describe("planServerDownloads (16c)", () => {
  it("plans each selected item once, leaving one inside a selected folder to its walk", async () => {
    const adapter = lister({
      "/tmp/data": [item("/tmp/data/a.csv", false)],
    });
    const result = await planServerDownloads(adapter, [
      item("/tmp/data/a.csv", false),
      item("/tmp/data", true),
      item("/tmp/x.py", false),
    ]);
    assert.ok(result.ok);
    assert.deepEqual(adapter.listed, ["/tmp/data"]);
    assert.deepEqual(result.value.roots, ["data", "x.py"]);
    assert.deepEqual(
      result.value.files.map((file) => file.path),
      [["data", "a.csv"], ["x.py"]],
    );
    assert.deepEqual(result.value.skipped, []);
  });
});

describe("planServerDownload", () => {
  it("plans a file as itself, with no listing", async () => {
    const file = item("/tmp/a.py", false);
    const adapter = lister({});
    const plan = await planServerDownload(adapter, file);
    assert.ok(plan.ok);
    assert.deepEqual(plan.value, {
      folders: [],
      files: [{ path: ["a.py"], source: file }],
      skipped: [],
    });
    assert.deepEqual(adapter.listed, []);
  });

  it("walks a folder, parents first, reading each file from its own item", async () => {
    const data = item("/tmp/p/data", true);
    const main = item("/tmp/p/main.py", false);
    const input = item("/tmp/p/data/in.csv", false);
    const adapter = lister({
      "/tmp/p": [data, main],
      "/tmp/p/data": [input],
    });
    const signal = new AbortController().signal;
    const plan = await planServerDownload(
      adapter,
      item("/tmp/p", true),
      signal,
    );
    assert.ok(plan.ok);
    assert.deepEqual(plan.value.folders, [["p"], ["p", "data"]]);
    assert.deepEqual(plan.value.files, [
      { path: ["p", "data", "in.csv"], source: input },
      { path: ["p", "main.py"], source: main },
    ]);
    assert.deepEqual(plan.value.skipped, []);
    assert.deepEqual(adapter.options, [{ signal }, { signal }]);
  });

  it("passes no signal when given none", async () => {
    const adapter = lister({ "/tmp/p": [] });
    const plan = await planServerDownload(adapter, item("/tmp/p", true));
    assert.ok(plan.ok);
    assert.deepEqual(adapter.options, [{}]);
  });

  it("leaves out a folder deeper than MAX_SERVER_DOWNLOAD_DEPTH, without listing it", async () => {
    const tree: Record<string, readonly ServerItem[]> = {};
    let path = "/l";
    for (let depth = 1; depth <= MAX_SERVER_DOWNLOAD_DEPTH; depth++) {
      tree[path] = [item(`${path}/l`, true)];
      path = `${path}/l`;
    }
    const adapter = lister(tree);
    const plan = await planServerDownload(adapter, item("/l", true));
    assert.ok(plan.ok);
    assert.equal(plan.value.folders.length, MAX_SERVER_DOWNLOAD_DEPTH);
    assert.equal(adapter.listed.length, MAX_SERVER_DOWNLOAD_DEPTH);
    assert.equal(plan.value.skipped.length, 1);
    const [skip] = plan.value.skipped;
    assert.equal(skip?.reason, "too-deep");
    assert.equal(skip.path.length, MAX_SERVER_DOWNLOAD_DEPTH + 1);
  });

  it("leaves out a name this computer cannot hold, and a second whose name differs only in case", async () => {
    const adapter = lister({
      "/tmp/p": [
        item("/tmp/p/a:b.txt", false),
        item("/tmp/p/Readme", false),
        item("/tmp/p/README", false),
      ],
    });
    const plan = await planServerDownload(adapter, item("/tmp/p", true));
    assert.ok(plan.ok);
    assert.deepEqual(
      plan.value.files.map((file) => file.path),
      [["p", "Readme"]],
    );
    assert.deepEqual(plan.value.skipped, [
      { path: ["p", "a:b.txt"], reason: "unsafe-name" },
      { path: ["p", "README"], reason: "duplicate-name" },
    ]);
  });

  it("downloads what a cut-short listing returned and reports the folder as listed only in part", async () => {
    const sub = item("/tmp/p/sub", true);
    const main = item("/tmp/p/main.py", false);
    const inner = item("/tmp/p/sub/in.csv", false);
    const listings: Record<string, MemberListing> = {
      "/tmp/p": { items: [sub, main], truncated: true },
      "/tmp/p/sub": { items: [inner], truncated: false },
    };
    const adapter = lister(
      Object.fromEntries(
        Object.entries(listings).map(([path, value]) => [
          path,
          { ok: true, value },
        ]),
      ),
    );
    const plan = await planServerDownload(adapter, item("/tmp/p", true));
    assert.ok(plan.ok);
    assert.deepEqual(
      plan.value.files.map((file) => file.path),
      [
        ["p", "sub", "in.csv"],
        ["p", "main.py"],
      ],
    );
    assert.deepEqual(plan.value.skipped, [
      { path: ["p"], reason: "listing-truncated" },
    ]);
  });

  it("fails the whole plan when a listing fails", async () => {
    const failure: ServerResult<MemberListing> = {
      ok: false,
      reason: "gone",
      problem: { code: "not-connected" },
    };
    const adapter = lister({ "/tmp/p": failure });
    const plan = await planServerDownload(adapter, item("/tmp/p", true));
    assert.deepEqual(plan, failure);
  });

  describe("upload rules (Finding 16.3)", () => {
    const objection = (name: string): string | undefined =>
      serverUploadRules.nameObjection(name);

    it("accepts what the server took as sent: a backslash, a colon, a leading dash, a trailing dot", () => {
      for (const name of ["a\\b", "a:b", "-x", "dot.", "plain.txt"]) {
        assert.equal(objection(name), undefined, name);
      }
    });

    it("accepts a 255-byte name and refuses a 256-byte one", () => {
      assert.equal(MAX_SERVER_NAME_BYTES, 255);
      assert.equal(objection("a".repeat(255)), undefined);
      assert.equal(objection("a".repeat(256)), "name-too-long");
    });

    it("counts the limit in UTF-8 bytes, not characters", () => {
      // "é" is two bytes: 128 of them are 256 bytes in 128 characters.
      assert.equal(objection("é".repeat(127)), undefined);
      assert.equal(objection("é".repeat(128)), "name-too-long");
    });

    it("refuses a name ending in a space, which the server drops", () => {
      assert.equal(objection("sp "), "name-trailing-space");
      assert.equal(objection(" lead"), undefined);
    });
  });

  describe("findServerFolder (Findings 16.1 and 16.5)", () => {
    /** An adapter whose `stat` answers from `paths`, recording each path. */
    function statter(
      paths: Record<string, ServerResult<ServerItem>>,
      asked: string[],
    ): Pick<ServerAdapter, "stat"> {
      return {
        stat: (path: string, options?: CallOptions) => {
          asked.push(path);
          assert.ok(options?.signal instanceof AbortSignal);
          const answer = paths[path];
          assert.ok(answer !== undefined, `unexpected stat of ${path}`);
          return Promise.resolve(answer);
        },
      };
    }

    const parent = item("/tmp/proj", true);
    const notFound: ServerResult<ServerItem> = {
      ok: false,
      reason: "missing",
      problem: {
        code: "path-not-found",
        path: "/tmp/proj/x",
        error: { status: 404 },
      },
    };

    it("reads the folder by its path, so a hidden folder is found too", async () => {
      const hidden = item("/tmp/proj/.git", true);
      const asked: string[] = [];
      const found = await findServerFolder(
        statter({ "/tmp/proj/.git": { ok: true, value: hidden } }, asked),
        parent,
        ".git",
        new AbortController().signal,
      );
      assert.deepEqual(found, { ok: true, value: hidden });
      assert.deepEqual(asked, ["/tmp/proj/.git"]);
    });

    it("answers none for a file at that path, and for a missing path", async () => {
      const asked: string[] = [];
      const adapter = statter(
        {
          "/tmp/proj/x": { ok: true, value: item("/tmp/proj/x", false) },
          "/tmp/proj/y": notFound,
        },
        asked,
      );
      const signal = new AbortController().signal;
      assert.deepEqual(await findServerFolder(adapter, parent, "x", signal), {
        ok: true,
        value: undefined,
      });
      assert.deepEqual(await findServerFolder(adapter, parent, "y", signal), {
        ok: true,
        value: undefined,
      });
    });

    it("passes any other failure through, such as no connection", async () => {
      const gone: ServerResult<ServerItem> = {
        ok: false,
        reason: "not connected",
        problem: { code: "not-connected" },
      };
      const found = await findServerFolder(
        statter({ "/tmp/proj/x": gone }, []),
        parent,
        "x",
        new AbortController().signal,
      );
      assert.equal(found, gone);
    });

    it("sends no signal option when it is given none", async () => {
      const found = await findServerFolder(
        {
          stat: (_path: string, options?: CallOptions) => {
            assert.deepEqual(options, {});
            return Promise.resolve(notFound);
          },
        },
        parent,
        "x",
      );
      assert.deepEqual(found, { ok: true, value: undefined });
    });

    it("treats two names as one only when they are identical", () => {
      assert.equal(sameServerName("a", "a"), true);
      assert.equal(sameServerName("a", "A"), false);
    });
  });
});

describe("acceptsServerUpload (16d)", () => {
  it("takes an upload in a folder the server does not mark read-only", () => {
    assert.equal(acceptsServerUpload(item("/tmp", true)), true);
    assert.equal(
      acceptsServerUpload({ ...item("/", true), readOnly: true }),
      false,
    );
    assert.equal(acceptsServerUpload(item("/tmp/x.py", false)), false);
  });
});
