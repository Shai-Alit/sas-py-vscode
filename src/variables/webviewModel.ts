// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Builds and checks the Variables table's webview messages (14c-ii,
 * ADR-0050), whose shapes are in `./webviewMessages.ts`.
 *
 * **This module must never import `vscode`.**
 */

import { type VariableEntry } from "../backend/backend";
import { rowFor } from "./model";
import { type GridRow, type VariablesWebviewMessage } from "./webviewMessages";

export type {
  GridRow,
  GridText,
  OpenMessage,
  ShowMessage,
  VariablesHostMessage,
  VariablesWebviewMessage,
} from "./webviewMessages";

/** Checks a message from the webview, which is untrusted input: its
 * document is ours, but the check costs nothing (ADR-0021's reasoning). */
export function toWebviewMessage(
  message: unknown,
): VariablesWebviewMessage | undefined {
  if (typeof message !== "object" || message === null) return undefined;
  const { type, id, depth } = message as Record<string, unknown>;
  switch (type) {
    case "ready":
    case "refresh":
      return { type };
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
