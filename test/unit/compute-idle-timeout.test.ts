// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as path from "node:path";

import {
  idleTimeoutSeconds,
  isRefusedIdleTimeout,
  MAX_IDLE_TIMEOUT_MINUTES,
} from "../../src/compute/idleTimeout";

describe("idle timeout setting", () => {
  it("turns whole minutes into the seconds the server is asked for", () => {
    assert.equal(idleTimeoutSeconds(1), 60);
    assert.equal(idleTimeoutSeconds(120), 7200);
    assert.equal(
      idleTimeoutSeconds(MAX_IDLE_TIMEOUT_MINUTES),
      MAX_IDLE_TIMEOUT_MINUTES * 60,
    );
  });

  it("leaves the server's value in force for 0, the default", () => {
    assert.equal(idleTimeoutSeconds(0), undefined);
    assert.equal(isRefusedIdleTimeout(0), false);
  });

  it("leaves the server's value in force when nothing is set", () => {
    for (const value of [undefined, null]) {
      assert.equal(idleTimeoutSeconds(value), undefined);
      assert.equal(isRefusedIdleTimeout(value), false);
    }
  });

  it("refuses a value a hand-edited settings.json can hold and the UI cannot", () => {
    for (const value of [
      -5,
      MAX_IDLE_TIMEOUT_MINUTES + 1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      "120",
      true,
      { minutes: 120 },
    ]) {
      assert.equal(idleTimeoutSeconds(value), undefined, JSON.stringify(value));
      assert.equal(isRefusedIdleTimeout(value), true, JSON.stringify(value));
    }
  });

  it("matches the maximum package.json declares", () => {
    // Compiled to out/test/unit, hence three levels up, as
    // commands-view-model.test.ts reads it.
    const manifest = JSON.parse(
      readFileSync(path.resolve(__dirname, "../../../package.json"), "utf8"),
    ) as {
      contributes: {
        configuration: {
          properties: Partial<
            Record<string, { maximum?: number; default?: number }>
          >;
        };
      };
    };
    const setting =
      manifest.contributes.configuration.properties[
        "pythonOnViya.session.idleTimeoutMinutes"
      ];
    assert.ok(setting, "the setting is missing from package.json");
    assert.equal(setting.maximum, MAX_IDLE_TIMEOUT_MINUTES);
    assert.equal(setting.default, 0);
  });
});
