// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Which compute session the SAS Libraries tree reads, and which runs change
 * what it shows (14d).
 *
 * **This module must never import `vscode`.**
 *
 * The tree follows the active editor's surface, as the Variables view does
 * (decided, Sean, 2026-11-27): a notebook in front shows the notebook
 * session's libraries, anything else Run File's. Every notebook on a profile
 * shares one session (ADR-0035), so a run in any notebook changes what the
 * tree shows while it follows any other, and a run in Run File's session
 * changes nothing a notebook sees.
 *
 * `./dataExplorer.ts` applies these; every decision it makes about which
 * session to read and when to refresh is here, where the unit tier covers
 * it.
 */

import { RUN_FILE_SURFACE } from "../variables/model";

/** The session a surface's runs use. */
export type LibrarySession = "runFile" | "notebook";

/** The session `surface`'s runs use: Run File's own, or the notebooks'. */
export function sessionOf(surface: string): LibrarySession {
  return surface === RUN_FILE_SURFACE ? "runFile" : "notebook";
}

/** Whether a run that ended on `ended` ran in the session the tree reads
 * while it follows `shown`. */
export function runTouches(shown: string, ended: string): boolean {
  return sessionOf(shown) === sessionOf(ended);
}

/** Where the tree goes next: the surface it then follows, and whether that
 * surface reads another session, so the tree must re-read. */
export interface Move {
  readonly surface: string;
  readonly moved: boolean;
}

/** Where the tree goes when the active editor belongs to `next`
 * (`undefined`: an editor of neither kind, or none) while it follows
 * `shown`, or `undefined` to stay where it is. */
export function followTo(
  shown: string,
  next: string | undefined,
): Move | undefined {
  if (next === undefined || next === shown) return undefined;
  return { surface: next, moved: sessionOf(next) !== sessionOf(shown) };
}

/** Where the tree goes when the notebook `closed` closes while it follows
 * `shown` and the active editor belongs to `next`: if it followed that
 * notebook, to the active editor's surface, or Run File's when that is
 * none or still the closed notebook. */
export function afterClose(
  shown: string,
  closed: string,
  next: string | undefined,
): Move | undefined {
  if (closed !== shown) return undefined;
  return followTo(
    shown,
    next !== undefined && next !== closed ? next : RUN_FILE_SURFACE,
  );
}

/** Whether a run that ended on `ended` refreshes the tree while it follows
 * `shown`. A hidden tree refreshes when it is next shown instead. */
export function refreshesAfterRun(
  shown: string,
  ended: string,
  visible: boolean,
): boolean {
  return visible && runTouches(shown, ended);
}
