// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import {
  type ExecutionHandle,
  type RichOutput,
} from "../../src/backend/backend";
import {
  CELL_RUNNER_BYTES,
  CELL_RUNNER_FILEREF_NAME,
  cellRunnerStatements,
  FIGURE_FLUSH_BYTES,
  FIGURE_FLUSH_FILEREF_NAME,
  FIGURE_FLUSH_STEP,
  FLUSH_BOUNDARY_STATEMENT,
} from "../../src/backend/cellRunner";
import {
  ENVIRONMENT_PROBE_FILENAME,
  environmentProbeStatements,
} from "../../src/backend/environment";
import {
  ODS_WRAPPER_AFTER,
  ODS_WRAPPER_BEFORE,
  ProcPythonBackend,
  QUIET_NOTES_AFTER,
  QUIET_NOTES_BEFORE,
  STARTUP_FILEREF_NAME,
  STARTUP_RESULT_CAPTURE,
  type SubmissionGuard,
  SESSION_RECOVERY,
  TRANSFER_LOG_CALL,
  transferLogStep,
} from "../../src/backend/procPython";
import { DATAFRAME_GRID_MIME } from "../../src/backend/dataFrameGrid";
import {
  VARIABLES_BOUNDARY_STATEMENT,
  VARIABLES_BYTES,
  VARIABLES_FILEREF_NAME,
  VARIABLES_STEP,
} from "../../src/backend/variablesSnapshot";
import {
  INSPECT_BYTES,
  INSPECT_FILEREF_NAME,
  INSPECT_REQUEST_NAME,
  INSPECT_RESULT_FILE_NAME,
  INSPECT_STEP,
} from "../../src/backend/variableInspect";
import { ODS_BODY_FILE_NAME } from "../../src/backend/richOutput";
import { type BackendResult } from "../../src/backend/problems";
import {
  type ComputeClient,
  type ComputeRequest,
  type ComputeResponse,
  type ComputeResult,
} from "../../src/compute/client";
import { type ComputeSession } from "../../src/compute/session";
import { type Dialect } from "../../src/dialects/dialect";
import { fakeProgram } from "../helpers/fake-backend";
import { readFixtureBytes } from "../helpers/fixtures";

/**
 * `ProcPythonBackend` — ADR-0014's mechanism wired to ADR-0015's seam.
 *
 * The fake `ComputeClient` here routes by `link.rel` (and, for `variables`, by
 * the filter in the href) rather than by request order: `streamJobLog`'s own
 * internal cadence — how many empty log polls it sends before asking the job's
 * state — is `logStream.ts`'s to test, not this module's, and a router keyed
 * on content is indifferent to it. Every scripted reply resolves immediately,
 * so every empty poll looks "fast" to the pump and the state is asked after
 * the first one; nothing here relies on that beyond it being quick.
 */

const SESSION_ID = "3f2b1c0a-7d4e-4a91-b6c2-1e5f8a0d9c34-ses0000";
const SESSION_PATH = `/compute/sessions/${SESSION_ID}`;
const JOB_ID = "5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b-job0000";
const JOB_PATH = `${SESSION_PATH}/jobs/${JOB_ID}`;

function session(): ComputeSession {
  return {
    id: SESSION_ID,
    state: "idle",
    links: [
      { method: "POST", rel: "assign", href: `${SESSION_PATH}/filerefs` },
      { method: "POST", rel: "execute", href: `${SESSION_PATH}/jobs` },
      {
        method: "GET",
        rel: "variables",
        href: `${SESSION_PATH}/variables`,
        responseType: "application/vnd.sas.collection",
      },
      {
        method: "GET",
        rel: "getFiles",
        href: `${SESSION_PATH}/files/cwd`,
        type: "application/vnd.sas.compute.file.properties",
      },
    ],
  };
}

/** {@link session} plus the `files` relation the fileref-collection `GET`
 * follows — a session shaped like one an earlier extension host already used,
 * so `seedFilerefCounter` has something to read (Finding 72). The plain
 * {@link session} deliberately omits it, so every other test skips seeding
 * with no extra scripted reply. */
function sessionWithFilerefList(): ComputeSession {
  const base = session();
  return {
    ...base,
    links: [
      ...base.links,
      {
        method: "GET",
        rel: "files",
        href: `${SESSION_PATH}/filerefs`,
        type: "application/vnd.sas.collection",
      },
    ],
  };
}

function dialect(): Dialect {
  return {
    id: "viya4",
    deployment: { kind: "viya4", release: "2026.03" },
    contract: "viya4",
    hasBuiltInClient: () => true,
    describe: () => "Viya 4 (test fixture)",
  };
}

function guard(initiallyBusy = false): SubmissionGuard & {
  readonly calls: readonly string[];
} {
  let busy = initiallyBusy;
  const calls: string[] = [];
  return {
    calls,
    isBusy: () => busy,
    startSubmission: () => {
      calls.push("start");
      if (busy) return false;
      busy = true;
      return true;
    },
    endSubmission: () => {
      calls.push("end");
      busy = false;
    },
  };
}

/**
 * A guard where `isBusy()` always reads clear, yet `startSubmission()` still
 * fails — the genuine cross-window race `procPython.ts`'s own doc comment
 * describes and the plain {@link guard} fixture above cannot represent, since
 * that one backs both methods with the same boolean and so can only ever
 * agree with itself. This models another window's `startSubmission()` winning
 * in the gap between this backend's own `isBusy()` check and its call.
 */
function racingGuard(): SubmissionGuard & {
  readonly calls: readonly string[];
} {
  const calls: string[] = [];
  return {
    calls,
    isBusy: () => false,
    startSubmission: () => {
      calls.push("start");
      return false;
    },
    endSubmission: () => {
      calls.push("end");
    },
  };
}

type Reply = ComputeResult<ComputeResponse>;

function ok(body: unknown, init?: Partial<ComputeResponse>): Reply {
  return {
    ok: true,
    value: {
      status: 200,
      notModified: false,
      contentType: "application/json",
      text: "",
      body,
      ...init,
    },
  };
}

function rejected(code: string, detail: string, status = 500): Reply {
  return {
    ok: false,
    reason: detail,
    problem: { code, detail, error: { status } } as never,
  };
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** One log item, the shape `job.ts`'s reader expects. */
function line(text: string, type = "normal"): unknown {
  return { line: text, type };
}

interface RouterOptions {
  syscc: string;
  syserrortext?: string;
  logLines?: readonly unknown[];
  assignReply?: Reply;
  /** The first N `assign` requests answer HTTP 400 "already exists" — the
   * shape Finding 72's reattached session produces — and the rest behave
   * normally. Models `seedFilerefCounter` having under-counted (or been
   * skipped) so `createRunFileref`'s bounded retry walks past a few held
   * names. */
  assignConflicts?: number;
  /** The `PYnnnnnn` (and other) fileref names the session's `files`
   * collection reports, for `seedFilerefCounter`. Only consulted when the
   * session actually carries a `files` link — see
   * {@link sessionWithFilerefList}. */
  filerefList?: readonly string[];
  /** Overrides the `files` collection `GET` outright — a failed listing,
   * exercising `seedFilerefCounter`'s best-effort "leave the counter alone"
   * arm. */
  filerefListReply?: Reply;
  /** The first N `files` collection `GET`s fail (HTTP 500); later ones behave
   * normally, returning {@link RouterOptions.filerefList}. Models a transient
   * listing failure that must not disable seeding for the whole connection —
   * the next run has to retry the `GET`. */
  filerefListFailFirst?: number;
  selfReply?: Reply;
  uploadReply?: Reply;
  executeReply?: Reply;
  /** Held instead of answered on the first `log` request, if given. */
  logGate?: Promise<Reply>;
  /** The items of the second `log` request onwards, one page each, after
   * {@link RouterOptions.logLines}. Each is answered only once every line
   * already queued has been read, as a real poll's round trip allows. */
  laterLogPages?: readonly (readonly unknown[])[];
  /** Held instead of answered on the `assign` request, if given. */
  assignGate?: Promise<Reply>;
  /** Held instead of answered on the first `execute` (job-creation) request,
   * if given — this is `createJob`, not `ExecutionBackend.execute`. */
  executeGate?: Promise<Reply>;
  /** Held instead of answered on the first `variables` (`SYSCC`) request, if
   * given — simulates cancelling after the job is already terminal. */
  variablesGate?: Promise<Reply>;
  /** Held instead of answered on the first `SYSERRORTEXT` read, if given —
   * simulates cancelling in the second race window, after `SYSCC` has already
   * confirmed a failure but before the SAS-side message has been read. */
  syserrortextGate?: Promise<Reply>;
  /** When `true`, the `SYSCC` filter matches nothing — `readVariable` resolves
   * `{ ok: true, value: undefined }`, the "every session has one" guarantee
   * finding 37 relies on turning out false for this one. */
  sysccMissing?: boolean;
  /** Overrides the `SYSERRORTEXT` reply outright (rather than gating it) — a
   * genuine, non-cancellation failure here exercises `readSyscc`'s
   * best-effort fallback: the run is still reported failed on `SYSCC` alone,
   * just without the SAS-side message. */
  syserrortextReply?: Reply;
  /** Overrides the job's `cancel` `PUT` reply — a failure here exercises
   * `cancelActive`'s own `backend-failed` mapping of `LogStream.cancel()`
   * failing, distinct from the run itself failing. */
  cancelReply?: Reply;
  /** The session working directory's contents `runProgram`'s pre-job listing
   * sees (ADR-0019 point 1). Defaults to empty. */
  filesBefore?: readonly { name: string; size: number }[];
  /** The directory's contents the post-job listing sees (ADR-0019 point 3).
   * Defaults to `filesBefore` unchanged, i.e. no candidates. */
  filesAfter?: readonly { name: string; size?: number }[];
  /** A `getFile` fetch answers with these bytes, keyed by file name. Absent
   * names answer with an empty body. */
  fileContent?: Record<string, Uint8Array>;
  /** Overrides a `getFile` reply outright for a given name — a genuine fetch
   * failure, distinct from the cap simply excluding it beforehand. */
  fileContentReply?: Record<string, Reply>;
  /** Names for which `deleteFile` answers with a rejection instead of `204`. */
  deleteFails?: readonly string[];
  /** Overrides a `getDirectoryMembers` reply outright, keyed by the call's
   * 1-based ordinal — `1` is `runProgram`'s pre-job listing (ADR-0019 point
   * 1), `2` is `captureRichOutput`'s post-job listing (point 3). A rejection
   * here, rather than a gate, exercises `captureRichOutput`'s own "no
   * baseline to diff, so skip the whole step" and "after-listing failed"
   * branches — distinct from anything `compute-files.test.ts` already covers
   * at `listSessionFiles`'s own level, since these are `procPython.ts`'s
   * branches around that call, not `files.ts`'s. */
  directoryMembersCallReply?: Record<number, Reply>;
  /** Held instead of answered on the first `getFile` request, if given —
   * simulates cancelling in the race window `captureRichOutput` itself opens:
   * after `SYSCC` has already confirmed the run's outcome, but before a
   * candidate's content fetch (and everything after it) has resolved. */
  fileContentGate?: Promise<Reply>;
  /** The value of the macro variable `STARTUP_RESULT_CAPTURE` saves the
   * snippet step's `SYSCC` in (ADR-0041). Absent means the filter matches
   * nothing. */
  startupSyscc?: string;
  /** Overrides that variable's read outright. */
  startupSysccReply?: Reply;
  /** The session already holds the snippet's fileref, as a reattached one
   * does: `assign` answers `400`/5402 for it (Finding 12.10), and the
   * `files` collection lists it as a summary with a `self` link (Finding
   * 12.23) unless {@link startupListed} is `false`. */
  startupAssigned?: boolean;
  startupListed?: boolean;
  /** The value of the macro variable `FIGURE_FLUSH_STEP` saves the flush
   * step's `SYSCC` in (ADR-0046). Absent means the filter matches nothing. */
  flushSyscc?: string;
  /** Overrides that variable's read outright. */
  flushSysccReply?: Reply;
  /** The value of the macro variable `VARIABLES_STEP` saves the Variables
   * helper's `SYSCC` in (14c). Absent means the filter matches nothing. */
  variablesSyscc?: string;
  /** The value of the snapshot's own macro variable, `PYVIYA_VARS`. Absent
   * means the filter matches nothing. */
  variablesValue?: string;
  /** Other variables the snapshot's prefix read finds: the values sent
   * back with it (14c-iii), `PYVIYA_VARSPN` and its chunks. */
  prefetchValues?: Readonly<Record<string, string>>;
  /** Overrides the snapshot's prefix read outright. */
  variablesValueReply?: Reply;
  /** Holds the snapshot's first prefix read until this settles. */
  variablesValueGate?: Promise<Reply>;
  /** Other fixed filerefs the session already holds, the way
   * {@link startupAssigned} holds the snippet's: `assign` answers
   * `400`/5402 and the `files` collection lists each one. */
  heldFilerefs?: readonly string[];
  /** Overrides the `assign` reply for the named filerefs only. */
  assignReplyFor?: Readonly<Record<string, Reply>>;
  /** The value of the macro variable the inspect step saves its `SYSCC`
   * in (14c-ii). Absent means the read finds none. */
  inspectSyscc?: string;
  /** Builds the inspect helper's answer from the request the last job
   * carried in its `variables`, so it can echo that request's id. */
  inspectAnswer?: (request: Record<string, unknown>) => unknown;
  /** Splits the answer's JSON into the macro variables the helper leaves
   * (14c-iii); one chunk when absent. */
  inspectChunks?: (text: string) => Readonly<Record<string, string>>;
  /** The helper wrote its answer to a file: the read finds `PYVIYA_IAN`
   * set to `F`, and `getFile` serves the answer. */
  inspectViaFile?: boolean;
  /** Overrides the inspection's prefix read outright. */
  inspectReadReply?: Reply;
  /** Holds the first job-state read until this settles. */
  stateGate?: Promise<Reply>;
}

/** Where the router keeps a fixed fileref the session already holds,
 * lowercased as the service reports it (Finding 12.23). */
function heldFilerefPath(name: string): string {
  return `${SESSION_PATH}/filerefs/${name.toLowerCase()}`;
}

/** Where the router keeps a reattached session's snippet fileref. */
const STARTUP_FILEREF_PATH = heldFilerefPath(STARTUP_FILEREF_NAME);

/** The file name a `getFileProperties`/`getFile`/`deleteFile` href names —
 * the last path segment, `/content` stripped, percent-decoded. Mirrors how
 * `fileLinksFor` below builds those hrefs in the first place. */
function fileNameFromHref(href: string): string {
  const base = href.endsWith("/content")
    ? href.slice(0, -"/content".length)
    : href;
  const segment = base.split("/").pop() ?? "";
  return decodeURIComponent(segment);
}

/** One listing item's own link set, shaped like finding 68's confirmed
 * relations: `getFileProperties` and `getFile` as `GET`s, `deleteFile` as a
 * `DELETE` — never `self`/`delete`. */
function fileLinksFor(name: string): unknown[] {
  const path = `${SESSION_PATH}/files/cwd/${encodeURIComponent(name)}`;
  return [
    {
      rel: "getFileProperties",
      method: "GET",
      href: path,
      type: "application/vnd.sas.compute.file.properties",
    },
    {
      rel: "getFile",
      method: "GET",
      href: `${path}/content`,
    },
    { rel: "deleteFile", method: "DELETE", href: path },
  ];
}

/** A `ComputeClient` that answers every request `ProcPythonBackend` makes,
 * keyed on what the request is for rather than on when it arrives. */
function router(opts: RouterOptions): {
  readonly client: ComputeClient;
  readonly requests: ComputeRequest[];
  readonly deletedNames: readonly string[];
} {
  let filerefName = "unknown";
  let logCalls = 0;
  let filesCalls = 0;
  let assignCalls = 0;
  let executeCalls = 0;
  let sysccCalls = 0;
  let syserrortextCalls = 0;
  let directoryMemberCalls = 0;
  let getFileCalls = 0;
  let stateCalls = 0;
  let lastInspectRequest: Record<string, unknown> | undefined;
  const deletedNames: string[] = [];
  const inspectText = (): string | undefined =>
    opts.inspectAnswer === undefined || lastInspectRequest === undefined
      ? undefined
      : JSON.stringify(opts.inspectAnswer(lastInspectRequest));

  const requests: ComputeRequest[] = [];
  const client: ComputeClient = {
    send: async (request) => {
      requests.push(request);
      switch (request.link.rel) {
        case "files": {
          if (opts.filerefListReply !== undefined) {
            return opts.filerefListReply;
          }
          filesCalls += 1;
          if (
            opts.filerefListFailFirst !== undefined &&
            filesCalls <= opts.filerefListFailFirst
          ) {
            return rejected("compute-rejected", "500 Internal Server Error");
          }
          const listed: unknown[] = (opts.filerefList ?? []).map((id) => ({
            id,
          }));
          const heldListed = [
            ...(opts.startupAssigned === true && opts.startupListed !== false
              ? [STARTUP_FILEREF_NAME]
              : []),
            ...(opts.heldFilerefs ?? []),
          ];
          for (const name of heldListed) {
            const path = heldFilerefPath(name);
            listed.push({
              id: name.toLowerCase(),
              links: [
                { rel: "self", method: "GET", href: path },
                { rel: "alternate", method: "GET", href: path },
                { rel: "deassign", method: "DELETE", href: path },
              ],
            });
          }
          return ok(
            { count: listed.length, items: listed },
            { contentType: "application/vnd.sas.collection+json" },
          );
        }
        case "assign": {
          if (opts.assignGate !== undefined) return await opts.assignGate;
          if (opts.assignReply !== undefined) return opts.assignReply;
          const body = request.body as { name: string };
          const replyFor = opts.assignReplyFor?.[body.name];
          if (replyFor !== undefined) return replyFor;
          if (
            (opts.startupAssigned === true &&
              body.name === STARTUP_FILEREF_NAME) ||
            opts.heldFilerefs?.includes(body.name) === true
          ) {
            return {
              ok: false,
              reason: `The fileref "${body.name.toLowerCase()}" already exists.`,
              problem: {
                code: "compute-rejected",
                error: { status: 400, message: "", errorCode: 5402 },
              },
            };
          }
          assignCalls += 1;
          if (
            opts.assignConflicts !== undefined &&
            assignCalls <= opts.assignConflicts
          ) {
            return rejected(
              "compute-rejected",
              `The fileref "${body.name}" already exists.`,
              400,
            );
          }
          filerefName = body.name;
          return ok(
            {
              id: filerefName,
              links: [
                {
                  rel: "self",
                  method: "GET",
                  href: `${SESSION_PATH}/filerefs/${filerefName}`,
                },
                {
                  rel: "upload",
                  method: "PUT",
                  href: `${SESSION_PATH}/filerefs/${filerefName}/content`,
                  type: "application/octet-stream",
                },
              ],
            },
            { status: 201 },
          );
        }
        case "self":
          if (opts.selfReply !== undefined) return opts.selfReply;
          if (request.link.href.startsWith(`${SESSION_PATH}/filerefs/pyv`)) {
            const path = request.link.href;
            return ok(
              {
                id: path.split("/").pop(),
                links: [
                  { rel: "self", method: "GET", href: path },
                  {
                    rel: "upload",
                    method: "PUT",
                    href: `${path}/content`,
                    type: "application/octet-stream",
                  },
                ],
              },
              { etag: '"v2"' },
            );
          }
          return ok({ id: filerefName }, { etag: '"v1"' });
        case "upload":
          if (opts.uploadReply !== undefined) return opts.uploadReply;
          return ok(undefined, { status: 201 });
        case "execute": {
          executeCalls += 1;
          const carried = (
            request.body as { variables?: Record<string, string> }
          ).variables?.[INSPECT_REQUEST_NAME];
          if (carried !== undefined) {
            lastInspectRequest = JSON.parse(
              Buffer.from(carried, "base64").toString("utf8"),
            ) as Record<string, unknown>;
          }
          if (executeCalls === 1 && opts.executeGate !== undefined) {
            return await opts.executeGate;
          }
          if (opts.executeReply !== undefined) return opts.executeReply;
          return ok(
            {
              id: JOB_ID,
              state: "pending",
              links: [
                // Finding 75: `cancelJob` now reads this relation for a fresh
                // ETag immediately before its `PUT`, routing through the
                // same generic `case "self"` below (keyed on `rel` alone,
                // same as the fileref's own self link) — hence the shared
                // `'"v1"'` ETag rather than a job-specific one.
                { rel: "self", method: "GET", href: JOB_PATH },
                { rel: "state", method: "GET", href: `${JOB_PATH}/state` },
                {
                  rel: "log",
                  method: "GET",
                  href: `${JOB_PATH}/log`,
                  type: "application/vnd.sas.collection",
                },
                {
                  rel: "cancel",
                  method: "PUT",
                  href: `${JOB_PATH}/state?value=canceled`,
                },
              ],
            },
            { status: 201, etag: '"job-v1"' },
          );
        }
        case "log": {
          logCalls += 1;
          if (logCalls === 1 && opts.logGate !== undefined) {
            return await opts.logGate;
          }
          const later =
            logCalls > 1 ? opts.laterLogPages?.[logCalls - 2] : undefined;
          if (later !== undefined) {
            await new Promise<void>((resolve) => {
              setImmediate(resolve);
            });
          }
          const items =
            logCalls === 1 && opts.logLines !== undefined
              ? opts.logLines
              : (later ?? []);
          return ok(
            {
              count: 99,
              items,
              links: [{ rel: "self", method: "GET", href: `${JOB_PATH}/log` }],
            },
            { contentType: "application/vnd.sas.collection+json" },
          );
        }
        case "state":
          stateCalls += 1;
          if (stateCalls === 1 && opts.stateGate !== undefined) {
            return await opts.stateGate;
          }
          return ok(undefined, {
            status: 200,
            contentType: "text/plain",
            text: "completed",
            body: undefined,
          });
        case "cancel":
          if (opts.cancelReply !== undefined) return opts.cancelReply;
          return ok(undefined, { status: 204 });
        case "variables": {
          const prefix = variablePrefix(request.link.href);
          if (prefix === "PYVIYA_VARS") {
            if (opts.variablesValueGate !== undefined) {
              return await opts.variablesValueGate;
            }
            if (opts.variablesValueReply !== undefined) {
              return opts.variablesValueReply;
            }
            const found: Record<string, string> = {
              ...(opts.variablesSyscc === undefined
                ? {}
                : { PYVIYA_VARSCC: opts.variablesSyscc }),
              ...(opts.variablesValue === undefined
                ? {}
                : { PYVIYA_VARS: opts.variablesValue }),
              ...opts.prefetchValues,
            };
            return variableItems(found);
          }
          if (prefix === "PYVIYA_IA") {
            if (opts.inspectReadReply !== undefined) {
              return opts.inspectReadReply;
            }
            const text = inspectText();
            const answer =
              text === undefined
                ? {}
                : opts.inspectViaFile === true
                  ? { PYVIYA_IAN: "F" }
                  : (
                      opts.inspectChunks ??
                      ((all: string) => ({ PYVIYA_IAN: "1", PYVIYA_IA0: all }))
                    )(text);
            return variableItems({
              ...(opts.inspectSyscc === undefined
                ? {}
                : { PYVIYA_IACC: opts.inspectSyscc }),
              ...answer,
            });
          }
          const name = variableName(request.link.href);
          if (name === "SYSCC") {
            sysccCalls += 1;
            if (sysccCalls === 1 && opts.variablesGate !== undefined) {
              return await opts.variablesGate;
            }
            if (opts.sysccMissing === true) {
              return ok({ count: 0, items: [] });
            }
            return ok({ count: 1, items: [{ name, value: opts.syscc }] });
          }
          if (name === "SYSERRORTEXT") {
            syserrortextCalls += 1;
            if (
              syserrortextCalls === 1 &&
              opts.syserrortextGate !== undefined
            ) {
              return await opts.syserrortextGate;
            }
            if (opts.syserrortextReply !== undefined) {
              return opts.syserrortextReply;
            }
            return opts.syserrortext === undefined
              ? ok({ count: 0, items: [] })
              : ok({ count: 1, items: [{ name, value: opts.syserrortext }] });
          }
          if (name === "PYVIYA_STARTCC") {
            if (opts.startupSysccReply !== undefined) {
              return opts.startupSysccReply;
            }
            return opts.startupSyscc === undefined
              ? ok({ count: 0, items: [] })
              : ok({ count: 1, items: [{ name, value: opts.startupSyscc }] });
          }
          if (name === "PYVIYA_FLUSHCC") {
            if (opts.flushSysccReply !== undefined) {
              return opts.flushSysccReply;
            }
            return opts.flushSyscc === undefined
              ? ok({ count: 0, items: [] })
              : ok({ count: 1, items: [{ name, value: opts.flushSyscc }] });
          }
          return ok({ count: 0, items: [] });
        }
        case "getFiles":
          return ok({
            isDirectory: true,
            links: [
              {
                rel: "getDirectoryMembers",
                method: "GET",
                href: `${SESSION_PATH}/files/cwd/members`,
                type: "application/vnd.sas.collection",
              },
            ],
          });
        case "getDirectoryMembers": {
          directoryMemberCalls += 1;
          const override =
            opts.directoryMembersCallReply?.[directoryMemberCalls];
          if (override !== undefined) return override;
          const listing =
            directoryMemberCalls === 1
              ? (opts.filesBefore ?? [])
              : (opts.filesAfter ?? opts.filesBefore ?? []);
          return ok({
            count: listing.length,
            items: listing.map((file) => ({
              name: file.name,
              size: file.size,
              links: fileLinksFor(file.name),
            })),
          });
        }
        case "getFileProperties": {
          const name = fileNameFromHref(request.link.href);
          return ok({ name }, { etag: `"etag-${name}"` });
        }
        case "getFile": {
          getFileCalls += 1;
          if (getFileCalls === 1 && opts.fileContentGate !== undefined) {
            return await opts.fileContentGate;
          }
          const name = fileNameFromHref(request.link.href);
          if (opts.fileContentReply?.[name] !== undefined) {
            return opts.fileContentReply[name];
          }
          const text = inspectText();
          if (name === INSPECT_RESULT_FILE_NAME && text !== undefined) {
            return ok(null, { rawBody: new TextEncoder().encode(text) });
          }
          return ok(null, {
            rawBody: opts.fileContent?.[name] ?? new Uint8Array(),
          });
        }
        case "deleteFile": {
          const name = fileNameFromHref(request.link.href);
          if (opts.deleteFails?.includes(name)) {
            return rejected("compute-rejected", "500 Internal Server Error");
          }
          deletedNames.push(name);
          return ok(undefined, { status: 204 });
        }
        default:
          throw new Error(`unscripted request rel: ${request.link.rel}`);
      }
    },
  };
  return { client, requests, deletedNames };
}

/** The prefix a `startsWith` read of `variables` was asking for
 * (14c-iii). */
function variablePrefix(href: string): string | undefined {
  const query = href.split("?")[1];
  if (query === undefined) return undefined;
  const filter = new URLSearchParams(query).get("filter");
  if (filter === null) return undefined;
  return /^startsWith\(name,'(.*)'\)$/.exec(filter)?.[1];
}

/** A `variables` collection holding `values`. */
function variableItems(values: Readonly<Record<string, string>>): Reply {
  const items = Object.entries(values).map(([name, value]) => ({
    name,
    value,
  }));
  return ok({ count: items.length, items });
}

/** The `name` a filtered `variables` read was asking for. */
function variableName(href: string): string | undefined {
  const query = href.split("?")[1];
  if (query === undefined) return undefined;
  const filter = new URLSearchParams(query).get("filter");
  if (filter === null) return undefined;
  const match = /eq\(name,'(.*)'\)/.exec(filter);
  return match?.[1];
}

async function collect(
  outputs: AsyncIterable<RichOutput>,
): Promise<RichOutput[]> {
  const out: RichOutput[] = [];
  for await (const output of outputs) out.push(output);
  return out;
}

function flush(): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function texts(outputs: readonly RichOutput[]): string[] {
  return outputs
    .filter(
      (output): output is Extract<RichOutput, { mime: "text/plain" }> =>
        output.mime === "text/plain",
    )
    .map((output) => output.data);
}

function accept(result: BackendResult<ExecutionHandle>): ExecutionHandle {
  assert.ok(result.ok, "execute() did not accept the run");
  return result.value;
}

/** Each submitted job's `code` array, in order. */
function jobCodes(requests: readonly ComputeRequest[]): string[][] {
  return requests
    .filter((request) => request.link.rel === "execute")
    .map((request) => (request.body as { code: string[] }).code);
}

describe("ProcPythonBackend", () => {
  describe("capabilities", () => {
    it("reports the dialect it was constructed for, without I/O", () => {
      const { client } = router({ syscc: "0" });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      const capabilities = backend.capabilities();
      assert.equal(capabilities.dialect, "viya4");
      assert.equal(capabilities.deployment.kind, "viya4");
      assert.deepEqual(capabilities.runtime, { kind: "unprobed" });
    });
  });

  describe("connecting", () => {
    it("connects twice without complaint", async () => {
      const { client } = router({ syscc: "0" });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      assert.ok((await backend.connect()).ok);
      assert.ok((await backend.connect()).ok);
    });

    it("refuses to run before it is connected", async () => {
      const { client, requests } = router({ syscc: "0" });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      const result = await backend.execute(fakeProgram(), {
        freshNamespace: false,
      });
      assert.ok(!result.ok);
      assert.equal(result.problem.code, "not-connected");
      assert.equal(requests.length, 0);
    });
  });

  describe("a run that succeeds", () => {
    it("uploads, submits, forwards output and reports success", async () => {
      const { client, requests } = router({
        syscc: "0",
        logLines: [line("6")],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();

      const accepted = accept(
        await backend.execute(fakeProgram("print(2 + 4)"), {
          freshNamespace: false,
        }),
      );
      const outputs = await collect(accepted.outputs);
      const settled = await accepted.done;

      assert.ok(settled.ok);
      assert.ok(settled.value.succeeded);
      assert.deepEqual(settled.value.diagnostics, []);
      assert.deepEqual(texts(outputs), ["6\n"]);

      // Upload before the pre-run directory listing (ADR-0019 point 1),
      // before submission, before any log or variable read.
      const order = requests.map((request) => request.link.rel);
      assert.deepEqual(order.slice(0, 3), ["assign", "self", "upload"]);
      assert.equal(order[3], "getFiles");
      assert.equal(order[4], "getDirectoryMembers");
      assert.equal(order[5], "execute");
      assert.ok(order.includes("variables"));

      // `restart` was not composed in — `freshNamespace: false` was asked for.
      const submitted = requests.find(
        (request) => request.link.rel === "execute",
      );
      const code = (submitted?.body as { code: string[] }).code;
      // ADR-0014 amendment, finding 70: a trailing `run;` closes the step —
      // without it, the step's own log/SYSCC/file-writes never flush.
      // ADR-0038: the ODS wrapper surrounds both, close-first. ADR-0039: the
      // syntax-check recovery prefix comes before everything. ADR-0043:
      // notes are off from just after that prefix to the very end. ADR-0052:
      // the transfer-log step comes first inside the wrapper.
      const prefix = SESSION_RECOVERY.length;
      const quiet = prefix + QUIET_NOTES_BEFORE.length;
      const wrapped = quiet + ODS_WRAPPER_BEFORE.length;
      const user = wrapped + transferLogStep(false).length;
      assert.equal(
        code.length,
        user + 2 + ODS_WRAPPER_AFTER.length + QUIET_NOTES_AFTER.length,
      );
      assert.deepEqual(code.slice(0, prefix), [...SESSION_RECOVERY]);
      assert.deepEqual(code.slice(prefix, quiet), [...QUIET_NOTES_BEFORE]);
      assert.deepEqual(code.slice(quiet, wrapped), [...ODS_WRAPPER_BEFORE]);
      assert.deepEqual(code.slice(wrapped, user), [...transferLogStep(false)]);
      assert.ok(code[user]?.startsWith("proc python infile="));
      assert.ok(!code.some((statement) => statement.includes("restart")));
      assert.equal(code[user + 1], "run;");
      assert.deepEqual(code.slice(user + 2), [
        ...ODS_WRAPPER_AFTER,
        ...QUIET_NOTES_AFTER,
      ]);
    });

    it("restarts in the transfer-log step for a fresh namespace, not in the user's step (ADR-0052)", async () => {
      const { client, requests } = router({ syscc: "0" });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: true }),
      );
      // The fileref/job wire calls happen in the background after `execute`
      // has already resolved (ADR-0015: accepted, not finished) — `done` has
      // to be awaited before `requests` reflects them.
      await accepted.done;

      const submitted = requests.find(
        (request) => request.link.rel === "execute",
      );
      assert.ok(submitted !== undefined, "no job was ever submitted");
      const code = (submitted.body as { code: string[] }).code;
      // A restart turns `sas2py`'s log hiding back on (Finding 16.12), so
      // the step that turns it off has to be the one that restarts.
      const wrapped =
        SESSION_RECOVERY.length +
        QUIET_NOTES_BEFORE.length +
        ODS_WRAPPER_BEFORE.length;
      const user = wrapped + transferLogStep(true).length;
      assert.deepEqual(code.slice(wrapped, user), [
        "proc python restart;",
        "submit;",
        TRANSFER_LOG_CALL,
        "endsubmit;",
        "run;",
      ]);
      assert.match(code[user] ?? "", /^proc python infile=PY\d{6};$/);
      assert.equal(
        code.filter((statement) => statement.includes("restart")).length,
        1,
      );
    });

    it("turns `sas2py`'s log hiding off without failing on a release that lacks the switch (Finding 16.11)", () => {
      // `hideLOG(False)` is the documented switch; the `getattr` makes the
      // call a no-op rather than an `AttributeError` where it is missing.
      assert.equal(
        TRANSFER_LOG_CALL,
        'getattr(SAS, "hideLOG", lambda hide: None)(False)',
      );
      assert.deepEqual(transferLogStep(false), [
        "proc python;",
        "submit;",
        TRANSFER_LOG_CALL,
        "endsubmit;",
        "run;",
      ]);
    });

    it("drops the transfer-log step's prompt lines, and only those (Finding 16.12)", async () => {
      const { client } = router({
        syscc: "0",
        logLines: [
          line(">>>", "normal"),
          line(`62   ${TRANSFER_LOG_CALL}`, "source"),
          line("63   endsubmit;", "source"),
          line("64   run;", "source"),
          line(">>>", "normal"),
          line("step said something", "normal"),
          line(">>> ", "normal"),
          line("65   proc python infile=PY000001;", "source"),
          line(">>>", "normal"),
          line("user printed", "normal"),
          line(">>> ", "normal"),
        ],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      await accepted.done;

      // Prompts before the call's echo and after the next statement's are
      // the user's step's own, and stay.
      assert.deepEqual(texts(outputs), [
        ">>>\n",
        "step said something\n",
        ">>>\n",
        "user printed\n",
        ">>> \n",
      ]);
    });

    it("shows prompts again after dropped lines inside the transfer-log step", async () => {
      // The step's end may be among the dropped lines, so the run's own
      // prompts must not stay hidden. The first page is read before the
      // second overflows the cap of 3, so the span has begun when the drop
      // arrives: its own prompt is hidden, and the later ones are not.
      const { client } = router({
        syscc: "0",
        logLines: [
          line(`62   ${TRANSFER_LOG_CALL}`, "source"),
          line(">>>", "normal"),
        ],
        laterLogPages: [
          [
            line("lost", "normal"),
            line(">>>", "normal"),
            line(">>>", "normal"),
            line("after", "normal"),
          ],
        ],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
        undefined,
        { maxBufferedLines: 3 },
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      await accepted.done;

      assert.deepEqual(texts(outputs), [
        "[1 log line(s) dropped]\n",
        ">>>\n",
        ">>>\n",
        "after\n",
      ]);
    });

    it("puts the SAS log back right after leaving syntax-check mode (Finding 16.7)", async () => {
      // A failed `SAS.sd2df` leaves `proc printto` pointing the log at a
      // file, and every later job's log is then empty. The reset is a step,
      // so it has to follow `options nosyntaxcheck;` (a session still in
      // syntax-check mode would skip it) and precede everything else.
      const { client, requests } = router({ syscc: "0" });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      await accepted.done;

      const submitted = requests.find(
        (request) => request.link.rel === "execute",
      );
      assert.ok(submitted !== undefined, "no job was ever submitted");
      const code = (submitted.body as { code: string[] }).code;
      assert.deepEqual(code.slice(0, 3), [
        "options nosyntaxcheck;",
        "%if %sysfunc(getoption(obs))=0 %then %do; options obs=max; %end;",
        "proc printto; run;",
      ]);
    });

    it("drops note and source lines but keeps everything else", async () => {
      const { client } = router({
        syscc: "0",
        logLines: [
          line(
            "NOTE: Resuming Python state from previous PROC PYTHON invocation.",
            "note",
          ),
          line("real output", "normal"),
          line("something unrecognised", "mystery"),
        ],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      await accepted.done;

      assert.deepEqual(texts(outputs), [
        "real output\n",
        "something unrecognised\n",
      ]);
    });

    it("forwards a dropped-lines marker as its own text/plain output", async () => {
      // A first attempt at this test pushed 100,005 lines through the real
      // `DEFAULT_MAX_BUFFERED_LINES` (100,000) to provoke `logStream.ts`'s
      // `EventBuffer` into emitting a `{ kind: "dropped" }` event, and blew
      // past `.mocharc.json`'s deliberate 2-second unit-test budget on every
      // CI runner — "anything taking longer than two seconds is not slow, it
      // is stuck." `logBufferLimits` is the test-only seam added afterward so
      // this branch is cheaply reachable instead: a cap of 3 lines, fed 5 in
      // one poll, drops the oldest 2.
      const { client } = router({
        syscc: "0",
        logLines: [line("1"), line("2"), line("3"), line("4"), line("5")],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
        undefined,
        { maxBufferedLines: 3 },
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      const settled = await accepted.done;

      assert.ok(settled.ok);
      assert.ok(settled.value.succeeded);
      const dropped = texts(outputs).find((text) =>
        text.includes("log line(s) dropped"),
      );
      assert.equal(dropped, "[2 log line(s) dropped]\n");
      assert.deepEqual(
        texts(outputs).filter((text) => text !== dropped),
        ["3\n", "4\n", "5\n"],
      );
    });
  });

  describe("a run that raises", () => {
    it("reports an unhandled Python exception as a structured traceback, with the harness's <stdin> wrapper frames dropped (3c-ii, finding 39)", async () => {
      const { client } = router({
        syscc: "1012",
        syserrortext: "Unhandled Python exception.",
        logLines: [
          line("Traceback (most recent call last):"),
          line('  File "<stdin>", line 5, in <module>'),
          line('  File "<stdin>", line 2, in <module>'),
          line('  File "<string>", line 2, in <module>'),
          line("ValueError: boom-at-line-2"),
        ],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      const settled = await accepted.done;

      assert.ok(settled.ok);
      assert.ok(!settled.value.succeeded);
      assert.equal(settled.value.diagnostics.length, 1);
      assert.equal(
        settled.value.diagnostics[0]?.message,
        "ValueError: boom-at-line-2",
      );

      const traceback = outputs.find(
        (
          output,
        ): output is Extract<
          RichOutput,
          { mime: "application/vnd.python.traceback" }
        > => output.mime === "application/vnd.python.traceback",
      );
      assert.ok(traceback !== undefined, "no traceback was forwarded");
      assert.equal(traceback.data.message, "ValueError: boom-at-line-2");
      // Only the user's own frame survives — both `<stdin>` harness frames
      // are dropped, not just re-ordered.
      assert.deepEqual(traceback.data.frames, [
        { file: "<string>", line: 2, name: "<module>" },
      ]);
    });

    it("appends Show Environment guidance to a ModuleNotFoundError's diagnostic message, leaving the forwarded traceback's own message untouched (phase-3.md 3e, phase-4.md 4c)", async () => {
      const { client } = router({
        syscc: "1012",
        syserrortext: "Unhandled Python exception.",
        logLines: [
          line("Traceback (most recent call last):"),
          line('  File "<stdin>", line 5, in <module>'),
          line('  File "<stdin>", line 2, in <module>'),
          line('  File "<string>", line 1, in <module>'),
          line("ModuleNotFoundError: No module named 'polars'"),
        ],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      const settled = await accepted.done;

      assert.ok(settled.ok);
      assert.ok(!settled.value.succeeded);
      assert.equal(
        settled.value.diagnostics[0]?.message,
        "ModuleNotFoundError: No module named 'polars' Run \"Python on Viya: " +
          'Show Environment" to see what is installed on this connection.',
      );

      const traceback = outputs.find(
        (
          output,
        ): output is Extract<
          RichOutput,
          { mime: "application/vnd.python.traceback" }
        > => output.mime === "application/vnd.python.traceback",
      );
      assert.ok(traceback !== undefined, "no traceback was forwarded");
      // The forwarded traceback's own message is 4d's result-panel payload
      // and must read exactly as Python printed it — no guidance appended.
      assert.equal(
        traceback.data.message,
        "ModuleNotFoundError: No module named 'polars'",
      );
    });

    it("keeps every <string> frame when the user's own code recurses, dropping only the harness's leading <stdin> frames", async () => {
      // Only the *leading* run of `<stdin>` frames is the harness's: the
      // user's own code can recurse and print several `<string>` frames, and
      // none of them are mistaken for wrapper frames (3c-ii, finding 39).
      const { client } = router({
        syscc: "1012",
        syserrortext: "Unhandled Python exception.",
        logLines: [
          line("Traceback (most recent call last):"),
          line('  File "<stdin>", line 5, in <module>'),
          line('  File "<stdin>", line 2, in <module>'),
          line('  File "<string>", line 4, in <module>'),
          line('  File "<string>", line 2, in boom'),
          line("RecursionError: maximum recursion depth exceeded"),
        ],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      await accepted.done;

      const traceback = outputs.find(
        (
          output,
        ): output is Extract<
          RichOutput,
          { mime: "application/vnd.python.traceback" }
        > => output.mime === "application/vnd.python.traceback",
      );
      assert.ok(traceback !== undefined, "no traceback was forwarded");
      assert.deepEqual(traceback.data.frames, [
        { file: "<string>", line: 4, name: "<module>" },
        { file: "<string>", line: 2, name: "boom" },
      ]);
    });

    it("does not sweep the interpreter's bare >>> / ... prompt lines into the exception message (Finding 74, 5d-iii)", async () => {
      // On the error path `PROC PYTHON` interleaves prompt markers with the
      // log, typed `normal`, so `logFilter.ts` forwards them — and a run of
      // them sits right after the frame lines, where the message tail is read.
      // They are dropped from the message only; the live transcript still
      // shows them (that half of Finding 74 is deliberately not fixed here).
      const { client } = router({
        syscc: "1012",
        syserrortext: "Unhandled Python exception.",
        logLines: [
          line(">>>"),
          line("Traceback (most recent call last):"),
          line('  File "<string>", line 4, in <module>'),
          line('  File "<string>", line 2, in recurse'),
          line("  [Previous line repeated 995 more times]"),
          line("RecursionError: maximum recursion depth exceeded"),
          line(">>>"),
          line(">>> "),
        ],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      const settled = await accepted.done;

      const traceback = outputs.find(
        (
          output,
        ): output is Extract<
          RichOutput,
          { mime: "application/vnd.python.traceback" }
        > => output.mime === "application/vnd.python.traceback",
      );
      assert.ok(traceback !== undefined, "no traceback was forwarded");
      assert.equal(
        traceback.data.message,
        "[Previous line repeated 995 more times] RecursionError: maximum recursion depth exceeded",
      );
      assert.ok(settled.ok);
      assert.ok(!settled.value.succeeded);
      assert.equal(
        settled.value.diagnostics[0]?.message,
        "[Previous line repeated 995 more times] RecursionError: maximum recursion depth exceeded",
      );
    });

    it("leaves a >>> that is part of a real exception message alone — only bare prompt lines are dropped", async () => {
      const { client } = router({
        syscc: "1012",
        syserrortext: "Unhandled Python exception.",
        logLines: [
          line("Traceback (most recent call last):"),
          line('  File "<string>", line 1, in <module>'),
          line("SyntaxError: invalid syntax (>>> is not a statement)"),
        ],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      await accepted.done;

      const traceback = outputs.find(
        (
          output,
        ): output is Extract<
          RichOutput,
          { mime: "application/vnd.python.traceback" }
        > => output.mime === "application/vnd.python.traceback",
      );
      assert.ok(traceback !== undefined, "no traceback was forwarded");
      assert.equal(
        traceback.data.message,
        "SyntaxError: invalid syntax (>>> is not a statement)",
      );
      const settled = await accepted.done;
      assert.ok(settled.ok);
      assert.ok(!settled.value.succeeded);
      assert.equal(
        settled.value.diagnostics[0]?.message,
        "SyntaxError: invalid syntax (>>> is not a statement)",
      );
    });

    it("keeps a bare prompt line that falls between two real message lines — only the ends of the tail are trimmed", async () => {
      // A contrived but real shape: an exception message that itself embeds a
      // REPL transcript, so a bare `>>>` sits *inside* the tail. Trimming runs
      // from each end must not touch it.
      const { client } = router({
        syscc: "1012",
        syserrortext: "Unhandled Python exception.",
        logLines: [
          line(">>>"),
          line("Traceback (most recent call last):"),
          line('  File "<string>", line 1, in <module>'),
          line("AssertionError: expected the session to echo"),
          line(">>>"),
          line("the prompt back before continuing"),
          line(">>>"),
          line("..."),
        ],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      await accepted.done;

      const traceback = outputs.find(
        (
          output,
        ): output is Extract<
          RichOutput,
          { mime: "application/vnd.python.traceback" }
        > => output.mime === "application/vnd.python.traceback",
      );
      assert.ok(traceback !== undefined, "no traceback was forwarded");
      assert.equal(
        traceback.data.message,
        "AssertionError: expected the session to echo >>> the prompt back before continuing",
      );
    });

    it("accepted edge: a multi-line message whose own last line is exactly `...` loses it", async () => {
      // The known cost of trimming a run of prompt markers from the end of the
      // tail (see `PROMPT_LINES`' doc): `raise ValueError("boom\n...")` renders
      // its message across two lines, the second being exactly `...`, which is
      // indistinguishable from the continuation prompt and gets trimmed. This
      // pins the behaviour so a future smarter trim is a deliberate change,
      // not a surprise.
      const { client } = router({
        syscc: "1012",
        syserrortext: "Unhandled Python exception.",
        logLines: [
          line("Traceback (most recent call last):"),
          line('  File "<string>", line 1, in <module>'),
          line("ValueError: boom"),
          line("..."),
        ],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      await accepted.done;

      const traceback = outputs.find(
        (
          output,
        ): output is Extract<
          RichOutput,
          { mime: "application/vnd.python.traceback" }
        > => output.mime === "application/vnd.python.traceback",
      );
      assert.ok(traceback !== undefined, "no traceback was forwarded");
      assert.equal(traceback.data.message, "ValueError: boom");
    });

    it("keeps a user-generated <stdin> frame that appears below a real frame, blocking finding from PR #61's review", async () => {
      // Regression test for a real bug an automated reviewer caught before
      // merge: a first version of this filter dropped every frame labelled
      // `<stdin>` wherever it appeared, which would silently erase a frame
      // the user's own code produces via `compile(src, "<stdin>", "exec")` (or
      // `eval`/`exec` against a code object built that way) — a real,
      // legitimate frame, not a harness artifact, because it can only ever
      // appear below at least one non-harness frame. Only the harness's
      // *leading* run at the top of the stack should be dropped.
      const { client } = router({
        syscc: "1012",
        syserrortext: "Unhandled Python exception.",
        logLines: [
          line("Traceback (most recent call last):"),
          line('  File "<stdin>", line 5, in <module>'),
          line('  File "<stdin>", line 2, in <module>'),
          line('  File "<string>", line 3, in <module>'),
          line('  File "<stdin>", line 1, in <module>'),
          line("ValueError: boom-from-compiled-stdin"),
        ],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      await accepted.done;

      const traceback = outputs.find(
        (
          output,
        ): output is Extract<
          RichOutput,
          { mime: "application/vnd.python.traceback" }
        > => output.mime === "application/vnd.python.traceback",
      );
      assert.ok(traceback !== undefined, "no traceback was forwarded");
      // The two leading harness frames are gone; the user's own `<string>`
      // frame AND the user-generated `<stdin>` frame below it both survive.
      assert.deepEqual(traceback.data.frames, [
        { file: "<string>", line: 3, name: "<module>" },
        { file: "<stdin>", line: 1, name: "<module>" },
      ]);
    });

    it("reports an empty frame list, not a plain-message fallback, when only the harness's own <stdin> frames are present", async () => {
      // A header genuinely found, with genuine frame lines following it, but
      // every one of them is the harness's own `<stdin>` — the harness itself
      // failing rather than the user's code. Distinct from "no frame lines at
      // all", which still falls back to a plain message below.
      const { client } = router({
        syscc: "1012",
        syserrortext: "Unhandled Python exception.",
        logLines: [
          line("Traceback (most recent call last):"),
          line('  File "<stdin>", line 5, in <module>'),
          line("RuntimeError: harness-only-failure"),
        ],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      await accepted.done;

      const traceback = outputs.find(
        (
          output,
        ): output is Extract<
          RichOutput,
          { mime: "application/vnd.python.traceback" }
        > => output.mime === "application/vnd.python.traceback",
      );
      assert.ok(traceback !== undefined, "no traceback was forwarded");
      assert.equal(
        traceback.data.message,
        "RuntimeError: harness-only-failure",
      );
      assert.deepEqual(traceback.data.frames, []);
    });

    it("synthesizes a message when frames are followed only by bare prompt lines (Finding 74, 5d-iii)", async () => {
      // Header + a real user frame, but every line after it is a bare `>>>` —
      // so the tail trims to empty and `parseTraceback` makes the message up.
      // `outputChannel.ts` must still print this: it never streamed.
      const { client } = router({
        syscc: "1012",
        syserrortext: "Unhandled Python exception.",
        logLines: [
          line("Traceback (most recent call last):"),
          line('  File "<string>", line 2, in <module>'),
          line(">>>"),
          line(">>> "),
        ],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      const settled = await accepted.done;

      const traceback = outputs.find(
        (
          output,
        ): output is Extract<
          RichOutput,
          { mime: "application/vnd.python.traceback" }
        > => output.mime === "application/vnd.python.traceback",
      );
      assert.ok(traceback !== undefined, "no traceback was forwarded");
      assert.equal(traceback.data.message, "an unhandled Python exception");
      assert.deepEqual(traceback.data.frames, [
        { file: "<string>", line: 2, name: "<module>" },
      ]);
      assert.ok(settled.ok);
      assert.ok(!settled.value.succeeded);
      assert.equal(
        settled.value.diagnostics[0]?.message,
        "an unhandled Python exception",
      );
    });

    it("falls back to a plain message for SYSCC=1012 with no traceback header at all", async () => {
      // `parseTraceback` returns `undefined` when no `Traceback (most recent
      // call last):` line is found — a `SYSCC=1012` run whose log was
      // truncated or never actually printed one. Untested either way before
      // this; pins the fallback rather than assuming it.
      const { client } = router({
        syscc: "1012",
        syserrortext: "Unhandled Python exception.",
        logLines: [line("some ordinary output, no traceback here")],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      const settled = await accepted.done;

      assert.ok(settled.ok);
      assert.ok(!settled.value.succeeded);
      assert.equal(
        settled.value.diagnostics[0]?.message,
        "Unhandled Python exception.",
      );
      assert.ok(
        !outputs.some(
          (output) => output.mime === "application/vnd.python.traceback",
        ),
      );
    });

    it("falls back to a plain message for SYSCC=1012 with a header but no frame lines", async () => {
      // The header-found, zero-frames path — `parseTraceback` also returns
      // `undefined` here, distinct from "no header at all" above but exercising
      // the same fallback. Not previously tested.
      const { client } = router({
        syscc: "1012",
        syserrortext: "Unhandled Python exception.",
        logLines: [
          line("Traceback (most recent call last):"),
          line("ValueError: boom-with-no-frames"),
        ],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      const settled = await accepted.done;

      assert.ok(settled.ok);
      assert.ok(!settled.value.succeeded);
      assert.equal(
        settled.value.diagnostics[0]?.message,
        "Unhandled Python exception.",
      );
      assert.ok(
        !outputs.some(
          (output) => output.mime === "application/vnd.python.traceback",
        ),
      );
    });

    it("reports a SAS-side error as a message, with no traceback to invent", async () => {
      const { client } = router({
        syscc: "3000",
        syserrortext:
          "180-322: Statement is not valid or it is used out of proper order.",
        logLines: [line("ERROR: some statement was wrong.", "error")],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      const settled = await accepted.done;

      assert.ok(settled.ok);
      assert.ok(!settled.value.succeeded);
      assert.equal(
        settled.value.diagnostics[0]?.message,
        "180-322: Statement is not valid or it is used out of proper order.",
      );
      assert.ok(
        !outputs.some(
          (output) => output.mime === "application/vnd.python.traceback",
        ),
      );
    });

    it("still reports the failure when reading SYSERRORTEXT itself fails", async () => {
      // `readSyscc`'s own doc comment calls this "best-effort": a failure
      // reading SYSERRORTEXT does not undo a program SYSCC already confirmed
      // failed, it just means the run is reported without the SAS-side
      // message. Every other SYSERRORTEXT-adjacent test only ever gated or
      // cancelled this read; a genuine, non-cancellation failure here (a
      // dropped session) had never been exercised.
      const { client } = router({
        syscc: "3000",
        syserrortextReply: rejected("compute-rejected", "404 Not Found"),
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const settled = await accepted.done;

      assert.ok(settled.ok);
      assert.ok(!settled.value.succeeded);
      assert.equal(
        settled.value.diagnostics[0]?.message,
        "SAS reported an error (SYSCC=3000)",
      );
    });
  });

  describe("busy", () => {
    it("refuses a second run while one is in flight, naming it", async () => {
      const { client } = router({
        syscc: "0",
        logGate: deferred<Reply>().promise,
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const first = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      assert.ok(backend.busy);

      const second = await backend.execute(fakeProgram("print(2)"), {
        freshNamespace: false,
      });
      assert.ok(!second.ok);
      assert.equal(second.problem.code, "busy");
      // `assert.equal` above already narrows `second.problem` to the `busy`
      // variant, so `running` is reachable without re-checking `code`.
      assert.equal(second.problem.running, first.id);
    });

    it("defers to the shared guard when another window holds the claim", async () => {
      const { client } = router({ syscc: "0" });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(true),
      );
      await backend.connect();

      const result = await backend.execute(fakeProgram(), {
        freshNamespace: false,
      });
      assert.ok(!result.ok);
      assert.equal(result.problem.code, "busy");
    });

    it("refuses via the guard's own race, even though isBusy() reads clear", async () => {
      // The scenario `procPython.ts`'s doc comment gives for why `busy`
      // delegates to a guard at all: another window's `startSubmission()` can
      // win in the gap after this backend's own `isBusy()` already read
      // clear. The shared `guard()` fixture cannot represent that; this one
      // (`racingGuard()`) can, and it was untested either way before this.
      const { client, requests } = router({ syscc: "0" });
      const raced = racingGuard();
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        raced,
      );
      await backend.connect();

      const result = await backend.execute(fakeProgram(), {
        freshNamespace: false,
      });
      assert.ok(!result.ok);
      assert.equal(result.problem.code, "busy");
      assert.deepEqual([...raced.calls], ["start"]);
      assert.equal(requests.length, 0);
    });

    it("releases the guard once the run settles", async () => {
      const { client } = router({ syscc: "0" });
      const submissionGuard = guard();
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        submissionGuard,
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      await accepted.done;

      assert.ok(!backend.busy);
      assert.deepEqual([...submissionGuard.calls], ["start", "end"]);
    });
  });

  describe("cancelling", () => {
    it("aborts mid-transfer, before any job exists", async () => {
      const gate = deferred<Reply>();
      const { client, requests } = router({
        syscc: "0",
        assignGate: gate.promise,
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      await flush();
      assert.deepEqual(
        requests.map((request) => request.link.rel),
        ["assign"],
      );

      const cancelled = await backend.cancel(accepted);
      assert.ok(cancelled.ok);

      gate.resolve(rejected("compute-unreachable", "aborted"));
      const settled = await accepted.done;
      assert.ok(!settled.ok);
      assert.equal(settled.problem.code, "cancelled");
      assert.ok(!backend.busy);
    });

    it("cancels the job once it exists", async () => {
      const gate = deferred<Reply>();
      const { client, requests } = router({
        syscc: "0",
        logGate: gate.promise,
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      await flush();
      assert.ok(requests.some((request) => request.link.rel === "log"));

      const cancelled = await backend.cancel(accepted);
      assert.ok(cancelled.ok);
      assert.ok(requests.some((request) => request.link.rel === "cancel"));

      gate.resolve(ok({ count: 0, items: [] }));
      const settled = await accepted.done;
      assert.ok(!settled.ok);
      assert.equal(settled.problem.code, "cancelled");
    });

    it("reports a failed cancel PUT as backend-failed, distinct from the run's own outcome", async () => {
      // `cancelActive`'s own `stream.cancel()` branch (the job's `cancel` PUT
      // itself failing, rather than the run failing) had no test of its own.
      const gate = deferred<Reply>();
      const { client } = router({
        syscc: "0",
        logGate: gate.promise,
        cancelReply: rejected("compute-rejected", "500 Internal Server Error"),
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      await flush();

      const cancelled = await backend.cancel(accepted);
      assert.ok(!cancelled.ok);
      assert.equal(cancelled.problem.code, "backend-failed");

      gate.resolve(ok({ count: 0, items: [] }));
      // The run itself still settles as cancelled — `cancelActive` aborts the
      // controller unconditionally before ever asking `stream.cancel()` to
      // confirm anything, so the failed PUT above changes `cancel()`'s own
      // result and not `done`'s.
      const settled = await accepted.done;
      assert.ok(!settled.ok);
      assert.equal(settled.problem.code, "cancelled");
    });

    it("cancels a run even after the job is already terminal, before the outcome is read", async () => {
      // `LogStream.cancel` is a documented no-op once the job is observed
      // terminal, which happens before the trailing drain and well before
      // `SYSCC` is read. A `cancel()` landing in that window must still make
      // `done` resolve as cancelled rather than as a real outcome — the gap
      // an adversarial review of this slice found and this test pins.
      const gate = deferred<Reply>();
      const { client, requests } = router({
        syscc: "0",
        variablesGate: gate.promise,
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      await flush();
      assert.ok(requests.some((request) => request.link.rel === "variables"));
      // The job is already terminal and its log fully drained, so
      // `stream.cancel()` alone would be a no-op here.
      assert.ok(!requests.some((request) => request.link.rel === "cancel"));

      const cancelled = await backend.cancel(accepted);
      assert.ok(cancelled.ok);

      gate.resolve(ok({ count: 1, items: [{ name: "SYSCC", value: "0" }] }));
      const settled = await accepted.done;
      assert.ok(!settled.ok);
      assert.equal(settled.problem.code, "cancelled");
    });

    it("cancels a run even after SYSCC confirms failure, before SYSERRORTEXT is read", async () => {
      // The `isCurrentRunAborted()` check right after the `SYSCC` read closes
      // the cancel-race window for a *successful* run, but a failing run goes
      // on to read `SYSERRORTEXT` before returning — an asymmetric second
      // window an adversarial review of this slice found, since only the
      // success path had been guarded. This pins the fix: the check is
      // repeated after that second read too.
      const gate = deferred<Reply>();
      const { client, requests } = router({
        syscc: "1012",
        syserrortextGate: gate.promise,
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      await flush();
      assert.ok(
        requests.some(
          (request) =>
            request.link.rel === "variables" &&
            variableName(request.link.href) === "SYSERRORTEXT",
        ),
      );

      const cancelled = await backend.cancel(accepted);
      assert.ok(cancelled.ok);

      gate.resolve(
        ok({ count: 1, items: [{ name: "SYSERRORTEXT", value: "boom" }] }),
      );
      const settled = await accepted.done;
      assert.ok(!settled.ok);
      assert.equal(settled.problem.code, "cancelled");
    });

    it("succeeds and does nothing for a run that already settled", async () => {
      const { client } = router({ syscc: "0" });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      await accepted.done;

      const cancelled = await backend.cancel(accepted);
      assert.ok(cancelled.ok);
    });

    it("closes cleanly when nothing is in flight", async () => {
      // Every other close() test here has an execute() or reset() run
      // active at the moment of the call, so `this.active !== undefined`'s
      // false arm — close() called with nothing running, the ordinary case
      // of tearing down an idle backend — had never been exercised.
      const { client } = router({ syscc: "0" });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();

      await backend.close();

      const result = await backend.execute(fakeProgram(), {
        freshNamespace: false,
      });
      assert.ok(!result.ok);
      assert.equal(result.problem.code, "not-connected");
    });

    it("closing cancels what is in flight and disconnects", async () => {
      const gate = deferred<Reply>();
      const { client } = router({ syscc: "0", assignGate: gate.promise });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      await flush();

      await backend.close();
      gate.resolve(rejected("compute-unreachable", "aborted"));
      const settled = await accepted.done;
      assert.ok(!settled.ok);
      assert.equal(settled.problem.code, "cancelled");

      const reconnected = await backend.execute(fakeProgram(), {
        freshNamespace: false,
      });
      assert.ok(!reconnected.ok);
      assert.equal(reconnected.problem.code, "not-connected");
    });

    it("reports a failed cancellation during close() to an injected sink, rather than discarding it", async () => {
      // A Codex review flagged this: close() awaited cancelActive() and then
      // unconditionally threw the result away, even when the job's own
      // `cancel` PUT itself failed. `ExecutionBackend.close()`'s own doc
      // comment already promises this case is "logged, not returned" — the
      // sink is what actually makes that true.
      const gate = deferred<Reply>();
      const { client } = router({
        syscc: "0",
        logGate: gate.promise,
        cancelReply: rejected("compute-rejected", "500 Internal Server Error"),
      });
      const reasons: string[] = [];
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
        (reason) => reasons.push(reason),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      await flush();

      await backend.close();
      gate.resolve(ok({ count: 0, items: [] }));
      await accepted.done;

      assert.equal(reasons.length, 1);
      assert.ok(reasons[0]?.includes("cancelling the run"));
    });

    it("still resolves close() without a sink, the same failure just discarded as before", async () => {
      // No behaviour change for every existing construction of this class,
      // which passes no fifth argument at all.
      const gate = deferred<Reply>();
      const { client } = router({
        syscc: "0",
        logGate: gate.promise,
        cancelReply: rejected("compute-rejected", "500 Internal Server Error"),
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      await flush();

      await backend.close();
      gate.resolve(ok({ count: 0, items: [] }));
      await accepted.done;

      const reconnected = await backend.execute(fakeProgram(), {
        freshNamespace: false,
      });
      assert.ok(!reconnected.ok);
      assert.equal(reconnected.problem.code, "not-connected");
    });
  });

  describe("failures translated from the compute layer", () => {
    it("reports a session with no SYSCC variable as backend-failed", async () => {
      // Finding 37 says every session carries SYSCC; `readVariable` still
      // reports `undefined` rather than assuming that, per its own doc
      // comment, and this pins what `runProgram` does with that surprise
      // instead of leaving the branch untested.
      const { client } = router({ syscc: "0", sysccMissing: true });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const settled = await accepted.done;

      assert.ok(!settled.ok);
      assert.equal(settled.problem.code, "backend-failed");
      // `assert.equal` above already narrows `settled.problem` to the
      // `backend-failed` variant, so `detail` is reachable without
      // re-checking `code`.
      assert.ok(settled.problem.detail.includes(`"SYSCC"`));
    });

    it("reports a failed upload as transfer-failed, and never submits a job", async () => {
      const { client, requests } = router({
        syscc: "0",
        assignReply: rejected("compute-rejected", "428 Precondition Required"),
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      // `execute()` itself still resolves accepted — it settles as soon as
      // the run is accepted, before the upload even starts — so the transfer
      // failure surfaces on `done`, not on this call's own result.
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const result = await accepted.done;

      assert.ok(!result.ok);
      assert.equal(result.problem.code, "transfer-failed");
      assert.ok(!requests.some((request) => request.link.rel === "execute"));
    });

    it("reports a failed ETag re-read as transfer-failed, and never uploads or submits", async () => {
      // `assignReply` above only exercises the `assign` POST failing;
      // `writeFilerefContent`'s own `self` GET (the fresh-ETag re-read) is a
      // second, distinct failure path that had no test of its own.
      const { client, requests } = router({
        syscc: "0",
        selfReply: rejected("compute-rejected", "404 Not Found"),
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const result = await accepted.done;

      assert.ok(!result.ok);
      assert.equal(result.problem.code, "transfer-failed");
      assert.ok(!requests.some((request) => request.link.rel === "upload"));
      assert.ok(!requests.some((request) => request.link.rel === "execute"));
    });

    it("reports a failed content upload as transfer-failed, and never submits a job", async () => {
      // The `upload` PUT itself failing (finding 36's `428 Precondition
      // Required` shape) — distinct from both the `assign` and `self`
      // failures above, and also untested until now.
      const { client, requests } = router({
        syscc: "0",
        uploadReply: rejected("compute-rejected", "428 Precondition Required"),
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const result = await accepted.done;

      assert.ok(!result.ok);
      assert.equal(result.problem.code, "transfer-failed");
      assert.ok(!requests.some((request) => request.link.rel === "execute"));
    });

    it("reports a session gone during the upload as backend-gone, not transfer-failed", async () => {
      // Phase 3's 3f slice, 2026-08-28: `translate()` used to pick
      // `transfer-failed` unconditionally for the upload stage, even when
      // the underlying `ComputeFailure` was already `session-gone` — the
      // exact shape a dead or reaped session produces on the very first
      // request of a run, since `fileref.ts` maps every one of its own
      // failures through `asSessionGone`. Mirrors "reports a session gone
      // while submitting as backend-gone" below, but for the transfer stage.
      const { client } = router({
        syscc: "0",
        assignReply: {
          ok: false,
          reason: "the compute session is no longer available",
          problem: { code: "session-gone", error: { status: 404 } },
        },
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const result = await accepted.done;

      assert.ok(!result.ok);
      assert.equal(result.problem.code, "backend-gone");
    });

    it("reports compute-unreachable while submitting as backend-gone too", async () => {
      // The existing "session gone" test below exercises one of the two
      // conditions `translate()`'s own doc comment names as recoverable
      // (`session-gone`); `compute-unreachable` is the other, and was never
      // separately exercised.
      const { client } = router({
        syscc: "0",
        executeReply: {
          ok: false,
          reason: "the compute service could not be reached",
          problem: { code: "compute-unreachable", detail: "aborted" },
        },
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const settled = await accepted.done;

      assert.ok(!settled.ok);
      assert.equal(settled.problem.code, "backend-gone");
    });

    it("reports an over-cap response while submitting as backend-failed, not backend-gone", async () => {
      // 12f: before `compute-response-too-large` existed, a body over the
      // transport's cap arrived as `compute-unreachable` and so read as a
      // session worth reconnecting to — but the request was answered, and a
      // new session would get the same answer.
      const { client } = router({
        syscc: "0",
        executeReply: {
          ok: false,
          reason: "POST /jobs answered with a body over 1048576 bytes",
          problem: { code: "compute-response-too-large", limitBytes: 1048576 },
        },
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const settled = await accepted.done;

      assert.ok(!settled.ok);
      assert.equal(settled.problem.code, "backend-failed");
    });

    it("reports a session gone while submitting as backend-gone", async () => {
      const { client } = router({
        syscc: "0",
        executeReply: {
          ok: false,
          reason: "the compute session is no longer available",
          problem: { code: "session-gone", error: { status: 404 } },
        },
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const settled = await accepted.done;

      assert.ok(!settled.ok);
      assert.equal(settled.problem.code, "backend-gone");
    });

    it("reports an otherwise-rejected submission as backend-failed", async () => {
      const { client } = router({
        syscc: "0",
        executeReply: rejected("compute-rejected", "500 Internal Server Error"),
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const settled = await accepted.done;

      assert.ok(!settled.ok);
      assert.equal(settled.problem.code, "backend-failed");
    });
  });

  describe("fileref allocation across a reattached session (Finding 72)", () => {
    const assignNames = (requests: readonly ComputeRequest[]): string[] =>
      requests
        .filter((request) => request.link.rel === "assign")
        .map((request) => (request.body as { name: string }).name);

    it("seeds the counter past the PYnnnnnn filerefs the session already holds", async () => {
      const { client, requests } = router({
        syscc: "0",
        filerefList: ["PY000001", "PY000002", "PY000005"],
      });
      const backend = new ProcPythonBackend(
        client,
        sessionWithFilerefList(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const settled = await accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      ).done;

      assert.ok(settled.ok);
      // The `files` GET happens before the first `assign`, and the first name
      // tried is one past the highest held — not `PY000001`.
      const order = requests.map((request) => request.link.rel);
      assert.ok(order.indexOf("files") < order.indexOf("assign"));
      assert.deepEqual(assignNames(requests), ["PY000006"]);
    });

    it("reads the collection once, not before every run", async () => {
      const { client, requests } = router({
        syscc: "0",
        filerefList: ["PY000004"],
      });
      const backend = new ProcPythonBackend(
        client,
        sessionWithFilerefList(),
        dialect(),
        guard(),
      );
      await backend.connect();
      await accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      ).done;
      await accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      ).done;

      assert.equal(
        requests.filter((request) => request.link.rel === "files").length,
        1,
      );
      assert.deepEqual(assignNames(requests), ["PY000005", "PY000006"]);
    });

    it("ignores collection entries that are not PY + six digits", async () => {
      const { client, requests } = router({
        syscc: "0",
        filerefList: ["scratch", "PY000003", "PYABCDEF", "PY0003", "PY0000012"],
      });
      const backend = new ProcPythonBackend(
        client,
        sessionWithFilerefList(),
        dialect(),
        guard(),
      );
      await backend.connect();
      await accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      ).done;

      assert.deepEqual(assignNames(requests), ["PY000004"]);
    });

    it("does not fail the run when the collection listing fails", async () => {
      const { client, requests } = router({
        syscc: "0",
        filerefListReply: rejected(
          "compute-rejected",
          "500 Internal Server Error",
        ),
      });
      const backend = new ProcPythonBackend(
        client,
        sessionWithFilerefList(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const settled = await accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      ).done;

      assert.ok(settled.ok);
      // Counter untouched, so the bounded retry is the only thing standing
      // between this and a collision — here nothing is actually held, so the
      // first name works.
      assert.deepEqual(assignNames(requests), ["PY000001"]);
    });

    it("retries the listing on the next run after a transient failure, rather than disabling the seed", async () => {
      // A failed `files` GET must not stick the backend on the 16-attempt
      // retry for the rest of the connection — that cannot walk past a
      // reattached session holding more than 16 `PYnnnnnn` names. The flag is
      // only set once a listing actually comes back.
      const { client, requests } = router({
        syscc: "0",
        filerefListFailFirst: 1,
        filerefList: ["PY000001", "PY000002", "PY000005"],
      });
      const backend = new ProcPythonBackend(
        client,
        sessionWithFilerefList(),
        dialect(),
        guard(),
      );
      await backend.connect();

      // First run: the listing 500s, so the counter stays at zero.
      const first = await accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      ).done;
      assert.ok(first.ok);

      // Second run: the listing is retried, succeeds, and seeds past the
      // highest held name — so this run's fileref jumps to PY000006 rather
      // than continuing from PY000002.
      const second = await accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      ).done;
      assert.ok(second.ok);

      assert.equal(
        requests.filter((request) => request.link.rel === "files").length,
        2,
        "the listing was not retried after its first failure",
      );
      assert.deepEqual(assignNames(requests), ["PY000001", "PY000006"]);
    });

    it("retries a name collision under the next name", async () => {
      const { client, requests } = router({ syscc: "0", assignConflicts: 2 });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const settled = await accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      ).done;

      assert.ok(settled.ok);
      assert.deepEqual(assignNames(requests), [
        "PY000001",
        "PY000002",
        "PY000003",
      ]);
    });

    it("gives up after the attempt budget, reported as transfer-failed", async () => {
      const { client, requests } = router({ syscc: "0", assignConflicts: 999 });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const settled = await accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      ).done;

      assert.ok(!settled.ok);
      assert.equal(settled.problem.code, "transfer-failed");
      assert.equal(assignNames(requests).length, 16);
    });

    it("does not retry a non-4xx assign failure", async () => {
      const { client, requests } = router({
        syscc: "0",
        assignReply: rejected("compute-rejected", "500 Internal Server Error"),
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const settled = await accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      ).done;

      assert.ok(!settled.ok);
      assert.equal(settled.problem.code, "transfer-failed");
      assert.equal(assignNames(requests).length, 1);
    });

    it("does not retry a session that is gone, and reports it as such", async () => {
      const { client, requests } = router({
        syscc: "0",
        assignReply: rejected("compute-rejected", "no such session", 404),
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const settled = await accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      ).done;

      assert.ok(!settled.ok);
      assert.equal(settled.problem.code, "backend-gone");
      assert.equal(assignNames(requests).length, 1);
    });
  });

  describe("reset", () => {
    it("restarts the interpreter without submitting Python", async () => {
      const { client, requests } = router({ syscc: "0" });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const result = await backend.reset();

      assert.ok(result.ok);
      const submitted = requests.find(
        (request) => request.link.rel === "execute",
      );
      const code = (submitted?.body as { code: string[] }).code;
      // ADR-0014 amendment, finding 70: `reset()`'s own step needs the same
      // trailing `run;` `runProgram`'s does, for the same reason. ADR-0039,
      // Finding 12.19: the recovery prefix is what lets a restart succeed on
      // a session a failed SAS step left in syntax-check mode. Finding 16.7:
      // its last line puts back a log a failed `sd2df` left redirected.
      assert.deepEqual(code, [
        "options nosyntaxcheck;",
        "%if %sysfunc(getoption(obs))=0 %then %do; options obs=max; %end;",
        "proc printto; run;",
        "proc python restart;",
        "run;",
      ]);
    });

    it("refuses while an execute() run is in flight, naming it", async () => {
      // `reset()`'s own `busy` check reads `this.active?.id ?? "a run in
      // another window"`, the same fallback `execute()`'s naming does — but
      // every existing reset()-vs-guard test left `this.active` undefined
      // (the guard alone was busy). This is the other half: a run already in
      // flight on *this* instance, so `this.active` really is defined and its
      // id is what should be named.
      const { client } = router({
        syscc: "0",
        logGate: deferred<Reply>().promise,
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const running = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );

      const result = await backend.reset();
      assert.ok(!result.ok);
      assert.equal(result.problem.code, "busy");
      assert.equal(result.problem.running, running.id);
    });

    it("reports a failed restart via SYSCC, not just a terminal job", async () => {
      // A Codex review flagged this as a real gap: reset() previously
      // trusted the job's own terminal state and never read SYSCC, so a
      // restart that itself failed (a missing PROC PYTHON license, or any
      // SAS-side error during `proc python restart;`) was reported as
      // success — exactly the trap ADR-0014/finding 33 already closed for
      // execute(), left open here.
      const { client } = router({
        syscc: "3000",
        syserrortext:
          "180-322: Statement is not valid or it is used out of proper order.",
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const result = await backend.reset();

      assert.ok(!result.ok);
      assert.equal(result.problem.code, "backend-failed");
      assert.equal(
        result.problem.detail,
        "180-322: Statement is not valid or it is used out of proper order.",
      );
    });

    it("falls back to a plain message when a failed restart's SYSERRORTEXT is empty", async () => {
      const { client } = router({ syscc: "3000" });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const result = await backend.reset();

      assert.ok(!result.ok);
      assert.equal(result.problem.code, "backend-failed");
      assert.equal(
        result.problem.detail,
        "SAS reported an error while restarting the interpreter (SYSCC=3000)",
      );
    });

    it("is stopped by close(), the same as an execute() run", async () => {
      // reset() has no ExecutionHandle and no entry in `this.active`, so
      // close() cannot find it through the same path cancel() uses — an
      // adversarial review of this slice found close() silently leaving an
      // in-flight reset() to run to completion unattended. This pins the fix:
      // close() also aborts reset()'s own controller.
      const gate = deferred<Reply>();
      const { client } = router({ syscc: "0", executeGate: gate.promise });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();

      const resetting = backend.reset();
      await flush();
      await backend.close();
      gate.resolve(rejected("compute-unreachable", "aborted"));

      const result = await resetting;
      assert.ok(!result.ok);
      assert.equal(result.problem.code, "cancelled");
    });

    it("reads its own stream's natural cancelled outcome, not just an aborted createJob", async () => {
      // The test above closes while `createJob` itself is still in flight, so
      // `reset()` returns via `translate()`'s own `isCurrentRunAborted()`
      // check and never reaches `ended.value.outcome === "cancelled"` at all.
      // Aborting *after* the job exists and its log stream is polling reaches
      // that second, distinct branch instead: `streamJobLog`'s pump notices
      // the caller's signal abort between reads and settles `done` with
      // `{ outcome: "cancelled" }` on its own, with no explicit
      // `stream.cancel()` call from this backend at all.
      const gate = deferred<Reply>();
      const { client } = router({ syscc: "0", logGate: gate.promise });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();

      const resetting = backend.reset();
      await flush();
      await backend.close();
      gate.resolve(ok({ count: 0, items: [] }));

      const result = await resetting;
      assert.ok(!result.ok);
      assert.equal(result.problem.code, "cancelled");
    });

    it("refuses before connecting, the same as execute", async () => {
      const { client } = router({ syscc: "0" });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      const result = await backend.reset();
      assert.ok(!result.ok);
      assert.equal(result.problem.code, "not-connected");
    });

    it("defers to the shared guard when another window holds the claim", async () => {
      // The execute() analogue of this exists already; reset() shares the
      // same three guard calls but had no test of its own for either the
      // plain isBusy() defer or the race below — both untested until now.
      const { client, requests } = router({ syscc: "0" });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(true),
      );
      await backend.connect();

      const result = await backend.reset();
      assert.ok(!result.ok);
      assert.equal(result.problem.code, "busy");
      assert.equal(requests.length, 0);
    });

    it("refuses via the guard's own race, even though isBusy() reads clear", async () => {
      const { client, requests } = router({ syscc: "0" });
      const raced = racingGuard();
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        raced,
      );
      await backend.connect();

      const result = await backend.reset();
      assert.ok(!result.ok);
      assert.equal(result.problem.code, "busy");
      assert.deepEqual([...raced.calls], ["start"]);
      assert.equal(requests.length, 0);
    });
  });

  describe("rich output capture (ADR-0019)", () => {
    it("captures a new PNG and a new HTML file, in filename order, after the run's text output, and deletes both", async () => {
      const png = readFixtureBytes("rich-output", "tiny.png");
      const html = new TextEncoder().encode("<table></table>");
      const { client, deletedNames } = router({
        syscc: "0",
        logLines: [line("hello")],
        filesAfter: [
          { name: "b_plot.png", size: png.length },
          { name: "a_table.html", size: html.length },
        ],
        fileContent: { "b_plot.png": png, "a_table.html": html },
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      const settled = await accepted.done;

      assert.ok(settled.ok);
      assert.ok(settled.value.succeeded);

      // The run's own text output first, then the two captures — filename
      // order (`a_table.html` before `b_plot.png`), not the order they were
      // written to the fixture list above.
      assert.deepEqual(
        outputs.map((output) => output.mime),
        ["text/plain", "text/html", "image/png"],
      );
      const htmlOutput = outputs.find(
        (output): output is Extract<RichOutput, { mime: "text/html" }> =>
          output.mime === "text/html",
      );
      const pngOutput = outputs.find(
        (output): output is Extract<RichOutput, { mime: "image/png" }> =>
          output.mime === "image/png",
      );
      assert.ok(htmlOutput !== undefined, "no text/html output was captured");
      assert.ok(pngOutput !== undefined, "no image/png output was captured");
      assert.equal(htmlOutput.data, "<table></table>");
      assert.deepEqual(Buffer.from(pngOutput.data, "base64"), Buffer.from(png));

      // Every captured file is deleted afterward (ADR-0019 point 9).
      assert.deepEqual([...deletedNames].sort(), [
        "a_table.html",
        "b_plot.png",
      ]);
    });

    it("skips a candidate over the cap with a text/plain note, and does not delete it", async () => {
      const { client, deletedNames } = router({
        syscc: "0",
        filesAfter: [{ name: "huge.png", size: 10 * 1024 * 1024 + 1 }],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      const settled = await accepted.done;

      assert.ok(settled.ok);
      assert.ok(settled.value.succeeded);
      assert.ok(!outputs.some((output) => output.mime === "image/png"));
      const note = texts(outputs).find((text) => text.includes("huge.png"));
      assert.ok(note !== undefined, "no skip note was produced");
      assert.equal(deletedNames.length, 0);
    });

    it("skips a candidate that fails to fetch with a text/plain note, and does not delete it", async () => {
      const { client, deletedNames } = router({
        syscc: "0",
        filesAfter: [{ name: "unreadable.png", size: 100 }],
        fileContentReply: {
          "unreadable.png": rejected("compute-rejected", "404 Not Found", 404),
        },
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      const settled = await accepted.done;

      assert.ok(settled.ok);
      assert.ok(settled.value.succeeded);
      assert.ok(!outputs.some((output) => output.mime === "image/png"));
      const note = texts(outputs).find((text) =>
        text.includes("unreadable.png"),
      );
      assert.ok(note !== undefined, "no skip note was produced");
      assert.equal(deletedNames.length, 0);
    });

    it("captures the cell runner's grid file as a DataFrame grid, and deletes it (ADR-0048)", async () => {
      const file = {
        rows: 1,
        columns: 1,
        fields: [{ name: "a", kind: "number", index: false }],
        data: [[1]],
        html: "<table></table>",
      };
      const bytes = new TextEncoder().encode(
        JSON.stringify({ format: 1, ...file }),
      );
      const { client, deletedNames } = router({
        syscc: "0",
        filesAfter: [{ name: "pyviya_PY000001_grid.json", size: bytes.length }],
        fileContent: { "pyviya_PY000001_grid.json": bytes },
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      assert.ok((await accepted.done).ok);

      assert.deepEqual(outputs, [{ mime: DATAFRAME_GRID_MIME, data: file }]);
      assert.deepEqual(deletedNames, ["pyviya_PY000001_grid.json"]);
    });

    it("skips a grid file that is not a grid with a text/plain note, and does not delete it", async () => {
      const bytes = new TextEncoder().encode('{"format": 2}');
      const { client, deletedNames } = router({
        syscc: "0",
        filesAfter: [{ name: "pyviya_PY000001_grid.json", size: bytes.length }],
        fileContent: { "pyviya_PY000001_grid.json": bytes },
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      assert.ok((await accepted.done).ok);

      assert.ok(!outputs.some((output) => output.mime === DATAFRAME_GRID_MIME));
      const note = texts(outputs).find((text) =>
        text.includes("pyviya_PY000001_grid.json"),
      );
      assert.ok(note?.includes("its format is not 1"));
      assert.equal(deletedNames.length, 0);
    });

    it("captures nothing at all on a cancelled run", async () => {
      // ADR-0019: capture never runs for a cancelled run. A candidate is
      // configured here specifically so the assertion is meaningful — if
      // `captureRichOutput` ran anyway, this would have something to find.
      const gate = deferred<Reply>();
      const { client, requests, deletedNames } = router({
        syscc: "0",
        logGate: gate.promise,
        filesAfter: [{ name: "plot.png", size: 100 }],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      await flush();

      const cancelled = await backend.cancel(accepted);
      assert.ok(cancelled.ok);

      gate.resolve(ok({ count: 0, items: [] }));
      const settled = await accepted.done;

      assert.ok(!settled.ok);
      assert.equal(settled.problem.code, "cancelled");
      // Exactly one `getDirectoryMembers` call — the pre-job listing. A
      // second (the post-job listing `captureRichOutput` would have made)
      // never happens, and neither does any per-file request.
      const rels = requests.map((request) => request.link.rel);
      assert.equal(
        rels.filter((rel) => rel === "getDirectoryMembers").length,
        1,
      );
      assert.ok(!rels.includes("getFile"));
      assert.ok(!rels.includes("deleteFile"));
      assert.equal(deletedNames.length, 0);
    });

    it("resolves as cancelled, not successful, when cancel lands mid-capture", async () => {
      // A race `readSyscc`'s own two checks do not cover: `SYSCC` has already
      // been read (unhindered here — this is not that gate), the outcome is
      // already built, and the run is now in `captureRichOutput`'s own extra
      // network calls when cancel() arrives. `runProgram`'s check right after
      // `captureRichOutput` is what this test is for; without it, `done`
      // would resolve with the genuine (successful) outcome below instead.
      const gate = deferred<Reply>();
      const { client, requests, deletedNames } = router({
        syscc: "0",
        filesAfter: [{ name: "plot.png", size: 100 }],
        fileContentGate: gate.promise,
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputsPromise = collect(accepted.outputs);
      await flush();

      const cancelled = await backend.cancel(accepted);
      assert.ok(cancelled.ok);

      gate.resolve(ok(null, { rawBody: new Uint8Array([1, 2, 3, 4]) }));
      const outputs = await outputsPromise;
      const settled = await accepted.done;

      // The outcome flips to `cancelled` even though the fetch and delete
      // below both actually ran and succeeded — `runProgram`'s new check does
      // not, and must not, undo work `captureRichOutput` already did.
      assert.ok(!settled.ok);
      assert.equal(settled.problem.code, "cancelled");
      assert.ok(
        outputs.some((output) => output.mime === "image/png"),
        "the candidate already in flight when cancel() landed should still have been captured",
      );
      const rels = requests.map((request) => request.link.rel);
      assert.ok(rels.includes("getFile"));
      assert.ok(rels.includes("deleteFile"));
      assert.deepEqual([...deletedNames], ["plot.png"]);
    });

    it("logs a background failure and still succeeds when the pre-run listing fails", async () => {
      // `captureRichOutput`'s own "no baseline, so skip the whole step"
      // branch: `filesBefore` is `runProgram`'s pre-job listing, threaded
      // through as an already-settled `ComputeResult` — this fails it
      // outright rather than gating it, since there is no run in flight yet
      // to cancel.
      const reasons: string[] = [];
      const { client, requests } = router({
        syscc: "0",
        directoryMembersCallReply: {
          1: rejected("compute-rejected", "500 Internal Server Error"),
        },
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
        (reason) => reasons.push(reason),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      await collect(accepted.outputs);
      const settled = await accepted.done;

      // The run's own outcome is unaffected — this is a capture-step failure,
      // not a program failure (ADR-0019: "the run's own outcome is
      // unaffected").
      assert.ok(settled.ok);
      assert.ok(settled.value.succeeded);
      assert.equal(reasons.length, 1);
      assert.ok(reasons[0]?.includes("before the run"));
      // Exactly one `getDirectoryMembers` call: the failed pre-job listing.
      // `captureRichOutput` never lists again without a baseline to diff.
      const rels = requests.map((request) => request.link.rel);
      assert.equal(
        rels.filter((rel) => rel === "getDirectoryMembers").length,
        1,
      );
    });

    it("logs a background failure and still succeeds when the post-run listing fails", async () => {
      // The sibling branch: the pre-job listing succeeded, but the listing
      // `captureRichOutput` itself makes after the job settles fails.
      const reasons: string[] = [];
      const { client } = router({
        syscc: "0",
        directoryMembersCallReply: {
          2: rejected("compute-rejected", "500 Internal Server Error"),
        },
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
        (reason) => reasons.push(reason),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      await collect(accepted.outputs);
      const settled = await accepted.done;

      assert.ok(settled.ok);
      assert.ok(settled.value.succeeded);
      assert.equal(reasons.length, 1);
      assert.ok(reasons[0]?.includes("after the run"));
    });

    it("logs a background failure, but still reports the output, when deleting a captured file fails", async () => {
      // ADR-0019 point 9: "a failed deletion is logged, not surfaced or
      // retried" — a leaked file is a much smaller problem than failing an
      // otherwise-successful run over its own cleanup step.
      const reasons: string[] = [];
      const { client, deletedNames } = router({
        syscc: "0",
        filesAfter: [{ name: "plot.png", size: 100 }],
        deleteFails: ["plot.png"],
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
        (reason) => reasons.push(reason),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      const settled = await accepted.done;

      assert.ok(settled.ok);
      assert.ok(settled.value.succeeded);
      assert.ok(outputs.some((output) => output.mime === "image/png"));
      assert.equal(reasons.length, 1);
      assert.ok(reasons[0]?.includes("plot.png"));
      // The router's own rejection means `deleteFile` was answered, not
      // skipped — `deletedNames` only records a *successful* delete.
      assert.equal(deletedNames.length, 0);
    });
  });

  describe("the ODS body file (ADR-0038)", () => {
    const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
    const shownBody =
      '<body class="c body"><div id="IDX" class="systitleandfootercontainer"><table></table></div></body>';
    const emptyBody =
      '<html><head><style>.body { margin: 1em }</style></head><body class="c body"></body></html>';

    async function runOnce(opts: RouterOptions): Promise<{
      outputs: RichOutput[];
      settled: BackendResult<unknown>;
      rels: string[];
      deletedNames: readonly string[];
    }> {
      const { client, requests, deletedNames } = router(opts);
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      const outputs = await collect(accepted.outputs);
      const settled = await accepted.done;
      return {
        outputs,
        settled,
        rels: requests.map((request) => request.link.rel),
        deletedNames,
      };
    }

    it("shows a body with output after the script's own files, then deletes it", async () => {
      const table = encode("<table></table>");
      const body = encode(shownBody);
      const { outputs, settled, deletedNames } = await runOnce({
        syscc: "0",
        filesAfter: [
          { name: ODS_BODY_FILE_NAME, size: body.length },
          { name: "z_table.html", size: table.length },
        ],
        fileContent: { [ODS_BODY_FILE_NAME]: body, "z_table.html": table },
      });

      assert.ok(settled.ok);
      const html = outputs.filter(
        (output): output is Extract<RichOutput, { mime: "text/html" }> =>
          output.mime === "text/html",
      );
      // The script's own `z_table.html` first, even though it sorts after
      // the body's name: the body always comes last.
      assert.deepEqual(
        html.map((output) => output.data),
        ["<table></table>", shownBody],
      );
      assert.deepEqual([...deletedNames].sort(), [
        ODS_BODY_FILE_NAME,
        "z_table.html",
      ]);
    });

    it("neither shows nor deletes a body holding only styling", async () => {
      const body = encode(emptyBody);
      const { outputs, settled, rels, deletedNames } = await runOnce({
        syscc: "0",
        filesAfter: [{ name: ODS_BODY_FILE_NAME, size: body.length }],
        fileContent: { [ODS_BODY_FILE_NAME]: body },
      });

      assert.ok(settled.ok);
      assert.ok(!outputs.some((output) => output.mime === "text/html"));
      assert.equal(rels.filter((rel) => rel === "getFile").length, 1);
      assert.equal(deletedNames.length, 0);
    });

    it("submits the wrapper's SAS text exactly as Findings 12.16, 12.17, 13.2 and 16.7 probed it", async () => {
      // Pinned as literals, not read back from the exported constants, so a
      // typo in the SAS text itself fails here instead of being mirrored.
      const { client, requests } = router({ syscc: "0" });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const accepted = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );
      await accepted.done;

      const submitted = requests.find(
        (request) => request.link.rel === "execute",
      );
      const code = (submitted?.body as { code: string[] }).code;
      assert.deepEqual(code.slice(0, 15), [
        "options nosyntaxcheck;",
        "%if %sysfunc(getoption(obs))=0 %then %do; options obs=max; %end;",
        "proc printto; run;",
        "%let PYVIYA_NOTES=%sysfunc(getoption(notes));",
        "options nonotes;",
        "ods listing gpath=%sysfunc(quote(%sysfunc(pathname(work))));",
        "ods html5(id=vscode) close;",
        "title;footnote;",
        "ods graphics on / outputfmt=png;",
        "ods html5(id=vscode) body='pyviya_ods.htm' options(bitmap_mode='inline' svg_mode='inline');",
        "proc python;",
        "submit;",
        'getattr(SAS, "hideLOG", lambda hide: None)(False)',
        "endsubmit;",
        "run;",
      ]);
      assert.match(code[15] ?? "", /^proc python infile=PY\d{6};$/);
      assert.deepEqual(code.slice(16), [
        "run;",
        "ods html5(id=vscode) close;",
        "options &PYVIYA_NOTES;",
      ]);
    });

    it("stops fetching a body once it has seen an empty one of the same size (Finding 12.16)", async () => {
      const empty = encode(emptyBody);
      const { client, requests } = router({
        syscc: "0",
        filesAfter: [{ name: ODS_BODY_FILE_NAME, size: 32425 }],
        fileContent: { [ODS_BODY_FILE_NAME]: empty },
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      for (let run = 0; run < 2; run += 1) {
        const accepted = accept(
          await backend.execute(fakeProgram(), { freshNamespace: false }),
        );
        await collect(accepted.outputs);
        assert.ok((await accepted.done).ok);
      }

      // The first run fetches the empty body and learns its size; the second
      // finds the body at that size and does not fetch it.
      const rels = requests.map((request) => request.link.rel);
      assert.equal(rels.filter((rel) => rel === "getFile").length, 1);
      assert.ok(!rels.includes("deleteFile"));
    });

    it("keeps the learned empty size across a listing with no size (PR #217 review)", async () => {
      const empty = encode(emptyBody);
      const opts: RouterOptions = {
        syscc: "0",
        filesAfter: [{ name: ODS_BODY_FILE_NAME, size: 32425 }],
        fileContent: { [ODS_BODY_FILE_NAME]: empty },
      };
      const { client, requests } = router(opts);
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      // Sized, then unsized, then sized again: the router reads `filesAfter`
      // on each listing, so each run sees the value set before it.
      const texts: string[][] = [];
      for (const size of [32425, undefined, 32425]) {
        opts.filesAfter = [
          size === undefined
            ? { name: ODS_BODY_FILE_NAME }
            : { name: ODS_BODY_FILE_NAME, size },
        ];
        const accepted = accept(
          await backend.execute(fakeProgram(), { freshNamespace: false }),
        );
        const outputs = await collect(accepted.outputs);
        texts.push(
          outputs.flatMap((output) =>
            output.mime === "text/plain" ? [output.data] : [],
          ),
        );
        assert.ok((await accepted.done).ok);
      }

      // The first run fetches the empty body and learns its size. The
      // unsized second run is noted, not fetched (ADR-0019 point 7), so the
      // learned size survives and the third run skips the body silently.
      const rels = requests.map((request) => request.link.rel);
      assert.equal(rels.filter((rel) => rel === "getFile").length, 1);
      assert.ok(texts[1]?.some((text) => text.includes(ODS_BODY_FILE_NAME)));
      assert.ok(!texts[2]?.some((text) => text.includes(ODS_BODY_FILE_NAME)));
    });

    it("still shows a body that did not change during the run, when it is not the empty size (review of 12j)", async () => {
      // A non-empty body an earlier run left undeleted (a cancel, a failed
      // fetch or delete) and a new figure of the same size: the ADR-0019
      // name-and-size diff would read this as unchanged and drop the figure.
      const body = encode(shownBody);
      const { outputs, settled, deletedNames } = await runOnce({
        syscc: "0",
        filesBefore: [{ name: ODS_BODY_FILE_NAME, size: 70447 }],
        filesAfter: [{ name: ODS_BODY_FILE_NAME, size: 70447 }],
        fileContent: { [ODS_BODY_FILE_NAME]: body },
      });

      assert.ok(settled.ok);
      assert.ok(outputs.some((output) => output.mime === "text/html"));
      assert.deepEqual([...deletedNames], [ODS_BODY_FILE_NAME]);
    });

    it("shows a body's output on a run that raised, as ADR-0019 does for any capture", async () => {
      const body = encode(shownBody);
      const { outputs, settled } = await runOnce({
        syscc: "1012",
        syserrortext: "Unhandled Python exception.",
        filesAfter: [{ name: ODS_BODY_FILE_NAME, size: body.length }],
        fileContent: { [ODS_BODY_FILE_NAME]: body },
      });

      assert.ok(settled.ok);
      assert.ok(outputs.some((output) => output.mime === "text/html"));
    });

    it("notes a body that fails to fetch, and does not delete it", async () => {
      const { outputs, settled, deletedNames } = await runOnce({
        syscc: "0",
        filesAfter: [{ name: ODS_BODY_FILE_NAME, size: 70447 }],
        fileContentReply: {
          [ODS_BODY_FILE_NAME]: rejected(
            "compute-rejected",
            "403 Forbidden",
            403,
          ),
        },
      });

      assert.ok(settled.ok);
      assert.ok(!outputs.some((output) => output.mime === "text/html"));
      // The shared ADR-0019 skip note, naming the body file: no new
      // unlocalised string (PR #217 review).
      assert.ok(
        texts(outputs).some((text) => text.includes(ODS_BODY_FILE_NAME)),
        "no skip note named the body file",
      );
      assert.equal(deletedNames.length, 0);
    });

    it("notes a body over the capture cap without fetching or deleting it", async () => {
      const { outputs, settled, rels, deletedNames } = await runOnce({
        syscc: "0",
        filesAfter: [{ name: ODS_BODY_FILE_NAME, size: 10 * 1024 * 1024 + 1 }],
      });

      assert.ok(settled.ok);
      assert.ok(!rels.includes("getFile"));
      assert.ok(
        texts(outputs).some(
          (text) => text.includes(ODS_BODY_FILE_NAME) && text.includes("limit"),
        ),
        "no over-cap note named the body file",
      );
      assert.equal(deletedNames.length, 0);
    });
  });

  describe("probeRuntime", () => {
    /** The router's `getDirectoryMembers` numbers its calls; `probeRuntime`
     * lists the directory exactly once (unlike `execute()`'s before/after
     * pair), so that one call is the router's "call 1" and the fixture
     * belongs in `filesBefore` regardless of when the probe actually wrote
     * the file in wall-clock terms. */
    function probeFileListing(
      bytes: Uint8Array,
    ): NonNullable<RouterOptions["filesBefore"]> {
      return [{ name: ENVIRONMENT_PROBE_FILENAME, size: bytes.length }];
    }

    it("refuses before connect()", async () => {
      const { client } = router({ syscc: "0" });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      const result = await backend.probeRuntime();
      assert.ok(!result.ok);
      assert.equal(result.problem.code, "not-connected");
    });

    it("refuses while an execute() run is in flight, naming it", async () => {
      const { client } = router({
        syscc: "0",
        logGate: deferred<Reply>().promise,
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const running = accept(
        await backend.execute(fakeProgram(), { freshNamespace: false }),
      );

      const result = await backend.probeRuntime();
      assert.ok(!result.ok);
      assert.equal(result.problem.code, "busy");
      assert.equal(result.problem.running, running.id);
    });

    it("submits the probe's own fixed statements plus a trailing run;", async () => {
      const bytes = new TextEncoder().encode(
        JSON.stringify({
          version: "3.12.0",
          executable: "/usr/bin/python3",
          packages: [["numpy", "2.0.0", ["numpy"]]],
        }),
      );
      const { client, requests } = router({
        syscc: "0",
        filesBefore: probeFileListing(bytes),
        fileContent: { [ENVIRONMENT_PROBE_FILENAME]: bytes },
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      await backend.probeRuntime();

      const submitted = requests.find(
        (request) => request.link.rel === "execute",
      );
      const code = (submitted?.body as { code: string[] }).code;
      assert.deepEqual(code, [
        ...SESSION_RECOVERY,
        ...environmentProbeStatements(),
        "run;",
      ]);
    });

    it("parses a successful probe, updates capabilities(), and deletes its own file", async () => {
      const bytes = new TextEncoder().encode(
        JSON.stringify({
          version: "3.12.0 (test)",
          executable: "/opt/py/bin/python3",
          packages: [
            ["numpy", "2.0.0", ["numpy"]],
            ["pandas", "3.0.0", ["pandas"]],
          ],
        }),
      );
      const { client, deletedNames } = router({
        syscc: "0",
        filesBefore: probeFileListing(bytes),
        fileContent: { [ENVIRONMENT_PROBE_FILENAME]: bytes },
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const result = await backend.probeRuntime();

      assert.ok(result.ok);
      assert.deepEqual(result.value, {
        kind: "available",
        version: "3.12.0 (test)",
        executable: "/opt/py/bin/python3",
        packages: [
          { name: "numpy", version: "2.0.0", importNames: ["numpy"] },
          { name: "pandas", version: "3.0.0", importNames: ["pandas"] },
        ],
      });
      assert.deepEqual(backend.capabilities().runtime, result.value);
      assert.deepEqual(deletedNames, [ENVIRONMENT_PROBE_FILENAME]);
    });

    it("reports runtime-unavailable when the probe's own script fails (non-zero SYSCC)", async () => {
      const { client } = router({
        syscc: "3000",
        syserrortext: "PROC PYTHON is not licensed on this deployment.",
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const result = await backend.probeRuntime();

      assert.ok(!result.ok);
      assert.equal(result.problem.code, "runtime-unavailable");
      assert.equal(
        result.problem.detail,
        "PROC PYTHON is not licensed on this deployment.",
      );
      // A failed probe must not overwrite a prior "unprobed" cache with
      // anything that looks like an answer.
      assert.deepEqual(backend.capabilities().runtime, { kind: "unprobed" });
    });

    it("falls back to a plain message when a failed probe's SYSERRORTEXT is empty", async () => {
      const { client } = router({ syscc: "3000" });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const result = await backend.probeRuntime();

      assert.ok(!result.ok);
      assert.equal(result.problem.code, "runtime-unavailable");
      assert.equal(
        result.problem.detail,
        "SAS reported an error while probing the Python runtime (SYSCC=3000)",
      );
    });

    it("reports backend-failed when SYSCC succeeds but the probe's own file is missing", async () => {
      const { client } = router({ syscc: "0" });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const result = await backend.probeRuntime();

      assert.ok(!result.ok);
      assert.equal(result.problem.code, "backend-failed");
      assert.ok(result.problem.detail.includes(ENVIRONMENT_PROBE_FILENAME));
    });

    it("reports backend-failed when the probe's own file does not parse", async () => {
      const bytes = new TextEncoder().encode("not json");
      const { client } = router({
        syscc: "0",
        filesBefore: probeFileListing(bytes),
        fileContent: { [ENVIRONMENT_PROBE_FILENAME]: bytes },
      });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();
      const result = await backend.probeRuntime();

      assert.ok(!result.ok);
      assert.equal(result.problem.code, "backend-failed");
    });

    it("is stopped by close(), the same as an execute() run and a reset()", async () => {
      // Same proven shape as `reset()`'s own "is stopped by close()" case
      // just above: gate `createJob` itself, close while it is still in
      // flight, then resolve the gate — `translate()`'s own
      // `isCurrentRunAborted()` check reports `cancelled` regardless of what
      // the gate resolves with, because the controller was already aborted.
      const gate = deferred<Reply>();
      const { client } = router({ syscc: "0", executeGate: gate.promise });
      const backend = new ProcPythonBackend(
        client,
        session(),
        dialect(),
        guard(),
      );
      await backend.connect();

      const probing = backend.probeRuntime();
      await flush();
      await backend.close();
      gate.resolve(rejected("compute-unreachable", "aborted"));

      const result = await probing;
      assert.ok(!result.ok);
      assert.equal(result.problem.code, "cancelled");
    });
  });
});

/**
 * ADR-0041: the profile's Python startup snippet runs as its own step, in
 * the same job as the restart it has to survive (Finding 12.22).
 */
describe("ProcPythonBackend: the Python startup snippet (ADR-0041)", () => {
  const SNIPPET = new TextEncoder().encode("import os\n");
  /** The `source` echo of the capture's first line, where the snippet's log
   * ends — SAS's line number in front, as Finding 12.24 recorded it. */
  const BOUNDARY = line(`70   ${STARTUP_RESULT_CAPTURE[0] ?? ""}`, "source");
  const SNIPPET_TRACEBACK = [
    line("Traceback (most recent call last):"),
    line('  File "<stdin>", line 5, in <module>'),
    line('  File "<string>", line 2, in <module>'),
    line("ValueError: seed boom"),
  ];

  function backendWith(
    client: ComputeClient,
    options?: {
      readonly seedFirstJob?: boolean;
      readonly sessionValue?: ComputeSession;
      readonly background?: string[];
      readonly maxBufferedLines?: number;
    },
  ): ProcPythonBackend {
    return new ProcPythonBackend(
      client,
      options?.sessionValue ?? session(),
      dialect(),
      guard(),
      (reason) => options?.background?.push(reason),
      options?.maxBufferedLines === undefined
        ? undefined
        : { maxBufferedLines: options.maxBufferedLines },
      { bytes: SNIPPET, seedFirstJob: options?.seedFirstJob ?? false },
    );
  }

  function startupResultReads(requests: readonly ComputeRequest[]): number {
    return requests.filter(
      (request) =>
        request.link.rel === "variables" &&
        variableName(request.link.href) === "PYVIYA_STARTCC",
    ).length;
  }

  function startupAssigns(requests: readonly ComputeRequest[]): number {
    return requests.filter(
      (request) =>
        request.link.rel === "assign" &&
        (request.body as { name: string }).name === STARTUP_FILEREF_NAME,
    ).length;
  }

  async function run(
    backend: ProcPythonBackend,
    freshNamespace: boolean,
  ): Promise<{
    readonly outputs: RichOutput[];
    readonly settled: Awaited<ExecutionHandle["done"]>;
  }> {
    const accepted = accept(
      await backend.execute(fakeProgram(), { freshNamespace }),
    );
    const outputs = await collect(accepted.outputs);
    return { outputs, settled: await accepted.done };
  }

  it("runs the snippet as its own step after the restarting transfer-log step, and ahead of the user's (ADR-0052)", async () => {
    const { client, requests } = router({ syscc: "0", startupSyscc: "0" });
    const backend = backendWith(client);
    await backend.connect();

    const { settled } = await run(backend, true);

    assert.ok(settled.ok);
    const [code] = jobCodes(requests);
    const wrapped =
      SESSION_RECOVERY.length +
      QUIET_NOTES_BEFORE.length +
      ODS_WRAPPER_BEFORE.length;
    assert.deepEqual(code?.slice(0, wrapped), [
      ...SESSION_RECOVERY,
      ...QUIET_NOTES_BEFORE,
      ...ODS_WRAPPER_BEFORE,
    ]);
    // The snippet runs after the transfer-log step, so a snippet's own
    // `SAS.hideLOG(True)` holds; neither it nor the user's step restarts.
    const snippet = wrapped + transferLogStep(true).length;
    assert.deepEqual(code.slice(wrapped, snippet), [...transferLogStep(true)]);
    assert.deepEqual(code.slice(snippet, snippet + 4), [
      `proc python infile=${STARTUP_FILEREF_NAME};`,
      "run;",
      ...STARTUP_RESULT_CAPTURE,
    ]);
    assert.match(code[snippet + 4] ?? "", /^proc python infile=PY\d{6};$/);
    assert.equal(code[snippet + 5], "run;");
    assert.deepEqual(code.slice(snippet + 6), [
      ...ODS_WRAPPER_AFTER,
      ...QUIET_NOTES_AFTER,
    ]);

    // The snippet is uploaded before the user's program.
    const assigned = requests
      .filter((request) => request.link.rel === "assign")
      .map((request) => (request.body as { name: string }).name);
    assert.equal(assigned[0], STARTUP_FILEREF_NAME);
    assert.match(assigned[1] ?? "", /^PY\d{6}$/);
  });

  it("uploads the snippet once per connection", async () => {
    const { client, requests } = router({ syscc: "0", startupSyscc: "0" });
    const backend = backendWith(client);
    await backend.connect();

    await run(backend, true);
    await run(backend, true);

    assert.equal(startupAssigns(requests), 1);
    const codes = jobCodes(requests);
    assert.equal(codes.length, 2);
    for (const code of codes) {
      assert.ok(code.includes(`proc python infile=${STARTUP_FILEREF_NAME};`));
    }
  });

  it("seeds a created session's first job without restarting, and only that job", async () => {
    const { client, requests } = router({ syscc: "0", startupSyscc: "0" });
    const backend = backendWith(client, { seedFirstJob: true });
    await backend.connect();

    await run(backend, false);
    await run(backend, false);

    const [first, second] = jobCodes(requests);
    assert.ok(first?.includes(`proc python infile=${STARTUP_FILEREF_NAME};`));
    assert.ok(!first?.some((statement) => statement.includes("restart")));
    assert.ok(
      !second?.some((statement) => statement.includes(STARTUP_FILEREF_NAME)),
    );
  });

  it("leaves a reattached session's namespace-keeping runs alone", async () => {
    const { client, requests } = router({ syscc: "0" });
    const backend = backendWith(client, { seedFirstJob: false });
    await backend.connect();

    await run(backend, false);

    assert.equal(startupAssigns(requests), 0);
    const [code] = jobCodes(requests);
    assert.ok(
      !code?.some((statement) => statement.includes(STARTUP_FILEREF_NAME)),
    );
  });

  it("keeps the snippet's log out of the run's output (Finding 12.22)", async () => {
    const { client } = router({
      syscc: "0",
      startupSyscc: "0",
      logLines: [line("seed printed"), BOUNDARY, line("user printed")],
    });
    const backend = backendWith(client);
    await backend.connect();

    const { outputs, settled } = await run(backend, true);

    assert.ok(settled.ok);
    assert.ok(settled.value.succeeded);
    assert.deepEqual(texts(outputs), ["user printed\n"]);
  });

  it("shows every line when the boundary never arrives, and does not read a possibly stale result", async () => {
    const background: string[] = [];
    const { client, requests } = router({
      syscc: "0",
      // An earlier job's value: without the boundary, nothing shows the
      // capture ran, so it must not be read as this job's.
      startupSyscc: "1012",
      logLines: [line("first"), line("second")],
    });
    const backend = backendWith(client, { background });
    await backend.connect();

    const { outputs, settled } = await run(backend, true);

    assert.ok(settled.ok);
    assert.ok(settled.value.succeeded);
    assert.deepEqual(texts(outputs), ["first\n", "second\n"]);
    assert.equal(startupResultReads(requests), 0);
    assert.equal(background.length, 1);
    assert.match(background[0] ?? "", /could not tell whether/);
  });

  it("shows every line once dropped lines may have held the boundary", async () => {
    const background: string[] = [];
    const { client, requests } = router({
      syscc: "0",
      startupSyscc: "1012",
      // A cap of 3 drops the oldest 2: the snippet's line and the boundary.
      logLines: [
        line("seed printed"),
        BOUNDARY,
        line("u1"),
        line("u2"),
        line("u3"),
      ],
    });
    const backend = backendWith(client, { background, maxBufferedLines: 3 });
    await backend.connect();

    const { outputs, settled } = await run(backend, true);

    assert.ok(settled.ok);
    assert.ok(settled.value.succeeded);
    const shown = texts(outputs);
    const dropped = shown.find((text) => text.includes("log line(s) dropped"));
    assert.equal(dropped, "[2 log line(s) dropped]\n");
    assert.deepEqual(
      shown.filter((text) => text !== dropped),
      ["u1\n", "u2\n", "u3\n"],
    );
    assert.equal(startupResultReads(requests), 0);
    assert.match(background[0] ?? "", /could not tell whether/);
  });

  it("still reads the snippet's result when the boundary arrives after a drop", async () => {
    const background: string[] = [];
    const { client } = router({
      syscc: "0",
      startupSyscc: "1012",
      // A cap of 3 drops "s1" and "s2"; "s3" can no longer be told from the
      // user's lines, so it is shown.
      logLines: [line("s1"), line("s2"), line("s3"), BOUNDARY, line("u1")],
    });
    const backend = backendWith(client, { background, maxBufferedLines: 3 });
    await backend.connect();

    const { outputs } = await run(backend, true);

    const shown = texts(outputs);
    assert.ok(shown.includes("s3\n"));
    assert.ok(shown.includes("u1\n"));
    assert.match(shown.at(-1) ?? "", /startup snippet failed: SYSCC=1012\./);
    assert.equal(background.length, 1);
    assert.match(background[0] ?? "", /SYSCC=1012/);
  });

  it("leaves a created session's seed pending when the run is cancelled", async () => {
    const gate = deferred<Reply>();
    const { client, requests } = router({
      syscc: "0",
      startupSyscc: "0",
      logGate: gate.promise,
    });
    const backend = backendWith(client, { seedFirstJob: true });
    await backend.connect();
    const accepted = accept(
      await backend.execute(fakeProgram(), { freshNamespace: false }),
    );
    await flush();

    assert.ok((await backend.cancel(accepted)).ok);
    gate.resolve(ok({ count: 0, items: [] }));
    const settled = await accepted.done;
    assert.ok(!settled.ok);
    assert.equal(settled.problem.code, "cancelled");
    assert.equal(startupResultReads(requests), 0);

    await run(backend, false);
    const codes = jobCodes(requests);
    assert.ok(
      codes[1]?.includes(`proc python infile=${STARTUP_FILEREF_NAME};`),
    );
  });

  it("reports a failing snippet in one line and still reports the user's success", async () => {
    const background: string[] = [];
    const { client } = router({
      syscc: "0",
      startupSyscc: "1012",
      logLines: [...SNIPPET_TRACEBACK, BOUNDARY, line("user printed")],
    });
    const backend = backendWith(client, { background });
    await backend.connect();

    const { outputs, settled } = await run(backend, true);

    assert.ok(settled.ok);
    assert.ok(settled.value.succeeded);
    const shown = texts(outputs);
    assert.equal(shown[0], "user printed\n");
    assert.equal(shown.length, 2);
    assert.match(
      shown[1] ?? "",
      /startup snippet failed: ValueError: seed boom\./,
    );
    assert.equal(background.length, 1);
    assert.match(background[0] ?? "", /SYSCC=1012/);
    assert.match(background[0] ?? "", /ValueError: seed boom/);
  });

  it("names the snippet's SYSCC when its log held no traceback", async () => {
    const { client } = router({
      syscc: "0",
      startupSyscc: "3000",
      logLines: [BOUNDARY],
    });
    const backend = backendWith(client);
    await backend.connect();

    const { outputs } = await run(backend, true);

    assert.match(
      texts(outputs)[0] ?? "",
      /startup snippet failed: SYSCC=3000\./,
    );
  });

  it("parses the user's traceback, never the snippet's", async () => {
    const { client } = router({
      syscc: "1012",
      syserrortext: "Unhandled Python exception.",
      startupSyscc: "1012",
      logLines: [
        ...SNIPPET_TRACEBACK,
        BOUNDARY,
        line("Traceback (most recent call last):"),
        line('  File "<stdin>", line 5, in <module>'),
        line('  File "<string>", line 7, in <module>'),
        line("ZeroDivisionError: division by zero"),
      ],
    });
    const backend = backendWith(client);
    await backend.connect();

    const { settled } = await run(backend, true);

    assert.ok(settled.ok);
    assert.ok(!settled.value.succeeded);
    assert.match(
      settled.value.diagnostics[0]?.message ?? "",
      /ZeroDivisionError/,
    );
  });

  it("logs a failed read of the snippet's result and leaves the run alone", async () => {
    const background: string[] = [];
    const { client } = router({
      syscc: "0",
      startupSysccReply: rejected(
        "compute-rejected",
        "500 Internal Server Error",
      ),
      logLines: [BOUNDARY, line("user printed")],
    });
    const backend = backendWith(client, { background });
    await backend.connect();

    const { outputs, settled } = await run(backend, true);

    assert.ok(settled.ok);
    assert.ok(settled.value.succeeded);
    assert.deepEqual(texts(outputs), ["user printed\n"]);
    assert.match(background[0] ?? "", /could not read whether/);
  });

  it("rewrites a reattached session's snippet fileref in place (Findings 12.10, 12.23)", async () => {
    const { client, requests } = router({
      syscc: "0",
      startupSyscc: "0",
      startupAssigned: true,
    });
    const backend = backendWith(client, {
      sessionValue: sessionWithFilerefList(),
    });
    await backend.connect();

    const { settled } = await run(backend, true);

    assert.ok(settled.ok);
    assert.ok(
      requests.some(
        (request) =>
          request.link.rel === "self" &&
          request.link.href === STARTUP_FILEREF_PATH,
      ),
    );
    const upload = requests.find(
      (request) =>
        request.link.rel === "upload" &&
        request.link.href === `${STARTUP_FILEREF_PATH}/content`,
    );
    assert.ok(upload !== undefined, "the existing fileref was rewritten");
    assert.deepEqual(upload.rawBody, SNIPPET);
    assert.ok(
      jobCodes(requests)[0]?.includes(
        `proc python infile=${STARTUP_FILEREF_NAME};`,
      ),
    );
  });

  it("fails the run, submitting nothing, when the held fileref cannot be found", async () => {
    const { client, requests } = router({
      syscc: "0",
      startupAssigned: true,
      startupListed: false,
    });
    const backend = backendWith(client, {
      sessionValue: sessionWithFilerefList(),
    });
    await backend.connect();

    const { settled } = await run(backend, true);

    assert.ok(!settled.ok);
    assert.equal(settled.problem.code, "transfer-failed");
    assert.match(settled.reason, /PYVSTART/);
    assert.equal(jobCodes(requests).length, 0);
  });

  it("fails the run, submitting nothing, when the snippet cannot be uploaded", async () => {
    const { client, requests } = router({
      syscc: "0",
      assignReply: rejected("compute-rejected", "500 Internal Server Error"),
    });
    const backend = backendWith(client);
    await backend.connect();

    const { settled } = await run(backend, true);

    assert.ok(!settled.ok);
    assert.equal(jobCodes(requests).length, 0);
  });

  it("shows a file written during the snippet's step as the run's, since both steps share one capture", async () => {
    // ADR-0041's consequences: the log is split, the working-directory diff
    // is not, so a figure the snippet saves is captured and deleted like
    // one the user's code saved.
    const png = readFixtureBytes("rich-output", "tiny.png");
    const { client, deletedNames } = router({
      syscc: "0",
      startupSyscc: "0",
      logLines: [BOUNDARY],
      filesAfter: [{ name: "seed_plot.png", size: png.length }],
      fileContent: { "seed_plot.png": png },
    });
    const backend = backendWith(client);
    await backend.connect();

    const { outputs, settled } = await run(backend, true);

    assert.ok(settled.ok);
    assert.ok(settled.value.succeeded);
    assert.deepEqual(
      outputs.map((output) => output.mime),
      ["image/png"],
    );
    assert.deepEqual(deletedNames, ["seed_plot.png"]);
  });

  it("tries the upload again on the next run after one failed", async () => {
    const { client, requests } = router({
      syscc: "0",
      startupSyscc: "0",
      uploadReply: rejected("compute-rejected", "500 Internal Server Error"),
    });
    const backend = backendWith(client);
    await backend.connect();

    await run(backend, true);
    await run(backend, true);

    assert.equal(startupAssigns(requests), 2);
  });

  describe("reset", () => {
    it("restarts into the snippet", async () => {
      const { client, requests } = router({ syscc: "0", startupSyscc: "0" });
      const backend = backendWith(client);
      await backend.connect();

      const result = await backend.reset();

      assert.ok(result.ok);
      assert.equal(startupAssigns(requests), 1);
      assert.deepEqual(jobCodes(requests)[0], [
        ...SESSION_RECOVERY,
        `proc python restart infile=${STARTUP_FILEREF_NAME};`,
        "run;",
        ...STARTUP_RESULT_CAPTURE,
      ]);
    });

    it("reports a failing snippet as the reset's failure", async () => {
      const { client } = router({
        syscc: "0",
        startupSyscc: "1012",
        logLines: [line("seed printed"), ...SNIPPET_TRACEBACK, BOUNDARY],
      });
      const backend = backendWith(client);
      await backend.connect();

      const result = await backend.reset();

      assert.ok(!result.ok);
      assert.equal(result.problem.code, "backend-failed");
      assert.match(
        result.reason,
        /the restart or the profile's Python startup snippet failed: ValueError: seed boom/,
      );
    });

    it("clears a created session's pending seed, so the next plain run does not seed again", async () => {
      const { client, requests } = router({ syscc: "0", startupSyscc: "0" });
      const backend = backendWith(client, { seedFirstJob: true });
      await backend.connect();

      assert.ok((await backend.reset()).ok);
      await run(backend, false);

      const codes = jobCodes(requests);
      assert.ok(
        !codes[1]?.some((statement) =>
          statement.includes(STARTUP_FILEREF_NAME),
        ),
      );
    });

    it("fails without submitting when the snippet cannot be uploaded", async () => {
      const { client, requests } = router({
        syscc: "0",
        assignReply: rejected("compute-rejected", "500 Internal Server Error"),
      });
      const backend = backendWith(client);
      await backend.connect();

      const result = await backend.reset();

      assert.ok(!result.ok);
      assert.equal(jobCodes(requests).length, 0);
    });

    it("rewrites a reattached session's snippet fileref in place (Finding 12.23)", async () => {
      const { client, requests } = router({
        syscc: "0",
        startupSyscc: "0",
        startupAssigned: true,
      });
      const backend = backendWith(client, {
        sessionValue: sessionWithFilerefList(),
      });
      await backend.connect();

      const result = await backend.reset();

      assert.ok(result.ok);
      const upload = requests.find(
        (request) =>
          request.link.rel === "upload" &&
          request.link.href === `${STARTUP_FILEREF_PATH}/content`,
      );
      assert.ok(upload !== undefined, "the existing fileref was rewritten");
      assert.deepEqual(upload.rawBody, SNIPPET);
      assert.equal(jobCodes(requests).length, 1);
    });
  });
});

/**
 * ADR-0046: a notebook cell runs through the cell runner, then the figure
 * flush, so it shows its trailing expression and open figures.
 */
describe("ProcPythonBackend: a notebook cell displays its result (ADR-0046)", () => {
  const SNIPPET = new TextEncoder().encode("import os\n");
  const STARTUP_BOUNDARY = line(
    `70   ${STARTUP_RESULT_CAPTURE[0] ?? ""}`,
    "source",
  );
  /** The `source` echo of the flush step's first line, where the cell's log
   * ends (Finding 13.18). */
  const FLUSH_BOUNDARY = line(`75   ${FLUSH_BOUNDARY_STATEMENT}`, "source");
  /** A cell's traceback through the runner, as Finding 13.16 recorded it. */
  const CELL_TRACEBACK = [
    line("Traceback (most recent call last):"),
    line('  File "<stdin>", line 5, in <module>'),
    line('  File "<stdin>", line 2, in <module>'),
    line('  File "<string>", line 44, in <module>'),
    line('  File "<string>", line 13, in _pyviya_run_cell'),
    line('  File "<string>", line 3, in <module>'),
    line("ZeroDivisionError: division by zero"),
  ];
  /** The flush's own traceback (Finding 13.18). */
  const FLUSH_TRACEBACK = [
    line("Traceback (most recent call last):"),
    line('  File "<stdin>", line 5, in <module>'),
    line('  File "<stdin>", line 2, in <module>'),
    line('  File "<string>", line 14, in <module>'),
    line('  File "<string>", line 10, in _pyviya_flush_figures'),
    line("OSError: disk full"),
  ];

  type Options = Parameters<ProcPythonBackend["execute"]>[1];
  const CELL: Options = { freshNamespace: false, displayResults: true };

  function backendWith(
    client: ComputeClient,
    options?: {
      readonly startup?: boolean;
      readonly sessionValue?: ComputeSession;
      readonly background?: string[];
      readonly maxBufferedLines?: number;
    },
  ): ProcPythonBackend {
    return new ProcPythonBackend(
      client,
      options?.sessionValue ?? session(),
      dialect(),
      guard(),
      (reason) => options?.background?.push(reason),
      options?.maxBufferedLines === undefined
        ? undefined
        : { maxBufferedLines: options.maxBufferedLines },
      options?.startup === true
        ? { bytes: SNIPPET, seedFirstJob: false }
        : undefined,
    );
  }

  async function run(
    backend: ProcPythonBackend,
    options: Options,
  ): Promise<{
    readonly outputs: RichOutput[];
    readonly settled: Awaited<ExecutionHandle["done"]>;
  }> {
    const accepted = accept(await backend.execute(fakeProgram(), options));
    const outputs = await collect(accepted.outputs);
    return { outputs, settled: await accepted.done };
  }

  function assigns(requests: readonly ComputeRequest[]): string[] {
    return requests
      .filter((request) => request.link.rel === "assign")
      .map((request) => (request.body as { name: string }).name);
  }

  function flushResultReads(requests: readonly ComputeRequest[]): number {
    return requests.filter(
      (request) =>
        request.link.rel === "variables" &&
        variableName(request.link.href) === "PYVIYA_FLUSHCC",
    ).length;
  }

  type TracebackOutput = Extract<
    RichOutput,
    { mime: "application/vnd.python.traceback" }
  >;

  function tracebackOf(
    outputs: readonly RichOutput[],
  ): TracebackOutput["data"] | undefined {
    return outputs.find(
      (output): output is TracebackOutput =>
        output.mime === "application/vnd.python.traceback",
    )?.data;
  }

  it("uploads both helpers, then runs the cell through the runner and the flush after it", async () => {
    const { client, requests } = router({ syscc: "0", flushSyscc: "0" });
    const backend = backendWith(client);
    await backend.connect();

    const { settled } = await run(backend, CELL);

    assert.ok(settled.ok);
    assert.ok(settled.value.succeeded);
    const names = assigns(requests);
    assert.deepEqual(names.slice(0, 2), [
      CELL_RUNNER_FILEREF_NAME,
      FIGURE_FLUSH_FILEREF_NAME,
    ]);
    const runFileref = names[2] ?? "";
    assert.match(runFileref, /^PY\d{6}$/);
    const uploads = requests.filter((request) => request.link.rel === "upload");
    assert.deepEqual(uploads[0]?.rawBody, CELL_RUNNER_BYTES);
    assert.deepEqual(uploads[1]?.rawBody, FIGURE_FLUSH_BYTES);

    const [code] = jobCodes(requests);
    assert.deepEqual(code, [
      ...SESSION_RECOVERY,
      ...QUIET_NOTES_BEFORE,
      ...ODS_WRAPPER_BEFORE,
      ...transferLogStep(false),
      "%let PYVIYA_GRID_ROWS=0;",
      "%let PYVIYA_GRID_COLS=0;",
      `%let PYVIYA_CELL=%sysfunc(pathname(${runFileref}));`,
      `proc python infile=${CELL_RUNNER_FILEREF_NAME};`,
      "run;",
      ...FIGURE_FLUSH_STEP,
      ...ODS_WRAPPER_AFTER,
      ...QUIET_NOTES_AFTER,
    ]);
  });

  it("passes the DataFrame grid's caps to the runner (ADR-0048)", async () => {
    const { client, requests } = router({ syscc: "0", flushSyscc: "0" });
    const backend = backendWith(client);
    await backend.connect();

    await run(backend, {
      ...CELL,
      dataFrameGrid: { maxRows: 250, maxColumns: 12 },
    });

    const [code = []] = jobCodes(requests);
    assert.ok(code.includes("%let PYVIYA_GRID_ROWS=250;"));
    assert.ok(code.includes("%let PYVIYA_GRID_COLS=12;"));
  });

  it("writes a cap that is not a whole number of zero or more as 0, so only digits reach SAS", () => {
    const statements = cellRunnerStatements("PY000001", {
      maxRows: -1,
      maxColumns: 1.5,
    });
    assert.ok(statements.includes("%let PYVIYA_GRID_ROWS=0;"));
    assert.ok(statements.includes("%let PYVIYA_GRID_COLS=0;"));
    const unsafe = cellRunnerStatements("PY000001", {
      maxRows: Number.NaN,
      maxColumns: 2 ** 60,
    });
    assert.ok(unsafe.includes("%let PYVIYA_GRID_ROWS=0;"));
    assert.ok(unsafe.includes("%let PYVIYA_GRID_COLS=0;"));
  });

  it("uploads the helpers once per connection", async () => {
    const { client, requests } = router({ syscc: "0", flushSyscc: "0" });
    const backend = backendWith(client);
    await backend.connect();

    await run(backend, CELL);
    await run(backend, CELL);

    const names = assigns(requests);
    assert.equal(
      names.filter((name) => name === CELL_RUNNER_FILEREF_NAME).length,
      1,
    );
    assert.equal(
      names.filter((name) => name === FIGURE_FLUSH_FILEREF_NAME).length,
      1,
    );
    const codes = jobCodes(requests);
    assert.equal(codes.length, 2);
    for (const code of codes) {
      assert.ok(
        code.includes(`proc python infile=${CELL_RUNNER_FILEREF_NAME};`),
      );
    }
  });

  it("runs a script as before when displayResults is false or absent", async () => {
    const { client, requests } = router({ syscc: "0" });
    const backend = backendWith(client);
    await backend.connect();

    await run(backend, { freshNamespace: false, displayResults: false });
    await run(backend, { freshNamespace: false });

    assert.ok(
      assigns(requests).every((name) => /^PY\d{6}$/.test(name)),
      "no helper was uploaded",
    );
    for (const code of jobCodes(requests)) {
      assert.ok(
        !code.some((statement) =>
          /PYVRUN|PYVFLUSH|PYVIYA_CELL/.test(statement),
        ),
      );
      assert.ok(
        code.some((statement) =>
          /^proc python infile=PY\d{6};$/.test(statement),
        ),
      );
    }
    assert.equal(flushResultReads(requests), 0);
  });

  it("restarts in the transfer-log step, not the runner, for a fresh namespace (ADR-0052)", async () => {
    const { client, requests } = router({ syscc: "0", flushSyscc: "0" });
    const backend = backendWith(client);
    await backend.connect();

    await run(backend, { freshNamespace: true, displayResults: true });

    const [code] = jobCodes(requests);
    const runFileref = assigns(requests)[2] ?? "";
    assert.ok(
      code !== undefined &&
        cellRunnerStatements(runFileref).every((statement) =>
          code.includes(statement),
        ),
    );
    const restartAt = code.indexOf("proc python restart;");
    const runnerAt = code.indexOf(
      `proc python infile=${CELL_RUNNER_FILEREF_NAME};`,
    );
    assert.ok(restartAt !== -1 && runnerAt > restartAt);
    assert.equal(
      code.filter((statement) => statement.includes("restart")).length,
      1,
    );
  });

  it("runs the startup snippet first and the runner after it, without a second restart", async () => {
    const { client, requests } = router({
      syscc: "0",
      startupSyscc: "0",
      flushSyscc: "0",
      logLines: [
        line("seed printed"),
        STARTUP_BOUNDARY,
        line("42"),
        FLUSH_BOUNDARY,
        line("flush printed"),
      ],
    });
    const backend = backendWith(client, { startup: true });
    await backend.connect();

    const { outputs, settled } = await run(backend, {
      freshNamespace: true,
      displayResults: true,
    });

    assert.ok(settled.ok);
    assert.deepEqual(texts(outputs), ["42\n"]);
    const code = jobCodes(requests)[0] ?? [];
    const startupAt = code.indexOf(
      `proc python infile=${STARTUP_FILEREF_NAME};`,
    );
    const runnerAt = code.indexOf(
      `proc python infile=${CELL_RUNNER_FILEREF_NAME};`,
    );
    assert.ok(startupAt !== -1);
    assert.ok(runnerAt > startupAt);
  });

  it("keeps the flush's log out of the cell's output (Finding 13.18)", async () => {
    const background: string[] = [];
    const { client, requests } = router({
      syscc: "0",
      flushSyscc: "0",
      logLines: [line("cell printed"), FLUSH_BOUNDARY, line("flush printed")],
    });
    const backend = backendWith(client, { background });
    await backend.connect();

    const { outputs, settled } = await run(backend, CELL);

    assert.ok(settled.ok);
    assert.ok(settled.value.succeeded);
    assert.deepEqual(texts(outputs), ["cell printed\n"]);
    assert.equal(flushResultReads(requests), 1);
    assert.deepEqual(background, []);
  });

  it("keeps a drop among the flush's lines out of the cell's output", async () => {
    const { client, requests } = router({
      syscc: "0",
      flushSyscc: "0",
      logLines: [line("cell printed"), FLUSH_BOUNDARY],
      // A cap of 3 drops "f1" and "f2", after the boundary has been read.
      laterLogPages: [
        [line("f1"), line("f2"), line("f3"), line("f4"), line("f5")],
      ],
    });
    const backend = backendWith(client, { maxBufferedLines: 3 });
    await backend.connect();

    const { outputs, settled } = await run(backend, CELL);

    assert.ok(settled.ok);
    assert.ok(settled.value.succeeded);
    assert.deepEqual(texts(outputs), ["cell printed\n"]);
    assert.equal(flushResultReads(requests), 1);
  });

  it("reports a failing flush in one line and still reports the cell's success (Finding 13.17)", async () => {
    const background: string[] = [];
    const { client } = router({
      syscc: "0",
      flushSyscc: "1012",
      logLines: [line("cell printed"), FLUSH_BOUNDARY, ...FLUSH_TRACEBACK],
    });
    const backend = backendWith(client, { background });
    await backend.connect();

    const { outputs, settled } = await run(backend, CELL);

    assert.ok(settled.ok);
    assert.ok(settled.value.succeeded);
    const shown = texts(outputs);
    assert.equal(shown.length, 2);
    assert.equal(shown[0], "cell printed\n");
    assert.match(
      shown[1] ?? "",
      /open matplotlib figures failed: OSError: disk full\. The cell's own result is unaffected/,
    );
    assert.equal(tracebackOf(outputs), undefined);
    assert.equal(background.length, 1);
    assert.match(
      background[0] ?? "",
      /the cell's figure flush failed \(SYSCC=1012\)/,
    );
    assert.match(background[0] ?? "", /OSError: disk full/);
  });

  it("parses the cell's traceback without the runner's frames, never the flush's, and reports the flush after it", async () => {
    const { client } = router({
      syscc: "1012",
      syserrortext: "Unhandled Python exception.",
      flushSyscc: "1012",
      logLines: [...CELL_TRACEBACK, FLUSH_BOUNDARY, ...FLUSH_TRACEBACK],
    });
    const backend = backendWith(client);
    await backend.connect();

    const { outputs, settled } = await run(backend, CELL);

    assert.ok(settled.ok);
    assert.ok(!settled.value.succeeded);
    assert.match(
      settled.value.diagnostics[0]?.message ?? "",
      /ZeroDivisionError/,
    );
    assert.deepEqual(tracebackOf(outputs), {
      message: "ZeroDivisionError: division by zero",
      frames: [{ file: "<string>", line: 3, name: "<module>" }],
    });
    const tracebackAt = outputs.findIndex(
      (output) => output.mime === "application/vnd.python.traceback",
    );
    const flushAt = outputs.findIndex(
      (output) =>
        output.mime === "text/plain" &&
        output.data.includes("OSError: disk full"),
    );
    assert.ok(tracebackAt !== -1);
    assert.ok(flushAt > tracebackAt);
  });

  it("leaves a cell's syntax error with no frames, its location in the message", async () => {
    const { client } = router({
      syscc: "1012",
      syserrortext: "Unhandled Python exception.",
      flushSyscc: "0",
      logLines: [
        line("Traceback (most recent call last):"),
        line('  File "<stdin>", line 5, in <module>'),
        line('  File "<stdin>", line 2, in <module>'),
        line('  File "<string>", line 44, in <module>'),
        line('  File "<string>", line 8, in _pyviya_run_cell'),
        line('  File "<string>", line 2'),
        line("    print(("),
        line("         ^"),
        line("SyntaxError: '(' was never closed"),
        FLUSH_BOUNDARY,
      ],
    });
    const backend = backendWith(client);
    await backend.connect();

    const { outputs } = await run(backend, CELL);

    const traceback = tracebackOf(outputs);
    assert.deepEqual(traceback?.frames, []);
    assert.match(traceback.message, /line 2/);
    assert.match(traceback.message, /SyntaxError: '\(' was never closed$/);
  });

  it("keeps runner-looking frames when the cell did not run through the runner", async () => {
    const { client } = router({
      syscc: "1012",
      syserrortext: "Unhandled Python exception.",
      logLines: CELL_TRACEBACK,
    });
    const backend = backendWith(client);
    await backend.connect();

    const { outputs } = await run(backend, { freshNamespace: false });

    assert.deepEqual(
      tracebackOf(outputs)?.frames.map((frame) => frame.name),
      ["<module>", "_pyviya_run_cell", "<module>"],
    );
  });

  it("drops the runner's frames only when both are there, in order", async () => {
    const { client } = router({
      syscc: "1012",
      syserrortext: "Unhandled Python exception.",
      flushSyscc: "0",
      logLines: [
        line("Traceback (most recent call last):"),
        line('  File "<stdin>", line 5, in <module>'),
        line('  File "<string>", line 44, in <module>'),
        line('  File "<string>", line 3, in <module>'),
        line("ValueError: boom"),
        FLUSH_BOUNDARY,
      ],
    });
    const backend = backendWith(client);
    await backend.connect();

    const { outputs } = await run(backend, CELL);

    assert.deepEqual(tracebackOf(outputs)?.frames, [
      { file: "<string>", line: 44, name: "<module>" },
      { file: "<string>", line: 3, name: "<module>" },
    ]);
  });

  it("shows every line when the flush's boundary never arrives, and does not read a possibly stale result", async () => {
    const background: string[] = [];
    const { client, requests } = router({
      syscc: "0",
      // An earlier cell's value: without the boundary it must not be read.
      flushSyscc: "1012",
      logLines: [line("first"), line("second")],
    });
    const backend = backendWith(client, { background });
    await backend.connect();

    const { outputs, settled } = await run(backend, CELL);

    assert.ok(settled.ok);
    assert.ok(settled.value.succeeded);
    assert.deepEqual(texts(outputs), ["first\n", "second\n"]);
    assert.equal(flushResultReads(requests), 0);
    assert.equal(background.length, 1);
    assert.match(
      background[0] ?? "",
      /could not tell whether the cell's figure flush succeeded/,
    );
  });

  it("shows the snippet's lines when the flush's boundary arrives before the snippet's", async () => {
    const background: string[] = [];
    const { client } = router({
      syscc: "0",
      flushSyscc: "0",
      logLines: [line("seed printed"), FLUSH_BOUNDARY, line("flush printed")],
    });
    const backend = backendWith(client, { startup: true, background });
    await backend.connect();

    const { outputs } = await run(backend, {
      freshNamespace: true,
      displayResults: true,
    });

    assert.deepEqual(texts(outputs), ["seed printed\n"]);
    assert.equal(background.length, 1);
    assert.match(
      background[0] ?? "",
      /could not tell whether the profile's Python startup snippet succeeded/,
    );
  });

  it("does not take a printed copy of the boundary's text for the boundary", async () => {
    const copy = `75   ${FLUSH_BOUNDARY_STATEMENT}`;
    const { client } = router({
      syscc: "0",
      flushSyscc: "0",
      logLines: [line(copy), line("after"), FLUSH_BOUNDARY, line("flush")],
    });
    const backend = backendWith(client);
    await backend.connect();

    const { outputs } = await run(backend, CELL);

    assert.deepEqual(texts(outputs), [`${copy}\n`, "after\n"]);
  });

  it("logs a failed read of the flush's result and leaves the cell alone", async () => {
    const background: string[] = [];
    const { client } = router({
      syscc: "0",
      flushSysccReply: rejected(
        "compute-rejected",
        "500 Internal Server Error",
      ),
      logLines: [line("cell printed"), FLUSH_BOUNDARY],
    });
    const backend = backendWith(client, { background });
    await backend.connect();

    const { outputs, settled } = await run(backend, CELL);

    assert.ok(settled.ok);
    assert.ok(settled.value.succeeded);
    assert.deepEqual(texts(outputs), ["cell printed\n"]);
    assert.match(
      background[0] ?? "",
      /could not read whether the cell's figure flush succeeded/,
    );
  });

  for (const failing of [CELL_RUNNER_FILEREF_NAME, FIGURE_FLUSH_FILEREF_NAME]) {
    it(`runs the cell plainly when ${failing} cannot be uploaded`, async () => {
      const background: string[] = [];
      const { client, requests } = router({
        syscc: "0",
        assignReplyFor: {
          [failing]: rejected("compute-rejected", "500 Internal Server Error"),
        },
        logLines: [line("cell printed")],
      });
      const backend = backendWith(client, { background });
      await backend.connect();

      const { outputs, settled } = await run(backend, CELL);

      assert.ok(settled.ok);
      assert.ok(settled.value.succeeded);
      assert.deepEqual(texts(outputs), ["cell printed\n"]);
      const code = jobCodes(requests)[0] ?? [];
      assert.ok(
        !code.some((statement) =>
          /PYVRUN|PYVFLUSH|PYVIYA_CELL/.test(statement),
        ),
      );
      assert.ok(
        code.some((statement) =>
          /^proc python infile=PY\d{6};$/.test(statement),
        ),
      );
      assert.equal(flushResultReads(requests), 0);
      assert.equal(background.length, 1);
      assert.match(
        background[0] ?? "",
        /could not upload the cell runner, so this cell ran without displaying its result/,
      );
    });
  }

  it("uploads both helpers again on the next cell after one failed", async () => {
    const { client, requests } = router({
      syscc: "0",
      assignReplyFor: {
        [FIGURE_FLUSH_FILEREF_NAME]: rejected(
          "compute-rejected",
          "500 Internal Server Error",
        ),
      },
    });
    const backend = backendWith(client);
    await backend.connect();

    await run(backend, CELL);
    await run(backend, CELL);

    assert.equal(
      assigns(requests).filter((name) => name === CELL_RUNNER_FILEREF_NAME)
        .length,
      2,
    );
  });

  it("fails the cell, submitting nothing, when the session is lost during the upload", async () => {
    const { client, requests } = router({
      syscc: "0",
      assignReplyFor: {
        [CELL_RUNNER_FILEREF_NAME]: rejected(
          "compute-unreachable",
          "connect ECONNREFUSED",
        ),
      },
    });
    const backend = backendWith(client);
    await backend.connect();

    const { settled } = await run(backend, CELL);

    assert.ok(!settled.ok);
    assert.equal(settled.problem.code, "backend-gone");
    assert.equal(jobCodes(requests).length, 0);
  });

  it("reports a cancel during the upload as cancelled, submitting nothing", async () => {
    const gate = deferred<Reply>();
    const { client, requests } = router({
      syscc: "0",
      assignGate: gate.promise,
    });
    const backend = backendWith(client);
    await backend.connect();
    const accepted = accept(await backend.execute(fakeProgram(), CELL));
    await flush();

    assert.ok((await backend.cancel(accepted)).ok);
    gate.resolve(rejected("compute-unreachable", "aborted"));
    const settled = await accepted.done;

    assert.ok(!settled.ok);
    assert.equal(settled.problem.code, "cancelled");
    assert.equal(jobCodes(requests).length, 0);
  });

  it("rewrites a reattached session's helper filerefs in place (Findings 12.10, 12.23)", async () => {
    const { client, requests } = router({
      syscc: "0",
      flushSyscc: "0",
      heldFilerefs: [CELL_RUNNER_FILEREF_NAME, FIGURE_FLUSH_FILEREF_NAME],
    });
    const backend = backendWith(client, {
      sessionValue: sessionWithFilerefList(),
    });
    await backend.connect();

    const { settled } = await run(backend, CELL);

    assert.ok(settled.ok);
    const helpers = [
      [CELL_RUNNER_FILEREF_NAME, CELL_RUNNER_BYTES],
      [FIGURE_FLUSH_FILEREF_NAME, FIGURE_FLUSH_BYTES],
    ] as const;
    for (const [name, bytes] of helpers) {
      const upload = requests.find(
        (request) =>
          request.link.rel === "upload" &&
          request.link.href === `${heldFilerefPath(name)}/content`,
      );
      assert.ok(upload !== undefined, `${name} was rewritten`);
      assert.deepEqual(upload.rawBody, bytes);
    }
    assert.ok(
      jobCodes(requests)[0]?.includes(
        `proc python infile=${CELL_RUNNER_FILEREF_NAME};`,
      ),
    );
  });
});

describe("ProcPythonBackend: a run captures its variables for the Variables view (14c)", () => {
  /** The `source` echo of the helper step's first line. */
  const VARIABLES_BOUNDARY = line(
    `80   ${VARIABLES_BOUNDARY_STATEMENT}`,
    "source",
  );
  const FLUSH_BOUNDARY = line(`75   ${FLUSH_BOUNDARY_STATEMENT}`, "source");
  const SNAPSHOT = JSON.stringify({
    format: 1,
    omitted: 2,
    variables: [
      { name: "x", type: "int", module: "builtins", value: "41" },
      {
        name: "df",
        type: "DataFrame",
        module: "pandas.core.frame",
        shape: [1000, 3],
        bytes: 24128,
      },
    ],
  });

  type Options = Parameters<ProcPythonBackend["execute"]>[1];
  const SCRIPT: Options = { freshNamespace: true, captureVariables: true };

  function backendWith(
    client: ComputeClient,
    background: string[] = [],
  ): ProcPythonBackend {
    return new ProcPythonBackend(
      client,
      session(),
      dialect(),
      guard(),
      (reason) => background.push(reason),
    );
  }

  async function run(
    backend: ProcPythonBackend,
    options: Options,
  ): Promise<{
    readonly outputs: RichOutput[];
    readonly settled: Awaited<ExecutionHandle["done"]>;
  }> {
    const accepted = accept(await backend.execute(fakeProgram(), options));
    const outputs = await collect(accepted.outputs);
    return { outputs, settled: await accepted.done };
  }

  function snapshotReads(requests: readonly ComputeRequest[]): number {
    return requests.filter(
      (request) =>
        request.link.rel === "variables" &&
        variablePrefix(request.link.href) === "PYVIYA_VARS",
    ).length;
  }

  it("uploads the helper once, runs its step last, keeps its log out, and returns the snapshot", async () => {
    const background: string[] = [];
    const { client, requests } = router({
      syscc: "0",
      variablesSyscc: "0",
      variablesValue: SNAPSHOT,
      logLines: [line("printed"), VARIABLES_BOUNDARY, line("helper noise")],
    });
    const backend = backendWith(client, background);
    await backend.connect();

    const { outputs, settled } = await run(backend, SCRIPT);
    assert.deepEqual(background, []);
    // The router serves its log lines to the first job only, so the second
    // has no boundary to find; it is here to count the uploads.
    await run(backend, SCRIPT);

    assert.ok(settled.ok);
    assert.ok(settled.value.succeeded);
    assert.deepEqual(texts(outputs), ["printed\n"]);
    assert.deepEqual(
      settled.value.variables?.variables.map((v) => v.name),
      ["x", "df"],
    );
    assert.equal(settled.value.variables.omitted, 2);

    const helperAssigns = requests.filter(
      (request) =>
        request.link.rel === "assign" &&
        (request.body as { name: string }).name === VARIABLES_FILEREF_NAME,
    );
    assert.equal(helperAssigns.length, 1);
    const uploads = requests.filter((request) => request.link.rel === "upload");
    assert.deepEqual(uploads[0]?.rawBody, VARIABLES_BYTES);

    const [code = []] = jobCodes(requests);
    const helperAt = code.indexOf(VARIABLES_STEP[0] ?? "");
    const userAt = code.findIndex((statement) =>
      /^proc python infile=PY\d{6};$/.test(statement),
    );
    assert.ok(userAt !== -1 && helperAt > userAt);
    assert.deepEqual(
      code.slice(helperAt, helperAt + VARIABLES_STEP.length),
      VARIABLES_STEP,
    );
    assert.equal(
      code.at(helperAt + VARIABLES_STEP.length),
      ODS_WRAPPER_AFTER[0],
    );
  });

  it("runs the helper after the figure flush, and ends the flush's lines at its boundary", async () => {
    const { client, requests } = router({
      syscc: "0",
      flushSyscc: "0",
      variablesSyscc: "0",
      variablesValue: SNAPSHOT,
      logLines: [
        line("cell printed"),
        FLUSH_BOUNDARY,
        line("flush printed"),
        VARIABLES_BOUNDARY,
        line("helper printed"),
      ],
    });
    const backend = backendWith(client);
    await backend.connect();

    const { outputs, settled } = await run(backend, {
      freshNamespace: false,
      displayResults: true,
      captureVariables: true,
    });

    assert.ok(settled.ok);
    assert.deepEqual(texts(outputs), ["cell printed\n"]);
    assert.equal(settled.value.variables?.variables.length, 2);
    const [code = []] = jobCodes(requests);
    assert.ok(
      code.indexOf(VARIABLES_STEP[0] ?? "") >
        code.indexOf(FIGURE_FLUSH_STEP[0] ?? ""),
    );
  });

  it("still reads the flush's result when the helper's boundary ends the flush's lines (review of 14c)", async () => {
    const background: string[] = [];
    const { client, requests } = router({
      syscc: "0",
      flushSyscc: "0",
      variablesSyscc: "0",
      variablesValue: SNAPSHOT,
      logLines: [line("cell printed"), FLUSH_BOUNDARY, VARIABLES_BOUNDARY],
    });
    const backend = backendWith(client, background);
    await backend.connect();

    const { settled } = await run(backend, {
      freshNamespace: false,
      displayResults: true,
      captureVariables: true,
    });

    assert.ok(settled.ok);
    assert.deepEqual(background, []);
    assert.equal(
      requests.filter(
        (request) =>
          request.link.rel === "variables" &&
          variableName(request.link.href) === "PYVIYA_FLUSHCC",
      ).length,
      1,
    );
  });

  it("reports a failing flush to the cell when the helper runs after it", async () => {
    const background: string[] = [];
    const { client } = router({
      syscc: "0",
      flushSyscc: "1012",
      variablesSyscc: "0",
      variablesValue: SNAPSHOT,
      logLines: [
        line("cell printed"),
        FLUSH_BOUNDARY,
        line("Traceback (most recent call last):"),
        line("OSError: disk full"),
        VARIABLES_BOUNDARY,
      ],
    });
    const backend = backendWith(client, background);
    await backend.connect();

    const { outputs, settled } = await run(backend, {
      freshNamespace: false,
      displayResults: true,
      captureVariables: true,
    });

    assert.ok(settled.ok);
    assert.ok(settled.value.succeeded);
    assert.equal(settled.value.variables?.variables.length, 2);
    const shown = texts(outputs);
    assert.equal(shown[0], "cell printed\n");
    assert.match(shown[1] ?? "", /open matplotlib figures failed/);
    assert.match(
      background.join("\n"),
      /the cell's figure flush failed \(SYSCC=1012\)/,
    );
  });

  it("settles a run cancelled during the snapshot read as cancelled, without a warning about the read", async () => {
    const background: string[] = [];
    const gate = deferred<Reply>();
    const { client, requests } = router({
      syscc: "0",
      variablesSyscc: "0",
      variablesValueGate: gate.promise,
      logLines: [VARIABLES_BOUNDARY],
    });
    const backend = backendWith(client, background);
    await backend.connect();
    const accepted = accept(await backend.execute(fakeProgram(), SCRIPT));
    // Not awaited: the outputs close only once the run ends, behind the gate.
    const drained = collect(accepted.outputs);
    for (let tick = 0; tick < 200 && snapshotReads(requests) === 0; tick += 1) {
      await flush();
    }
    assert.equal(snapshotReads(requests), 1);

    const cancelled = await backend.cancel(accepted);
    assert.ok(cancelled.ok);
    gate.resolve(rejected("compute-rejected", "500 Internal Server Error"));
    const settled = await accepted.done;
    await drained;

    assert.ok(!settled.ok);
    assert.equal(settled.problem.code, "cancelled");
    assert.deepEqual(background, []);
  });

  it("neither uploads the helper nor reads a snapshot when captureVariables is absent", async () => {
    const { client, requests } = router({ syscc: "0" });
    const backend = backendWith(client);
    await backend.connect();

    const { settled } = await run(backend, { freshNamespace: true });

    assert.ok(settled.ok);
    assert.equal(settled.value.variables, undefined);
    assert.ok(
      !jobCodes(requests).some((code) =>
        code.some((statement) => statement.includes("PYVVARS")),
      ),
    );
    assert.equal(snapshotReads(requests), 0);
  });

  it("does not read the snapshot when the helper's boundary never arrives, since it could be an earlier run's", async () => {
    const background: string[] = [];
    const { client, requests } = router({
      syscc: "0",
      variablesValue: SNAPSHOT,
      logLines: [line("printed")],
    });
    const backend = backendWith(client, background);
    await backend.connect();

    const { settled } = await run(backend, SCRIPT);

    assert.ok(settled.ok);
    assert.ok(settled.value.succeeded);
    assert.equal(settled.value.variables, undefined);
    assert.equal(snapshotReads(requests), 0);
    assert.match(
      background.join("\n"),
      /never showed where the Variables view's snapshot began/,
    );
  });

  it("logs a failed helper step and returns no snapshot, leaving the run's success alone", async () => {
    const background: string[] = [];
    const { client, requests } = router({
      syscc: "0",
      variablesSyscc: "1012",
      variablesValue: SNAPSHOT,
      logLines: [
        line("printed"),
        VARIABLES_BOUNDARY,
        line("Traceback (most recent call last):"),
        line("RuntimeError: boom"),
      ],
    });
    const backend = backendWith(client, background);
    await backend.connect();

    const { outputs, settled } = await run(backend, SCRIPT);

    assert.ok(settled.ok);
    assert.ok(settled.value.succeeded);
    assert.deepEqual(texts(outputs), ["printed\n"]);
    assert.equal(settled.value.variables, undefined);
    // One read brings back the step's SYSCC and its snapshot together.
    assert.equal(snapshotReads(requests), 1);
    assert.match(
      background.join("\n"),
      /the Variables view's snapshot failed \(SYSCC=1012\)/,
    );
  });

  describe("the values sent back with the snapshot (14c-iii)", () => {
    const CHILDREN = {
      kind: "children",
      trail: ["x"],
      type: "list",
      entries: [{ name: "[0]", type: "int", module: "builtins", value: "1" }],
      omitted: 0,
    };
    const SENT = JSON.stringify({
      format: 1,
      values: [{ name: "x", result: CHILDREN }],
    });

    it("reads them in the same request as the snapshot, joined from their chunks", async () => {
      const background: string[] = [];
      const cut = 20;
      const { client, requests } = router({
        syscc: "0",
        variablesSyscc: "0",
        variablesValue: SNAPSHOT,
        prefetchValues: {
          PYVIYA_VARSPN: "2",
          PYVIYA_VARSP0: SENT.slice(0, cut),
          PYVIYA_VARSP1: SENT.slice(cut),
        },
        logLines: [VARIABLES_BOUNDARY],
      });
      const backend = backendWith(client, background);
      await backend.connect();

      const { settled } = await run(backend, SCRIPT);

      assert.ok(settled.ok);
      assert.deepEqual(settled.value.variables?.values, [
        { name: "x", result: CHILDREN },
      ]);
      assert.equal(snapshotReads(requests), 1);
      assert.deepEqual(background, []);
    });

    it("returns the snapshot without them when none were sent", async () => {
      const { client } = router({
        syscc: "0",
        variablesSyscc: "0",
        variablesValue: SNAPSHOT,
        logLines: [VARIABLES_BOUNDARY],
      });
      const backend = backendWith(client);
      await backend.connect();

      const { settled } = await run(backend, SCRIPT);

      assert.ok(settled.ok);
      assert.equal(settled.value.variables?.variables.length, 2);
      assert.equal(settled.value.variables.values, undefined);
    });

    it("logs values out of shape and still returns the snapshot", async () => {
      const background: string[] = [];
      const { client } = router({
        syscc: "0",
        variablesSyscc: "0",
        variablesValue: SNAPSHOT,
        prefetchValues: { PYVIYA_VARSPN: "1", PYVIYA_VARSP0: '{"format":1}' },
        logLines: [VARIABLES_BOUNDARY],
      });
      const backend = backendWith(client, background);
      await backend.connect();

      const { settled } = await run(backend, SCRIPT);

      assert.ok(settled.ok);
      assert.equal(settled.value.variables?.variables.length, 2);
      assert.equal(settled.value.variables.values, undefined);
      assert.match(background.join("\n"), /opens with a job of its own/);
    });
  });

  it("logs a failed read and returns no snapshot", async () => {
    const background: string[] = [];
    const { client } = router({
      syscc: "0",
      variablesSyscc: "0",
      variablesValueReply: rejected(
        "compute-rejected",
        "500 Internal Server Error",
      ),
      logLines: [VARIABLES_BOUNDARY],
    });
    const backend = backendWith(client, background);
    await backend.connect();

    const { settled } = await run(backend, SCRIPT);

    assert.ok(settled.ok);
    assert.ok(settled.value.succeeded);
    assert.equal(settled.value.variables, undefined);
    assert.match(
      background.join("\n"),
      /could not read the Variables view's snapshot/,
    );
  });

  for (const [label, value] of [
    ["an empty value (the helper did not finish)", ""],
    ["a value that is not a snapshot", '{"format":2}'],
  ] as const) {
    it(`logs ${label} and returns no snapshot`, async () => {
      const background: string[] = [];
      const { client } = router({
        syscc: "0",
        variablesSyscc: "0",
        variablesValue: value,
        logLines: [VARIABLES_BOUNDARY],
      });
      const backend = backendWith(client, background);
      await backend.connect();

      const { settled } = await run(backend, SCRIPT);

      assert.ok(settled.ok);
      assert.equal(settled.value.variables, undefined);
      assert.match(
        background.join("\n"),
        /missing or not in the expected form/,
      );
    });
  }

  it("logs a missing snapshot variable the same way", async () => {
    const background: string[] = [];
    const { client } = router({
      syscc: "0",
      variablesSyscc: "0",
      logLines: [VARIABLES_BOUNDARY],
    });
    const backend = backendWith(client, background);
    await backend.connect();

    const { settled } = await run(backend, SCRIPT);

    assert.ok(settled.ok);
    assert.equal(settled.value.variables, undefined);
    assert.match(background.join("\n"), /missing or not in the expected form/);
  });

  it("runs the program without capture when the helper cannot be uploaded, and tries again next run", async () => {
    const background: string[] = [];
    const { client, requests } = router({
      syscc: "0",
      variablesSyscc: "0",
      variablesValue: SNAPSHOT,
      assignReplyFor: {
        [VARIABLES_FILEREF_NAME]: rejected(
          "compute-rejected",
          "500 Internal Server Error",
        ),
      },
      logLines: [line("printed")],
    });
    const backend = backendWith(client, background);
    await backend.connect();

    const { outputs, settled } = await run(backend, SCRIPT);
    await run(backend, SCRIPT);

    assert.ok(settled.ok);
    assert.ok(settled.value.succeeded);
    assert.deepEqual(texts(outputs), ["printed\n"]);
    assert.equal(settled.value.variables, undefined);
    assert.ok(!(jobCodes(requests)[0] ?? []).includes(VARIABLES_STEP[0] ?? ""));
    assert.match(
      background[0] ?? "",
      /could not upload the Variables view's helper/,
    );
    const helperAssigns = requests.filter(
      (request) =>
        request.link.rel === "assign" &&
        (request.body as { name: string }).name === VARIABLES_FILEREF_NAME,
    );
    assert.equal(helperAssigns.length, 2);
  });

  it("stops the run when the session is gone while uploading the helper", async () => {
    const { client } = router({
      syscc: "0",
      assignReplyFor: {
        [VARIABLES_FILEREF_NAME]: {
          ok: false,
          reason: "gone",
          problem: { code: "session-gone", error: { status: 404 } } as never,
        },
      },
    });
    const backend = backendWith(client);
    await backend.connect();

    const accepted = accept(await backend.execute(fakeProgram(), SCRIPT));
    await collect(accepted.outputs);
    const settled = await accepted.done;

    assert.ok(!settled.ok);
    assert.equal(settled.problem.code, "backend-gone");
  });
});

describe("ProcPythonBackend: inspecting a variable (14c-ii, 14c-iii's transport)", () => {
  const REQUEST = {
    kind: "children",
    path: { name: "d", steps: [1] },
  } as const;
  const LISTED = [{ name: INSPECT_RESULT_FILE_NAME, size: 200 }];
  const ANSWER = {
    kind: "children",
    trail: ["d", "'b'"],
    type: "list",
    entries: [{ name: "[0]", type: "int", module: "builtins", value: "1" }],
    omitted: 0,
  } as const;

  /** The helper's answer to the request the last job carried. */
  function children(sent: Record<string, unknown>): unknown {
    return { format: 1, id: sent.id, ...ANSWER };
  }

  function backendWith(
    client: ComputeClient,
    background: string[] = [],
    submission = guard(),
    computeSession = session(),
  ): ProcPythonBackend {
    return new ProcPythonBackend(
      client,
      computeSession,
      dialect(),
      submission,
      (reason) => background.push(reason),
    );
  }

  /** Whether any request so far was the inspection's own. */
  function inspected(requests: readonly ComputeRequest[]): boolean {
    return requests.some(
      (request) =>
        (request.link.rel === "assign" &&
          (request.body as { name: string }).name === INSPECT_FILEREF_NAME) ||
        (request.link.rel === "execute" &&
          (request.body as { code: string[] }).code.includes(
            INSPECT_STEP[0] ?? "",
          )),
    );
  }

  function uploads(requests: readonly ComputeRequest[]): string[] {
    return requests
      .filter((request) => request.link.rel === "upload")
      .map((request) => new TextDecoder().decode(request.rawBody));
  }

  /** The request each job carried in its `variables`, decoded. */
  function carried(
    requests: readonly ComputeRequest[],
  ): Record<string, unknown>[] {
    return requests
      .filter((request) => request.link.rel === "execute")
      .map((request) => {
        const value = (request.body as { variables?: Record<string, string> })
          .variables?.[INSPECT_REQUEST_NAME];
        assert.ok(value !== undefined, "the job carried no request");
        return JSON.parse(
          Buffer.from(value, "base64").toString("utf8"),
        ) as Record<string, unknown>;
      });
  }

  function rels(requests: readonly ComputeRequest[], rel: string): number {
    return requests.filter((request) => request.link.rel === rel).length;
  }

  it("refuses before connect()", async () => {
    const { client } = router({ syscc: "0" });
    const result = await backendWith(client).inspect(REQUEST);
    assert.ok(!result.ok);
    assert.equal(result.problem.code, "not-connected");
  });

  it("refuses while a run is in flight, naming it, and sends nothing", async () => {
    const { client, requests } = router({
      syscc: "0",
      logGate: deferred<Reply>().promise,
    });
    const backend = backendWith(client);
    await backend.connect();
    const running = accept(
      await backend.execute(fakeProgram(), { freshNamespace: false }),
    );

    const result = await backend.inspect(REQUEST);
    assert.ok(!result.ok);
    assert.equal(result.problem.code, "busy");
    assert.equal(result.problem.running, running.id);
    await flush();
    assert.equal(inspected(requests), false);
  });

  it("refuses when another window holds the session", async () => {
    const { client, requests } = router({ syscc: "0" });
    const backend = backendWith(client, [], racingGuard());
    await backend.connect();
    const result = await backend.inspect(REQUEST);
    assert.ok(!result.ok);
    assert.equal(result.problem.code, "busy");
    assert.equal(requests.length, 0);
  });

  it("does nothing for a request already cancelled", async () => {
    const { client, requests } = router({ syscc: "0" });
    const backend = backendWith(client);
    await backend.connect();
    const controller = new AbortController();
    controller.abort();
    const result = await backend.inspect(REQUEST, controller.signal);
    assert.ok(!result.ok);
    assert.equal(result.problem.code, "cancelled");
    assert.equal(requests.length, 0);
  });

  it("uploads the helper once, carries each request in its job, waits on the job's state, and reads the answer in one request", async () => {
    const submission = guard();
    const { client, requests } = router({
      syscc: "0",
      inspectSyscc: "0",
      inspectAnswer: children,
    });
    const backend = backendWith(client, [], submission);
    await backend.connect();

    const first = await backend.inspect(REQUEST);
    const second = await backend.inspect({
      kind: "frame",
      path: { name: "df", steps: [] },
    });

    assert.ok(first.ok);
    assert.deepEqual(first.value, ANSWER);
    assert.ok(second.ok);

    const assigned = requests
      .filter((request) => request.link.rel === "assign")
      .map((request) => (request.body as { name: string }).name);
    assert.deepEqual(assigned, [INSPECT_FILEREF_NAME]);
    assert.deepEqual(uploads(requests), [
      new TextDecoder().decode(INSPECT_BYTES),
    ]);

    const [one, two] = carried(requests);
    assert.ok(one !== undefined && two !== undefined);
    assert.deepEqual(
      { kind: one.kind, path: one.path },
      { kind: REQUEST.kind, path: REQUEST.path },
    );
    assert.equal(typeof one.id, "string");
    assert.equal(two.kind, "frame");
    assert.notEqual(two.id, one.id);

    assert.deepEqual(jobCodes(requests), [
      [...SESSION_RECOVERY, ...INSPECT_STEP],
      [...SESSION_RECOVERY, ...INSPECT_STEP],
    ]);
    // Finding 14.17: the end is a long poll on the job's state, sent with
    // the create response's ETag; the log is never read on success.
    const states = requests.filter((request) => request.link.rel === "state");
    assert.equal(states.length, 2);
    for (const state of states) {
      assert.equal(state.ifNoneMatch, '"job-v1"');
      assert.match(state.link.href, /[?&]wait=5(&|$)/);
    }
    assert.equal(rels(requests, "log"), 0);
    assert.equal(rels(requests, "variables"), 2);
    assert.equal(rels(requests, "getFile"), 0);
    assert.deepEqual(submission.calls, ["start", "end", "start", "end"]);
    assert.equal(backend.busy, false);
  });

  it("finds the helper's fileref a reattached session already holds", async () => {
    const { client, requests } = router({
      syscc: "0",
      inspectSyscc: "0",
      inspectAnswer: children,
      heldFilerefs: [INSPECT_FILEREF_NAME],
    });
    const backend = backendWith(client, [], guard(), sessionWithFilerefList());
    await backend.connect();
    const result = await backend.inspect(REQUEST);
    assert.ok(result.ok, result.ok ? "" : result.reason);
    assert.equal(uploads(requests).length, 1);
  });

  it("joins an answer the helper left in several chunks", async () => {
    const { client } = router({
      syscc: "0",
      inspectSyscc: "0",
      inspectAnswer: children,
      inspectChunks: (text) => ({
        PYVIYA_IAN: "3",
        PYVIYA_IA0: text.slice(0, 10),
        PYVIYA_IA1: text.slice(10, 30),
        PYVIYA_IA2: text.slice(30),
      }),
    });
    const backend = backendWith(client);
    await backend.connect();
    const result = await backend.inspect(REQUEST);
    assert.ok(result.ok, result.ok ? "" : result.reason);
    assert.deepEqual(result.value, ANSWER);
  });

  it("reads an answer too large for its chunks from the file the helper wrote, then deletes it", async () => {
    const { client, requests, deletedNames } = router({
      syscc: "0",
      inspectSyscc: "0",
      inspectAnswer: children,
      inspectViaFile: true,
      filesBefore: LISTED,
    });
    const backend = backendWith(client);
    await backend.connect();
    const result = await backend.inspect(REQUEST);
    assert.ok(result.ok, result.ok ? "" : result.reason);
    assert.deepEqual(result.value, ANSWER);
    assert.equal(rels(requests, "getFile"), 1);
    assert.deepEqual(deletedNames, [INSPECT_RESULT_FILE_NAME]);
  });

  it("reports a file answer whose file is not there", async () => {
    const { client } = router({
      syscc: "0",
      inspectSyscc: "0",
      inspectAnswer: children,
      inspectViaFile: true,
    });
    const backend = backendWith(client);
    await backend.connect();
    const result = await backend.inspect(REQUEST);
    assert.ok(!result.ok);
    assert.equal(result.problem.code, "backend-failed");
    assert.match(result.reason, /left no "pyviya_inspect\.json" file/);
  });

  it("reports a file answer past the size limit without fetching it", async () => {
    const { client, requests } = router({
      syscc: "0",
      inspectSyscc: "0",
      inspectAnswer: children,
      inspectViaFile: true,
      filesBefore: [{ name: INSPECT_RESULT_FILE_NAME, size: 11 * 1024 ** 2 }],
    });
    const backend = backendWith(client);
    await backend.connect();
    const result = await backend.inspect(REQUEST);
    assert.ok(!result.ok);
    assert.match(result.reason, /larger than/);
    assert.equal(rels(requests, "getFile"), 0);
  });

  it("logs a failed delete of a file answer but still returns it", async () => {
    const background: string[] = [];
    const { client } = router({
      syscc: "0",
      inspectSyscc: "0",
      inspectAnswer: children,
      inspectViaFile: true,
      filesBefore: LISTED,
      deleteFails: [INSPECT_RESULT_FILE_NAME],
    });
    const backend = backendWith(client, background);
    await backend.connect();
    const result = await backend.inspect(REQUEST);
    assert.ok(result.ok);
    assert.ok(
      background.some((entry) =>
        entry.includes(`could not delete the inspection's file`),
      ),
    );
  });

  it("refuses an answer to another request, which an earlier inspection may have left", async () => {
    const { client } = router({
      syscc: "0",
      inspectSyscc: "0",
      inspectAnswer: (sent) => ({ ...(children(sent) as object), id: "old" }),
    });
    const backend = backendWith(client);
    await backend.connect();
    const result = await backend.inspect(REQUEST);
    assert.ok(!result.ok);
    assert.equal(result.problem.code, "backend-failed");
    assert.match(result.reason, /answered another request/);
  });

  it("reports a helper that failed, with its log, and reads no answer", async () => {
    const background: string[] = [];
    const { client, requests } = router({
      syscc: "0",
      inspectSyscc: "1012",
      logLines: [
        line("Traceback (most recent call last):"),
        line("NameError: boom"),
      ],
      inspectAnswer: children,
    });
    const backend = backendWith(client, background);
    await backend.connect();
    const result = await backend.inspect(REQUEST);
    assert.ok(!result.ok);
    assert.equal(result.problem.code, "backend-failed");
    assert.ok(
      background.some((entry) => entry.includes("NameError: boom")),
      background.join("\n"),
    );
    assert.equal(rels(requests, "log"), 1);
    assert.equal(rels(requests, "getFile"), 0);

    // The user's code may have cleared the fileref: the next inspection
    // sends the helper again.
    await backend.inspect(REQUEST);
    const helper = new TextDecoder().decode(INSPECT_BYTES);
    assert.equal(uploads(requests).filter((body) => body === helper).length, 2);
  });

  it("reports an inspection that left no answer, with its log", async () => {
    const background: string[] = [];
    const { client, requests } = router({
      syscc: "0",
      logLines: [
        line("Traceback (most recent call last):"),
        line('  File "<string>", line 1, in <module>'),
        line("MemoryError: out"),
      ],
    });
    const backend = backendWith(client, background);
    await backend.connect();
    const result = await backend.inspect(REQUEST);
    assert.ok(!result.ok);
    assert.equal(result.problem.code, "backend-failed");
    assert.match(result.reason, /left no answer: MemoryError: out/);
    assert.ok(
      background.some(
        (entry) =>
          entry.includes("left no answer") && entry.includes("MemoryError"),
      ),
      background.join("\n"),
    );
    assert.equal(rels(requests, "log"), 1);
  });

  it("reports an inspection that left no answer and no traceback", async () => {
    const { client } = router({ syscc: "0", inspectSyscc: "0" });
    const backend = backendWith(client);
    await backend.connect();
    const result = await backend.inspect(REQUEST);
    assert.ok(!result.ok);
    assert.equal(result.problem.code, "backend-failed");
    assert.match(result.reason, /left no answer$/);
  });

  it("counts a job that ended cancelled as cancelled, in whatever case the state comes", async () => {
    const { client, requests } = router({
      syscc: "0",
      inspectSyscc: "0",
      stateGate: Promise.resolve(
        ok(undefined, {
          status: 200,
          contentType: "text/plain",
          text: "Canceled",
          body: undefined,
        }),
      ),
      inspectAnswer: children,
    });
    const backend = backendWith(client);
    await backend.connect();
    const result = await backend.inspect(REQUEST);
    assert.ok(!result.ok);
    assert.equal(result.problem.code, "cancelled");
    assert.equal(rels(requests, "variables"), 0);
  });

  it("reports a failed read of the answer", async () => {
    const { client } = router({
      syscc: "0",
      inspectReadReply: rejected(
        "compute-rejected",
        "500 Internal Server Error",
      ),
    });
    const backend = backendWith(client);
    await backend.connect();
    const result = await backend.inspect(REQUEST);
    assert.ok(!result.ok);
    assert.notEqual(result.problem.code, "cancelled");
    assert.equal(backend.busy, false);
  });

  it("refuses a request too long for a job to carry, before submitting it", async () => {
    const { client, requests } = router({ syscc: "0", inspectSyscc: "0" });
    const backend = backendWith(client);
    await backend.connect();
    const result = await backend.inspect({
      kind: "children",
      path: { name: "x".repeat(50_000), steps: [] },
    });
    assert.ok(!result.ok);
    assert.equal(result.problem.code, "backend-failed");
    assert.match(result.reason, /past the 60000 a job can carry/);
    assert.equal(rels(requests, "execute"), 0);
  });

  it("stops when the caller's signal aborts mid-job, and tells the job to stop", async () => {
    const gate = deferred<Reply>();
    const { client, requests } = router({
      syscc: "0",
      inspectSyscc: "0",
      stateGate: gate.promise,
      inspectAnswer: children,
    });
    const backend = backendWith(client);
    await backend.connect();
    const controller = new AbortController();
    const pending = backend.inspect(REQUEST, controller.signal);
    for (let tick = 0; tick < 200 && rels(requests, "state") === 0; tick += 1) {
      await flush();
    }
    controller.abort();
    gate.resolve(
      ok(undefined, {
        contentType: "text/plain",
        text: "canceled",
        body: undefined,
      }),
    );
    const result = await pending;
    assert.ok(!result.ok);
    assert.equal(result.problem.code, "cancelled");
    assert.ok(requests.some((request) => request.link.rel === "cancel"));
    assert.equal(rels(requests, "variables"), 0);
    assert.equal(backend.busy, false);
  });
});
