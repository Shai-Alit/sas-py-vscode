<!-- Copyright © 2026, Sean Ford and the Python on Viya contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# ADR-0051 — An uploaded folder merges into a folder of the same name; a file already there is never replaced

- **Status:** Accepted
- **Date:** 2026-12-16
- **Decides:** what **Upload Folders...** does when a folder it uploads has
  a name already taken in the target, in the SAS Content and SAS Server
  views
- **Follows:** 13a's **Upload Files...** (`docs/phases/phase-13.md`), where a
  file whose name is already taken is refused, not overwritten
- **Executed in:** slice 16b ([`docs/phases/phase-16.md`](../phases/phase-16.md))
- **Evidence:** Findings 13.11, 16.1, 16.2, 16.5 and 16.6

> **Amended 2026-12-16 ([Phase 16](../phases/phase-16.md)'s 16d).**
> Files and folders dragged in from the OS file explorer or VS Code's
> Explorer view go through the same upload as **Upload Folders...**, so
> this decision covers them too: a folder already there merges, and a
> file already there is never replaced. Nothing else changes.

## Context

A user asked for upload and download to cover folders in both directions,
after "weird situations transferring nested folders". 16b adds **Upload
Folders...**, which recreates a local folder tree in SAS Content or on the
SAS server. The first time it runs, every folder is new. The second time,
after an upload was cancelled, failed partway or the user added files
locally, the target already holds a folder of that name.

Upstream (`vscode-sas-extension`'s `handleFolderDrop`) refuses such a
folder: the create fails with the service's "already exists" and nothing
inside it is sent. A user then has to delete or rename the folder on the
server before trying again.

The two targets differ in what counts as "the same name":

- **SAS Content** compares folder names ignoring case (Finding 13.11), and a
  file and a folder may share a name, through the name check the adapter
  runs before a create too (Findings 16.2 and 16.6).
- **The SAS server** compares names exactly, and a file and a folder may not
  share one (Finding 16.1). Its listing hides names starting with `.` unless
  the view shows hidden files; a read by path finds them either way
  (Finding 16.5).

## Decision

**A folder whose name is already taken by a folder merges.** The upload
uses the existing folder and carries on inside it. What counts as the same
name is the target's own rule: ignoring case on SAS Content, exactly on the
SAS server (`TransferEndpoint.sameName`). SAS Content finds the folder in
its parent's listing. The SAS server reads the folder's own path, so a
hidden folder such as `.git` is merged into as well (Finding 16.5).

**A file whose name is already taken is not replaced.** Its create is
refused by the target, as **Upload Files...** already has it (13a). It is
reported as not uploaded, and the rest goes on.

**A file in the way of a folder fails that folder.** On the SAS server, a
file holding the folder's name makes the create fail with the server's
`409` (Finding 16.1). The folder is reported, and nothing below it is sent.
On SAS Content a file never blocks a folder.

A folder this upload created itself is not listed again: it holds only
what this upload put in it. Two local folders that the target treats as one
name (`Data` and `data` uploaded to SAS Content from a case-sensitive disk)
land in the same folder.

Sean's call, 2026-12-16, over refusing the folder (upstream's behaviour) and
asking each time.

## Consequences

- **Re-running an interrupted upload is safe and finishes the job.** What
  made it the first time is refused file by file, and the summary counts
  those as not uploaded. What did not make it goes in. Nothing on the server
  is overwritten or deleted.
- **The summary can read as a partial failure on a re-run.** Files already
  there count as failures, worded with the target's own "already exists"
  sentence. The behaviour is correct; the wording is the cost of never
  overwriting.
- **What a merge costs.** On SAS Content, one listing of each folder that
  was already there and receives a folder, kept for the rest of the upload.
  On the SAS server, one read of each folder's path whose parent was
  already there. A folder this upload created is never listed or read.
- **No overwrite option.** Replacing what is on the server needs a separate
  decision, with its own confirmation, and is not built.
