// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import * as vscode from "vscode";

import {
  type InspectRequest,
  type InspectResult,
  type VariablePath,
} from "../../../src/backend/backend";
import { type BackendResult, fail } from "../../../src/backend/problems";
import {
  ContainerPanels,
  type ContainerWebviewPanel,
} from "../../../src/variables/containerPanel";
import {
  FIRST_ROWS,
  FrameTableSource,
} from "../../../src/variables/frameSource";
import { SummaryTableSource } from "../../../src/variables/summarySource";
import { type VariableInspector } from "../../../src/variables/model";
import { type ShowMessage } from "../../../src/variables/webviewModel";

const SURFACE = "file:///work/analysis.ipynb";

/** An inspector that answers from a script and records every request. */
function scripted(
  answer: (request: InspectRequest) => BackendResult<InspectResult>,
): VariableInspector & { readonly requests: InspectRequest[] } {
  const requests: InspectRequest[] = [];
  return {
    busy: false,
    requests,
    inspect: (request) => {
      requests.push(request);
      return Promise.resolve(answer(request));
    },
  };
}

/** What the inspector answers for each path, keyed by its steps. */
function tree(request: InspectRequest): BackendResult<InspectResult> {
  const steps = request.path.steps.join(",");
  if (steps === "") {
    return {
      ok: true,
      value: {
        kind: "children",
        trail: ["d"],
        type: "dict",
        entries: [
          { name: "'inner'", type: "list", module: "builtins", length: 1 },
          {
            name: "'frame'",
            type: "DataFrame",
            module: "pandas",
            shape: [2, 2],
          },
          { name: "'n'", type: "int", module: "builtins", value: "1" },
        ],
        omitted: 0,
      },
    };
  }
  if (steps === "0") {
    return {
      ok: true,
      value: {
        kind: "children",
        trail: ["d", "'inner'"],
        type: "list",
        entries: [{ name: "[0]", type: "int", module: "builtins", value: "5" }],
        omitted: 3,
      },
    };
  }
  return { ok: true, value: { kind: "error", reason: "missing" } };
}

function fakePanel(): {
  readonly panel: ContainerWebviewPanel;
  readonly posted: ShowMessage[];
  send(message: unknown): Promise<void>;
  last(): ShowMessage;
  readonly revealed: { count: number };
  close(): void;
} {
  const posted: ShowMessage[] = [];
  const revealed = { count: 0 };
  let listener: ((message: unknown) => void) | undefined;
  let disposed: (() => void) | undefined;
  const panel: ContainerWebviewPanel = {
    title: "",
    webview: {
      html: "",
      cspSource: "vscode-webview-resource:",
      asWebviewUri: (uri) => uri,
      postMessage: (message) => {
        posted.push(message as ShowMessage);
        return Promise.resolve(true);
      },
      onDidReceiveMessage: (callback) => {
        listener = callback;
        return new vscode.Disposable(() => undefined);
      },
    },
    reveal: () => {
      revealed.count += 1;
    },
    onDidDispose: (callback) => {
      disposed = callback;
      return new vscode.Disposable(() => undefined);
    },
    dispose: () => undefined,
  };
  return {
    panel,
    posted,
    revealed,
    // A handler's load runs on promises the listener does not return, so
    // let them settle before a test reads what was posted.
    send: async (message) => {
      listener?.(message);
      await new Promise((resolve) => setImmediate(resolve));
    },
    last: () => {
      const message = posted.at(-1);
      assert.ok(message, "nothing was posted");
      return message;
    },
    close: () => disposed?.(),
  };
}

describe("variables/containerPanel (14c-ii)", () => {
  /** `null` stands for no backend at all. */
  function setup(given: VariableInspector | null = scripted(tree)): {
    readonly panels: ContainerPanels;
    readonly fake: ReturnType<typeof fakePanel>;
    readonly frames: [string, VariablePath, string][];
    readonly created: { count: number };
  } {
    const fake = fakePanel();
    const frames: [string, VariablePath, string][] = [];
    const created = { count: 0 };
    const panels = new ContainerPanels(vscode.Uri.file("/extension"), {
      inspectorFor: () => given ?? undefined,
      openFrame: (surface, path, title) => frames.push([surface, path, title]),
      createPanel: () => {
        created.count += 1;
        return fake.panel;
      },
    });
    return { panels, fake, frames, created };
  }

  it("lists a container's children under its breadcrumb, keyed by position", async () => {
    const { panels, fake } = setup();
    await panels.open(SURFACE, { name: "d", steps: [] });
    await fake.send({ type: "ready" });
    const message = fake.last();
    assert.deepEqual(message.trail, ["d"]);
    assert.deepEqual(
      message.rows.map((row) => [row.id, row.name, row.opens]),
      [
        ["0", "'inner'", true],
        ["1", "'frame'", true],
        ["2", "'n'", false],
      ],
    );
    assert.equal(message.note, undefined);
    assert.equal(message.stale, false);
    assert.equal(fake.panel.title, "d");
    assert.match(fake.panel.webview.html, /variables\.js/);
    panels.dispose();
  });

  it("goes a level deeper on a container, opens a frame in the viewer, and ignores the rest", async () => {
    const inspector = scripted(tree);
    const { panels, fake, frames } = setup(inspector);
    await panels.open(SURFACE, { name: "d", steps: [] });
    await fake.send({ type: "ready" });

    await fake.send({ type: "open", id: "1" });
    assert.deepEqual(frames, [
      [SURFACE, { name: "d", steps: [1] }, "d › 'frame'"],
    ]);
    await fake.send({ type: "open", id: "2" });
    await fake.send({ type: "open", id: "9" });
    assert.equal(inspector.requests.length, 1);

    await fake.send({ type: "open", id: "0" });
    assert.deepEqual(inspector.requests.at(-1), {
      kind: "children",
      path: { name: "d", steps: [0] },
    });
    assert.deepEqual(fake.last().trail, ["d", "'inner'"]);
    assert.equal(fake.panel.title, "d › 'inner'");
    assert.match(fake.last().note ?? "", /^3 more items are not shown/);
    panels.dispose();
  });

  it("goes back up when a breadcrumb label is clicked, and ignores one past the end", async () => {
    const inspector = scripted(tree);
    const { panels, fake } = setup(inspector);
    await panels.open(SURFACE, { name: "d", steps: [0] });
    await fake.send({ type: "ready" });
    await fake.send({ type: "trail", depth: 5 });
    assert.equal(inspector.requests.length, 1);
    await fake.send({ type: "trail", depth: 0 });
    assert.deepEqual(inspector.requests.at(-1)?.path, {
      name: "d",
      steps: [],
    });
    assert.deepEqual(fake.last().trail, ["d"]);
    panels.dispose();
  });

  it("reveals the global's tab when it is opened again, back at its own level", async () => {
    const inspector = scripted(tree);
    const { panels, fake, created } = setup(inspector);
    await panels.open(SURFACE, { name: "d", steps: [0] });
    await panels.open(SURFACE, { name: "d", steps: [] });
    assert.equal(created.count, 1);
    assert.equal(fake.revealed.count, 1);
    assert.deepEqual(inspector.requests.at(-1)?.path.steps, []);

    fake.close();
    await panels.open(SURFACE, { name: "d", steps: [] });
    assert.equal(created.count, 2, "a closed tab is opened afresh");
    panels.dispose();
  });

  it("offers Refresh after a run on its surface, and reloads when asked", async () => {
    const inspector = scripted(tree);
    const { panels, fake } = setup(inspector);
    await panels.open(SURFACE, { name: "d", steps: [] });
    await fake.send({ type: "ready" });
    panels.markStale("file:///other.ipynb");
    assert.equal(fake.last().stale, false);
    panels.markStale(SURFACE);
    assert.equal(fake.last().stale, true);
    assert.equal(inspector.requests.length, 1, "no reload of its own");
    await fake.send({ type: "refresh" });
    assert.equal(inspector.requests.length, 2);
    assert.equal(fake.last().stale, false);
    panels.markStale(undefined);
    assert.equal(fake.last().stale, true);
    panels.dispose();
  });

  it("ignores a double-click while a level loads, or after a run until Refresh", async () => {
    let release: (() => void) | undefined;
    const inner = scripted(tree);
    const gated: VariableInspector & { readonly requests: InspectRequest[] } = {
      busy: false,
      requests: inner.requests,
      inspect: async (request) => {
        if (request.path.steps.join(",") === "0") {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
        return inner.inspect(request);
      },
    };
    const { panels, fake, frames } = setup(gated);
    await panels.open(SURFACE, { name: "d", steps: [] });
    await fake.send({ type: "ready" });

    const loading = fake.send({ type: "open", id: "0" });
    await fake.send({ type: "open", id: "1" });
    assert.deepEqual(frames, [], "the rows on screen are the old level's");
    await loading;
    release?.();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(fake.last().trail, ["d", "'inner'"]);

    await fake.send({ type: "trail", depth: 0 });
    panels.markStale(SURFACE);
    await fake.send({ type: "open", id: "1" });
    assert.deepEqual(frames, [], "a stale listing's positions may be wrong");
    await fake.send({ type: "refresh" });
    await fake.send({ type: "open", id: "1" });
    assert.equal(frames.length, 1);
    panels.dispose();
  });

  it("says why when the value is gone, the session is busy, or no session holds it", async () => {
    const gone = setup(
      scripted(() => ({
        ok: true,
        value: { kind: "error", reason: "missing" },
      })),
    );
    await gone.panels.open(SURFACE, { name: "d", steps: [] });
    await gone.fake.send({ type: "ready" });
    assert.match(gone.fake.last().note ?? "", /no longer exists/);
    assert.equal(gone.fake.last().problem, true);
    gone.panels.dispose();

    const busy = setup(
      scripted(() =>
        fail({ code: "busy", running: "run-1" }, "inspecting a variable"),
      ),
    );
    await busy.panels.open(SURFACE, { name: "d", steps: [] });
    await busy.fake.send({ type: "ready" });
    assert.match(busy.fake.last().note ?? "", /already running/);
    assert.equal(busy.fake.last().stale, true, "worth retrying once it ends");
    busy.panels.dispose();

    const none = setup(null);
    await none.panels.open(SURFACE, { name: "d", steps: [] });
    await none.fake.send({ type: "ready" });
    assert.match(none.fake.last().note ?? "", /no longer in use/);
    none.panels.dispose();
  });

  it("names each tab to the right-click menu, and finds its rows again (14c-iii)", async () => {
    const { panels, fake } = setup();
    await panels.open(SURFACE, { name: "d", steps: [] });
    await fake.send({ type: "ready" });
    const scope = fake.last().scope;
    assert.match(scope, /^tab:\d+$/);
    assert.notEqual(scope, "sidebar");

    assert.deepEqual(panels.rowAt(scope, "1"), {
      surface: SURFACE,
      path: { name: "d", steps: [1] },
      entry: {
        name: "'frame'",
        type: "DataFrame",
        module: "pandas",
        shape: [2, 2],
      },
      title: "d › 'frame'",
      current: true,
    });
    assert.equal(panels.rowAt(scope, "9"), undefined);
    assert.equal(panels.rowAt("tab:999", "1"), undefined);

    // After a run, positions may lead elsewhere until Refresh.
    panels.markStale(SURFACE);
    assert.equal(panels.rowAt(scope, "1")?.current, false);
    panels.dispose();
  });

  it("names an empty container", async () => {
    const { panels, fake } = setup(
      scripted(() => ({
        ok: true,
        value: {
          kind: "children",
          trail: ["s"],
          type: "set",
          entries: [],
          omitted: 0,
        },
      })),
    );
    await panels.open(SURFACE, { name: "s", steps: [] });
    await fake.send({ type: "ready" });
    assert.equal(fake.last().note, "This set is empty.");
    panels.dispose();
  });
});

describe("variables/frameSource (14c-ii)", () => {
  const FRAME: InspectResult = {
    kind: "frame",
    trail: ["df"],
    type: "DataFrame",
    columns: [
      { field: "i0", label: "", dtype: "int64", numeric: true },
      { field: "c0", label: "name", dtype: "str", numeric: false },
    ],
    rowCount: 2,
    signature: "sig-1",
  };

  function source(
    answer: (request: InspectRequest) => BackendResult<InspectResult>,
    path: VariablePath = { name: "df", steps: [] },
  ): {
    readonly source: FrameTableSource;
    readonly inspector: ReturnType<typeof scripted>;
  } {
    const inspector = scripted(answer);
    return {
      inspector,
      source: new FrameTableSource(SURFACE, path, "df", () => inspector),
    };
  }

  it("reads the columns on open, then pages rows with the signature, sort and filter", async () => {
    const { source: frame, inspector } = source((request) =>
      request.kind === "frame"
        ? { ok: true, value: FRAME }
        : {
            ok: true,
            value: { kind: "rows", rows: [[0, "a"]], count: 1 },
          },
    );
    const opened = await frame.open();
    assert.deepEqual(opened, { ok: true, value: { rowCount: 2 } });
    assert.deepEqual(await frame.getColumns(), {
      ok: true,
      value: [
        { name: "i0", label: "(int64)", type: "FLOAT" },
        { name: "c0", label: "name (str)", type: "CHAR" },
      ],
    });
    const page = await frame.getRows(
      { start: 100, limit: 100 },
      [{ key: "c0", direction: "descending" }],
      "x > 1",
    );
    assert.deepEqual(page, {
      ok: true,
      value: { rows: [{ cells: [0, "a"] }], count: 1 },
    });
    assert.deepEqual(inspector.requests.at(-1), {
      kind: "rows",
      path: { name: "df", steps: [] },
      signature: "sig-1",
      start: 100,
      limit: 100,
      sort: [{ field: "c0", descending: true }],
      query: "x > 1",
    });
    await frame.close();
  });

  it("runs one inspection at a time, since the session takes one", async () => {
    const releases: (() => void)[] = [];
    let running = 0;
    let most = 0;
    const inspector: VariableInspector = {
      busy: false,
      inspect: (request) => {
        running += 1;
        most = Math.max(most, running);
        return new Promise((resolve) => {
          releases.push(() => {
            running -= 1;
            resolve(
              request.kind === "frame"
                ? { ok: true, value: FRAME }
                : { ok: true, value: { kind: "rows", rows: [], count: 0 } },
            );
          });
        });
      },
    };
    const frame = new FrameTableSource(
      SURFACE,
      { name: "df", steps: [] },
      "df",
      () => inspector,
    );
    const all = Promise.all([
      frame.open(),
      frame.getRows({ start: 0, limit: 100 }, [], ""),
      frame.getRows({ start: 100, limit: 100 }, [], ""),
    ]);
    for (let n = 0; n < 3; n += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(releases.length, n + 1);
      releases[n]?.();
    }
    const answers = await all;
    assert.ok(answers.every((answer) => answer.ok));
    assert.equal(most, 1);
  });

  it("says the filter is a pandas query, and passes pandas' refusal through", async () => {
    const { source: frame } = source((request) =>
      request.kind === "frame"
        ? { ok: true, value: FRAME }
        : {
            ok: true,
            value: {
              kind: "error",
              reason: "query",
              detail: "SyntaxError: invalid syntax",
            },
          },
    );
    assert.match(frame.filterPlaceholder, /pandas query/);
    await frame.open();
    const page = await frame.getRows({ start: 0, limit: 100 }, [], "x >");
    assert.ok(!page.ok);
    assert.equal(
      page.message,
      "pandas could not apply this filter: SyntaxError: invalid syntax",
    );
    assert.match(page.logDetail, /"query": SyntaxError/);
  });

  it("reports a frame whose columns have changed, a failed job, and an answer of the wrong kind", async () => {
    const changed = source(() => ({
      ok: true,
      value: { kind: "error", reason: "changed" },
    }));
    const rows = await changed.source.getRows({ start: 0, limit: 1 }, [], "");
    assert.ok(!rows.ok);
    assert.match(rows.message, /columns have changed/);

    const failed = source(() =>
      fail(
        { code: "backend-gone", detail: "session gone" },
        "inspecting a variable",
      ),
    );
    const opened = await failed.source.open();
    assert.ok(!opened.ok);
    assert.match(opened.message, /session ended/);

    const wrong = source(() => ({
      ok: true,
      value: { kind: "rows", rows: [], count: 0 },
    }));
    const odd = await wrong.source.open();
    assert.ok(!odd.ok);
    assert.match(odd.logDetail, /answered "rows"/);
  });

  it("says so when no session holds the value any more", async () => {
    const frame = new FrameTableSource(
      SURFACE,
      { name: "df", steps: [] },
      "df",
      () => undefined,
    );
    const opened = await frame.open();
    assert.ok(!opened.ok);
    assert.match(opened.message, /no longer in use/);
    const rows = await frame.getRows({ start: 0, limit: 1 }, [], "");
    assert.ok(!rows.ok);
  });

  it("keys each value apart, so two frames open in two tabs", () => {
    const one = source(tree, { name: "d", steps: [1] }).source;
    const two = source(tree, { name: "d", steps: [2] }).source;
    assert.notEqual(one.key, two.key);
    assert.equal(one.logPrefix, "Variables");
  });
});

describe("variables/frameSource: first rows (14c-iii)", () => {
  const FRAME: InspectResult = {
    kind: "frame",
    trail: ["df"],
    type: "DataFrame",
    columns: [
      { field: "i0", label: "", dtype: "int64", numeric: true },
      { field: "c0", label: "name", dtype: "str", numeric: false },
    ],
    rowCount: 300,
    signature: "sig-1",
    firstRows: [
      [0, "a"],
      [1, "b"],
    ],
  };

  it("asks for the first rows with the frame, and serves a window they cover with no job", async () => {
    const inspector = scripted((request) =>
      request.kind === "frame"
        ? { ok: true, value: FRAME }
        : { ok: true, value: { kind: "rows", rows: [[5, "f"]], count: 300 } },
    );
    const frame = new FrameTableSource(
      SURFACE,
      { name: "df", steps: [] },
      "df",
      () => inspector,
    );
    assert.deepEqual(await frame.open(), {
      ok: true,
      value: { rowCount: 300 },
    });
    assert.deepEqual(inspector.requests, [
      { kind: "frame", path: { name: "df", steps: [] }, firstRows: FIRST_ROWS },
    ]);

    assert.deepEqual(await frame.getRows({ start: 0, limit: 2 }, [], ""), {
      ok: true,
      value: { rows: [{ cells: [0, "a"] }, { cells: [1, "b"] }], count: 300 },
    });
    assert.equal(inspector.requests.length, 1);

    // Past them, or sorted, the session pages as before.
    await frame.getRows({ start: 0, limit: 100 }, [], "");
    await frame.getRows(
      { start: 0, limit: 2 },
      [{ key: "c0", direction: "ascending" }],
      "",
    );
    assert.deepEqual(
      inspector.requests.slice(1).map((request) => request.kind),
      ["rows", "rows"],
    );
    await frame.close();
  });
});

describe("variables/summarySource (14c-iii)", () => {
  const PATH = { name: "d", steps: [1] };
  const SUMMARY: InspectResult = {
    kind: "summary",
    trail: ["d", "'frame'"],
    type: "DataFrame",
    rowCount: 2,
    columns: [
      {
        field: "c0",
        label: "price",
        dtype: "float64",
        count: 2,
        nulls: 0,
        min: 1,
        max: 2,
        mean: 1.5,
        std: 0.7,
      },
      {
        field: "c1",
        label: "name",
        dtype: "object",
        count: 1,
        nulls: 1,
        unique: 1,
        top: "a",
      },
    ],
    omitted: 0,
  };

  it("summarises the frame in one inspection, then filters and sorts what it holds", async () => {
    const inspector = scripted(() => ({ ok: true, value: SUMMARY }));
    const summary = new SummaryTableSource(
      SURFACE,
      PATH,
      "d › 'frame'",
      () => inspector,
    );
    assert.match(summary.title, /d › 'frame'/);
    assert.match(summary.title, /column summary/);

    assert.deepEqual(await summary.open(), {
      ok: true,
      value: { rowCount: 2 },
    });
    assert.deepEqual(inspector.requests, [{ kind: "summary", path: PATH }]);

    const columns = await summary.getColumns();
    assert.ok(columns.ok);
    assert.equal(columns.value[0]?.label, "Column");
    assert.equal(columns.value.length, 11);

    const filtered = await summary.getRows({ start: 0, limit: 10 }, [], "NAM");
    assert.ok(filtered.ok);
    assert.deepEqual(
      filtered.value.rows.map((row) => row.cells[0]),
      ["name"],
    );
    const sorted = await summary.getRows(
      { start: 0, limit: 10 },
      [{ key: "nulls", direction: "descending" }],
      "",
    );
    assert.ok(sorted.ok);
    assert.deepEqual(
      sorted.value.rows.map((row) => row.cells[0]),
      ["name", "price"],
    );
    assert.equal(inspector.requests.length, 1);
    await summary.close();
  });

  it("says why when no session holds the frame, the job fails, or the value is not a frame", async () => {
    const gone = await new SummaryTableSource(
      SURFACE,
      PATH,
      "t",
      () => undefined,
    ).open();
    assert.ok(!gone.ok);
    assert.match(gone.message, /no longer in use/);

    const failed = await new SummaryTableSource(SURFACE, PATH, "t", () =>
      scripted(() =>
        fail({ code: "busy", running: "r1" }, "inspecting a variable"),
      ),
    ).open();
    assert.ok(!failed.ok);

    const refused = await new SummaryTableSource(SURFACE, PATH, "t", () =>
      scripted(() => ({
        ok: true,
        value: { kind: "error", reason: "not-frame" },
      })),
    ).open();
    assert.ok(!refused.ok);
  });

  it("keys a summary apart from the frame's own tab", () => {
    const summary = new SummaryTableSource(SURFACE, PATH, "t", () => undefined);
    const frame = new FrameTableSource(SURFACE, PATH, "t", () => undefined);
    assert.notEqual(summary.key, frame.key);
  });
});
