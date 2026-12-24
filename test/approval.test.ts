// Rules and files that need approval, checked against a base revision. docs/APPROVAL.MD
// "Checking against a base revision". A fixture is one tree, and this check
// needs a history: each case commits a base and changes the working tree.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { check } from "../src/api.js";

const RULE = 'export const description = "x"; export const guidance = "";\n';

const CHECKS = ["rule_changed", "rule_added", "config_changed", "untraceable_import", "file_changed", "approval_removed"];

/** Runs git in a scratch repository, failing loudly. */
function git(root: string, ...args: string[]): void {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

/**
 * A repository committed as the base, then changed in the working tree, and
 * the approval issues `lint --base HEAD` reports for the change.
 */
async function compare(
  base: Record<string, string>,
  change: (put: (name: string, contents: string) => void, remove: (name: string) => void) => void,
  config = `root: espalier\nignoreFiles: []\nskip: []\n`,
  describe = (issue: { code: string; path: string; message: string }): string => `${issue.code} ${issue.path}`,
): Promise<string[]> {
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-approval-"));
  try {
    const put = (name: string, contents: string) => {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), contents);
    };
    put("espalier.config.yaml", config);
    put(".espalierignore", `.git\n${base[".espalierignore"] ?? ""}`);
    for (const [name, contents] of Object.entries(base)) if (name !== ".espalierignore") put(name, contents);
    git(root, "init", "-q");
    git(root, "add", "-A");
    git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base");
    change(put, (name) => rmSync(path.join(root, name), { recursive: true }));
    const issues = await check({ cwd: root, jobs: 1, base: "HEAD" });
    return issues.filter((issue) => CHECKS.includes(issue.code)).map(describe).sort();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const CLIENTS = {
  "espalier/clients/[provider].ts.mjs": `${RULE}export const abstract = true; export const needsApproval = { rules: true };\n`,
  "espalier/clients/stripe.ts.mjs": 'export const instanceOf = "[provider].ts.mjs"; export const description = "stripe"; export const guidance = "Intents.";\n',
  "clients/stripe.ts": "",
};

test("a contract asks about its own rule, and leaves its members' notes free", async () => {
  const note = (guidance: string) => `export const description = "stripe"; export const guidance = "${guidance}";\n`;
  assert.deepEqual(await compare(CLIENTS, (put) => {
    put("espalier/clients/stripe.ts.mjs", note("Intents only."));
    put("espalier/clients/adyen.ts.mjs", note("Sessions."));
    put("clients/adyen.ts", "");
  }), []);
  assert.deepEqual(await compare(CLIENTS, (put) => {
    put("espalier/clients/[provider].ts.mjs", `${RULE}export const abstract = true; export const needsApproval = { rules: true }; // edited\n`);
  }), ["rule_changed espalier/clients/[provider].ts.mjs"]);
  // The directory's setting covers the note that is there.
  assert.deepEqual(await compare({ ...CLIENTS, "espalier/clients/ESPALIER.mjs": 'export const needsApproval = { rules: true };\n' }, (put) => {
    put("espalier/clients/stripe.ts.mjs", note("Intents only."));
  }), ["rule_changed espalier/clients/stripe.ts.mjs"]);
});

const CORE = {
  "espalier/src/core/ESPALIER.mjs": 'export const needsApproval = { rules: true };\n',
  "espalier/src/core/http.ts.mjs": 'import { helper } from "../../../lib/helper.mjs";\nexport const description = "http"; export const guidance = helper;\n',
  "espalier/src/core/plugins/ESPALIER.mjs": 'export const needsApproval = { rules: false };\n',
  "lib/helper.mjs": 'export const helper = "Retry nothing.";\n',
  ".espalierignore": "lib/\n",
  "src/core/http.ts": "",
};

test("a directory's setting covers its modules and their imports, and a subtree set free stays free", async () => {
  assert.deepEqual(await compare(CORE, (put) => {
    put("espalier/src/core/plugins/slack.ts.mjs", RULE);
    put("src/core/plugins/slack.ts", "");
  }), []);
  assert.deepEqual(await compare(CORE, (put) => {
    put("lib/helper.mjs", 'export const helper = "Retry twice.";\n');
    put("espalier/src/core/retry.ts.mjs", RULE);
    put("src/core/retry.ts", "");
  }), ["rule_added espalier/src/core/retry.ts.mjs", "rule_changed lib/helper.mjs"]);
});

test("a changed file that several rules import is reported once, on the file, naming them", async () => {
  const twice = {
    ...CORE,
    "espalier/src/core/client.ts.mjs": 'import { helper } from "../../../lib/helper.mjs";\nexport const description = "client"; export const guidance = helper;\n',
    "src/core/client.ts": "",
  };
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-approval-"));
  try {
    const put = (name: string, contents: string): void => {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), contents);
    };
    put("espalier.config.yaml", "root: espalier\nignoreFiles: []\nskip: []\n");
    put(".espalierignore", "lib/\n.git\n");
    for (const [name, contents] of Object.entries(twice)) if (name !== ".espalierignore") put(name, contents);
    git(root, "init", "-q");
    git(root, "add", "-A");
    git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base");
    put("lib/helper.mjs", 'export const helper = "Retry twice.";\n');
    const issues = (await check({ cwd: root, jobs: 1, base: "HEAD" })).filter((issue) => issue.code === "rule_changed");
    assert.equal(issues.length, 1);
    assert.equal(issues[0]!.path, "lib/helper.mjs");
    assert.deepEqual(issues[0]!.metadata, {
      via: "lib/helper.mjs",
      modules: ["src/core/client.ts.mjs", "src/core/http.ts.mjs"],
      decidedBy: ["src/core/ESPALIER.mjs"],
      base: "HEAD",
    });
    assert.match(issues[0]!.message, /lib\/helper\.mjs changed, and 2 rules that need approval import it: src\/core\/client\.ts\.mjs, src\/core\/http\.ts\.mjs/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("asking for approval is free, and no longer asking for it is a change to the rule", async () => {
  assert.deepEqual(await compare(CORE, (put) => {
    put("espalier/src/core/plugins/ESPALIER.mjs", 'export const needsApproval = { rules: true };\n');
  }), []);
  // Taking it back is judged by the base, where the rule needed approval.
  assert.deepEqual(await compare(CORE, (put) => {
    put("espalier/src/core/ESPALIER.mjs", "");
  }), ["rule_changed espalier/src/core/ESPALIER.mjs"]);
});

test("a rule that needs approval and imports a computed path is reported, since nothing can follow it", async () => {
  assert.deepEqual(await compare(CORE, (put) => {
    put("espalier/src/core/plugins/dynamic.ts.mjs", `${RULE}export const load = (name) => import(name);\n`);
    put("src/core/plugins/dynamic.ts", "");
  }), []);
  const issues = await compare(CORE, (put) => {
    put("espalier/src/core/http.ts.mjs", 'export const description = "http"; export const guidance = ""; export const load = (name) => import(name);\n');
  });
  assert.deepEqual(issues, ["rule_changed espalier/src/core/http.ts.mjs", "untraceable_import espalier/src/core/http.ts.mjs"]);
});

test("a template with a substitution is a computed path, and one without is a literal", async () => {
  const importing = (template: string) => ({
    "espalier/main.ts.mjs": `${RULE}export const needsApproval = { rules: true }; const name = "a"; export const load = () => import(\`${template}\`);\n`,
    "tools/data-a.mjs": "export const value = 1;\n",
    ".espalierignore": "tools/\n",
    "main.ts": "",
  });
  assert.deepEqual(await compare(importing("../tools/data-${name}.mjs"), () => {}), ["untraceable_import espalier/main.ts.mjs"]);
  assert.deepEqual(await compare(importing("../tools/data-a.mjs"), (put) => {
    put("tools/data-a.mjs", "export const value = 2;\n");
  }), ["rule_changed tools/data-a.mjs"]);
});

test("import.meta imports nothing, in a rule or in a file it imports", async () => {
  const base = {
    "espalier/direct.ts.mjs": `${RULE}export const needsApproval = { rules: true }; export const here = import.meta.url;\n`,
    "espalier/indirect.ts.mjs": `import "../tools/helper.mjs"; ${RULE}export const needsApproval = { rules: true };\n`,
    "tools/helper.mjs": "export const here = import.meta.url;\n",
    ".espalierignore": "tools/\n",
    "direct.ts": "",
    "indirect.ts": "",
  };
  assert.deepEqual(await compare(base, () => {}), []);
  assert.deepEqual(await compare(base, (put) => {
    put("tools/helper.mjs", "export const here = import.meta.dirname;\n");
  }), ["rule_changed tools/helper.mjs"]);
});

test("the addons module counts as part of every rule that needs approval", async () => {
  const config = `root: espalier\nignoreFiles: []\nskip: []\naddons: tools/addons.mjs\n`;
  const base = {
    "espalier/main.ts.mjs": `${RULE}export const needsApproval = { rules: true };\n`,
    "tools/addons.mjs": "export default { prepare: () => ({}) };\n",
    ".espalierignore": "tools/\n",
    "main.ts": "",
  };
  assert.deepEqual(await compare(base, (put) => {
    put("tools/addons.mjs", "export default { prepare: () => ({ more: true }) };\n");
  }, config), ["rule_changed tools/addons.mjs"]);
});

test("in a base without an espalier nothing needs approval", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-approval-"));
  try {
    writeFileSync(path.join(root, "README"), "");
    git(root, "init", "-q");
    git(root, "add", "-A");
    git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base");
    mkdirSync(path.join(root, "espalier"));
    writeFileSync(path.join(root, "espalier.config.yaml"), `root: espalier\nignoreFiles: []\nskip: []\n`);
    writeFileSync(path.join(root, ".espalierignore"), ".git\nREADME\n");
    writeFileSync(path.join(root, "espalier/main.ts.mjs"), `${RULE}export const needsApproval = { rules: true };\n`);
    writeFileSync(path.join(root, "main.ts"), "");
    // Introducing the espalier is a decision no setting was in force to cover.
    assert.deepEqual(await check({ cwd: root, jobs: 1, base: "HEAD" }), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a base still recording a version is read, and a revision that is not there is refused", async () => {
  assert.deepEqual(await compare({ "espalier/main.ts.mjs": `${RULE}export const needsApproval = { rules: true };\n`, "main.ts": "" }, (put) => {
    put("espalier.config.yaml", `root: espalier\nignoreFiles: []\nskip: []\n`);
    put("espalier/main.ts.mjs", `${RULE}export const needsApproval = { rules: true }; // edited\n`);
  }, `pin: 0.0.1\nversion: 1\nroot: espalier\nignoreFiles: []\nskip: []\n`), ["rule_changed espalier/main.ts.mjs"]);
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-approval-"));
  try {
    mkdirSync(path.join(root, "espalier"));
    writeFileSync(path.join(root, "espalier.config.yaml"), `root: espalier\nignoreFiles: []\nskip: []\n`);
    writeFileSync(path.join(root, ".espalierignore"), ".git\n");
    git(root, "init", "-q");
    await assert.rejects(check({ cwd: root, jobs: 1, base: "no-such-branch" }), { code: "base_unreadable" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a base from before the settings is read without its removed keys, and adding one is free", async () => {
  const before = `root: espalier\nignoreFiles: []\nskip: []\nbuild:\n  guidanceMode: fixed\n  inline: false\n`;
  assert.deepEqual(await compare({ "espalier/main.ts.mjs": RULE, "main.ts": "" }, (put) => {
    put("espalier.config.yaml", `root: espalier\nignoreFiles: []\nskip: []\n`);
    put("espalier/main.ts.mjs", `${RULE}// edited\n`);
  }, before), []);
  assert.deepEqual(await compare({ "espalier/main.ts.mjs": RULE, "main.ts": "" }, (put) => {
    put("espalier.config.yaml", `root: espalier\nignoreFiles: []\nskip: []\n`);
    put("espalier/ESPALIER.mjs", 'export const needsApproval = { rules: true };\n');
  }, before), []);
});

test("a root nested in its repository compares its own files", async () => {
  const top = mkdtempSync(path.join(os.tmpdir(), "espalier-approval-"));
  const root = path.join(top, "contracts");
  try {
    const put = (name: string, contents: string) => {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), contents);
    };
    put("espalier.config.yaml", `root: espalier\nignoreFiles: []\nskip: []\n`);
    put(".espalierignore", ".git\n");
    put("espalier/held.sql.mjs", 'export const description = "x"; export const guidance = ""; export const needsApproval = { rules: true, files: true };\n');
    put("espalier/snapshot/ESPALIER.mjs", 'export const needsApproval = { rules: true, files: true };\n');
    put("espalier/snapshot/[name=a+].ts.mjs", RULE);
    put("espalier/main.ts.mjs", `${RULE}export const needsApproval = { rules: true };\n`);
    put("held.sql", "create table a;\n");
    put("snapshot/a.ts", "");
    put("main.ts", "");
    writeFileSync(path.join(top, "README"), "");
    git(top, "init", "-q");
    git(top, "add", "-A");
    git(top, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base");
    assert.deepEqual(await check({ cwd: root, jobs: 1, base: "HEAD" }), []);
    put("held.sql", "create table b;\n");
    put("snapshot/b.ts", "");
    put("espalier/main.ts.mjs", `${RULE}export const needsApproval = { rules: true }; // edited\n`);
    const issues = await check({ cwd: root, jobs: 1, base: "HEAD" });
    assert.deepEqual(issues.filter((issue) => CHECKS.includes(issue.code)).map((issue) => `${issue.code} ${issue.path}`).sort(), [
      "file_changed held.sql",
      "file_changed snapshot/b.ts",
      "rule_changed espalier/main.ts.mjs",
    ]);
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});

const MIGRATIONS = {
  "espalier/migrations/[num=0000][ord=00]_[table=a+].sql.mjs": `${RULE}export const groups = { set: { by: ["num", "table"], description: "a set", guidance: "" } };\n`,
  "espalier/migrations/0001[ord=00]_users.sql.mjs": 'export const instanceOf = "[num=0000][ord=00]_[table=a+].sql.mjs"; export const description = "users"; export const guidance = ""; export const needsApproval = { rules: true, files: true };\n',
  "migrations/000101_users.sql": "create table users;\n",
  "migrations/000201_orders.sql": "create table orders;\n",
};

test("a group keeps its files and admits none; other groups stay free", async () => {
  assert.deepEqual(await compare(MIGRATIONS, (put) => {
    put("migrations/000201_orders.sql", "create table orders (id int);\n");
    put("migrations/000202_orders.sql", "create index on orders (id);\n");
    put("migrations/000301_items.sql", "create table items;\n");
  }), []);
  assert.deepEqual(await compare(MIGRATIONS, (put) => {
    put("migrations/000101_users.sql", "create table users (id int);\n");
    put("migrations/000102_users.sql", "create index on users (id);\n");
  }), ["file_changed migrations/000101_users.sql", "file_changed migrations/000102_users.sql"]);
});

test("a directory keeps every file beneath it, and adding, deleting or renaming one is a change", async () => {
  const vendor = {
    "espalier/vendor/ESPALIER.mjs": 'export const needsApproval = { rules: true, files: true };\n',
    "espalier/vendor/[file].js.mjs": RULE,
    "vendor/a.js": "a\n",
    "vendor/b.js": "b\n",
  };
  assert.deepEqual(await compare(vendor, (put, remove) => {
    remove("vendor/a.js");
    put("vendor/c.js", "b\n");
    remove("vendor/b.js");
  }), ["file_changed vendor/a.js", "file_changed vendor/b.js", "file_changed vendor/c.js"]);
  // A file's own module frees it, and a pattern's is about the pattern's rule.
  const open = 'export const needsApproval = { rules: false };\n';
  assert.deepEqual(await compare({ ...vendor, "espalier/vendor/a.js.mjs": 'export const needsApproval = { rules: false, files: false };\n', "espalier/vendor/[file].js.mjs": RULE + open }, (put) => {
    put("vendor/a.js", "changed\n");
    put("vendor/b.js", "changed\n");
  }), ["file_changed vendor/b.js"]);
});

test("each member of a pattern is held by a module of its own, and new ones may come", async () => {
  const releases = {
    "espalier/releases/v[release=0+]/[page].md.mjs": RULE,
    "espalier/releases/v1/ESPALIER.mjs": 'export const needsApproval = { rules: true, files: true };\n',
    "releases/v1/notes.md": "one\n",
    "releases/v2/notes.md": "two\n",
  };
  assert.deepEqual(await compare(releases, (put) => {
    put("releases/v2/notes.md", "2\n");
    put("releases/v3/notes.md", "three\n");
  }), []);
  assert.deepEqual(await compare(releases, (put) => {
    put("releases/v1/notes.md", "1\n");
    put("releases/v1/more.md", "one\n");
  }), ["file_changed releases/v1/more.md", "file_changed releases/v1/notes.md"]);
});

test("nothing joins a directory whose files need approval, however many it had, and only `files` answers for it", async () => {
  const inside = (setting: string) => ({
    "espalier/ESPALIER.mjs": 'export const needsApproval = { rules: true, files: true };\n',
    "espalier/sql/ESPALIER.mjs": `export const needsApproval = ${setting};\n`,
    "espalier/sql/[n=0000].sql.mjs": RULE,
  });
  const add = (put: (name: string, contents: string) => void): void => put("sql/0001.sql", "a\n");
  assert.deepEqual(await compare(inside("{ files: false }"), add), []);
  assert.deepEqual(await compare(inside("{ rules: false }"), add), ["file_changed sql/0001.sql"]);
  assert.deepEqual(await compare(inside("{ files: true }"), add), ["file_changed sql/0001.sql"]);
});

test("a finding on a file that joined says so, and names the module that decided it", async () => {
  const vendor = { "espalier/vendor/ESPALIER.mjs": 'export const needsApproval = { rules: true, files: true };\n', "espalier/vendor/[file].js.mjs": RULE, "vendor/a.js": "a\n" };
  assert.deepEqual(await compare(vendor, (put) => {
    put("vendor/a.js", "b\n");
    put("vendor/b.js", "b\n");
  }, undefined, (issue) => `${issue.path} ${JSON.stringify([(issue as { metadata?: Record<string, unknown> }).metadata!["added"], (issue as { metadata?: Record<string, unknown> }).metadata!["decidedBy"]])}`),
  ['vendor/a.js [false,"vendor/ESPALIER.mjs"]', 'vendor/b.js [true,"vendor/ESPALIER.mjs"]']);
});

test("a directory set free leaves what is above it, and one below it counts again", async () => {
  const guarded = {
    "espalier/ESPALIER.mjs": 'export const needsApproval = { rules: true, files: true };\n',
    "espalier/[module].ts.mjs": RULE,
    "espalier/components/[component]/[part].tsx.mjs": RULE,
    "espalier/components/Checkout/ESPALIER.mjs": 'export const needsApproval = { files: false };\n',
    "espalier/components/Checkout/assets/ESPALIER.mjs": 'export const needsApproval = { rules: true, files: true };\n',
    "espalier/components/[component]/assets/[file].svg.mjs": RULE,
    "main.ts": "",
    "components/Button/index.tsx": "",
    "components/Checkout/index.tsx": "",
    "components/Checkout/assets/logo.svg": "",
  };
  assert.deepEqual(await compare(guarded, (put, remove) => {
    put("components/Checkout/form.tsx", "");
    remove("components/Checkout/index.tsx");
  }), []);
  assert.deepEqual(await compare(guarded, (put) => {
    put("other.ts", "");
    put("components/Button/icon.tsx", "");
    put("components/Checkout/assets/card.svg", "");
  }), ["file_changed components/Button/icon.tsx", "file_changed components/Checkout/assets/card.svg", "file_changed other.ts"]);
});

test("a rule and a declaration need no prose: an empty contract, and a declaration that only holds its file", async () => {
  const bare = {
    "espalier/[name].ts.mjs": "",
    "espalier/a.ts.mjs": 'export const instanceOf = "[name].ts.mjs"; export const needsApproval = { rules: true, files: true };\n',
    "a.ts": "a\n",
    "b.ts": "b\n",
  };
  assert.deepEqual(await compare(bare, (put) => {
    put("a.ts", "changed\n");
    put("b.ts", "changed\n");
  }), ["file_changed a.ts"]);
});

/** One contract for every feature's steps, and two named features. */
const FEATURES = (rule: string, more: Record<string, string> = {}): Record<string, string> => ({
  "espalier/features/[feature]/steps/[num=0000]_[t=a+].sql.mjs": rule,
  "espalier/features/checkout/ESPALIER.mjs": 'export const instanceOf = "../[feature]";\n',
  "espalier/features/orders/ESPALIER.mjs": 'export const instanceOf = "../[feature]";\n',
  "features/checkout/steps/0001_a.sql": "a\n",
  "features/orders/steps/0001_a.sql": "a\n",
  ...more,
});
const STEP = (name: string, exports = ""): string => `export const instanceOf = "[num=0000]_[t=a+].sql.mjs"; export const description = "${name}";${exports}\n`;

test("a declared group in one instance is held by its own module, and another instance's is not", async () => {
  const base = FEATURES(`${RULE}export const groups = { step: { by: ["num"] } };\n`, {
    "espalier/features/orders/steps/0001_[t=a+].sql.mjs": STEP("the first", ' export const needsApproval = { rules: true, files: true };'),
  });
  assert.deepEqual(await compare(base, (put) => {
    put("features/checkout/steps/0001_a.sql", "b\n");
    put("features/orders/steps/0001_a.sql", "b\n");
    put("features/orders/steps/0002_a.sql", "b\n");
  }), ["file_changed features/orders/steps/0001_a.sql"]);
});

test("the base's rule modules import a package installed above the project as well as one beside it", async () => {
  // A workspace: npm installs most packages in the repository's node_modules
  // and those whose versions differ in the workspace's own.
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-approval-"));
  try {
    const put = (name: string, contents: string) => {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), contents);
    };
    for (const [name, at] of [["above", "node_modules"], ["beside", "project/node_modules"], ["shadowed", "node_modules"], ["shadowed", "project/node_modules"]] as const) {
      put(`${at}/${name}/package.json`, JSON.stringify({ name, type: "module", exports: "./index.js" }));
      put(`${at}/${name}/index.js`, `export const from = ${JSON.stringify(at)};\n`);
    }
    put(".gitignore", "node_modules/\n");
    put("project/espalier.config.yaml", "root: espalier\nignoreFiles: []\nskip: []\n");
    put("project/.espalierignore", "node_modules/\n");
    put("project/espalier/a.txt.mjs", [
      'import "above"; import "beside"; import { from } from "shadowed";',
      'if (from !== "project/node_modules") throw new Error(`shadowed came from ${from}`);',
      RULE,
    ].join("\n"));
    put("project/a.txt", "");
    git(root, "init", "-q");
    git(root, "add", "-A");
    git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base");
    assert.deepEqual(await check({ cwd: path.join(root, "project"), jobs: 1, base: "HEAD" }), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Before a directory module declared its directory, a placeholder directory's
// module that nothing read, and a static directory's module that wrote a
// directory another way, had no effect. A change that removes one is checked
// against a base that still holds it.
test("a base from before directory modules declared their directories is read as it was written", async () => {
  const MAIN = { "espalier/main.ts.mjs": RULE, "main.ts": "" };
  // A placeholder directory's module with nothing beneath it.
  assert.deepEqual(await compare({ ...MAIN, "espalier/[area]/ESPALIER.mjs": "export const guidance = `Each area.`;\n" }, (_put, remove) => {
    remove("espalier/[area]");
  }), []);
  // A directory written two ways, by a directory module and a rule module.
  const spelled = { "espalier/src/a.ts.mjs": RULE, "src/a.ts": "", "espalier/'src'/ESPALIER.mjs": 'export const description = "the source";\n' };
  assert.deepEqual(await compare(spelled, (put, remove) => {
    remove("espalier/'src'");
    put("espalier/src/ESPALIER.mjs", 'export const description = "the source";\n');
  }), []);
  // And by two directory modules.
  const notes = { ...MAIN, "espalier/'docs'/ESPALIER.mjs": 'export const description = "documents";\n', "espalier/docs/notes/ESPALIER.mjs": 'export const description = "notes";\n' };
  assert.deepEqual(await compare(notes, (put, remove) => {
    remove("espalier/'docs'");
    put("espalier/docs/ESPALIER.mjs", 'export const description = "documents";\n');
  }), []);
  // The head that keeps one is still refused, as its own failure.
  await assert.rejects(compare({ ...MAIN, "espalier/[area]/ESPALIER.mjs": "export const guidance = `Each area.`;\n" }, (put) => {
    put("main.ts", "// edited\n");
  }), { code: "malformed_node_description" });
  await assert.rejects(compare(spelled, (put) => {
    put("src/a.ts", "// edited\n");
  }), { code: "duplicate_structural_rule" });
});

// A static directory that only its directory module describes is declared on
// both sides, since the installed espalier reads both, so its setting compares
// as any directory's does.
test("a directory only its directory module declares keeps its setting against a base", async () => {
  const vendor = {
    "espalier/main.ts.mjs": RULE,
    "main.ts": "",
    "espalier/vendor/ESPALIER.mjs": 'export const description = "vendored"; export const needsApproval = { rules: true, files: true };\n',
    "vendor/a.txt": "a\n",
  };
  assert.deepEqual(await compare(vendor, (put) => {
    put("main.ts", "// edited\n");
  }), []);
  assert.deepEqual(await compare(vendor, (put) => {
    put("espalier/vendor/[file].txt.mjs", RULE);
  }), ["rule_added espalier/vendor/[file].txt.mjs"]);
  // The setting holds every file beneath it, owned or not.
  assert.deepEqual(await compare(vendor, (put) => {
    put("vendor/a.txt", "b\n");
    put("vendor/b.txt", "b\n");
  }), ["file_changed vendor/a.txt", "file_changed vendor/b.txt"]);
  assert.deepEqual(await compare({ ...vendor, "espalier/vendor/[file].txt.mjs": RULE }, (put) => {
    put("vendor/a.txt", "b\n");
    put("vendor/b.txt", "b\n");
  }), ["file_changed vendor/a.txt", "file_changed vendor/b.txt"]);
});

// --- Each key by itself, and the ways out --------------------------------

const says = (statement: string, rest = ""): string => `export const needsApproval = { ${statement} };\n${rest}`;

test("each of the four combinations asks for what it says and no more", async () => {
  const found = async (statement: string): Promise<string[]> => await compare({
    "espalier/a.ts.mjs": `${RULE}${statement}`, "a.ts": "a\n",
  }, (put) => {
    put("espalier/a.ts.mjs", `${RULE}${statement}export function lint() {}\n`);
    put("a.ts", "b\n");
  });
  const rule = "rule_changed espalier/a.ts.mjs", file = "file_changed a.ts";
  assert.deepEqual(await found(""), []);
  assert.deepEqual(await found(says("rules: false, files: false")), []);
  assert.deepEqual(await found(says("rules: true, files: false")), [rule]);
  assert.deepEqual(await found(says("rules: false, files: true")), [file]);
  assert.deepEqual(await found(says("rules: true, files: true")), [file, rule]);
});

test("a first note where only files need approval is free, and a new file is not", async () => {
  const base = { "espalier/gen/ESPALIER.mjs": says("files: true"), "espalier/gen/[name].ts.mjs": RULE, "gen/a.ts": "" };
  assert.deepEqual(await compare(base, (put) => {
    put("espalier/gen/a.ts.mjs", 'export const guidance = "Read this first.";\n');
    put("espalier/gen/[name].ts.mjs", `${RULE}// edited\n`);
    put("gen/b.ts", "");
  }), ["file_changed gen/b.ts"]);
});

test("taking either key away needs approval, whatever the other says, and says which module did it", async () => {
  const messages: string[] = [];
  const seen = (issue: { code: string; path: string; message: string }): string => (messages.push(issue.message), `${issue.code} ${issue.path}`);
  const one = (statement: string): Record<string, string> => ({ "espalier/a.ts.mjs": `${RULE}${statement}`, "a.ts": "" });
  const removed = "approval_removed espalier/a.ts.mjs", changed = "rule_changed espalier/a.ts.mjs";
  const edits: [before: string, after: string, expected: string[]][] = [
    [says("files: true"), "", [removed]],
    [says("files: true"), says("files: false"), [removed]],
    [says("rules: false, files: true"), says("rules: true"), [removed]],
    // The rule's own change is one finding, which says so too.
    [says("rules: true"), "", [changed]],
    [says("rules: true, files: true"), says("files: true"), [changed]],
    [says("rules: true, files: true"), says("rules: true"), [changed]],
    // Asking for more, or for the same another way, takes nothing.
    [says("files: true"), says("files: true, rules: true"), []],
    ["", says("files: true"), []],
  ];
  for (const [before, after, expected] of edits) {
    assert.deepEqual(await compare(one(before), (put) => put("espalier/a.ts.mjs", `${RULE}${after}`), undefined, seen), expected, `${before} to ${after}`);
  }
  assert.ok(messages.includes("a.ts.mjs changed, and it needs approval; it takes back its `files: true`"), messages.join("\n"));
  assert.ok(messages.every((message) => !/lock|froz|freez/.test(message)), messages.join("\n"));
  // What the module above still asks for is not taken away by saying it once less.
  assert.deepEqual(await compare({ ...one(says("files: true")), "espalier/ESPALIER.mjs": says("files: true") }, (put) => put("espalier/a.ts.mjs", RULE)), []);
});

/** `gen/` holds its files, and its rules are free to change. */
const GEN: Record<string, string> = {
  "espalier/gen/ESPALIER.mjs": says("files: true"), "espalier/gen/[name].ts.mjs": RULE, "espalier/main.ts.mjs": RULE,
  "gen/a.ts": "a\n", "gen/b.ts": "b\n", "main.ts": "",
};

test("a module set free, removed, or moved to another name takes approval from what it held", async () => {
  const gen = "approval_removed espalier/gen/ESPALIER.mjs";
  assert.deepEqual(await compare(GEN, (_put, remove) => remove("espalier/gen/ESPALIER.mjs")), [gen]);
  // Beneath it: a file, a directory, and one that takes its place.
  assert.deepEqual(await compare(GEN, (put) => put("espalier/gen/a.ts.mjs", says("files: false"))), ["approval_removed espalier/gen/a.ts.mjs"]);
  assert.deepEqual(await compare({ ...GEN, "espalier/gen/sub/[name].ts.mjs": RULE, "gen/sub/a.ts": "" }, (put) => put("espalier/gen/sub/ESPALIER.mjs", says("files: false"))),
    ["approval_removed espalier/gen/sub/ESPALIER.mjs"]);
  // Renamed with its directory: every file leaves, and joins nothing that holds it.
  assert.deepEqual(await compare(GEN, (put, remove) => {
    remove("espalier/gen");
    remove("gen");
    put("espalier/made/[name].ts.mjs", RULE);
    put("espalier/made/ESPALIER.mjs", says("files: true"));
    put("made/a.ts", "a\n");
    put("made/b.ts", "b\n");
  }), [gen, "file_changed gen/a.ts", "file_changed gen/b.ts"]);
});

const STEPS: Record<string, string> = {
  "espalier/db/[n=00]_[name].sql.mjs": `${RULE}export const groups = { step: { by: ["n"] } };\n`,
  "espalier/db/01_[name].sql.mjs": `export const instanceOf = "[n=00]_[name].sql.mjs";\n${says("files: true")}`,
  "db/01_a.sql": "a\n", "db/01_b.sql": "b\n", "db/02_a.sql": "",
};

test("an exception, a narrower pattern or a changed grouping that takes files from a group is reported", async () => {
  const at = async (change: Parameters<typeof compare>[1]): Promise<string[]> => await compare(STEPS, change);
  assert.deepEqual(await at((put) => put("espalier/db/01_a.sql.mjs", "export const instanceOf = null;\n")), ["approval_removed espalier/db/01_a.sql.mjs"]);
  assert.deepEqual(await at((put) => put("espalier/db/01_[name=a+].sql.mjs", RULE)), ["approval_removed espalier/db/01_[name=a+].sql.mjs"]);
  assert.deepEqual(await at((put) => put("espalier/db/[n=00]_a.sql.mjs", RULE)), ["approval_removed espalier/db/[n=00]_a.sql.mjs"]);
  // The group gone with its grouping, and its declaration alone.
  assert.deepEqual(await at((put, remove) => {
    put("espalier/db/[n=00]_[name].sql.mjs", RULE);
    remove("espalier/db/01_[name].sql.mjs");
  }), ["approval_removed espalier/db/01_[name].sql.mjs"]);
  // A name outside the group takes nothing from it.
  assert.deepEqual(await at((put) => put("espalier/db/02_a.sql.mjs", "export const instanceOf = null;\n")), []);
});

test("files the espalier no longer sees are reported, whichever way it stopped", async () => {
  assert.deepEqual(await compare(GEN, (put) => put(".espalierignore", ".git\ngen/\n")), ["approval_removed espalier/gen/ESPALIER.mjs"]);
  // By another ignore file.
  assert.deepEqual(await compare(GEN, (put) => {
    put("espalier.config.yaml", "root: espalier\nignoreFiles: [.other]\nskip: []\n");
    put(".other", "gen/a.ts\n");
  }), ["approval_removed espalier/gen/ESPALIER.mjs"]);
  // A file added there with it is no quieter.
  assert.deepEqual(await compare(GEN, (put) => {
    put(".espalierignore", ".git\ngen/c.ts\n");
    put("gen/c.ts", "c\n");
  }), ["file_changed gen/c.ts"]);
});

const CHILD = "root: espalier\nignoreFiles: []\nskip: []\n";

test("a nested espalier that takes files or rules from this one, or goes with its own, is reported", async () => {
  // Begun over files that need approval here.
  const begun = await compare(GEN, (put) => {
    put("gen/espalier.config.yaml", CHILD);
    put("gen/espalier/[name].ts.mjs", RULE);
  });
  assert.ok(begun.some((line) => line.endsWith(" gen/espalier.config.yaml")), begun.join("\n"));
  // One begun where nothing needs approval is the project's to begin.
  assert.deepEqual(await compare(GEN, (put) => {
    put("lib/espalier.config.yaml", CHILD);
    put("lib/espalier/[name].ts.mjs", RULE);
  }), []);
  // One that asked for approval, taken out of the tree or out of sight.
  const nested = { "espalier/main.ts.mjs": RULE, "main.ts": "", "web/espalier.config.yaml": CHILD, "web/espalier/a.ts.mjs": `${RULE}${says("files: true")}`, "web/a.ts": "" };
  assert.notDeepEqual(await compare(nested, (_put, remove) => remove("web")), []);
  assert.notDeepEqual(await compare(nested, (put) => put(".espalierignore", ".git\nweb/\n")), []);
  assert.deepEqual(await compare(nested, (put) => put("web/a.ts", "b\n")), ["file_changed web/a.ts"]);
});

test("another root is another espalier, and what the first one asked for is reported with it", async () => {
  const found = await compare(GEN, (put) => {
    put("espalier.config.yaml", "root: rules\nignoreFiles: []\nskip: []\n");
    put("rules/gen/[name].ts.mjs", RULE);
    put("rules/main.ts.mjs", RULE);
    put(".espalierignore", ".git\nespalier\n");
  });
  assert.ok(found.includes("config_changed espalier.config.yaml"), found.join("\n"));
  assert.ok(found.some((line) => line.startsWith("approval_removed ")), found.join("\n"));
});
