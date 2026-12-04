// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * What has already been seen of a run's namespace, kept until the next run
 * (14c-iii, ADR-0050's amendment). Kept free of `vscode` so the unit tier
 * covers it.
 *
 * {@link CachingInspector} stands in front of the backend that ran: an
 * answer it has seen is returned at once, with no job; anything else goes
 * to the backend and its answer is kept. It starts with the values the run
 * sent back with its snapshot (`PrefetchedValue`), so a small global opens
 * the first time with no job either. Going back up a container's
 * breadcrumb, reopening a tab, or repeating a frame's sort or filter all
 * read from here.
 *
 * **It lives exactly as long as the namespace it describes.** The view
 * builds a new one, empty but for that run's values, every time a run on its
 * surface ends (`./model.ts`'s `ended`), and drops it with the surface. A
 * run on another surface with the same backend (notebooks on one profile
 * share one, ADR-0035) replaces it as well (`./model.ts`'s `sharing`). An
 * answer about the value (`missing`, `changed` and the like) is not kept,
 * nor is a failed job, so asking again asks the session again.
 *
 * A frame is kept by its path alone, whatever first rows it was asked
 * with: `./frameSource.ts` serves what its first rows cover and pages the
 * rest.
 */

import {
  type InspectRequest,
  type InspectResult,
  type PrefetchedValue,
} from "../backend/backend";
import { type BackendResult } from "../backend/problems";
import { type VariableInspector } from "./model";

/** The most characters of answers one surface keeps, as their JSON. The
 * oldest go first past it. */
export const MAX_CACHE_CHARACTERS = 16_000_000;

interface Kept {
  readonly result: InspectResult;
  readonly size: number;
}

export class CachingInspector implements VariableInspector {
  private readonly answers = new Map<string, Kept>();
  private size = 0;

  constructor(
    /** The backend of the run whose namespace this describes. */
    readonly backend: VariableInspector,
    values: readonly PrefetchedValue[] = [],
    private readonly maxCharacters = MAX_CACHE_CHARACTERS,
  ) {
    for (const value of values) {
      const path = { name: value.name, steps: [] };
      this.remember(
        value.result.kind === "children"
          ? { kind: "children", path }
          : { kind: "frame", path },
        value.result,
      );
    }
  }

  get busy(): boolean {
    return this.backend.busy;
  }

  /** Whether `request`'s answer is already here. */
  has(request: InspectRequest): boolean {
    return this.answers.has(keyOf(request));
  }

  async inspect(
    request: InspectRequest,
    signal?: AbortSignal,
  ): Promise<BackendResult<InspectResult>> {
    const kept = this.answers.get(keyOf(request));
    if (kept !== undefined) return { ok: true, value: kept.result };
    const answer = await this.backend.inspect(request, signal);
    if (answer.ok && answer.value.kind !== "error") {
      this.remember(request, answer.value);
    }
    return answer;
  }

  private remember(request: InspectRequest, result: InspectResult): void {
    const key = keyOf(request);
    const size = JSON.stringify(result).length;
    if (size > this.maxCharacters) return;
    const earlier = this.answers.get(key);
    if (earlier !== undefined) {
      this.answers.delete(key);
      this.size -= earlier.size;
    }
    this.answers.set(key, { result, size });
    this.size += size;
    for (const [oldest, kept] of this.answers) {
      if (this.size <= this.maxCharacters) break;
      this.answers.delete(oldest);
      this.size -= kept.size;
    }
  }
}

/** What identifies a request's answer. Built field by field, so the order
 * a caller wrote them in does not matter. */
export function keyOf(request: InspectRequest): string {
  const path = [request.path.name, ...request.path.steps];
  switch (request.kind) {
    case "children":
    case "frame":
    case "summary":
      return JSON.stringify([request.kind, path]);
    case "rows":
      return JSON.stringify([
        request.kind,
        path,
        request.signature,
        request.start,
        request.limit,
        request.sort.map((each) => [each.field, each.descending]),
        request.query,
      ]);
  }
}
