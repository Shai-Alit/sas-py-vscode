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
 * reads every variable under {@link VARIABLES_PREFIX} in one request
 * (Finding 14.17): the step's saved `SYSCC`, the snapshot, and the values
 * below. The listing costs about 2 ms (Finding 14.7).
 *
 * **Small values ride back with it (14c-iii).** After the listing, the
 * helper also sends the first level of each small value the view can open,
 * so a double-click on it needs no job: a built-in container's children, or
 * a frame's description with its first {@link PREFETCH_ROWS} rows. Each is
 * exactly what the inspect helper would answer (`./helperProtocol.ts`'s
 * `VALUE_SOURCE`). They go in name order while they fit
 * {@link MAX_PREFETCH_BYTES}, and stop after {@link PREFETCH_SECONDS} of
 * Python time. That limit is checked between values, so a frame is first
 * checked against the room left: one whose columns times its first rows
 * cannot fit, at the fewest bytes a column and a cell can take, is skipped
 * before anything describes it. A namespace of large values therefore
 * costs a run about that time, not the time to describe each. An `ndarray`
 * is sent only when pandas is already imported, since describing one as a
 * frame imports it.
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
 *   the like (Finding 14.13), so both are matched. `swat`'s
 *   `SASDataFrame`, a pandas subclass, is matched by its own name and read
 *   only as the plain DataFrame it holds (Finding 14.23).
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
import {
  ANSWER_CHUNK_BYTES,
  DESCRIBE_SOURCE,
  isCount,
  isRecord,
  SEND_SOURCE,
  toVariableEntry,
  VALUE_SOURCE,
} from "./helperProtocol";

/** The fileref the helper is uploaded to. Outside the `PYnnnnnn` range
 * `procPython.ts` counts, like `PYVRUN` and `PYVFLUSH`. */
export const VARIABLES_FILEREF_NAME = "PYVVARS";

/** The macro variable the snapshot is left in. */
export const VARIABLES_MACRO_NAME = "PYVIYA_VARS";

/** The prefix every variable the step leaves is named under — the
 * snapshot, its `SYSCC` and the values sent back — so one request reads
 * them all. */
export const VARIABLES_PREFIX = VARIABLES_MACRO_NAME;

/** The prefix the values sent back are chunked under
 * (`./helperProtocol.ts`). */
export const PREFETCH_PREFIX = `${VARIABLES_MACRO_NAME}P`;

/** The most bytes of values one run sends back (Sean, 2026-12-03). */
export const MAX_PREFETCH_BYTES = 64_000;

/** The chunks {@link MAX_PREFETCH_BYTES} needs. */
export const PREFETCH_SLOTS = Math.ceil(
  MAX_PREFETCH_BYTES / ANSWER_CHUNK_BYTES,
);

/** The rows a frame sent back carries: one block of the data viewer's
 * grid. */
export const PREFETCH_ROWS = 100;

/** The Python time the helper spends on values to send back, in seconds,
 * before it stops looking. Checked between values, so one value can run
 * past it; a frame that cannot fit is skipped before it is described. */
export const PREFETCH_SECONDS = 0.05;

/** The fewest bytes one column's description takes in a frame sent back:
 * `{"field":"c0","label":"","dtype":"O","numeric":true},` is 52. A lower
 * bound, for skipping a frame that cannot fit without describing it. */
export const PREFETCH_COLUMN_BYTES = 50;

/** The fewest bytes one cell of a frame's first rows takes: one character
 * and a comma. A lower bound, as {@link PREFETCH_COLUMN_BYTES}. */
export const PREFETCH_CELL_BYTES = 2;

/**
 * The snapshot's size cap, in bytes. Half the macro variable's 65,534-byte
 * limit (Finding 14.11), so the envelope and any later field have room. At
 * Finding 14.7's ~105 bytes a name, about 300 names fit.
 */
export const MAX_SNAPSHOT_BYTES = 32_000;

/** The helper's own function, removed from `globals()` when it ends. */
const HELPER_FUNCTION_NAME = "_pyviya_variables";

/** The macro variable the program's `SYSCC` is held in while the helper
 * runs. */
const USER_SYSCC_NAME = "PYVIYA_VARSUSERCC";

/** The macro variable the helper step's `SYSCC` is saved in. */
export const VARIABLES_SYSCC_NAME = "PYVIYA_VARSCC";

/** The helper. Python source lines, as uploaded. */
export const VARIABLES_SOURCE: readonly string[] = [
  `def ${HELPER_FUNCTION_NAME}():`,
  "    import datetime, decimal, hashlib, json, sys, time, types",
  `    hidden = {"SAS", "sas2py", "sys", "${HELPER_FUNCTION_NAME}"}`,
  ...DESCRIBE_SOURCE,
  ...VALUE_SOURCE,
  ...SEND_SOURCE,
  "    entries = []",
  "    found = {}",
  "    for name, value in list(globals().items()):",
  "        if type(name) is not str or name in hidden:",
  "            continue",
  '        if name.startswith("__") and name.endswith("__"):',
  "            continue",
  "        if one_of(types.ModuleType, mro_of(type(value))):",
  "            continue",
  "        entries.append(describe(name, value))",
  "        found[name] = value",
  '    entries.sort(key=lambda entry: entry["name"])',
  "    kept = []",
  "    listed = []",
  "    used = 64",
  "    for entry in entries:",
  "        encoded = json.dumps(entry)",
  `        if used + len(encoded) + 1 > ${String(MAX_SNAPSHOT_BYTES)}:`,
  "            continue",
  "        kept.append(encoded)",
  '        listed.append(entry["name"])',
  "        used += len(encoded) + 1",
  `    SAS.symput("${VARIABLES_MACRO_NAME}", '{"format":1,"omitted":%d,"variables":[%s]}' % (len(entries) - len(kept), ",".join(kept)))`,
  "    started = time.perf_counter()",
  "    sent = []",
  `    room = ${String(MAX_PREFETCH_BYTES)} - 64`,
  "    for name in listed:",
  `        if time.perf_counter() - started > ${String(PREFETCH_SECONDS)}:`,
  "            break",
  "        value = found[name]",
  "        kind = type(value)",
  "        module = text(module_of(kind))",
  "        kind_name = text(name_of(kind))",
  "        try:",
  "            if one_of(kind, containers):",
  "                if len(value) == 0:",
  "                    continue",
  "                result = children(value, [name])",
  '            elif ((module == "pandas" or module.startswith("pandas.")) and (kind_name == "DataFrame" or kind_name == "Series")) or sas_frame(module, kind_name) or (module == "numpy" and kind_name == "ndarray" and "pandas" in sys.modules):',
  "                held = held_frame(value) if sas_frame(module, kind_name) else None",
  "                shape = (value if held is None else held).shape",
  "                width = 1 if len(shape) == 1 else int(shape[1])",
  `                height = min(int(shape[0]), ${String(PREFETCH_ROWS)})`,
  `                if width * (${String(PREFETCH_COLUMN_BYTES)} + ${String(PREFETCH_CELL_BYTES)} * height) > room:`,
  "                    continue",
  `                result = frame_answer(value, [name], ${String(PREFETCH_ROWS)}, held)`,
  "            else:",
  "                continue",
  '            encoded = json.dumps({"name": name, "result": result}, ensure_ascii=True, allow_nan=False, separators=(",", ":"))',
  "        except Exception:",
  "            continue",
  "        if len(encoded) + 1 > room:",
  "            continue",
  "        sent.append(encoded)",
  "        room -= len(encoded) + 1",
  "    if sent:",
  `        send("${PREFETCH_PREFIX}", '{"format":1,"values":[%s]}' % ",".join(sent), ${String(PREFETCH_SLOTS)})`,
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
 * The snapshot and the values sent back are cleared first, so a helper that
 * fails leaves nothing an earlier run wrote.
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
  `%let ${PREFETCH_PREFIX}N=;`,
  ...Array.from(
    { length: PREFETCH_SLOTS },
    (_, n) => `%let ${PREFETCH_PREFIX}${String(n)}=;`,
  ),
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

export { DESCRIBE_SOURCE, toVariableEntry } from "./helperProtocol";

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
