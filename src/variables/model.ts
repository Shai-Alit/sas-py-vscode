// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * The Variables view's state and presentation (14c), kept free of `vscode`
 * so the unit tier covers it. `variablesView.ts` is the thin shell around it.
 *
 * The view shows one surface at a time: Run File's session, or one
 * notebook's (ADR-0035 gives each its own session). Each surface keeps the
 * last snapshot its runs delivered. While a run is in flight, or after one
 * that delivered none, the last snapshot stays on screen marked stale rather
 * than being cleared: a stale list with a note says more than an empty one.
 */

import {
  type VariableEntry,
  type VariablesSnapshot,
} from "../backend/variablesSnapshot";

/** The surface key Run File and Run Selection report under. A notebook
 * reports under its own URI. */
export const RUN_FILE_SURFACE = "runFile";

/** What a run path tells the view. A narrow port, so the run commands and
 * the notebook controller never depend on the view itself. */
export interface VariablesSink {
  /** A run on `surface` has started. */
  runStarted(surface: string): void;
  /** A run on `surface` has ended. `snapshot` is absent when it delivered
   * none: it failed before finishing, was cancelled, or the capture failed. */
  runEnded(surface: string, snapshot: VariablesSnapshot | undefined): void;
  /** `surface`'s interpreter no longer holds what its last run left (Reset
   * Python State), so nothing is shown for it until its next run. */
  forget(surface: string): void;
  /** Every surface is forgotten: the session they came from is not the one
   * the next run will use (a sign-out, or another profile chosen). */
  forgetAll(): void;
}

/** One surface's state. */
export interface SurfaceState {
  readonly snapshot?: VariablesSnapshot;
  readonly running: boolean;
  /** The last run ended without a snapshot. The one shown, if any, is
   * older. */
  readonly stale: boolean;
}

/** Applies {@link VariablesSink.runStarted} to a surface's state. */
export function started(state: SurfaceState | undefined): SurfaceState {
  return { ...state, running: true, stale: state?.stale ?? false };
}

/** Applies {@link VariablesSink.runEnded} to a surface's state. */
export function ended(
  state: SurfaceState | undefined,
  snapshot: VariablesSnapshot | undefined,
): SurfaceState {
  if (snapshot !== undefined) {
    return { snapshot, running: false, stale: false };
  }
  return {
    ...(state?.snapshot === undefined ? {} : { snapshot: state.snapshot }),
    running: false,
    stale: true,
  };
}

/** Which note the view shows above its rows. */
export type ViewNote =
  | { readonly kind: "none" }
  | { readonly kind: "empty" }
  | { readonly kind: "no-names" }
  | { readonly kind: "running"; readonly hasSnapshot: boolean }
  | { readonly kind: "stale" }
  | { readonly kind: "unread" }
  | { readonly kind: "omitted"; readonly count: number };

/** The note for a surface's state, by priority: a run in flight, then a
 * stale snapshot, then names left out, then an empty namespace. */
export function noteFor(state: SurfaceState | undefined): ViewNote {
  if (state?.running === true) {
    return { kind: "running", hasSnapshot: state.snapshot !== undefined };
  }
  const snapshot = state?.snapshot;
  if (snapshot === undefined) {
    return state?.stale === true ? { kind: "unread" } : { kind: "empty" };
  }
  if (state?.stale === true) return { kind: "stale" };
  if (snapshot.omitted > 0) return { kind: "omitted", count: snapshot.omitted };
  if (snapshot.variables.length === 0) return { kind: "no-names" };
  return { kind: "none" };
}

/** One row of the view. */
export interface VariableRow {
  readonly label: string;
  /** Type, then size, then a short value: what fits beside the name. */
  readonly description: string;
  /** Every field, one per line. */
  readonly tooltip: string;
}

/**
 * A row for one name. Python's own notation is used for sizes (`len 3`,
 * `(1000, 3)`), so nothing here needs translating.
 */
export function rowFor(entry: VariableEntry): VariableRow {
  const kind = typeName(entry);
  const parts = [kind];
  const size = sizeText(entry);
  if (size !== undefined) parts.push(size);
  if (entry.value !== undefined) parts.push(entry.value);

  const tooltip = [`${entry.name}: ${qualifiedName(entry)}`];
  if (entry.shape !== undefined)
    tooltip.push(`shape ${shapeText(entry.shape)}`);
  if (entry.length !== undefined) tooltip.push(`len ${String(entry.length)}`);
  if (entry.dtype !== undefined) tooltip.push(`dtype ${entry.dtype}`);
  if (entry.bytes !== undefined) tooltip.push(formatBytes(entry.bytes));
  if (entry.value !== undefined) tooltip.push(entry.value);

  return {
    label: entry.name,
    description: parts.join("  "),
    tooltip: tooltip.join("\n"),
  };
}

function typeName(entry: VariableEntry): string {
  return entry.dtype === undefined
    ? entry.type
    : `${entry.type}[${entry.dtype}]`;
}

function qualifiedName(entry: VariableEntry): string {
  return entry.module === "builtins"
    ? entry.type
    : `${entry.module}.${entry.type}`;
}

function sizeText(entry: VariableEntry): string | undefined {
  if (entry.shape !== undefined) {
    const shape = shapeText(entry.shape);
    return entry.bytes === undefined
      ? shape
      : `${shape}  ${formatBytes(entry.bytes)}`;
  }
  // A string's or number's value already shows its size.
  if (entry.length !== undefined && entry.type !== "str") {
    return `len ${String(entry.length)}`;
  }
  return undefined;
}

function shapeText(shape: readonly number[]): string {
  return shape.length === 1
    ? `(${String(shape[0])},)`
    : `(${shape.map(String).join(", ")})`;
}

/** Bytes in binary units, one decimal place past a kibibyte. */
export function formatBytes(bytes: number): string {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return unit === 0
    ? `${String(bytes)} B`
    : `${value.toFixed(1)} ${units[unit] ?? ""}`;
}
