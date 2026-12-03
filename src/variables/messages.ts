// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * What the Variables table's tabs and the data viewer say when a variable
 * cannot be opened (14c-ii). Complete sentences, as `../backend/messages.ts`
 * writes them; its `localiseBackendProblem` covers a failed job.
 */

import * as vscode from "vscode";

import { type FrameProblem } from "./frameModel";
import { type GridText } from "./webviewModel";

/** The grid's headers and fixed labels. */
export function gridText(): GridText {
  return {
    name: vscode.l10n.t("Name"),
    type: vscode.l10n.t("Type"),
    size: vscode.l10n.t("Size"),
    value: vscode.l10n.t("Value"),
    openHint: vscode.l10n.t("Double-click to open"),
    refresh: vscode.l10n.t("Refresh"),
    filter: vscode.l10n.t("Filter by name"),
    hidePrivate: vscode.l10n.t("Hide _private names"),
    hideCallables: vscode.l10n.t("Hide functions and classes"),
    shownOf: vscode.l10n.t("{0} of {1}"),
  };
}

/** The session that ran the code is no longer the one in use: signed out,
 * or another profile chosen. */
export function sessionGoneText(): string {
  return vscode.l10n.t(
    "The session that held this variable is no longer in use. Run the code again to see it.",
  );
}

/** The sentence for an answer about the value itself. */
export function localiseInspectProblem(problem: FrameProblem): string {
  if (problem.kind === "unexpected") {
    return vscode.l10n.t(
      "The variable could not be opened. See the Python on Viya log for details.",
    );
  }
  switch (problem.reason) {
    case "missing":
      return vscode.l10n.t(
        "This variable no longer exists. A later run may have removed or changed it.",
      );
    case "not-container":
    case "not-frame":
      return vscode.l10n.t(
        "This variable has changed type since it was listed. Open it again from the Variables view.",
      );
    case "changed":
      return vscode.l10n.t(
        "This variable's columns have changed since it was opened. Close this tab and open it again.",
      );
    case "query":
      return vscode.l10n.t(
        "pandas could not apply this filter: {0}",
        problem.detail ?? "",
      );
    case "sort":
      return vscode.l10n.t(
        "pandas could not sort by this column: {0}",
        problem.detail ?? "",
      );
  }
}

/** The lower-case log fragment for the same problem, untranslated, as
 * `describeDataProblem` writes them. */
export function describeInspectProblem(problem: FrameProblem): string {
  if (problem.kind === "unexpected") {
    return `the inspection answered "${problem.answered}" to a request of another kind`;
  }
  return problem.detail === undefined
    ? `the inspection answered "${problem.reason}"`
    : `the inspection answered "${problem.reason}": ${problem.detail}`;
}
