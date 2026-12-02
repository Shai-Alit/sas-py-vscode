// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import * as vscode from "vscode";

import { type VariablesSnapshot } from "../../../src/backend/variablesSnapshot";
import { RUN_FILE_SURFACE } from "../../../src/variables/model";
import {
  activeSurface,
  VARIABLES_VIEW_ID,
  VariablesView,
} from "../../../src/variables/variablesView";
import { extensionId } from "../../helpers/manifest";

const DF = {
  name: "df",
  type: "DataFrame",
  module: "pandas.core.frame",
  shape: [3, 2],
  bytes: 2048,
};
const X = { name: "x", type: "int", module: "builtins", value: "41" };
const SNAPSHOT: VariablesSnapshot = { variables: [DF, X], omitted: 0 };
const NOTEBOOK = "file:///work/analysis.ipynb";

/** The parts of a `TreeView` the provider writes. The real view id is
 * registered by the extension under test, so a second `createTreeView` on it
 * is not an option here. */
function fakeView(): { message: string; description: string | undefined } {
  return { message: "", description: undefined };
}

function attached(): {
  readonly provider: VariablesView;
  readonly view: ReturnType<typeof fakeView>;
  readonly fired: { count: number };
} {
  const provider = new VariablesView();
  const view = fakeView();
  const fired = { count: 0 };
  provider.onDidChangeTreeData(() => {
    fired.count += 1;
  });
  provider.attach(view as unknown as vscode.TreeView<never>);
  return { provider, view, fired };
}

describe("variables/variablesView (14c)", () => {
  it("is contributed to the Python on Viya container", () => {
    const manifest = vscode.extensions.getExtension(extensionId())
      ?.packageJSON as {
      contributes: { views: Record<string, readonly { id: string }[]> };
    };
    assert.ok(
      manifest.contributes.views.pythonOnViya?.some(
        (view) => view.id === VARIABLES_VIEW_ID,
      ),
    );
  });

  it("starts on Run File with an invitation to run something", () => {
    const { provider, view } = attached();
    assert.deepEqual(provider.getChildren(), []);
    assert.equal(view.description, "Run File");
    assert.match(view.message, /Run a Python file or notebook cell/);
    provider.dispose();
  });

  it("lists a delivered snapshot's names as rows, with no message", () => {
    const { provider, view, fired } = attached();
    provider.runStarted(RUN_FILE_SURFACE);
    assert.equal(view.message, "Running…");
    provider.runEnded(RUN_FILE_SURFACE, SNAPSHOT);

    const children = provider.getChildren();
    assert.deepEqual(
      children.map((entry) => entry.name),
      ["df", "x"],
    );
    assert.equal(provider.getChildren(children[0]).length, 0);
    const item = provider.getTreeItem(children[0] ?? DF);
    assert.equal(item.label, "df");
    assert.equal(item.description, "DataFrame  (3, 2)  2.0 KiB");
    assert.equal(item.collapsibleState, vscode.TreeItemCollapsibleState.None);
    assert.equal(view.message, "");
    assert.ok(fired.count >= 3);
    provider.dispose();
  });

  it("keeps the previous snapshot during a run, and marks it stale when the run delivers none", () => {
    const { provider, view } = attached();
    provider.runEnded(RUN_FILE_SURFACE, SNAPSHOT);
    provider.runStarted(RUN_FILE_SURFACE);
    assert.match(view.message, /showing the variables from the previous run/);
    assert.equal(provider.getChildren().length, 2);
    provider.runEnded(RUN_FILE_SURFACE, undefined);
    assert.match(
      view.message,
      /could not be read, so these are from an earlier run/,
    );
    assert.equal(provider.getChildren().length, 2);
    provider.dispose();
  });

  it("says how many names were left out", () => {
    const { provider, view } = attached();
    provider.runEnded(RUN_FILE_SURFACE, { ...SNAPSHOT, omitted: 12 });
    assert.match(view.message, /^12 more variables are not shown/);
    provider.dispose();
  });

  it("uses the singular for one name left out", () => {
    const { provider, view } = attached();
    provider.runEnded(RUN_FILE_SURFACE, { ...SNAPSHOT, omitted: 1 });
    assert.equal(
      view.message,
      "1 more variable is not shown: the list is limited in size.",
    );
    provider.dispose();
  });

  it("says the list could not be read when a first run delivers none", () => {
    const { provider, view } = attached();
    provider.runStarted(RUN_FILE_SURFACE);
    provider.runEnded(RUN_FILE_SURFACE, undefined);
    assert.equal(view.message, "The last run's variables could not be read.");
    assert.deepEqual(provider.getChildren(), []);
    provider.dispose();
  });

  it("forgets every surface at once", () => {
    const { provider, view } = attached();
    provider.runEnded(RUN_FILE_SURFACE, SNAPSHOT);
    provider.runEnded(NOTEBOOK, SNAPSHOT);
    provider.forgetAll();
    assert.deepEqual(provider.getChildren(), []);
    assert.match(view.message, /Run a Python file or notebook cell/);
    provider.show(NOTEBOOK);
    assert.deepEqual(provider.getChildren(), []);
    provider.dispose();
  });

  it("says so when a run left no names", () => {
    const { provider, view } = attached();
    provider.runEnded(RUN_FILE_SURFACE, { variables: [], omitted: 0 });
    assert.equal(view.message, "The last run left no variables.");
    provider.dispose();
  });

  it("keeps each surface's snapshot apart, and redraws only for the surface on screen", () => {
    const { provider, view, fired } = attached();
    provider.runEnded(NOTEBOOK, SNAPSHOT);
    assert.deepEqual(provider.getChildren(), [], "Run File is still on screen");
    const before = fired.count;
    provider.runStarted(NOTEBOOK);
    assert.equal(
      fired.count,
      before,
      "a run on another surface does not redraw",
    );

    provider.show(NOTEBOOK);
    assert.equal(view.description, "analysis.ipynb");
    assert.equal(provider.getChildren().length, 2);
    const shown = fired.count;
    provider.show(undefined);
    provider.show(NOTEBOOK);
    assert.equal(fired.count, shown, "staying put does not redraw");

    provider.show(RUN_FILE_SURFACE);
    assert.deepEqual(provider.getChildren(), []);
    provider.dispose();
  });

  it("gives rows ids unique to their surface", () => {
    const { provider } = attached();
    provider.runEnded(RUN_FILE_SURFACE, SNAPSHOT);
    const fileId = provider.getTreeItem(X).id;
    provider.runEnded(NOTEBOOK, SNAPSHOT);
    provider.show(NOTEBOOK);
    const notebookId = provider.getTreeItem(X).id;
    assert.notEqual(fileId, notebookId);
    provider.dispose();
  });

  it("forgets a closed notebook's snapshot", () => {
    const { provider, view } = attached();
    provider.runEnded(NOTEBOOK, SNAPSHOT);
    provider.show(NOTEBOOK);
    provider.forget(NOTEBOOK);
    assert.deepEqual(provider.getChildren(), []);
    assert.match(view.message, /Run a Python file or notebook cell/);
    provider.forget("file:///other.ipynb");
    provider.dispose();
  });

  it("falls back to the raw key when a notebook surface cannot be parsed as a URI", () => {
    const { provider, view } = attached();
    provider.show("::not a uri::");
    assert.ok(
      typeof view.description === "string" && view.description.length > 0,
    );
    provider.dispose();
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
