// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * A run's Python globals, captured at its end for the Variables view (14c).
 *
 * **This module must never import `vscode`.** Same discipline as
 * `cellRunner.ts`, beside which it sits: `procPython.ts` is its one caller.
 *
 * A fixed helper, {@link VARIABLES_SOURCE}, runs as its own step at the end of
 * every Run File and notebook job, after the program and after the figure
 * flush. It lists the interpreter's globals and leaves them as JSON in the
 * macro variable {@link VARIABLES_MACRO_NAME}, which the backend reads with one
 * `GET` once the job ends (Finding 14.11). It costs about 2 ms (Finding 14.7).
 *
 * - **It never calls user code.** A type is read with `type()`, never
 *   `__class__`. A value is shown only for built-in types, matched exactly
 *   (so a subclass with its own `__repr__` is not shown), and a container's
 *   items only while they are built-ins too. Lengths come only from
 *   built-in containers. NumPy arrays and pandas objects report shape and
 *   bytes, from their own libraries, never values.
 * - **It hides the interpreter's own names** — `SAS`, `sas2py`, `sys` and
 *   dunders (Finding 14.8) — and every module. It removes its own name when
 *   it finishes, as the cell runner does (Finding 13.16).
 * - **It stays under the macro variable's limit.** Past 65,534 bytes,
 *   `SAS.symput` raises nothing but sets `SYSCC` to 1012 (Finding 14.11),
 *   which would fail the user's run. The JSON is ASCII (`json.dumps` escapes
 *   the rest), so characters are bytes, and the helper stops adding names at
 *   {@link MAX_SNAPSHOT_BYTES}, recording how many it left out.
 * - **Its step cannot fail the run.** {@link VARIABLES_STEP} saves `SYSCC`
 *   before it and puts it back after it, as the figure flush does (Finding
 *   13.17), and clears the macro variable first, so a helper that fails
 *   leaves no earlier run's snapshot behind.
 */

import { type LogLine } from "../compute/job";

import { type VariableEntry, type VariablesSnapshot } from "./backend";

/** The fileref the helper is uploaded to. Outside the `PYnnnnnn` range
 * `procPython.ts` counts, like `PYVRUN` and `PYVFLUSH`. */
export const VARIABLES_FILEREF_NAME = "PYVVARS";

/** The macro variable the snapshot is left in. */
export const VARIABLES_MACRO_NAME = "PYVIYA_VARS";

/**
 * The snapshot's size cap, in bytes. Half the macro variable's 65,534-byte
 * limit (Finding 14.11), so the envelope and any later field have room. At
 * Finding 14.7's ~105 bytes a name, about 300 names fit.
 */
export const MAX_SNAPSHOT_BYTES = 32_000;

/** The longest shown value, in characters, before the JSON escapes it. */
const MAX_VALUE_CHARACTERS = 100;

/** The helper's own function, removed from `globals()` when it ends. */
const HELPER_FUNCTION_NAME = "_pyviya_variables";

/** The macro variable the program's `SYSCC` is held in while the helper
 * runs. */
const USER_SYSCC_NAME = "PYVIYA_VARSUSERCC";

/** The macro variable the helper step's `SYSCC` is saved in. */
export const VARIABLES_SYSCC_NAME = "PYVIYA_VARSCC";

/**
 * The helper. Python source lines, as uploaded.
 *
 * `short` renders a bounded `repr` of a built-in value: an `int` longer than
 * 128 bits is not rendered (Python 3.12 refuses `repr` past 4,300 digits),
 * and a container stops at the room left, or at two levels deep. Anything
 * that is not a built-in is shown as `<TypeName>`.
 */
export const VARIABLES_SOURCE: readonly string[] = [
  `def ${HELPER_FUNCTION_NAME}():`,
  "    import json, types",
  `    hidden = {"SAS", "sas2py", "sys", "${HELPER_FUNCTION_NAME}"}`,
  "    plain = (float, complex, bool, type(None), range)",
  "    texts = (str, bytes, bytearray)",
  "    containers = (list, tuple, dict, set, frozenset)",
  "    sized = texts + containers + (range,)",
  "    def short(value, room, depth):",
  "        kind = type(value)",
  "        if kind is int:",
  '            return repr(value) if value.bit_length() <= 128 else "<int>"',
  "        if kind in plain:",
  "            return repr(value)",
  "        if kind in texts:",
  '            return repr(value[:room]) + ("…" if len(value) > room else "")',
  "        if kind in containers and depth < 2:",
  '            brackets = {list: "[]", tuple: "()", dict: "{}"}.get(kind, "{}")',
  "            parts = []",
  "            used = 2",
  "            for item in (value.items() if kind is dict else value):",
  "                if used >= room:",
  '                    parts.append("…")',
  "                    break",
  "                if kind is dict:",
  '                    text = short(item[0], room - used, depth + 1) + ": " + short(item[1], room - used, depth + 1)',
  "                else:",
  "                    text = short(item, room - used, depth + 1)",
  "                parts.append(text)",
  "                used += len(text) + 2",
  "            if kind in (set, frozenset) and not parts:",
  '                return kind.__name__ + "()"',
  '            body = ", ".join(parts)',
  '            if kind is tuple and len(parts) == 1 and parts[0] != "…":',
  '                body += ","',
  "            return brackets[0] + body + brackets[1]",
  '        return "<" + kind.__name__ + ">"',
  "    entries = []",
  "    for name, value in list(globals().items()):",
  "        if type(name) is not str or name in hidden:",
  "            continue",
  '        if name.startswith("__") and name.endswith("__"):',
  "            continue",
  "        kind = type(value)",
  "        if issubclass(kind, types.ModuleType):",
  "            continue",
  '        entry = {"name": name, "type": kind.__qualname__, "module": kind.__module__}',
  "        if kind in sized:",
  '            entry["length"] = len(value)',
  '        if kind.__module__ == "numpy" and kind.__name__ == "ndarray":',
  '            entry["shape"] = [int(n) for n in value.shape]',
  '            entry["bytes"] = int(value.nbytes)',
  '            entry["dtype"] = str(value.dtype)',
  '        elif kind.__module__.startswith("pandas.") and kind.__name__ in ("DataFrame", "Series"):',
  '            entry["shape"] = [int(n) for n in value.shape]',
  "            usage = value.memory_usage(index=True, deep=False)",
  '            entry["bytes"] = int(usage.sum() if kind.__name__ == "DataFrame" else usage)',
  "        if kind is int or kind in plain or kind in sized:",
  `            entry["value"] = short(value, ${String(MAX_VALUE_CHARACTERS)}, 0)`,
  "        entries.append(entry)",
  '    entries.sort(key=lambda entry: entry["name"])',
  "    kept = []",
  "    used = 64",
  "    for entry in entries:",
  "        text = json.dumps(entry)",
  `        if used + len(text) + 1 > ${String(MAX_SNAPSHOT_BYTES)}:`,
  "            break",
  "        kept.append(text)",
  "        used += len(text) + 1",
  `    SAS.symput("${VARIABLES_MACRO_NAME}", '{"format":1,"omitted":%d,"variables":[%s]}' % (len(entries) - len(kept), ",".join(kept)))`,
  "try:",
  `    ${HELPER_FUNCTION_NAME}()`,
  "finally:",
  `    globals().pop("${HELPER_FUNCTION_NAME}", None)`,
];

/** {@link VARIABLES_SOURCE}, as uploaded. */
export const VARIABLES_BYTES: Uint8Array = new TextEncoder().encode(
  `${VARIABLES_SOURCE.join("\n")}\n`,
);

/** The helper step's first statement. Its `source` echo is where the
 * program's log (or the flush's) ends and the helper's begins, as with the
 * flush (Finding 13.18). */
export const VARIABLES_BOUNDARY_STATEMENT = `%let ${USER_SYSCC_NAME}=&syscc;`;

/**
 * The helper's step, last in the job. `SYSCC` is saved before it and put
 * back after it, so `SYSCC` after the job still describes the program alone.
 * The macro variable is cleared first, so a helper that fails leaves nothing
 * an earlier run wrote.
 */
export const VARIABLES_STEP: readonly string[] = [
  VARIABLES_BOUNDARY_STATEMENT,
  `%let ${VARIABLES_MACRO_NAME}=;`,
  "%let syscc=0;",
  `proc python infile=${VARIABLES_FILEREF_NAME};`,
  "run;",
  `%let ${VARIABLES_SYSCC_NAME}=&syscc;`,
  `%let syscc=&${USER_SYSCC_NAME};`,
];

/** Whether a log line is the `source` echo of
 * {@link VARIABLES_BOUNDARY_STATEMENT}. The echo carries SAS's line number in
 * front, so the end of the line is matched. */
export function isVariablesBoundary(logLine: LogLine): boolean {
  return (
    logLine.type === "source" &&
    logLine.line.trimEnd().endsWith(VARIABLES_BOUNDARY_STATEMENT)
  );
}

/** The snapshot's types live in `./backend.ts`, the seam, which the webview
 * build also reads and which must not import `../compute/job`. */
export type { VariableEntry, VariablesSnapshot } from "./backend";

/**
 * Parses the helper's JSON, or `undefined` if it is not a snapshot this
 * version understands. An empty value means the helper did not finish.
 * Entries are checked field by field rather than trusted: a malformed one
 * fails the whole snapshot, since a view built from part of one would claim
 * names are absent that are not.
 */
export function parseVariablesSnapshot(
  text: string,
): VariablesSnapshot | undefined {
  if (text.trim() === "") return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || parsed.format !== 1) return undefined;
  const { omitted, variables } = parsed;
  if (!isCount(omitted) || !Array.isArray(variables)) return undefined;
  const entries: VariableEntry[] = [];
  for (const item of variables as readonly unknown[]) {
    const entry = toEntry(item);
    if (entry === undefined) return undefined;
    entries.push(entry);
  }
  return { variables: entries, omitted };
}

function toEntry(item: unknown): VariableEntry | undefined {
  if (!isRecord(item)) return undefined;
  const { name, type, module, length, shape, bytes, dtype, value } = item;
  if (
    typeof name !== "string" ||
    typeof type !== "string" ||
    typeof module !== "string"
  ) {
    return undefined;
  }
  if (length !== undefined && !isCount(length)) return undefined;
  if (bytes !== undefined && !isCount(bytes)) return undefined;
  if (dtype !== undefined && typeof dtype !== "string") return undefined;
  if (value !== undefined && typeof value !== "string") return undefined;
  if (
    shape !== undefined &&
    !(Array.isArray(shape) && (shape as readonly unknown[]).every(isCount))
  ) {
    return undefined;
  }
  return {
    name,
    type,
    module,
    ...(length === undefined ? {} : { length }),
    ...(shape === undefined ? {} : { shape: shape as readonly number[] }),
    ...(bytes === undefined ? {} : { bytes }),
    ...(dtype === undefined ? {} : { dtype }),
    ...(value === undefined ? {} : { value }),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
