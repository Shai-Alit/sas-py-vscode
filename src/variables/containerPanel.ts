// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * A container's children in an editor tab (14c-ii, ADR-0050): a dict, list,
 * tuple or set as a table, with a breadcrumb above it. A double-click on a
 * child that is itself a container goes a level deeper in the same tab; one
 * on a frame opens it in the data viewer.
 *
 * One tab per global, keyed by surface and name: opening the same global
 * again reveals its tab and goes back to the global's own level.
 *
 * **A tab does not reload itself after a run.** It marks itself stale and
 * offers Refresh. Reloading is a job in the run's session, and one started
 * the moment a notebook cell ends would take the session ahead of the next
 * cell of a Run All, which would then be refused as busy.
 */

import * as vscode from "vscode";

import {
  type InspectChildrenResult,
  type VariableEntry,
  type VariablePath,
} from "../backend/backend";
import { localiseBackendProblem } from "../backend/messages";
import { problemOf } from "./frameModel";
import { gridText, localiseInspectProblem, sessionGoneText } from "./messages";
import { openKind, type VariableInspector } from "./model";
import { variablesHtml } from "./webviewHtml";
import {
  childPosition,
  childRows,
  type ShowMessage,
  toWebviewMessage,
} from "./webviewModel";

const VIEW_TYPE = "pythonOnViya.variableContainer";

/** The breadcrumb's separator, also used in a tab's title. */
export const TRAIL_SEPARATOR = " › ";

/** The parts of a `vscode.WebviewPanel` a tab uses, so a test can stand in
 * for one, as `dataViewerPanel.ts`'s `DataWebviewPanel` does. */
export interface ContainerWebviewPanel extends vscode.Disposable {
  title: string;
  readonly webview: {
    html: string;
    readonly cspSource: string;
    asWebviewUri(localResource: vscode.Uri): vscode.Uri;
    postMessage(message: unknown): Thenable<boolean>;
    onDidReceiveMessage(
      listener: (message: unknown) => void,
    ): vscode.Disposable;
  };
  reveal(viewColumn?: vscode.ViewColumn, preserveFocus?: boolean): void;
  onDidDispose(listener: () => void): vscode.Disposable;
}

export interface ContainerPanelDeps {
  /** The backend holding `surface`'s namespace, looked up on every load. */
  inspectorFor(surface: string): VariableInspector | undefined;
  /** Opens a frame among the children in the data viewer. */
  openFrame(surface: string, path: VariablePath, title: string): void;
  createPanel?: ((title: string) => ContainerWebviewPanel) | undefined;
  log?: vscode.LogOutputChannel | undefined;
}

/** A row of a tab, found again for the right-click menu (14c-iii). */
export interface ContainerRow {
  readonly surface: string;
  /** Where the row's value sits. */
  readonly path: VariablePath;
  readonly entry: VariableEntry;
  /** What a view of it is titled: the tab's breadcrumb and the row's
   * name, as a double-click on it titles one. */
  readonly title: string;
  /** The listing it came from is the one on screen and current: positions
   * from it still lead to the value. */
  readonly current: boolean;
}

export class ContainerPanels implements vscode.Disposable {
  private readonly panels = new Map<string, ContainerPanel>();
  /** Counts tabs, to give each its own scope. */
  private opened = 0;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly deps: ContainerPanelDeps,
  ) {}

  /** Opens `path`'s container, or reveals the tab its global already has
   * and moves it there. Resolves once that load has settled. */
  async open(surface: string, path: VariablePath): Promise<void> {
    const key = `${surface}\u0000${path.name}`;
    const existing = this.panels.get(key);
    if (existing !== undefined) {
      existing.reveal();
      await existing.navigate(path.steps);
      return;
    }
    this.opened += 1;
    const panel = new ContainerPanel(
      `tab:${String(this.opened)}`,
      surface,
      path,
      this.deps.createPanel?.(path.name) ??
        createRealPanel(this.extensionUri, path.name),
      this.extensionUri,
      this.deps,
      () => this.panels.delete(key),
    );
    this.panels.set(key, panel);
    await panel.start();
  }

  /** The row `id` of the tab whose scope is `scope`, or `undefined`. */
  rowAt(scope: string, id: string): ContainerRow | undefined {
    for (const panel of this.panels.values()) {
      if (panel.scope === scope) return panel.rowAt(id);
    }
    return undefined;
  }

  /** `surface`'s namespace may have changed (`undefined`: every surface's):
   * its tabs offer Refresh. */
  markStale(surface: string | undefined): void {
    for (const panel of this.panels.values()) {
      if (surface === undefined || panel.surface === surface) {
        panel.markStale();
      }
    }
  }

  dispose(): void {
    for (const panel of [...this.panels.values()]) panel.dispose();
    this.panels.clear();
  }
}

class ContainerPanel implements vscode.Disposable {
  /** The global this tab belongs to. */
  private readonly name: string;
  private steps: readonly number[];
  private trail: readonly string[];
  private result: InspectChildrenResult | undefined;
  private note: string | undefined;
  private problem = false;
  private stale = false;
  /** A load is in flight: the rows on screen are not `steps`' children. */
  private loading = false;
  private ready = false;
  /** Counts loads, so an answer a later load has overtaken is dropped. */
  private loads = 0;
  private readonly controller = new AbortController();
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(
    /** Names this tab to the right-click menu's commands. */
    readonly scope: string,
    readonly surface: string,
    path: VariablePath,
    private readonly panel: ContainerWebviewPanel,
    private readonly extensionUri: vscode.Uri,
    private readonly deps: ContainerPanelDeps,
    private readonly onDisposed: () => void,
  ) {
    this.name = path.name;
    this.steps = path.steps;
    this.trail = [path.name];
  }

  async start(): Promise<void> {
    this.panel.webview.html = variablesHtml(
      this.panel.webview,
      this.extensionUri,
      "editor",
    );
    this.subscriptions.push(
      this.panel.webview.onDidReceiveMessage((message) => {
        void this.receive(message);
      }),
      this.panel.onDidDispose(() => {
        this.dispose();
      }),
    );
    await this.load();
  }

  reveal(): void {
    this.panel.reveal(vscode.ViewColumn.Active, false);
  }

  async navigate(steps: readonly number[]): Promise<void> {
    this.steps = steps;
    await this.load();
  }

  markStale(): void {
    this.stale = true;
    this.post();
  }

  rowAt(id: string): ContainerRow | undefined {
    const entries = this.result?.entries ?? [];
    const position = childPosition(id, entries.length);
    const entry = position === undefined ? undefined : entries[position];
    if (position === undefined || entry === undefined) return undefined;
    return {
      surface: this.surface,
      path: { name: this.name, steps: [...this.steps, position] },
      entry,
      title: [...this.trail, entry.name].join(TRAIL_SEPARATOR),
      current: !this.loading && !this.stale,
    };
  }

  dispose(): void {
    if (this.controller.signal.aborted) return;
    this.controller.abort();
    for (const subscription of this.subscriptions) subscription.dispose();
    this.subscriptions.length = 0;
    this.onDisposed();
    this.panel.dispose();
  }

  private async receive(raw: unknown): Promise<void> {
    const message = toWebviewMessage(raw);
    if (message === undefined) return;
    switch (message.type) {
      case "ready":
        this.ready = true;
        this.post();
        return;
      case "refresh":
        await this.load();
        return;
      case "trail":
        if (message.depth <= this.steps.length) {
          await this.navigate(this.steps.slice(0, message.depth));
        }
        return;
      case "open":
        await this.open(message.id);
        return;
    }
  }

  private async open(id: string): Promise<void> {
    // Positions index the listing on screen. While it is loading it belongs
    // to another level, and once stale to an earlier namespace: Refresh
    // first.
    if (this.loading || this.stale) return;
    const entries = this.result?.entries ?? [];
    const position = childPosition(id, entries.length);
    const entry = position === undefined ? undefined : entries[position];
    if (position === undefined || entry === undefined) return;
    const steps = [...this.steps, position];
    switch (openKind(entry)) {
      case "children":
        await this.navigate(steps);
        return;
      case "frame":
        this.deps.openFrame(
          this.surface,
          { name: this.name, steps },
          [...this.trail, entry.name].join(TRAIL_SEPARATOR),
        );
        return;
      case undefined:
        return;
    }
  }

  private async load(): Promise<void> {
    const load = ++this.loads;
    this.note = vscode.l10n.t("Loading…");
    this.problem = false;
    this.loading = true;
    this.post();

    const inspector = this.deps.inspectorFor(this.surface);
    if (inspector === undefined) {
      this.show(undefined, sessionGoneText(), true);
      return;
    }
    const answer = await inspector.inspect(
      { kind: "children", path: { name: this.name, steps: this.steps } },
      this.controller.signal,
    );
    if (load !== this.loads || this.controller.signal.aborted) return;

    if (!answer.ok) {
      this.deps.log?.warn(vscode.l10n.t("Variables: {0}", answer.reason));
      // A refusal while a run is in flight is worth retrying once it ends.
      this.stale = answer.problem.code === "busy";
      this.show(undefined, localiseBackendProblem(answer.problem), true);
      return;
    }
    if (answer.value.kind !== "children") {
      this.show(
        undefined,
        localiseInspectProblem(problemOf(answer.value)),
        true,
      );
      return;
    }
    const result = answer.value;
    this.stale = false;
    this.trail = result.trail;
    this.panel.title = result.trail.join(TRAIL_SEPARATOR);
    const note =
      result.omitted > 0
        ? vscode.l10n.t(
            "{0} more items are not shown: only the first {1} are listed.",
            result.omitted,
            result.entries.length,
          )
        : result.entries.length === 0
          ? vscode.l10n.t("This {0} is empty.", result.type)
          : undefined;
    this.show(result, note, false);
  }

  private show(
    result: InspectChildrenResult | undefined,
    note: string | undefined,
    problem: boolean,
  ): void {
    this.result = result;
    this.note = note;
    this.problem = problem;
    this.loading = false;
    this.post();
  }

  private post(): void {
    if (!this.ready || this.controller.signal.aborted) return;
    const message: ShowMessage = {
      type: "show",
      scope: this.scope,
      text: gridText(),
      rows: childRows(this.result?.entries ?? []),
      note: this.note,
      problem: this.problem,
      trail: this.trail.slice(0, this.steps.length + 1),
      stale: this.stale,
    };
    void this.panel.webview.postMessage(message);
  }
}

function createRealPanel(
  extensionUri: vscode.Uri,
  title: string,
): ContainerWebviewPanel {
  return vscode.window.createWebviewPanel(
    VIEW_TYPE,
    title,
    { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
    {
      enableScripts: true,
      // As the data viewer: a hidden tab is reloaded, and `ready` replays it.
      retainContextWhenHidden: false,
      localResourceRoots: [
        vscode.Uri.joinPath(extensionUri, "dist", "webview"),
      ],
    },
  );
}
