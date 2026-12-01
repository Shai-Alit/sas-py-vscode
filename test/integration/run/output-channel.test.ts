// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import type * as vscode from "vscode";

import { RunOutputChannel } from "../../../src/run/outputChannel";
import { SYNTHESIZED_TRACEBACK_MESSAGE } from "../../../src/backend/tracebackDiagnostics";

/** A channel double that keeps everything written to it, in order. */
function fakeChannel(): {
  readonly channel: vscode.OutputChannel;
  readonly lines: string[];
  readonly revealed: boolean[];
  readonly disposed: boolean[];
} {
  const lines: string[] = [];
  const revealed: boolean[] = [];
  const disposed: boolean[] = [];
  const channel: vscode.OutputChannel = {
    name: "fake",
    append(value: string) {
      lines.push(value);
    },
    appendLine(value: string) {
      lines.push(`${value}\n`);
    },
    replace() {
      lines.length = 0;
    },
    clear() {
      lines.length = 0;
    },
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- a fake implementing OutputChannel; defining `show` matches its deprecated (column, preserveFocus) overload too, nothing calls that form
    show(preserveFocusOrColumn?: unknown) {
      revealed.push(preserveFocusOrColumn === true);
    },
    hide() {
      // Not exercised.
    },
    dispose() {
      disposed.push(true);
    },
  };
  return { channel, lines, revealed, disposed };
}

describe("RunOutputChannel", () => {
  it("names the target as the run's first line", () => {
    const fake = fakeChannel();
    const output = new RunOutputChannel({ createChannel: () => fake.channel });
    output.writeRunHeader("verde", "app.py");
    assert.equal(fake.lines.length, 1);
    assert.ok(fake.lines[0]?.includes("verde"), fake.lines[0]);
    assert.ok(fake.lines[0]?.includes("app.py"), fake.lines[0]);
  });

  it("names the target for a reset too", () => {
    const fake = fakeChannel();
    const output = new RunOutputChannel({ createChannel: () => fake.channel });
    output.writeResetHeader("verde");
    assert.ok(fake.lines[0]?.includes("verde"), fake.lines[0]);
  });

  it("appends text/plain output verbatim, with no extra newline added", () => {
    const fake = fakeChannel();
    const output = new RunOutputChannel({ createChannel: () => fake.channel });
    output.writeOutput({ mime: "text/plain", data: "hello\n" });
    assert.deepEqual(fake.lines, ["hello\n"]);
  });

  it("defers image/png and text/html to a localised placeholder line", () => {
    const fake = fakeChannel();
    const output = new RunOutputChannel({ createChannel: () => fake.channel });
    output.writeOutput({ mime: "image/png", data: "aGVsbG8=" });
    output.writeOutput({ mime: "text/html", data: "<table></table>" });
    assert.equal(fake.lines.length, 2);
    assert.doesNotMatch(fake.lines[0] ?? "", /aGVsbG8=/);
    assert.doesNotMatch(fake.lines[1] ?? "", /<table>/);
  });

  it("writes nothing for a structured traceback — already visible as raw output", () => {
    const fake = fakeChannel();
    const output = new RunOutputChannel({ createChannel: () => fake.channel });
    output.writeOutput({
      mime: "application/vnd.python.traceback",
      data: { message: "boom", frames: [] },
    });
    assert.deepEqual(fake.lines, []);
  });

  it("reports success plainly", () => {
    const fake = fakeChannel();
    const output = new RunOutputChannel({ createChannel: () => fake.channel });
    output.writeOutcome({ succeeded: true, diagnostics: [] });
    assert.ok(fake.lines[0]?.length && !fake.lines[0].includes("error"));
  });

  it("reports every diagnostic on a failed outcome", () => {
    const fake = fakeChannel();
    const output = new RunOutputChannel({ createChannel: () => fake.channel });
    output.writeOutcome({
      succeeded: false,
      diagnostics: [{ severity: "error", message: "ZeroDivisionError" }],
    });
    assert.ok(fake.lines.some((line) => line.includes("ZeroDivisionError")));
  });

  it("does not re-echo a diagnostic whose message already streamed as a traceback", () => {
    const fake = fakeChannel();
    const output = new RunOutputChannel({ createChannel: () => fake.channel });
    const message = "RecursionError: maximum recursion depth exceeded";
    output.writeOutcome(
      { succeeded: false, diagnostics: [{ severity: "error", message }] },
      { message, frames: [] },
    );
    assert.ok(
      fake.lines.some((line) => line.includes("error")),
      "still announces the failure",
    );
    assert.ok(
      !fake.lines.some((line) => line.includes("RecursionError")),
      "the tail that already streamed is not repeated",
    );
  });

  it("still prints a SAS-side error message — it never streamed anywhere", () => {
    const fake = fakeChannel();
    const output = new RunOutputChannel({ createChannel: () => fake.channel });
    // No `streamedTraceback` argument: a `SYSCC=3000` failure has no structured
    // traceback and this line is the only place the user sees it.
    output.writeOutcome({
      succeeded: false,
      diagnostics: [
        { severity: "error", message: "ERROR: The SAS System stopped." },
      ],
    });
    assert.ok(
      fake.lines.some((line) => line.includes("The SAS System stopped")),
    );
  });

  it("still prints the synthesized fallback message even though the streamed traceback carries it too", () => {
    const fake = fakeChannel();
    const output = new RunOutputChannel({ createChannel: () => fake.channel });
    // Header + frames but no exception line: `parseTraceback` synthesizes this
    // string and `buildFailureOutcome` puts it on both the diagnostic and the
    // streamed traceback. It never appeared in the log, so it must still show.
    output.writeOutcome(
      {
        succeeded: false,
        diagnostics: [
          { severity: "error", message: SYNTHESIZED_TRACEBACK_MESSAGE },
        ],
      },
      { message: SYNTHESIZED_TRACEBACK_MESSAGE, frames: [] },
    );
    assert.ok(
      fake.lines.some((line) => line.includes(SYNTHESIZED_TRACEBACK_MESSAGE)),
      "the synthesized fallback is the only text the transcript has here",
    );
  });

  it("still prints a diagnostic that augmented the streamed traceback message", () => {
    const fake = fakeChannel();
    const output = new RunOutputChannel({ createChannel: () => fake.channel });
    const streamed = "ModuleNotFoundError: No module named 'polars'";
    output.writeOutcome(
      {
        succeeded: false,
        diagnostics: [
          {
            severity: "error",
            message: `${streamed} Run "Python on Viya: Show Environment" to see what is installed on this connection.`,
          },
        ],
      },
      { message: streamed, frames: [] },
    );
    assert.ok(
      fake.lines.some((line) => line.includes("Show Environment")),
      "the appended guidance still reaches the transcript",
    );
  });

  it("reports a successful reset", () => {
    const fake = fakeChannel();
    const output = new RunOutputChannel({ createChannel: () => fake.channel });
    output.writeResetSucceeded();
    assert.ok(fake.lines[0]?.trim().length, "expected a non-empty line");
  });

  it("localises a seam failure", () => {
    const fake = fakeChannel();
    const output = new RunOutputChannel({ createChannel: () => fake.channel });
    output.writeFailure({ code: "cancelled" });
    assert.ok(fake.lines[0]?.trim().length, "expected a non-empty line");
  });

  it("reveals without stealing focus", () => {
    const fake = fakeChannel();
    const output = new RunOutputChannel({ createChannel: () => fake.channel });
    output.reveal();
    assert.deepEqual(fake.revealed, [true]);
  });

  it("disposes the underlying channel", () => {
    const fake = fakeChannel();
    const output = new RunOutputChannel({ createChannel: () => fake.channel });
    output.dispose();
    assert.deepEqual(fake.disposed, [true]);
  });
});
