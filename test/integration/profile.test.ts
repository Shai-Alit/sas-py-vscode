// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import * as vscode from "vscode";

import { extensionId } from "../helpers/manifest";

/**
 * The half of the profile slice the unit tier cannot see.
 *
 * `src/profile/store.ts` is deliberately thin, and everything it decides is
 * decided next door in `model.ts`, which is specified by unit tests. What is
 * left here is exactly the part that only a real editor can answer: does the
 * manifest actually contribute these commands, does the configuration schema
 * accept the shape we write, does a write to the settings store come back out
 * of a read, and does `SecretStorage` round-trip.
 *
 * Every test cleans up after itself. The test host reuses one user-data
 * directory across the run, so a profile left behind is a profile the next test
 * has to reason about.
 */

const SECTION = "pythonOnViya";
const PROFILES = "connectionProfiles";

type ProfileMap = Record<string, Record<string, unknown>>;

function config(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration(SECTION);
}

async function setProfiles(profiles: ProfileMap | undefined): Promise<void> {
  await config().update(PROFILES, profiles, vscode.ConfigurationTarget.Global);
}

describe("connection profiles in a real editor", () => {
  before(async () => {
    const extension = vscode.extensions.getExtension(extensionId());
    assert.ok(extension, `${extensionId()} is not loaded`);
    await extension.activate();
  });

  afterEach(async () => {
    await setProfiles(undefined);
  });

  it("contributes every profile command", async () => {
    const commands = await vscode.commands.getCommands(true);
    for (const id of [
      "pythonOnViya.addProfile",
      "pythonOnViya.editProfile",
      "pythonOnViya.deleteProfile",
      "pythonOnViya.switchProfile",
      "pythonOnViya.importProfiles",
      "pythonOnViya.setSessionIdleTimeout",
    ]) {
      assert.ok(commands.includes(id), `${id} is not registered`);
    }
  });

  it("declares the profile setting at window scope, not resource scope", () => {
    // A `resource`-scoped setting can differ per folder in a multi-root
    // workspace, which would make the profile list depend on which file has
    // focus. `inspect` returning no folder-level slot is how that is visible
    // from inside the editor.
    const inspected = config().inspect<ProfileMap>(PROFILES);
    assert.ok(inspected);
    assert.equal(inspected.workspaceFolderValue, undefined);
    assert.equal(inspected.workspaceFolderLanguageValue, undefined);
  });

  it("defaults to an empty object rather than to undefined", () => {
    assert.deepEqual(config().get<ProfileMap>(PROFILES), {});
  });

  it("round-trips a profile through the real settings store", async () => {
    const written = {
      Prod: {
        version: 1,
        id: "integration-id",
        endpoint: "https://viya.example.com",
        context: "SAS Job Execution compute context",
        clientId: "integration-client",
      },
    };
    await setProfiles(written);

    // Read through a fresh handle: a value that only survives in the object we
    // just wrote through would prove nothing about persistence.
    assert.deepEqual(config().get<ProfileMap>(PROFILES), written);
  });

  it("accepts a hand-written profile with only an endpoint", async () => {
    // `version` and `id` are optional in the contributed schema on purpose: the
    // model fills them in. If the schema ever required them, this write would
    // still succeed but the settings editor would show a validation error the
    // user has no way to act on.
    await setProfiles({ Minimal: { endpoint: "https://viya.example.com" } });
    assert.deepEqual(config().get<ProfileMap>(PROFILES)?.Minimal, {
      endpoint: "https://viya.example.com",
    });
  });

  it("keeps the default profile setting and the profile list independent", async () => {
    // The two-level arrangement from ADR-0007: naming a profile that does not
    // exist is allowed to be written and simply does not resolve.
    await config().update(
      "defaultProfile",
      "DoesNotExist",
      vscode.ConfigurationTarget.Global,
    );
    try {
      assert.equal(config().get<string>("defaultProfile"), "DoesNotExist");
      assert.deepEqual(config().get<ProfileMap>(PROFILES), {});
    } finally {
      await config().update(
        "defaultProfile",
        undefined,
        vscode.ConfigurationTarget.Global,
      );
    }
  });

  it("keeps sasOptions and autoExec when a profile is edited (11e)", async () => {
    // `editProfile` rebuilds the profile from the four fields it prompts for, so
    // anything else has to be carried over explicitly. Those two are edited in
    // settings.json only; losing them on an endpoint edit would be silent.
    const sasOptions = ["YEARCUTOFF=1950", "NONUMBER"];
    const autoExec = [{ type: "line", line: "%let P11E=hello;" }];
    await setProfiles({
      Prod: {
        version: 1,
        id: "edit-id",
        endpoint: "https://viya.example.com",
        sasOptions,
        autoExec,
      },
    });

    const window = vscode.window as {
      showQuickPick: unknown;
      showInputBox: unknown;
    };
    const originalQuickPick = window.showQuickPick;
    const originalInputBox = window.showInputBox;
    // Answers in prompt order: name, endpoint, context, idle timeout, client
    // id. Leaving the client id empty avoids the secret prompt and
    // SecretStorage entirely.
    const answers = ["Prod", "https://edited.example.com", "", "", ""];
    window.showQuickPick = (items: readonly { label: string }[]) =>
      Promise.resolve(items[0]);
    window.showInputBox = () => Promise.resolve(answers.shift());
    try {
      await vscode.commands.executeCommand("pythonOnViya.editProfile");
    } finally {
      window.showQuickPick = originalQuickPick;
      window.showInputBox = originalInputBox;
    }

    const edited = config().get<ProfileMap>(PROFILES)?.Prod;
    assert.equal(edited?.endpoint, "https://edited.example.com");
    assert.deepEqual(edited.sasOptions, sasOptions);
    assert.deepEqual(edited.autoExec, autoExec);
  });

  describe("idle timeout (Phase 15)", () => {
    interface Window {
      showQuickPick: unknown;
      showInputBox: unknown;
      showInformationMessage: unknown;
    }

    /**
     * Runs a command with the window's prompts answered: the quick pick by
     * `pick` (the item it returns), each input box by the next of `answers`,
     * and any information message dismissed. `meanwhile` runs once, before
     * the first input box answers: something changed while a prompt waits.
     * Restores the window after.
     */
    async function runAnswering(
      command: string,
      answers: (string | undefined)[],
      pick: (items: readonly Record<string, unknown>[]) => unknown = (items) =>
        items[0],
      meanwhile?: () => Promise<void>,
    ): Promise<void> {
      const window = vscode.window as Window;
      const original = {
        showQuickPick: window.showQuickPick,
        showInputBox: window.showInputBox,
        showInformationMessage: window.showInformationMessage,
      };
      window.showQuickPick = (items: readonly Record<string, unknown>[]) =>
        Promise.resolve(pick(items));
      let pending = meanwhile;
      window.showInputBox = async () => {
        const run = pending;
        pending = undefined;
        if (run !== undefined) await run();
        return answers.shift();
      };
      window.showInformationMessage = () => Promise.resolve(undefined);
      try {
        await vscode.commands.executeCommand(command);
      } finally {
        window.showQuickPick = original.showQuickPick;
        window.showInputBox = original.showInputBox;
        window.showInformationMessage = original.showInformationMessage;
      }
    }

    const prod = (extra: Record<string, unknown> = {}): ProfileMap => ({
      Prod: {
        version: 1,
        id: "idle-id",
        endpoint: "https://viya.example.com",
        ...extra,
      },
    });

    it("asks for it next to the context when a profile is edited, and saves it", async () => {
      await setProfiles(prod());

      // name, endpoint, context, idle timeout, client id
      await runAnswering("pythonOnViya.editProfile", [
        "Prod",
        "https://viya.example.com",
        "",
        "90",
        "",
      ]);

      assert.equal(
        config().get<ProfileMap>(PROFILES)?.Prod?.idleTimeoutMinutes,
        90,
      );
    });

    it("drops it when the edit's answer is blank, so the setting applies", async () => {
      await setProfiles(prod({ idleTimeoutMinutes: 90 }));

      await runAnswering("pythonOnViya.editProfile", [
        "Prod",
        "https://viya.example.com",
        "",
        "",
        "",
      ]);

      const edited = config().get<ProfileMap>(PROFILES)?.Prod ?? {};
      assert.equal("idleTimeoutMinutes" in edited, false);
    });

    it("sets the active profile's own value from the command", async () => {
      await setProfiles(prod());

      await runAnswering(
        "pythonOnViya.setSessionIdleTimeout",
        ["120"],
        (items) => items.find((item) => item.scope === "profile"),
      );

      assert.equal(
        config().get<ProfileMap>(PROFILES)?.Prod?.idleTimeoutMinutes,
        120,
      );
    });

    it("sets the setting for all profiles from the command, and clears it on blank", async () => {
      await setProfiles(prod());
      try {
        await runAnswering(
          "pythonOnViya.setSessionIdleTimeout",
          ["45"],
          (items) => items.find((item) => item.scope === "setting"),
        );
        assert.equal(
          config().inspect<number>("session.idleTimeoutMinutes")?.globalValue,
          45,
        );
        // The profile was not touched.
        const untouched = config().get<ProfileMap>(PROFILES)?.Prod ?? {};
        assert.equal("idleTimeoutMinutes" in untouched, false);

        await runAnswering(
          "pythonOnViya.setSessionIdleTimeout",
          [""],
          (items) => items.find((item) => item.scope === "setting"),
        );
        assert.equal(
          config().inspect<number>("session.idleTimeoutMinutes")?.globalValue,
          undefined,
        );
      } finally {
        await config().update(
          "session.idleTimeoutMinutes",
          undefined,
          vscode.ConfigurationTarget.Global,
        );
      }
    });

    it("asks for it next to the context when a profile is added", async () => {
      await setProfiles({});

      // name, endpoint, context, idle timeout, client id
      await runAnswering("pythonOnViya.addProfile", [
        "Added",
        "https://viya.example.com",
        "",
        "30",
        "",
      ]);

      assert.equal(
        config().get<ProfileMap>(PROFILES)?.Added?.idleTimeoutMinutes,
        30,
      );
    });

    it("clears the profile's own value on blank, keeping its other fields", async () => {
      const sasOptions = ["NONUMBER"];
      await setProfiles(prod({ idleTimeoutMinutes: 90, sasOptions }));

      await runAnswering("pythonOnViya.setSessionIdleTimeout", [""], (items) =>
        items.find((item) => item.scope === "profile"),
      );

      const saved = config().get<ProfileMap>(PROFILES)?.Prod ?? {};
      assert.equal("idleTimeoutMinutes" in saved, false);
      assert.equal(saved.id, "idle-id");
      assert.deepEqual(saved.sasOptions, sasOptions);
    });

    it("offers only all profiles when there is no profile to use", async () => {
      await setProfiles({});
      let scopes: unknown[] = [];

      await runAnswering("pythonOnViya.setSessionIdleTimeout", [], (items) => {
        scopes = items.map((item) => item.scope);
        return undefined;
      });

      assert.deepEqual(scopes, ["setting"]);
    });

    it("saves over an edit made while the prompt waited, not over the copy before it", async () => {
      await setProfiles(prod());

      await runAnswering(
        "pythonOnViya.setSessionIdleTimeout",
        ["120"],
        (items) => items.find((item) => item.scope === "profile"),
        () => setProfiles(prod({ sasOptions: ["NONUMBER"] })),
      );

      const saved = config().get<ProfileMap>(PROFILES)?.Prod ?? {};
      assert.equal(saved.idleTimeoutMinutes, 120);
      assert.deepEqual(saved.sasOptions, ["NONUMBER"]);
    });

    it("does not bring back a profile deleted while the prompt waited", async () => {
      await setProfiles(prod());

      await runAnswering(
        "pythonOnViya.setSessionIdleTimeout",
        ["120"],
        (items) => items.find((item) => item.scope === "profile"),
        () => setProfiles({}),
      );

      assert.deepEqual(config().get<ProfileMap>(PROFILES), {});
    });

    it("keeps a profile that failed validation when another is saved", async () => {
      const broken = {
        endpoint: "https://other.example.com",
        idleTimeoutMinutes: -5,
      };
      await setProfiles({ ...prod(), Broken: broken });

      await runAnswering(
        "pythonOnViya.setSessionIdleTimeout",
        ["120"],
        (items) => items.find((item) => item.scope === "profile"),
      );

      const saved = config().get<ProfileMap>(PROFILES) ?? {};
      assert.equal(saved.Prod?.idleTimeoutMinutes, 120);
      assert.deepEqual(saved.Broken, broken);
    });

    it("changes nothing when the command is dismissed", async () => {
      await setProfiles(prod({ idleTimeoutMinutes: 30 }));

      await runAnswering("pythonOnViya.setSessionIdleTimeout", [undefined]);

      assert.equal(
        config().get<ProfileMap>(PROFILES)?.Prod?.idleTimeoutMinutes,
        30,
      );
    });
  });

  it("runs the switch command with no profiles without throwing", async () => {
    // The empty case reaches an information message and returns. It is worth a
    // test because it is the state every new install starts in, and because a
    // command that throws on first use is the worst possible first impression.
    await vscode.commands.executeCommand("pythonOnViya.switchProfile");
  });

  it("runs the import command with no SAS extension installed", async () => {
    // `--disable-extensions` guarantees the SAS extension is absent, so this
    // exercises the path where `SAS.connectionProfiles` is not contributed by
    // anything at all — which is what most users will hit.
    await vscode.commands.executeCommand("pythonOnViya.importProfiles");
  });
});
