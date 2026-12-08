// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * The Variables view's state and presentation (14c; a table since 14c-ii),
 * kept free of `vscode` so the unit tier covers it. `variablesView.ts` is the
 * thin shell around it.
 *
 * The view shows one surface at a time: Run File's session, or one
 * notebook's (ADR-0035 gives each its own session). Each surface keeps the
 * last snapshot its runs delivered. While a run is in flight, or after one
 * that delivered none, the last snapshot stays on screen marked stale rather
 * than being cleared: a stale list with a note says more than an empty one.
 *
 * Each run that ends gives its surface a new {@link CachingInspector}
 * (14c-iii), holding the values the run sent back, so what is opened is
 * read from the run that listed it and kept only until the next. Every
 * notebook on a profile shares one backend, and so one interpreter
 * (ADR-0035), so a run in one changes what the others would open: each
 * other surface on the same backend takes the new cache too
 * ({@link sharing}).
 */

import { type ExecutionBackend } from "../backend/backend";
import {
  type VariableEntry,
  type VariablesSnapshot,
} from "../backend/variablesSnapshot";
import { CachingInspector } from "./inspectCache";

/** The surface key Run File and Run Selection report under. A notebook
 * reports under its own URI. */
export const RUN_FILE_SURFACE = "runFile";

/** What opening a variable needs from the backend that ran: the session
 * that holds its namespace (14c-ii). */
export type VariableInspector = Pick<ExecutionBackend, "inspect" | "busy">;

/** What a run path tells the view. A narrow port, so the run commands and
 * the notebook controller never depend on the view itself. */
export interface VariablesSink {
  /** A run on `surface` has started. */
  runStarted(surface: string): void;
  /** A run on `surface` has ended. `snapshot` is absent when it delivered
   * none: it failed before finishing, was cancelled, or the capture failed.
   * `inspector` is the backend the run used, which holds the namespace a
   * double-click looks into. */
  runEnded(
    surface: string,
    snapshot: VariablesSnapshot | undefined,
    inspector?: VariableInspector,
  ): void;
  /** `surface`'s interpreter no longer holds what its last run left (Reset
   * Python State), so nothing is shown for it until its next run. */
  forget(surface: string): void;
  /** Every surface is forgotten: the session they came from is not the one
   * the next run will use (a sign-out, or another profile chosen). */
  forgetAll(): void;
}

/**
 * `sink`, which also tells `onEnded` the surface each time a run ends with
 * a snapshot, after `sink` has heard it (14d). The run paths report to one
 * sink; this is how the library trees learn a run ended without the run
 * paths knowing them.
 *
 * Only a run that delivered a snapshot counts. A snapshot exists only when
 * the run's `done` settled with an outcome: its job reached its end in the
 * session, and the submission guard was released first. A cancelled run
 * delivers none, and its statement may still be running server-side
 * (Finding 76), where a library read would wait behind it (Finding 7.3).
 * Nor does a run whose path threw before `done` settled, while the guard
 * may still be held. A run whose snapshot alone failed is skipped too: the
 * trees then wait for a manual refresh or the next run.
 */
export function alsoOnRunEnded(
  sink: VariablesSink,
  onEnded: (surface: string) => void,
): VariablesSink {
  return {
    runStarted: (surface) => {
      sink.runStarted(surface);
    },
    runEnded: (surface, snapshot, inspector) => {
      sink.runEnded(surface, snapshot, inspector);
      if (snapshot !== undefined) onEnded(surface);
    },
    forget: (surface) => {
      sink.forget(surface);
    },
    forgetAll: () => {
      sink.forgetAll();
    },
  };
}

/** One surface's state. */
export interface SurfaceState {
  readonly snapshot?: VariablesSnapshot;
  /** The backend of the surface's last run behind that run's cache,
   * absent until one has ended. */
  readonly inspector?: CachingInspector;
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
  inspector?: VariableInspector,
): SurfaceState {
  // A run that delivered no snapshot still ran in this backend's session,
  // which now holds whatever namespace is left. Either way the namespace
  // has changed, so nothing seen before this run is kept.
  const latest = inspector ?? state?.inspector?.backend;
  const kept =
    latest === undefined
      ? {}
      : { inspector: new CachingInspector(latest, snapshot?.values ?? []) };
  if (snapshot !== undefined) {
    return { snapshot, ...kept, running: false, stale: false };
  }
  return {
    ...(state?.snapshot === undefined ? {} : { snapshot: state.snapshot }),
    ...kept,
    running: false,
    stale: true,
  };
}

/**
 * Another surface's state once a run has ended whose cache is `latest`, or
 * `undefined` if the run did not touch it. A surface whose cache stands in
 * front of the same backend shares that run's interpreter, so its cache is
 * replaced by the run's, which describes the namespace as it now is. Its
 * listing is left as it was: it is still what its own last run saw.
 */
export function sharing(
  state: SurfaceState,
  latest: CachingInspector,
): SurfaceState | undefined {
  const own = state.inspector;
  if (own === undefined || own === latest || own.backend !== latest.backend) {
    return undefined;
  }
  return { ...state, inspector: latest };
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

/** What a double-click on a row opens: a container's children in a tab,
 * or a frame in the data viewer. */
export type OpenKind = "children" | "frame";

/** The types whose values are functions or classes, which the sidebar's
 * "Hide functions and classes" option hides (14c-iii): `module.type`. */
const CALLABLE_TYPES: ReadonlySet<string> = new Set([
  "builtins.function",
  "builtins.builtin_function_or_method",
  "builtins.method",
  "builtins.method-wrapper",
  "builtins.type",
  "builtins.classmethod",
  "builtins.staticmethod",
  "functools.partial",
  "abc.ABCMeta",
  "enum.EnumType",
  "enum.EnumMeta",
]);

/** Whether `entry` is a function or a class. */
export function isCallable(entry: VariableEntry): boolean {
  return CALLABLE_TYPES.has(`${entry.module}.${entry.type}`);
}

/** Whether `name` is one Python treats as private: it starts with `_`. */
export function isPrivate(name: string): boolean {
  return name.startsWith("_");
}

/** One row of the table: the four columns Spyder's explorer has. */
export interface VariableRow {
  readonly name: string;
  /** The type, with an array's dtype. */
  readonly type: string;
  /** A shape and size in bytes, or a container's length. Empty for
   * anything else. */
  readonly size: string;
  /** What {@link size} sorts by: bytes, else the number of items. */
  readonly sizeKey: number;
  readonly value: string;
  /** Every field, one per line. */
  readonly tooltip: string;
  readonly opens: OpenKind | undefined;
}

const CONTAINERS: ReadonlySet<string> = new Set([
  "list",
  "tuple",
  "dict",
  "set",
  "frozenset",
]);

/**
 * What a double-click on `entry` opens, if anything. A non-empty built-in
 * container lists its children; a DataFrame, a Series, or an `ndarray` of
 * one or two dimensions opens in the data viewer. pandas' module is `pandas`
 * under pandas 3 and `pandas.core.frame` and the like under pandas 2
 * (Finding 14.13). `swat`'s `SASDataFrame`, what a CAS action answers with,
 * opens as the DataFrame it is (Finding 14.23). Nothing else opens: looking
 * inside a user's own object could run its code.
 */
export function openKind(entry: VariableEntry): OpenKind | undefined {
  if (entry.module === "builtins" && CONTAINERS.has(entry.type)) {
    return entry.length === undefined || entry.length > 0
      ? "children"
      : undefined;
  }
  const pandas =
    entry.module === "pandas" || entry.module.startsWith("pandas.");
  if (pandas && (entry.type === "DataFrame" || entry.type === "Series")) {
    return "frame";
  }
  if (entry.module === "swat.dataframe" && entry.type === "SASDataFrame") {
    return "frame";
  }
  if (
    entry.module === "numpy" &&
    entry.type === "ndarray" &&
    entry.shape !== undefined &&
    (entry.shape.length === 1 || entry.shape.length === 2)
  ) {
    return "frame";
  }
  return undefined;
}

/**
 * A row for one name. Python's own notation is used for sizes (`len 3`,
 * `(1000, 3)`), so nothing here needs translating.
 */
export function rowFor(entry: VariableEntry): VariableRow {
  const tooltip = [`${entry.name}: ${qualifiedName(entry)}`];
  if (entry.shape !== undefined)
    tooltip.push(`shape ${shapeText(entry.shape)}`);
  if (entry.length !== undefined) tooltip.push(`len ${String(entry.length)}`);
  if (entry.dtype !== undefined) tooltip.push(`dtype ${entry.dtype}`);
  if (entry.bytes !== undefined) tooltip.push(formatBytes(entry.bytes));
  if (entry.value !== undefined) tooltip.push(entry.value);

  return {
    name: entry.name,
    type: typeName(entry),
    size: sizeText(entry) ?? "",
    sizeKey: entry.bytes ?? entry.length ?? itemCount(entry.shape) ?? 0,
    value: entry.value ?? "",
    tooltip: tooltip.join("\n"),
    opens: openKind(entry),
  };
}

function itemCount(shape: readonly number[] | undefined): number | undefined {
  return shape?.reduce((total, each) => total * each, 1);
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
