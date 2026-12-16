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
  site refuses or caps the value A asks for. A state read is answered
  while a job runs (Finding 14.20), so it cannot collide with a run and
  does not need ADR-0012's one-run-at-a-time rule.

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

**Open decisions for 15b:** the setting's name, its maximum, whether A
and B ship together or A alone first, and B's interval (anything well
under the requested timeout; Finding 15.6 used 30 s against 60 s).

### What this phase does not cover

- **SAS Studio and SAS's own VS Code extension.** Neither is this
  extension. For them, an ordinary user cannot change the timeout
  (Finding 15.7); a Viya administrator adds `sessionInactiveTimeout` as
  an attribute on each compute context those tools use. SAS Studio's own
  browser-side timeout is a separate setting (Finding 15.2).
- **A site-level cap.** None was found, and only 7200 and 60 were asked
  for. Whether a deployment can cap or refuse the attribute is unknown.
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
- [ ] 15b scoped: the open decisions above.
- [ ] 15b built, with its manual-test items.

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
