// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * The idle timeout a user asks for, `pythonOnViya.session.idleTimeoutMinutes`
 * (Phase 15).
 *
 * A compute session left idle is deleted by the server after its
 * `sessionInactiveTimeout`: 900 s unless the site set a value on the context
 * (Finding 15.1). Any user may ask for a different value when the session is
 * created (Finding 15.4), and the server enforces it (Finding 15.5).
 *
 * **This module must never import `vscode`**, so the rule that turns a
 * setting into a request stays unit-testable.
 */

/** The largest value the setting accepts: 480 minutes, one working day.
 * Matches `package.json`. Kept well short of a full day so a session
 * forgotten in another window does not hold a SAS process overnight. */
export const MAX_IDLE_TIMEOUT_MINUTES = 480;

/**
 * The `sessionInactiveTimeout` to ask for, in seconds, or `undefined` to send
 * nothing and leave the context's own value in force.
 *
 * `0`, the default, means "the server's value". Anything that is not a whole
 * number from 1 to {@link MAX_IDLE_TIMEOUT_MINUTES} is treated the same way:
 * `package.json` bounds the Settings UI, but a hand-edited `settings.json` is
 * not bounded, and a bad value must not reach the server.
 */
export function idleTimeoutSeconds(minutes: unknown): number | undefined {
  if (typeof minutes !== "number" || !Number.isInteger(minutes)) {
    return undefined;
  }
  if (minutes < 1 || minutes > MAX_IDLE_TIMEOUT_MINUTES) return undefined;
  return minutes * 60;
}

/**
 * Whether a raw setting value is one {@link idleTimeoutSeconds} refused, as
 * opposed to the default or no value at all, so the caller can say so in the
 * log instead of ignoring a value the user typed.
 */
export function isRefusedIdleTimeout(minutes: unknown): boolean {
  return (
    minutes !== undefined &&
    minutes !== null &&
    minutes !== 0 &&
    idleTimeoutSeconds(minutes) === undefined
  );
}
