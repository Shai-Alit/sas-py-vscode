// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import * as vscode from "vscode";

import {
  type VariableEntry,
  type VariablePath,
} from "../../../src/backend/backend";
import { type VariablesSnapshot } from "../../../src/backend/variablesSnapshot";
import {
  RUN_FILE_SURFACE,
  type VariableInspector,
} from "../../../src/variables/model";
import {
  activeSurface,
  notebookLabel,
  VARIABLES_VIEW_ID,
  variableOpener,
  VariablesView,
  type VariablesWebviewView,
} from "../../../src/variables/variablesView";
import { type ShowMessage } from "../../../src/variables/webviewModel";
import { extensionId } from "../../helpers/manifest";

const DF: VariableEntry = {
  name: "df",
  type: "DataFrame",
  module: "pandas.core.frame",
  shape: [3, 2],
  bytes: 2048,
};
const X: VariableEntry = {
  name: "x",
  type: "int",
  module: "builtins",
  value: "41",
};
const D: VariableEntry = {
  name: "d",
  type: "dict",
  module: "builtins",
  length: 1,
  value: "{'a': 1}",
};
const SNAPSHOT: VariablesSnapshot = { variables: [D, DF, X], omitted: 0 };
const NOTEBOOK = "file:///work/analysis.ipynb";

function inspector(busy = false): VariableInspector {
  return {
    busy,
    inspect: () => Promise.reject(new Error("not called")),
  };
}

/** A stand-in for the `WebviewView`: the real view id is registered by the
 * extension under test. It records what the host posts and lets a test send
 * what the webview would. */
function fakeView(): {
  readonly view: VariablesWebviewView;
  readonly posted: ShowMessage[];
  readonly send: (message: unknown) => void;
  readonly last: () => ShowMessage;
} {
  const posted: ShowMessage[] = [];
  let listener: ((message: unknown) => void) | undefined;
  const view: VariablesWebviewView = {
    description: undefined,
    webview: {
      options: {},
      html: "",
      cspSource: "vscode-webview-resource:",
      asWebviewUri: (uri) => uri,
      postMessage: (message) => {
        posted.push(message as ShowMessage);
        return Promise.resolve(true);
      },
      onDidReceiveMessage: (callback) => {
        listener = callback;
        return new vscode.Disposable(() => {
          listener = undefined;
        });
      },
    },
    onDidDispose: () => new vscode.Disposable(() => undefined),
  };
  return {
    view,
    posted,
    send: (message) => listener?.(message),
    last: () => {
      const message = posted.at(-1);
      assert.ok(message, "nothing was posted");
      return message;
    },
  };
}

function attached(
  onOpen: (surface: string, entry: VariableEntry) => void = () => undefined,
): {
  readonly provider: VariablesView;
} & ReturnType<typeof fakeView> {
  const provider = new VariablesView(vscode.Uri.file("/extension"), onOpen);
  const fake = fakeView();
  provider.attach(fake.view);
  fake.send({ type: "ready" });
  return { provider, ...fake };
}

function names(message: ShowMessage): string[] {
  return message.rows.map((row) => row.name);
}

describe("variables/variablesView (14c, a table since 14c-ii)", () => {
  it("is contributed to the Python on Viya container as a webview view", () => {
    const manifest = vscode.extensions.getExtension(extensionId())
      ?.packageJSON as {
      contributes: {
        views: Record<string, readonly { id: string; type?: string }[]>;
      };
    };
    const view = manifest.contributes.views.pythonOnViya?.find(
      (each) => each.id === VARIABLES_VIEW_ID,
    );
    assert.equal(view?.type, "webview");
  });

  it("loads the bundled script under a nonce-only CSP", () => {
    const { provider, view } = attached();
    const html = view.webview.html;
    assert.match(html, /script-src 'nonce-[0-9a-f-]+';/);
    assert.doesNotMatch(html, /script-src[^;]*unsafe-inline/);
    assert.match(html, /variables\.js/);
    assert.equal(view.webview.options.enableScripts, true);
    provider.dispose();
  });

  it("posts nothing until the webview says it is ready, then the current state", () => {
    const provider = new VariablesView(
      vscode.Uri.file("/extension"),
      () => undefined,
    );
    const fake = fakeView();
    provider.attach(fake.view);
    provider.runEnded(RUN_FILE_SURFACE, SNAPSHOT);
    assert.equal(fake.posted.length, 0);
    fake.send({ type: "ready" });
    assert.deepEqual(names(fake.last()), ["d", "df", "x"]);
    provider.dispose();
  });

  it("starts on Run File with an invitation to run something", () => {
    const { provider, view, last } = attached();
    assert.deepEqual(last().rows, []);
    assert.equal(view.description, "Run File");
    assert.match(last().note ?? "", /Run a Python file or notebook cell/);
    assert.equal(last().problem, false);
    provider.dispose();
  });

  it("lists a delivered snapshot's names as rows with four localised headers, and no note", () => {
    const { provider, last } = attached();
    provider.runStarted(RUN_FILE_SURFACE);
    assert.equal(last().note, "Running…");
    provider.runEnded(RUN_FILE_SURFACE, SNAPSHOT);

    const message = last();
    assert.deepEqual(names(message), ["d", "df", "x"]);
    const frame = message.rows[1];
    assert.equal(frame?.type, "DataFrame");
    assert.equal(frame.size, "(3, 2)  2.0 KiB");
    assert.equal(frame.opens, true);
    assert.equal(message.rows[2]?.opens, false);
    assert.deepEqual(
      [
        message.text.name,
        message.text.type,
        message.text.size,
        message.text.value,
      ],
      ["Name", "Type", "Size", "Value"],
    );
    assert.equal(message.note, undefined);
    assert.equal(message.trail, undefined);
    provider.dispose();
  });

  it("keeps the previous snapshot during a run, and marks it stale when the run delivers none", () => {
    const { provider, last } = attached();
    provider.runEnded(RUN_FILE_SURFACE, SNAPSHOT);
    provider.runStarted(RUN_FILE_SURFACE);
    assert.match(
      last().note ?? "",
      /showing the variables from the previous run/,
    );
    assert.equal(last().rows.length, 3);
    provider.runEnded(RUN_FILE_SURFACE, undefined);
    assert.match(
      last().note ?? "",
      /could not be read, so these are from an earlier run/,
    );
    assert.equal(last().problem, true);
    assert.equal(last().rows.length, 3);
    provider.dispose();
  });

  it("says how many names were left out, in the singular for one", () => {
    const { provider, last } = attached();
    provider.runEnded(RUN_FILE_SURFACE, { ...SNAPSHOT, omitted: 12 });
    assert.match(last().note ?? "", /^12 more variables are not shown/);
    provider.runEnded(RUN_FILE_SURFACE, { ...SNAPSHOT, omitted: 1 });
    assert.equal(
      last().note,
      "1 more variable is not shown: the list is limited in size.",
    );
    provider.dispose();
  });

  it("says the list could not be read when a first run delivers none", () => {
    const { provider, last } = attached();
    provider.runStarted(RUN_FILE_SURFACE);
    provider.runEnded(RUN_FILE_SURFACE, undefined);
    assert.equal(last().note, "The last run's variables could not be read.");
    assert.deepEqual(last().rows, []);
    provider.dispose();
  });

  it("says so when a run left no names", () => {
    const { provider, last } = attached();
    provider.runEnded(RUN_FILE_SURFACE, { variables: [], omitted: 0 });
    assert.equal(last().note, "The last run left no variables.");
    provider.dispose();
  });

  it("forgets every surface at once, and their backends with them", () => {
    const { provider, last } = attached();
    provider.runEnded(RUN_FILE_SURFACE, SNAPSHOT, inspector());
    provider.runEnded(NOTEBOOK, SNAPSHOT, inspector());
    const changed: (string | undefined)[] = [];
    provider.onDidChangeNamespace((surface) => changed.push(surface));
    provider.forgetAll();
    assert.deepEqual(last().rows, []);
    assert.match(last().note ?? "", /Run a Python file or notebook cell/);
    assert.equal(provider.inspectorFor(RUN_FILE_SURFACE), undefined);
    assert.equal(provider.inspectorFor(NOTEBOOK), undefined);
    assert.deepEqual(changed, [undefined]);
    provider.show(NOTEBOOK);
    assert.deepEqual(last().rows, []);
    provider.dispose();
  });

  it("keeps each surface's snapshot apart, and posts only for the surface on screen", () => {
    const { provider, view, posted, last } = attached();
    provider.runEnded(NOTEBOOK, SNAPSHOT);
    assert.deepEqual(last().rows, [], "Run File is still on screen");
    const before = posted.length;
    provider.runStarted(NOTEBOOK);
    assert.equal(
      posted.length,
      before,
      "a run on another surface posts nothing",
    );

    provider.show(NOTEBOOK);
    assert.equal(view.description, "analysis.ipynb");
    assert.equal(last().rows.length, 3);
    const shown = posted.length;
    provider.show(undefined);
    provider.show(NOTEBOOK);
    assert.equal(posted.length, shown, "staying put posts nothing");

    provider.show(RUN_FILE_SURFACE);
    assert.deepEqual(last().rows, []);
    provider.dispose();
  });

  it("tells listeners which surface's namespace changed", () => {
    const { provider } = attached();
    const changed: (string | undefined)[] = [];
    provider.onDidChangeNamespace((surface) => changed.push(surface));
    provider.runEnded(NOTEBOOK, undefined);
    provider.forget(NOTEBOOK);
    assert.deepEqual(changed, [NOTEBOOK, NOTEBOOK]);
    provider.dispose();
  });

  it("forgets a closed notebook's snapshot", () => {
    const { provider, last } = attached();
    provider.runEnded(NOTEBOOK, SNAPSHOT);
    provider.show(NOTEBOOK);
    provider.forget(NOTEBOOK);
    assert.deepEqual(last().rows, []);
    assert.match(last().note ?? "", /Run a Python file or notebook cell/);
    provider.forget("file:///other.ipynb");
    provider.dispose();
  });

  it("hands each run's backend out for its own surface", () => {
    const { provider } = attached();
    const first = inspector();
    provider.runEnded(RUN_FILE_SURFACE, SNAPSHOT, first);
    assert.equal(provider.inspectorFor(RUN_FILE_SURFACE), first);
    assert.equal(provider.inspectorFor(NOTEBOOK), undefined);
    provider.dispose();
  });

  it("opens a row that opens, on the surface on screen, and ignores the rest", () => {
    const opened: [string, string][] = [];
    const { provider, send } = attached((surface, entry) =>
      opened.push([surface, entry.name]),
    );
    provider.runEnded(NOTEBOOK, SNAPSHOT);
    provider.show(NOTEBOOK);
    send({ type: "open", id: "df" });
    send({ type: "open", id: "d" });
    send({ type: "open", id: "x" });
    send({ type: "open", id: "missing" });
    send({ type: "open" });
    send({ type: "trail", depth: 0 });
    assert.deepEqual(opened, [
      [NOTEBOOK, "df"],
      [NOTEBOOK, "d"],
    ]);
    provider.dispose();
  });

  describe("notebookLabel", () => {
    it("names a notebook surface by its file, and falls back to the raw key", () => {
      assert.equal(notebookLabel(NOTEBOOK), "analysis.ipynb");
      assert.equal(notebookLabel("file:///"), "file:///");
      assert.ok(notebookLabel("::not a uri::").length > 0);
    });
  });

  describe("variableOpener", () => {
    function opener(busy: boolean | undefined): {
      readonly containers: [string, VariablePath][];
      readonly frames: [string, VariablePath, string][];
      readonly open: (surface: string, entry: VariableEntry) => void;
    } {
      const containers: [string, VariablePath][] = [];
      const frames: [string, VariablePath, string][] = [];
      const open = variableOpener(
        {
          inspectorFor: () =>
            busy === undefined ? undefined : inspector(busy),
        },
        {
          open: (surface, path) => {
            containers.push([surface, path]);
            return Promise.resolve();
          },
        },
        (surface, path, title) => frames.push([surface, path, title]),
      );
      return { containers, frames, open };
    }

    it("opens a container in a tab and a frame in the data viewer, from the global itself", () => {
      const { containers, frames, open } = opener(false);
      open(NOTEBOOK, D);
      open(NOTEBOOK, DF);
      open(NOTEBOOK, X);
      assert.deepEqual(containers, [[NOTEBOOK, { name: "d", steps: [] }]]);
      assert.deepEqual(frames, [[NOTEBOOK, { name: "df", steps: [] }, "df"]]);
    });

    it("opens nothing while the surface's session is running", () => {
      const { containers, frames, open } = opener(true);
      open(NOTEBOOK, D);
      open(NOTEBOOK, DF);
      assert.deepEqual(containers, []);
      assert.deepEqual(frames, []);
    });

    it("still opens when no backend is known, so the tab can say why", () => {
      const { containers, open } = opener(undefined);
      open(NOTEBOOK, D);
      assert.equal(containers.length, 1);
    });
  });

  describe("activeSurface", () => {
    const notebookEditor = {
      notebook: { uri: vscode.Uri.parse(NOTEBOOK) },
    } as unknown as vscode.NotebookEditor;
    const editor = (languageId: string, scheme = "file"): vscode.TextEditor =>
      ({
        document: {
          languageId,
          uri: vscode.Uri.from({ scheme, path: "/a.py" }),
        },
      }) as unknown as vscode.TextEditor;

    it("picks the notebook when a notebook editor is active", () => {
      assert.equal(
        activeSurface(notebookEditor, editor("python", "vscode-notebook-cell")),
        NOTEBOOK,
      );
    });

    it("picks Run File for a Python file", () => {
      assert.equal(
        activeSurface(undefined, editor("python")),
        RUN_FILE_SURFACE,
      );
    });

    it("picks nothing for a notebook cell without its notebook, another language, or no editor", () => {
      assert.equal(
        activeSurface(undefined, editor("python", "vscode-notebook-cell")),
        undefined,
      );
      assert.equal(activeSurface(undefined, editor("markdown")), undefined);
      assert.equal(activeSurface(undefined, undefined), undefined);
    });
  });
});
