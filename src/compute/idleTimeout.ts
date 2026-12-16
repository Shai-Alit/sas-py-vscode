// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * The idle timeout a user asks for (Phase 15): a connection profile's
 * `idleTimeoutMinutes`, or the `pythonOnViya.session.idleTimeoutMinutes`
 * setting for every profile that sets none.
 *
 * A compute session left idle is deleted by the server after its
 * `sessionInactiveTimeout`: 900 s unless the site set a value on the context
 * (Finding 15.1). Any user may ask for a different value when the session is
 * created (Finding 15.4), and the server enforces it (Finding 15.5).
 *
 * Everything a user sees is in minutes; seconds exist only on the wire.
 *
 * **This module must never import `vscode`**, so the rules that turn a
 * profile, a setting or a typed answer into a request stay unit-testable.
 */

/**
 * The largest value accepted: 480 minutes, one working day. Matches
 * `package.json`, for the setting and the profile field alike. Kept well
 * short of a full day so a session forgotten in another window does not
 * hold a SAS process overnight (Sean, 2026-12-16; Finding 15.9 probed it).
 */
export const MAX_IDLE_TIMEOUT_MINUTES = 480;

/** Whether a value is a whole number of minutes from 0 to the maximum. */
export function isIdleTimeoutMinutes(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_IDLE_TIMEOUT_MINUTES
  );
}

/**
 * The `sessionInactiveTimeout` to ask for, in seconds, or `undefined` to send
 * nothing and leave the context's own value in force.
 *
 * `0` means "the deployment's own value". Anything that is not a whole
 * number from 1 to {@link MAX_IDLE_TIMEOUT_MINUTES} is treated the same way:
 * `package.json` bounds the Settings UI, but a hand-edited `settings.json` is
 * not bounded, and a bad value must not reach the server.
 */
export function idleTimeoutSeconds(minutes: unknown): number | undefined {
  return isIdleTimeoutMinutes(minutes) && minutes > 0
    ? minutes * 60
    : undefined;
}

/**
 * Whether a raw setting value is one {@link idleTimeoutSeconds} refused, as
 * opposed to the default or no value at all, so the caller can say so in the
 * log instead of ignoring a value the user typed.
 */
export function isRefusedIdleTimeout(minutes: unknown): boolean {
  return (
    minutes !== undefined && minutes !== null && !isIdleTimeoutMinutes(minutes)
  );
}

/** Which value decided a session's idle timeout. */
export type IdleTimeoutSource = "profile" | "setting";

export interface ResolvedIdleTimeout {
  /** Seconds to ask for; `undefined` leaves the context's own value. */
  readonly seconds: number | undefined;
  /** What decided it; `undefined` when neither the profile nor the setting
   * asked for anything. */
  readonly source: IdleTimeoutSource | undefined;
}

/**
 * The idle timeout for a new session. **The profile wins** (Sean,
 * 2026-12-16): a profile with its own `idleTimeoutMinutes` uses it, `0`
 * included, which there means "this profile keeps the deployment's own
 * timeout" even when the setting asks for more. A profile without one uses
 * the setting.
 *
 * @param profileMinutes the profile's value, already validated when the
 *   profile was read.
 * @param settingMinutes the raw setting value, which nothing has validated.
 */
export function resolveIdleTimeout(
  profileMinutes: number | undefined,
  settingMinutes: unknown,
): ResolvedIdleTimeout {
  if (profileMinutes !== undefined) {
    const seconds = idleTimeoutSeconds(profileMinutes);
    return { seconds, source: seconds === undefined ? undefined : "profile" };
  }
  const seconds = idleTimeoutSeconds(settingMinutes);
  return { seconds, source: seconds === undefined ? undefined : "setting" };
}

/**
 * Reads what a user typed into an idle-timeout prompt: blank is "no value of
 * its own" (`minutes: undefined`), otherwise a whole number from 0 to
 * {@link MAX_IDLE_TIMEOUT_MINUTES}, digits only. The caller words the
 * refusal, since only it can localise.
 */
export function parseIdleTimeoutInput(text: string):
  | { readonly ok: true; readonly minutes: number | undefined }
  | {
      readonly ok: false;
    } {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: true, minutes: undefined };
  if (!/^\d{1,4}$/.test(trimmed)) return { ok: false };
  const minutes = Number(trimmed);
  return isIdleTimeoutMinutes(minutes) ? { ok: true, minutes } : { ok: false };
}

/** Where a window-scoped setting's value is written. */
export type SettingLevel = "workspaceFolder" | "workspace" | "user";

/**
 * The level whose value is in force, from `inspect()`: a folder or workspace
 * value overrides the user's, so writing the user's under one changes
 * nothing a session sees.
 */
export function levelInForce(
  inspected:
    | {
        readonly workspaceFolderValue?: unknown;
        readonly workspaceValue?: unknown;
      }
    | undefined,
): SettingLevel {
  if (inspected?.workspaceFolderValue !== undefined) return "workspaceFolder";
  if (inspected?.workspaceValue !== undefined) return "workspace";
  return "user";
}
