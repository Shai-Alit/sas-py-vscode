// Copyright © 2026, Sean Ford and the Python on Viya contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * VitePress configuration for the documentation site.
 *
 * Written as `.mjs` rather than the more usual `.mts` so it lands in the
 * existing `**\/*.mjs` ESLint block alongside the other tooling scripts. A
 * `.mts` file would need type information, which would mean a third tsconfig
 * for the sake of one file, and an unlinted config is how a config quietly
 * rots.
 *
 * The build is a CI gate, not just a preview: VitePress fails on dead internal
 * links by default, and `ignoreDeadLinks` is deliberately left off. That is the
 * whole reason this generator was chosen over the alternatives — the link check
 * rides along with a build we want anyway rather than arriving as a second tool
 * that has to be taught the same conventions.
 *
 * The build runs in CI as a link-check gate; nothing deploys the output.
 * A hosted site was in 5c's original scope but was not built, and is
 * deliberately not planned as of the Phase 5→6 boundary (2026-09-09) —
 * pre-1.0 effort goes to features. If it is revisited it is a standalone
 * task, not a phase slice: it needs a Pages deploy workflow, a `base` path
 * (project Pages serve from `/sas-py-vscode/`), an `srcExclude` for the
 * internal `phases/**` planning docs, and an ADR line for the canonical URL.
 */

import { defineConfig } from "vitepress";

export default defineConfig({
  title: "Python on Viya",
  description:
    "Write Python locally, run it on SAS Viya. Documentation for the VS Code extension.",

  // Repo-root `site/`, which .gitignore already excludes. Keeping build output
  // out of `docs/` means the source tree a contributor edits and the tree the
  // site is generated from stay the same set of files.
  outDir: "../site",

  // GitHub renders `README.md` as a directory's landing page; VitePress wants
  // `index.md`. Rewriting rather than renaming keeps both readers happy — the
  // docs stay browsable on GitHub, which is where most people will meet them
  // before the site is deployed.
  rewrites: {
    "README.md": "index.md",
    "adr/README.md": "adr/index.md",
    "architecture/README.md": "architecture/index.md",
    "dev/README.md": "dev/index.md",
  },

  themeConfig: {
    nav: [
      { text: "Guide", link: "/getting-started" },
      { text: "Reference", link: "/reference/settings" },
      { text: "Contributing", link: "/dev/" },
      {
        text: "GitHub",
        link: "https://github.com/Shai-Alit/sas-py-vscode",
      },
    ],

    sidebar: [
      {
        // User-facing pages come first and stay first. A reader who arrives
        // looking for "how do I connect" should not have to scroll past the
        // contributor documentation to find out.
        text: "Using the extension",
        collapsed: false,
        items: [
          { text: "Getting started", link: "/getting-started" },
          { text: "FAQ", link: "/faq" },
          { text: "Connection profiles", link: "/connection-profiles" },
          { text: "Signing in", link: "/signing-in" },
          { text: "Connecting to Viya", link: "/connecting" },
          { text: "Running Python", link: "/running-python" },
          { text: "Browsing SAS Content", link: "/browsing-sas-content" },
          { text: "Browsing the SAS server", link: "/browsing-sas-server" },
          { text: "Browsing SAS libraries", link: "/browsing-sas-libraries" },
          { text: "Browsing CAS", link: "/browsing-cas" },
          { text: "Python and SAS libraries", link: "/data-access" },
          {
            text: "Connecting to CAS from Python",
            link: "/cas-python-connection",
          },
          { text: "Notebooks", link: "/notebooks" },
          { text: "The Variables view", link: "/variables" },
          { text: "Snippets", link: "/snippets" },
          { text: "Diagnostics", link: "/diagnostics" },
          { text: "The Python environment", link: "/python-environment" },
          { text: "AI agent skill", link: "/agent-skill" },
          { text: "Troubleshooting", link: "/troubleshooting" },
        ],
      },
      {
        text: "Reference",
        collapsed: false,
        items: [
          { text: "Settings", link: "/reference/settings" },
          { text: "Commands", link: "/reference/commands" },
        ],
      },
      {
        text: "Contributing",
        collapsed: false,
        items: [
          { text: "Overview", link: "/dev/" },
          { text: "Building and debugging", link: "/dev/building" },
          { text: "Testing", link: "/dev/testing" },
          { text: "The live test tier", link: "/dev/live-testing" },
          { text: "Manual test pass", link: "/dev/manual-tests/setup" },
          { text: "Continuous integration", link: "/dev/ci" },
        ],
      },
      {
        text: "Architecture",
        collapsed: false,
        items: [
          { text: "Overview", link: "/architecture/" },
          {
            text: "Execution backends",
            link: "/architecture/execution-backends",
          },
          { text: "The dialect layer", link: "/architecture/dialects" },
          {
            text: "Capability probing",
            link: "/architecture/capability-probing",
          },
          { text: "API contracts", link: "/architecture/contracts" },
          { text: "Decision records", link: "/adr/" },
        ],
      },
    ],

    socialLinks: [
      { icon: "github", link: "https://github.com/Shai-Alit/sas-py-vscode" },
    ],

    editLink: {
      pattern:
        "https://github.com/Shai-Alit/sas-py-vscode/edit/main/docs/:path",
      text: "Edit this page on GitHub",
    },

    footer: {
      message: "Released under the Apache-2.0 licence.",
      copyright:
        "Copyright © 2026 Sean Ford and the Python on Viya contributors",
    },
  },
});
