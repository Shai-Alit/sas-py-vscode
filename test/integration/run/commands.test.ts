// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import * as vscode from "vscode";

import { createProfile } from "../../../src/profile/model";
import {
  createRunCommandHandlers,
  type RunCommandDeps,
  type RunCommandEnvironment,
  type RunCommandProfiles,
  type RunCommandSessions,
} from "../../../src/run/commands";
import { EnvironmentStore } from "../../../src/run/environmentStore";
import { RunOutputChannel } from "../../../src/run/outputChannel";
import {
  RunTargetStore,
  type RunTargetProfileSource,
} from "../../../src/run/targetStore";
import { memoryMemento, testLogChannel } from "../../helpers/auth-host";

/** Every guard test in this suite reaches its refusal before `environment`
 * is ever touched — a real `EnvironmentStore` over an in-memory memento is
 * cheaper than a second hand-rolled fake for something that is never
 * exercised here. */
function fakeEnvironment(): RunCommandEnvironment {
  return new EnvironmentStore({ globalState: memoryMemento() });
}

/**
 * The commands' own guard logic — everything a run, a cancel or a reset
 * refuses *before* it would need a real `ComputeConnection`. `ProcPythonBackend`
 * already has its own full unit suite (`proc-python-backend.test.ts`); what
 * this suite is for is the thin glue above it: does the right message appear
 * for the right refusal, and does `selectRunTarget` write what the user
 * picked to the right store. A live run's actual streaming is exercised at
 * `proc-python-backend.test.ts`'s and `richOutput`'s own tiers, not repeated
 * here against a second, hand-built fake transport.
 *
 * This suite calls `createRunCommandHandlers` directly rather than
 * `registerRunCommands` — command ids are global to the whole test host, and
 * the real extension's own activation (`onStartupFinished`) has already
 * claimed `pythonOnViya.runFile` and friends before this file's `describe`
 * body ever runs. A second `vscode.commands.registerCommand` for the same id
 * throws "command already exists" regardless of `afterEach` disposal, because
 * the conflict is with the real extension's registration, not with a previous
 * test in this file. `createRunCommandHandlers` is `commands.ts`'s seam for
 * exactly this: the same guard logic, callable with this suite's own fakes,
 * with no global registration at all.
 */

function sessionsThatMustNotConnect(): RunCommandSessions {
  return {
    connect(): Promise<never> {
      throw new Error("connect() should not have been called for this guard");
    },
    isBusy: () => false,
    startSubmission: () => true,
    endSubmission: () => {
      /* no-op */
    },
    // Added 2026-08-28 (Phase 3's 3f slice) — every guard case this fake
    // serves refuses before a backend call is ever made, so there is never a
    // `backend-gone` problem for `forgetIfGone` to act on here.
    forgetProfile: () => {
      /* no-op */
    },
  };
}

function fakeProfiles(
  names: string[],
): RunCommandProfiles & RunTargetProfileSource {
  const profile = createProfile({
    id: "p1",
    endpoint: "https://viya.example.com",
  });
  let activeName: string | undefined = names[0];
  const emitter = new vscode.EventEmitter<void>();
  return {
    names: () => names,
    get: (name) => (names.includes(name) ? profile : undefined),
    setActiveName: (name) => {
      activeName = name;
      emitter.fire();
      return Promise.resolve();
    },
    active: () =>
      activeName === undefined ? undefined : { name: activeName, profile },
    onDidChange: emitter.event,
  };
}

/**
 * A `vscode.OutputChannel` double that does nothing, so that constructing a
 * `RunOutputChannel` in every test below never calls the real
 * `vscode.window.createOutputChannel`. None of these guard tests assert on
 * the transcript — `output-channel.test.ts` already covers that — and
 * `createRunCommandHandlers` builds a `RunOutputChannel` unconditionally,
 * whether or not a given guard ever writes to it. Eight tests each creating
 * and disposing a real, identically-named output channel in one extension
 * host process is what was producing "Trying to add a disposable to a
 * DisposableStore that has already been disposed of" noise in
 * `test:integration`'s own output — harmless (every assertion still passed),
 * but real VS Code API churn this suite has no reason to cause.
 */
function fakeOutputChannel(): vscode.OutputChannel {
  return {
    name: "fake",
    append() {
      /* no-op */
    },
    appendLine() {
      /* no-op */
    },
    replace() {
      /* no-op */
    },
    clear() {
      /* no-op */
    },
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- a fake implementing OutputChannel; defining `show` matches its deprecated (column, preserveFocus) overload too, nothing calls that form
    show() {
      /* no-op */
    },
    hide() {
      /* no-op */
    },
    dispose() {
      /* no-op */
    },
  };
}

function fakeRecorder(): {
  readonly reported: string[];
  readonly informed: string[];
  readonly deps: Pick<RunCommandDeps, "report" | "inform">;
} {
  const reported: string[] = [];
  const informed: string[] = [];
  return {
    reported,
    informed,
    deps: {
      report: (message) => reported.push(message),
      inform: (message) => informed.push(message),
    },
  };
}

describe("run commands — guards", () => {
  const log = testLogChannel("run commands");
  let torndown: (() => void)[] = [];

  afterEach(() => {
    for (const dispose of torndown) dispose();
    torndown = [];
  });

  function build(
    profiles: RunCommandProfiles & RunTargetProfileSource,
    deps: RunCommandDeps,
    opts: {
      environment?: RunCommandEnvironment;
      sessions?: RunCommandSessions;
    } = {},
  ) {
    const targets = new RunTargetStore(
      { workspaceState: memoryMemento() },
      profiles,
    );
    const handlers = createRunCommandHandlers(
      opts.sessions ?? sessionsThatMustNotConnect(),
      profiles,
      targets,
      opts.environment ?? fakeEnvironment(),
      log,
      // Never actually read: every test in this suite exercises a guard path
      // that returns before `ResultPanel.writeOutput` would ever be called,
      // so the real `ResultPanel` this constructs never creates a webview.
      vscode.Uri.file("/fake-extension"),
      {
        outputChannel: new RunOutputChannel({
          createChannel: () => fakeOutputChannel(),
        }),
        ...deps,
      },
    );
    torndown.push(() => {
      handlers.dispose();
      targets.dispose();
    });
    return { targets, handlers };
  }

  it("refuses runFile when the target is Local, without connecting", async () => {
    const profiles = fakeProfiles([]);
    const recorder = fakeRecorder();
    const { targets, handlers } = build(profiles, { ...recorder.deps });
    await targets.setKind("local");

    await handlers.runFile();
    assert.equal(recorder.reported.length, 1);
    assert.ok((recorder.reported[0] ?? "").includes("Local Python"));
  });

  it("refuses runSelection when viya has no active profile, without connecting", async () => {
    const profiles = fakeProfiles([]);
    const recorder = fakeRecorder();
    const { targets, handlers } = build(profiles, { ...recorder.deps });
    // Explicit: the default is Local (ADR-0020), and this test means to
    // exercise the *other* refusal — viya with nothing to run against — not
    // the one the default would give it for free.
    await targets.setKind("viya");

    await handlers.runSelection();
    assert.equal(recorder.reported.length, 1);
    assert.ok(/profile/i.test(recorder.reported[0] ?? ""));
  });

  it("refuses resetPythonState the same way runFile does", async () => {
    const profiles = fakeProfiles([]);
    const recorder = fakeRecorder();
    const { targets, handlers } = build(profiles, { ...recorder.deps });
    await targets.setKind("local");

    await handlers.resetPythonState();
    assert.equal(recorder.reported.length, 1);
  });

  it("refuses showEnvironment when the target is Local, without connecting", async () => {
    const profiles = fakeProfiles([]);
    const recorder = fakeRecorder();
    const { targets, handlers } = build(profiles, { ...recorder.deps });
    await targets.setKind("local");

    await handlers.showEnvironment();
    assert.equal(recorder.reported.length, 1);
    assert.ok((recorder.reported[0] ?? "").includes("Local Python"));
  });

  it("refuses refreshEnvironment when viya has no active profile, without connecting", async () => {
    const profiles = fakeProfiles([]);
    const recorder = fakeRecorder();
    const { targets, handlers } = build(profiles, { ...recorder.deps });
    await targets.setKind("viya");

    await handlers.refreshEnvironment();
    assert.equal(recorder.reported.length, 1);
    assert.ok(/profile/i.test(recorder.reported[0] ?? ""));
  });

  it("showEnvironment serves a cached probe without connecting", async () => {
    // Regression test for the defect this slice's own adversarial pass found
    // and fixed: `showEnvironmentImpl(false)` called `backendFor()` — hence
    // `sessions.connect()`, a real round trip and possibly an auth prompt —
    // before ever consulting the cache, defeating the point of caching for a
    // fresh or disconnected window. `sessionsThatMustNotConnect()` throws the
    // moment `connect()` is reached, so a cache hit that still opens the
    // document proves the cheap path costs no network call.
    const profiles = fakeProfiles(["verde"]);
    const recorder = fakeRecorder();
    const environment = new EnvironmentStore({ globalState: memoryMemento() });
    await environment.set("p1", {
      kind: "available",
      version: "3.12.12",
      executable: "/usr/bin/python3",
      packages: [{ name: "numpy", version: "2.0.0", importNames: ["numpy"] }],
    });
    const { targets, handlers } = build(
      profiles,
      { ...recorder.deps },
      { environment },
    );
    await targets.setKind("viya");

    await handlers.showEnvironment();

    assert.equal(recorder.reported.length, 0);
    assert.equal(
      vscode.window.activeTextEditor?.document.uri.scheme,
      "pythonOnViyaEnvironment",
    );
  });

  it("refuses searchEnvironment when the target is Local, without connecting", async () => {
    const profiles = fakeProfiles([]);
    const recorder = fakeRecorder();
    const { targets, handlers } = build(profiles, { ...recorder.deps });
    await targets.setKind("local");

    await handlers.searchEnvironment();
    assert.equal(recorder.reported.length, 1);
    assert.ok((recorder.reported[0] ?? "").includes("Local Python"));
  });

  it("searchEnvironment serves a cached probe without connecting, and copies the picked package to the clipboard", async () => {
    const profiles = fakeProfiles(["verde"]);
    const recorder = fakeRecorder();
    const environment = new EnvironmentStore({ globalState: memoryMemento() });
    await environment.set("p1", {
      kind: "available",
      version: "3.12.12",
      executable: "/usr/bin/python3",
      packages: [
        { name: "pandas", version: "3.0.0", importNames: ["pandas"] },
        { name: "numpy", version: "2.0.0", importNames: ["numpy"] },
      ],
    });
    const copied: string[] = [];
    const { targets, handlers } = build(
      profiles,
      {
        ...recorder.deps,
        // Picks the first item offered, which asserts the sort-by-name
        // below too: passing "pandas" first into `environment.set` above
        // and getting "numpy" back here would mean the picker were not
        // sorting its items at all.
        showQuickPick: (items) => Promise.resolve(items[0]),
        writeClipboardText: (text) => {
          copied.push(text);
          return Promise.resolve();
        },
      },
      { environment },
    );
    await targets.setKind("viya");

    await handlers.searchEnvironment();

    assert.equal(recorder.reported.length, 0);
    assert.deepEqual(copied, ["numpy==2.0.0"]);
    assert.equal(recorder.informed.length, 1);
    assert.ok((recorder.informed[0] ?? "").includes("numpy==2.0.0"));
  });

  it("tells the user to open a Python file when there is no suitable editor", async () => {
    const profiles = fakeProfiles(["verde"]);
    const recorder = fakeRecorder();
    const { targets, handlers } = build(profiles, {
      ...recorder.deps,
      activeTextEditor: () => undefined,
    });
    // Explicit: past the readiness check is the point of this guard, so the
    // target has to be viya-with-a-profile (not Local, ADR-0020's default)
    // for the run to reach the "no suitable editor" check at all.
    await targets.setKind("viya");

    await handlers.runFile();
    assert.equal(recorder.informed.length, 1);
    assert.ok((recorder.informed[0] ?? "").includes("Python file"));
  });

  it("tells the user to select code when running an empty selection", async () => {
    const profiles = fakeProfiles(["verde"]);

    const document = await vscode.workspace.openTextDocument({
      language: "python",
      content: "print(1)\n",
    });
    const editor = await vscode.window.showTextDocument(document);
    editor.selection = new vscode.Selection(0, 0, 0, 0);

    const recorder = fakeRecorder();
    const { targets, handlers } = build(profiles, {
      ...recorder.deps,
      activeTextEditor: () => editor,
    });
    // Explicit, same reason as the "no suitable editor" guard above: Local
    // is the default now (ADR-0020), and this guard is reached only once
    // the readiness check has already passed.
    await targets.setKind("viya");

    await handlers.runSelection();
    assert.equal(recorder.informed.length, 1);
    assert.ok(/select/i.test(recorder.informed[0] ?? ""));
  });

  it("reports nothing running when Cancel is invoked with no run in flight", async () => {
    const profiles = fakeProfiles([]);
    const recorder = fakeRecorder();
    const { handlers } = build(profiles, { ...recorder.deps });

    await handlers.cancelRun();
    assert.equal(recorder.informed.length, 1);
    assert.ok(/nothing/i.test(recorder.informed[0] ?? ""));
  });

  it("selectRunTarget: picking Local Python sets the target to local", async () => {
    const profiles = fakeProfiles(["verde"]);
    const { targets, handlers } = build(profiles, {
      showQuickPick: (items) =>
        Promise.resolve(
          items.find(
            (item) =>
              (item as { entry?: { kind?: string } }).entry?.kind === "local",
          ),
        ),
    });

    await handlers.selectRunTarget();
    assert.deepEqual(targets.status(), { kind: "local" });
  });

  it("selectRunTarget: picking a profile sets it active and the target to viya", async () => {
    const profiles = fakeProfiles(["verde", "prod"]);
    const { targets, handlers } = build(profiles, {
      showQuickPick: (items) =>
        Promise.resolve(
          items.find(
            (item) =>
              (item as { entry?: { profileName?: string } }).entry
                ?.profileName === "prod",
          ),
        ),
    });

    await handlers.selectRunTarget();
    assert.deepEqual(targets.status(), { kind: "viya", profileName: "prod" });
  });
});
