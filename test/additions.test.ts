// What may be added without approval where rules or files need it, judged by
// `lint --base`. docs/APPROVAL.MD "Rules".

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { check } from "../src/api.js";
import { approvalSource, type ApprovalStatement } from "../src/approval.js";

type Files = Record<string, string | null>;

const NOTE = 'export const description = "x";\n';
const says = (statement: ApprovalStatement, rest = ""): string => `export const needsApproval = ${approvalSource(statement)};\n${rest}`;
const NULL = "export const instanceOf = null;\n";

function git(root: string, ...args: string[]): void {
  const result = spawnSync("git", ["-C", root, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

/** What `lint --base` reports for each change to one espalier, with its message; modules are named inside `espalier/`. */
async function changes(base: Files, cases: Record<string, [change: Files, expected: Record<string, RegExp>]>): Promise<void> {
  for (const [what, [change, expected]] of Object.entries(cases)) {
    const root = mkdtempSync(path.join(os.tmpdir(), "espalier-additions-"));
    try {
      const write = (files: Files): void => {
        for (const [name, text] of Object.entries(files)) {
          const file = path.join(root, name.endsWith(".mjs") ? `espalier/${name}` : name);
          if (text === null) { rmSync(file, { recursive: true }); continue; }
          mkdirSync(path.dirname(file), { recursive: true });
          writeFileSync(file, text);
        }
      };
      write({ "espalier.config.yaml": "ignoreFiles: []\nskip: []\n", ".espalierignore": ".git\n", ...base });
      git(root, "init", "-q");
      git(root, "add", "-A");
      git(root, "commit", "-qm", "base");
      write(change);
      const found = (await check({ cwd: root, jobs: 1, base: "HEAD" })).filter((issue) => issue.metadata?.["base"] !== undefined);
      assert.deepEqual(found.map((issue) => issue.path.replace(/^espalier\//, "")).sort(), Object.keys(expected).sort(), `${what}: ${found.map((issue) => issue.message).join("; ")}`);
      for (const issue of found) assert.match(`${issue.code}: ${issue.message}`, expected[issue.path.replace(/^espalier\//, "")]!, what);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
}

const TREE: Files = {
  "ESPALIER.mjs": says({ rules: true }),
  "src/[name].ts.mjs": NOTE,
  "src/features/[feature]/ESPALIER.mjs": NOTE,
  "src/features/[feature]/index.ts.mjs": NOTE,
  "src/features/[feature]/parts/[part].ts.mjs": NOTE,
  "src/features/billing/ESPALIER.mjs": NOTE,
  "db/[number=00]_[name].sql.mjs": `${NOTE}export const groups = { step: { by: ["number"] } };\n`,
  "app/[segment]+/page.tsx.mjs": NOTE,
  "lib/only.ts.mjs": `${NOTE}export const optional = true;\n`,
  "src/features/billing/index.ts": "",
};

test("where rules need approval, what leaves every rule holding is added freely", async () => {
  await changes(TREE, {
    "a member, by a directory module": [{ "src/features/pay/ESPALIER.mjs": NOTE, "src/features/pay/index.ts": "" }, {}],
    "a member, by a rule its contract has": [{ "src/features/pay/index.ts.mjs": "export const lint = () => {};\n", "src/features/pay/index.ts": "" }, {}],
    "a member of a pattern, with and without instanceOf": [{ "src/a.ts.mjs": NOTE, "src/b.ts.mjs": 'export const instanceOf = "[name].ts.mjs";\n', "src/a.ts": "", "src/b.ts": "" }, {}],
    "a contract's pattern restated in one instance": [{ "src/features/billing/parts/[part].ts.mjs": NOTE }, {}],
    "a contract's directory described in one instance": [{ "src/features/billing/parts/ESPALIER.mjs": NOTE }, {}],
    "a group declaration": [{ "db/01_[name].sql.mjs": 'export const instanceOf = "[number=00]_[name].sql.mjs";\n', "db/01_a.sql": "" }, {}],
    "a declaration at depth, and a named level on the way": [{ "app/a/ESPALIER.mjs": NOTE, "app/a/b/ESPALIER.mjs": 'export const instanceOf = "[segment]+";\n', "app/a/b/page.tsx": "" }, {}],
    "a declared directory's first module": [{ "lib/ESPALIER.mjs": NOTE, "src/features/ESPALIER.mjs": NOTE }, {}],
    "settings that ask for more": [{ "lib/ESPALIER.mjs": says({ rules: true, files: true }), "src/a.ts.mjs": says({ rules: true, files: true }), "src/a.ts": "" }, {}],
    "a setting equal to the one it follows": [{ "src/a.ts.mjs": says({ rules: true }), "src/a.ts": "" }, {}],
  });
});

test("everything else added there asks for approval, and says why", async () => {
  await changes(TREE, {
    "a new pattern": [{ "src/[name].css.mjs": NOTE }, { "src/[name].css.mjs": /^rule_added: .*added where rules need approval by ESPALIER\.mjs, and it is a new pattern/ }],
    "a pattern inside an instance": [{ "src/features/billing/[any].md.mjs": NOTE }, { "src/features/billing/[any].md.mjs": /it is a new pattern/ }],
    "a narrower pattern": [{ "src/[name@Pascal].ts.mjs": NOTE }, { "src/[name@Pascal].ts.mjs": /it is a pattern that shares names with \[name\]\.ts/ }],
    "a pattern of directories": [{ "src/[area]/x.ts.mjs": NOTE }, { "src/[area]/x.ts.mjs": /it is a new pattern/ }],
    "a constraint": [{ "src/[...path]/quiet.ts.mjs": "export const lint = () => {};\n" }, { "src/[...path]/quiet.ts.mjs": /it is a new constraint/ }],
    "a name nothing admits": [{ "src/notes.md.mjs": `${NOTE}export const optional = true;\n` }, { "src/notes.md.mjs": /no contract admits this name/ }],
    "a directory nothing admits": [{ "tools/ESPALIER.mjs": NOTE }, { "tools/ESPALIER.mjs": /no contract admits tools\// }],
    "a rule that is an exception": [{ "src/a.ts.mjs": NULL, "src/a.ts": "" }, { "src/a.ts.mjs": /it makes src\/a\.ts an exception to the pattern that admits it/ }],
    "a directory that is an exception": [{ "src/features/odd/ESPALIER.mjs": NULL, "src/features/odd/x.ts.mjs": NOTE, "src/features/odd/x.ts": "" }, {
      "src/features/odd/ESPALIER.mjs": /it makes src\/features\/odd\/ an exception/, "src/features/odd/x.ts.mjs": /it makes src\/features\/odd\/ an exception/,
    }],
    "an exception beneath a recursive contract": [{ "app/api/ESPALIER.mjs": NULL, "app/api/route.ts.mjs": NOTE, "app/api/route.ts": "" }, {
      "app/api/ESPALIER.mjs": /it makes app\/api\/ an exception/, "app/api/route.ts.mjs": /it makes app\/api\/ an exception/,
    }],
    "a setting that asks for nothing": [{ "src/a.ts.mjs": says({ rules: false }), "src/a.ts": "", "src/features/ESPALIER.mjs": says({ rules: false }) }, {
      "src/a.ts.mjs": /^approval_removed: src\/a\.ts\.mjs says `rules: false`, where ESPALIER\.mjs asks approval for the rules$/, "src/features/ESPALIER.mjs": /^approval_removed/,
    }],
  });
});

test("a note taken away, replaced or renamed is a change to a rule that needs approval, whatever is added beside it", async () => {
  const removed = /^rule_changed: .*is removed, and it needs approval/;
  await changes(TREE, {
    "removed": [{ "src/features/billing/ESPALIER.mjs": null }, { "src/features/billing/ESPALIER.mjs": removed }],
    "replaced by a rule of the same member": [{ "src/features/billing/ESPALIER.mjs": null, "src/features/billing/index.ts.mjs": NOTE }, { "src/features/billing/ESPALIER.mjs": removed }],
    "renamed with its member": [{
      "src/features/billing/ESPALIER.mjs": null, "src/features/pay/ESPALIER.mjs": NOTE, "src/features/billing/index.ts": null, "src/features/pay/index.ts": "",
    }, { "src/features/billing/ESPALIER.mjs": removed }],
    "a contract renamed": [{ "src/[name].ts.mjs": null, "src/[file].ts.mjs": NOTE }, { "src/[name].ts.mjs": removed }],
    "a described member turned into an exception": [{ "src/features/billing/ESPALIER.mjs": `${NOTE}${NULL}`, "src/features/billing/index.ts.mjs": NOTE }, {
      "src/features/billing/ESPALIER.mjs": /changed, and it needs approval by ESPALIER\.mjs/, "src/features/billing/index.ts.mjs": /it makes src\/features\/billing\/ an exception/,
    }],
  });
});

test("a contract that needs approval in a directory that does not: its rule asks, a member's note is free, and leaving it asks", async () => {
  const tree: Files = {
    "src/ESPALIER.mjs": says({ rules: false }),
    "src/[name].ts.mjs": says({ rules: true }),
    "src/features/[feature]/ESPALIER.mjs": says({ rules: true }), "src/features/[feature]/index.ts.mjs": NOTE,
    "src/features/billing/ESPALIER.mjs": NOTE, "src/features/billing/index.ts": "",
  };
  await changes(tree, {
    "the contract": [{ "src/features/[feature]/ESPALIER.mjs": says({ rules: true }, NOTE) }, { "src/features/[feature]/ESPALIER.mjs": /^rule_changed/ }],
    // Its setting covers the rules inside it.
    "a rule of the contract": [{ "src/features/[feature]/index.ts.mjs": "" }, { "src/features/[feature]/index.ts.mjs": /^rule_changed/ }],
    "a rule added to the contract": [{ "src/features/[feature]/notes.md.mjs": "export const optional = true;\n" }, { "src/features/[feature]/notes.md.mjs": /^rule_added/ }],
    "a member's note, edited": [{ "src/features/billing/ESPALIER.mjs": 'export const description = "y";\n' }, {}],
    "a member's note, removed": [{ "src/features/billing/ESPALIER.mjs": null }, {}],
    "a member that says it is free": [{ "src/a.ts.mjs": says({ rules: false }), "src/a.ts": "", "src/features/billing/ESPALIER.mjs": says({ rules: false }) }, {}],
    "a new member": [{ "src/a.ts.mjs": NOTE, "src/a.ts": "", "src/features/pay/ESPALIER.mjs": NOTE, "src/features/pay/index.ts": "" }, {}],
    "a rule of one member's own": [{ "src/features/billing/[any].md.mjs": NOTE }, {}],
    "a rule beside them": [{ "src/notes.md.mjs": NOTE, "src/notes.md": "" }, {}],
    "an exception": [{ "src/a.ts.mjs": NULL, "src/a.ts": "", "src/features/odd/ESPALIER.mjs": NULL }, {
      "src/a.ts.mjs": /an exception to the pattern that admits it, and src\/\[name\]\.ts\.mjs needs approval$/,
      "src/features/odd/ESPALIER.mjs": /src\/features\/\[feature\]\/ESPALIER\.mjs needs approval$/,
    }],
    "a member that leaves": [{ "src/features/billing/ESPALIER.mjs": NULL }, { "src/features/billing/ESPALIER.mjs": /an exception to the pattern that admits it, and src\/features\/\[feature\]\/ESPALIER\.mjs needs approval$/ }],
    "a narrower pattern": [{ "src/[name@Pascal].ts.mjs": NOTE }, { "src/[name@Pascal].ts.mjs": /shares names with \[name\]\.ts, and src\/\[name\]\.ts\.mjs needs approval$/ }],
  });
});

test("where files need approval none joins, though it was empty, and a note on one follows the rules", async () => {
  const tree: Files = {
    "gen/ESPALIER.mjs": says({ rules: true, files: true }), "gen/[name].ts.mjs": "", "gen/[part]/index.ts.mjs": "",
    "db/[number=00]_[name].sql.mjs": 'export const groups = { step: { by: ["number"] } };\n',
    "db/01_[name].sql.mjs": says({ rules: true, files: true }, 'export const instanceOf = "[number=00]_[name].sql.mjs";\nexport const optional = true;\n'),
    "features/[feature]/index.ts.mjs": "", "features/billing/ESPALIER.mjs": says({ rules: true, files: true }), "features/billing/index.ts": "1",
  };
  await changes(tree, {
    "a file": [{ "gen/a.ts": "" }, { "gen/a.ts": /^file_changed/ }],
    "a member": [{ "gen/a/index.ts": "" }, { "gen/a/index.ts": /^file_changed/ }],
    "a first note": [{ "gen/a.ts.mjs": 'export const optional = true;\n' }, {}],
    "a file in a group": [{ "db/01_a.sql": "" }, { "db/01_a.sql": /^file_changed/ }],
    "a file in another group": [{ "db/02_a.sql": "" }, {}],
    "an edit to a member that needs it": [{ "features/billing/index.ts": "2" }, { "features/billing/index.ts": /^file_changed/ }],
    "a member beside it": [{ "features/pay/index.ts": "" }, {}],
    "a setting and an edit in one change": [{ "db/ESPALIER.mjs": says({ rules: true, files: true }), "db/03_a.sql": "" }, {}],
  });
});
