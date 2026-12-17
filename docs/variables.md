<!-- Copyright © 2026, Sean Ford and the Python on Viya contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# The Variables view

The **Variables** view, in the **Python on Viya** sidebar, lists the Python
variables your last run left in the interpreter on SAS Viya: each one's
name, type, size and a short value. It refreshes by itself every time you
run code. Click a column's heading to sort by it, and double-click a list,
dict or DataFrame to look inside it (see [Opening a variable](#opening-a-variable)).
Type in the box above the table to find a variable by name, and
right-click a row to copy it (see [Finding and copying](#finding-and-copying)).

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
| A pandas DataFrame or Series, or a `swat` `SASDataFrame` | its shape and its size in memory |
| Anything else | its type only |

Hover over a row for the full type, including the module it comes from.
A row you can open says so when you hover over it.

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

## Finding and copying

- **Filter by name.** Type part of a name in the box above the table. Only
  names containing it are listed, whatever their case, and the count of
  those shown appears beside the box, such as *3 of 41*. A container's tab
  has the same box.
- **Hide what you don't need.** In the sidebar, **Hide \_private names**
  hides names starting with `_`, and **Hide functions and classes** hides
  the functions and classes you defined or imported by name. Your choices
  are kept, for every workspace, until you change them.
- **Right-click a row** for **Copy Name** and **Copy Value**. Copy Value
  copies the short value the row shows, so it is only offered on a row
  that shows one. On a DataFrame or Series, **Show Column Summary** opens
  one row per column in the data viewer: its dtype, how many values are
  present and missing, and, where it applies, the minimum, maximum, mean,
  standard deviation, number of distinct values and the most frequent one.
  A column of other objects gets its counts only, since anything more
  would call your own code.

## Opening a variable

Double-click a row, or select it and press Enter:

- **A list, tuple, dict, set or frozenset** opens in an editor tab, as the
  same kind of table: one row for each item, named by its key (a dict) or
  its position (`[0]`, `[1]`, …). Double-click an item that is itself a
  list or dict to go a level deeper in the same tab. The line above the
  table shows where you are, such as `settings › 'nested' › 'deep'`;
  click a part of it to go back up. A tab lists the first 1,000 items and
  says how many it left out.
- **A pandas DataFrame or Series, a `swat` `SASDataFrame` (what a CAS
  action answers with), or a one- or two-dimensional NumPy array**, opens
  in the data viewer, the same one SAS tables open in. Its
  index comes first, then its columns, each headed with its name and dtype.
  Rows arrive a page at a time as you scroll. Click a heading to sort, done
  by pandas on SAS Viya. The filter box takes a pandas
  [`DataFrame.query()`](https://pandas.pydata.org/docs/reference/api/pandas.DataFrame.query.html)
  expression, such as `age > 30 and name != "Bo"`, or `age > @limit` to
  use one of your variables; press Enter to apply it.
  A DataFrame inside a dict or list opens the same way from its tab.

Other values, and arrays with three or more dimensions, do not open.

Opening a variable reads it from the same session your code ran in, so it
sees exactly what the run left. It never copies your data into a SAS
table.

Small values come back with the run itself: a list, dict, tuple or set
of modest size, and the first 100 rows of a small DataFrame. These open
at once. Anything else is read by a small job when you open it, which
takes about a second, and a DataFrame opens with its first 200 rows in
that one job. Whatever has been opened is remembered until the next run
in the same session, so going back up a level, reopening a tab or
repeating a sort or filter is immediate. All notebooks on one profile
share a session, so a run in any of them counts.

Opening never calls your own objects' methods, the same as the list. An
item that is one of your objects is shown by its type name, such as
`<Loud>`. A column that mixes kinds of value pandas cannot order, such as
numbers and text, cannot be sorted, and the viewer says so. A categorical
column sorts by its categories' order, as pandas does. The one
exception is the filter: pandas evaluates the expression you type, so it
can call code you wrote.

A cell shows a number, text, `True`/`False` or a date as itself. A missing
value (`NaN`, `None`, `NaT`) is empty. Infinity reads `inf`. A whole number
too large for the viewer to hold exactly is shown as text. Text is cut at
1,000 characters.

### When the variables change

After another run, an open tab shows a **Refresh** button rather than
reloading by itself, so it never delays your next run. Until you press it,
double-clicking in that tab opens nothing, because what is on screen may
no longer match. If the variable is gone, or has become something else,
the tab says so.

An open data viewer does not refresh itself either. The rows it has
already shown stay as they were, but rows it reads as you scroll or sort
come from the new run's values. Close it and open the variable again to
see the new values throughout. If the DataFrame has gained or lost
columns, the viewer says so and asks you to do that.

Signing out, or choosing another profile, ends the session that held the
variables, and any tab or viewer still open says so.

## While a run is going

The view keeps showing the previous run's variables, with a note saying it
is running. When the run ends, the list is replaced.

A variable cannot be opened while a run is going, because a session runs
one thing at a time: double-clicking one says so, and you can open it once
the run ends. The other way round, a run started in the second or two while
a variable is opening is refused with the usual message that a run is
already in progress; run it again a moment later.

Two openings at once on the same session meet the same refusal. A second
viewer asking for rows, or a second double-click while a page is still
loading, says a run is in progress though none is. Wait a moment and try
again.

If a run ends without the list being read (it was cancelled, it failed
before it finished, or reading the list failed), the view keeps the earlier
list and says it is from an earlier run, or says the list could not be read
if there was no earlier one. Reading the list never changes whether your
run succeeded. A failure to read it is written to the **Python on Viya**
log (**Python on Viya: Show Log**).

**Python on Viya: Reset Python State** empties the interpreter, so the view
empties Run File's list too. Signing out, or choosing another profile,
empties every list, since the next run will be on another session.

## What it costs

Listing the variables, and sending back the small values described
above, takes a few milliseconds inside Python at the end of each run (about
50 ms on the values), and one request to SAS Viya once the run ends.
Opening anything that did not come back with the run is a job of its own,
about a second, plus the sort on a large DataFrame (a few tenths of a
second on a million rows). An answer too large for SAS macro variables
(over about 600 KB, such as a page of very wide rows) is read as a file,
which adds about a second.
