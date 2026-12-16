# Browsing SAS Content

Once you have [signed in](signing-in.md), the **Python on Viya** activity-bar
icon opens a **SAS Content** view — the same folders you would see in SAS
Studio's **Explorer**, read from the Viya Folders and Files services.

You can browse the tree, refresh it, **open and save files**,
**create, rename, move and delete** folders and files, keep **favourites**, and
use the **Recycle Bin** to undo a delete. Dragging a file straight into an
editor as a code snippet is a later release.

Move works two ways: drag an item onto a folder, or use **Cut**/**Paste** from
the right-click menu. They end up doing the same thing on the server — Paste
calls the same move as a successful drag-and-drop drop — the difference is
only in how you trigger it.

## What the tree shows

Four top-level folders, matching SAS Studio:

- **My Favorites** — the shortcuts you have favourited.
- **My Folder** — your personal folder.
- **SAS Content** — every folder that has no parent (the shared top level).
- **Recycle Bin** — content you have deleted but not yet purged.

Expanding any folder lists its sub-folders and files, loaded on demand — nothing
is fetched until you open a folder. Folders sort before files, then by name.

## Opening and saving a file

Click a file in the tree to open it in an editor. It behaves like any other
file: edit it and **Save** writes it straight back to SAS Viya. Data flows and
other non-file items in the tree do not open this way, and a file larger than
10 MB will not open — edit those in SAS Studio.

Saving is guarded against overwriting someone else's change. If the file was
modified on the server — in SAS Studio, the web client, or another editor —
after you opened it, the save is **refused** with a message asking you to close
the file and open it again to pick up the current version. There is no merge or
force-save; reopening is the way to get back in sync.

A file you have open is not watched for server-side changes while it sits in the
editor — the check happens when you save, and a fresh open always fetches the
latest.

## Creating, renaming, moving and deleting

Right-click an item in the tree for its actions:

- **New Folder** / **New File** — on any folder, and on **My Folder**. You are
  asked for a name; a file's name should include its extension, and the type is
  registered from it (a `.py` becomes *Python code* on the server). If a
  sibling already has that name, SAS Viya says so before anything is created,
  and usually suggests a free alternative.
- **Rename** — on any folder or file. Renaming a file changes the name shown in
  the tree; it does not rewrite the file's own stored name.
- **Move** — drag a folder or file onto another folder. Drag several at once to
  move them together; a drop that is not a valid move (onto a file, onto the
  item's own folder) is quietly ignored. **Cut**, then **Paste** on the
  destination folder, does the same move without dragging — useful when a
  drag-and-drop target is awkward to reach, or you would rather not wonder
  whether dropping onto a folder moves or copies (it always moves). Only one
  item can be cut at a time, and Cut never appears on an item already in the
  Recycle Bin or during a multi-selection.
- **Copy** — on folders and files outside the **Recycle Bin**. It also
  appears on a data flow and on a folder directly under **SAS Content**,
  which cannot be copied; choosing it there says so. Then **Paste** on a
  folder, or on **My Folder**, puts a copy there. Cut and Copy
  share one clipboard, so Paste uses whichever you chose last. A copy stays
  on the clipboard, so you can paste it into several folders. If the folder
  already has an item of that name, including when you paste into the
  item's own folder, the copy is named like `model_Copy1.py` (a folder:
  `Project_Copy1`). A folder is copied with everything below it. Items that
  are not files, such as data flows, are left out; the message says how
  many, and the **Python on Viya** log says which. Only what this view
  shows is copied, so a report or a job in the folder is not. A copy shows
  its progress in a notification you can cancel; files already copied stay
  where they are, and the message says how far it got. A file that was
  being copied at the moment you cancel may still arrive, since the server
  can finish a copy it has already been sent; the folder is refreshed, so
  you will see it.
- **Delete** — on any folder or file. An ordinary folder or file is moved to
  the **Recycle Bin**, with no confirmation, because you can restore it. A
  top-level folder — one directly under **SAS Content** — has no recycle step;
  deleting it is permanent and asks first. (A folder that still contains
  something SAS Studio shows but this view does not — a report, a job — will
  not delete; remove those in SAS Studio first.)

## Uploading and downloading

- **Upload Files...** — on any folder, and on **My Folder**. Pick one or more
  files on your computer; each is copied into the folder under its own name.
  A file whose name is already taken in that folder is not uploaded, and SAS
  Viya's message says so. A file over 100 MB is refused before anything is
  sent. SAS Viya also refuses some file types outright (installers and
  Windows programs, by default), and its reason is shown.
- **Upload Folders...** — on the same folders. Pick one or more folders on
  your computer; each is copied into the folder with everything inside it,
  subfolders included. If a folder of the same name is already there
  (ignoring upper and lower case), the upload goes into it rather than
  making a second one. A file already there is never replaced: it is
  reported as not uploaded, and the rest carry on. So running the same
  upload again after it was cancelled or interrupted fills in only what is
  missing. Symbolic links inside a folder are not followed. Above 500
  files, you are asked before anything is sent.
- **Drag in from your computer** — drag files and folders from your
  computer's file manager, or from VS Code's **Explorer** view, onto one of
  the same folders. They are uploaded as **Upload Folders...** uploads
  them: files and folders can be mixed, a folder already there is added
  to, and nothing already there is replaced. Dropped onto a file, **My
  Favorites** or the **Recycle Bin**, nothing is uploaded and a message
  says so. Dragging an item within this view still moves it.
- **Download...** — on any file or folder outside the **Recycle Bin**, and on
  **My Folder**; restore a recycled item first to download it. Pick a folder
  on your computer; the item is saved into it under its own name, and a
  folder comes with everything below it. To download several at once,
  select them with Ctrl-click or Shift-click (Cmd-click on macOS) and
  right-click one of them: each is saved into the folder you pick. An item
  inside a folder you also selected comes with that folder, not separately,
  and a second selected item with a name already used by another (ignoring
  upper and lower case) is left out. If something of those names is
  already there, you are asked once before it is replaced; replacing a
  folder overwrites the files the download brings and leaves anything else
  in it alone. Items that are not files, such as data flows, are left out, as is
  anything whose name cannot be a file name on Windows (for example one
  containing `\` or `:`); the message says how many, and the **Python on
  Viya** log says which. Only what this view shows is downloaded, so a
  report or a job in the folder is not part of it. A single file over
  100 MB is not downloaded.

Both show their progress in a notification you can cancel. Cancelling stops
before the next file; files already copied stay where they are, and a message
says the upload or download was cancelled and, when it was copying more than
one file, how many it copied first.

## Favourites

**Add to My Favorites** / **Remove from My Favorites** on any folder or file
keeps a shortcut to it under **My Favorites**. A favourite is a reference, not a
copy: removing it leaves the original untouched, and the star shows on the item
wherever it appears in the tree.

Dragging folders or files onto **My Favorites** adds them too. It does not move
them. An item that is already a favourite is skipped.

## The Recycle Bin

Deleting an ordinary item moves it here. Expand **Recycle Bin** to see what is
in it, then right-click:

- **Restore** — puts the item back where it was deleted from.
- **Delete** (on an item in the bin) — removes it permanently, after a
  confirmation.
- **Empty Recycle Bin** — right-click the **Recycle Bin** folder itself to
  purge everything the view lists in it. Items other tools placed in the bin,
  such as reports, are left alone — clear those in SAS Studio.

A file in the Recycle Bin opens **read-only** — you can look at it, but restore
it before editing.

**My Favorites**, **Recycle Bin** and the **SAS Content** root cannot themselves
be renamed or deleted — they are not folders you own in the same way.

If an action cannot complete — a permission, a name still in use, the item
already gone — it is reported as a notification, with the technical detail in
**Python on Viya: Show Log**. Nothing partial is left behind by a failed
create.

## Refreshing

The view does not poll. Use the **refresh** button on the view's title bar (or
**Python on Viya: Refresh SAS Content** in the Command Palette) after you have
changed something in SAS Studio or the web client and want the tree to catch up.
It also refreshes itself when you switch connection profile or sign in or out.

## When the view is empty

- **"Add a SAS Viya connection profile…"** — no profile is configured. Add one;
  see [connection profiles](connection-profiles.md).
- **"Sign in to SAS Viya…"** — you have a profile but no active session. Run
  **Python on Viya: Sign In**. The tree never opens a sign-in prompt on its own
  — it will not interrupt you with a browser window just because you clicked a
  folder.
- **A folder that will not expand** — if Viya refused the listing (a permission,
  or the folder was removed), the view shows nothing under it and the reason is
  in **Python on Viya: Show Log**, not a pop-up.
- **A file that will not open or save** — the error appears where you would
  expect it (a notification for an open, the Save flow for a save), with the
  detail in **Python on Viya: Show Log**. A refused save almost always means the
  file changed on the server; reopen it.

## Where the details are

- [Signing in](signing-in.md) — the session the tree reads through.
- [ADR-0026](adr/0026-content-adapter-shape.md) — why there is one content
  adapter and no factory or model layer, and why the listing is ordered by the
  extension rather than the server.
- [ADR-0032](adr/0032-content-cut-paste.md) — why Cut/Paste ships alongside
  drag-and-drop instead of replacing it.
- [ADR-0045](adr/0045-content-copy-paste.md) — how Copy shares Cut's
  clipboard, and how a file and a folder are copied.
- Probe findings 97–101 and 6.1–6.15 in
  [`docs/phases/phase-6.md`](https://github.com/Shai-Alit/sas-py-vscode/blob/main/docs/phases/phase-6.md)
  — the live Folders/Files wire shapes this is built from: the `ETag`/`If-Match`
  round trip behind the save guard (6.1–6.2), the create/rename/delete request
  shapes (6.3–6.9), the move (6.10), favourites (6.13), and recycle / restore /
  empty-bin (6.14–6.15), probed against Viya 4.
