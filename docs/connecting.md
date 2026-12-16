# Connecting to Viya

Signing in proves who you are. Connecting gets you somewhere to run: a **compute
session** on your deployment, which is a SAS process holding a Python
interpreter, started for you and kept alive between commands.

Run **Python on Viya: Connect to SAS Viya** from the Command Palette. If you are
not signed in yet you will be, so this is the only command you need from a cold
start — and it works the other way round too, because
[**Sign In**](signing-in.md) connects once it has signed you in. A progress
notification appears while the session opens, and an information message names
the profile you are connected to when it is ready.

Connecting is worth understanding on its own, because almost everything that can
go wrong between an editor and a deployment goes wrong here rather than later.
Once you have a session, [Running Python](running-python.md) is what you do with
it.

## Why the session is worth keeping

The interpreter has state — your imports, your variables, the DataFrame you spent
four minutes building. That state lives in the session, so it survives from one
run to the next in the same way a notebook kernel does, and it dies with the
session.

That is why Connect survives as a command of its own even though signing in now
does it for you: a session you cannot see is a session you cannot deliberately
keep, and the state in it is the expensive part. What changes is when you reach
for it. Connect is for *re*connecting — after a session has timed out, after
switching profile, after ending one deliberately — rather than for getting
started.

## One session per folder, per profile

The session is remembered against the **workspace** you are in and the
**profile** you are connected with. Two consequences follow, and both are
deliberate.

**Reloading the window reconnects rather than restarts.** Reload, or close the
folder and reopen it later the same day, and the extension reattaches to the
session it opened before — same interpreter, same variables. Your Python state is
not a casualty of an extension update.

**Two windows on the same folder share one session.** They are the same
workspace, so they get the same interpreter, and a variable set in one is visible
in the other. If you want two independent namespaces, open two different folders.

Two *profiles*, on the other hand, are always separate: a test deployment and a
production one can hold a session each at the same time, and connecting to one
does not disturb the other. Connecting names the account for the deployment the
active profile points at, so switching profile and connecting again signs you in
to the right place — or, if you have never signed in to that deployment, takes
you straight to its sign-in rather than offering you the account you already have
for a different one.

The remembered session id is treated as a hint rather than a fact. The extension
tries it, and if the session has ended in the meantime it opens a new one and
carries on without asking you anything — after a reload the answer would always
be yes, and a prompt whose answer is always yes is a click, not a question.

## Sessions end on their own

An idle compute session is reaped by the deployment after **fifteen minutes**.
That is Viya's default, and your administrator may have changed it.

When that happens, your Python state is gone: the next connect opens a fresh
interpreter with nothing in it. There is no warning beforehand.

To keep a session longer, run **Python on Viya: Set Session Idle Timeout**
(it is also in the Commands view). It asks whether the timeout is for the
active connection profile or for all of them, then for the minutes a session
may sit idle, up to 480 (eight hours). `120`, for instance, lets a session
survive a two-hour meeting. The extension asks Viya for that timeout when it
starts a session, and no administrator role is needed.

A profile's own timeout wins. The one for all profiles, the
`pythonOnViya.session.idleTimeoutMinutes` setting, covers every profile without
its own. `0` keeps the deployment's own timeout; an empty answer clears the
value. **Add Connection Profile** and **Edit Connection Profile** ask for a
profile's timeout too.

The timeout applies to the next session started, so the command offers to
**Disconnect** for you. Disconnecting ends the current session and its Python
variables; the next run starts a new one. The **Python on Viya** log says what the server applied
and whether it came from the profile or the setting. If the server applied less
than you asked for, the log says so.

Ask only for what you need: an idle session still holds a SAS process and its
memory on the server.

**Python on Viya: Disconnect from SAS Viya** ends the session immediately. Worth
running when you are finished for the day rather than leaving it to time out,
because a session that is up is a licensed process on your deployment whether or
not anyone is using it.

Closing the editor does **not** end the session, on purpose. Reconnecting after a
reload and reaping on exit are contradictory, and the fifteen-minute timeout
already covers the case you actually meant.

## Compute contexts

A compute session is started from a **compute context**, which is your
administrator's template for what a SAS process gets: which server, which
options, what is on the path. Set `context` on the profile if you know which one
you want.

If you have not set one, the first connect lists the contexts your deployment
offers and asks. Your answer is written back to the profile **once a session has
actually started on it**, so the question is asked once rather than at every
connect — check `settings.json` afterwards if you want to see what it chose.
Dismissing the picker cancels the connect and changes nothing, and so does
picking a context that turns out not to work: you are asked again next time
rather than being pinned to it.

Not every context can run Python. The Python interpreter has to be configured on
the SAS server behind it, and a context whose server has none will connect
happily and fail when you try to run something. If in doubt, ask whoever
administers the deployment which context is the right one.

## When it does not work

**Connect does not appear in the Command Palette.** A command that is currently
unavailable is left out of the palette rather than shown greyed, so a missing
entry is the normal way this looks. Either no connection profile exists yet — run
**Python on Viya: Add Connection Profile** — or the folder is not trusted, or you
are already connected.

**"Select a SAS Viya connection profile before connecting."** Profiles exist but
none is active in this window. Run **Python on Viya: Switch Connection Profile**.

**"The account chosen is not the one … uses."** Rare, and it means one thing:
two profiles point at the *same* deployment, so an account cannot tell them
apart and VS Code answered with the other one's session. Run **Python on Viya:
Switch Connection Profile** to the profile that account belongs to, or give the
two profiles different deployments. The extension refuses rather than opening a
session on a deployment you did not select.

**"SAS Viya did not offer that operation to your account here."** Seen at
connect time when the context you picked exists and you can see it, but the
response listing it did not include a way to start a session with it. Two
readings fit, and the message gives you both because the response it came from
cannot tell them apart: your account may be allowed to list that context without
launching it, or this deployment may not support the operation at all. Connect
again and pick a different context; nothing was written to your profile, and
asking your administrator for permission on the context you wanted is the other
way out. The **Python on Viya** log names the relation that was missing and the
resource it was missing from.

Worth knowing if it happens to you once and then stops: this has been seen on
the same context minutes apart, and a later probe could not reproduce it in
twenty-one reads. What that probe did establish is that SAS Viya composes the
set of links per response, so a missing one describes the answer your account
received rather than a capability your deployment lacks — which is why the
message no longer blames the deployment. If you can make it happen repeatably,
the **Python on Viya** log records the request it acted on and is worth
attaching to a report.

**"This deployment offers no compute contexts you can see."** The deployment
answered, and it listed nothing you are allowed to use. This one is for your
administrator: a Viya account with no compute context is an entitlement problem,
not a configuration mistake at this end.

**Nothing happens after you press Cancel.** Intended. A cancelled request and an
unreachable deployment are indistinguishable on the wire, so the extension says
nothing rather than telling you your deployment is down when you are the one who
stopped it.

**Connecting fails and the message names a status code.** The log has the
deployment's own wording, the request that failed and the correlation id your
administrator will ask for. Run **Python on Viya: Show Log**.

**Nothing works in an untrusted workspace.** Connecting requires a trusted
folder, for the same reasons [signing in](signing-in.md) does and more directly:
the folder names the deployment, and connecting starts a process on it under your
identity. The command is not offered, and asking for it anyway is refused with a
message pointing at **Workspaces: Manage Workspace Trust**. See
[ADR-0002](adr/0002-workspace-trust-posture.md).

## What is not here yet

**Viya 3.5.** Not supported — see
[ADR-0022](https://github.com/Shai-Alit/sas-py-vscode/blob/main/docs/adr/0022-drop-viya-35-support.md).

## Where the details are

The reasoning behind one session per workspace and profile — including the
alternatives that were rejected and the live-deployment measurements that
rejected them — is in
[ADR-0012](adr/0012-compute-session-lifetime-and-storage.md).
