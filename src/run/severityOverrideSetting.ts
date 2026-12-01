// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Decides whether to quiet Pylance's "stub only" warning for this workspace —
 * 14b (`docs/phases/phase-14.md`).
 *
 * **This module must never import `vscode`.** Pure over the setting's
 * inspected values, like `./stubPathSetting.ts`; `pylanceStubSync.ts` is the
 * one caller that reads them with `WorkspaceConfiguration.inspect(...)` and
 * writes the decision with `.update(...)`.
 *
 * ## Why this exists
 *
 * 10b's generated stubs turn Pylance's `reportMissingImports` error for a
 * package installed only on Viya into a `reportMissingModuleSource` warning
 * ("stub file found, source not found"). The stub is all that will ever be
 * there locally, so that warning is noise on every such import. Setting the
 * rule's severity to `"none"` in `python.analysis.diagnosticSeverityOverrides`
 * removes it. The trade-off — the same warning is also hidden for a package
 * that is genuinely only half-installed locally — is documented in
 * `docs/python-environment.md`.
 *
 * ## Never overruling a choice someone already made
 *
 * The same rule `stubPathSetting.ts` applies to `stubPath`: if the rule is
 * already given a severity at *any* scope that applies here — user,
 * workspace or workspace folder — that value stands, whatever it is. That is
 * also how a user keeps the warning: set the rule to `"warning"` themselves
 * and this never touches it.
 *
 * Unlike `stubPath`, `diagnosticSeverityOverrides` is an object, and VS Code
 * merges object settings across scopes key by key, the narrower scope
 * winning on a shared key. So this writes only its one key, merged into
 * whatever the workspace scope already holds, and never needs to copy a
 * user-scope value down. A scope whose value is not a plain object (a hand
 * edit gone wrong) is left alone entirely rather than overwritten.
 */

/** The Pylance rule 10b's stubs leave behind. */
export const STUB_ONLY_RULE = "reportMissingModuleSource";

/** The severity this writes for {@link STUB_ONLY_RULE}. */
export const STUB_ONLY_SEVERITY = "none";

/** The `inspect("diagnosticSeverityOverrides")` fields that can affect this
 * workspace, as `unknown`: a settings file can hold anything. */
export interface InspectedSeverityOverrides {
  readonly globalValue: unknown;
  readonly workspaceValue: unknown;
  readonly workspaceFolderValue: unknown;
}

export type SeverityOverrideDecision =
  /** Write `workspaceValue` at workspace scope: the existing workspace
   * object with {@link STUB_ONLY_RULE} added. */
  | {
      readonly kind: "write";
      readonly workspaceValue: Readonly<Record<string, unknown>>;
    }
  /** The rule already has a severity at some scope. Leave it. */
  | { readonly kind: "already-set"; readonly currentValue: unknown }
  /** Some scope holds a value that is not an object. Leave everything;
   * `scope` names it for the log line. */
  | { readonly kind: "unreadable"; readonly scope: SettingScope };

/** The settings scope, as the log line names it. */
export type SettingScope = "workspace folder" | "workspace" | "user";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function decideSeverityOverride(
  current: InspectedSeverityOverrides,
): SeverityOverrideDecision {
  // Narrowest scope first, matching VS Code's own precedence, so the value
  // reported is the one that actually applies.
  const scopes: readonly (readonly [SettingScope, unknown])[] = [
    ["workspace folder", current.workspaceFolderValue],
    ["workspace", current.workspaceValue],
    ["user", current.globalValue],
  ];
  for (const [scope, value] of scopes) {
    if (value === undefined) continue;
    if (!isPlainObject(value)) return { kind: "unreadable", scope };
    if (Object.hasOwn(value, STUB_ONLY_RULE)) {
      return { kind: "already-set", currentValue: value[STUB_ONLY_RULE] };
    }
  }
  const existing = isPlainObject(current.workspaceValue)
    ? current.workspaceValue
    : {};
  return {
    kind: "write",
    workspaceValue: { ...existing, [STUB_ONLY_RULE]: STUB_ONLY_SEVERITY },
  };
}

/** The two settings calls {@link applySeverityOverride} makes, so it can run
 * without `vscode`. `pylanceStubSync.ts` builds one from a
 * `WorkspaceConfiguration`; the unit tests build fakes. */
export interface SeverityOverridePort {
  /** `inspect("diagnosticSeverityOverrides")`'s three scope values, or
   * `undefined` when VS Code returns no inspection at all. */
  inspect(): InspectedSeverityOverrides | undefined;
  /** Writes the whole object at workspace scope. */
  update(workspaceValue: Readonly<Record<string, unknown>>): PromiseLike<void>;
}

/** Something the caller should log: the override write threw, or a scope's
 * value was not an object so nothing was written. */
export type SeverityOverrideProblem =
  | { readonly kind: "failed"; readonly detail: string }
  | { readonly kind: "unreadable"; readonly scope: SettingScope };

export type SeverityOverrideOutcome =
  | { readonly kind: "written" }
  | { readonly kind: "already-set" }
  | SeverityOverrideProblem;

/** Reads, decides and writes. Never throws: an error from either call comes
 * back as `"failed"` with its message. */
export async function applySeverityOverride(
  port: SeverityOverridePort,
): Promise<SeverityOverrideOutcome> {
  try {
    const decision = decideSeverityOverride(
      port.inspect() ?? {
        globalValue: undefined,
        workspaceValue: undefined,
        workspaceFolderValue: undefined,
      },
    );
    if (decision.kind === "already-set") return { kind: "already-set" };
    if (decision.kind === "unreadable") {
      return { kind: "unreadable", scope: decision.scope };
    }
    await port.update(decision.workspaceValue);
    return { kind: "written" };
  } catch (error) {
    return {
      kind: "failed",
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}
