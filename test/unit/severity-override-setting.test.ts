// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import {
  applySeverityOverride,
  decideSeverityOverride,
  type InspectedSeverityOverrides,
  type SeverityOverridePort,
} from "../../src/run/severityOverrideSetting";

const UNSET: InspectedSeverityOverrides = {
  globalValue: undefined,
  workspaceValue: undefined,
  workspaceFolderValue: undefined,
};

describe("severityOverrideSetting.ts — 14b's stub-only warning guard", () => {
  it("writes the one rule when nothing is set at any scope", () => {
    assert.deepEqual(decideSeverityOverride(UNSET), {
      kind: "write",
      workspaceValue: { reportMissingModuleSource: "none" },
    });
  });

  it("merges into the workspace object, keeping its other rules", () => {
    assert.deepEqual(
      decideSeverityOverride({
        ...UNSET,
        workspaceValue: { reportUnusedImport: "warning" },
      }),
      {
        kind: "write",
        workspaceValue: {
          reportUnusedImport: "warning",
          reportMissingModuleSource: "none",
        },
      },
    );
  });

  it("does not copy a user-scope object down: VS Code merges objects across scopes", () => {
    assert.deepEqual(
      decideSeverityOverride({
        ...UNSET,
        globalValue: { reportUnusedImport: "error" },
      }),
      {
        kind: "write",
        workspaceValue: { reportMissingModuleSource: "none" },
      },
    );
  });

  it("leaves a severity the user already chose at workspace scope", () => {
    assert.deepEqual(
      decideSeverityOverride({
        ...UNSET,
        workspaceValue: { reportMissingModuleSource: "warning" },
      }),
      { kind: "already-set", currentValue: "warning" },
    );
  });

  it("leaves a severity set only at user scope", () => {
    assert.deepEqual(
      decideSeverityOverride({
        ...UNSET,
        globalValue: { reportMissingModuleSource: "information" },
      }),
      { kind: "already-set", currentValue: "information" },
    );
  });

  it("leaves a severity set only at workspace-folder scope", () => {
    assert.deepEqual(
      decideSeverityOverride({
        ...UNSET,
        workspaceFolderValue: { reportMissingModuleSource: "error" },
      }),
      { kind: "already-set", currentValue: "error" },
    );
  });

  it("is a no-op on a repeat sync, once its own value is there", () => {
    assert.deepEqual(
      decideSeverityOverride({
        ...UNSET,
        workspaceValue: { reportMissingModuleSource: "none" },
      }),
      { kind: "already-set", currentValue: "none" },
    );
  });

  it("reports the narrowest scope's value when several set the rule", () => {
    assert.deepEqual(
      decideSeverityOverride({
        globalValue: { reportMissingModuleSource: "error" },
        workspaceValue: { reportMissingModuleSource: "warning" },
        workspaceFolderValue: { reportMissingModuleSource: "information" },
      }),
      { kind: "already-set", currentValue: "information" },
    );
  });

  it("leaves everything alone when a scope's value is not an object", () => {
    for (const bad of ["none", 3, null, ["reportMissingModuleSource"]]) {
      assert.deepEqual(
        decideSeverityOverride({ ...UNSET, workspaceValue: bad }),
        { kind: "unreadable", scope: "workspace" },
        `workspaceValue ${JSON.stringify(bad)}`,
      );
    }
    assert.deepEqual(
      decideSeverityOverride({ ...UNSET, globalValue: "none" }),
      { kind: "unreadable", scope: "user" },
    );
    assert.deepEqual(
      decideSeverityOverride({ ...UNSET, workspaceFolderValue: 1 }),
      { kind: "unreadable", scope: "workspace folder" },
    );
  });

  it("ignores a rule name inherited from the prototype chain", () => {
    const inherited = Object.create({
      reportMissingModuleSource: "warning",
    }) as Record<string, unknown>;
    assert.deepEqual(
      decideSeverityOverride({ ...UNSET, workspaceValue: inherited }),
      {
        kind: "write",
        workspaceValue: { reportMissingModuleSource: "none" },
      },
    );
  });
});

describe("severityOverrideSetting.ts — applySeverityOverride", () => {
  /** A fake port that records every `update` and can be told to throw. */
  function fakePort(
    inspected: InspectedSeverityOverrides | undefined,
    failWith?:
      | { readonly on: "inspect"; readonly error: unknown }
      | { readonly on: "update"; readonly error: Error },
  ): { port: SeverityOverridePort; updates: unknown[] } {
    const updates: unknown[] = [];
    const port: SeverityOverridePort = {
      inspect: () => {
        if (failWith?.on === "inspect") throw failWith.error;
        return inspected;
      },
      update: (value) => {
        updates.push(value);
        return failWith?.on === "update"
          ? Promise.reject(failWith.error)
          : Promise.resolve();
      },
    };
    return { port, updates };
  }

  it("writes the merged workspace object once", async () => {
    const { port, updates } = fakePort({
      ...UNSET,
      workspaceValue: { reportUnusedImport: "warning" },
    });
    assert.deepEqual(await applySeverityOverride(port), { kind: "written" });
    assert.deepEqual(updates, [
      { reportUnusedImport: "warning", reportMissingModuleSource: "none" },
    ]);
  });

  it("treats a missing inspection as nothing set", async () => {
    const { port, updates } = fakePort(undefined);
    assert.deepEqual(await applySeverityOverride(port), { kind: "written" });
    assert.deepEqual(updates, [{ reportMissingModuleSource: "none" }]);
  });

  it("does not write when the rule is already set", async () => {
    const { port, updates } = fakePort({
      ...UNSET,
      globalValue: { reportMissingModuleSource: "warning" },
    });
    assert.deepEqual(await applySeverityOverride(port), {
      kind: "already-set",
    });
    assert.deepEqual(updates, []);
  });

  it("does not write, and names the scope, when a value is not an object", async () => {
    const { port, updates } = fakePort({ ...UNSET, workspaceValue: "none" });
    assert.deepEqual(await applySeverityOverride(port), {
      kind: "unreadable",
      scope: "workspace",
    });
    assert.deepEqual(updates, []);
  });

  it("returns the message when the write rejects", async () => {
    const { port } = fakePort(UNSET, {
      on: "update",
      error: new Error("Unable to write to Workspace Settings"),
    });
    assert.deepEqual(await applySeverityOverride(port), {
      kind: "failed",
      detail: "Unable to write to Workspace Settings",
    });
  });

  it("returns the message when the read throws, including a non-Error", async () => {
    const { port, updates } = fakePort(UNSET, {
      on: "inspect",
      error: "settings unavailable",
    });
    assert.deepEqual(await applySeverityOverride(port), {
      kind: "failed",
      detail: "settings unavailable",
    });
    assert.deepEqual(updates, []);
  });
});
