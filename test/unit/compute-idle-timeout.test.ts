// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as path from "node:path";

import {
  idleTimeoutSeconds,
  isIdleTimeoutMinutes,
  isRefusedIdleTimeout,
  levelInForce,
  MAX_IDLE_TIMEOUT_MINUTES,
  parseIdleTimeoutInput,
  resolveIdleTimeout,
} from "../../src/compute/idleTimeout";

/** Values a hand-edited settings.json can hold and the UI cannot. */
const BAD_VALUES: readonly unknown[] = [
  -5,
  MAX_IDLE_TIMEOUT_MINUTES + 1,
  1.5,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  "120",
  true,
  { minutes: 120 },
];

describe("idle timeout", () => {
  describe("idleTimeoutSeconds", () => {
    it("turns whole minutes into the seconds the server is asked for", () => {
      assert.equal(idleTimeoutSeconds(1), 60);
      assert.equal(idleTimeoutSeconds(120), 7200);
      assert.equal(
        idleTimeoutSeconds(MAX_IDLE_TIMEOUT_MINUTES),
        MAX_IDLE_TIMEOUT_MINUTES * 60,
      );
    });

    it("asks for nothing for 0 or no value, so the deployment's own applies", () => {
      for (const value of [0, undefined, null]) {
        assert.equal(idleTimeoutSeconds(value), undefined);
        assert.equal(isRefusedIdleTimeout(value), false);
      }
    });

    it("refuses anything that is not a whole number of minutes in range", () => {
      for (const value of BAD_VALUES) {
        assert.equal(
          idleTimeoutSeconds(value),
          undefined,
          JSON.stringify(value),
        );
        assert.equal(isRefusedIdleTimeout(value), true, JSON.stringify(value));
        assert.equal(isIdleTimeoutMinutes(value), false, JSON.stringify(value));
      }
    });
  });

  describe("resolveIdleTimeout: the profile wins", () => {
    it("uses the profile's value over the setting's", () => {
      assert.deepEqual(resolveIdleTimeout(60, 120), {
        seconds: 3600,
        source: "profile",
      });
    });

    it("lets a profile's 0 keep the deployment's own, whatever the setting says", () => {
      assert.deepEqual(resolveIdleTimeout(0, 120), {
        seconds: undefined,
        source: undefined,
      });
    });

    it("uses the setting for a profile without its own value", () => {
      assert.deepEqual(resolveIdleTimeout(undefined, 120), {
        seconds: 7200,
        source: "setting",
      });
    });

    it("asks for nothing when neither asks, or the setting is refused", () => {
      for (const setting of [undefined, 0, -5, "120"]) {
        assert.deepEqual(
          resolveIdleTimeout(undefined, setting),
          { seconds: undefined, source: undefined },
          JSON.stringify(setting),
        );
      }
    });
  });

  describe("parseIdleTimeoutInput", () => {
    it("reads a blank answer as no value of its own", () => {
      for (const text of ["", "   "]) {
        assert.deepEqual(parseIdleTimeoutInput(text), {
          ok: true,
          minutes: undefined,
        });
      }
    });

    it("reads whole minutes from 0 to the maximum, trimmed", () => {
      for (const [text, minutes] of [
        ["0", 0],
        ["120", 120],
        [" 60 ", 60],
        [String(MAX_IDLE_TIMEOUT_MINUTES), MAX_IDLE_TIMEOUT_MINUTES],
      ] as const) {
        assert.deepEqual(parseIdleTimeoutInput(text), { ok: true, minutes });
      }
    });

    it("refuses anything else", () => {
      for (const text of [
        String(MAX_IDLE_TIMEOUT_MINUTES + 1),
        "-1",
        "1.5",
        "2h",
        "abc",
        "1e2",
        "99999",
      ]) {
        assert.deepEqual(parseIdleTimeoutInput(text), { ok: false }, text);
      }
    });
  });

  it("matches the maximum and default package.json declares, for both places", () => {
    // Compiled to out/test/unit, hence three levels up, as
    // commands-view-model.test.ts reads it.
    const manifest = JSON.parse(
      readFileSync(path.resolve(__dirname, "../../../package.json"), "utf8"),
    ) as {
      contributes: {
        configuration: {
          properties: Partial<
            Record<
              string,
              {
                maximum?: number;
                default?: number;
                additionalProperties?: {
                  properties?: Partial<Record<string, { maximum?: number }>>;
                };
              }
            >
          >;
        };
      };
    };
    const { properties } = manifest.contributes.configuration;
    const setting = properties["pythonOnViya.session.idleTimeoutMinutes"];
    assert.ok(setting, "the setting is missing from package.json");
    assert.equal(setting.maximum, MAX_IDLE_TIMEOUT_MINUTES);
    assert.equal(setting.default, 0);
    const field =
      properties["pythonOnViya.connectionProfiles"]?.additionalProperties
        ?.properties?.idleTimeoutMinutes;
    assert.ok(field, "the profile field is missing from package.json");
    assert.equal(field.maximum, MAX_IDLE_TIMEOUT_MINUTES);
  });
});

describe("levelInForce", () => {
  it("is the user's when nothing overrides it, or nothing was inspected", () => {
    assert.equal(levelInForce(undefined), "user");
    assert.equal(levelInForce({}), "user");
  });

  it("is the workspace's when the workspace sets a value", () => {
    assert.equal(levelInForce({ workspaceValue: 30 }), "workspace");
  });

  it("is the folder's over the workspace's when both set one", () => {
    assert.equal(
      levelInForce({ workspaceValue: 30, workspaceFolderValue: 0 }),
      "workspaceFolder",
    );
  });
});
