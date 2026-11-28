// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import {
  decideSeverityOverride,
  type InspectedSeverityOverrides,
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
        { kind: "unreadable" },
        `workspaceValue ${JSON.stringify(bad)}`,
      );
    }
    assert.deepEqual(
      decideSeverityOverride({ ...UNSET, globalValue: "none" }),
      { kind: "unreadable" },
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
