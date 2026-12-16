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
  matches exactly. A file in the way fails that folder with the server's
  `409`, and everything below it is reported as not uploaded. On SAS
  Content, a file and a folder of the same name sit side by side (Finding
  16.2), so the lookup considers folders only, ignoring case (Finding
  13.11).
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
- [ ] 16b — Upload Folder… in both views
- [ ] 16c — multi-select download in both views
- [ ] 16d — drag in from the OS

---

## Probe findings

Numbered phase-scoped as `16.x` (`CLAUDE.md`'s 2026-09-09 rule), starting
at 16.1; nothing here continues another phase's sequence. All on `verde`
(Viya 4), 2026-12-16, as an ordinary user.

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
