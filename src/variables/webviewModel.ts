// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Builds and checks the Variables table's webview messages (14c-ii,
 * ADR-0050), whose shapes are in `./webviewMessages.ts`.
 *
 * **This module must never import `vscode`.**
 */

import { type VariableEntry } from "../backend/backend";
import { isCallable, isPrivate, rowFor } from "./model";
import {
  type FilterOptions,
  type GridRow,
  type VariablesWebviewMessage,
} from "./webviewMessages";

export type {
  FilterOptions,
  GridRow,
  GridText,
  OpenMessage,
  ShowMessage,
  VariableMenuContext,
  VariablesHostMessage,
  VariablesWebviewMessage,
} from "./webviewMessages";

/** The scope the sidebar's rows carry to the right-click menu. */
export const SIDEBAR_SCOPE = "sidebar";

/** The sidebar's hide options before the user has chosen any. */
export const DEFAULT_FILTER_OPTIONS: FilterOptions = {
  hidePrivate: false,
  hideCallables: false,
};

/** Checks a message from the webview, which is untrusted input: its
 * document is ours, but the check costs nothing (ADR-0021's reasoning). */
export function toWebviewMessage(
  message: unknown,
): VariablesWebviewMessage | undefined {
  if (typeof message !== "object" || message === null) return undefined;
  const { type, id, depth, options } = message as Record<string, unknown>;
  switch (type) {
    case "ready":
    case "refresh":
      return { type };
    case "options": {
      const checked = toFilterOptions(options);
      return checked === undefined ? undefined : { type, options: checked };
    }
    case "open":
      return typeof id === "string" ? { type, id } : undefined;
    case "trail":
      return typeof depth === "number" &&
        Number.isSafeInteger(depth) &&
        depth >= 0
        ? { type, depth }
        : undefined;
    default:
      return undefined;
  }
}

/** Hide options as stored or sent, checked: each a Boolean. */
export function toFilterOptions(value: unknown): FilterOptions | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { hidePrivate, hideCallables } = value as Record<string, unknown>;
  return typeof hidePrivate === "boolean" && typeof hideCallables === "boolean"
    ? { hidePrivate, hideCallables }
    : undefined;
}

/**
 * The row a right-click menu command was given, from the context VS Code
 * passes it (`VariableMenuContext`, merged with VS Code's own keys), or
 * `undefined` if it carries none. The context comes from the webview, so
 * it is checked; the row itself is looked up again by the host.
 */
export function toMenuTarget(
  context: unknown,
): { readonly scope: string; readonly id: string } | undefined {
  if (typeof context !== "object" || context === null) return undefined;
  const { webviewSection, variableScope, variableId } = context as Record<
    string,
    unknown
  >;
  return webviewSection === "variable" &&
    typeof variableScope === "string" &&
    typeof variableId === "string"
    ? { scope: variableScope, id: variableId }
    : undefined;
}

/** The sidebar's rows, one per global, keyed by name. */
export function globalRows(
  entries: readonly VariableEntry[],
): readonly GridRow[] {
  return entries.map((entry) => gridRow(entry.name, entry));
}

/** A tab's rows, one per child, keyed by position. */
export function childRows(
  entries: readonly VariableEntry[],
): readonly GridRow[] {
  return entries.map((entry, position) => gridRow(String(position), entry));
}

function gridRow(id: string, entry: VariableEntry): GridRow {
  const row = rowFor(entry);
  return {
    id,
    name: row.name,
    type: row.type,
    size: row.size,
    sizeKey: row.sizeKey,
    value: row.value,
    tooltip: row.tooltip,
    opens: row.opens !== undefined,
    opensAs: row.opens ?? "",
    isPrivate: isPrivate(entry.name),
    isCallable: isCallable(entry),
  };
}

/** A child's position, read back from its {@link GridRow.id}, or
 * `undefined` if it names none of `count` children. */
export function childPosition(id: string, count: number): number | undefined {
  if (!/^\d+$/.test(id)) return undefined;
  const position = Number(id);
  return Number.isSafeInteger(position) && position < count
    ? position
    : undefined;
}
