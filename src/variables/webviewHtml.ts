// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * The HTML shell both Variables webviews load (14c-ii): the sidebar's and a
 * container's tab. It loads `dist/webview/variables.js`, built from
 * `src/webview/variablesEntry.tsx`.
 *
 * The Content-Security-Policy is the data viewer's (`dataViewerPanel.ts`'s
 * `buildHtml`, ADR-0028), for the same reasons: one nonce'd script, inline
 * styles only because ag-grid positions rows with them, and the theme's
 * icon font as a `data:` URI. Every cell is text the extension renders, never
 * markup from the user's Python.
 */

import * as vscode from "vscode";

/** The parts of a `vscode.Webview` the shell needs. */
export interface VariablesWebviewPort {
  readonly cspSource: string;
  asWebviewUri(localResource: vscode.Uri): vscode.Uri;
}

/** Where the webview sits, which sets its background. */
export type VariablesWebviewPlace = "sidebar" | "editor";

export function variablesHtml(
  webview: VariablesWebviewPort,
  extensionUri: vscode.Uri,
  place: VariablesWebviewPlace,
): string {
  const scriptUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, "dist", "webview", "variables.js"),
  );
  const styleUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, "dist", "webview", "variables.css"),
  );
  const nonce = crypto.randomUUID();
  const csp = [
    "default-src 'none';",
    `style-src ${webview.cspSource} 'unsafe-inline';`,
    `script-src 'nonce-${nonce}';`,
    `font-src ${webview.cspSource} data:;`,
  ].join(" ");
  // Validated as `dataViewerPanel.ts` does before it lands in an attribute.
  const lang = /^[a-z]{2,3}(-[a-z0-9]+)*$/i.test(vscode.env.language)
    ? vscode.env.language
    : "en";
  const background =
    place === "sidebar"
      ? "var(--vscode-sideBar-background)"
      : "var(--vscode-editor-background)";

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<link rel="stylesheet" href="${styleUri.toString()}">
<style>
  html, body, #root { height: 100%; margin: 0; }
  body {
    font-family: var(--vscode-font-family);
    font-size: var(--vscode-font-size);
    color: var(--vscode-foreground);
    background-color: ${background};
  }
  .ag-theme-alpine {
    --ag-background-color: ${background};
    --ag-foreground-color: var(--vscode-foreground);
    --ag-header-background-color: ${background};
    --ag-header-foreground-color: var(--vscode-foreground);
    --ag-odd-row-background-color: ${background};
    --ag-row-hover-color: var(--vscode-list-hoverBackground);
    --ag-selected-row-background-color: var(--vscode-list-activeSelectionBackground);
    --ag-border-color: var(--vscode-panel-border, transparent);
    --ag-font-family: var(--vscode-font-family);
    --ag-font-size: var(--vscode-font-size);
  }
  .python-on-viya-variables-note {
    padding: 4px 8px;
    color: var(--vscode-descriptionForeground);
  }
  .python-on-viya-variables-problem {
    background-color: var(--vscode-inputValidation-errorBackground);
    border: 1px solid var(--vscode-inputValidation-errorBorder);
    color: var(--vscode-inputValidation-errorForeground, var(--vscode-foreground));
    padding: 2px 6px;
  }
  .python-on-viya-variables-trail {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 4px 8px;
  }
  .python-on-viya-variables-trail button,
  .python-on-viya-variables-refresh {
    background: none;
    border: none;
    padding: 0;
    color: var(--vscode-textLink-foreground);
    cursor: pointer;
    font: inherit;
  }
  .python-on-viya-variables-trail button:focus-visible,
  .python-on-viya-variables-refresh:focus-visible {
    outline: 1px solid var(--vscode-focusBorder);
  }
  .python-on-viya-variables-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
    padding: 4px 8px;
  }
  .python-on-viya-variables-toolbar input[type="search"] {
    flex: 1 1 12em;
    min-width: 8em;
    background-color: var(--vscode-input-background);
    color: var(--vscode-input-foreground);
    border: 1px solid var(--vscode-input-border, transparent);
    padding: 2px 4px;
    font: inherit;
  }
  .python-on-viya-variables-toolbar input[type="search"]:focus {
    outline: 1px solid var(--vscode-focusBorder);
  }
  .python-on-viya-variables-toolbar label {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .python-on-viya-variables-count {
    color: var(--vscode-descriptionForeground);
  }
  .python-on-viya-variables-opens {
    text-decoration: underline dotted;
  }
</style>
</head>
<body>
<div id="root"></div>
<script nonce="${nonce}" src="${scriptUri.toString()}"></script>
</body>
</html>`;
}
