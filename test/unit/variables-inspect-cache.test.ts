// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import {
  type InspectRequest,
  type InspectResult,
  type PrefetchedValue,
} from "../../src/backend/backend";
import { type BackendResult } from "../../src/backend/problems";
import { CachingInspector, keyOf } from "../../src/variables/inspectCache";
import { type VariableInspector } from "../../src/variables/model";

const PATH = { name: "d", steps: [1] };
const CHILDREN: InspectResult = {
  kind: "children",
  trail: ["d", "[1]"],
  type: "list",
  entries: [{ name: "[0]", type: "int", module: "builtins", value: "1" }],
  omitted: 0,
};

/** A backend that answers from `answer` and records each request. */
function backend(
  answer: (request: InspectRequest) => BackendResult<InspectResult> = () => ({
    ok: true,
    value: CHILDREN,
  }),
): VariableInspector & { readonly asked: InspectRequest[]; busy: boolean } {
  const asked: InspectRequest[] = [];
  return {
    asked,
    busy: false,
    inspect: (request) => {
      asked.push(request);
      return Promise.resolve(answer(request));
    },
  };
}

describe("variables/inspectCache (14c-iii)", () => {
  it("asks the backend once for an answer, then serves it with no job", async () => {
    const inner = backend();
    const cache = new CachingInspector(inner);
    const request: InspectRequest = { kind: "children", path: PATH };

    assert.deepEqual(await cache.inspect(request), {
      ok: true,
      value: CHILDREN,
    });
    assert.deepEqual(await cache.inspect(request), {
      ok: true,
      value: CHILDREN,
    });
    assert.equal(inner.asked.length, 1);
    assert.ok(cache.has(request));
  });

  it("starts with the values a run sent back, under the global's own path", async () => {
    const inner = backend();
    const frame: PrefetchedValue = {
      name: "df",
      result: {
        kind: "frame",
        trail: ["df"],
        type: "DataFrame",
        columns: [],
        rowCount: 0,
        signature: "s",
        firstRows: [],
      },
    };
    const cache = new CachingInspector(inner, [
      frame,
      { name: "d", result: CHILDREN },
    ]);
    const path = { name: "df", steps: [] };

    // A frame is kept by its path, whatever first rows it was asked with.
    const opened = await cache.inspect({ kind: "frame", path, firstRows: 200 });
    assert.deepEqual(opened, { ok: true, value: frame.result });
    assert.ok(cache.has({ kind: "children", path: { name: "d", steps: [] } }));
    assert.ok(!cache.has({ kind: "summary", path }));
    assert.equal(inner.asked.length, 0);
  });

  it("keeps neither an answer about the value nor a failure, so asking again asks the session", async () => {
    let reply: BackendResult<InspectResult> = {
      ok: true,
      value: { kind: "error", reason: "missing" },
    };
    const inner = backend(() => reply);
    const cache = new CachingInspector(inner);
    const request: InspectRequest = { kind: "children", path: PATH };

    await cache.inspect(request);
    reply = {
      ok: false,
      reason: "busy",
      problem: { code: "busy", running: "r1" },
    };
    await cache.inspect(request);
    reply = { ok: true, value: CHILDREN };
    await cache.inspect(request);
    await cache.inspect(request);
    assert.equal(inner.asked.length, 3);
  });

  it("passes the caller's signal and the backend's busy flag through", async () => {
    const inner = backend();
    let seen: AbortSignal | undefined;
    const wrapped: VariableInspector = {
      get busy() {
        return inner.busy;
      },
      inspect: (request, signal) => {
        seen = signal;
        return inner.inspect(request, signal);
      },
    };
    const cache = new CachingInspector(wrapped);
    const controller = new AbortController();
    await cache.inspect({ kind: "children", path: PATH }, controller.signal);
    assert.equal(seen, controller.signal);
    assert.equal(cache.busy, false);
    inner.busy = true;
    assert.equal(cache.busy, true);
  });

  it("drops the oldest answers past its size, and keeps none larger than it", async () => {
    const size = JSON.stringify(CHILDREN).length;
    const inner = backend();
    const cache = new CachingInspector(inner, [], size * 2);
    const at = (n: number): InspectRequest => ({
      kind: "children",
      path: { name: `v${String(n)}`, steps: [] },
    });

    await cache.inspect(at(1));
    await cache.inspect(at(2));
    await cache.inspect(at(3));
    assert.deepEqual(
      [1, 2, 3].map((n) => cache.has(at(n))),
      [false, true, true],
    );

    const tiny = new CachingInspector(backend(), [], size - 1);
    await tiny.inspect(at(1));
    assert.ok(!tiny.has(at(1)));
  });

  it("keys a page of rows by everything that changes it, in any field order", () => {
    const rows: InspectRequest = {
      kind: "rows",
      path: PATH,
      signature: "s",
      start: 0,
      limit: 100,
      sort: [{ field: "c0", descending: true }],
      query: "c0 > 1",
    };
    const reordered = {
      query: "c0 > 1",
      sort: [{ descending: true, field: "c0" }],
      limit: 100,
      start: 0,
      signature: "s",
      path: { steps: [1], name: "d" },
      kind: "rows",
    } as const;
    assert.equal(keyOf(reordered), keyOf(rows));
    for (const changed of [
      { ...rows, start: 100 },
      { ...rows, limit: 50 },
      { ...rows, signature: "t" },
      { ...rows, query: "" },
      { ...rows, sort: [] },
      { ...rows, sort: [{ field: "c0", descending: false }] },
      { ...rows, path: { name: "d", steps: [2] } },
    ]) {
      assert.notEqual(keyOf(changed), keyOf(rows), JSON.stringify(changed));
    }
    assert.notEqual(
      keyOf({ kind: "frame", path: PATH }),
      keyOf({ kind: "summary", path: PATH }),
    );
  });
});
