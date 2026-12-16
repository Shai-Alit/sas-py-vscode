# Phase 15 — Session idle timeout and keep-alive

Bundled for this phase: plan section, runbook punch list, and probe
findings. See `STATUS.md` for where this fits in the overall project,
and the trimmed `PRODUCTION_PLAN.md` / `RUNBOOK.md` at the repo root
for cross-cutting material (architecture, quality gates, the per-slice
loop, conventions).

> **Opened 2026-12-16 (Sean's own call), from a customer request.** Phase
> 14 was the last planned phase (`PRODUCTION_PLAN.md` §8's 2026-12-07
> amendment): a new phase starts only if Sean adds features. A customer
> asked for SAS Studio and VS Code sessions to survive about two hours
> idle instead of about fifteen minutes, "to keep sessions alive between
> meetings", and sent a notebook run that failed with "The SAS Viya
> session ended. Connect again and re-run." Sean added a user-set idle
> timeout to this extension.

---

## Plan

### Phase 15 — Session idle timeout and keep-alive

**The problem.** A compute session that has no activity for 900 seconds
is deleted by the server (Finding 15.1). Everything held in it goes with
it: a notebook's variables, a loaded DataFrame, the interactive window's
namespace. The extension then reports the `404` as `backend-gone`
(`src/backend/messages.ts`), which is correct but is the first the user
hears of it. Nothing in this extension sets or shortens the timeout; it
only reads `attributes.sessionInactiveTimeout` back
(`readInactiveTimeout` in `src/compute/session.ts`).

**What the probes settled (Findings 15.4–15.6).** An ordinary user can
ask for a longer idle timeout when a session is created, and the server
enforces the value asked for. A plain `GET` of the session's state
resets the idle clock. Both hold on two Viya 4 deployments.

**Two mechanisms, not exclusive:**

- **A. Ask at create.** A user setting supplies
  `attributes.sessionInactiveTimeout` in the session request, which today
  sends `attributes: {}` (`createSession` in `src/compute/session.ts`).
  No traffic, no jobs; the session still ends on its own when the user
  walks away, just later.
- **B. Keep alive while the window is open.** A timer reads the
  session's state every few minutes, up to a user-chosen limit, then
  stops and lets the server's own timeout run. This works even where a
  site refuses or caps the value A asks for. Finding 14.20 found other
  reads (`variables`, `getFiles`) answered while a job runs; a state
  read during a job was not probed, so B would settle that before
  relying on it to run alongside ADR-0012's one-run-at-a-time rule.

**Requirements (Sean, 2026-12-16, for 15b to confirm or change):**

- Off by default. The 900 s default is the site's, and some sites rely
  on it for capacity; an idle session holds a SAS process and its
  memory.
- One visible setting, in minutes, so a user knows what they chose.
- The log says when a longer timeout was requested and what the server
  reported back.
- It respects whatever the server reports: if the session comes back
  with a smaller value than asked for, the extension does not fight it
  with B.
- It applies to every surface's session (Run File, notebook, interactive
  window — ADR-0035 gives each its own).
- A two-hour window outlives a one-hour access token (Finding 15.8), so B
  must use the same token refresh as every other request, not a token
  captured at start.

**Decided for 15b (Sean, 2026-12-16: "build the user configurable
setting"):** A alone. The setting is
`pythonOnViya.session.idleTimeoutMinutes`, an integer from 0 to 480
(eight hours), default `0`, meaning the context's own value. The maximum
was first 1440 (a day); Sean lowered it to 480 the same day, after
weighing the risk: a session forgotten in another window or workspace
holds a SAS process and its memory until it has been idle for the full
timeout, and 480 still covers a two-hour meeting with room to spare. B
is not built:
Finding 15.5 shows the server enforces what A asks for, so B would only
matter on a site that applies less, and the log already reports that
case. B stays the fallback if such a site turns up; its interval would be
anything well under the timeout (Finding 15.6 used 30 s against 60 s).

**Changed the same day (Sean, 2026-12-16, at the first manual pass):** a
VS Code setting alone was hard to find and sat apart from the context
choice it goes with. The timeout is now also a connection-profile field,
`idleTimeoutMinutes` (same 0 to 480). **The profile wins**: its value
applies, the setting covers profiles without one, and `0` (or nothing
anywhere) keeps the deployment's own. A command, **Python on Viya: Set
Session Idle Timeout**, asks "this profile or all profiles", then the
minutes, saves, and offers **Disconnect**; Add and Edit Connection
Profile ask for it after the context, the Commands view lists it, and
the "session ended" message names it.

### What this phase does not cover

- **SAS Studio and SAS's own VS Code extension.** Neither is this
  extension. For them, an ordinary user cannot change the timeout
  (Finding 15.7); a Viya administrator adds `sessionInactiveTimeout` as
  an attribute on each compute context those tools use. SAS Studio's own
  browser-side timeout is a separate setting (Finding 15.2).
- **A site-level cap.** None was found. Values of 1, 120 and 480
  minutes were asked for and accepted (Findings 15.4, 15.5, 15.9);
  whether a deployment can cap or refuse the attribute is unknown. A
  create refused while a timeout was asked for logs a warning naming
  where the value came from and the command (15b).
- **SAS Logon's web-session timeout** (`servlet.session.timeout`). Not
  found among the configuration definitions searched; not probed.

---

## Runbook

### 15a scoped and probed, 2026-12-16

- [x] Customer report traced: the message is `backend-gone`, a `404` on a
      session the server deleted after 900 s idle; not caused by this
      extension.
- [x] Read-only probes on both deployments: contexts, configuration
      definitions, token scopes (Findings 15.1, 15.2, 15.7, 15.8).
- [x] Mutating probes, each approved by Sean before it ran: one 7200 s
      session per token, then a 60 s pair, one left alone and one with
      its state read every 30 s (Findings 15.3–15.6). Every session was
      deleted and read back as `404`. On the second deployment the
      script's trap ran in the wrong shell and missed the 60 s pair; the
      untouched one had already been reaped, the kept-alive one was found
      by name and deleted (`204`, then `404`), and none remained.
- [x] 15b scoped: the decisions above.
- [x] 15b built, with its manual-test items (see the 15b entry).

### 15b — the idle timeout setting, 2026-12-16

**Built** on `feat/15a-session-idle-timeout`, which also carries 15a's
record:

- `src/compute/idleTimeout.ts` (new, no `vscode` import) turns the raw
  setting into seconds, or `undefined` for `0`, no value, or anything
  that is not a whole number from 1 to 480. A hand-edited
  `settings.json` is not bounded by `package.json`, so a bad value must
  not reach the server.
- `createSession` (`src/compute/session.ts`) takes
  `inactiveTimeoutSeconds` and sends it as
  `attributes.sessionInactiveTimeout`; without it, `attributes` stays
  `{}` as before.
- `ComputeSessionManager` reads the setting once per new session,
  through a new `idleTimeoutMinutes` dependency (default: the workspace
  setting), so both the Run File and notebook managers get it; the
  interactive window runs on the notebook manager's session. A refused
  value is a log warning, shown as JSON so `"120"` keeps its quotes.
  After the session settles it is read back once (`GET`), and the log
  says what it reports: an info line when it matches the request, a
  warning when it reports anything else or nothing. The read-back is
  used, not the create response, because `waitWhilePending` carries only
  `state` and `etag` forward, and nothing shows a site that lowers the
  value would lower it in the create response too; if the read fails,
  the create response's value is used and the reason goes to the debug
  log. If the create itself fails while a timeout was asked for, a
  warning names the setting, since a refused value would otherwise
  surface only as the service's own error. A reattached session does not
  read the setting and keeps the timeout it was created with.
- The maximum, `MAX_IDLE_TIMEOUT_MINUTES` and `package.json`'s
  `maximum`, lowered from 1440 to 480 after the review (see "Decided for
  15b"); the value was probed first (Finding 15.9).
- `package.json` / `package.nls.json` declare the setting;
  `docs/reference/settings.md` regenerated; `docs/connecting.md`'s
  "Sessions end on their own" rewritten (its "nothing the extension can
  do" no longer held), with pointers from `docs/troubleshooting.md` and
  `docs/faq.md`; `CHANGELOG.md` gains an **Added** entry.

**Tests.** `test/unit/compute-idle-timeout.test.ts` (new): conversion,
the default, no value, eight refused values, and that the maximum and
default match `package.json`. `compute-session.test.ts`: the attribute
in the create body. `session-manager.test.ts` (integration), a new "idle
timeout setting" block: nothing sent or read back by default; 120 sent
as 7200 with an info line; the read-back trusted over a create response
that differs; a warning when the session reports less, more, or
nothing; the create response used when the read-back fails; a refused
create naming the setting; a refused `-5`, and a string `"120"`, warned
and not sent; a reattached session neither reading the setting nor
logging. Not covered: the default reader against the real
`getConfiguration`, which every test replaces.

**Adversarial self-review**, 2026-12-16: run by a subagent at Sean's
request, in place of the hand-over to his own VS Code window; it is the
only review this slice has had. No blocking findings. Six, all confirmed
on inspection and folded in: a create refused for an unprobed value did
not name the setting; the log reported the create response, not a
read-back, while the docs promised what the server applied; the refused
value's message garbled non-numbers; manual item 15.4's contrast at `0`
had about 20 s of slack against the reaper's lag; the Plan's Finding
14.20 citation said more than 14.20 measured; and test gaps (more than
asked, reattach, read-back failure).

**Verified** 2026-12-16, after the review's fixes and the 480-minute
maximum: `npm run verify` green
(2,494 unit tests; coverage 96.97/96.43/96.44/96.97),
`npm run test:integration` green (755 passing, 10 of them this block),
`npm run check:docs` green. Manual items 15.1–15.5 added; superseded by
the rework below before any was run.

**Reworked**, 2026-12-16, to the profile field and command (see "Changed
the same day"):

- `idleTimeoutMinutes` on `ViyaProfile` (`src/profile/model.ts`), read
  strictly like every other field: a bad value skips the profile with
  the reason logged. `package.json` gains it in the profile schema and
  contributes the command.
- `resolveIdleTimeout` (`src/compute/idleTimeout.ts`) picks the
  profile's value over the setting; the setting is not read at all when
  the profile has one. `parseIdleTimeoutInput` backs both input boxes.
- `ComputeSessionManager` logs where the value came from
  (`connection profile "P"` or the setting's id), and a refused create
  names the command.
- `src/profile/commands.ts`: the command, and the prompt in Add/Edit
  (prompt order now name, endpoint, context, idle timeout, client id).
  The Commands view lists it in the connection group;
  `src/backend/messages.ts`' session-ended message names it.
- Docs: `connecting.md` rewritten around the command,
  `connection-profiles.md` documents the field, `troubleshooting.md`
  quotes the new message, `faq.md` and `CHANGELOG.md` name the command,
  `docs/reference/` regenerated. Manual items rewritten as 15.1–15.8.

**Tests (rework).** Unit: `resolveIdleTimeout` (profile wins, profile
`0`, setting fallback, refused), `parseIdleTimeoutInput`, the profile
schema's maximum, and `readProfiles` accepting and refusing the field.
Integration: the profile winning over the setting, a profile `0` not
reading the setting, the source in the log; Edit saving and clearing the
field; the command setting the profile, setting and clearing the
setting, and changing nothing when dismissed; the Commands view entries.

**Adversarial self-review of the rework**, 2026-12-16, again by a
subagent at Sean's request. No blocking findings. Five should-fix, all
confirmed on inspection and folded in:

- "All profiles" wrote the user's setting even when a workspace or
  folder value overrides it, so the save changed nothing. It now writes
  where the value in force lives (`levelInForce`, unit-tested; the
  integration tier opens no workspace, so not tested there).
- The profile save wrote back the copy taken before the prompts, undoing
  an edit made meanwhile or bringing back a deleted profile. It re-reads
  first and stops if the profile is gone.
- **Older than this phase:** every `ProfileStore` save dropped profiles
  that failed validation from `settings.json`, against
  `connection-profiles.md`'s "a typo stays a typo"; the new strict field
  made it easy to hit. `write` now keeps those entries as written.
- The Disconnect offer did not say it ends the session and its
  variables; the message and `connecting.md` now do.
- Test gaps: Add's prompt, a blank answer clearing the profile's value
  while keeping its other fields, no active profile, and the two above.

Nits folded in: the stale "only 60 s and 7200 s were probed" comment,
the QuickPick describing a value the session manager refuses, the `0`
log line, and a note when "all profiles" will not reach the active
profile. Not tested: the Disconnect button running the command.

**Verified** 2026-12-16, after the review's fixes: `npm run verify`
green (2,507 unit tests; coverage
96.98/96.44/96.46/96.98), `npm run test:integration` green (768
passing), `npm run check:docs` green. Manual items 15.1–15.8 are next;
nothing is pushed.

**Manual pass, 2026-12-16 (Sean).** 15.1–15.3 and 15.6–15.8 passed.
15.4 and 15.5 were marked failed, but the code behaved as designed: the
command saves before it offers **Disconnect**, so closing the message
kept `30` on the profile. The item said "dismiss the message" and never
said the value is saved either way, so it read as if closing the message
should cancel. That `30` then decided 15.5 too, because the profile wins.
Sean confirmed both rules stand: the value is saved, and the profile
wins. No code changed. Both items were reworded: 15.4 now says the value
is saved and checks for it, and it resets **P** to `120` before 15.5;
15.5 starts by checking **P** is `120`. Both passed on re-run, the same
day, so 15.1–15.8 all pass.

**Merged** 2026-12-16 as
[PR #282](https://github.com/Shai-Alit/sas-py-vscode/pull/282), squash
`c68df17`, after `main` (16b) was merged in, `npm run verify` green on
the merged tree (2,533 unit tests; coverage 97/96.47/96.5/97). Neither AI
reviewer raised a finding. 15b was the whole phase: keep-alive (B) stays
an unbuilt fallback for a site that applies less than it is asked for.
**Phase 15 is complete**; the between-phase housekeeping
(`HOUSEKEEPING.md`) is next.

---

## Probe findings

Numbered phase-scoped as `15.x` (`CLAUDE.md`'s 2026-09-09 rule), starting
at 15.1; nothing here continues another phase's sequence. All 2026-12-16,
on two Viya 4 deployments: verde, and a shared SAS demo deployment where
Sean has no administrator role (called "the second deployment" below).
Three tokens were used:

- **Admin:** verde, a personal OAuth client's token carrying
  `SASAdministrators`.
- **Opted out:** verde, a `sas.cli` browser sign-in that declined the
  assumable `SASAdministrators` group. It still carried SAS Logon's
  `uaa.admin` and `clients.admin` from the account's own groups, which
  the compute service does not use.
- **Ordinary:** the second deployment, a `sas.cli` browser sign-in with
  no administrator scope of any kind.

Every session was created on the deployment's `SAS Studio compute
context` and ran no code.

### Finding 15.1 — The fifteen minutes is the compute service's own default; no context sets it (2026-12-16)

**Documented:** compute contexts may carry a `sessionInactiveTimeout`
attribute (SAS Communities, Viya Stable 2025.09); no default stated.

**Observed:** `GET /compute/contexts`: all 13 contexts on verde and all
20 on the second deployment have `attributes: null`. None of verde's 532
configuration definitions (`GET /configuration/definitions`) holds an
idle-timeout property for the compute service. A session created with no
attribute reports `sessionInactiveTimeout: 900` (Finding 18,
`phase-2a.md`).

**What this establishes.** 900 s is built into the compute service, and
Environment Manager's configuration pages do not hold it. A site changes
it per context, as an attribute.

### Finding 15.2 — SAS Studio's own timeout is a separate setting (2026-12-16)

**Documented:** `sas.studio.abandonedSessionTimeout` times out an
inactive SAS Studio session and its compute sessions; default 5 minutes
(SAS Usage Note 68968).

**Observed:** the `sas.studio` definition carries `abandonedSessionTimeout`,
integer, default `5`, described as "When the server has not heard from
the browser in the specified number of minutes, the session is timed
out." verde sets it to `10`. The definition also carries
`pwaSessionTimeout`, a duration, no default.

**What this establishes.** The documentation is right here. This is
SAS Studio's browser heartbeat, not the compute session's idle clock,
and it does not touch this extension.

### Finding 15.3 — The `createSession` link's `type` needs `+json` added (2026-12-16)

**Observed:** the context's `createSession` link carries `type:
application/vnd.sas.compute.session.request`. Sent verbatim as the
`Content-Type`, the `POST` answers `415`, "does not contain an acceptable
representation suffix". With `+json` appended it answers `201`.

**What this establishes.** The link names the media type without its
suffix; `sasMediaType` already adds it, so nothing changes in the
extension. Recorded so that a probe or a future caller does not copy the
link's `type` verbatim.

### Finding 15.4 — An ordinary user can ask for a longer idle timeout at create (2026-12-16)

**Documented:** nothing on whether a session request may carry
`sessionInactiveTimeout`. Left open by `phase-2a.md`'s "Whether
`attributes.sessionInactiveTimeout` can be *set* at create."

**Observed:** `POST /compute/contexts/{id}/sessions` with
`attributes: {"sessionInactiveTimeout": 7200}`, under each of the three
tokens: `201`, `state: pending`, `attributes.sessionInactiveTimeout:
7200`; read back once `idle`, still `7200`. The context's own
attributes stayed `null`.

**What this establishes.** The value is per session, and asking for it
needs no administrator role, on either deployment.

### Finding 15.5 — The server enforces the value asked for (2026-12-16)

**Observed:** a session created with `sessionInactiveTimeout: 60` and
left alone answered `404` on `GET …/state` 158 s after reaching `idle`
(verde, admin token) and 159 s after (second deployment, ordinary
token).

**What this establishes.** The attribute drives the server's reaper; it
is not only echoed back. A session asking for 7200 therefore lives about
two hours idle. **Not settled:** exactly when between 60 s and 158 s
the session went; the reaper may run on its own schedule.

### Finding 15.6 — A `GET` of the session's state resets the idle clock (2026-12-16)

**Observed:** a second 60 s session, created alongside Finding 15.5's,
had `GET /compute/sessions/{id}/state` (`Accept: text/plain`) sent every
30 s. It answered `200 idle` at every read through 158 s (verde) and
159 s (second deployment), and was still there to delete after the run.

**What this establishes.** A keep-alive needs no job and does not touch
the user's Python: a state read is enough. **Not settled:** whether
other reads (the session itself, its log) also count; only `/state` was
tried.

### Finding 15.7 — An ordinary user cannot change a compute context (2026-12-16)

**Observed:** the context links each token is given. Admin: `self`,
`alternate`, `update`, `updateWithRules`, `delete`, `createSession`,
`rules`. Opted out: `self`, `alternate`, `createSession`, `rules`.
Ordinary: `self`, `alternate`, `createSession`, on every context; one
context gave not even `createSession`.

**What this establishes.** Without `SASAdministrators` there is no
`update` link, so a user cannot raise a context's timeout for SAS Studio
or any other client. Only the links were read; no `PUT` was tried.

### Finding 15.8 — Access tokens last one hour on the second deployment (2026-12-16)

**Observed:** the ordinary token had 3,537 s left when read just after
sign-in. verde's zone reports `accessTokenValidity` 36000 (Finding
12.25).

**What this establishes.** A two-hour idle window outlives a one-hour
token on some sites, so a keep-alive must refresh like any other
request. **Not settled:** the second deployment's refresh-token
lifetime.

### Finding 15.9 — The setting's top value, 480 minutes, is accepted (2026-12-16)

**Observed** (second deployment, ordinary token): `POST
/compute/contexts/{id}/sessions` with `attributes:
{"sessionInactiveTimeout": 28800}` (480 minutes): `201`, `state:
pending`, `28800` in the response; read back once `idle`, still `28800`.
Deleted (`204`, then `404`).

**What this establishes.** The largest value the setting can send is
accepted and reported back unchanged by an ordinary user's session, on
the deployment with the shorter token lifetime. Together with Finding
15.5 (enforcement), a session asking for 480 minutes lives that long
idle. **Not settled:** whether it is accepted on verde (only 120 and 1
minute were asked for there), and any site's cap.
