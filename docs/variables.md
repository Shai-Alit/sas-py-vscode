<!-- Copyright © 2026, Sean Ford and the Python on Viya contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# The Variables view

The **Variables** view, in the **Python on Viya** sidebar, lists the Python
variables your last run left in the interpreter on SAS Viya: each one's
name, type, size and a short value. It refreshes by itself every time you
run code. There is nothing to click.

## Which variables it shows

The view follows the editor you are working in:

- With a **Python file** open, it shows what **Run File** or **Run
  Selection** left. Run File starts a fresh interpreter every time, so this
  is the state at the end of that run.
- With a **notebook** open, it shows that notebook's variables. A notebook
  keeps its variables from cell to cell, so the list grows as you run
  cells, the same as in Jupyter.

The view's title says which one you are looking at: **Run File**, or the
notebook's file name. Clicking into anything else, such as the Output panel
or a settings page, leaves the view as it was.

## What each row shows

| Kind of value | What you see |
| --- | --- |
| A number, `True`/`False`, `None` | its type and value: `int  41` |
| A string | its type and the start of the text |
| A list, tuple, dict or set | its type, `len`, and its first items |
| A NumPy array | `ndarray[float64]`, its shape and its size in memory |
| A pandas DataFrame or Series | its shape and its size in memory |
| Anything else | its type only |

Hover over a row for the full type, including the module it comes from.

Values are only shown for Python's own built-in types. The view never asks
one of your own objects to describe itself (it never calls `__repr__` or
`__len__` on it), because doing that could be slow or could change
something. A DataFrame shows its shape and size, never its contents.

## What it leaves out

- Modules you imported, and the names SAS sets up in every interpreter:
  `SAS`, `sas2py` and `sys`. A `sys` you import yourself is hidden too,
  because it is the same object.
- Names that start and end with two underscores, such as `__name__`.
- Past about 300 variables, the rest. The list has a size limit, and the
  view says how many it left out. Names are listed alphabetically, so the
  ones left out are the last. A single variable too large to fit (a very
  long name, say) is left out on its own, and the names after it are still
  listed.

## While a run is going

The view keeps showing the previous run's variables, with a note saying it
is running. When the run ends, the list is replaced.

If a run ends without the list being read (it was cancelled, it failed
before it finished, or reading the list failed), the view keeps the earlier
list and says it is from an earlier run, or says the list could not be read
if there was no earlier one.

**Python on Viya: Reset Python State** empties the interpreter, so the view
empties Run File's list too. Signing out, or choosing another profile,
empties every list, since the next run will be on another session. Reading the list never changes
whether your run succeeded. A failure to read it is written to the **Python
on Viya** log (**Python on Viya: Show Log**).

## What it costs

Listing the variables takes a few milliseconds inside Python at the end of
each run, and two small requests to SAS Viya once the run ends.
