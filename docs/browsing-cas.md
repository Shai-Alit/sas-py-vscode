# Browsing CAS

Once you have [signed in](signing-in.md), the **Python on Viya** activity-bar
icon also shows a **CAS** view — the CAS servers, caslibs and tables your
account can see. Unlike [SAS Libraries](browsing-sas-libraries.md), this view
needs no compute session: it reads CAS directly with your Viya sign-in token,
so it works whether or not you have connected, and shows something the moment
you are signed in.

## What the tree shows

Expanding **CAS** lists every CAS server your account can see; expanding a
server lists its **global** caslibs, and expanding a caslib lists its tables.
Session-scoped, personal caslibs (the kind named after you) are not shown yet
— only global ones are, today.

A table's icon tells you whether CAS has it loaded into memory: a cloud for
data at rest, a table icon once it is loaded. Expanding a table to see its
columns **loads it if it was not already loaded** — CAS has no way to answer
"what columns does this have" without doing so, so this is a deliberate side
effect of expanding the node, not an accident. The icon flips from cloud to
table as the columns appear, so you can see that the load happened without
refreshing anything.

If more than one CAS server exists on your deployment, the tree lists all of
them; most deployments have exactly one.

## Opening a table

Click a table, or right-click it and choose **Open Table**, to open it in the
same scrollable grid [SAS Libraries](browsing-sas-libraries.md#opening-a-table)
uses. Sorting and filtering work the same way from where you sit — click a
column header to sort, type a `WHERE`-clause expression and press Enter to
filter — though the two are simpler underneath for CAS: there is no
server-side view to create or discard, so a sort or filter is just part of
every request rather than something built once and reused.

## Table properties

Right-click a table and choose **Table Properties** for a read-only summary in
a new editor tab: which caslib and server it lives on, its row and column
counts, the size of the file it loads from, who created it and when it was created, last modified and last
accessed, its encoding, and a **Columns** tab listing every column's name,
type, length and label. Fields CAS does not report (there is no "engine" or
format/informat column here, unlike a SAS library table) are simply left out.

**Source File Size is the file on disk, not the table in memory.** For a
caslib backed by files, it is the size of the file the table loads from, such
as a `.sashdat` file. The size in memory can differ a good deal either way. A
table with no file behind it, such as one created in memory, shows no size.
What a database caslib, such as a Snowflake one, shows here has not been
checked.

As with opening a table, choosing this on a table that is not loaded yet loads
it into CAS memory first — CAS lists a table's columns only once it is loaded,
and reports its row count as `0` until then.

## Exporting a table to CSV

Right-click a table and choose **Export to CSV**, then pick where to save the
file. The export reads the table a page at a time and writes it to a temporary
file next to your chosen destination, moving it into place only once every row
has arrived, so cancelling — or a failure part-way — never leaves a
half-written file where a good one was. It shows a cancellable progress
notification while it runs, with the rows exported so far and a percentage
(for example, `12,000 of 555,856 rows`).

Two things differ from what CAS itself would hand back, both deliberately:
numeric values are written without CAS's leading-space padding, and a missing
numeric value is written as an empty field rather than CAS's `.`, so the file
opens as numbers in a spreadsheet or `pandas.read_csv`. Text columns are
written exactly as stored, spaces included. That includes a text value that
begins with `=`, `+`, `-`, `@`, a tab, a carriage return or a line feed,
which a spreadsheet application that opens the file can treat as a formula — turn on
`pythonOnViya.csvExport.guardFormulaInjection` to have such a cell prefixed
with a leading `'` instead (never applied to a numeric column, so a negative
value is unaffected), or open an export of a table you do not trust in a text
editor or `pandas.read_csv`, not directly in a spreadsheet.

**Large tables ask first.** Exporting downloads every row over your
connection, one page at a time, and a big table can take a long time — a table
of about half a million rows and 76 columns is roughly 500 MB as CSV. When the
estimated file size passes 100 MB, you are shown the row count and estimated
size and asked to confirm before anything is written. Declining does nothing.
The extension also checks the destination drive has room for the estimated
size and refuses to start if it will not fit.

## Refreshing

The view refreshes itself when a run finishes, one you did not cancel, so
a global table your Python code promoted or dropped shows without your doing
anything. A table loaded into your own CAS session and not promoted is not
listed here at all. While the
view is hidden it waits, and refreshes when you show it. It also refreshes on
sign-in, sign-out, and switching connection profile.

It does not poll, so a change made by something else shows when you refresh:
use **Python on Viya: Refresh CAS**, or the refresh button on the view's title
bar.

## Connecting to CAS from your own Python code

Browsing CAS and running Python against CAS are two different things. If your
code needs its own `swat.CAS()` connection — for example to run a CAS action —
see [Connecting to CAS from Python](cas-python-connection.md), which needs an
active compute session the same way any run does.

## When it does not work

- **"Add a SAS Viya connection profile to browse CAS."** No profile is
  configured yet. See [Connection profiles](connection-profiles.md).
- **"Sign in to SAS Viya to browse CAS."** You have a profile but no active
  sign-in. Run **Python on Viya: Sign In** — you do not need to connect first,
  just sign in.
- **Your own CASUSER library is not in the tree.** Expected today — only
  global caslibs are shown; a session-scoped caslib is a known gap for a later
  release.
- **An export or the data viewer stops with "SAS Viya's answer was larger
  than this extension reads at once (limit 1 MB)".** A page of a very wide
  table exceeded the 1 MiB response-size cap this extension enforces. The
  connection is fine. Nothing is written to your destination; export a
  narrower table or view instead.
- **A filter is refused with CAS's own error message.** CAS rejected the
  `WHERE`-clause syntax itself; the message is CAS's own wording, not this
  extension's.

## Where the details are

- [Python and SAS libraries](data-access.md) and [Connecting to CAS from
  Python](cas-python-connection.md) — the Python-side counterparts to this
  tree.
- [ADR-0033](adr/0033-cas-adapter-shape.md) — why browsing CAS needs no
  compute session, unlike SAS Libraries.
- [ADR-0034](adr/0034-table-source-abstraction.md) — why a CAS table opens in
  the same panel a SAS Libraries table does, and why its sort/filter is
  simpler underneath.
- Probe findings 8.1–8.15 in
  [`docs/phases/phase-8.md`](https://github.com/Shai-Alit/sas-py-vscode/blob/main/docs/phases/phase-8.md)
  — the live CAS wire shapes this is built from, including the JIT-load
  behaviour.
