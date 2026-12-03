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
 * macro variable {@link VARIABLES_MACRO_NAME}. Once the job ends the backend
 * makes two small reads: the step's saved `SYSCC`, then the snapshot
 * (Finding 14.11). The helper costs about 2 ms (Finding 14.7).
 *
 * - **It never calls user code.** A type is read with `type()`, never
 *   `__class__`, and compared by identity only, never `==` or a hash, which a
 *   metaclass could define. Its name, qualified name, module and MRO are read
 *   through `type`'s own descriptors, so a metaclass's `__getattribute__` is
 *   not consulted either. A value is shown only for built-in types matched
 *   exactly (so a subclass with its own `__repr__` is not shown), and a
 *   container's items only while they are built-ins too. Lengths come only
 *   from built-in containers. NumPy arrays and pandas objects report shape
 *   and bytes, from their own libraries, never values. pandas 3 gives its
 *   public classes the module `pandas`, pandas 2 `pandas.core.frame` and
 *   the like (Finding 14.13), so both are matched.
 * - **One awkward name cannot stop it.** Each name's size and value are
 *   worked out inside a `try`; one that raises (`len(range(2**64))` does) is
 *   listed with its type alone.
 * - **It hides the interpreter's own names** — `SAS`, `sas2py`, `sys` and
 *   dunders (Finding 14.8) — and every module. It removes its own name when
 *   it finishes, as the cell runner does (Finding 13.16).
 * - **It stays under the macro variable's limit.** Past 65,534 bytes,
 *   `SAS.symput` raises nothing but sets `SYSCC` to 1012 (Finding 14.11),
 *   which would fail the user's run. The JSON is ASCII (`json.dumps` escapes
 *   the rest), so characters are bytes. A name whose entry would take the
 *   total past {@link MAX_SNAPSHOT_BYTES} is skipped and counted, and later,
 *   smaller ones are still added.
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

/** The room a shown value is cut to, in characters. A soft limit: `repr()`
 * escapes, and a dict's key and value are each given the room left, so a
 * value can run a few times longer. Only {@link MAX_SNAPSHOT_BYTES} bounds
 * the whole. */
const MAX_VALUE_CHARACTERS = 100;

/** The helper's own function, removed from `globals()` when it ends. */
const HELPER_FUNCTION_NAME = "_pyviya_variables";

/** The macro variable the program's `SYSCC` is held in while the helper
 * runs. */
const USER_SYSCC_NAME = "PYVIYA_VARSUSERCC";

/** The macro variable the helper step's `SYSCC` is saved in. */
export const VARIABLES_SYSCC_NAME = "PYVIYA_VARSCC";

/**
 * The definitions both helpers share, indented to sit inside a function:
 * the descriptor readers, `short` and `describe`. `describe(name, value)`
 * gives one entry of {@link VariableEntry}'s shape. The inspect helper
 * (`./variableInspect.ts`) lists a container's children with it, so a row
 * reads the same in the sidebar and in a container's tab.
 *
 * `short` renders a bounded `repr` of a built-in value: an `int` longer than
 * 128 bits is not rendered (Python 3.12 refuses `repr` past 4,300 digits),
 * and a container stops at the room left, or at two levels deep. Anything
 * that is not a built-in is shown as `<TypeName>`.
 */
export const DESCRIBE_SOURCE: readonly string[] = [
  '    name_of = type.__dict__["__name__"].__get__',
  '    qualname_of = type.__dict__["__qualname__"].__get__',
  '    module_of = type.__dict__["__module__"].__get__',
  '    mro_of = type.__dict__["__mro__"].__get__',
  "    def text(item):",
  '        return item if type(item) is str else "?"',
  "    def one_of(kind, kinds):",
  "        for each in kinds:",
  "            if kind is each:",
  "                return True",
  "        return False",
  "    plain = (float, complex, bool, type(None), range)",
  "    texts = (str, bytes, bytearray)",
  "    containers = (list, tuple, dict, set, frozenset)",
  "    sized = texts + containers + (range,)",
  "    def short(value, room, depth):",
  "        kind = type(value)",
  "        if kind is int:",
  '            return repr(value) if value.bit_length() <= 128 else "<int>"',
  "        if one_of(kind, plain):",
  "            return repr(value)",
  "        if one_of(kind, texts):",
  '            return repr(value[:room]) + ("…" if len(value) > room else "")',
  "        if one_of(kind, containers) and depth < 2:",
  "            if kind is list:",
  '                opening, closing = "[", "]"',
  "            elif kind is tuple:",
  '                opening, closing = "(", ")"',
  "            else:",
  '                opening, closing = "{", "}"',
  "            parts = []",
  "            used = 2",
  "            for item in (value.items() if kind is dict else value):",
  "                if used >= room:",
  '                    parts.append("…")',
  "                    break",
  "                if kind is dict:",
  '                    part = short(item[0], room - used, depth + 1) + ": " + short(item[1], room - used, depth + 1)',
  "                else:",
  "                    part = short(item, room - used, depth + 1)",
  "                parts.append(part)",
  "                used += len(part) + 2",
  "            if (kind is set or kind is frozenset) and not parts:",
  '                return text(name_of(kind)) + "()"',
  '            body = ", ".join(parts)',
  '            if kind is tuple and len(parts) == 1 and parts[0] != "…":',
  '                body += ","',
  "            return opening + body + closing",
  '        return "<" + text(name_of(kind)) + ">"',
  "    def describe(name, value):",
  "        kind = type(value)",
  "        module = text(module_of(kind))",
  '        entry = {"name": name, "type": text(qualname_of(kind)), "module": module}',
  "        try:",
  "            extra = {}",
  "            if one_of(kind, sized):",
  '                extra["length"] = len(value)',
  "            kind_name = text(name_of(kind))",
  '            if module == "numpy" and kind_name == "ndarray":',
  '                extra["shape"] = [int(n) for n in value.shape]',
  '                extra["bytes"] = int(value.nbytes)',
  '                extra["dtype"] = str(value.dtype)',
  '            elif (module == "pandas" or module.startswith("pandas.")) and (kind_name == "DataFrame" or kind_name == "Series"):',
  '                extra["shape"] = [int(n) for n in value.shape]',
  "                usage = value.memory_usage(index=True, deep=False)",
  '                extra["bytes"] = int(usage.sum() if kind_name == "DataFrame" else usage)',
  "            if kind is int or one_of(kind, plain) or one_of(kind, sized):",
  `                extra["value"] = short(value, ${String(MAX_VALUE_CHARACTERS)}, 0)`,
  "            entry.update(extra)",
  "        except Exception:",
  "            pass",
  "        return entry",
];

/** The helper. Python source lines, as uploaded. */
export const VARIABLES_SOURCE: readonly string[] = [
  `def ${HELPER_FUNCTION_NAME}():`,
  "    import json, types",
  `    hidden = {"SAS", "sas2py", "sys", "${HELPER_FUNCTION_NAME}"}`,
  ...DESCRIBE_SOURCE,
  "    entries = []",
  "    for name, value in list(globals().items()):",
  "        if type(name) is not str or name in hidden:",
  "            continue",
  '        if name.startswith("__") and name.endswith("__"):',
  "            continue",
  "        if one_of(types.ModuleType, mro_of(type(value))):",
  "            continue",
  "        entries.append(describe(name, value))",
  '    entries.sort(key=lambda entry: entry["name"])',
  "    kept = []",
  "    used = 64",
  "    for entry in entries:",
  "        encoded = json.dumps(entry)",
  `        if used + len(encoded) + 1 > ${String(MAX_SNAPSHOT_BYTES)}:`,
  "            continue",
  "        kept.append(encoded)",
  "        used += len(encoded) + 1",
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
 *
 * `SYSERRORTEXT` is not saved, as with the figure flush (`cellRunner.ts`). A
 * run that fails with a SAS error, followed by a helper that also fails,
 * reports the helper's text as the run's failure message. The run's own
 * `ERROR` line is still in its output, and the helper now lists each name
 * inside a `try`, so this needs a failure in the helper's own code; accepted.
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
    const entry = toVariableEntry(item);
    if (entry === undefined) return undefined;
    entries.push(entry);
  }
  return { variables: entries, omitted };
}

/** One entry as the helpers write it, checked field by field, or
 * `undefined` if any field is not what it should be. The inspect helper's
 * children are checked by it too (`./variableInspect.ts`). */
export function toVariableEntry(item: unknown): VariableEntry | undefined {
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
