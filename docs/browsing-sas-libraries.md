# Browsing SAS libraries

Once you have [connected](connecting.md), the **Python on Viya** activity-bar
icon also shows a **SAS Libraries** view — the libraries visible to your
compute session, and every table in them. It reads live off the session
itself, so it always shows what your Python code could reach with
[`SAS.sd2df`](data-access.md#reading-a-table) right now, not a separate catalog.

## What the tree shows

Expanding **SAS Libraries** lists every libref your session can see —
`WORK`, `SASHELP`, and any site-registered library, including one connected to
an external database through SAS/ACCESS. `WORK` is always there and is always
writable; most others are set up read-only by whoever administers your
deployment. Expanding a library lists its tables, loaded on demand the same
way [SAS Content](browsing-sas-content.md) loads folders.

The view will not start a session on its own. If you have not connected yet,
it shows an explicit **Connect** prompt rather than quietly starting one —
opening a SAS process is a real cost, and it should only happen because you
asked, whether by pressing that prompt or by running a Python file.

## Which session it shows

Run File and your notebooks run in separate sessions, and each has its own
`WORK` and its own librefs. The view shows the session of the editor in
front: a notebook's session while a notebook is active, Run File's
otherwise. The view's title says which, *Run File* or the notebook's name.
Every notebook on a profile shares one session, so they all show the same
libraries. Any Jupyter notebook in front counts, even one you run with
another kernel.

A notebook's session starts with its first cell. Until then the view says
so: run a cell, then refresh.

## Opening a table

Click a table (or right-click it and choose **Open Table**) to open it in a
scrollable grid — one tab per table, reused if you open the same one twice.
Rows page in as you scroll; the whole table is never pulled into memory at
once, no matter its size. Numeric columns are right-aligned, matching their
underlying SAS type; everything else is left-aligned.

**Open Table**, **Table Properties**, and **Export to CSV** (below) only ever
appear on a table in the tree — right-click, or the icons on the row itself.
None of the three is in the Command Palette, because none of them means
anything without a specific table already selected.

## Sorting and filtering

Click a column header to sort by it. Type a SAS `WHERE`-clause expression into
the filter box above the grid and press Enter to apply it — for example
`Age > 12`. Sort and filter combine, and either can be cleared independently.

Both are applied on the server, against a temporary view Viya builds for the
combination currently in effect — not a client-side re-sort of whatever rows
happen to already be on screen. One consequence worth knowing: the grid can
normally show a total row count, but once a sort or a filter is active, Viya
does not return one for that read. The grid keeps paging correctly regardless;
it just cannot tell you the total until you clear back to the unsorted,
unfiltered view.

## Table Properties

Right-click a table and choose **Table Properties** for a static, read-only
panel with two tabs: one with its size, engine, encoding, and timestamp
details, the other with its full column list (type, length, format, informat,
label). Nothing here is editable — it is the same information SAS Studio's own
table properties view shows, laid out for a quick check before you write a
query against something you have not looked at yet.

## Export to CSV

Right-click a table and choose **Export to CSV** for a save dialog, then a
cancellable progress notification that shows the rows exported so far and a
percentage, when Viya reports the table's row count. Rows stream straight from Viya to the file
you chose as they arrive — there is no size limit tied to what the grid, or
memory, can hold, unlike opening the table itself.

**Large tables ask first.** Exporting downloads every row over your
connection, 500 rows at a time — a 250,000-row, 20-column table is roughly
76 MB as CSV and takes a few minutes. When the estimated file size passes
100 MB, the same threshold as a CAS table, you are shown the row count and
estimated size and asked to confirm before anything is written. Declining
does nothing. If a table is so wide that one page is larger than this
extension reads at once (1 MB), the export stops with a message saying so
rather than one about your connection.

The export writes to a temporary file next to your chosen destination and only
replaces it once every row has been written successfully. If you cancel, if
the export fails partway, or if there is not enough free disk space to finish
(checked before anything is written, from a quick sample of the table), your
destination file — if one already existed at that path — is left exactly as it
was. Nothing partial is ever left in its place.

**The file is written as Viya returns it, unless you turn on the
formula-injection guard.** By default, a character column's text value that
begins with `=`, `+`, `-`, `@`, a tab, a carriage return or a line feed is not
altered, so a spreadsheet application that opens the file can treat it as a
formula. Turn on
`pythonOnViya.csvExport.guardFormulaInjection` to have such a cell prefixed
with a leading `'` instead, which every mainstream spreadsheet program reads
as "do not evaluate the rest of this cell as a formula." That is the
guarantee the guard makes; it is not a guarantee that the cell looks
identical once opened — OWASP's own write-up on this notes the leading `'`
can remain visible in Excel after the file is saved and reopened. The guard
only ever touches a character column; a numeric column's own leading `-` (a
negative value) is left exactly as it is, since a spreadsheet never treats a
cell that reads as a plain number as a formula. Off by default so that
turning it on is a deliberate choice to change what reaches the file relative
to what Viya returned, the same reasoning behind every other CSV-export
default here; for a SAS library table specifically, it also costs one extra
request per export, to read the column types the guard needs. With the guard
off, open an export of a table you do not trust in a text editor or
`pandas.read_csv`, not directly in a spreadsheet.

## Refreshing

The view refreshes itself when a run finishes in the session it shows, one
you did not cancel: a libref your code assigned, or a table it wrote to `WORK`, appears without
your doing anything. Libraries you have expanded stay
expanded. While the view is hidden it waits, and refreshes when you show it.
It also refreshes when you connect, disconnect, or switch connection profile.

It does not poll, so a change made by something else, another session or a
job, shows when you refresh: use the refresh button on the view's title bar,
or **Python on Viya: Refresh SAS Libraries** from the Command Palette. That
also re-reads each library's details, which a refresh after a run reuses.

## When it does not work

**The view shows "Connect to SAS Viya to browse libraries…" and nothing
else.** Expected once you are signed in but not connected — press the prompt,
or run **Python on Viya: Connect to SAS Viya**. See [Connecting to
Viya](connecting.md).

**Browsing is refused while something else is running.** The session runs one
thing at a time, the same rule [Running Python](running-python.md#one-run-at-a-time)
documents for a run, a reset, or an environment probe. Opening a table, or
refreshing the tree, while a run is in flight is refused with a message rather
than left to hang silently. Wait for the run to finish, or cancel it.

**A panel gets stuck on "Loading…" and never shows an error.** If a table
becomes unreachable at the exact moment you open it — renamed, dropped, or a
permission changed right then — the data viewer and Table Properties panels
can be left showing their loading state indefinitely rather than a failure
message. This is a known, documented gap, not something wrong with your table:
close the tab, refresh SAS Libraries, and try again.

## Where the details are

- [Browsing CAS](browsing-cas.md) — the equivalent tree for CAS servers,
  caslibs and tables, which needs no compute session the way this view does.
- [Python and SAS libraries](data-access.md) — reading and writing this same
  library data from your own Python code with `SAS.sd2df` / `SAS.df2sd`, and
  dragging a table from this tree straight into an editor as code.
- [ADR-0027](adr/0027-library-adapter-shape.md) — why the tree borrows the
  active profile's session rather than owning a connection of its own.
- [ADR-0028](adr/0028-data-viewer-is-react-and-ag-grid.md) — why the data
  viewer is a React and ag-grid webview rather than a hand-rolled table.
- [ADR-0029](adr/0029-sort-view-lifecycle.md) — the server-side view a sort or
  filter creates, and why it is reused across pagination instead of rebuilt
  per page.
