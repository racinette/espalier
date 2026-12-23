// Checking layered rule trees against a base git revision. docs/LOCKS.MD
// "Checking against a base revision".

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check } from "../src/api.js";

const cli = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), "dist", "src", "cli.js");

function withTemp(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "espalier-layers-locks-"));
  return body(dir).finally(() => rmSync(dir, { recursive: true, force: true }));
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
}

function git(cwd: string, args: string[]): void {
  const res = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
}

function initRepo(dir: string): void {
  git(dir, ["init", "-b", "main"]);
  git(dir, ["add", "."]);
  git(dir, ["commit", "-m", "initial"]);
}

function baseFrameworkPackage(appDir: string): void {
  writeFiles(appDir, {
    ".gitignore": ".git/\nnode_modules/\n",
    "node_modules/@scope/fw/package.json": JSON.stringify({
      name: "@scope/fw",
      type: "module",
      exports: { "./espalier": "./espalier.config.yaml" },
    }),
    "node_modules/@scope/fw/espalier.config.yaml": "root: espalier\nignoreFiles:\n  - .gitignore\nskip: []\n",
    "node_modules/@scope/fw/espalier/ESPALIER.mjs": `export const locked = true;\nexport const guidance = "Locked base.";\n`,
    "node_modules/@scope/fw/espalier/src/app/main.ts.mjs": `export const description = "entry";\n`,
    "node_modules/@scope/fw/espalier/src/features/ESPALIER.mjs": `export const locked = false;\n`,
    "node_modules/@scope/fw/espalier/src/features/[feature]/ESPALIER.mjs": `export const locked = true;\nexport const abstract = true;\n`,
    "node_modules/@scope/fw/espalier/src/features/[feature]/index.ts.mjs": `export const description = "feature entry";\n`,
  });
}

test("deleting extends in espalier.config.yaml is flagged as locked_config_changed", async () => {
  await withTemp(async (dir) => {
    baseFrameworkPackage(dir);
    writeFiles(dir, {
      "espalier.config.yaml": `name: app\nextends: "@scope/fw/espalier"\n`,
      "src/app/main.ts": "",
    });
    initRepo(dir);

    // Replace config dropping extends (and adding a permissive local espalier)
    writeFiles(dir, {
      "espalier.config.yaml": "name: app\nroot: espalier\nignoreFiles:\n  - .gitignore\nskip: []\n",
      "espalier/src/app/main.ts.mjs": "export const description = 'unrestricted';\n",
    });

    const issues = await check({ cwd: dir, base: "HEAD", jobs: 1 });
    assert.ok(
      issues.some((i) => i.code === "locked_config_changed" && i.path === "espalier.config.yaml"),
      `expected locked_config_changed, got ${JSON.stringify(issues.map((i) => ({ path: i.path, code: i.code })))}`,
    );
  });
});

test("an overlay on a locked base is the project's to add, edit and remove, unless the project locks it", async () => {
  const overlays = {
    "espalier/ESPALIER.mjs": `export const guidance = "Root guidance.";\n`,
    "espalier/src/app/main.ts.mjs": `export const guidance = "Rule guidance.";\n`,
    "espalier/src/app/ESPALIER.mjs": `export const guidance = "New dir module in locked base dir.";\n`,
  };
  await withTemp(async (dir) => {
    baseFrameworkPackage(dir);
    writeFiles(dir, {
      "espalier.config.yaml": `name: app\nextends: "@scope/fw/espalier"\n`,
      "src/app/main.ts": "",
    });
    initRepo(dir);
    const issues = async (): Promise<string[]> => (await check({ cwd: dir, base: "HEAD", jobs: 1 })).map((issue) => `${issue.path}: ${issue.code}`).sort();
    const commit = (): void => { git(dir, ["add", "."]); git(dir, ["commit", "-m", "next"]); };

    writeFiles(dir, overlays);
    assert.deepEqual(await issues(), []);
    commit();
    writeFiles(dir, { "espalier/ESPALIER.mjs": `export const guidance = "Edited.";\n` });
    rmSync(path.join(dir, "espalier/src/app/main.ts.mjs"));
    assert.deepEqual(await issues(), []);
    commit();

    // The project's own lock is a policy change, and then asks for each.
    writeFiles(dir, { "espalier/ESPALIER.mjs": `export const locked = true;\n` });
    assert.deepEqual(await issues(), ["espalier/ESPALIER.mjs: lock_changed"]);
    commit();
    writeFiles(dir, {
      "espalier/ESPALIER.mjs": `export const locked = true;\nexport const guidance = "Edited again.";\n`,
      "espalier/src/app/main.ts.mjs": overlays["espalier/src/app/main.ts.mjs"],
    });
    rmSync(path.join(dir, "espalier/src/app/ESPALIER.mjs"));
    assert.deepEqual(await issues(), [
      "espalier/ESPALIER.mjs: locked_module_changed",
      "espalier/src/app/ESPALIER.mjs: locked_module_changed",
      "espalier/src/app/main.ts.mjs: locked_module_changed",
    ]);
  });
});

test("adding a local instanceOf declaration in a reopened base directory passes lint --base", async () => {
  await withTemp(async (dir) => {
    baseFrameworkPackage(dir);
    writeFiles(dir, {
      "espalier.config.yaml": `name: app\nextends: "@scope/fw/espalier"\n`,
      "src/app/main.ts": "",
    });
    initRepo(dir);

    writeFiles(dir, {
      "espalier/src/features/Billing/ESPALIER.mjs": `export const instanceOf = "../[feature]";\nexport const description = "billing";\n`,
      "src/features/Billing/index.ts": "export const ok = true;\n",
    });

    const issues = await check({ cwd: dir, base: "HEAD", jobs: 1 });
    assert.deepEqual(issues, []);
  });
});

test("nested monorepo project with relative extends resolves base commit cleanly in lint --base", async () => {
  await withTemp(async (dir) => {
    writeFiles(dir, {
      "packages/framework/espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\n",
      "packages/framework/espalier/ESPALIER.mjs": `export const locked = true;\nexport const guidance = "V1 framework.";\n`,
      "packages/framework/espalier/src/main.ts.mjs": `export const description = "entry";\n`,
      "packages/app/espalier.config.yaml": "name: app\nextends: ../../packages/framework\n",
      "packages/app/src/main.ts": "",
    });
    initRepo(dir);

    const appDir = path.join(dir, "packages/app");
    const clean = await check({ cwd: appDir, base: "HEAD", jobs: 1 });
    assert.deepEqual(clean, []);

    // Edit locked framework base file in the monorepo working tree
    writeFileSync(
      path.join(dir, "packages/framework/espalier/ESPALIER.mjs"),
      `export const locked = true;\nexport const guidance = "V2 framework.";\n`,
    );
    const issues = await check({ cwd: appDir, base: "HEAD", jobs: 1 });
    assert.ok(
      issues.some((i) => i.code === "locked_module_changed" && i.path === "espalier/ESPALIER.mjs"),
      `expected locked_module_changed on base edit, got ${JSON.stringify(issues)}`,
    );
  });
});

// --- Each layer by its own locks -----------------------------------------

type Files = Record<string, string | null>;
const LOCKED = "export const locked = true;\n";
const INERT = `export const guidance = "";\n`;
const CONTRACT = "src/[contract@Pascal]";
const config = (extended: string | null, extra = ""): string => `name: x\n${extended === null ? "" : `extends: ${extended}\n`}ignoreFiles: []\nskip: []\n${extra}`;
/** A chain in one repository, `l0` to the project in `app`. */
const BASE: Files = {
  "l0/espalier.config.yaml": config(null),
  "l0/espalier/src/ESPALIER.mjs": LOCKED,
  [`l0/espalier/${CONTRACT}/ESPALIER.mjs`]: INERT,
  [`l0/espalier/${CONTRACT}/main.tolk.mjs`]: INERT,
  "app/espalier.config.yaml": config("../l0"),
  "app/src/Vault/main.tolk": "",
};
const PROJECT_LOCK: Files = { "app/espalier/ESPALIER.mjs": LOCKED };

/** Writes the first step and commits it, then reports what each later one shows against the one before. */
async function steps(first: Files, ...later: Array<[change: Files, expected: string[]]>): Promise<void> {
  await withTemp(async (dir) => {
    const write = (files: Files): void => {
      for (const [file, text] of Object.entries(files)) {
        if (text === null) rmSync(path.join(dir, file), { recursive: true });
        else writeFiles(dir, { [file]: text });
      }
    };
    write(first);
    initRepo(dir);
    for (const [change, expected] of later) {
      write(change);
      assert.deepEqual(await against(dir, "HEAD"), [...expected].sort());
      git(dir, ["add", "-A"]);
      git(dir, ["commit", "--allow-empty", "-m", "step"]);
    }
  });
}

/** Each issue `lint --base` adds, with the module that locked and, for a base's, the file. */
async function against(dir: string, base: string): Promise<string[]> {
  const issues = await check({ cwd: path.join(dir, "app"), base, jobs: 1 });
  return issues.filter((issue) => issue.metadata?.["base"] !== undefined).map(({ path: at, code, metadata = {} }) => {
    const by = metadata["lockedBy"] ?? metadata["frozenBy"] ?? metadata["sealedBy"];
    return `${at}: ${code}${by === null || by === undefined ? "" : ` by ${[by].flat().join()}`}${metadata["source"] === undefined ? "" : ` in ${String(metadata["source"])}`}`;
  }).sort();
}

test("an instance is added, edited and removed freely under a base's lock, and asked for under the project's", async () => {
  const vault = "app/espalier/src/Vault/ESPALIER.mjs";
  const main = "app/espalier/src/Vault/main.tolk.mjs";
  const add: Files = { [vault]: INERT, [main]: INERT };
  const edit: Files = { [vault]: `export const description = "the vault";\n` };
  await steps(BASE, [add, []], [edit, []], [{ [vault]: null }, []], [{ [main]: null }, []]);
  await steps({ ...BASE, ...PROJECT_LOCK },
    [add, ["espalier/src/Vault/ESPALIER.mjs: locked_directory_changed by ESPALIER.mjs", "espalier/src/Vault/main.tolk.mjs: locked_directory_changed by ESPALIER.mjs"]],
    [edit, ["espalier/src/Vault/ESPALIER.mjs: locked_module_changed by ESPALIER.mjs"]],
    // The directory module goes, and the file that stays keeps it an instance.
    [{ [vault]: null }, ["espalier/src/Vault/ESPALIER.mjs: locked_module_changed by ESPALIER.mjs"]],
    [{ [main]: null }, ["espalier/src/Vault/main.tolk.mjs: locked_module_changed by ESPALIER.mjs"]],
    // A path the base declares is an overlay on it, not a new module.
    [{ [`app/espalier/${CONTRACT}/main.tolk.mjs`]: INERT }, [`espalier/${CONTRACT}/main.tolk.mjs: locked_module_changed by ESPALIER.mjs`]],
  );
  // One directory the project locks, and another it leaves.
  await steps({ ...BASE, "app/espalier/src/Vault/ESPALIER.mjs": LOCKED },
    [{ [main]: INERT, "app/espalier/src/Safe/ESPALIER.mjs": INERT }, ["espalier/src/Vault/main.tolk.mjs: locked_directory_changed by src/Vault/ESPALIER.mjs"]]);
});

test("a locked export is compared in its own layer, beside another layer's at the same path", async () => {
  const at = "espalier/src/ESPALIER.mjs";
  await steps(BASE,
    // The merged export stays true throughout.
    [{ [`app/${at}`]: LOCKED }, [`${at}: lock_changed`]],
    [{ [`app/${at}`]: INERT }, [`${at}: lock_changed`, `${at}: locked_module_changed by src/ESPALIER.mjs`]],
    // Both layers change theirs at once, and each is reported.
    [{ [`app/${at}`]: LOCKED, [`l0/${at}`]: INERT }, [`${at}: lock_changed`, `${at}: lock_changed in ../l0/${at}`, `${at}: locked_module_changed by src/ESPALIER.mjs in ../l0/${at}`]],
    // An unlocked base locks, and a project's overlay in the same change is free.
    [{ [`l0/${at}`]: LOCKED, [`app/${at}`]: null }, [`${at}: lock_changed`, `${at}: lock_changed in ../l0/${at}`, `${at}: locked_module_changed by src/ESPALIER.mjs`]],
  );
  await steps({ ...BASE, [`l0/${at}`]: INERT, "app/espalier/src/Vault/ESPALIER.mjs": INERT },
    [{ [`l0/${at}`]: LOCKED, "app/espalier/src/Vault/ESPALIER.mjs": LOCKED + INERT, "app/espalier/src/Safe/ESPALIER.mjs": INERT },
      [`${at}: lock_changed in ../l0/${at}`, "espalier/src/Vault/ESPALIER.mjs: lock_changed"]]);
});

test("a base in the same repository answers to the bases' locks, with or without an overlay on the module", async () => {
  const rule = `espalier/${CONTRACT}/main.tolk.mjs`;
  const changed = `${rule}: locked_module_changed by src/ESPALIER.mjs in ../l0/${rule}`;
  await steps(BASE, [{ [`l0/${rule}`]: `export const guidance = "2";\n` }, [changed]]);
  await steps({ ...BASE, [`app/${rule}`]: INERT },
    [{ [`l0/${rule}`]: `export const guidance = "2";\n`, [`app/${rule}`]: `export const guidance = "3";\n` }, [changed]]);
  await steps(BASE, [{ "l0/espalier/src/[name].css.mjs": INERT }, ["espalier/src/[name].css.mjs: locked_directory_changed by src/ESPALIER.mjs in ../l0/espalier/src/[name].css.mjs"]]);
  // The project's lock is not the base's: an open base stays open.
  await steps({ ...BASE, ...PROJECT_LOCK, "l0/espalier/src/ESPALIER.mjs": INERT }, [{ [`l0/${rule}`]: `export const guidance = "2";\n` }, []]);
});

test("the middle layer of a chain answers to its own lock and those above it, and not to one beneath", async () => {
  const middle = (extra: Files = {}): Files => ({ ...BASE, "l1/espalier.config.yaml": config("../l0"), "app/espalier.config.yaml": config("../l1"), "l1/espalier/src/Vault/ESPALIER.mjs": INERT, ...extra });
  const vault = "espalier/src/Vault/ESPALIER.mjs";
  const edit: Files = { [`l1/${vault}`]: `export const guidance = "2";\n` };
  await steps(middle(), [edit, []]);
  await steps(middle({ "l1/espalier/ESPALIER.mjs": LOCKED }), [edit, [`${vault}: locked_module_changed by ESPALIER.mjs in ../l1/${vault}`]]);
  // A last layer's lock holds the open one it is built on.
  await steps(middle({ "l0/espalier/src/ESPALIER.mjs": INERT, "l1/espalier/ESPALIER.mjs": LOCKED }),
    [{ [`l0/espalier/${CONTRACT}/main.tolk.mjs`]: `export const guidance = "2";\n` },
      [`espalier/${CONTRACT}/main.tolk.mjs: locked_module_changed by ESPALIER.mjs in ../l0/espalier/${CONTRACT}/main.tolk.mjs`]]);
  // It cannot drop the layer beneath it, or move its rule tree or addons, unseen.
  await steps(middle(),
    [{ "l1/espalier.config.yaml": config(null), "l1/espalier/src/Vault/main.tolk.mjs": INERT }, ["../l1/espalier.config.yaml: locked_config_changed by src/ESPALIER.mjs"]]);
  await steps(middle(),
    [{ "l1/espalier.config.yaml": config("../l0", "addons: ./addons.mjs\n"), "l1/addons.mjs": "export default {};\n" }, ["../l1/espalier.config.yaml: locked_config_changed by src/ESPALIER.mjs"]]);
});

test("a module moved between layers is a change in each whose locks cover it", async () => {
  const at = "espalier/src/Vault/ESPALIER.mjs";
  const project: Files = { ...BASE, [`app/${at}`]: INERT };
  const move: Files = { [`app/${at}`]: null, [`l0/${at}`]: `export const instanceOf = "../[contract@Pascal]";\n` };
  const arrived = `${at}: locked_module_changed by src/ESPALIER.mjs in ../l0/${at}`;
  await steps(project, [move, [arrived]], [{ [`l0/${at}`]: null, [`app/${at}`]: INERT }, [arrived]]);
  await steps({ ...project, ...PROJECT_LOCK }, [move, [arrived, `${at}: locked_module_changed by ESPALIER.mjs`]]);
});

test("starting or stopping to extend is one change to the configuration, and the project's modules keep their own locks", async () => {
  const alone: Files = {
    ...BASE, "app/espalier.config.yaml": config(null), "app/espalier/own/ESPALIER.mjs": LOCKED, "app/espalier/own/a.ts.mjs": INERT,
    "app/espalier/src/Vault/main.tolk.mjs": INERT,
  };
  await steps(alone,
    [{ "app/espalier.config.yaml": config("../l0"), "app/espalier/own/a.ts.mjs": `export const guidance = "2";\n` },
      ["espalier.config.yaml: locked_config_changed by own/ESPALIER.mjs", "espalier/own/a.ts.mjs: locked_module_changed by own/ESPALIER.mjs"]],
    [{ "app/espalier.config.yaml": config(null), "app/espalier/own/a.ts.mjs": INERT },
      ["espalier.config.yaml: locked_config_changed by own/ESPALIER.mjs,src/ESPALIER.mjs", "espalier/own/a.ts.mjs: locked_module_changed by own/ESPALIER.mjs"]],
  );
  // With no lock in force there is nothing to ask for.
  await steps({ ...alone, "app/espalier/own/ESPALIER.mjs": INERT }, [{ "app/espalier.config.yaml": config("../l0") }, []]);
});

test("imported files, computed imports and addons follow the layer whose module reads them", async () => {
  const importing = (from: string): string => `import "${from}/tools/help.mjs";\n${INERT}`;
  const files: Files = {
    ...BASE,
    [`l0/espalier/${CONTRACT}/main.tolk.mjs`]: importing("../../.."), "l0/tools/help.mjs": "export const a = 1;\n",
    "l0/espalier.config.yaml": config(null, "addons: ./addons.mjs\n"), "l0/addons.mjs": "export default {};\n",
    "app/espalier/src/Vault/main.tolk.mjs": importing("../../.."), "app/tools/help.mjs": "export const a = 1;\n",
    "app/espalier.config.yaml": config("../l0", "addons: ./addons.mjs\n"), "app/addons.mjs": "export default {};\n",
  };
  const edit: Files = {
    "l0/tools/help.mjs": "export const a = 2;\n", "app/tools/help.mjs": "export const a = 2;\n",
    "l0/addons.mjs": "export default { };\n", "app/addons.mjs": "export default { };\n",
  };
  const bases = ["../l0/addons.mjs: locked_module_changed by src/ESPALIER.mjs", "../l0/tools/help.mjs: locked_module_changed by src/ESPALIER.mjs"];
  await steps(files, [edit, bases]);
  await steps({ ...files, ...PROJECT_LOCK }, [edit, [...bases, "addons.mjs: locked_module_changed by ESPALIER.mjs", "tools/help.mjs: locked_module_changed by ESPALIER.mjs"]]);

  const computed = `const at = "./x.mjs";\nexport const load = () => import(at);\n`;
  const untraceable: Files = { "l0/tools/help.mjs": computed, "app/tools/help.mjs": computed };
  const rule = `espalier/${CONTRACT}/main.tolk.mjs`;
  const inBase = ["../l0/tools/help.mjs: locked_module_changed by src/ESPALIER.mjs", `${rule}: untraceable_import by src/ESPALIER.mjs in ../l0/${rule}`];
  await steps(files, [untraceable, inBase]);
  await steps({ ...files, ...PROJECT_LOCK }, [untraceable, [...inBase, "tools/help.mjs: locked_module_changed by ESPALIER.mjs", "espalier/src/Vault/main.tolk.mjs: untraceable_import by ESPALIER.mjs"]]);
});

test("a freeze or seal of a base's contract holds an instance the project leaves implicit, with or without its module", async () => {
  const closed: Files = { ...BASE, [`l0/espalier/${CONTRACT}/ESPALIER.mjs`]: "export const frozen = true;\nexport const sealed = true;\n", [`l0/espalier/${CONTRACT}/[part].md.mjs`]: INERT };
  const by = `${CONTRACT}/ESPALIER.mjs`;
  const change: Files = { "app/src/Vault/main.tolk": "changed", "app/src/Vault/a.md": "" };
  const expected = [`src/Vault/main.tolk: frozen_file_changed by ${by}`, `src/Vault/a.md: sealed_collection_changed by ${by}`];
  for (const declared of [{}, { "app/espalier/src/Vault/main.tolk.mjs": INERT }, { "app/espalier/src/Vault/ESPALIER.mjs": INERT }] as Files[]) {
    await steps({ ...closed, ...declared }, [change, expected]);
    // Declaring it in the same change, or no longer, does not let it out.
    await steps({ ...closed, ...declared }, [{ ...change, "app/espalier/src/Vault/a.md.mjs": INERT, ...Object.fromEntries(Object.keys(declared).map((file) => [file, null])) }, expected]);
  }
  await steps({ ...closed, "app/espalier/src/Vault/main.tolk.mjs": INERT, "app/src/Vault/a.md": "" }, [{ "app/src/Vault/a.md": null }, [
    `src/Vault/a.md: frozen_file_changed by ${by}`, `src/Vault/a.md: sealed_collection_changed by ${by}`]]);
});

test("several bases each answer by the project's locks of their own revision", async () => {
  await withTemp(async (dir) => {
    const overlay = "app/espalier/src/Vault/ESPALIER.mjs";
    writeFiles(dir, { ...BASE, ...PROJECT_LOCK, [overlay]: INERT, "app/espalier.config.yaml": config("../l0", "lint:\n  bases: ./bases.mjs\n"),
      "app/bases.mjs": `export default ({ base }) => [base, "release"];\n` } as Record<string, string>);
    initRepo(dir);
    git(dir, ["tag", "release"]);
    writeFiles(dir, { "app/espalier/ESPALIER.mjs": INERT });
    git(dir, ["commit", "-am", "unlock"]);
    writeFiles(dir, { [overlay]: `export const guidance = "2";\n`, [`l0/espalier/${CONTRACT}/main.tolk.mjs`]: `export const guidance = "2";\n` });
    assert.deepEqual(await against(dir, "HEAD"), [
      "espalier/ESPALIER.mjs: lock_changed", "espalier/ESPALIER.mjs: locked_module_changed by ESPALIER.mjs",
      "espalier/src/Vault/ESPALIER.mjs: locked_module_changed by ESPALIER.mjs",
      `espalier/${CONTRACT}/main.tolk.mjs: locked_module_changed by src/ESPALIER.mjs in ../l0/espalier/${CONTRACT}/main.tolk.mjs`,
    ].sort());
  });
});

test("a base installed as a package keeps its own packages, bases module and addons out of the check", async () => {
  await withTemp(async (dir) => {
    baseFrameworkPackage(dir);
    writeFiles(dir, {
      "node_modules/@scope/fw/espalier.config.yaml": "root: espalier\nignoreFiles:\n  - .gitignore\nskip: []\naddons: ./addons.mjs\nlint:\n  bases: ./bases.mjs\n",
      "node_modules/@scope/fw/addons.mjs": "export default {};\n",
      "node_modules/@scope/fw/bases.mjs": "export default ({ base }) => [base];\n",
      "espalier.config.yaml": `name: app\nextends: "@scope/fw/espalier"\n`,
      "src/app/main.ts": "",
    });
    initRepo(dir);
    writeFiles(dir, { "espalier/src/app/main.ts.mjs": INERT });
    assert.deepEqual(await check({ cwd: dir, base: "HEAD", jobs: 1 }), []);
  });
});

test("a base in the same repository may enclose the project, and may have packages of its own", async () => {
  await steps({
    "espalier.config.yaml": config(null), "espalier/src/ESPALIER.mjs": LOCKED, "espalier/src/main.ts.mjs": INERT,
    "app/espalier.config.yaml": config(".."), "app/src/main.ts": "",
  }, [{ "espalier/src/main.ts.mjs": `export const guidance = "2";\n` }, ["espalier/src/main.ts.mjs: locked_module_changed by src/ESPALIER.mjs in ../espalier/src/main.ts.mjs"]]);
  await steps({
    ...BASE, ".gitignore": "node_modules/\n",
    "l0/node_modules/words/package.json": JSON.stringify({ name: "words", type: "module", exports: "./index.js" }),
    "l0/node_modules/words/index.js": `export const text = "words";\n`,
    [`l0/espalier/${CONTRACT}/main.tolk.mjs`]: `import { text } from "words";\nexport const guidance = text;\n`,
  }, [{ "app/espalier/src/Vault/main.tolk.mjs": INERT }, []]);
});

test("a guard in a project that extends a locked base holds the project's modules until it is lifted", async () => {
  await withTemp(async (dir) => {
    writeFiles(dir, { ...BASE, "app/espalier/src/Safe/ESPALIER.mjs": INERT, "app/src/Safe/main.tolk": "" } as Record<string, string>);
    initRepo(dir);
    const app = path.join(dir, "app");
    const run = (...args: string[]): void => {
      const result = spawnSync(process.execPath, [cli, ...args], { cwd: app, encoding: "utf8" });
      assert.equal(result.status, 0, result.stdout + result.stderr);
    };
    run("guard", "--close", ".", "--open", "src/Vault/", "--no-build");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "guard"]);
    assert.deepEqual(await against(dir, "HEAD"), []);
    // The opening holds; the rest does not change, the base's contracts and the espalier included.
    writeFiles(dir, {
      "app/src/Vault/main.tolk": "work", "app/src/Safe/main.tolk": "work", "app/src/Other/main.tolk": "",
      "app/espalier/src/Safe/ESPALIER.mjs": `export const guidance = "2";\n`, "app/espalier/src/Vault/main.tolk.mjs": INERT,
    });
    assert.deepEqual(await against(dir, "HEAD"), [
      "espalier/src/Safe/ESPALIER.mjs: locked_module_changed by ESPALIER.mjs",
      "espalier/src/Vault/main.tolk.mjs: locked_directory_changed by ESPALIER.mjs",
      "src/Other/main.tolk: sealed_collection_changed by ESPALIER.mjs",
      "src/Safe/main.tolk: frozen_file_changed by ESPALIER.mjs",
    ]);
    git(dir, ["checkout", "."]);
    run("unguard", "--no-build");
  });
});

// --- A base upgraded since the revision ----------------------------------

/** What a project extends as a package, whose new version is installed for the revision too. */
async function upgraded(v1: Files, v2: Files, project: Files, body: (dir: string, issues: () => Promise<string[]>) => Promise<void>): Promise<void> {
  await withTemp(async (dir) => {
    const install = (rules: Files): void => {
      rmSync(path.join(dir, "node_modules"), { recursive: true, force: true });
      writeFiles(dir, {
        "node_modules/fw/package.json": JSON.stringify({ name: "fw", type: "module", exports: { "./espalier": "./espalier.config.yaml" } }),
        "node_modules/fw/espalier.config.yaml": config(null),
        ...Object.fromEntries(Object.entries(rules).map(([module, text]) => [`node_modules/fw/espalier/${module}`, text!])),
      });
    };
    install(v1);
    writeFiles(dir, { ".gitignore": ".git/\nnode_modules/\n", "espalier.config.yaml": `name: x\nextends: fw/espalier\nignoreFiles: [.gitignore]\nskip: []\n`, ...project } as Record<string, string>);
    initRepo(dir);
    assert.deepEqual((await check({ cwd: dir, base: "HEAD", jobs: 1 })), []);
    install(v2);
    await body(dir, async () => (await check({ cwd: dir, base: "HEAD", jobs: 1 })).map((issue) => `${issue.path}: ${issue.code}`).sort());
  });
}

test("a revision is still read after an upgraded base locks what its overlay declared then", async () => {
  const sql = "migrations/[number=00000]_[name@snake].sql.mjs";
  const open: Files = { [sql]: "export const frozen = true;\n", "src/[name@kebab].ts.mjs": INERT };
  const locked: Files = { ...open, "migrations/ESPALIER.mjs": LOCKED, "src/ESPALIER.mjs": LOCKED };
  const thaw = `export const instanceOf = "[number=00000]_[name@snake].sql";\n`;
  const files: Files = { "migrations/00001_films.sql": "1", "migrations/00002_users.sql": "2", "espalier/migrations/00001_films.sql.mjs": `${thaw}export const frozen = false;\n` };

  // A thaw, which the change drops: the thawed file could be edited, and the frozen one not.
  await upgraded(open, locked, files, async (dir, issues) => {
    // The working tree is held to the lock.
    await assert.rejects(issues(), { code: "layer_weakens_base" });
    writeFiles(dir, { "espalier/migrations/00001_films.sql.mjs": thaw });
    assert.deepEqual(await issues(), []);
    writeFiles(dir, { "migrations/00001_films.sql": "changed", "migrations/00002_users.sql": "changed" });
    assert.deepEqual(await issues(), ["migrations/00002_users.sql: frozen_file_changed"]);
  });

  // The project's own locks at the revision still ask.
  await upgraded(open, locked, { ...files, "espalier/ESPALIER.mjs": LOCKED }, async (dir, issues) => {
    writeFiles(dir, { "espalier/migrations/00001_films.sql.mjs": thaw });
    assert.deepEqual(await issues(), ["espalier/migrations/00001_films.sql.mjs: locked_module_changed"]);
  });

  // A rule of the project's own, for a path the base admits nothing at.
  await upgraded(open, locked, { "espalier/src/Notes.md.mjs": "export const frozen = true;\n", "src/Notes.md": "1" }, async (dir, issues) => {
    await assert.rejects(issues(), { code: "locked_base_directory" });
    rmSync(path.join(dir, "espalier/src/Notes.md.mjs"));
    rmSync(path.join(dir, "src/Notes.md"));
    assert.deepEqual(await issues(), ["src/Notes.md: frozen_file_changed"]);
  });

  // A name that was the project's own and now follows a contract it does not fit.
  const contract: Files = { "lib/[part@Pascal]/main.ts.mjs": INERT };
  const own: Files = { "espalier/lib/Vault/other.ts.mjs": INERT, "espalier/lib/Vault/[any].md.mjs": INERT, "lib/Vault/other.ts": "" };
  await upgraded(contract, { ...contract, "lib/ESPALIER.mjs": LOCKED }, own, async (dir, issues) => {
    await assert.rejects(issues(), { code: "invalid_instance" });
    rmSync(path.join(dir, "espalier/lib"), { recursive: true });
    rmSync(path.join(dir, "lib/Vault/other.ts"));
    assert.deepEqual(await issues(), []);
  });
});

test("a revision that fails for a reason of its own still stops the run, and names that reason", async () => {
  const open: Files = { "src/[name@kebab].ts.mjs": INERT };
  // The new version sets a minimum the overlay at the revision lowers, locked or not.
  const minimum = "export const minMatches = 2;\n";
  for (const lock of [{}, { "src/ESPALIER.mjs": LOCKED }] as Files[]) {
    await upgraded(open, { "src/[name@kebab].ts.mjs": minimum, ...lock }, {
      "espalier/src/[name@kebab].ts.mjs": "export const minMatches = 1;\n", "espalier/src/Notes.md.mjs": INERT, "src/Notes.md": "", "src/a.ts": "", "src/b.ts": "",
    }, async (dir, issues) => {
      rmSync(path.join(dir, "espalier"), { recursive: true });
      rmSync(path.join(dir, "src/Notes.md"));
      await assert.rejects(issues(), (error: Error & { code: string; detail: Record<string, unknown> }) => {
        assert.deepEqual([error.code, error.detail["cause"]], ["base_unreadable", "layer_weakens_base"]);
        assert.match(error.message, /minMatches/);
        return true;
      });
    });
  }
});
