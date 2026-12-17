# Python and SAS libraries

Your Python code, running on the same Viya session the **SAS Libraries** view
browses, can read and write that session's own SAS library data directly — no
local database driver, and no second credential to manage. This page is about
that Python-side bridge; for the tree itself — opening a table in a grid,
sorting, filtering, table properties, exporting to CSV — see [Browsing SAS
libraries](browsing-sas-libraries.md).

This works for
`WORK`, `SASHELP`, and any site-registered library, including one connected to
an external database through SAS/ACCESS (MySQL, Oracle, and so on): from
Python's point of view they are all just a libref.

This is not a feature this extension implements — it is `PROC PYTHON`'s own
`SAS` bridge object, available in every Python cell this extension runs.

## Reading a table

```python
df = SAS.sd2df("sashelp.class")
```

`SAS.sd2df` reads a SAS table (or view) straight into a pandas `DataFrame`.
It reads the whole table into memory — for a large table, filter it down on
the SAS side first (below) rather than reading everything and filtering in
pandas afterward.

## Writing a table

```python
SAS.df2sd(df, "work.results")
```

`SAS.df2sd` writes a `DataFrame` back to a SAS library as a table — `work` for
a session-scoped result, or a writable site-registered library to persist it.

## Filtering before you read: `PROC SQL` pass-through

For a large table, or one behind a SAS/ACCESS engine, push the filter to the
engine instead of pulling the whole table into Python first:

```python
SAS.submit("""
proc sql;
  create view work.recent_orders as
    select * from mydb.orders
    where order_date >= '01JAN2026'd;
quit;
""")
orders_df = SAS.sd2df("work.recent_orders")
```

`SAS.submit` runs arbitrary SAS code — including `PROC SQL` — in the same
session. This example creates a view with the filter already applied, then
reads only that view. `mydb` stands for a library your site assigns through
a SAS/ACCESS engine; a libref is at most eight characters. A database date
column reads as a SAS date, so compare it with a SAS date literal
(`'01JAN2026'd`), not a string: SAS/ACCESS turns the literal into the
database's own before the filter is sent.

The `viya-read`, `viya-write` and `viya-sql-read` [snippets](snippets.md)
insert each of these patterns with placeholders to fill in.

### Trying it without a database

If your site licenses SAS/ACCESS Interface to DuckDB, you can try the pattern
with no database server and no credentials. DuckDB runs inside the SAS
session, and its database is a file in your `WORK` folder that goes away with
the session. This builds a 500-row `mydb.orders` table, runs the example
above against it, and checks that `SAS.sd2df` returned exactly the rows the
filter keeps:

```python
# 1. A database table behind a SAS/ACCESS libref.
SAS.submit("""
%let dbfile=%sysfunc(pathname(work))/orders.duckdb;
libname mydb duckdb database="&dbfile";

data mydb.orders;
  call streaminit(739);
  do order_id = 1 to 500;
    order_date = intnx('day', '01JUL2025'd, floor(rand('uniform')*365));
    amount = round(rand('uniform')*1000, 0.01);
    output;
  end;
  format order_date date9.;
run;

proc sql noprint;
  select count(*) into :expected trimmed from mydb.orders
    where order_date >= '01JAN2026'd;
quit;
""")

# 2. The example above, plus a count through the view with sastrace on.
#    The trace writes the SQL sent to DuckDB to the SAS log, so you can see
#    the filter reach the engine as DATE '2026-01-01'. It is taken from the
#    count because SAS.sd2df writes its own read's log to a separate file.
SAS.submit("""
proc sql;
  create view work.recent_orders as
    select * from mydb.orders
    where order_date >= '01JAN2026'd;
quit;
options sastrace=',,,d' sastraceloc=saslog nostsuffix;
/* The count is not used: reading the view here puts the traced,
   pushed-down query in this run's log. */
proc sql noprint;
  select count(*) into :viewrows trimmed from work.recent_orders;
quit;
options sastrace=off;
""")
orders_df = SAS.sd2df("work.recent_orders")

# 3. Only the filtered rows came back.
expected = int(SAS.symget("expected"))
print(f"sd2df returned {len(orders_df)} rows; SAS counts {expected}")
assert len(orders_df) == expected
print(orders_df.head())

# 4. Clean up.
SAS.submit("proc sql; drop view work.recent_orders; quit; libname mydb clear;")
```

With the seed above, 251 of the 500 rows are on or after 1 January 2026.

## Dragging a table from the tree

Dragging a table from the **SAS Libraries** view into a `.py` editor asks how
to bring it in:

- **Read directly** inserts a plain `SAS.sd2df(...)` assignment.
- **Filter with PROC SQL first** inserts the pass-through pattern above, with
  the view name and `where` clause ready to edit.

Either way, the assigned variable name is derived from the table's own name
(`CLASS` → `class_df`), with a numeric suffix if that name is already used
elsewhere in the file.

Clicking rather than dragging a table opens it in a grid instead — sorting,
filtering, table properties, and CSV export are all covered in [Browsing SAS
libraries](browsing-sas-libraries.md).

## Never write a credential as a literal

Your Python cell's own source is never echoed anywhere — that much is safe
([ADR-0014](adr/0014-python-is-submitted-as-an-uploaded-file.md); confirmed
live, [Finding 12.1](phases/phase-12.md)). But the SAS code you pass to
`SAS.submit()` is echoed into the session log as its own line, and that echo
cannot be relied on to mask a `password=` value — the same probe found a
`LIBNAME` statement's password come back in the log in full plaintext, with
no masking applied, when the statement failed to parse. Source a credential
from a runtime value (an environment variable, or a macro variable via
`SAS.symget`) instead of writing it in a `SAS.submit()` call, and prefer a
site-assigned libref (already provisioned, no credential in your own code at
all) over an ad hoc `SAS.submit("libname ...")` carrying one.

When you do need one, the `viya-libname-secret` snippet passes the password
through `%superq`, which keeps it out of the log even with `options
symbolgen`, and checks `SYSLIBRC`, the only sign that a `libname` failed.
See [Snippets](snippets.md#a-library-without-a-password-in-your-code).
