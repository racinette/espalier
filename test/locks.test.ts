// Locks, frozen files and sealed collections checked against a base revision. docs/LOCKS.MD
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

const CHECKS = ["locked_module_changed", "locked_directory_changed", "locked_config_changed", "lock_changed", "untraceable_import", "frozen_file_changed", "sealed_collection_changed"];

/** Runs git in a scratch repository, failing loudly. */
function git(root: string, ...args: string[]): void {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

/**
 * A repository committed as the base, then changed in the working tree, and
 * the lock and frozen issues `lint --base HEAD` reports for the change.
 */
async function compare(
  base: Record<string, string>,
  change: (put: (name: string, contents: string) => void, remove: (name: string) => void) => void,
  config = `root: espalier\nignoreFiles: []\nskip: []\n`,
  describe = (issue: { code: string; path: string; message: string }): string => `${issue.code} ${issue.path}`,
): Promise<string[]> {
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-locks-"));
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
  "espalier/clients/[provider].ts.mjs": `${RULE}export const abstract = true; export const locked = true;\n`,
  "espalier/clients/stripe.ts.mjs": 'export const instanceOf = "[provider].ts.mjs"; export const description = "stripe"; export const guidance = "Intents.";\n',
  "clients/stripe.ts": "",
};

test("a locked contract freezes what it says, and its members are its directory's to lock", async () => {
  assert.deepEqual(await compare(CLIENTS, (put) => {
    put("espalier/clients/stripe.ts.mjs", 'export const instanceOf = "[provider].ts.mjs"; export const description = "stripe"; export const guidance = "Intents only.";\n');
  }), []);
  // In an unlocked directory a member may be declared or removed: that is a module joining or leaving it.
  assert.deepEqual(await compare(CLIENTS, (put) => {
    put("espalier/clients/adyen.ts.mjs", 'export const instanceOf = "[provider].ts.mjs"; export const description = "adyen"; export const guidance = "";\n');
    put("clients/adyen.ts", "");
  }), []);
  assert.deepEqual(await compare(CLIENTS, (put, remove) => {
    remove("espalier/clients/stripe.ts.mjs");
    remove("clients/stripe.ts");
    put("espalier/clients/[provider].ts.mjs", `${RULE}export const abstract = true; export const locked = true; // edited\n`);
  }), ["locked_module_changed espalier/clients/[provider].ts.mjs"]);
  // The directory's lock is what closes the member list.
  const closed = { ...CLIENTS, "espalier/clients/ESPALIER.mjs": "export const locked = true;\n" };
  assert.deepEqual(await compare(closed, (put) => {
    put("espalier/clients/adyen.ts.mjs", 'export const instanceOf = "[provider].ts.mjs"; export const description = "adyen"; export const guidance = "";\n');
    put("clients/adyen.ts", "");
  }), ["locked_directory_changed espalier/clients/adyen.ts.mjs"]);
});

test("a non-abstract contract's lock leaves its members to its directory", async () => {
  const open = { "espalier/[name].ts.mjs": `${RULE}export const locked = true;\n`, "a.ts": "" };
  assert.deepEqual(await compare(open, (put) => {
    put("espalier/b.ts.mjs", 'export const instanceOf = "[name].ts.mjs"; export const description = "b"; export const guidance = "";\n');
    put("b.ts", "");
  }), []);
});

const CORE = {
  "espalier/src/core/ESPALIER.mjs": "export const locked = true;\n",
  "espalier/src/core/http.ts.mjs": 'import { helper } from "../../../lib/helper.mjs";\nexport const description = "http"; export const guidance = helper;\n',
  "espalier/src/core/plugins/ESPALIER.mjs": "export const locked = false;\n",
  "lib/helper.mjs": 'export const helper = "Retry nothing.";\n',
  ".espalierignore": "lib/\n",
  "src/core/http.ts": "",
};

test("a locked directory freezes its modules and their imports, and an unlocked subtree stays open", async () => {
  assert.deepEqual(await compare(CORE, (put) => {
    put("espalier/src/core/plugins/slack.ts.mjs", RULE);
    put("src/core/plugins/slack.ts", "");
  }), []);
  assert.deepEqual(await compare(CORE, (put) => {
    put("lib/helper.mjs", 'export const helper = "Retry twice.";\n');
    put("espalier/src/core/retry.ts.mjs", RULE);
    put("src/core/retry.ts", "");
  }), ["locked_directory_changed espalier/src/core/retry.ts.mjs", "locked_module_changed lib/helper.mjs"]);
});

test("a changed file locked modules import is reported once, on the file, naming them", async () => {
  const twice = {
    ...CORE,
    "espalier/src/core/client.ts.mjs": 'import { helper } from "../../../lib/helper.mjs";\nexport const description = "client"; export const guidance = helper;\n',
    "src/core/client.ts": "",
  };
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-locks-"));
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
    const issues = (await check({ cwd: root, jobs: 1, base: "HEAD" })).filter((issue) => issue.code === "locked_module_changed");
    assert.equal(issues.length, 1);
    assert.equal(issues[0]!.path, "lib/helper.mjs");
    assert.deepEqual(issues[0]!.metadata, {
      via: "lib/helper.mjs",
      modules: ["src/core/client.ts.mjs", "src/core/http.ts.mjs"],
      lockedBy: ["src/core/ESPALIER.mjs"],
      base: "HEAD",
    });
    assert.match(issues[0]!.message, /lib\/helper\.mjs changed, and 2 locked modules import it: src\/core\/client\.ts\.mjs, src\/core\/http\.ts\.mjs/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("changing a lock always needs authorization, unlocking included", async () => {
  assert.deepEqual(await compare(CORE, (put) => {
    put("espalier/src/core/plugins/ESPALIER.mjs", "export const locked = true;\n");
  }), ["lock_changed espalier/src/core/plugins/ESPALIER.mjs"]);
  // Removing a lock is judged by the base, where the directory was locked.
  assert.deepEqual(await compare(CORE, (put) => {
    put("espalier/src/core/ESPALIER.mjs", "");
  }), ["lock_changed espalier/src/core/ESPALIER.mjs", "locked_module_changed espalier/src/core/ESPALIER.mjs"]);
});

test("a locked module that imports a computed path is reported, since nothing can follow it", async () => {
  assert.deepEqual(await compare(CORE, (put) => {
    put("espalier/src/core/plugins/dynamic.ts.mjs", `${RULE}export const load = (name) => import(name);\n`);
    put("src/core/plugins/dynamic.ts", "");
  }), []);
  const issues = await compare(CORE, (put) => {
    put("espalier/src/core/http.ts.mjs", 'export const description = "http"; export const guidance = ""; export const load = (name) => import(name);\n');
  });
  assert.deepEqual(issues, ["locked_module_changed espalier/src/core/http.ts.mjs", "untraceable_import espalier/src/core/http.ts.mjs"]);
});

test("a template with a substitution is a computed path, and one without is a literal", async () => {
  const importing = (template: string) => ({
    "espalier/main.ts.mjs": `${RULE}export const locked = true; const name = "a"; export const load = () => import(\`${template}\`);\n`,
    "tools/data-a.mjs": "export const value = 1;\n",
    ".espalierignore": "tools/\n",
    "main.ts": "",
  });
  assert.deepEqual(await compare(importing("../tools/data-${name}.mjs"), () => {}), ["untraceable_import espalier/main.ts.mjs"]);
  assert.deepEqual(await compare(importing("../tools/data-a.mjs"), (put) => {
    put("tools/data-a.mjs", "export const value = 2;\n");
  }), ["locked_module_changed tools/data-a.mjs"]);
});

test("import.meta imports nothing, in a locked module or in a file it imports", async () => {
  const base = {
    "espalier/direct.ts.mjs": `${RULE}export const locked = true; export const here = import.meta.url;\n`,
    "espalier/indirect.ts.mjs": `import "../tools/helper.mjs"; ${RULE}export const locked = true;\n`,
    "tools/helper.mjs": "export const here = import.meta.url;\n",
    ".espalierignore": "tools/\n",
    "direct.ts": "",
    "indirect.ts": "",
  };
  assert.deepEqual(await compare(base, () => {}), []);
  assert.deepEqual(await compare(base, (put) => {
    put("tools/helper.mjs", "export const here = import.meta.dirname;\n");
  }), ["locked_module_changed tools/helper.mjs"]);
});

test("the addons module counts as part of every locked rule", async () => {
  const config = `root: espalier\nignoreFiles: []\nskip: []\naddons: tools/addons.mjs\n`;
  const base = {
    "espalier/main.ts.mjs": `${RULE}export const locked = true;\n`,
    "tools/addons.mjs": "export default { prepare: () => ({}) };\n",
    ".espalierignore": "tools/\n",
    "main.ts": "",
  };
  assert.deepEqual(await compare(base, (put) => {
    put("tools/addons.mjs", "export default { prepare: () => ({ more: true }) };\n");
  }, config), ["locked_module_changed tools/addons.mjs"]);
});

test("a base without an espalier has no locks", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-locks-"));
  try {
    writeFileSync(path.join(root, "README"), "");
    git(root, "init", "-q");
    git(root, "add", "-A");
    git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base");
    mkdirSync(path.join(root, "espalier"));
    writeFileSync(path.join(root, "espalier.config.yaml"), `root: espalier\nignoreFiles: []\nskip: []\n`);
    writeFileSync(path.join(root, ".espalierignore"), ".git\nREADME\n");
    writeFileSync(path.join(root, "espalier/main.ts.mjs"), `${RULE}export const locked = true;\n`);
    writeFileSync(path.join(root, "main.ts"), "");
    // Introducing the espalier is a decision no lock was in force to cover.
    assert.deepEqual(await check({ cwd: root, jobs: 1, base: "HEAD" }), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a base still recording a version is read, and a revision that is not there is refused", async () => {
  assert.deepEqual(await compare({ "espalier/main.ts.mjs": `${RULE}export const locked = true;\n`, "main.ts": "" }, (put) => {
    put("espalier.config.yaml", `root: espalier\nignoreFiles: []\nskip: []\n`);
    put("espalier/main.ts.mjs", `${RULE}export const locked = true; // edited\n`);
  }, `pin: 0.0.1\nversion: 1\nroot: espalier\nignoreFiles: []\nskip: []\n`), ["locked_module_changed espalier/main.ts.mjs"]);
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-locks-"));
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

test("a base from before locks is read without its removed keys, and adding a lock is a change", async () => {
  const before = `root: espalier\nignoreFiles: []\nskip: []\nbuild:\n  guidanceMode: fixed\n  inline: false\n`;
  assert.deepEqual(await compare({ "espalier/main.ts.mjs": RULE, "main.ts": "" }, (put) => {
    put("espalier.config.yaml", `root: espalier\nignoreFiles: []\nskip: []\n`);
    put("espalier/main.ts.mjs", `${RULE}// edited\n`);
  }, before), []);
  assert.deepEqual(await compare({ "espalier/main.ts.mjs": RULE, "main.ts": "" }, (put) => {
    put("espalier.config.yaml", `root: espalier\nignoreFiles: []\nskip: []\n`);
    put("espalier/ESPALIER.mjs", "export const locked = true;\n");
  }, before), ["lock_changed espalier/ESPALIER.mjs"]);
});

test("a root nested in its repository compares its own files", async () => {
  const top = mkdtempSync(path.join(os.tmpdir(), "espalier-locks-"));
  const root = path.join(top, "contracts");
  try {
    const put = (name: string, contents: string) => {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), contents);
    };
    put("espalier.config.yaml", `root: espalier\nignoreFiles: []\nskip: []\n`);
    put(".espalierignore", ".git\n");
    put("espalier/frozen.sql.mjs", 'export const description = "x"; export const guidance = ""; export const frozen = true;\n');
    put("espalier/sealed/ESPALIER.mjs", "export const sealed = true;\n");
    put("espalier/sealed/[name=a+].ts.mjs", RULE);
    put("espalier/main.ts.mjs", `${RULE}export const locked = true;\n`);
    put("frozen.sql", "create table a;\n");
    put("sealed/a.ts", "");
    put("main.ts", "");
    writeFileSync(path.join(top, "README"), "");
    git(top, "init", "-q");
    git(top, "add", "-A");
    git(top, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base");
    assert.deepEqual(await check({ cwd: root, jobs: 1, base: "HEAD" }), []);
    put("frozen.sql", "create table b;\n");
    put("sealed/b.ts", "");
    put("espalier/main.ts.mjs", `${RULE}export const locked = true; // edited\n`);
    const issues = await check({ cwd: root, jobs: 1, base: "HEAD" });
    assert.deepEqual(issues.filter((issue) => CHECKS.includes(issue.code)).map((issue) => `${issue.code} ${issue.path}`).sort(), [
      "frozen_file_changed frozen.sql",
      "locked_module_changed espalier/main.ts.mjs",
      "sealed_collection_changed sealed/b.ts",
    ]);
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});

const MIGRATIONS = {
  "espalier/migrations/[num=0000][ord=00]_[table=a+].sql.mjs": `${RULE}export const groups = { set: { by: ["num", "table"], description: "a set", guidance: "" } };\n`,
  "espalier/migrations/0001[ord=00]_users.sql.mjs": 'export const instanceOf = "[num=0000][ord=00]_[table=a+].sql.mjs"; export const description = "users"; export const guidance = ""; export const frozen = true;\n',
  "migrations/000101_users.sql": "create table users;\n",
  "migrations/000201_orders.sql": "create table orders;\n",
};

test("a frozen group keeps its files; other groups and new files stay open", async () => {
  assert.deepEqual(await compare(MIGRATIONS, (put) => {
    put("migrations/000201_orders.sql", "create table orders (id int);\n");
    put("migrations/000102_users.sql", "create index on users (id);\n");
  }), []);
  assert.deepEqual(await compare(MIGRATIONS, (put) => {
    put("migrations/000101_users.sql", "create table users (id int);\n");
  }), ["frozen_file_changed migrations/000101_users.sql"]);
});

test("a frozen file whose rule admits others is told to add one; a named file is not", async () => {
  const base = {
    "espalier/ESPALIER.mjs": "export const frozen = true;\n",
    "espalier/main.ts.mjs": RULE,
    "espalier/migrations/[n=0000].sql.mjs": RULE,
    "main.ts": "a\n",
    "migrations/0001.sql": "a\n",
  };
  const said = await compare(base, (put) => {
    put("main.ts", "b\n");
    put("migrations/0001.sql", "b\n");
  }, undefined, (issue) => `${issue.path}: ${issue.message.slice(issue.message.indexOf("; ") + 2)}`);
  assert.deepEqual(said, [
    "main.ts: changing it needs explicit authorization",
    "migrations/0001.sql: add a new file instead where the contract admits one",
  ]);
});

test("a frozen directory keeps every file beneath it, and deleting or renaming one is a change", async () => {
  const vendor = {
    "espalier/vendor/ESPALIER.mjs": "export const frozen = true;\n",
    "espalier/vendor/[file].js.mjs": RULE,
    "vendor/a.js": "a\n",
    "vendor/b.js": "b\n",
  };
  assert.deepEqual(await compare(vendor, (put, remove) => {
    remove("vendor/a.js");
    put("vendor/c.js", "b\n");
    remove("vendor/b.js");
  }), ["frozen_file_changed vendor/a.js", "frozen_file_changed vendor/b.js"]);
  // frozen = false reopens a rule inside a frozen directory.
  assert.deepEqual(await compare({ ...vendor, "espalier/vendor/[file].js.mjs": `${RULE}export const frozen = false;\n` }, (put) => {
    put("vendor/a.js", "changed\n");
  }), []);
});

test("an instance's own frozen comes before its contract's", async () => {
  const base = {
    "espalier/clients/[provider].ts.mjs": `${RULE}export const frozen = true;\n`,
    "espalier/clients/stripe.ts.mjs": 'export const instanceOf = "[provider].ts.mjs"; export const description = "stripe"; export const guidance = ""; export const frozen = false;\n',
    "clients/stripe.ts": "a\n",
    "clients/adyen.ts": "a\n",
  };
  assert.deepEqual(await compare(base, (put) => {
    put("clients/stripe.ts", "b\n");
    put("clients/adyen.ts", "b\n");
  }), ["frozen_file_changed clients/adyen.ts"]);
});

test("a declared directory stays frozen and sealed by its contract, unless it reopens itself", async () => {
  const commands = {
    "espalier/docs/[command]/ESPALIER.mjs": 'export const description = "a command"; export const frozen = true; export const sealed = true;\n',
    "espalier/docs/[command]/[page].md.mjs": RULE,
    "espalier/docs/build/ESPALIER.mjs": 'export const instanceOf = "../[command]"; export const description = "build";\n',
    "docs/build/a.md": "a\n",
  };
  assert.deepEqual(await compare(commands, (put) => {
    put("docs/build/a.md", "b\n");
    put("docs/build/b.md", "b\n");
  }), ["frozen_file_changed docs/build/a.md", "sealed_collection_changed docs/build/b.md"]);
  const reopened = { ...commands, "espalier/docs/build/ESPALIER.mjs": 'export const instanceOf = "../[command]"; export const description = "build"; export const frozen = false;\n' };
  assert.deepEqual(await compare(reopened, (put) => {
    put("docs/build/a.md", "b\n");
  }), []);
});

test("a sealed directory or rule admits no file in or out, and its files stay editable", async () => {
  const locales = {
    "espalier/locales/[lang=a+].json.mjs": `${RULE}export const sealed = true;\n`,
    "espalier/docs/ESPALIER.mjs": "export const sealed = true;\n",
    "espalier/docs/[page].md.mjs": RULE,
    "locales/en.json": "{}\n",
    "locales/fr.json": "{}\n",
    "docs/a.md": "a\n",
  };
  assert.deepEqual(await compare(locales, (put) => {
    put("locales/en.json", '{"hello": "hello"}\n');
    put("docs/a.md", "b\n");
  }), []);
  assert.deepEqual(await compare(locales, (put, remove) => {
    put("locales/de.json", "{}\n");
    remove("locales/fr.json");
    put("docs/b.md", "b\n");
  }), ["sealed_collection_changed docs/b.md", "sealed_collection_changed locales/de.json", "sealed_collection_changed locales/fr.json"]);
});

test("sealed = false takes a directory out of the seals above it, and a seal below it counts again", async () => {
  const guarded = {
    "espalier/ESPALIER.mjs": "export const sealed = true;\n",
    "espalier/[module].ts.mjs": RULE,
    "espalier/components/[component]/ESPALIER.mjs": "export const sealed = true;\n",
    "espalier/components/[component]/[part].tsx.mjs": RULE,
    "espalier/components/Checkout/ESPALIER.mjs": 'export const instanceOf = "../[component]"; export const sealed = false;\n',
    "espalier/components/[component]/assets/ESPALIER.mjs": "export const sealed = true;\n",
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
  }), ["sealed_collection_changed components/Button/icon.tsx", "sealed_collection_changed components/Checkout/assets/card.svg", "sealed_collection_changed other.ts"]);
});

test("a rule and a declaration need no prose: an empty contract, and a declaration that only freezes", async () => {
  const bare = {
    "espalier/[name].ts.mjs": "",
    "espalier/a.ts.mjs": 'export const instanceOf = "[name].ts.mjs"; export const frozen = true;\n',
    "a.ts": "a\n",
    "b.ts": "b\n",
  };
  assert.deepEqual(await compare(bare, (put) => {
    put("a.ts", "changed\n");
    put("b.ts", "changed\n");
  }), ["frozen_file_changed a.ts"]);
});

const SETS = {
  "espalier/migrations/[num=0000][ord=00]_[table=a+].sql.mjs": `${RULE}export const groups = { set: { by: ["num", "table"], sealed: true, description: "a set", guidance: "" } };\n`,
  "migrations/000101_users.sql": "a\n",
  "migrations/000201_orders.sql": "a\n",
};

test("a sealed grouping admits no group in or out, and its groups admit new files", async () => {
  assert.deepEqual(await compare(SETS, (put) => {
    put("migrations/000102_users.sql", "b\n");
    put("migrations/000201_orders.sql", "b\n");
  }), []);
  assert.deepEqual(await compare(SETS, (put, remove) => {
    put("migrations/000301_items.sql", "a\n");
    put("migrations/000302_items.sql", "a\n");
    remove("migrations/000201_orders.sql");
  }), ["sealed_collection_changed migrations/000201_orders.sql", "sealed_collection_changed migrations/000301_items.sql", "sealed_collection_changed migrations/000302_items.sql"]);
});

test("a sealed declared group admits no file in or out, while other groups stay open", async () => {
  const sealed = {
    "espalier/migrations/[num=0000][ord=00]_[table=a+].sql.mjs": `${RULE}export const groups = { set: { by: ["num", "table"], description: "a set", guidance: "" } };\n`,
    "espalier/migrations/0001[ord=00]_users.sql.mjs": 'export const instanceOf = "[num=0000][ord=00]_[table=a+].sql.mjs"; export const description = "users"; export const guidance = ""; export const sealed = true;\n',
    "migrations/000101_users.sql": "a\n",
    "migrations/000201_orders.sql": "a\n",
  };
  assert.deepEqual(await compare(sealed, (put) => {
    put("migrations/000101_users.sql", "b\n");
    put("migrations/000202_orders.sql", "a\n");
    put("migrations/000301_items.sql", "a\n");
  }), []);
  assert.deepEqual(await compare(sealed, (put) => {
    put("migrations/000102_users.sql", "a\n");
  }), ["sealed_collection_changed migrations/000102_users.sql"]);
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

test("a group a named instance declares is its directory's to allow, whatever locks the grouping", async () => {
  const base = FEATURES(`${RULE}export const locked = true; export const groups = { step: { by: ["num"], abstract: true } };\n`, {
    "espalier/features/[feature]/steps/0001_[t=a+].sql.mjs": STEP("first"),
  });
  const declare = (put: (name: string, contents: string) => void): void => {
    put("espalier/features/checkout/steps/0002_[t=a+].sql.mjs", STEP("checkout's second"));
    put("features/checkout/steps/0002_a.sql", "a\n");
  };
  assert.deepEqual(await compare(base, declare), []);
  assert.deepEqual(await compare({ ...base, "espalier/features/ESPALIER.mjs": "export const locked = true;\n" }, declare),
    ["locked_directory_changed espalier/features/checkout/steps/0002_[t=a+].sql.mjs"]);
});

test("a seal an instance adds to an inherited grouping holds only its own files", async () => {
  const base = FEATURES(`${RULE}export const groups = { step: { by: ["num"] } };\n`, {
    "espalier/features/checkout/steps/[num=0000]_[t=a+].sql.mjs": "export const groups = { step: { sealed: true } };\n",
  });
  assert.deepEqual(await compare(base, (put) => {
    put("features/checkout/steps/0001_b.sql", "a\n");
    put("features/checkout/steps/0002_a.sql", "a\n");
    put("features/orders/steps/0002_a.sql", "a\n");
  }), ["sealed_collection_changed features/checkout/steps/0002_a.sql"]);
});

test("an instance's own declaration of a group answers before the contract's", async () => {
  const base = FEATURES(`${RULE}export const groups = { step: { by: ["num"] } };\n`, {
    "espalier/features/[feature]/steps/0001_[t=a+].sql.mjs": STEP("first", " export const frozen = true;"),
    "espalier/features/checkout/steps/0001_[t=a+].sql.mjs": STEP("checkout's first", " export const frozen = false;"),
  });
  assert.deepEqual(await compare(base, (put) => {
    put("features/checkout/steps/0001_a.sql", "b\n");
    put("features/orders/steps/0001_a.sql", "b\n");
  }), ["frozen_file_changed features/orders/steps/0001_a.sql"]);
});

test("the base's rule modules import a package installed above the project as well as one beside it", async () => {
  // A workspace: npm installs most packages in the repository's node_modules
  // and those whose versions differ in the workspace's own.
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-locks-"));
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
// both sides, since the installed espalier reads both, so its locks, freezes
// and seals compare as any directory's do.
test("a directory only its directory module declares keeps its lock, freeze and seal against a base", async () => {
  const vendor = {
    "espalier/main.ts.mjs": RULE,
    "main.ts": "",
    "espalier/vendor/ESPALIER.mjs": 'export const description = "vendored"; export const locked = true; export const frozen = true; export const sealed = true;\n',
    "vendor/a.txt": "a\n",
  };
  assert.deepEqual(await compare(vendor, (put) => {
    put("main.ts", "// edited\n");
  }), []);
  assert.deepEqual(await compare(vendor, (put) => {
    put("espalier/vendor/[file].txt.mjs", RULE);
  }), ["locked_directory_changed espalier/vendor/[file].txt.mjs"]);
  // Nothing owns vendor/a.txt: a seal holds every file beneath it, owned or
  // not, and a freeze only the files something owns, as in any directory.
  assert.deepEqual(await compare(vendor, (put) => {
    put("vendor/a.txt", "b\n");
    put("vendor/b.txt", "b\n");
  }), ["sealed_collection_changed vendor/b.txt"]);
  assert.deepEqual(await compare({ ...vendor, "espalier/vendor/[file].txt.mjs": RULE }, (put) => {
    put("vendor/a.txt", "b\n");
    put("vendor/b.txt", "b\n");
  }), ["frozen_file_changed vendor/a.txt", "sealed_collection_changed vendor/b.txt"]);
});

/**
 * A history for `lint.bases`: a release tagged `v1` with a frozen migration,
 * then each step committed in turn. Returns the repository root.
 */
function history(script: string, steps: Array<(put: (name: string, contents: string) => void) => void>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-bases-"));
  const put = (name: string, contents: string) => {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), contents);
  };
  const commit = (message: string) => {
    git(root, "add", "-A");
    git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", message);
  };
  put("espalier.config.yaml", "root: espalier\nignoreFiles: []\nskip: []\nlint:\n  bases: tools/bases.mjs\n");
  put(".espalierignore", ".git\ntools\n");
  put("tools/bases.mjs", script);
  put("espalier/migrations/[num=0000]_[name=a+].sql.mjs", `${RULE}export const frozen = true;\n`);
  put("migrations/0001_users.sql", "a\n");
  git(root, "init", "-q");
  commit("release");
  git(root, "tag", "v1");
  steps.forEach((step, index) => {
    step(put);
    commit(`step ${index}`);
  });
  return root;
}

/** The previous release, found the way a project's own script would find it. */
const LAST_TAG = `import { execFileSync } from "node:child_process";
export default ({ base, root }) => [base, execFileSync("git", ["describe", "--tags", "--abbrev=0", base], { cwd: root, encoding: "utf8" }).trim()];
`;

test("lint.bases checks against every revision its module returns, so an unfreeze and an edit in two changes are caught", async () => {
  const unfreeze = (put: (name: string, contents: string) => void) => put("espalier/migrations/[num=0000]_[name=a+].sql.mjs", RULE);
  const edit = (put: (name: string, contents: string) => void) => put("migrations/0001_users.sql", "b\n");
  const root = history(LAST_TAG, [unfreeze, edit]);
  try {
    const issues = await check({ cwd: root, jobs: 1, base: "HEAD~1" });
    assert.deepEqual(issues.map((issue) => [issue.code, issue.path, issue.metadata["base"]]), [["frozen_file_changed", "migrations/0001_users.sql", "v1"]]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  // Without the module, the named revision is the only base, as before.
  const plain = history('export default ({ base }) => [base];\n', [unfreeze, edit]);
  try {
    assert.deepEqual(await check({ cwd: plain, jobs: 1, base: "HEAD~1" }), []);
  } finally {
    rmSync(plain, { recursive: true, force: true });
  }
});

test("the lint.bases module is the base's copy, so a change cannot choose what it is judged against", async () => {
  const root = history(LAST_TAG, [
    (put) => put("espalier/migrations/[num=0000]_[name=a+].sql.mjs", RULE),
  ]);
  try {
    // The working tree weakens the module and edits the migration together.
    writeFileSync(path.join(root, "tools/bases.mjs"), "export default ({ base }) => [base];\n");
    writeFileSync(path.join(root, "migrations/0001_users.sql"), "b\n");
    const issues = await check({ cwd: root, jobs: 1, base: "HEAD" });
    assert.deepEqual(issues.map((issue) => [issue.code, issue.metadata["base"]]), [["frozen_file_changed", "v1"]]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a lint.bases module that fails, or returns no revisions or something else, stops the run", async () => {
  for (const [script, said] of [
    ['export default () => { throw new Error("no tags"); };\n', /failed: no tags/],
    ["export const bases = [];\n", /no default export that is a function/],
    ["export default () => [];\n", /returned no revisions/],
    ['export default () => ["HEAD", 1];\n', /an array of revisions/],
  ] as const) {
    const root = history(script, []);
    try {
      await assert.rejects(check({ cwd: root, jobs: 1, base: "HEAD" }), (cause: { code: string; message: string }) => {
        assert.equal(cause.code, "invalid_bases");
        assert.match(cause.message, said);
        assert.match(cause.message, /tools\/bases\.mjs, as of HEAD/);
        return true;
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("under locks, changing lint.bases or the module it names is a locked configuration change", async () => {
  const lockedBase = {
    "espalier/ESPALIER.mjs": "export const locked = true;\n",
    "espalier/main.ts.mjs": RULE,
    "main.ts": "",
    "tools/bases.mjs": "export default ({ base }) => [base];\n",
    ".espalierignore": "tools\n",
  };
  const config = "root: espalier\nignoreFiles: []\nskip: []\nlint:\n  bases: tools/bases.mjs\n";
  assert.deepEqual(await compare(lockedBase, (put) => {
    put("tools/bases.mjs", "export default ({ base }) => [base]; // edited\n");
  }, config), ["locked_config_changed espalier.config.yaml"]);
  assert.deepEqual(await compare(lockedBase, (put) => {
    put("espalier.config.yaml", "root: espalier\nignoreFiles: []\nskip: []\n");
  }, config), ["locked_config_changed espalier.config.yaml"]);
  // Without a lock in force, the module is the project's to change.
  const { "espalier/ESPALIER.mjs": _lock, ...unlocked } = lockedBase;
  assert.deepEqual(await compare(unlocked, (put) => {
    put("tools/bases.mjs", "export default ({ base }) => [base]; // edited\n");
  }, config), []);
});
