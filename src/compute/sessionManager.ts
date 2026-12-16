// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * The one place a compute session is connected, reconnected and let go of.
 *
 * Everything 2a-i built is pure and knows nothing about VS Code; this is the
 * shell that gives it a profile, a token, a memento and a progress bar. Later
 * slices ask this class for a session rather than creating one, which is the
 * whole point: upstream keeps its connection in a process-global mutable
 * singleton, so a second profile in the same window overwrites the first, and a
 * feature we already ship — two profiles, live at once — is foreclosed by it.
 * Here the live sessions are a map keyed by profile id.
 *
 * ## Connect is three outcomes, not two
 *
 * Reattached, created, or nothing. "Nothing" is a first-class result and is
 * returned as `undefined` rather than thrown, because most of the ways connecting
 * does not happen are ordinary: the user cancelled, the folder is untrusted, no
 * profile is selected. Each of those has already been said to the user by the
 * time this returns.
 *
 * ## The token is borrowed, never stored
 *
 * It comes from `vscode.authentication.getSession`, and it comes from there on
 * *every request* — `ComputeClientConfig.token` is a function for exactly this
 * reason. A compute session outlives the access token that created it (900
 * seconds of idle life against a token measured in minutes), so a client holding
 * a string would start failing with 401s that a refresh has already fixed.
 * Nothing here reads `SecretStorage`; slice 1c owns credentials and this asks it.
 *
 * ## The generation is asked once, and only once it can be asked honestly
 *
 * A connection carries the dialect the deployment will be spoken to in, and
 * stage-1 probing runs in {@link ComputeSessionManager.hold} — after a session
 * exists, never before. That ordering is the control `src/dialects/probe.ts`
 * documents as its precondition rather than checking for itself. The answer is
 * cached per profile, so reconnecting does not re-ask.
 *
 * ## The submission guard is a seam, not a submitter
 *
 * {@link ComputeSessionManager.startSubmission} and
 * {@link ComputeSessionManager.endSubmission} are the whole of what this slice
 * (3a-ii) owes 3a's run path: finding 27's "refuse rather than queue" needs
 * something to refuse against, and finding 29 leaves what a *second* submission
 * arriving mid-run actually does to a session unobserved — untested is not the
 * same as safe, and finding 33 already showed one way a session can be left
 * reporting `completed` on every later job while doing nothing at all. This is
 * the client-side refusal, taken deliberately rather than discovered.
 *
 * It is a raw start/end pair rather than a wrapping `submit(profileId, run)`
 * helper, on purpose: ADR-0017's log-streaming pump is "self-driving," and
 * nothing here yet knows whether that pump is a single awaited `Promise`, an
 * async generator, or something event-shaped. A wrapping helper would have to
 * guess that shape today and likely guess wrong; a bare pair lets 3a bracket
 * whatever the pump turns out to be with its own `try`/`finally`. What is
 * deliberately not here yet is the job poll itself — finding 28's `wait` +
 * `If-None-Match` pairing needs a job to poll, and that lands with the run path
 * in 3a. What this slice owes it, beyond the guard, is the seam it hangs off,
 * which is {@link ComputeConnection}.
 */

import * as vscode from "vscode";

import { AUTH_PROVIDER_ID } from "../auth/authProvider";
import { isSignInCancelled } from "../auth/cancellation";
import { accountForEndpoint } from "../auth/identity";
import { getSessionOptions, type AuthRequest } from "../auth/sessionRequest";
import type { HttpTransport } from "../auth/transport";
import { probeCadence } from "../dialects/probe";
import {
  deploymentFromSignal,
  resolveDialect,
  type CadenceSignal,
  type DialectResolution,
} from "../dialects/resolve";
import type { ViyaProfile } from "../profile/model";
import {
  buildSessionOptions,
  resolveAutoExecLines,
  resolvePythonStartup,
} from "../profile/sessionSetup";
import type { ProfileStore } from "../profile/store";
import { bindingMatches, type SessionBinding } from "./binding";
import type { SessionBindingStore } from "./bindingStore";
import { abortOn, type CancellationLike } from "./cancellation";
import {
  createComputeClient,
  type ComputeClient,
  type ComputeClientConfig,
  type ComputeFailure,
} from "./client";
import { listContexts, resolveContext } from "./contexts";
import {
  type IdleTimeoutSource,
  isRefusedIdleTimeout,
  MAX_IDLE_TIMEOUT_MINUTES,
  resolveIdleTimeout,
} from "./idleTimeout";
import { followLogPage, type LogLine, readSessionLogPage } from "./job";
import { localiseComputeProblem } from "./messages";
import { describeComputeProblem } from "./problems";
import {
  attachSession,
  createSession,
  deleteSession,
  waitWhilePending,
  type ComputeSession,
} from "./session";
import {
  selectStartupDiagnostics,
  type StartupDiagnostics,
} from "./startupLog";

/**
 * The three things this needs from the profile store.
 *
 * Narrowed for the same reason `ProfileStorageContext` is: a test can satisfy
 * three members, and it cannot satisfy a `ProfileStore` without a settings file
 * and a configuration listener. It also says, in the type, that connecting reads
 * the active profile and writes back exactly one field.
 *
 * `get` rather than `activeName`: the write-back happens after a round trip, and
 * by then "the active profile" is a different question from "the profile this
 * connect was for". See {@link ComputeSessionManager.rememberContext}.
 */
export type ComputeProfileSource = Pick<
  ProfileStore,
  "active" | "get" | "upsert"
>;

/**
 * A live compute session, and everything needed to keep talking to it.
 *
 * The client travels with the session rather than being rebuilt per call,
 * because it carries the deployment root and the token function — both of which
 * belong to the profile this session was opened for, and neither of which a later
 * slice should have to reassemble correctly.
 */
export interface ComputeConnection {
  readonly profileId: string;
  readonly profileName: string;
  readonly context: string;
  readonly client: ComputeClient;
  /**
   * Which generation this deployment is, how sure we are, and why.
   *
   * Never absent, because `resolveDialect` is total: a probe that answered
   * nothing still yields the Viya 4 dialect with `certain: false`, which is the
   * fail-soft behaviour §2.3 asks for. Callers that must not act on a guess read
   * `certain`; callers that just need to talk to the deployment reach straight
   * through to `.dialect` and ignore it.
   *
   * The resolution rather than the bare `Dialect`, and `generation` rather
   * than `dialect`, for the same reason. `certain` is the supported way to ask
   * "was this determined?", and the alternative — inspecting
   * `dialect.deployment.kind` — is version branching wearing a different hat.
   * The name puts it inside `no-restricted-syntax`'s net, so a later slice that
   * reaches for `connection.generation === …` is told where that belongs.
   */
  readonly generation: DialectResolution;
  /** As last read. A state is a fact about a moment; re-read before acting on it. */
  readonly session: ComputeSession;
  /**
   * Whether this connect created {@link session} rather than reattaching to
   * it. A created session's interpreter has never run the profile's Python
   * startup snippet; a reattached one keeps the namespace it had (ADR-0041).
   */
  readonly sessionCreated: boolean;
  /**
   * The profile's `pythonStartup`, resolved when this connection was made,
   * or `undefined` when there is none (ADR-0041). Resolved on reattach too,
   * so an edit takes effect at the next connect.
   */
  readonly pythonStartup: Uint8Array | undefined;
}

/**
 * The ports this class would otherwise reach for on the `vscode` namespace.
 *
 * Every one of them is here for the same reason `AuthProviderDeps` exists: the
 * integration host cannot be made untrusted, cannot be signed in to a real
 * deployment, and cannot be asked to answer a modal. A gate whose closed branch
 * never executes is a comment, so the gates are injectable and the tests close
 * them.
 */
export interface ComputeSessionDeps {
  /** Defaults to {@link vscode.workspace.isTrusted}. */
  isTrusted?: (() => boolean) | undefined;
  /** Defaults to `vscode.authentication.getSession` for this provider. */
  authSession?:
    | ((
        request: AuthRequest,
      ) => Thenable<vscode.AuthenticationSession | undefined>)
    | undefined;
  /**
   * Defaults to `vscode.authentication.getAccounts` for this provider.
   *
   * Read once per connect, to work out which account the active profile's
   * deployment is already signed in to. Never called per request: the answer
   * travels with the connection instead.
   */
  accounts?:
    | (() => Thenable<
        readonly vscode.AuthenticationSessionAccountInformation[]
      >)
    | undefined;
  /** Defaults to {@link createComputeClient}. */
  createClient?: ((config: ComputeClientConfig) => ComputeClient) | undefined;
  /**
   * The HTTP transport every compute client this manager builds should use.
   * Defaults, via {@link ComputeClientConfig.transport}, to
   * {@link nodeHttpTransport}. `src/extension.ts` passes one carrying the
   * `pythonOnViya.userProvidedCertificates` CA agent (slice 5d-i) so a
   * deployment behind a private certificate authority is reachable for running
   * Python, not only for signing in.
   */
  transport?: HttpTransport | undefined;
  /** Defaults to `vscode.window.withProgress`. */
  withProgress?:
    | (<T>(
        title: string,
        run: (token: CancellationLike) => Promise<T>,
      ) => Thenable<T>)
    | undefined;
  /** Defaults to `vscode.window.showQuickPick`. */
  pick?:
    | ((
        items: readonly string[],
        title: string,
      ) => Thenable<string | undefined>)
    | undefined;
  /** Defaults to `vscode.window.showInformationMessage`. */
  inform?: ((message: string) => void) | undefined;
  /** Defaults to `vscode.window.showErrorMessage`. */
  report?: ((message: string) => void) | undefined;
  /**
   * Defaults to reading `pythonOnViya.session.idleTimeoutMinutes`, the
   * timeout for every profile that sets none of its own. Read once per new
   * session, and only when the profile sets no `idleTimeoutMinutes` (the
   * profile wins, Sean 2026-12-16), so a changed value applies to the next
   * session created; a reattached session keeps the timeout it was created
   * with.
   */
  idleTimeoutMinutes?: (() => unknown) | undefined;
}

/**
 * The SAS system option sent for every session this extension creates.
 *
 * Suppresses the periodic page-break banner ("The SAS System <date> <time>")
 * a SAS log inserts every `PAGESIZE` lines. Added 2026-08-28 (Phase 3's 3f
 * slice) — `logFilter.ts`'s own doc comment (finding 63) already named this
 * as the other half of the banner-bleed defect the log filter alone cannot
 * fully close, since a banner arrives as its own atomic, already-typed log
 * line no filter decision changes the timing of. `MAX` rather than a
 * specific number: a finite `PAGESIZE` just moves the banner further apart,
 * and there is no value in it appearing at all for an interactive Python
 * session with no pages to break.
 *
 * **Written `PAGESIZE MAX`, with a space, since 11e (Finding 11.7).** The
 * `PAGESIZE=MAX` form this constant shipped with is accepted and silently not
 * applied — a probe on `verde` read `PAGESIZE` back as 60 — so the option was
 * never actually in effect before this fix.
 */
const SESSION_OPTIONS = ["PAGESIZE MAX"];

/** Lines asked for per page of a session's log after a startup error. Finding
 * 12.11's whole startup log was 172 lines, so one page nearly always does. */
const STARTUP_LOG_PAGE_LIMIT = 1000;

/** Pages of a session's log read after a startup error, at most. */
const MAX_STARTUP_LOG_PAGES = 10;

/**
 * Names where a session's idle timeout came from, for the log: the profile
 * by name, or the setting by its id, so a user knows which one to change.
 */
function idleSourceLabel(
  source: IdleTimeoutSource | undefined,
  profileName: string,
): string {
  return source === "profile"
    ? vscode.l10n.t('connection profile "{0}"', profileName)
    : "pythonOnViya.session.idleTimeoutMinutes";
}

/** {@link ComputeSessionDeps.idleTimeoutMinutes}'s default. */
function readIdleTimeoutSetting(): unknown {
  return vscode.workspace
    .getConfiguration("pythonOnViya")
    .get<unknown>("session.idleTimeoutMinutes");
}

export class ComputeSessionManager implements vscode.Disposable {
  /** Keyed on profile id. Two profiles may hold sessions at the same time. */
  private readonly live = new Map<string, ComputeConnection>();

  /**
   * Profile ids that currently have a submission in flight.
   *
   * Keyed like {@link live}, and deliberately independent of it: a session
   * being reattached or torn down is a different question from whether a job
   * is running in it, and this class answers both without conflating them.
   * Nothing here clears an entry on {@link disconnect} or {@link dispose} — see
   * those methods' own comments for why that is deliberate rather than an
   * omission.
   */
  private readonly busySubmissions = new Set<string>();

  /**
   * What stage-1 probing determined for a profile, so it is asked once.
   *
   * Keyed on profile id like {@link live}, but deliberately **outlives** the
   * connection: reconnecting after a fifteen-minute idle reap does not make the
   * deployment a different generation, and re-probing on every connect would be
   * two round trips to re-learn a fact that changes about once a quarter.
   *
   * The endpoint is stored alongside because the id is not enough. A profile is
   * a settings entry the user edits in place — repoint one at a different
   * deployment, keep its id, and a cache keyed on the id alone would answer for
   * the deployment it used to name. `rememberContext` guards the same edit for
   * the same reason.
   *
   * Only `certain` resolutions are recorded; see {@link generationFor}. Nothing
   * clears this deliberately: a deployment upgraded from one cadence to the next
   * while the window is open reports the old release until the window is
   * reloaded, which is the cost of not re-probing and is a fair one — the
   * release is used to pick behaviour, not to display a version to the user.
   */
  private readonly generations = new Map<
    string,
    { endpoint: string; resolution: DialectResolution }
  >();

  /**
   * The connect currently running for each profile, so a second invocation
   * *for the same profile* joins it rather than starting a competing session.
   *
   * Keyed by profile id — unlike the single field this used to be. **Fixed
   * 2026-08-28 (Phase 3's 3f slice):** an un-keyed field let an unrelated
   * connect for profile B, arriving while profile A's own connect was still
   * awaiting its interactive sign-in, join A's promise and receive A's
   * connection back, mislabeled as B's. Found while investigating a
   * 2026-08-27 manual-test-pass report of a run appearing to execute against
   * the wrong profile after a mid-run profile switch; this fix does not
   * itself establish that it explains that report, but it is a real defect
   * in the same neighbourhood and worth closing regardless of whether it was
   * the actual cause that day.
   *
   * Without this, double-clicking the status bar starts two sessions and the
   * second overwrites the first in `live` — leaving a SAS process running that
   * nothing holds a reference to, until the 900-second timeout reaps it.
   */
  private readonly connecting = new Map<
    string,
    Promise<ComputeConnection | undefined>
  >();

  constructor(
    private readonly profiles: ComputeProfileSource,
    private readonly bindings: SessionBindingStore,
    private readonly log: vscode.LogOutputChannel,
    private readonly deps: ComputeSessionDeps = {},
  ) {}

  /** The session this window holds for a profile, without opening one. */
  current(profileId: string): ComputeConnection | undefined {
    return this.live.get(profileId);
  }

  /**
   * Drops a profile's cached connection without touching the server or the
   * persisted binding — for when a caller has *independently* learned the
   * session is actually gone (`procPython.ts`'s `translate()`, the
   * `backend-gone` `BackendProblem`) and this window's own belief that it
   * still holds one is simply wrong.
   *
   * Added 2026-08-28 (Phase 3's 3f slice). `open()`'s own reattach path
   * already handles a dead session the *next* `connect()` discovers on its
   * own (a clean `404`, read as `session-gone`, clears the binding and
   * creates a fresh session). What that path cannot reach is `connect()`'s
   * own fast path, above — `runConnect()`'s `held !== undefined` check — which
   * trusts a `live` entry forever once one exists and never asks the server
   * again on its own. A session that dies between two `connect()` calls (an
   * idle reap, a sign-out that revoked the token underneath it) is invisible
   * to that fast path, and to `pythonOnViya.connected`'s own reading of
   * `live`, until something that actually tried to use the connection tells
   * this manager to let it go. This is that call.
   */
  forget(profileId: string): void {
    this.live.delete(profileId);
  }

  /** Whether a profile currently has a submission in flight. */
  isBusy(profileId: string): boolean {
    return this.busySubmissions.has(profileId);
  }

  /**
   * Claims the right to submit for a profile, refusing a second claim over one
   * already held.
   *
   * Returns `true` and marks the profile busy, or returns `false` — without
   * changing anything — if a submission for this profile is already running.
   * There is no queueing arm: finding 27 measured a session's own state
   * settling back to `idle` once a job finishes, and finding 29 never
   * exercised what a second job arriving *before* that happens does to it, so
   * this refuses rather than guessing that it would be safe to wait and try
   * again.
   *
   * @returns `false` means the caller must not submit and should tell the user
   *   why, the same way every other refusal in this class does (see
   *   {@link fail}). It is not this method's job to report it: unlike
   *   {@link connect}, which owns its own failure messages end to end, a
   *   submission's message benefits from naming what is running — a job id, a
   *   file — which only 3a's run path has.
   * @remarks A caller that receives `true` owes exactly one
   *   {@link endSubmission} call for it, including on a thrown or rejected run
   *   — a bare call without a `try`/`finally` around the work leaks the claim
   *   for the rest of the window's life.
   */
  startSubmission(profileId: string): boolean {
    if (this.busySubmissions.has(profileId)) return false;
    this.busySubmissions.add(profileId);
    return true;
  }

  /**
   * Releases a profile's submission claim. Idempotent: ending a claim that is
   * not held (already ended, or never started) does nothing rather than
   * throwing, so a defensive `finally` never has to guard the call it makes.
   */
  endSubmission(profileId: string): void {
    this.busySubmissions.delete(profileId);
  }

  /**
   * Connects the active profile, reattaching to this workspace's session when
   * there is one to reattach to.
   *
   * `undefined` means it did not happen and the user has already been told why.
   */
  async connect(): Promise<ComputeConnection | undefined> {
    const active = this.profiles.active();
    if (active === undefined) return await this.runConnect();

    const key = active.profile.id;
    let pending = this.connecting.get(key);
    if (pending === undefined) {
      pending = this.runConnect().finally(() => {
        this.connecting.delete(key);
      });
      this.connecting.set(key, pending);
    }
    return await pending;
  }

  /**
   * Ends the session this window holds, and forgets it.
   *
   * The manual reaper ADR-0012 names. `deactivate` deliberately does **not** do
   * this: persisting an id so a reload can reconnect and destroying the session
   * on exit are contradictory, and a reload is the case the persistence exists
   * for. Fifteen idle minutes is the automatic reaper; this is the one a user
   * asks for by name.
   *
   * It waits for a connect in flight before deciding there is nothing to end.
   * Without that, a disconnect arriving mid-connect finds an empty `live`, says
   * "there is no session", clears a binding that is about to be rewritten, and
   * the connect then finishes and leaves the session running — the user having
   * been told the opposite. The command `enablement` conditions make this hard
   * to reach from the palette, but a keybinding, another extension and a second
   * window all call the command directly, and `connect` already guards the
   * mirror image of this race.
   *
   * **Deliberately does not touch {@link busySubmissions}.** A submission
   * claim is released by whoever holds it, in its own `finally` — disconnecting
   * out from under a running job does not make that job's promise settle any
   * sooner, and the request it is mid-flight on will itself fail once the
   * session is gone, which is what actually ends the claim.
   *
   * `quiet` suppresses only the "there is no session to disconnect"
   * information message — a real failure to end a session it *did* hold is
   * still logged. Signing out (`src/auth/commands.ts`) sets it: a user who
   * ran *Sign Out*, not *Disconnect*, and never opened a compute session in
   * this window should get one confirmation toast, not a second one telling
   * them a thing they did not ask about was already absent.
   */
  async disconnect(options?: { quiet?: boolean }): Promise<void> {
    // Swallowed rather than propagated: a connect that threw has already told
    // the user, and rethrowing it out of *disconnect* would report the wrong
    // command's failure. Read `active` twice, deliberately: once to key which
    // profile's connect to wait for, once again after the wait, in case the
    // active profile changed in between — the same "re-read after a round
    // trip" rule `rememberContext` applies to its own write-back below.
    const waitingOn = this.profiles.active()?.profile.id;
    if (waitingOn !== undefined) {
      await this.connecting.get(waitingOn)?.catch(() => undefined);
    }

    const active = this.profiles.active();
    if (active === undefined) return;

    const held = this.live.get(active.profile.id);
    this.live.delete(active.profile.id);
    await this.bindings.clear(active.profile.id);

    if (held === undefined) {
      // The binding is cleared either way. A window that never attached can
      // still hold a pointer to a session another window started, and "forget
      // it" is what the user asked for.
      if (options?.quiet !== true) {
        this.inform(
          vscode.l10n.t("There is no SAS Viya session to disconnect."),
        );
      }
      return;
    }

    const result = await deleteSession(held.client, held.session);
    if (!result.ok) {
      // A `404` already counted as success inside `deleteSession`, so reaching
      // here means something else — and the session is gone from this window
      // regardless, which is why this is reported rather than reversed.
      this.log.warn(
        vscode.l10n.t(
          "Ending the SAS Viya session did not complete: {0}",
          describeComputeProblem(result.problem),
        ),
      );
      return;
    }
    this.log.info(vscode.l10n.t("Ended the SAS Viya session."));
  }

  dispose(): void {
    // Nothing is torn down on the server. See `disconnect`.
    //
    // A connect in flight is deliberately **not** joined here, which is the one
    // place in this file that does not apply the discipline `connect` and
    // `disconnect` apply to each other. Raised in review and accepted rather
    // than fixed: this runs while the window is closing, so a connect that
    // completes afterwards repopulates a `Map` nothing will read again and
    // rewrites a `workspaceState` key with the id of a session that really was
    // started. Awaiting it would be worse — it delays the window closing on a
    // round trip whose only purpose is to update state that is about to be
    // discarded, and `dispose` is synchronous, so there is nowhere to await it
    // that VS Code would honour. The session itself is not orphaned by this:
    // it is reachable through the binding and reclaimed on the next connect.
    //
    // `busySubmissions` is left alone for the same reason as in `disconnect`:
    // whoever holds a claim releases it themselves, and this instance is being
    // discarded regardless, so there is nothing left to leak it into.
    this.live.clear();
  }

  private async runConnect(): Promise<ComputeConnection | undefined> {
    if (!this.trusted()) {
      this.fail(
        vscode.l10n.t(
          "Connecting to SAS Viya requires a trusted folder. Run Workspaces: Manage Workspace Trust and trust this folder, then try again.",
        ),
      );
      return undefined;
    }

    const active = this.profiles.active();
    if (active === undefined) {
      this.inform(
        vscode.l10n.t(
          "Select a SAS Viya connection profile before connecting.",
        ),
      );
      return undefined;
    }

    const held = this.live.get(active.profile.id);
    if (held !== undefined) return held;

    // Asked for once, interactively, so an unsigned-in user gets the browser
    // flow rather than an error telling them to run another command — and asked
    // *for a named account* whenever this deployment already has one, so a
    // window signed in to two Viyas resumes the right session instead of
    // offering the user a list only one entry of which can work.
    const account = await this.accountFor(active.profile);
    const auth = await this.authSession(
      account === undefined ? { kind: "new" } : { kind: "known", account },
    );
    if (auth === undefined) return undefined;

    // The provider issues one session per profile and its id **is** the profile
    // id, so this compares like with like.
    //
    // This used to be the ordinary outcome of having two profiles, because
    // nothing above named an account and VS Code chose one. It is now the
    // narrow case the account hint cannot reach: **two profiles pointing at the
    // same deployment**. They share an account id — it is keyed on endpoint and
    // user, and neither distinguishes them — so the hint is satisfied by either
    // profile's session and the host may return the other one. There is no
    // option on `getSession` that says "this profile"; the session id is ours
    // and the host does not take it as input. So the check stays, as the last
    // thing between a picked account and a compute session started under it.
    if (auth.id !== active.profile.id) {
      this.fail(
        vscode.l10n.t(
          'The account chosen is not the one "{0}" uses. Run Python on Viya: Switch Connection Profile to change which deployment this folder uses.',
          active.name,
        ),
      );
      return undefined;
    }

    // `auth.account`, not the hint: the hint may have been absent, and after an
    // interactive sign-in this is who was actually signed in as.
    const client = this.clientFor(active.profile, auth.account);

    const context = await this.contextFor(active.profile, client);
    if (context === undefined) return undefined;

    const connection = await this.withProgress(
      vscode.l10n.t("Connecting to SAS Viya…"),
      async (token) => {
        const bridge = abortOn(token);
        try {
          return await this.open(active, context, client, bridge.signal, token);
        } finally {
          bridge.dispose();
        }
      },
    );

    // Only once a session has actually started on it. Writing the pick before
    // the attempt — which is what this did until 2026-08-15 — pins the profile
    // to a context that does not work, and because a profile *with* a context
    // never reaches the picker, the user cannot choose again from inside the
    // editor. Observed against a live deployment: a context offering no
    // `createSession` link was picked, failed, and every later connect failed
    // the same way while the picker stayed out of reach.
    if (connection !== undefined && active.profile.context === undefined) {
      await this.rememberContext(active.name, active.profile, context);
    }
    return connection;
  }

  /**
   * Records the picked context on the profile, so it is asked once.
   *
   * Written through the profile store, so it lands wherever the user's own
   * profile setting lives rather than in a target they cannot see.
   *
   * The name is the one captured when the connect started, and the profile under
   * it is re-read and checked before anything is written. Both halves matter, and
   * an earlier version of this got the pairing wrong in a way review caught: it
   * carried the profile it connected with but asked the store which name was
   * active *now*. Switch Connection Profile during a connect and those two
   * describe different profiles, so the write lands the old profile's endpoint
   * and id under the new profile's name — silently, and destroying the profile
   * the user just switched to.
   *
   * Re-reading is not only a safety check. Whatever else changed under that name
   * while the round trip was in flight is spread through, so an edit made during
   * the connect survives instead of being reverted to the copy this started with.
   * If the profile has since been renamed, removed, pointed at a different
   * deployment, or given a context by hand, nothing is written at all: a context
   * is only meaningful against the deployment it was listed from, and none of
   * those profiles is the one that was connected to.
   *
   * The lesson, third time of asking (see {@link contextFor} and the
   * cancellation check before it): a value that was true when the work started
   * is not a fact about the world when the work finishes.
   */
  private async rememberContext(
    name: string,
    profile: ViyaProfile,
    context: string,
  ): Promise<void> {
    const current = this.profiles.get(name);
    if (current === undefined) return;
    if (current.id !== profile.id) return;
    if (current.endpoint !== profile.endpoint) return;
    if (current.context !== undefined) return;
    await this.profiles.upsert(name, { ...current, context });
  }

  /**
   * Reattach if we can, create if we cannot.
   *
   * The order is the decision ADR-0012 records: the stored id is used, not
   * checked. A `404` is the answer to "is it still there", it costs the same
   * round trip as any probe would, and finding 29 measured it as the *only*
   * shape a dead session produces.
   */
  private async open(
    active: { name: string; profile: ViyaProfile },
    context: string,
    client: ComputeClient,
    signal: AbortSignal,
    token: CancellationLike,
  ): Promise<ComputeConnection | undefined> {
    const { profile } = active;
    const stored = this.bindings.read(profile.id);

    if (stored !== undefined && bindingMatches(stored, context)) {
      const attached = await attachSession(client, stored.id, { signal });
      if (attached.ok) {
        this.log.info(
          vscode.l10n.t("Reconnected to the SAS Viya session for this folder."),
        );
        return await this.hold(
          active,
          context,
          client,
          attached.value,
          false,
          signal,
        );
      }
      if (attached.problem.code !== "session-gone") {
        this.reportFailure(attached, token.isCancellationRequested);
        return undefined;
      }
      // Ordinary: fifteen idle minutes is lunch. Said at `info` because the
      // user asked to connect and is about to get a new session anyway.
      this.log.info(
        vscode.l10n.t(
          "The previous SAS Viya session has ended, so a new one will be started. Anything defined in it is gone.",
        ),
      );
      await this.bindings.clear(profile.id);
    } else if (stored !== undefined) {
      this.log.info(
        vscode.l10n.t(
          "The compute context for this profile has changed, so a new SAS Viya session will be started.",
        ),
      );
      await this.bindings.clear(profile.id);
    }

    const resolved = await resolveContext(client, context, { signal });
    if (!resolved.ok) {
      this.reportFailure(resolved, token.isCancellationRequested);
      return undefined;
    }
    if (resolved.value === undefined) {
      // Not a `ComputeFailure`: `resolveContext` no longer decides that an
      // empty `items` array means anything on its own — see its own doc
      // comment for why, and for the distinction from RUNBOOK's `#135`, which
      // is the separate `createSession`-link question and is still open. This
      // is the one place that reads a plain "not found" as a real refusal to
      // connect, because this caller — unlike `resolveContext` — knows the
      // name did not come out of thin air: it was chosen from `contextFor`'s
      // own poll of this same collection, at pick time or from a stored
      // profile. Worded the same as the two-readings case always was, since
      // the deployment still gives one answer to both questions.
      //
      // `reportedCancellation` first, and not `this.fail` unconditionally: the
      // empty collection can arrive in the same instant the user cancels, and
      // every other exit from this method already lets a cancellation say so
      // rather than reporting the failure underneath it. This one carries no
      // `ComputeFailure` to hand `reportFailure`, which is the only reason it
      // is not that call — the cancellation reading has to be the same either way.
      if (this.reportedCancellation(token.isCancellationRequested)) {
        return undefined;
      }
      this.fail(
        vscode.l10n.t(
          'No compute context named "{0}" is available. Check the name against the compute contexts on your deployment — you may not have permission to see it.',
          context,
        ),
      );
      return undefined;
    }

    const autoExec = await resolveAutoExecLines(profile.autoExec, (filePath) =>
      this.readAutoExecFile(filePath),
    );
    for (const problem of autoExec.problems) {
      this.log.warn(
        vscode.l10n.t(
          'autoExec file "{0}" was skipped: {1}',
          problem.filePath,
          problem.reason,
        ),
      );
      this.inform(
        vscode.l10n.t(
          'The autoExec file "{0}" could not be read, so it was skipped. The rest of this profile\'s startup setup still ran.',
          problem.filePath,
        ),
      );
    }

    // The profile's own value wins; the setting is read only without one.
    // The profile's was validated when the profile was read (`model.ts`).
    const settingMinutes =
      profile.idleTimeoutMinutes === undefined
        ? (this.deps.idleTimeoutMinutes ?? readIdleTimeoutSetting)()
        : undefined;
    if (isRefusedIdleTimeout(settingMinutes)) {
      this.log.warn(
        vscode.l10n.t(
          "pythonOnViya.session.idleTimeoutMinutes is {0}, not a whole number from 0 to {1}, so the server's own idle timeout applies.",
          // JSON, so a string "120" shows its quotes and an object its shape.
          JSON.stringify(settingMinutes),
          MAX_IDLE_TIMEOUT_MINUTES,
        ),
      );
    }
    const idle = resolveIdleTimeout(profile.idleTimeoutMinutes, settingMinutes);
    const idleSeconds = idle.seconds;

    const created = await createSession(client, resolved.value, {
      options: buildSessionOptions(SESSION_OPTIONS, profile.sasOptions),
      autoExecLines: autoExec.lines,
      inactiveTimeoutSeconds: idleSeconds,
      signal,
    });
    if (!created.ok) {
      // No deployment has refused a value from 1 to 480 minutes (Findings
      // 15.4, 15.5, 15.9), but one that did would fail here with the
      // service's own error, which names neither where the value came from
      // nor the command that changes it, so the log does.
      if (idleSeconds !== undefined) {
        this.log.warn(
          vscode.l10n.t(
            "This session was asked for an idle timeout of {0} minutes ({1}). If the error says the request was refused, run Python on Viya: Set Session Idle Timeout and choose a lower value, or 0 for the deployment's own timeout.",
            idleSeconds / 60,
            idleSourceLabel(idle.source, active.name),
          ),
        );
      }
      this.reportFailure(created, token.isCancellationRequested);
      return undefined;
    }

    const settled = await waitWhilePending(client, created.value, { signal });
    if (!settled.ok) {
      // The session exists and is not usable, so it is taken down rather than
      // left to occupy a launcher slot for fifteen minutes. Not awaited: the
      // user is waiting on the real failure and should not also wait on the
      // tidying. Not reported either, for the same reason.
      //
      // Caught, though. `deleteSession` resolves a `ComputeResult` for every
      // failure it anticipates, but `client.send` rethrows whatever
      // `resolveHref` throws that is not a `ForeignLinkError`, and a rejection
      // with no handler lands in the extension host as an unhandled rejection
      // rather than anywhere a reader would look. `debug` because an orphaned
      // session costs a launcher slot for fifteen minutes and nothing else.
      void deleteSession(client, created.value).catch((error: unknown) => {
        this.log.debug(
          `could not take down the unusable compute session: ${String(error)}`,
        );
      });
      this.reportFailure(settled, token.isCancellationRequested);
      return undefined;
    }

    const binding: SessionBinding = { id: settled.value.id, context };
    await this.bindings.write(profile.id, binding);

    // After the binding, so a throw here cannot orphan a created session.
    if (autoExec.lines.length > 0) {
      await this.warnOnStartupCondition(client, settled.value.id, signal);
    }
    this.log.info(
      vscode.l10n.t(
        'Started a SAS Viya session on compute context "{0}".',
        context,
      ),
    );
    if (idleSeconds !== undefined) {
      await this.logIdleTimeout(
        client,
        settled.value,
        idleSeconds,
        idleSourceLabel(idle.source, active.name),
        signal,
      );
    }
    return await this.hold(
      active,
      context,
      client,
      settled.value,
      true,
      signal,
    );
  }

  /**
   * Warns when a session that ran the profile's `autoExec` lines reports a
   * nonzero `sessionConditionCode`, and writes the error's own text to the log.
   *
   * A bad autoExec line does not fail the session — it comes up `idle` with the
   * error only in the session log and code 3000 (Finding 11.7) — so without this
   * the user's setup fails without a word. The code on a create response is not
   * final (it may still be `pending` with 0), so it is read from a fresh `GET`
   * of the settled session (Finding 11.8) and never from the create response.
   *
   * The code is session-wide, and the site's own autoexec runs first (Finding
   * 11.7), so the wording does not claim the user's lines were the cause. The
   * session's own log is then read for its `ERROR`/`WARNING` lines (Finding
   * 12.11; {@link selectStartupDiagnostics} says which lines and why), so the
   * warning never leaves the user with nothing to fix it from. A failed read of
   * either only costs what it would have added, never the connect.
   */
  private async warnOnStartupCondition(
    client: ComputeClient,
    sessionId: string,
    signal: AbortSignal,
  ): Promise<void> {
    let session: ComputeSession;
    try {
      const reread = await attachSession(client, sessionId, { signal });
      if (!reread.ok) {
        this.log.debug(
          `could not re-read the session to check its condition code: ${reread.reason}`,
        );
        return;
      }
      session = reread.value;
    } catch (error) {
      // `client.send` can reject rather than resolve a `ComputeResult`.
      this.log.debug(
        `could not re-read the session to check its condition code: ${String(error)}`,
      );
      return;
    }
    const conditionCode = session.conditionCode;
    if (conditionCode === undefined || conditionCode === 0) return;

    this.log.warn(
      vscode.l10n.t(
        "The session reported condition code {0} while running startup code.",
        String(conditionCode),
      ),
    );

    const diagnostics = await this.readStartupDiagnostics(
      client,
      session,
      signal,
    );
    if (diagnostics.lines.length === 0) {
      this.inform(
        vscode.l10n.t(
          "The session reported an error while running startup code. It is running, but some of your profile's startup setup may not have taken effect.",
        ),
      );
      return;
    }

    for (const line of diagnostics.lines) {
      this.log.warn(vscode.l10n.t("Session startup log: {0}", line));
    }
    if (diagnostics.omitted > 0) {
      this.log.warn(
        vscode.l10n.t(
          "Session startup log: {0} more error or warning lines not shown.",
          String(diagnostics.omitted),
        ),
      );
    }
    this.inform(
      vscode.l10n.t(
        "The session reported an error while running startup code: {0} It is running, but some of your profile's startup setup may not have taken effect. The Python on Viya log has the full error text.",
        diagnostics.lines[0] ?? "",
      ),
    );
  }

  /**
   * Reads the settled session's whole log and picks out its error and warning
   * lines. Pages are followed by their `next` link (Finding 12.11: 172 lines
   * came back as four 50-line pages), up to {@link MAX_STARTUP_LOG_PAGES} — a
   * runaway site autoexec should cost a bounded number of requests, not a
   * connect that never finishes.
   *
   * A page that fails ends the read but keeps what the earlier pages held: the
   * error the user needs may already be among them. If nothing was read, the
   * result has no lines and the caller falls back to the plain warning.
   */
  private async readStartupDiagnostics(
    client: ComputeClient,
    session: ComputeSession,
    signal: AbortSignal,
  ): Promise<StartupDiagnostics> {
    const lines: LogLine[] = [];
    try {
      let page = await readSessionLogPage(client, session, {
        start: 0,
        limit: STARTUP_LOG_PAGE_LIMIT,
        signal,
      });
      for (let pages = 1; ; pages += 1) {
        if (!page.ok) {
          this.log.debug(
            `could not read the session log for its startup errors: ${page.reason}`,
          );
          break;
        }
        lines.push(...page.value.lines);
        const next = page.value.next;
        if (next === undefined || pages >= MAX_STARTUP_LOG_PAGES) break;
        page = await followLogPage(client, next, { signal });
      }
    } catch (error) {
      // `client.send` can reject rather than resolve a `ComputeResult`.
      this.log.debug(
        `could not read the session log for its startup errors: ${String(error)}`,
      );
    }
    return selectStartupDiagnostics(lines);
  }

  /**
   * The profile's `pythonStartup` as the bytes to upload (ADR-0041). A file
   * that cannot be read is skipped and reported the way an `autoExec` file
   * is; the connect goes ahead with the rest.
   */
  private async resolvePythonStartup(
    profile: ViyaProfile,
  ): Promise<Uint8Array | undefined> {
    const startup = await resolvePythonStartup(
      profile.pythonStartup,
      (filePath) => this.readAutoExecFile(filePath),
    );
    for (const problem of startup.problems) {
      this.log.warn(
        vscode.l10n.t(
          'Python startup file "{0}" was skipped: {1}',
          problem.filePath,
          problem.reason,
        ),
      );
      this.inform(
        vscode.l10n.t(
          'The Python startup file "{0}" could not be read, so it was skipped. The rest of this profile\'s Python startup snippet still runs.',
          problem.filePath,
        ),
      );
    }
    return startup.bytes;
  }

  /**
   * Says what idle timeout a new session was given, against what was asked
   * for, so a user can find out from the log if a site applied less.
   *
   * Read back from the settled session with one `GET`, not taken from the
   * create response: `waitWhilePending` carries only `state` and `etag`
   * forward, and while both agreed on the deployments probed (Finding
   * 15.4), nothing shows a site that lowers the value would lower it in the
   * create response too. If the read fails, the create response's value is
   * used, and the reason goes to the debug log; the session itself is fine.
   */
  private async logIdleTimeout(
    client: ComputeClient,
    session: ComputeSession,
    requestedSeconds: number,
    source: string,
    signal: AbortSignal,
  ): Promise<void> {
    let reportedSeconds = session.inactiveTimeoutSeconds;
    try {
      const readBack = await attachSession(client, session.id, { signal });
      if (readBack.ok) {
        reportedSeconds = readBack.value.inactiveTimeoutSeconds;
      } else {
        this.log.debug(
          `could not read the session back for its idle timeout: ${readBack.reason}`,
        );
      }
    } catch (error: unknown) {
      // `client.send` rethrows what it does not anticipate (see the delete
      // in `open`). A log line must not fail a connect that has succeeded.
      this.log.debug(
        `could not read the session back for its idle timeout: ${String(error)}`,
      );
    }

    // Minutes throughout, like the setting: the wire's seconds never reach
    // the user. A server value that is not a whole minute keeps one decimal.
    const minutes = requestedSeconds / 60;
    if (reportedSeconds === requestedSeconds) {
      this.log.info(
        vscode.l10n.t(
          "This session may sit idle for {0} minutes before SAS Viya ends it ({1}).",
          minutes,
          source,
        ),
      );
    } else if (reportedSeconds === undefined) {
      this.log.warn(
        vscode.l10n.t(
          "Asked SAS Viya for an idle timeout of {0} minutes ({1}), but the session does not report one, so it is unknown when an idle session ends.",
          minutes,
          source,
        ),
      );
    } else {
      this.log.warn(
        vscode.l10n.t(
          "Asked SAS Viya for an idle timeout of {0} minutes ({1}), but the session reports {2} minutes. The server's value applies.",
          minutes,
          source,
          Number((reportedSeconds / 60).toFixed(1)),
        ),
      );
    }
  }

  /** Reads a local file named by an `autoExec` or `pythonStartup` entry, as
   * UTF-8 text. */
  private async readAutoExecFile(filePath: string): Promise<string> {
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.file(filePath));
    return new TextDecoder("utf-8").decode(bytes);
  }

  /**
   * Records a connection, and gives it the dialect it will be spoken to in.
   *
   * The probe hangs here rather than in `runConnect` because this is the one
   * point both of `open`'s success paths pass through — reattached and freshly
   * created alike — and because it is the point at which the precondition
   * `src/dialects/probe.ts` documents is satisfied: a session exists, so the
   * host is a reachable Viya that this token works against. Only then is a
   * Viya-shaped 404 a statement about the endpoint rather than about the
   * network (finding 42).
   */
  private async hold(
    active: { name: string; profile: ViyaProfile },
    context: string,
    client: ComputeClient,
    session: ComputeSession,
    sessionCreated: boolean,
    signal: AbortSignal,
  ): Promise<ComputeConnection> {
    const connection: ComputeConnection = {
      profileId: active.profile.id,
      profileName: active.name,
      context,
      client,
      generation: await this.generationFor(active.profile, client, signal),
      session,
      sessionCreated,
      pythonStartup: await this.resolvePythonStartup(active.profile),
    };
    this.live.set(active.profile.id, connection);
    return connection;
  }

  /**
   * The deployment's generation: from {@link generations} if it is known, else
   * probed for and, if the answer was conclusive, remembered.
   *
   * ## Why an inconclusive answer is not cached
   *
   * `certain: false` is not a finding about the deployment, it is a report about
   * one attempt to ask — a cancelled connect, a proxy in the way, a service that
   * had not come up yet. Caching it would let a transient failure decide how
   * this window talks to the deployment until it is reloaded, which is the
   * silent-and-wrong outcome the whole `CadenceSignal` union exists to avoid.
   * The cost of not caching it is one extra pair of requests per connect on a
   * deployment that keeps refusing to answer, which is the right way round.
   *
   * ## Why this cannot fail a connect
   *
   * `probeCadence` never rejects — it is decoration on a connection that has
   * already succeeded, and it turns every outcome into a signal. Nothing here
   * adds a way for it to throw: `resolveDialect` is total over `Deployment`, and
   * logging cannot fail a `LogOutputChannel`.
   *
   * ## A cancelled probe is logged as an assumption like any other
   *
   * `reportFailure` refuses to blame a user who pressed Cancel, and that rule
   * deliberately does not reach here. It applies to a connect that *failed*; a
   * cancellation landing in the gap between a session settling and the probe
   * answering leaves a connection the user is about to use, and the honest thing
   * to say about it is that the version was not determined — which is what the
   * warning says. Nothing is cached, so the next connect asks again.
   */
  private async generationFor(
    profile: ViyaProfile,
    client: ComputeClient,
    signal: AbortSignal,
  ): Promise<DialectResolution> {
    const cached = this.generations.get(profile.id);
    if (cached?.endpoint === profile.endpoint) {
      return cached.resolution;
    }

    const probed = await probeCadence(client, { signal });
    const resolution = resolveDialect(deploymentFromSignal(probed));
    if (resolution.certain) {
      this.generations.set(profile.id, {
        endpoint: profile.endpoint,
        resolution,
      });
    }

    // Which generation, and why, in one line — `reason` carries both, including
    // whether the generation was determined or assumed. The level is the
    // certainty: everything the extension does after an assumed resolution is
    // done on an assumption, and a bug report that opens with a warning here is
    // a bug report that has already named its most likely cause.
    const line = vscode.l10n.t(
      "SAS Viya version: {0}.",
      describeVersion(probed, resolution),
    );
    if (resolution.certain) this.log.info(line);
    else this.log.warn(line);

    return resolution;
  }

  /**
   * The compute context to use: the profile's, or one the user picks.
   *
   * A profile with no context is ordinary — the setting is optional and the add
   * prompt says so — and the alternative to asking is guessing a name that varies
   * by deployment. The choice is written back to the profile so it is asked once
   * and is afterwards visible in settings, where the user can change it, rather
   * than living in a second hidden store — but by {@link rememberContext},
   * after the connect succeeds, and not here.
   */
  private async contextFor(
    profile: ViyaProfile,
    client: ComputeClient,
  ): Promise<string | undefined> {
    if (profile.context !== undefined) return profile.context;

    // The cancellation flag comes back out with the result. This progress has
    // its own token, the failure is handled after `withProgress` returns, and a
    // token that only exists inside the callback cannot be asked the one
    // question every failure path here has to ask.
    const attempt = await this.withProgress(
      vscode.l10n.t("Reading compute contexts…"),
      async (token) => {
        const bridge = abortOn(token);
        try {
          return {
            listed: await listContexts(client, { signal: bridge.signal }),
            cancelled: token.isCancellationRequested,
          };
        } finally {
          bridge.dispose();
        }
      },
    );
    const { listed } = attempt;
    if (!listed.ok) {
      this.reportFailure(listed, attempt.cancelled);
      return undefined;
    }

    const names = listed.value.map(({ name }) => name);
    if (names.length === 0) {
      this.fail(
        vscode.l10n.t(
          "This deployment offers no compute contexts you can see. Ask your SAS administrator for one you may start a session on.",
        ),
      );
      return undefined;
    }

    // Returned, not recorded. `runConnect` writes it back only if a session
    // starts on it; see {@link rememberContext}.
    return await this.pick(
      names,
      vscode.l10n.t("Select a compute context for this connection profile"),
    );
  }

  /**
   * A client for a profile, whose token is fetched per request.
   *
   * Silent on purpose: this runs behind a request that is already in flight, and
   * a browser window opening there would be a sign-in prompt with no visible
   * cause. Connecting has already asked once, interactively, at a moment the
   * user was expecting it.
   *
   * `account` is that connect's answer, carried in rather than looked up again.
   * It has to be named here as well or the silent refresh is the unguarded call
   * the interactive one no longer is: a window signed in to two deployments
   * would renew from whichever account the host offered, and the wrong bearer
   * token would be sent to a live Compute session under a name nobody chose.
   * That failure reports nothing — the request either 401s or, worse, succeeds
   * against a deployment the user did not pick — which makes it the more
   * important of the two paths to get right, not the lesser one.
   */
  private clientFor(
    profile: ViyaProfile,
    account?: vscode.AuthenticationSessionAccountInformation,
  ): ComputeClient {
    const create = this.deps.createClient ?? createComputeClient;
    return create({
      root: profile.endpoint,
      ...(this.deps.transport === undefined
        ? {}
        : { transport: this.deps.transport }),
      token: async () => {
        const session = await this.authSession({
          kind: "silent",
          ...(account === undefined ? {} : { account }),
        });
        if (session === undefined) {
          throw new Error(
            vscode.l10n.t("The SAS Viya sign-in for this profile has ended."),
          );
        }
        return session.accessToken;
      },
    });
  }

  /**
   * Shows a failure, unless the user is the one who stopped it.
   *
   * An aborted request comes back as `compute-unreachable`, whose message is
   * about not reaching the deployment — accurate for a dropped connection and
   * misleading for someone who pressed Cancel. See `./cancellation`.
   *
   * It returns nothing, and its callers say `return undefined` on the next line
   * rather than returning the call. That is `no-confusing-void-expression`'s
   * rule and it is a fair one here: `return this.reportFailure(…)` reads as
   * though the failure were the connect's result, when the result is that there
   * is no connection.
   *
   * `cancelled` is a boolean rather than the token it is read from, because a
   * token is not always in scope where a failure is handled: `contextFor` runs
   * its progress and handles the result on either side of the callback boundary,
   * and taking a token here is what let that path skip the check entirely. One
   * fact is easier to carry across a boundary than the object it came from.
   */
  private reportFailure(failure: ComputeFailure, cancelled: boolean): void {
    if (this.reportedCancellation(cancelled)) return;
    this.log.error(describeComputeProblem(failure.problem));
    this.report(localiseComputeProblem(failure.problem));
  }

  /**
   * The cancellation half of {@link reportFailure}, on its own so a refusal
   * that never became a `ComputeFailure` can still honour it.
   *
   * `open()`'s empty-context branch is why this exists separately: a `resolveContext`
   * that comes back `{ ok: true, value: undefined }` (see its own doc comment —
   * a distinct decision from RUNBOOK's `#135`, which is still open) has nothing
   * to hand `reportFailure`, but the same race `reportFailure`'s own doc comment
   * describes applies to it just as much — the empty collection can arrive in
   * the same instant the user cancels, and telling them their own cancellation
   * was a naming error would be wrong in exactly the way `reportFailure` already
   * refuses to be wrong for every other
   * outcome in this method.
   */
  private reportedCancellation(cancelled: boolean): boolean {
    if (!cancelled) return false;
    this.log.info(vscode.l10n.t("Connecting to SAS Viya was cancelled."));
    return true;
  }

  private trusted(): boolean {
    return (this.deps.isTrusted ?? (() => vscode.workspace.isTrusted))();
  }

  /**
   * A token, or `undefined` if the user decided not to sign in after all.
   *
   * Cancelling is the one rejection this turns back into a value. It arrives
   * here as a rejection because `getSession` has no other way to say it — but
   * connecting already has a word for "no session", and it is `undefined`, so
   * translating here means every frame above stays as it was.
   *
   * This is also the one place in the extension where the error being caught has
   * crossed an RPC hop: `vscode.authentication.getSession` reaches our own
   * provider through the editor, which rebuilds anything thrown as a plain
   * `Error`. See `src/auth/cancellation.ts` for why the check is on `name`.
   */
  private async authSession(
    request: AuthRequest,
  ): Promise<vscode.AuthenticationSession | undefined> {
    try {
      return await this.askForSession(request);
    } catch (error) {
      if (!isSignInCancelled(error)) {
        // Everything else is still thrown, and still lands on the user as
        // "Running the contributed command … failed". That is #130's to fix and
        // not this one's: a deployment that cannot be reached is a real failure
        // and deserves a real message, it just deserves a better one than that.
        throw error;
      }

      // The user closed the browser. `undefined` is what every other "no session
      // for you" answer looks like to `runConnect`, so connecting stops here and
      // says nothing — and the provider has already logged it, on this side of
      // the hop as well as the other, because both ends are this extension.
      return undefined;
    }
  }

  /**
   * The one call to `getSession` this extension makes. See {@link AuthRequest}
   * for the three shapes a request comes in, and {@link getSessionOptions} for
   * what each one turns into — including why the `new` arm has to clear the
   * host's remembered account.
   *
   * That mapping is next door and pure on purpose. It used to be a `switch`
   * here, which meant the injected port below sat *above* the only code that
   * knew what we actually asked for, and no test could reach it.
   */
  private async askForSession(
    request: AuthRequest,
  ): Promise<vscode.AuthenticationSession | undefined> {
    const get = this.deps.authSession;
    if (get !== undefined) return await get(request);

    return await vscode.authentication.getSession(
      AUTH_PROVIDER_ID,
      [],
      getSessionOptions(request),
    );
  }

  /**
   * Which account this deployment is already signed in to, if exactly one is.
   *
   * One call per connect, and its failure mode is deliberately quiet: no account
   * is an ordinary state — nobody has signed in yet — and so is an ambiguous
   * one. Both mean the same thing to the caller, which is that the sign-in has
   * to be asked for rather than resumed.
   */
  private async accountFor(
    profile: ViyaProfile,
  ): Promise<vscode.AuthenticationSessionAccountInformation | undefined> {
    const list =
      this.deps.accounts ??
      (() => vscode.authentication.getAccounts(AUTH_PROVIDER_ID));
    return accountForEndpoint(profile.endpoint, await list());
  }

  private async withProgress<T>(
    title: string,
    run: (token: CancellationLike) => Promise<T>,
  ): Promise<T> {
    const show = this.deps.withProgress;
    if (show !== undefined) return await show(title, run);

    return await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title,
        cancellable: true,
      },
      async (_progress, token) => await run(token),
    );
  }

  private async pick(
    items: readonly string[],
    title: string,
  ): Promise<string | undefined> {
    const show = this.deps.pick;
    if (show !== undefined) return await show(items, title);

    return await vscode.window.showQuickPick([...items], {
      title,
      ignoreFocusOut: true,
    });
  }

  private inform(message: string): void {
    const show = this.deps.inform;
    if (show !== undefined) {
      show(message);
      return;
    }
    void vscode.window.showInformationMessage(message);
  }

  private report(message: string): void {
    const show = this.deps.report;
    if (show !== undefined) {
      show(message);
      return;
    }
    void vscode.window.showErrorMessage(message);
  }

  /** Reports a refusal the user can act on, and records it. */
  private fail(message: string): void {
    this.log.warn(message);
    this.report(message);
  }
}

/**
 * One sentence naming the generation, why it was chosen, and what else the probe
 * saw.
 *
 * `DialectResolution.reason` is the spine of it and says everything a *correct*
 * resolution needs to. The parenthetical is the part `./resolve` deliberately
 * throws away, and it is exactly the part a bug report needs:
 *
 * - the `unreadable` **detail** — "`/deploymentData` answered HTTP 404, but not
 *   with a link document" — which is the difference between a proxy in the way
 *   and a deployment that really has no such endpoint. Without it the channel
 *   would say only that the version could not be determined, which is the one
 *   thing the reader already knows.
 * - the `cadence` **display name** — "Long-Term Support 2026.03" against a
 *   release of "2026.03" (finding 40). Appended rather than substituted,
 *   because a support track is not a version and nothing may come to read it as
 *   one.
 * - the `absent` **aside** — "the deployment did not report a cadence version",
 *   distinguishing it from an `unreadable` probe now that neither identifies a
 *   generation (ADR-0022 dropped the one they used to distinguish, Viya 3.5).
 *
 * Not localised, and not by omission. Each of these is a string the deployment
 * or the resolver produced, in the same register as `describeComputeProblem`'s
 * output, and a translated frame around an untranslated diagnostic reads worse
 * than an untranslated pair.
 */
function describeVersion(
  probed: CadenceSignal,
  resolution: DialectResolution,
): string {
  const aside = asideFor(probed);
  return aside === undefined
    ? resolution.reason
    : `${resolution.reason} (${aside})`;
}

/** Whatever the signal knew that the resolution's reason does not. */
function asideFor(probed: CadenceSignal): string | undefined {
  switch (probed.kind) {
    case "cadence":
      return probed.display;
    case "unreadable":
      return probed.detail;
    case "absent":
      // Used to need nothing here: "the deployment is Viya 3.5" was the whole
      // finding, and the evidence for it was an absence, which does not
      // describe. Since ADR-0022 dropped 3.5, `resolution.reason` alone only
      // says "could not be determined" — this is the detail a bug report
      // needs to distinguish that from an `unreadable` probe.
      return "the deployment did not report a cadence version";
  }
}
