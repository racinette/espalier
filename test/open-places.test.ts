// What each layer represents, and where the shape a base gives a project is
// open, in the guide at the espalier's root. docs/APPROVAL.MD "The rules map",
// docs/CONFIG.MD "`description`".

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
const CONFIG = "ignoreFiles: []\nskip: [AGENTS.MD]\n";
const NOTE = 'export const description = "x";\n';
const ASKS = "export const needsApproval = { rules: true };\n";
const OPEN = "export const needsApproval = { rules: false };\n";
const GUIDE = "espalier/AGENTS.MD";

interface Project {
  run(...args: string[]): { status: number | null; output: string };
  write(files: Record<string, string>): void;
  /** Builds, and returns the section between the markers. */
  section(): string;
  /** The tree in it. */
  tree(): string[];
}

function project(files: Record<string, string>, body: (at: Project) => void): void {
  const top = mkdtempSync(path.join(os.tmpdir(), "espalier-open-places-"));
  const root = path.join(top, "app");
  const at: Project = {
    run(...args) {
      const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: "utf8" });
      return { status: result.status, output: result.stdout + result.stderr };
    },
    write(entries) {
      for (const [file, text] of Object.entries(entries)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), text);
      }
    },
    section() {
      const built = at.run("build");
      assert.equal(built.status, 0, built.output);
      return /<!-- espalier rules map: .*?-->\n\n(.*?)\n\n<!-- end of the rules map -->/s.exec(readFileSync(path.join(root, GUIDE), "utf8"))![1]!;
    },
    tree: () => (/```text\n(.*?)\n```/s.exec(at.section())?.[1] ?? "").split("\n"),
  };
  try {
    mkdirSync(root);
    at.write(files);
    body(at);
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
}

/** Rule modules under one espalier root, each saying the least a module can. */
const rules = (root: string, ...modules: string[]): Record<string, string> =>
  Object.fromEntries(modules.map((module) => [`${root}/${module}`, NOTE]));

const BASE = {
  "espalier.config.yaml": `extends: ../base\n${CONFIG}`,
  "espalier/ESPALIER.mjs": NOTE,
  "../base/espalier.config.yaml": CONFIG,
};

const FEATURES = [
  "package.json.mjs", "src/main.ts.mjs", "src/[...path]/pure.ts.mjs",
  "src/features/[feature]/types.ts.mjs", "src/features/[feature]/{feature}.ts.mjs", "src/features/[feature]/logic/[module].ts.mjs",
  "src/features/[feature]/ui/[component].tsx.mjs", "src/features/[feature]/ui/[component].anchors.ts.mjs", "src/features/[feature]/ui/index.ts.mjs",
  "src/shared/[module].ts.mjs", "src/shared/clock.ts.mjs",
  "tests/browser/[name].spec.ts.mjs",
  "tests/unit/features/[feature]/logic/[module].test.ts.mjs", "tests/unit/features/[feature]/types.test.ts.mjs", "tests/unit/shared/[module].test.ts.mjs",
];

test("under a base the tree lists the patterns a person names, and what leads to them", () => {
  project({ ...BASE, ...rules("../base/espalier", ...FEATURES), "package.json": "", "src/main.ts": "", "src/shared/clock.ts": "" }, (at) => {
    assert.deepEqual(at.tree(), [
      "espalier/",
      "├─ src/",
      "│  ├─ features/[feature]/",
      "│  │  ├─ logic/[module].ts.mjs",
      "│  │  └─ ui/[component].{anchors.ts,tsx}.mjs",
      "│  └─ shared/[module].ts.mjs",
      "└─ tests/",
      "   ├─ browser/[name].spec.ts.mjs",
      "   └─ unit/ (mirrors src/)",
    ]);
    const section = at.section().replace(/\s+/g, " ");
    assert.match(section, /Where a directory mirrors another, its places have the names they have there/);
    assert.match(section, /`espalier explain \.` prints the full layout/);
    assert.match(section, /No rule this project wrote needs approval\./);
    for (const query of [["explain", "."], ["explain", "src/", "--concise"]]) assert.equal(at.run(...query).status, 0);
  });
});

test("adding files, members and restated rules leaves the guide byte-identical", () => {
  project({ ...BASE, ...rules("../base/espalier", ...FEATURES), "package.json": "", "src/main.ts": "", "src/shared/clock.ts": "", "espalier/ESPALIER.mjs": ASKS }, (at) => {
    const before = at.section();
    at.write({
      ...rules("espalier", "src/features/billing/ESPALIER.mjs", "src/features/billing/logic/total.ts.mjs", "src/features/orders/ui/[component].tsx.mjs", "src/shared/money.ts.mjs", "tests/unit/features/billing/logic/[module].test.ts.mjs"),
      ...Object.fromEntries(["billing", "orders"].flatMap((name) => [`src/features/${name}/types.ts`, `src/features/${name}/${name}.ts`, `src/features/${name}/ui/index.ts`, `tests/unit/features/${name}/types.test.ts`].map((file) => [file, ""]))),
      "src/features/billing/logic/total.ts": "", "src/features/billing/logic/tax.ts": "", "src/shared/money.ts": "",
    });
    assert.equal(at.section(), before);
    assert.equal(at.run("build", "--check").status, 0);
    assert.equal(at.run("lint").status, 0);
  });
});

test("a member or a group a base declares, and a rule it restates for one, are no places of their own", () => {
  project({
    ...BASE,
    ...rules("../base/espalier", "features/[feature]/ui/[component].tsx.mjs", "features/billing/ui/[component].tsx.mjs", "features/billing/reports/[report].ts.mjs"),
    "../base/espalier/db/[n=00][ord=00]_[name=a+].sql.mjs": 'export const groups = { set: { by: ["n", "name"], guidance: "One table." } };\n',
    "../base/espalier/db/01[ord]_users.sql.mjs": 'export const instanceOf = "[n=00][ord=00]_[name=a+].sql.mjs";\nexport const optional = true;\n',
    ...rules("../base/espalier", "routes/[segment]+/page.ts.mjs"),
    "../base/espalier/routes/a/ESPALIER.mjs": 'export const instanceOf = "[segment]+";\nexport const optional = true;\n',
  }, (at) => {
    assert.deepEqual(at.tree(), [
      "espalier/",
      "├─ db/[n=00][ord=00]_[name=a+].sql.mjs",
      "├─ features/",
      "│  ├─ [feature]/ui/[component].tsx.mjs",
      "│  └─ billing/reports/[report].ts.mjs",
      "└─ routes/[segment]+/",
    ]);
  });
});

test("the marks of the project stand in the same tree, and say that adding a member is free", () => {
  project({
    ...BASE, ...rules("../base/espalier", ...FEATURES), "package.json": "", "src/main.ts": "", "src/shared/clock.ts": "",
    "espalier/ESPALIER.mjs": ASKS, "espalier/src/features/ESPALIER.mjs": OPEN, "espalier/src/features/[feature]/ESPALIER.mjs": ASKS,
    "espalier/tests/unit/shared/ESPALIER.mjs": OPEN,
    "espalier/src/features/[feature]/ui/[component].tsx.mjs": OPEN,
  }, (at) => {
    assert.deepEqual(at.tree().map((row) => row.replace(/ {2,}(?=\S*$)/, " ")), [
      "espalier/ 🔒",
      "├─ src/",
      "│  ├─ features/ 🔓",
      "│  │  └─ [feature]/ 🔒",
      "│  │     ├─ logic/[module].ts.mjs",
      "│  │     └─ ui/",
      "│  │        ├─ [component].anchors.ts.mjs",
      "│  │        └─ [component].tsx.mjs 🔓",
      "│  └─ shared/[module].ts.mjs",
      "└─ tests/",
      "   ├─ browser/[name].spec.ts.mjs",
      "   └─ unit/ (mirrors src/)",
      "      └─ shared/ 🔓",
    ]);
    const section = at.section().replace(/\s+/g, " ");
    assert.match(section, /Adding a member, with its first note, is free everywhere in the tree\./);
    assert.doesNotMatch(section, /new file under/);
    at.write({ "espalier/tests/browser/ESPALIER.mjs": "export const needsApproval = { files: true };\n" });
    assert.match(at.section().replace(/\s+/g, " "), /A new file under `tests\/browser\/` needs approval, since the files there do\./);
  });
});

test("a base with no pattern has no place to add a member, and no tree", () => {
  project({ ...BASE, ...rules("../base/espalier", "a.ts.mjs"), "a.ts": "" }, (at) => {
    const section = at.section();
    assert.doesNotMatch(section, /```/);
    assert.match(section.replace(/\s+/g, " "), /They name every path, so there is no place to add a member\./);
  });
});

test("one place in common is a coincidence, and between equals the first directory is listed", () => {
  project({ ...BASE, ...rules("../base/espalier", "docs/[name].md.mjs", "lib/[name].ts.mjs", "a/x/[p].ts.mjs", "a/y/[q].ts.mjs", "b/x/[p].test.ts.mjs", "b/y/[q].test.ts.mjs") }, (at) => {
    assert.deepEqual(at.tree(), [
      "espalier/",
      "├─ a/",
      "│  ├─ x/[p].ts.mjs",
      "│  └─ y/[q].ts.mjs",
      "├─ b/ (mirrors a/)",
      "├─ docs/[name].md.mjs",
      "└─ lib/[name].ts.mjs",
    ]);
  });
});

test("the guide shows what every layer represents, the base first, and each says whose words they are", () => {
  const layers = {
    "espalier.config.yaml": `name: shop\ndescription: Sells tickets.\nextends: ../http\n${CONFIG}`,
    "espalier/ESPALIER.mjs": NOTE,
    "../http/espalier.config.yaml": "extends: ../base\ndescription: Adds routes.\n",
    "../http/espalier/routes/[route].ts.mjs": NOTE,
    "../base/espalier.config.yaml": `name: service\ndescription: |\n  A service in layers.\n\n  - Features decide.\n${CONFIG}`,
    "../base/espalier/features/[feature].ts.mjs": NOTE,
  };
  project(layers, (at) => {
    assert.ok(at.section().startsWith([
      "## What this espalier represents",
      "The base, `service`:",
      "> A service in layers.\n>\n> - Features decide.",
      "Added by `../http`:",
      "> Adds routes.",
      "This project, `shop`:",
      "> Sells tickets.",
      "## What may be added here, and which rules may change",
    ].join("\n\n")), at.section());
    // Never inherited as a value: without its own, the project has none.
    at.write({ "espalier.config.yaml": `extends: ../http\n${CONFIG}` });
    assert.doesNotMatch(at.section(), /This project[,:]/);
    assert.match(at.section(), /Adds routes\./);
  });
});

test("a project without a base shows its own description above the map it had, and none shows nothing", () => {
  const files = { "espalier/src/[module].ts.mjs": ASKS };
  project({ "espalier.config.yaml": CONFIG, ...files }, (at) => {
    const map = at.section();
    assert.ok(map.startsWith("## Which rules may change\n\n```text\nespalier/\n└─ src/"), map);
    at.write({ "espalier.config.yaml": `description: A small library.\n${CONFIG}` });
    assert.equal(at.section(), `## What this espalier represents\n\n> A small library.\n\n${map}`);
    assert.equal(at.run("migrate", "--dry-run").status, 0);
  });
});

test("a description that is no text, or empty, is refused, and a base's too", () => {
  for (const wrong of ["[a]", "3", "''", "'  '", ""]) {
    project({ "espalier.config.yaml": `description: ${wrong}\n${CONFIG}`, "espalier/a.ts.mjs": NOTE }, (at) => {
      const refused = at.run("build", "--format", "jsonl");
      assert.equal(refused.status, 2, wrong);
      assert.match(refused.output, /"code":"config_invalid_value".*description must be a/);
    });
  }
  project({ ...BASE, "../base/espalier.config.yaml": `description: 3\n${CONFIG}`, "../base/espalier/a.ts.mjs": NOTE }, (at) => {
    assert.match(at.run("build").output, /config_invalid_value/);
  });
});
