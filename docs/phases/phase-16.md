# Phase 16 — Folder transfer in both directions

Bundled for this phase: plan section, runbook punch list, and probe
findings. See `STATUS.md` for where this fits in the overall project,
and the trimmed `PRODUCTION_PLAN.md` / `RUNBOOK.md` at the repo root
for cross-cutting material (architecture, quality gates, the per-slice
loop, conventions).

> **Opened 2026-12-16 (Sean's own call), from a user request.** Phase 14
> was the last planned phase (`PRODUCTION_PLAN.md` §8's 2026-12-07
> amendment): a new phase starts only if Sean adds features. A user asked:
> "can you expand the upload/download functionality to cover both files
> and folders for each direction? We have been in weird situations
> transferring nested folders." Phase 15 (session idle timeout) was opened
> the same day from a separate clone; the two phases share no source files
> and run in parallel.

---

## Plan

### Phase 16 — Folder transfer in both directions

**What exists today.** Phase 13 built transfer for SAS Content (13a) and
the SAS Server view (13p-ii) through one shared shell,
`src/content/contentTransfer.ts`, and one `vscode`-free download planner,
`src/content/transfer.ts`:

| Direction | One file | Several files | A folder, recursively | Several items mixed |
|---|---|---|---|---|
| Upload (picker) | ✅ | ✅ | ❌ | ❌ |
| Upload (drag from the OS) | ❌ | ❌ | ❌ | ❌ |
| Download | ✅ | ❌ | ✅ | ❌ |

`phase-13.md`'s 13a entry lists folder upload and multi-select download
as **not built**, and `src/content/contentDragAndDrop.ts` leaves
`text/uri-list` out of `dropMimeTypes` on purpose ("the Phase 11 upload
deferral"). The SAS Server view's tree is single-select
(`src/server/serverExplorer.ts` sets no `canSelectMany`).

**What the user hits.** Moving a nested local folder to Viya means
recreating every folder by hand with New Folder and then running Upload
Files once per folder. Downloading several items means one Download per
item.

**What upstream does** (`vscode-sas-extension`,
`client/src/components/ContentNavigator/`, read for behaviour, not
transcribed). It has three upload commands: one that picks files and
folders together, offered on macOS only because the other platforms'
pickers cannot pick both, plus Upload Files and Upload Folders.
`uploadUrisToTarget` and `handleFolderDrop` walk a local folder with
Node's `fs` and create each folder and file, and the walk runs in
parallel (`Promise.all`). A folder whose name is already taken fails
and is reported. `downloadContentItems` downloads every selected item
and skips one already covered by a selected ancestor
(`childrenSelections`). Its drag-and-drop controller accepts
`text/uri-list` and sends it through the same folder walk. The Server
view has the same three upload commands.

**Decisions (Sean, 2026-12-16).**

1. **All three gaps are in scope:** folder upload, multi-select download,
   and drag-in from the OS file explorer, in both the SAS Content and SAS
   Server views.
2. **A folder name already taken in the target merges.** The upload goes
   into the existing folder. A file whose name is already taken there
   fails and is reported, the same as Upload Files does today. Nothing on
   the server is overwritten. That makes re-running an interrupted upload
   of a nested tree safe: what made it is refused, and the rest goes in.
   This differs from upstream, so it gets an ADR in 16b (number confirmed
   at the time, after Phase 15's ADRs).

**Design direction (to be confirmed per slice, not decided here).**

- **A `vscode`-free upload planner beside the download planner.**
  `planTreeUpload` walks a local folder through an injected `LocalTree`
  (stat and read a directory, over `vscode.workspace.fs`) into the folders
  to create and the files to send, each as a path of names. Like
  `planTreeDownload`, it decides everything without a filesystem or a
  server and is unit-tested at 100%. Upstream's walk is parallel and has no
  plan. This one is sequential, like every transfer here, so Cancel stops
  before the next file and the summary counts stay correct.
- **Left out and reported, not failed:** symbolic links (never followed,
  so a link back up the tree cannot loop), files over the endpoint's
  `maxUploadBytes` (Finding 13.7's 100 MiB), and anything that is neither a
  file nor a folder. Empty folders are created.
- **A confirmation above a threshold.** A folder that holds thousands of
  files, such as a `node_modules` or a `.git` directory, is easy to pick
  by mistake. Once the plan exists, the user is asked "Upload N files in
  M folders to X?" above a set count. The count, and whether `.git` is
  left out without asking, are 16b decisions.
- **The endpoint grows two methods:** find a child folder by name (for
  the merge) and create a folder. Both adapters already have
  `createFolder` (`src/content/adapter.ts`, `src/server/adapter.ts`).
- **Separate Upload Folder… and Upload Files… commands on every platform,**
  so no platform depends on a picker that can pick both.

### Slices

- **16a — scope and probes.** This file, and Findings 16.1–16.4.
- **16b — Upload Folder…** in both views: the planner, the merge, the
  confirmation, the ADR, the user docs (`docs/browsing-sas-content.md`,
  `docs/browsing-sas-server.md`), the changelog and the manual tests
  (`docs/dev/manual-tests/phase-16.md`).
- **16c — multi-select download** in both views. Download takes the tree's
  selection (VS Code passes it as the command's second argument), skips an
  item already covered by a selected ancestor, and plans each remaining
  root with the existing `planTreeDownload`. Two roots with the same name
  are reported as `duplicate-name`. One "Replace?" prompt covers every
  root that already exists locally. **Open decision for 16c:** the Server
  view needs `canSelectMany: true`. That passes a selection to every
  command on that view (rename, delete, cut, paste), so each of their
  handlers has to be checked so it acts on the item clicked and nothing
  more.
- **16d — drag in from the OS.** Add `text/uri-list` to both views'
  `dropMimeTypes` and send the dropped URIs, files and folders mixed,
  through 16b's upload engine. A drag from VS Code's own Explorer view
  arrives the same way. Read with `vscode.workspace.fs`, not Node's `fs`,
  so a remote workspace's files are read where they live. That is the gap
  in upstream's `lstatSync(uri.fsPath)`.

### What the probes settled (16a), and what 16b takes from them

Already recorded before this phase:

- SAS Content: a file's bytes go in the create `POST` (Finding 13.6), and
  past 100 MiB the connection is reset (Finding 13.7). A folder create with
  a taken name is `409`, `errorCode 11552`, and folder names clash
  ignoring case (Finding 13.11).
- SAS Server: create, write and read, and a taken name is `409`,
  `errorCode 5451` (Finding 13.24). Composed paths for spaces and non-ASCII
  names work (Finding 13.28).

Settled by 16a (Findings 16.1–16.4), and their consequences for 16b:

- **The merge looks for an existing folder differently on each side.** On
  the SAS Server, names clash only when they match exactly, case included,
  and a file blocks a folder of the same name (Finding 16.1). The lookup
  matches exactly: 16b reads the folder's own path, which also finds a
  hidden folder such as `.git` that the view's listing leaves out (Finding
  16.5, probed during 16b). A file in the way fails that folder with the
  server's `409`, and everything below it is reported as not uploaded. On
  SAS Content, a file and a folder of the same name sit side by side
  (Finding 16.2), so the lookup considers folders only, ignoring case
  (Finding 13.11), and the name check before a folder create passes beside
  a file of that name (Finding 16.6, probed during 16b).
- **Two local names need handling before the SAS Server sees them**
  (Finding 16.3). A name over 255 bytes is refused with an opaque "Host
  level error". A trailing space is stripped silently, and the adapter's
  `create` would then report the reply as malformed, because the path no
  longer matches. Both are 16b decisions: skip and report them up front,
  as `planTreeDownload` does with `unsafe-name`, rather than send them.
- **Deleting a SAS Server folder needs its real `ETag`** (Finding 16.4).
  Phase 16 deletes nothing, and the extension already sends the real tag
  everywhere, so nothing here changes. Finding 16.4 supersedes Finding
  13.26's directory line.

**Not probed:** SAS Content's own limits on name length and characters
for a folder (only `/` is known to be refused), and anything on `innov`,
which did not resolve on 2026-12-16.

---

## Runbook

### 16a scoped, 2026-12-16

Sean opened Phase 16 from the user request quoted at the top. This session
compared this extension's transfer commands with upstream's
`ContentNavigator` (`index.ts`'s `uploadResource`, `downloadResource`, and
`ContentDataProvider.ts`'s `uploadUrisToTarget`, `handleFolderDrop`,
`downloadContentItems`, `handleDataTransferItemDrop`), read
`phase-13.md`'s 13a "Not built" list, and found the three gaps in the
table above. Sean put all three in scope and chose merge for a folder-name
clash. Docs only, no source.

### 16a probed, 2026-12-16

Three calls on `verde`, all approved by Sean. `innov` did not resolve. P1
and P3 ran in a throwaway compute session and a scratch folder in `/tmp`.
P2 ran in a scratch folder under My Folder. The P1 folder's cleanup
`DELETE` sent `If-Match: ""`, got `428`, and the session was then deleted
with the folder still in it. A third call found the folder gone (`404`
from a new session) and settled why the delete had failed (Finding 16.4).
The P2 folder's `DELETE ?recursive=true` got `409` because it held files,
as Finding 6.8 records. Its members were deleted one by one, then the
folder. Every session and scratch item read back as `404`, and a sweep of
My Folder found nothing left. Results: Findings 16.1–16.4, and their
consequences for 16b under "What the probes settled". Finding 13.26 in
`phase-13.md` carries a note that 16.4 supersedes its directory line.

**Punch list.**

- [x] 16a — scope
- [x] 16a — probes P1–P3 (Findings 16.1–16.4)
- [x] 16b — Upload Folders... in both views (merged 2026-12-16, PR #278, squash `76d1e4c`)
- [x] 16c — multi-select download in both views (merged 2026-12-16, PR #284, squash `0bdc735`)
- [x] 16d — drag in from the OS (merged 2026-12-16, PR #286, squash `f15eb82`)

### 16b — Upload Folders..., 2026-12-16

**Decisions (Sean, 2026-12-16).** Ask before sending more than 500 files
(`UPLOAD_CONFIRM_THRESHOLD`). Leave nothing out automatically: no `.git`
or `node_modules` rule, only symbolic links inside a chosen folder, which
are never followed. Skip and report the two names the SAS server cannot
keep (Finding 16.3) before anything is sent.

**What it does.** A new **Upload Folders...** command on every folder the
two views offer **Upload Files...** on (`pythonOnViya.uploadFolderToContentFolder`,
`pythonOnViya.uploadFolderToServerFolder`). It is plural because the
picker takes several folders. It reads the chosen folders, asks above 500
files, then creates each folder, or merges into one of the same name
already there ([ADR-0051](../adr/0051-folder-upload-merges-into-an-existing-folder.md)),
and sends each file into its folder. Like Upload Files, it is cancellable,
keeps going past a failed file, and ends with a count.

**The code.**

- `src/content/upload.ts` (new, `vscode`-free): `planTreeUpload` walks
  local items into folders, files and skips, through an injected
  `LocalTree`. It also holds `findExistingFolder` (the merge's match) and
  the threshold.
- `src/content/contentTransfer.ts`: `TransferEndpoint` gains
  `uploadRules`, `sameName`, `findFolder` and `createFolder`.
  `uploadFolders` picks and calls `uploadLocalItems`, which plans,
  confirms, places folders and sends files. 16d's drag-in will call
  `uploadLocalItems` directly. Upload Files' per-file read-and-send moved
  into `sendFile`, shared by both, with no change to its behaviour. The
  SAS Content endpoint lists each parent folder at most once per command.
- `src/server/transfer.ts`: `serverUploadRules` (Finding 16.3),
  `findServerFolder`, which reads the folder's path through the adapter's
  existing `stat` (Findings 16.1 and 16.5), and `sameServerName`.
- `src/server/serverCommands.ts`: the server endpoint's new methods, and
  the command.

**Where it differs from 16a's design sketch.** A file over 100 MB is a
failure when it is read, as with Upload Files, not a planned skip: the
plan does not stat every file. The command is **Upload Folders...**, not
"Upload Folder…".

**Tests.** `test/unit/content-upload.test.ts` (new) and
`test/unit/server-transfer.test.ts` cover the planner, the merge match and
the server's name rules. `test/integration/content/transfer.test.ts` and
`test/integration/server/commands.test.ts` drive both shells against a
temporary directory: merging, a hidden server folder merged, a new
folder's subfolders created without a lookup, a blocked folder, a failed
lookup, the confirmation, Cancel while reading, while listing, while
creating and while sending, two chosen folders with one name, a tree with
no files, and a choice where everything was left out. Manual items
16.1–16.10 (`docs/dev/manual-tests/phase-16.md`), from fixtures in
`docs/dev/manual-tests/fixtures/phase-16/`.

**Probed during 16b.** One read-only call and one approved call on
`verde`, after the review below: Findings 16.5 and 16.6. Every scratch
item read back `404`.

**Adversarial review (fresh subagent, 2026-12-16).** Ten findings, each
checked by hand. Real, and fixed: the server lookup listed the parent,
whose listing hides dot-names, so a local `.git` never merged (now a read
by path, Finding 16.5); each merged folder's parent was listed again for
every child (the content endpoint now keeps its listings for the command);
a choice where everything was left out ended in a count of zero instead of
saying nothing was uploaded; several branches were untested; a comment
claimed more than the probe showed; ADR-0051 cited the wrong ADRs; this
Verify paragraph read as contradictory. Smaller: the context-menu order
relied on a tie-break (now pinned, `3_transfer@1`–`@3`), and the folder
phase showed no progress (now "Creating {0}"). Kept as designed: the
confirmation counts files only, as Sean decided. One gap, the content
name check beside a file, was probed (Finding 16.6).

**Verify, 2026-12-16, on the final code (after the review fixes):**
`npm run verify` green: 2,514 unit passing, coverage
96.99/96.45/96.47/96.99, `upload.ts` at 100%. `npm run test:integration`
green: 762 passing. `check:docs`, `check:secrets` and
`docs:reference:check` green.

**Manual tests, 2026-12-16.** Sean ran items 16.1–16.10
(`docs/dev/manual-tests/phase-16.md`) on a `.vsix` built from the final
code: all ten passed. The file's clean-up step was then run (`p16_scratch`,
the server's `upload_demo`, `Upload_Demo` and `big_upload`, and
`make-big.mjs --remove`). With the review answered and the manual pass
green, 16b is ready for its PR.

**PR #278 review, 2026-12-16.** The Claude reviewer's second pass found one
real bug: the list of folders already placed in each folder was keyed by
the parent's local path, so after `Sub` and `SUB` merged into one SAS
Content folder, `Sub/x` and `SUB/X` did not, and the second create got a
`409` (Finding 13.11). It is now keyed by the placed folder itself. A new
integration test picks `one/Sub` and `two/SUB`, which reaches the same path
on a file system that ignores case. No manual item changed: the fixtures
cannot hold two names differing only in case on Windows.

### 16c — Download several items, 2026-12-16

**The open decision, settled.** The SAS Server view now selects several
items (`canSelectMany: true`). Every other command on it reads only the
item clicked, so each of its context-menu entries gained
`!listMultiSelection`, the way SAS Content's have since 6c-ii: while
several items are selected, **Download...** is the only one offered.
Drag-and-drop move already took several items (13p-ii), and now can be
given them. SAS Content's **Download...** lost its `!listMultiSelection`.

**What it does.** **Download...** takes the selection when the item
right-clicked is part of it, and the clicked item alone when it is not
(upstream's `treeViewSelections` rule; `selectionOf`). It picks the
folder, plans every chosen item, asks once before replacing whatever of
those names is already there, then writes. Planning now comes before the
Replace question, as 16b's upload plans before its confirmation, so the
question names only what will be written. A single item asks after its
listing rather than before it; its messages are unchanged.

- An item inside another chosen folder is written as part of that folder
  and not reported: it is downloaded. "Inside" means that folder's walk
  listed it, so one below a folder the walk could not reach (`too-deep`,
  `listing-truncated`) is downloaded on its own, beside it. An item
  chosen twice, such as a folder and its favourite, is planned once.
- A second chosen item whose name another already has (ignoring case) is
  `duplicate-name`, as two siblings are. The log sentence for that
  reason now reads "another item downloaded into the same folder has that
  name", true of both.
- In a multi-selection, an item the endpoint objects to is left out,
  logged with its objection, and counted in the summary's left-out
  number. Chosen alone, it is still refused before the picker. SAS
  Content's objection now also covers the root, My Favorites, the Recycle
  Bin and anything in it (`isDownloadable`), which the menu never offered
  but a multi-selection can include; a recycled item says to restore it.

**The code.**

- `src/content/transfer.ts`: `DownloadTree.folderKey` became `itemKey`,
  the identity of a file or folder. `planTreeDownloads` plans several
  items into one `SelectionPlan` (the plan plus `roots`, the names it
  writes at the top), and `planDownloads` is SAS Content's.
  `planTreeDownload` is unchanged in behaviour.
- `src/server/transfer.ts`: `planServerDownloads`.
- `src/content/contentTransfer.ts`: `downloadItem` became `downloadItems`;
  `TransferEndpoint.planDownload` takes the chosen items.
- `src/server/serverCommands.ts`, `src/server/serverExplorer.ts`,
  `package.json`: the selection, `canSelectMany` and the menus.

**Tests.** `test/unit/content-transfer.test.ts` and
`test/unit/server-transfer.test.ts` cover the planner: order, an item
inside a chosen folder whichever comes first, a folder not walked twice,
an item chosen twice, two of one name, an item its folder's walk left out,
an unsafe root, and a failed listing. `test/integration/content/transfer.test.ts`
and `test/integration/server/commands.test.ts` drive both commands with a
selection: counts and wording for several items (success, no files, one
and several failures, cancel while planning and while writing), one
Replace question, the clicked item outside the selection, a recycled item
left out, nodes from another profile ignored, and the menus' `when`
clauses. Manual items 16.11–16.17 (`docs/dev/manual-tests/phase-16.md`).

**Not probed.** Nothing here reaches the wire differently: the same
listings and reads as a single download.

**Adversarial review (fresh subagent, 2026-12-16).** No blocking defects;
eight findings, each checked by hand. Real, and fixed: with several items,
a folder that could not be created was blamed on the first item chosen
(now the summary gives the count and the log names the folder); the
"could not be checked" branch had no test; the log line for a failed plan
named the first item rather than the count; SAS Content's command passed a
selected connection-problem node on as an item (now filtered, as the
Server command filters); with every selected item refused, only the first
refusal was said (now each is logged and the toast gives the count); a
header comment still named `planDownload`. Kept as designed: a chosen
folder at the depth limit inside another chosen folder is reported as
`too-deep` by that folder's walk, as the walk's comment says; Show in
Folder reveals the first item; `planServerDownload` stays as the
single-item API its unit tests use.

**Verify, 2026-12-16, on the final code (after the review fixes):**
`npm run verify` green: 2,524 unit passing, coverage
97/96.47/96.49/97, `transfer.ts` (content and server) at 100%.
`npm run test:integration` green: 785 passing. `check:docs`,
`check:secrets` and `docs:reference:check` green.

**Manual items 16.11–16.17 passed, 2026-12-16,** on a `.vsix` from the
final code.

### 16d — Drag in from the OS, 2026-12-16

**What it does.** Both views' drag-and-drop controllers accept
`text/uri-list`, which VS Code fills for a drag from the OS file explorer
or from its own Explorer view. The dropped files and folders, mixed, are
uploaded into the target through 16b's `uploadLocalItems`: the same plan,
the same merge (ADR-0051), the same question above 500 files, the same
progress, Cancel and summary as **Upload Folders...**. They are read
through `vscode.workspace.fs`, so a remote workspace's files are read
where they live.

**Decisions taken in this slice (Claude's; Sean confirmed all three at the Phase 16 housekeeping, 2026-12-16).**

- **A drag within a view is always a move.** VS Code can add
  `text/uri-list` to a drag of a tree's own items, since they have a
  `resourceUri` (not observed; manual item 16.24 checks the outcome), so
  each controller reads its private MIME first and only falls back to the
  URI list without one.
- **A drop lands only where Upload Files... is offered:** a SAS Content
  folder outside the Recycle Bin, or My Folder (`acceptsUpload`); a SAS
  Server folder not marked read-only (`acceptsServerUpload`). A drop on a
  file, My Favorites, the Recycle Bin or a read-only folder uploads nothing
  and says so. It is not redirected to the file's folder, as VS Code's own
  Explorer would: neither view's item knows its parent item.
- **This extension's own items are not uploaded.** A URI whose scheme
  starts with `pythonOnViya` (ADR-0040) is left out with a `debug` log line
  and no message. A drag between the two views, or of an editor open on a
  SAS file, did nothing before 16d and still does nothing. Reading those
  URIs would have made a copy between the views, which is not in scope.

**The code.**

- `src/content/upload.ts`: `uriListEntries` (one URI per line, comments
  left out), `isOwnScheme`, and `outermostItems`, which leaves out an item
  dropped inside another dropped folder, or dropped twice.
- `src/content/presentation.ts`: `acceptsUpload`.
  `src/server/transfer.ts`: `acceptsServerUpload`.
- `src/content/contentTransfer.ts`: `URI_LIST_MIME` and
  `droppedLocalItems`, which reads the drop into URIs.
  `contentTransferEndpoint` now takes only the `log` and `refresh` it uses,
  so the drag-and-drop controller can build one. `localName` ignores a
  trailing `/`.
- `src/content/contentDragAndDrop.ts`, `src/server/serverDragAndDrop.ts`:
  `dropMimeTypes` gains `text/uri-list`, and `handleDrop` uploads when the
  private MIME is missing.

**Tests.** `test/unit/content-upload.test.ts`,
`test/unit/content-presentation.test.ts` and
`test/unit/server-transfer.test.ts` cover the helpers.
`test/integration/content/dragAndDrop.test.ts` and
`test/integration/server/commands.test.ts` drop on both controllers with a
real temporary directory: a folder and a file mixed, My Folder and a
favourite folder, a drag carrying both MIMEs (moves only), every refused
target, own-scheme URIs on a folder and on a file, a comment and a line
that is not a URI, a list that cannot be read, a file dropped with its
folder and a file dropped twice, and a folder URI with a trailing `/`.
Manual items 16.18–16.25 (`docs/dev/manual-tests/phase-16.md`).

**Not probed.** Nothing reaches the wire differently: the same lookups,
creates and sends as **Upload Folders...** (Findings 16.1–16.6).

**Not covered by a manual item.** A drop in a remote workspace (SSH, WSL,
dev container). The read goes through `vscode.workspace.fs`, as **Upload
Folders...** does, but no remote setup was available to try it. A drag
from VS Code's Explorer there should be read on the remote machine, where
the extension runs. A drag from the *local* OS file manager into a remote
window is a known gap: its `file:` paths name the local machine but would
be read on the remote one, so the drop most likely reports everything as
left out, and would upload the remote's file if the same path existed
there. Upstream has the same gap. Not tried.

**Adversarial review (fresh subagent, 2026-12-16).** No blocking defects;
four findings, each checked by hand, all real and fixed. A folder dropped
together with a file inside it (possible from VS Code's Explorer) uploaded
the file twice, once in its folder and once beside it (now
`outermostItems`, as the server move's `outermost` filter does). The
remote-workspace claim in `droppedLocalItems`' comment said more than holds
for a drag from the local OS (now stated as the gap above). A URI ending
in `/` gave its folder an empty name (`localName`). The claim that VS Code
adds `text/uri-list` to a tree's own drags was stated as observed (now
"can add"; manual item 16.24 checks the outcome).

**Verify, 2026-12-16, on the final code (after the review fixes):**
`npm run verify` green: 2,551 unit passing, coverage
97.02/96.48/96.53/97.02, `src/content/upload.ts` at 100% lines (one
branch, line 243, uncovered), `transfer.ts` (content and server) and
`presentation.ts` at 100%. `npm run test:integration` green: 823 passing.

**Manual items 16.18–16.25 passed, 2026-12-16,** on a `.vsix` from the
final code. 16.24 confirms a drag within a view moves and never uploads.

**Merged 2026-12-16** as
[PR #286](https://github.com/Shai-Alit/sas-py-vscode/pull/286), squash
`f15eb82`. Phase 16 is complete; its housekeeping is in `STATUS.md`.

**Released in `v0.1.10`, 2026-12-16,** from release PR
[#288](https://github.com/Shai-Alit/sas-py-vscode/pull/288) (squash
`b835b8f`; [GitHub Release](https://github.com/Shai-Alit/sas-py-vscode/releases/tag/v0.1.10)).

### Post-release fix: a failed `sd2df` silenced the session, 2026-12-17

**Found** while running manual item 7.39 for the 1.0 audit. A run of
`docs/data-access.md`'s pass-through example, whose `mydb` library did
not exist, ended "Finished with an error" with no traceback. Every later
run in that session showed only "Finished.", printed nothing, and the
Variables view said the run's variables could not be read.

**Cause (Finding 16.7).** `SAS.sd2df` redirects the log to `sas2py.log`
with `proc printto` while it reads, and raises before restoring it when
the read fails. Every later job's log went into that file: the jobs ended
`completed` with zero log lines. Finding 13.41 had seen the symptom in
October and recorded it as a hang. The compute log API was ruled out
(Finding 16.8).

**Fix.** `SYNTAX_CHECK_RECOVERY` becomes `SESSION_RECOVERY` and gains
`proc printto; run;` after its two option lines, so every job (run,
reset, environment probe, inspection) puts the log back at its default
before anything else runs (ADR-0039 amended). It is a step, so it has to
follow `options nosyntaxcheck;`, or a session still in syntax-check mode
would skip it (adversarial review). `docs/troubleshooting.md` gets an entry for the run
that fails, whose own traceback is still in the file, with a step that
prints it. A unit test pins the reset's place in each job, and
the two tests that pin the probed SAS text gain the line.

**Not done (scope):** reading `sas2py.log` back into the failed run's
own output. It would need a second step after the user's, and the file
also holds `sd2df`'s ordinary socket notes. Nor does the failing run put
the log back after the user's step, so that run's figure flush and
Variables snapshot also go into the file, and its Variables view still
shows "could not be read". A second `proc printto; run;` after the user's
step would recover them; it is left for a later slice.

- [x] Manual items 16.26–16.27 pass on a `.vsix` from the fix (2026-12-17).
- [x] Adversarial review run and answered; its findings folded in
      (2026-12-17).
- [x] Merged: PR #292, `25a3c84`, 2026-12-17.

### Post-release fix: a failed `sd2df` shows its own error, 2026-12-17

**Why.** The fix above leaves one gap. The run in which `sd2df` fails
shows only "Unhandled Python exception", because its `ERROR:` lines, its
traceback and even what it printed went to `sas2py.log` (Findings 16.7
and 16.9). An ordinary Python exception is not affected: its traceback
already reaches the output (Finding 39).

**Design changed by the probes.** The plan was to print `sas2py.log` into
the failed run's log between markers (design A, recorded in ADR-0052).
The probes found the file only ever grows, by about 150 lines of socket
notes per transfer, and its printed `ERROR:` lines arrive typed `error`
(Finding 16.9). They also found `sas2py`'s own switch, `SAS.hideLOG(False)`,
which stops the redirect altogether (Finding 16.11). Sean chose that
(design B). A restart turns the hiding back on (Finding 16.12), so the call
needs a step of its own that also takes over the run's restart. The plan's
two open questions (whole file or from the first `ERROR:`; Problems view)
fall away: there is no file, and the `ERROR:` lines are output like those
of any failing `SAS.submit()` step. The Problems view still takes the
run's error from its traceback, as before.

**Fix ([ADR-0052](../adr/0052-every-run-shows-the-data-transfer-log.md),
amending ADR-0041).** `execute()`'s job runs `transferLogStep()` inside the
ODS wrapper, ahead of the startup snippet's step and the user's:
`proc python [restart]; submit; getattr(SAS, "hideLOG", lambda hide: None)(False); endsubmit; run;`,
one statement to a line.
Neither later step restarts any more. The `getattr` makes the call a no-op
on a `sas2py` without `hideLOG`. The step's bare `>>>` prompt lines are
dropped from its call's echo to the next statement's; if log lines are
dropped in that span, prompts show again. `reset()` is unchanged. The test
helper now tells a reset job by `proc python restart;` followed by `run;`,
since a restarting run's first step starts with the same statement. The
troubleshooting entry from the fix above is replaced: the error now shows
in the run itself. The setting lasts one run: a startup snippet's own
`SAS.hideLOG(True)` holds only for the run that seeds it (ADR-0052 §2).
`cellRunnerStatements` loses its `restart` parameter.

**Also settled.** A failing `df2sd` does not raise and puts the log back,
so it never silenced a session; its `ERROR:` lines should now show too
(Finding 16.10, read from source; manual item 16.32 confirmed it in the
extension).

- [x] Manual items 16.28–16.32 pass on a `.vsix` from this branch,
      2026-12-17.
- [x] Adversarial review run (in a subagent) and answered, 2026-12-17.
      Folded in: the dropped-lines test never reached its branch (rebuilt
      on two pages, and checked to fail without the line it guards); a
      snippet's `hideLOG(True)` lasts only for the run that seeds it
      (documented); 16.29 expected the banner only once; the `df2sd` and
      socket-note claims were stronger than the findings (marked, and
      16.32 added); a step failure's attribution (accepted, ADR-0052 §6);
      nits.
- [x] **Verify, 2026-12-17, on the final code (after the review fixes):**
      `npm run verify` green on a clean `out/`: 2,555 unit passing,
      coverage 97.03/96.49/96.54/97.03 (lines/branches/functions/statements).
- [x] Merged: [PR #296](https://github.com/Shai-Alit/sas-py-vscode/pull/296),
      squash `366ffbb`, 2026-12-17.

**Both post-release fixes released in `v1.0.0`, 2026-12-17,** from release
PR [#297](https://github.com/Shai-Alit/sas-py-vscode/pull/297) (squash
`89de77c`; [GitHub Release](https://github.com/Shai-Alit/sas-py-vscode/releases/tag/v1.0.0)).

---

## Probe findings

Numbered phase-scoped as `16.x` (`CLAUDE.md`'s 2026-09-09 rule), starting
at 16.1; nothing here continues another phase's sequence. All on `verde`
(Viya 4), 2026-12-16, as an ordinary user. Findings 16.7 and 16.8 were
added 2026-12-17 by the first post-release fix in the Runbook, and 16.9 to
16.12 the same day by the second.

### Finding 16.1 — On the SAS Server, names clash exactly, and a file blocks a folder (2026-12-16)

**Documented:** nothing found beyond Finding 13.24's `409` for a taken
name.

**Observed.** In a scratch folder in `/tmp`, through the folder's
`makeDirectory` and `createFile` links with `{name, isDirectory}`:

- Folder `dup`, then `dup` again → `201`, then `409`, `errorCode 5451`,
  *The file or directory "…/dup" already exists.* Finding 13.24, confirmed
  for a folder.
- Folder `DUP` after `dup` → `201`. Both are listed.
- File `x`, then folder `x` → `201`, then `409`/5451. Folder `y`, then file
  `y` → `201`, then `409`/5451.

**What this establishes.** The compute files API matches names
case-sensitively, like the file system under it, and one name holds either
a file or a folder, never both. An upload that merges into an existing
folder finds it by exact name. A file already holding that name makes the
folder's create fail.

### Finding 16.2 — In SAS Content, a file and a folder may share a name (2026-12-16)

**Documented:** Finding 6.6's "already exists" message names a type (*An
item named "x" of type "Folder"…*), which suggests the clash is per type.
`src/content/transfer.ts` already assumes so.

**Observed.** In a scratch folder under My Folder: a file `x`
(`POST /files/files?typeDefName=file`, then the folder's `addMember`
link), then a folder `x` (`POST /folders/folders?parentFolderUri=…`) →
`201` for both. File `Y`, then folder `y` → `201` for both. The listing
holds all four: `x` and `y` as `folder`, `x` and `Y` as `file`.

**What this establishes.** In SAS Content, a folder's name clashes only
with another folder (ignoring case, Finding 13.11), never with a file. An
upload that merges looks among the target's folders only.

### Finding 16.3 — SAS Server names: 255 bytes at most, and a trailing space is dropped (2026-12-16)

**Documented:** nothing found. The adapter's own `isValidServerName`
(`src/server/move.ts`) refuses only an empty name, `.`, `..`, `/` and NUL.

**Observed.** Files created through `createFile`, then the folder listed:

- `a\b`, `-x`, `a:b`, `dot.` (trailing dot) and a 255-byte name → `201`,
  each listed under the name sent.
- A 256-byte name → `400`, `errorCode 5455`, *Host level error encountered
  while processing path "…".*
- `sp ` (trailing space) → `201`, but created and listed as `sp`. The space
  is dropped without a word.

**What this establishes.** The server takes every name a Windows,
macOS or Linux folder can hold, except two. A name over 255 bytes fails
with a message that does not say why. A trailing space is dropped, so the
item lands under a name other than the one asked for, and
`ServerAdapter.create`'s check that the reply names the asked-for path
fails it as malformed. **Not settled:** whether leading spaces, or other
whitespace at the end, are dropped too. The limit is presumably counted in
UTF-8 bytes; only ASCII names were tried.

### Finding 16.4 — A SAS Server folder `DELETE` with an empty `If-Match` is now refused (2026-12-16)

**Documented:** Finding 13.26 (2026-10-01): `DELETE` with `If-Match: ""`
on a directory holding a file and a sub-directory → `204`.

**Observed.** A folder in `/tmp` holding a file and a sub-folder,
`DELETE` by its `deleteDirectory` link (the same href as `self`):

- `If-Match: ""` → **`428`**, `errorCode 5033`, *An If-Match header
  containing the current entity tag of this resource is required.* A
  localhost echo test confirmed that the header leaves curl as `""`, so
  the server received it.
- The folder's current `ETag`, read from `self` → `204`. The folder and
  its contents read back `404`.
- A folder created in an earlier session's `/tmp` read `404` from a new
  session after the first was deleted: `/tmp` does not outlive its
  session here.

**What this establishes.** **This supersedes Finding 13.26's directory
line on `verde`.** An empty `If-Match` no longer skips the check for a
folder delete. Whether it still does for a file delete, a content `PUT` or
a rename was not re-probed. The extension is unaffected: every delete,
rename, move and save it sends carries the real `ETag`
(`src/server/adapter.ts`).

### Finding 16.5 — A SAS Server listing hides dot-names, but a read by path finds them (2026-12-16)

**Documented:** the compute files API's listing takes `showAll`; the
adapter sends `showAll=false`, so the view hides dot-names.

**Observed.** In a scratch folder in `/tmp` holding a folder `.hidden`:

- The listing with `showAll=false` leaves `.hidden` out; with
  `showAll=true` it is listed.
- `GET` of the composed path `…/.hidden` → `200`, `isDirectory: true`,
  links including `makeDirectory` and `createFile`, and `path` naming the
  parent folder (as `readServerItem` already expects).
- `GET` of a path that does not exist → `404`, `errorCode 5437`, *The path
  requested … is not available.*

**What this establishes.** A lookup through the view's listing cannot see a
hidden folder, so an upload would try to create it again and fail with
`409` (Finding 16.1). Reading the folder's own path finds it, hidden or
not, in one request, and a missing folder is a plain `404`. 16b's
`findServerFolder` uses the adapter's existing `stat` for this.

### Finding 16.6 — SAS Content's name check for a folder passes beside a file of that name (2026-12-16)

**Documented:** Finding 6.6: `validateNewMemberName` always answers `200`,
with `{"valid":true}` for a free name.

**Observed.** In a scratch folder under My Folder holding a file `x`:

- `validateNewMemberName` with `value=x&type=folder` → **`204`, no body**.
- Folder `x` created → `201`, beside the file.

**What this establishes.** The name check agrees with Finding 16.2: a file
does not block a folder. Its answer for a free name was `204` with no body
here, not Finding 6.6's `200` with `{"valid":true}`; `phase-6.md` carries a
note. The adapter's `readNameVerdict` reads a missing body as "go ahead",
so nothing changes. **Not settled:** whether the difference comes from the
request's `Accept` header or a server change, and whether the clash answer
changed too.

### Finding 16.7 — A failed `SAS.sd2df` leaves the SAS log redirected for the rest of the session (2026-12-17)

**Documented.** SAS's `PROC PRINTTO`: `log=` sends the log to a file, and
`proc printto; run;` with no options sends it back to its default.
Nothing documents `sd2df`'s redirect. Finding 13.41 saw the log stop at it
and the next job end with an empty log.

**Observed (`verde`, 2026-12-17; in the SAS Viya MCP server's compute
session, and read back with `GET`s from this extension's own session):**

- `sd2df` runs `proc printto log=<WORK>/sas2py.log`, reads the table over
  a socket, then puts the log back.
- On a view over an unassigned library its reading step fails
  (`ERROR: Libref NOLIB is not assigned.`), and `sas2py.py`'s `sd2df`
  raises `ValueError: invalid literal for int() with base 10: '.'` before
  putting the log back. The job ends `error` (`1012`). Its log stops at
  the `proc printto` line; the errors and the traceback are in
  `sas2py.log`.
- Every later job in the session ends `completed`, condition code `0`,
  with **0 log lines**. In this extension that run shows only
  "Finished.", and the Variables view logs that the snapshot's start
  never appeared.
- A job that starts with `proc printto; run;` logs normally again; its
  echo arrives typed `source`, as `sd2df`'s own `proc printto` echo does
  (Finding 16.8's log). The
  interpreter's state survives ("Resuming Python state") and `sd2df`
  works again (19 rows of `sashelp.class`).
- That job can print the file with
  `data _null_; infile "%sysfunc(pathname(work))/sas2py.log"; input; put _infile_; run;`,
  which shows the `ERROR` lines and the traceback.

**What this establishes.** One failed `sd2df` silences a session until it
ends, and a `proc printto; run;` at the start of each job recovers it.
ADR-0039's prefix now ends with it. The probe ran it as a job's first
line; the order the extension submits, after `options nosyntaxcheck;`, is
exercised by manual item 16.26.

**Not settled.** Whether Finding 13.41's invalid column names fail by the
same path (likely, not re-probed). `df2sd` does not fail this way: Finding
16.10.

### Finding 16.8 — A compute job's log pages intact across a `proc printto` redirect (2026-12-17)

**Earlier findings.** Findings 47 and 48 (`docs/phases/phase-2b.md`): a
job's log is a paged collection of typed lines, and
`GET …/jobs/{id}/log?start=N&limit=L&timeout=T` long-polls. `logStream.ts`
advances `start` by the items it was sent.

**Observed (`verde`, 2026-12-17, `GET`s only).** A job that printed,
called `sd2df` on 300,000 rows and printed again was read while it ran,
the way `logStream.ts` reads it (`limit=200`, `timeout=10`, `start`
advanced by items returned). Four polls gave 55 lines; the finished log
read whole also had 55, with every line at the same position. Paging the
finished log at `limit=5` gave the same.

**What this establishes.** The log reader is not why output went missing
after an `sd2df`; Finding 16.7 is.

### Finding 16.9 — `sas2py.log` only grows, and a failed `sd2df` puts the run's own output in it (2026-12-17)

**Documented.** SAS's `PROC PRINTTO`: `log=` without `NEW` adds to an
existing file. `sas2py`'s `hideLOG` docstring (Finding 16.11) calls the
file a cache that `clearLOG()` empties.

**Observed (`verde`, 2026-12-17; throwaway compute sessions created for the
probe in the SAS Job Execution compute context, deleted afterwards):**

- A successful `sd2df` of `sashelp.class` writes 158 lines to
  `sas2py.log`, mostly socket notes, ending with `proc printto log=LOG;
  run;`. A second, in a later job, makes it 316. Within one run, a
  successful call then a failing one leave both, 249 lines. Nothing
  overwrites it.
- After a failing `sd2df`, the file holds the SAS `ERROR:` lines
  (`ERROR: Libref NOLIB is not assigned.`, then the view-load error), then
  `ERROR: Unhandled Python exception.`, then what the run printed *before*
  the failing call, then the `ValueError` traceback. PROC PYTHON writes the
  step's output when the step ends, after the redirect.
- A line printed with `put` from a DATA step is typed by its text: one
  starting `ERROR:` arrives `error`, `WARNING:` arrives `warning`, and the
  traceback and an `ERROR:` line with two leading spaces arrive `normal`.
  So printing the file back types its `ERROR:` lines `error`.
- `fdelete` on a missing `sas2py.log` returns `-20006`, writes no `WARNING`
  or `ERROR`, and leaves `SYSCC` at `0`. After a delete, including right
  after a failure, `sd2df` creates the file again and reads 19 rows.

**What this establishes.** Printing the file would show the run's output
and error, but with every earlier transfer's notes and with typed `ERROR:`
lines. ADR-0052 turns the redirect off instead.

**Not settled.** A failing `sd2df` called from the startup snippet; a
`sas2py.log` from a session with notes off (the probes ran with notes on).

### Finding 16.10 — A failing `SAS.df2sd` logs to the same file, but does not raise and puts the log back (2026-12-17)

**Documented.** `hideLOG`'s docstring: the setting covers `sd2df()` and
`df2sd()`.

**Observed (`verde`, 2026-12-17, as in Finding 16.9):**

- `df2sd` and `sd2df` both read the current log destination from
  `SYSPRINTTOLOG`, then redirect to `sas2py.log`, only when the `SAS`
  object's `_printto` flag is set. A successful `df2sd` of a three-row
  DataFrame into `work.p2` leaves the file there.
- `df2sd` into a table in an unassigned libref did not raise. It printed
  `Socket connection failed during data transfer. Check the LOG for
  issues.`, the job ended `error`, and the file held `ERROR: Libref NOLIB
  is not assigned.` The next job, sent without ADR-0039's `proc printto;
  run;`, logged normally.

**What this establishes.** A failed `df2sd` never silenced a session, but
before ADR-0052 its cause was only in the file.

### Finding 16.11 — `SAS.hideLOG(False)` stops `sd2df`'s redirect, and the error reaches the job's log (2026-12-17)

**Documented.** A WUSS 2024 paper (Jim Box, "Running Python Code Inside a
SAS Program") documents `SAS.hideLOG(True)` as sending Python output to
`sas2py.log` with `PROC PRINTTO` and `hideLOG(False)` as sending it back,
and calls printing to the SAS log the default. SAS's own PROC PYTHON
reference was not retrieved.

**Observed (`verde`, 2026-12-17, as in Finding 16.9):**

- In PROC PYTHON, `SAS` is a `sas2py.SAS2py`. Its `__init__` sets
  `self._printto = True`. `hideLOG(self, tf: bool)` sets
  `self._printto = bool(tf)`, and its docstring says `True` is the default:
  the SAS log of `sd2df()` and `df2sd()` is cached and can be shown with
  `printLOG()` or cleared with `clearLOG()`. No environment variable
  controls it. **The paper is wrong about the default; the docstring is
  right.**
- A step calling `SAS.hideLOG(False)` adds nothing to the log beyond the
  step's own prompt lines.
- After it, a failing `sd2df` on a view over an unassigned libref writes
  into the job's own log: both `ERROR:` lines typed `error`,
  `ERROR: Unhandled Python exception.`, what the run printed before the
  call, and the full traceback, typed `normal`. No `sas2py.log` is
  created, the job ends `error` with `SYSCC` 1012, and the next job logs
  normally without the `proc printto; run;` reset.
- With the hiding off, a successful `sd2df` writes about 40 lines into the
  job's log: the socket notes, including the compute pod's host name and
  IP, all typed `note`.
- Setting `_printto` directly does the same; the flag survives into later
  jobs in the same interpreter.

**What this establishes.** `hideLOG(False)` is the documented way to show
`sd2df`'s and `df2sd`'s log, and it fixes both the hidden error and the
silenced session at the source. ADR-0052 relies on it.

### Finding 16.12 — A restart turns the hiding back on, and a step that sets it adds only prompt lines (2026-12-17)

**Observed (`verde`, 2026-12-17, as in Finding 16.9).** A user's step was
stood in for by `proc python [restart] infile=<fileref>; run;` on a
one-line file printing `SAS._printto`:

- Flag set `False` in a `proc python; submit; … endsubmit; run;` step,
  then the user's step without `restart`: it read `False`.
- The same, with the user's step restarting: it read `True` (`Previous
  Python state destroyed`, then a new interpreter).
- The flag step doing the restart (`proc python restart; submit; …`), then
  the user's step without one: it read `False`.
- The flag step's statements, each its own element of the job's code,
  arrive as `source` echoes. Its only other lines are `>>>` and `>>> `,
  typed `normal`, after its `run;` echo and before the next statement's.
  When it restarts, `Python initialized.` (a `note`) and the two banner
  lines (`normal`) come from it instead of the user's step.

**What this establishes.** The call must run after the run's last restart,
so the step that makes it has to do the restart (ADR-0052). The step's
prompts are the only new visible lines.

**Not settled.** The exact line ADR-0052 sends,
`getattr(SAS, "hideLOG", lambda hide: None)(False)`, was not itself
probed; manual items 16.28–16.32 cover it in the extension.
