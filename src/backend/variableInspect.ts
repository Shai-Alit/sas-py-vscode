// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Looking inside one value a run left (14c-ii, ADR-0050): a container's
 * children, a DataFrame's columns, a page of its rows, or a summary of its
 * columns.
 *
 * **This module must never import `vscode`.** `procPython.ts` is its one
 * caller, as it is `./variablesSnapshot.ts`'s.
 *
 * Each inspection is one small job in the session that holds the namespace.
 * A fixed helper, {@link INSPECT_SOURCE}, is uploaded once per connection.
 * Since 14c-iii (ADR-0050's amendment) nothing else is written before the
 * job and nothing is listed after it:
 *
 * - **The request travels with the job**, as the macro variable
 *   {@link INSPECT_REQUEST_NAME} in the job request's own `variables`
 *   (Finding 14.18). It is base64 of the JSON, because the one character
 *   that does not survive that trip is `;`, which base64 never holds.
 * - **The answer comes back in macro variables** under
 *   {@link INSPECT_ANSWER_PREFIX}, with the step's `SYSCC`, all read in one
 *   request (`./helperProtocol.ts`, Finding 14.17). Only an answer past
 *   {@link MAX_ANSWER_CHUNKS} chunks goes to a file,
 *   {@link INSPECT_RESULT_FILE_NAME}, beside the helper's own fileref, where
 *   the session's `getFiles` directory lists it (Finding 14.12). The
 *   helper finds that folder through the fileref's absolute path, as the
 *   cell runner finds its cell (Finding 13.19: the working directory is the
 *   user's to change).
 *
 * Its rules are 14c-ii's:
 *
 * - **The request is data.** The global's name, the path, the sort and the
 *   filter reach Python only as JSON the fixed helper parses. Nothing is
 *   spliced into Python source.
 * - **It never calls user code**, by `./helperProtocol.ts`'s
 *   `VALUE_SOURCE`. The one exception is the filter: `DataFrame.query()`
 *   runs the expression the user typed.
 * - **A stale answer cannot pass for a fresh one.** The request carries an
 *   id the answer must echo. The step also clears every answer variable
 *   before the helper runs.
 * - **Its step cannot change the session's `SYSCC`.** It saves `SYSCC`
 *   first and puts it back last, as the Variables step does.
 */

import {
  type FrameColumn,
  type InspectRequest,
  type InspectResult,
  type PrefetchedValue,
  type SummaryColumn,
  type VariableEntry,
} from "./backend";
import {
  DESCRIBE_SOURCE,
  FILE_ANSWER_MARK,
  isCount,
  isRecord,
  MAX_PAGE_ROWS,
  SEND_SOURCE,
  toVariableEntry,
  VALUE_SOURCE,
} from "./helperProtocol";

export { MAX_CHILDREN, MAX_PAGE_ROWS } from "./helperProtocol";

/** The fileref the helper is uploaded to. Outside the `PYnnnnnn` range
 * `procPython.ts` counts, like `PYVVARS`. */
export const INSPECT_FILEREF_NAME = "PYVINSP";

/** The macro variable the job request sets to the request (base64 JSON). */
export const INSPECT_REQUEST_NAME = "PYVIYA_IRQ";

/** The prefix every variable of the answer is named under: its chunks, its
 * count and the step's `SYSCC`. `procPython.ts` reads them in one request. */
export const INSPECT_ANSWER_PREFIX = "PYVIYA_IA";

/** The macro variable the helper step's `SYSCC` is saved in. Under
 * {@link INSPECT_ANSWER_PREFIX}, so it arrives with the answer. */
export const INSPECT_SYSCC_NAME = `${INSPECT_ANSWER_PREFIX}CC`;

/** The most chunks an answer is sent in (600,000 bytes) before it goes to a
 * file. Ten were read back intact in one request (Finding 14.17). */
export const MAX_ANSWER_CHUNKS = 10;

/** The file an answer too large for its chunks is written to, beside the
 * helper's fileref. Not an extension or name ADR-0019's capture recognises
 * (`richOutput.ts`), so a copy left behind never shows up as a run's
 * output. */
export const INSPECT_RESULT_FILE_NAME = "pyviya_inspect.json";

/** The longest encoded request the job request carries. A macro variable
 * holds 65,534 bytes (Finding 14.11); only a filter typed that long could
 * get near it. */
export const MAX_REQUEST_CHARACTERS = 60_000;

/** The macro variable holding the helper fileref's absolute path. */
const HELPER_PATH_NAME = "PYVIYA_IPATH";

/** The macro variable the session's `SYSCC` is held in while the helper
 * runs. */
const USER_SYSCC_NAME = "PYVIYA_INSPUSERCC";

/** The helper's own function, removed from `globals()` when it ends. */
const HELPER_FUNCTION_NAME = "_pyviya_inspect";

/** The helper. Python source lines, as uploaded. */
export const INSPECT_SOURCE: readonly string[] = [
  `def ${HELPER_FUNCTION_NAME}():`,
  "    import base64, datetime, decimal, hashlib, json, os",
  ...DESCRIBE_SOURCE,
  ...VALUE_SOURCE,
  ...SEND_SOURCE,
  `    encoded = SAS.symget("${INSPECT_REQUEST_NAME}").strip()`,
  '    request = json.loads(base64.b64decode(encoded).decode("utf-8"))',
  "    try:",
  '        value, trail = resolve(request["path"])',
  '        kind = request["kind"]',
  '        if kind == "children":',
  "            result = children(value, trail)",
  '        elif kind == "frame":',
  `            result = frame_answer(value, trail, count(request.get("firstRows", 0), ${String(MAX_PAGE_ROWS)}))`,
  '        elif kind == "summary":',
  "            result = summary(value, trail)",
  "        else:",
  "            result = rows(frame(value), request)",
  "    except Refused as refused:",
  '        result = {"kind": "error", "reason": refused.args[0]}',
  "        if len(refused.args) > 1:",
  '            result["detail"] = refused.args[1]',
  '    result["format"] = 1',
  '    result["id"] = request["id"]',
  '    answer = json.dumps(result, ensure_ascii=True, allow_nan=False, separators=(",", ":"))',
  `    if not send("${INSPECT_ANSWER_PREFIX}", answer, ${String(MAX_ANSWER_CHUNKS)}):`,
  `        folder = os.path.dirname(SAS.symget("${HELPER_PATH_NAME}").strip())`,
  `        with open(os.path.join(folder, "${INSPECT_RESULT_FILE_NAME}"), "w", encoding="ascii") as handle:`,
  "            handle.write(answer)",
  `        SAS.symput("${INSPECT_ANSWER_PREFIX}N", "${FILE_ANSWER_MARK}")`,
  "try:",
  `    ${HELPER_FUNCTION_NAME}()`,
  "finally:",
  `    globals().pop("${HELPER_FUNCTION_NAME}", None)`,
];

/** {@link INSPECT_SOURCE}, as uploaded. */
export const INSPECT_BYTES: Uint8Array = new TextEncoder().encode(
  `${INSPECT_SOURCE.join("\n")}\n`,
);

/**
 * The inspection job's statements, after `procPython.ts`'s syntax-check
 * recovery. `SYSCC` is saved before the helper and put back after it, so an
 * inspection never changes what the next run reads. Every answer variable
 * is cleared first, so a helper that fails leaves none of an earlier
 * answer to be read as this one's.
 */
export const INSPECT_STEP: readonly string[] = [
  `%let ${USER_SYSCC_NAME}=&syscc;`,
  `%let ${INSPECT_SYSCC_NAME}=;`,
  `%let ${INSPECT_ANSWER_PREFIX}N=;`,
  ...Array.from(
    { length: MAX_ANSWER_CHUNKS },
    (_, n) => `%let ${INSPECT_ANSWER_PREFIX}${String(n)}=;`,
  ),
  `%let ${HELPER_PATH_NAME}=%sysfunc(pathname(${INSPECT_FILEREF_NAME}));`,
  "%let syscc=0;",
  `proc python infile=${INSPECT_FILEREF_NAME};`,
  "run;",
  `%let ${INSPECT_SYSCC_NAME}=&syscc;`,
  `%let syscc=&${USER_SYSCC_NAME};`,
];

/**
 * The value the job request sets {@link INSPECT_REQUEST_NAME} to: base64 of
 * `request` plus the `id` the answer must echo.
 */
export function encodeInspectRequest(
  request: InspectRequest,
  id: string,
): string {
  const bytes = new TextEncoder().encode(JSON.stringify({ ...request, id }));
  return Buffer.from(bytes).toString("base64");
}

/**
 * Parses the helper's answer, or `undefined` if it is not one this version
 * understands or does not answer request `id`. Checked field by field, as
 * the Variables snapshot is (`./variablesSnapshot.ts`).
 */
export function parseInspectResult(
  text: string,
  id: string,
): InspectResult | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || parsed.format !== 1 || parsed.id !== id) {
    return undefined;
  }
  switch (parsed.kind) {
    case "children":
      return toChildren(parsed);
    case "frame":
      return toFrame(parsed);
    case "rows":
      return toRows(parsed);
    case "summary":
      return toSummary(parsed);
    case "error":
      return toFailure(parsed);
    default:
      return undefined;
  }
}

/**
 * Parses the values a run sent back with its snapshot (14c-iii,
 * `./variablesSnapshot.ts`), or `undefined` if any is not in the expected
 * form: each a global's name with a container's children or a frame's
 * description and first rows.
 */
export function parsePrefetchedValues(
  text: string,
): readonly PrefetchedValue[] | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || parsed.format !== 1) return undefined;
  const { values } = parsed;
  if (!Array.isArray(values)) return undefined;
  const checked: PrefetchedValue[] = [];
  for (const item of values as readonly unknown[]) {
    if (!isRecord(item) || typeof item.name !== "string") return undefined;
    const { result } = item;
    if (!isRecord(result)) return undefined;
    const parsedResult =
      result.kind === "children"
        ? toChildren(result)
        : result.kind === "frame"
          ? toFrame(result)
          : undefined;
    if (
      parsedResult === undefined ||
      (parsedResult.kind !== "children" && parsedResult.kind !== "frame")
    ) {
      return undefined;
    }
    checked.push({ name: item.name, result: parsedResult });
  }
  return checked;
}

function toChildren(
  parsed: Record<string, unknown>,
): InspectResult | undefined {
  const { trail, type, entries, omitted } = parsed;
  if (!isTrail(trail) || typeof type !== "string" || !isCount(omitted)) {
    return undefined;
  }
  if (!Array.isArray(entries)) return undefined;
  const checked: VariableEntry[] = [];
  for (const item of entries as readonly unknown[]) {
    const entry = toVariableEntry(item);
    if (entry === undefined) return undefined;
    checked.push(entry);
  }
  return { kind: "children", trail, type, entries: checked, omitted };
}

function toFrame(parsed: Record<string, unknown>): InspectResult | undefined {
  const { trail, type, columns, rowCount, signature, firstRows } = parsed;
  if (
    !isTrail(trail) ||
    typeof type !== "string" ||
    !isCount(rowCount) ||
    typeof signature !== "string" ||
    !Array.isArray(columns)
  ) {
    return undefined;
  }
  const checked: FrameColumn[] = [];
  for (const item of columns as readonly unknown[]) {
    if (!isRecord(item)) return undefined;
    const { field, label, dtype, numeric } = item;
    if (
      typeof field !== "string" ||
      !/^[ic]\d+$/.test(field) ||
      typeof label !== "string" ||
      typeof dtype !== "string" ||
      typeof numeric !== "boolean"
    ) {
      return undefined;
    }
    checked.push({ field, label, dtype, numeric });
  }
  if (firstRows !== undefined && !isRowList(firstRows, checked.length)) {
    return undefined;
  }
  return {
    kind: "frame",
    trail,
    type,
    columns: checked,
    rowCount,
    signature,
    ...(firstRows === undefined
      ? {}
      : { firstRows: firstRows as readonly (readonly unknown[])[] }),
  };
}

function toRows(parsed: Record<string, unknown>): InspectResult | undefined {
  const { rows, count } = parsed;
  if (!isCount(count) || !isRowList(rows)) return undefined;
  return {
    kind: "rows",
    rows: rows as readonly (readonly unknown[])[],
    count,
  };
}

const SUMMARY_COUNTS = ["count", "nulls", "unique"] as const;
const SUMMARY_CELLS = ["min", "max", "mean", "std", "top"] as const;

function toSummary(parsed: Record<string, unknown>): InspectResult | undefined {
  const { trail, type, rowCount, columns, omitted } = parsed;
  if (
    !isTrail(trail) ||
    typeof type !== "string" ||
    !isCount(rowCount) ||
    !isCount(omitted) ||
    !Array.isArray(columns)
  ) {
    return undefined;
  }
  const checked: SummaryColumn[] = [];
  for (const item of columns as readonly unknown[]) {
    if (!isRecord(item)) return undefined;
    const { field, label, dtype, error } = item;
    if (
      typeof field !== "string" ||
      typeof label !== "string" ||
      typeof dtype !== "string" ||
      (error !== undefined && typeof error !== "string")
    ) {
      return undefined;
    }
    let column: SummaryColumn = {
      field,
      label,
      dtype,
      ...(error === undefined ? {} : { error }),
    };
    for (const key of SUMMARY_COUNTS) {
      const value = item[key];
      if (value === undefined) continue;
      if (!isCount(value)) return undefined;
      column = { ...column, [key]: value };
    }
    for (const key of SUMMARY_CELLS) {
      const value = item[key];
      if (value === undefined) continue;
      if (!isCell(value)) return undefined;
      column = { ...column, [key]: value };
    }
    checked.push(column);
  }
  return { kind: "summary", trail, type, rowCount, columns: checked, omitted };
}

const FAILURE_REASONS = new Set([
  "missing",
  "not-container",
  "not-frame",
  "changed",
  "query",
  "sort",
]);

function toFailure(parsed: Record<string, unknown>): InspectResult | undefined {
  const { reason, detail } = parsed;
  if (typeof reason !== "string" || !FAILURE_REASONS.has(reason)) {
    return undefined;
  }
  if (detail !== undefined && typeof detail !== "string") return undefined;
  return {
    kind: "error",
    reason: reason as Extract<InspectResult, { kind: "error" }>["reason"],
    ...(detail === undefined ? {} : { detail }),
  };
}

function isTrail(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    (value as readonly unknown[]).every((item) => typeof item === "string")
  );
}

/** Rows of cells; each `width` cells long when a width is given. */
function isRowList(value: unknown, width?: number): boolean {
  if (!Array.isArray(value)) return false;
  for (const row of value as readonly unknown[]) {
    if (!Array.isArray(row)) return false;
    const cells = row as readonly unknown[];
    if (width !== undefined && cells.length !== width) return false;
    if (!cells.every(isCell)) return false;
  }
  return true;
}

function isCell(value: unknown): boolean {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}
