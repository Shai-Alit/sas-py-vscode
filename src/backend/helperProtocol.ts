// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * What the Variables view's two helpers share (14c-iii): the Python that
 * describes and opens a value, and how a helper's answer travels back.
 *
 * **This module must never import `vscode`.** `./variablesSnapshot.ts` (the
 * snapshot helper, run at the end of every run) and `./variableInspect.ts`
 * (the inspect helper, run for each double-click) build their helpers from
 * the sources here, so a row reads the same in the sidebar, in a
 * container's tab and in a value the run sent back.
 *
 * ## How an answer travels
 *
 * A helper leaves its answer, ASCII JSON, in macro variables: the text cut
 * into chunks of at most {@link ANSWER_CHUNK_BYTES} named `<prefix>0`,
 * `<prefix>1`, …, and their count in `<prefix>N`. The backend reads every
 * variable under the prefix in one request (`readVariables`, Finding
 * 14.17) and joins the chunks with {@link answerText}. A chunk is held well
 * under the macro variable's 65,534-byte limit, past which `SAS.symput`
 * sets `SYSCC` to 1012 (Finding 14.11). A cut never falls beside a space,
 * so nothing depends on whether a value's edge blanks survive the trip.
 * The step that runs the helper clears every chunk first, so a helper that
 * fails leaves no earlier answer behind.
 *
 * An answer too large for its chunks is the caller's to handle: the inspect
 * helper writes it to a file instead and sets `<prefix>N` to
 * {@link FILE_ANSWER_MARK}; the snapshot helper leaves out values that do
 * not fit its budget.
 */

import { type VariableEntry } from "./backend";

/** The bytes in one chunk of an answer. */
export const ANSWER_CHUNK_BYTES = 60_000;

/** What `<prefix>N` holds when the answer went to a file instead. */
export const FILE_ANSWER_MARK = "F";

/** The most children one listing returns. The rest are counted. */
export const MAX_CHILDREN = 1_000;

/** The most rows one page returns, whatever the request asks. */
export const MAX_PAGE_ROWS = 1_000;

/** The most columns one summary describes. The rest are counted. */
export const MAX_SUMMARY_COLUMNS = 1_000;

/** The characters a text cell is cut to. */
const MAX_CELL_CHARACTERS = 1_000;

/** The largest integer a JSON number carries exactly into JavaScript. A
 * larger one is sent as text. */
const MAX_EXACT_INTEGER = Number.MAX_SAFE_INTEGER;

/** The room a shown value is cut to, in characters. A soft limit: `repr()`
 * escapes, and a dict's key and value are each given the room left, so a
 * value can run a few times longer. Only the snapshot's byte cap bounds the
 * whole. */
const MAX_VALUE_CHARACTERS = 100;

/**
 * The describing definitions, indented to sit inside a function: the
 * descriptor readers, `short` and `describe`. `describe(name, value)` gives
 * one entry of {@link VariableEntry}'s shape: the snapshot lists globals with
 * it, and {@link VALUE_SOURCE}'s `children` a container's children.
 *
 * `short` renders a bounded `repr` of a built-in value: an `int` longer than
 * 128 bits is not rendered (Python 3.12 refuses `repr` past 4,300 digits),
 * and a container stops at the room left, or at two levels deep. Anything
 * that is not a built-in is shown as `<TypeName>`.
 *
 * `sas_frame` matches `swat`'s `SASDataFrame`, the frame a CAS action
 * answers with (Finding 14.23): a `pandas.DataFrame` subclass, so not
 * matched by the pandas names. It is used only through `held_frame`, the
 * plain `pandas.DataFrame` that shares its data, so none of its own
 * overrides runs. `held_frame` first checks, by identity in the type's own
 * `__mro__`, that it really is a `pandas.DataFrame`: a class that only
 * borrows the name is refused as `not-frame` rather than handed to pandas,
 * which would iterate it. `held_frame` raises `Refused`, defined in
 * {@link VALUE_SOURCE}, which every user of this source also includes.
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
  "    def sas_frame(module, kind_name):",
  '        return module == "swat.dataframe" and kind_name == "SASDataFrame"',
  "    def held_frame(value):",
  "        import pandas",
  "        if not one_of(pandas.DataFrame, mro_of(type(value))):",
  '            raise Refused("not-frame")',
  "        return pandas.DataFrame(value, copy=False)",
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
  "            elif sas_frame(module, kind_name):",
  "                held = held_frame(value)",
  '                extra["shape"] = [int(n) for n in held.shape]',
  '                extra["bytes"] = int(held.memory_usage(index=True, deep=False).sum())',
  "            if kind is int or one_of(kind, plain) or one_of(kind, sized):",
  `                extra["value"] = short(value, ${String(MAX_VALUE_CHARACTERS)}, 0)`,
  "            entry.update(extra)",
  "        except Exception:",
  "            pass",
  "        return entry",
];

/**
 * The definitions that open a value, indented to sit inside a function
 * after {@link DESCRIBE_SOURCE}, which they use. The function imports
 * `datetime`, `decimal`, `hashlib` and `json` first.
 *
 * `resolve` walks a path through exact built-in containers only.
 * `children` lists one. `frame` turns a DataFrame, a Series, a `swat`
 * `SASDataFrame` or a 1-D or 2-D `ndarray` into a DataFrame; an `ndarray`
 * needs pandas, imported then and not before. `frame_answer` describes
 * one, with its first rows if asked; a caller that has already built the
 * frame passes it as `table`. `rows` filters, sorts and pages one;
 * `summary` describes each of
 * its columns. `cell` reduces one value to a JSON scalar, and a column's
 * label to text. `sort_key` is what an object column sorts by; a
 * categorical sorts by its categories' order, as pandas does. A page that
 * starts past the end is empty.
 *
 * **Nothing here calls user code** (14c's rules, `./variablesSnapshot.ts`):
 * types by identity, names through `type`'s own descriptors, children only
 * of built-in containers matched exactly, and an object column's cells,
 * sort keys and nulls worked out from built-in values, pandas' and NumPy's
 * own scalars and the standard library's dates and decimals, anything else
 * being `<TypeName>`. `summary` asks pandas for statistics only of
 * numeric, Boolean, datetime and string columns, whose values pandas holds
 * itself; a categorical is counted by its integer codes, so its categories
 * (which may be user objects) are never hashed or compared, only the most
 * frequent one looked up by position; an object column gets its counts
 * alone. The one
 * exception is `rows`' filter: `DataFrame.query()` runs the expression the
 * user typed.
 */
export const VALUE_SOURCE: readonly string[] = [
  "    class Refused(Exception):",
  "        pass",
  "    def failure(error):",
  "        try:",
  '            return (text(name_of(type(error))) + ": " + str(error))[:500]',
  "        except Exception:",
  "            return text(name_of(type(error)))",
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
  "        if sas_frame(module, kind_name):",
  "            return held_frame(value)",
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
  "        dtypes = table.dtypes",
  "        for n in range(table.shape[1]):",
  "            dtype = dtypes.iloc[n]",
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
  "    def is_null(value):",
  "        kind = type(value)",
  "        if value is None:",
  "            return True",
  "        if kind is float:",
  "            return value != value",
  "        module = text(module_of(kind))",
  "        kind_name = text(name_of(kind))",
  '        if module == "numpy" or module.startswith("numpy."):',
  '            if kind_name.startswith("float") or kind_name == "datetime64" or kind_name == "timedelta64":',
  "                return bool(value != value)",
  "            return False",
  '        if module == "pandas" or module.startswith("pandas."):',
  '            return kind_name == "NaTType" or kind_name == "NAType"',
  "        return False",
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
  "    def page(table, start, limit):",
  "        part = table.iloc[start:start + limit]",
  "        fields = [part.index.get_level_values(n).tolist() for n in range(part.index.nlevels)]",
  "        fields += [part.iloc[:, n].tolist() for n in range(part.shape[1])]",
  "        return [[cell(field[row]) for field in fields] for row in range(len(part))]",
  "    def frame_answer(value, trail, first, table=None):",
  "        if table is None:",
  "            table = frame(value)",
  "        found = columns(table)",
  '        result = {"kind": "frame", "trail": trail, "type": text(qualname_of(type(value))), "columns": found, "rowCount": len(table), "signature": signature(found)}',
  "        if first:",
  '            result["firstRows"] = page(table, 0, first)',
  "        return result",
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
  '        return {"kind": "rows", "rows": page(table, start, limit), "count": len(table)}',
  "    def summary(value, trail):",
  "        table = frame(value)",
  "        import pandas.api.types as kinds",
  "        found = []",
  `        for n in range(min(table.shape[1], ${String(MAX_SUMMARY_COLUMNS)})):`,
  "            series = table.iloc[:, n]",
  "            dtype = series.dtype",
  '            entry = {"field": "c%d" % n, "label": label(table.columns[n]), "dtype": str(dtype)}',
  "            try:",
  "                if dtype == object:",
  "                    nulls = 0",
  "                    for item in series.tolist():",
  "                        if is_null(item):",
  "                            nulls += 1",
  "                else:",
  "                    nulls = int(series.isna().sum())",
  '                entry["count"] = len(series) - nulls',
  '                entry["nulls"] = nulls',
  "                if dtype == object:",
  "                    pass",
  '                elif str(dtype) == "category":',
  "                    codes = series.cat.codes",
  "                    counts = codes[codes >= 0].value_counts()",
  '                    entry["unique"] = int(len(counts))',
  "                    if len(counts):",
  '                        entry["top"] = cell(series.cat.categories[int(counts.index[0])])',
  "                elif numeric(dtype):",
  '                    entry["min"] = cell(series.min())',
  '                    entry["max"] = cell(series.max())',
  '                    entry["mean"] = cell(series.mean())',
  '                    entry["std"] = cell(series.std())',
  "                elif kinds.is_bool_dtype(dtype) or kinds.is_string_dtype(dtype):",
  "                    counts = series.value_counts(dropna=True)",
  '                    entry["unique"] = int(len(counts))',
  "                    if len(counts):",
  '                        entry["top"] = cell(counts.index[0])',
  "                elif kinds.is_datetime64_any_dtype(dtype) or kinds.is_timedelta64_dtype(dtype):",
  '                    entry["min"] = cell(series.min())',
  '                    entry["max"] = cell(series.max())',
  "            except Exception as error:",
  '                entry["error"] = failure(error)',
  "            found.append(entry)",
  `        omitted = max(0, table.shape[1] - ${String(MAX_SUMMARY_COLUMNS)})`,
  '        return {"kind": "summary", "trail": trail, "type": text(qualname_of(type(value))), "rowCount": len(table), "columns": found, "omitted": omitted}',
];

/**
 * `send(prefix, text, slots)`, indented to sit inside a function: leaves
 * `text` (ASCII) in chunks under `prefix`, as this module's header
 * describes, and answers `True`; or answers `False` and leaves nothing if it
 * needs more than `slots` chunks. A cut moves back past any space beside
 * it.
 */
export const SEND_SOURCE: readonly string[] = [
  "    def send(prefix, text, slots):",
  "        chunks = []",
  "        start = 0",
  "        while start < len(text):",
  `            cut = min(start + ${String(ANSWER_CHUNK_BYTES)}, len(text))`,
  '            while cut < len(text) and cut > start + 1 and (text[cut - 1] == " " or text[cut] == " "):',
  "                cut -= 1",
  "            chunks.append(text[start:cut])",
  "            start = cut",
  "            if len(chunks) > slots:",
  "                return False",
  "        for n, chunk in enumerate(chunks):",
  "            SAS.symput(prefix + str(n), chunk)",
  '        SAS.symput(prefix + "N", str(len(chunks)))',
  "        return True",
];

/** What a helper left under one prefix, read back by {@link answerText}. */
export type AnswerText =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "file" }
  | { readonly kind: "none" };

/**
 * Joins the chunks a helper's `send` left under `prefix`, from every
 * variable read under it. `none` when the count is absent, not a whole
 * number from 1 to `slots`, or a chunk it names is missing: the helper did
 * not finish, and what is there is not an answer.
 */
export function answerText(
  values: ReadonlyMap<string, string>,
  prefix: string,
  slots: number,
): AnswerText {
  const count = values.get(`${prefix}N`)?.trim();
  if (count === FILE_ANSWER_MARK) return { kind: "file" };
  if (count === undefined || !/^\d+$/.test(count)) return { kind: "none" };
  const chunks = Number(count);
  if (chunks < 1 || chunks > slots) return { kind: "none" };
  const parts: string[] = [];
  for (let n = 0; n < chunks; n += 1) {
    const part = values.get(`${prefix}${String(n)}`);
    if (part === undefined || part === "") return { kind: "none" };
    parts.push(part);
  }
  return { kind: "text", text: parts.join("") };
}

/** One entry as `describe` writes it, checked field by field, or
 * `undefined` if any field is not what it should be. */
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

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
