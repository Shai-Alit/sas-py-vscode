# Connection profiles

A connection profile tells the extension which SAS Viya deployment to run your
Python on. You need at least one before anything else in the extension does
something useful.

## Creating one

Open the Command Palette and run **Python on Viya: Add Connection Profile**. You
will be asked for five things, and only the first two are required.

**Profile name.** Whatever you want to see in the status bar — `Production`,
`Dev sandbox`, a customer's name. Names have to be unique, and two profiles that
differ only in capitalisation count as the same name. That restriction exists
because `Prod` and `prod` sitting next to each other in a picker is a mistake
worth preventing rather than diagnosing.

**Endpoint.** The address of the deployment, for example
`https://viya.example.com`. You can leave the scheme off and it will be filled in
as HTTPS. A trailing slash is trimmed. Three things are refused outright:

- **Plain HTTP to anything but a loopback address.** Every request carries an
  access token in a header, and over HTTP that token is readable by anything on
  the network path. `http://localhost:8080` is accepted, because there is no
  network path to listen on.
- **A username or password in the URL.** `https://user:secret@viya.example.com` <!-- credential-scan: allow an illustration of the shape this rule refuses -->
  puts a credential into a settings file. Sign-in prompts are for credentials.
- **A query string or fragment.** These are never part of a deployment's address
  and almost always mean a whole browser URL was pasted in.

**Compute context** (optional). The name of the SAS compute context to run in.
Leave it empty if you do not know it: the first time you connect, the extension
lists the contexts your deployment offers, asks which one you want, and writes
your answer back here. See [Connecting to Viya](connecting.md).

**Session idle timeout** (optional). How many minutes a session for this
profile may sit idle before SAS Viya ends it, up to 480. Leave it empty to use
the `pythonOnViya.session.idleTimeoutMinutes` setting, which keeps the
deployment's own timeout (about fifteen minutes) unless you have changed it.
`0` keeps the deployment's own timeout even when that setting is changed. In
the JSON the field is `idleTimeoutMinutes`. See
[Sessions end on their own](connecting.md#sessions-end-on-their-own).

**OAuth client ID** (optional). If you enter one you are then asked for the
client secret, and that prompt is masked.

On **Viya 4 2022.11 and later**, leave both empty. Those deployments register a
built-in public client called `vscode`, and that is what this extension uses.
You do not need an administrator to set anything up.

On **Viya 4 2022.10 and earlier**, there is no such client, and you do need
one: ask your Viya administrator to register a client with the
`authorization_code` and `refresh_token` grant types, then put the ID here and
the secret in the prompt that follows.

Both of those are
[SAS's documented behaviour](https://github.com/sassoftware/vscode-sas-extension/blob/main/website/docs/Configurations/Profiles/viya.md)
for their own extension rather than something this project has yet confirmed
against a deployment of each generation. If the empty-field path fails on a
deployment you believe is 2022.11 or later, that is worth reporting — it means
this page is wrong, not that you did something wrong.

## Where things are stored

Profiles live in the `pythonOnViya.connectionProfiles` setting, keyed by name.
You can read them, edit them by hand, and check them into a workspace file.

The client secret is not there. It goes into the editor's own secret storage,
which is backed by your operating system keychain, and there is no setting that
will ever contain it. A settings file is a file people commit to version control,
paste into issues, and show on a screen share; a credential in one is a
credential you have to rotate later.

Because the secret is stored separately, copying a profile to another machine
moves the endpoint and the context but not the secret. You are prompted for it
once on that machine.

## Editing by hand

The setting is schema-checked, so the settings editor will complete field names
and flag unknown ones. A minimal profile is just an endpoint:

```json
{
  "pythonOnViya.connectionProfiles": {
    "Production": {
      "endpoint": "https://viya.example.com",
      "context": "SAS Job Execution compute context"
    }
  }
}
```

Two fields are filled in for you if you leave them out. `version` records the
shape of the profile so that a future release can migrate it; a profile whose
version is *newer* than your installed extension understands is refused with a
message saying so, rather than being read halfway. `id` is a stable identifier
used to key the stored secret, which is why renaming a profile does not make you
sign in again.

A profile the extension cannot read is skipped on its own — the rest of the list
still works, and the reason for the skip is written to the log. Run **Python on
Viya: Show Log** to see it. Nothing in the extension rewrites your settings file
behind your back, so a typo stays a typo until you fix it.

## Setting up every new session

Two optional fields on a profile shape the SAS session it starts. Neither has a
prompt; you edit them in `settings.json`.

```json
{
  "pythonOnViya.connectionProfiles": {
    "Production": {
      "endpoint": "https://viya.example.com",
      "sasOptions": ["YEARCUTOFF=1950", "NONUMBER"],
      "autoExec": [
        { "type": "line", "line": "libname mylib '/data/shared';" },
        { "type": "file", "filePath": "C:/Users/me/sas/startup.sas" }
      ]
    }
  }
}
```

**`sasOptions`** are SAS system options set for the session. Write them as
`NAME=VALUE`, `NAME VALUE`, or a bare switch like `NONUMBER`; the extension sends
the form the compute service actually applies. Your options are applied after
the extension's own (`PAGESIZE MAX`), so you can override one: if an option
appears twice, the later setting wins (checked against a live Viya 4
deployment).

**`autoExec`** is SAS code run once when the session starts, in the order
listed. An entry is either a `line` of SAS, or a `file` on this machine whose
lines are run (use an absolute path). A file that cannot be read is skipped, and
you are told which one.

Two things to know:

- **They apply to a *new* session only.** The extension reattaches to a session
  it already has (they live for about 15 minutes when idle, unless you
  set a longer idle timeout), and that session
  keeps what it started with. After editing either field, run **Python on Viya:
  Disconnect** and connect again.
- **An autoExec statement that errors does not stop the session.** The
  session starts, later lines still run, and you get a message saying the
  session reported an error while running startup code, quoting the first
  `ERROR` or `WARNING` line from the session's SAS log. Every such line (up to
  20) is written to the **Python on Viya** log. The statement that caused it
  is not repeated there, since it is your own autoExec text and could hold a
  password; match the error to your lines by what it says. The error may also
  come from your site's own startup code, which runs first.

The SAS extension's profiles use the same two fields, so **Import Connection
Profiles** carries them across.

## Python that runs before your code

**`pythonStartup`** is Python run before your own code, so the imports and
names it defines are always there. It has the same entry shape as `autoExec`:
a `line` of Python, or a `file` on this machine.

```json
"pythonStartup": [
  { "type": "line", "line": "import pandas as pd" },
  { "type": "file", "filePath": "C:/Users/me/viya/startup.py" }
]
```

It runs when a session starts, and again after every restart. **Run File**
and **Reset Python State** both restart the interpreter, so a snippet run
only once would be gone by your first Run File; this one comes back each
time. A Run Selection, a notebook cell or an interactive-window cell does not
restart anything, so it builds on the snippet like any other earlier run.

Three things to know:

- **Its printed output is not shown.** It runs on every Run File, so its
  `print` output would repeat above every run. Figures and files are not
  held back the same way: a figure it shows with `SAS.show()` or
  `SAS.pyplot()`, or a `.png` or `.html` file it writes to the session's
  working directory, appears with the output of every run that runs the
  snippet, as if your code had made it, and the file is deleted afterwards.
  Keep the snippet to imports and definitions.
- **If it raises, your code still runs.** The run's output ends with one line
  saying the startup snippet failed, with its exception. The full traceback is
  in the **Python on Viya** log. **Reset Python State** reports the failure as
  its own error.
- **It is read each time the profile connects**, including when the
  extension reattaches to a session it already has. After editing it, a
  **Developer: Reload Window**, or disconnecting and connecting again, picks
  up the change for the next restart.

## Where the SAS Server view starts

The [SAS Server](browsing-sas-server.md) view starts at the server's root,
`/`. Two fields change that:

```json
"fileNavigationRoot": "CUSTOM",
"fileNavigationCustomRootPath": "/mnt/shared/project"
```

`fileNavigationRoot` is `USER` (the default), `SYSTEM` or `CUSTOM`. `USER`
and `SYSTEM` both start at `/`, as the SAS extension does. `CUSTOM` starts at
`fileNavigationCustomRootPath`; a path without a leading `/` is read from
`/`. Any other value for `fileNavigationRoot` is refused, so the profile is
not loaded until it is fixed.

If the compute context your profile uses sets either one as an attribute,
the context's settings are used instead of the profile's.

The SAS extension's profiles use the same two fields, so **Import Connection
Profiles** carries them across.

## Choosing which profile is active

There are two levels, and the difference matters if you work in more than one
window.

`pythonOnViya.defaultProfile` is a setting naming the profile a window starts on.
It is the one a machine setup script, a dotfiles repository or a checked-in
`.code-workspace` file can rely on.

**Python on Viya: Switch Connection Profile** overrides that for the current
workspace only. So you can point one window at a development deployment and
another at production without either affecting the other, and without editing a
file. The picker offers **Use the default** to drop back.

If you have exactly one profile, it is used without your having to choose.

The status bar shows what the current window resolved to. When nothing resolves,
it says so and takes you to the picker.

## Importing from the SAS extension

If you already use the [SAS extension for Visual Studio
Code](https://marketplace.visualstudio.com/items?itemName=SAS.sas-lsp), run
**Python on Viya: Import Connection Profiles from the SAS Extension**. It reads
that extension's profiles, shows you the ones that can be used here, and copies
the ones you select.

A few things are worth knowing about what it will and will not do.

It only imports Viya connections. The SAS extension also supports SSH, COM and
IOM connections, which are all SAS 9 transports — this extension does not support
SAS 9, so those are listed as skipped with the reason.

It never modifies the SAS extension's settings, and it does not share them.
Adding or editing a profile here has no effect on that extension, and vice versa.
That separation is deliberate and the reasoning is written up in
[ADR-0007](adr/0007-connection-profile-storage.md).

Secrets are not copied. The editor's secret storage is per-extension and cannot
be shared between two extensions, so you are asked for the client secret the
first time you connect. This is a platform limitation and not a choice.

If a profile name is already in use here, the imported one gets ` (SAS)`
appended rather than overwriting yours.

## In an untrusted workspace

Profile management works in a folder you have not trusted: you can add, edit and
switch profiles. Connecting, reading the stored secret and executing code all
require trust, because they run code on a remote server under your identity.
Workspace-scoped values for both profile settings are ignored until you trust the
folder. See [ADR-0002](adr/0002-workspace-trust-posture.md).

## Where to next

A profile says *where*. [Signing in](signing-in.md) covers getting a session
against it, [Connecting to Viya](connecting.md) what that session is, and
[Running Python](running-python.md) what you do with it. The reference tables
for every setting and command are generated from the manifest in
[Settings](reference/settings.md) and [Commands](reference/commands.md).
