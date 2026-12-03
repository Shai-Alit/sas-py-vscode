// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Looking inside one value a run left (14c-ii, ADR-0050): a container's
 * children, a DataFrame's columns, or a page of its rows.
 *
 * **This module must never import `vscode`.** `procPython.ts` is its one
 * caller, as it is `./variablesSnapshot.ts`'s.
 *
 * Each inspection is one small job in the session that holds the namespace.
 * A fixed helper, {@link INSPECT_SOURCE}, is uploaded once per connection.
 * The request is JSON in a second fileref, rewritten each time, and the
 * helper finds it through a macro variable holding that fileref's absolute
 * path, as the cell runner finds its cell (Finding 13.19: the working
 * directory is the user's to change). It writes its answer beside the
 * request, as {@link INSPECT_RESULT_FILE_NAME}, where the session's
 * `getFiles` directory lists it (Finding 14.12). A file, not a macro
 * variable, because a page of rows is past Finding 14.11's cap (probe P10,
 * Finding 14.15).
 *
 * - **The request is data.** The global's name, the path, the sort and the
 *   filter reach Python only as JSON the fixed helper parses. Nothing is
 *   spliced into Python source.
 * - **It never calls user code**, by 14c's rules (`./variablesSnapshot.ts`):
 *   types by identity, names through `type`'s own descriptors, and children
 *   only of built-in containers matched exactly. A frame's cells are
 *   written only from built-in values, pandas' and NumPy's own scalars, and
 *   the standard library's dates and decimals; anything else is
 *   `<TypeName>`. An object column is sorted by those same stand-ins, so a
 *   user `__lt__` is never called either. The one exception is the filter:
 *   `DataFrame.query()` runs the expression the user typed.
 * - **A stale answer cannot pass for a fresh one.** The request carries an
 *   id the answer must echo, so a file an earlier inspection left, or a
 *   helper that failed before writing, is never read as this one's answer.
 * - **Its step cannot change the session's `SYSCC`.** It saves `SYSCC`
 *   first and puts it back last, as the Variables step does.
 */

import {
  type FrameColumn,
  type InspectRequest,
  type InspectResult,
  type VariableEntry,
} from "./backend";
import { DESCRIBE_SOURCE, toVariableEntry } from "./variablesSnapshot";

/** The fileref the helper is uploaded to. Outside the `PYnnnnnn` range
 * `procPython.ts` counts, like `PYVVARS`. */
export const INSPECT_FILEREF_NAME = "PYVINSP";

/** The fileref each request is written to. */
export const INSPECT_REQUEST_FILEREF_NAME = "PYVINREQ";

/** The file the helper writes its answer to, beside the request. Not an
 * extension or name ADR-0019's capture recognises (`richOutput.ts`), so a
 * copy left behind never shows up as a run's output. */
export const INSPECT_RESULT_FILE_NAME = "pyviya_inspect.json";

/** The macro variable holding the request fileref's absolute path. */
const REQUEST_PATH_NAME = "PYVIYA_INSPREQ";

/** The macro variable the session's `SYSCC` is held in while the helper
 * runs. */
const USER_SYSCC_NAME = "PYVIYA_INSPUSERCC";

/** The macro variable the helper step's `SYSCC` is saved in. */
export const INSPECT_SYSCC_NAME = "PYVIYA_INSPCC";

/** The helper's own function, removed from `globals()` when it ends. */
const HELPER_FUNCTION_NAME = "_pyviya_inspect";

/** The most children one listing returns. The rest are counted. */
export const MAX_CHILDREN = 1_000;

/** The most rows one page returns, whatever the request asks. */
export const MAX_PAGE_ROWS = 1_000;

/** The characters a text cell is cut to. */
const MAX_CELL_CHARACTERS = 1_000;

/** The largest integer a JSON number carries exactly into JavaScript. A
 * larger one is sent as text. */
const MAX_EXACT_INTEGER = Number.MAX_SAFE_INTEGER;

/**
 * The helper. Python source lines, as uploaded.
 *
 * `resolve` walks the path through exact built-in containers only. `frame`
 * turns a DataFrame, a Series or a 1-D or 2-D `ndarray` into a DataFrame;
 * an `ndarray` needs pandas, imported then and not before. `cell` reduces
 * one value to a JSON scalar, and a column's label to text. `sort_key` is
 * what an object column sorts by; a categorical sorts by its categories'
 * order, as pandas does. A page that starts past the end is empty.
 */
export const INSPECT_SOURCE: readonly string[] = [
  `def ${HELPER_FUNCTION_NAME}():`,
  "    import datetime, decimal, hashlib, json, os",
  ...DESCRIBE_SOURCE,
  "    class Refused(Exception):",
  "        pass",
  "    def failure(error):",
  "        try:",
  '            return (text(name_of(type(error))) + ": " + str(error))[:500]',
  "        except Exception:",
  "            return text(name_of(type(error)))",
  `    request_path = SAS.symget("${REQUEST_PATH_NAME}").strip()`,
  '    with open(request_path, "rb") as handle:',
  '        request = json.loads(handle.read().decode("utf-8"))',
  "    def count(value, top):",
  "        if type(value) is not int or value < 0 or value > top:",
  '            raise Refused("missing")',
  "        return value",
  "    def resolve(path):",
  '        name = path["name"]',
  "        if type(name) is not str:",
  '            raise Refused("missing")',
  "        found = False",
  "        for key, value in list(globals().items()):",
  "            if type(key) is str and key == name:",
  "                found = True",
  "                break",
  "        if not found:",
  '            raise Refused("missing")',
  "        trail = [name]",
  '        for step in path["steps"]:',
  "            kind = type(value)",
  "            if kind is dict:",
  "                items = list(value.items())",
  "            elif kind is list or kind is tuple or kind is set or kind is frozenset:",
  "                items = list(value)",
  "            else:",
  '                raise Refused("not-container")',
  "            step = count(step, len(items) - 1)",
  "            if kind is dict:",
  "                key, value = items[step]",
  "                trail.append(short(key, 60, 0))",
  "            else:",
  "                value = items[step]",
  '                trail.append(("[%d]" if kind is list or kind is tuple else "#%d") % step)',
  "        return value, trail",
  "    def children(value, trail):",
  "        kind = type(value)",
  "        if kind is dict:",
  "            pairs = ((short(key, 60, 0), item) for key, item in value.items())",
  "        elif kind is list or kind is tuple:",
  '            pairs = (("[%d]" % n, item) for n, item in enumerate(value))',
  "        elif kind is set or kind is frozenset:",
  '            pairs = (("#%d" % n, item) for n, item in enumerate(value))',
  "        else:",
  '            raise Refused("not-container")',
  "        entries = []",
  "        for label, item in pairs:",
  `            if len(entries) == ${String(MAX_CHILDREN)}:`,
  "                break",
  "            entries.append(describe(label, item))",
  '        return {"kind": "children", "trail": trail, "type": text(qualname_of(kind)), "entries": entries, "omitted": len(value) - len(entries)}',
  "    def frame(value):",
  "        kind = type(value)",
  "        module = text(module_of(kind))",
  "        kind_name = text(name_of(kind))",
  '        if module == "pandas" or module.startswith("pandas."):',
  '            if kind_name == "DataFrame":',
  "                return value",
  '            if kind_name == "Series":',
  "                return value.to_frame()",
  '        if module == "numpy" and kind_name == "ndarray" and (value.ndim == 1 or value.ndim == 2):',
  "            import pandas",
  "            return pandas.DataFrame(value)",
  '        raise Refused("not-frame")',
  "    def numeric(dtype):",
  "        import pandas.api.types as kinds",
  "        return bool(kinds.is_numeric_dtype(dtype) and not kinds.is_bool_dtype(dtype))",
  "    def label(item):",
  "        if type(item) is str:",
  "            return item",
  "        value = cell(item)",
  '        return "" if value is None else value if type(value) is str else str(value)',
  "    def columns(table):",
  "        index = table.index",
  "        found = []",
  "        for n in range(index.nlevels):",
  "            level = index.get_level_values(n)",
  "            name = index.names[n]",
  '            found.append({"field": "i%d" % n, "label": "" if name is None else label(name), "dtype": str(level.dtype), "numeric": numeric(level.dtype)})',
  "        for n in range(table.shape[1]):",
  "            dtype = table.dtypes.iloc[n]",
  '            found.append({"field": "c%d" % n, "label": label(table.columns[n]), "dtype": str(dtype), "numeric": numeric(dtype)})',
  "        return found",
  "    def signature(found):",
  '        described = json.dumps([[column["field"], column["label"], column["dtype"]] for column in found])',
  '        return hashlib.sha256(described.encode("utf-8")).hexdigest()',
  "    def series_of(table, field):",
  '        if type(field) is not str or len(field) < 2 or field[0] not in "ic" or not field[1:].isdigit():',
  '            raise Refused("changed")',
  "        n = int(field[1:])",
  '        if field[0] == "i":',
  "            if n >= table.index.nlevels:",
  '                raise Refused("changed")',
  "            return table.index.get_level_values(n)",
  "        if n >= table.shape[1]:",
  '            raise Refused("changed")',
  "        return table.iloc[:, n]",
  "    def cell(value, depth=0):",
  "        kind = type(value)",
  "        if value is None or kind is bool:",
  "            return value",
  "        if kind is str:",
  `            return value if len(value) <= ${String(MAX_CELL_CHARACTERS)} else value[:${String(MAX_CELL_CHARACTERS)}] + "…"`,
  "        if kind is int:",
  `            return value if -${String(MAX_EXACT_INTEGER)} <= value <= ${String(MAX_EXACT_INTEGER)} else short(value, 100, 0)`,
  "        if kind is float:",
  "            if value != value:",
  "                return None",
  '            return repr(value) if value in (float("inf"), float("-inf")) else value',
  "        if one_of(kind, (datetime.datetime, datetime.date, datetime.time, datetime.timedelta, decimal.Decimal)):",
  "            return str(value)",
  "        module = text(module_of(kind))",
  "        kind_name = text(name_of(kind))",
  '        if module == "numpy" or module.startswith("numpy."):',
  '            if kind_name == "datetime64" or kind_name == "timedelta64":',
  "                return None if value != value else str(value)",
  '            if depth == 0 and kind_name != "ndarray" and hasattr(type(value), "item"):',
  "                try:",
  "                    return cell(value.item(), 1)",
  "                except Exception:",
  "                    pass",
  '        if module == "pandas" or module.startswith("pandas."):',
  '            if kind_name == "NaTType" or kind_name == "NAType":',
  "                return None",
  '            if kind_name in ("Timestamp", "Timedelta", "Period", "Interval"):',
  "                return str(value)",
  "        return short(value, 100, 0)",
  "    def sort_key(value):",
  "        kind = type(value)",
  "        if value is None or kind is bool or kind is int or kind is float or kind is str:",
  "            return value",
  "        if kind is decimal.Decimal:",
  "            try:",
  "                return float(value)",
  "            except Exception:",
  "                pass",
  "        return cell(value)",
  "    def rows(table, request):",
  '        if signature(columns(table)) != request["signature"]:',
  '            raise Refused("changed")',
  '        query = request["query"]',
  "        if type(query) is not str:",
  '            raise Refused("missing")',
  "        if query.strip():",
  "            try:",
  "                table = table.query(query, local_dict={}, global_dict=globals())",
  "            except Exception as error:",
  '                raise Refused("query", failure(error))',
  '        order = request["sort"]',
  "        if order:",
  "            import pandas",
  "            keys = {}",
  "            ascending = []",
  "            for n, item in enumerate(order):",
  '                series = pandas.Series(series_of(table, item["field"]), copy=False).reset_index(drop=True)',
  '                if str(series.dtype) == "category":',
  "                    codes = series.cat.codes",
  "                    series = codes.where(codes >= 0)",
  "                elif series.dtype == object:",
  "                    series = series.map(sort_key)",
  '                keys["k%d" % n] = series',
  '                ascending.append(not item["descending"])',
  "            try:",
  '                positions = pandas.DataFrame(keys).sort_values(by=list(keys), ascending=ascending, kind="stable", na_position="last").index',
  "            except Exception as error:",
  '                raise Refused("sort", failure(error))',
  "            table = table.iloc[positions]",
  `        start = min(count(request["start"], ${String(MAX_EXACT_INTEGER)}), len(table))`,
  `        limit = count(request["limit"], ${String(MAX_PAGE_ROWS)})`,
  "        page = table.iloc[start:start + limit]",
  "        fields = [page.index.get_level_values(n).tolist() for n in range(page.index.nlevels)]",
  "        fields += [page.iloc[:, n].tolist() for n in range(page.shape[1])]",
  "        cells = [[cell(field[row]) for field in fields] for row in range(len(page))]",
  '        return {"kind": "rows", "rows": cells, "count": len(table)}',
  "    try:",
  '        path = request["path"]',
  "        value, trail = resolve(path)",
  '        if request["kind"] == "children":',
  "            result = children(value, trail)",
  "        else:",
  "            table = frame(value)",
  '            if request["kind"] == "frame":',
  "                found = columns(table)",
  '                result = {"kind": "frame", "trail": trail, "type": text(qualname_of(type(value))), "columns": found, "rowCount": len(table), "signature": signature(found)}',
  "            else:",
  "                result = rows(table, request)",
  "    except Refused as refused:",
  '        result = {"kind": "error", "reason": refused.args[0]}',
  "        if len(refused.args) > 1:",
  '            result["detail"] = refused.args[1]',
  '    result["format"] = 1',
  '    result["id"] = request["id"]',
  `    with open(os.path.join(os.path.dirname(request_path), "${INSPECT_RESULT_FILE_NAME}"), "w", encoding="ascii") as handle:`,
  "        json.dump(result, handle, ensure_ascii=True, allow_nan=False)",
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
 * inspection never changes what the next run reads.
 */
export const INSPECT_STEP: readonly string[] = [
  `%let ${USER_SYSCC_NAME}=&syscc;`,
  `%let ${REQUEST_PATH_NAME}=%sysfunc(pathname(${INSPECT_REQUEST_FILEREF_NAME}));`,
  "%let syscc=0;",
  `proc python infile=${INSPECT_FILEREF_NAME};`,
  "run;",
  `%let ${INSPECT_SYSCC_NAME}=&syscc;`,
  `%let syscc=&${USER_SYSCC_NAME};`,
];

/** The request file's bytes: `request` plus the `id` the answer must echo. */
export function encodeInspectRequest(
  request: InspectRequest,
  id: string,
): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ ...request, id }));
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
    case "error":
      return toFailure(parsed);
    default:
      return undefined;
  }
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
  const { trail, type, columns, rowCount, signature } = parsed;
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
  return { kind: "frame", trail, type, columns: checked, rowCount, signature };
}

function toRows(parsed: Record<string, unknown>): InspectResult | undefined {
  const { rows, count } = parsed;
  if (!isCount(count) || !Array.isArray(rows)) return undefined;
  for (const row of rows as readonly unknown[]) {
    if (!Array.isArray(row)) return undefined;
    if (!(row as readonly unknown[]).every(isCell)) return undefined;
  }
  return {
    kind: "rows",
    rows: rows as readonly (readonly unknown[])[],
    count,
  };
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

function isCell(value: unknown): boolean {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
