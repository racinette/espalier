// Checking layered rule trees against a base git revision. docs/LOCKS.MD
// "Checking against a base revision".

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
    "node_modules/@scope/fw/espalier/ESPALIER.mjs": `export const protection = "locked";\nexport const guidance = "Locked base.";\n`,
    "node_modules/@scope/fw/espalier/src/app/main.ts.mjs": `export const description = "entry";\n`,
    "node_modules/@scope/fw/espalier/src/features/ESPALIER.mjs": `export const protection = "open";\n`,
    "node_modules/@scope/fw/espalier/src/features/[feature]/ESPALIER.mjs": `export const protection = "locked";\nexport const abstract = true;\n`,
    "node_modules/@scope/fw/espalier/src/features/[feature]/index.ts.mjs": `export const description = "feature entry";\n`,
  });
}

test("deleting extends in espalier.config.yaml is flagged as locked_config_changed, whether or not the project locks its rules", async () => {
  for (const locked of [true, false]) await withTemp(async (dir) => {
    baseFrameworkPackage(dir);
    writeFiles(dir, {
      "espalier.config.yaml": `name: app\nextends: "@scope/fw/espalier"\n`,
      "src/app/main.ts": "",
      ...(locked ? { "espalier/ESPALIER.mjs": `export const protection = "locked";\n` } : {}),
    });
    initRepo(dir);

    // Replace config dropping extends (and adding a permissive local espalier)
    writeFiles(dir, {
      "espalier.config.yaml": "name: app\nroot: espalier\nignoreFiles:\n  - .gitignore\nskip: []\n",
      "espalier/src/app/main.ts.mjs": "export const description = 'unrestricted';\n",
    });

    const issues = await check({ cwd: dir, base: "HEAD", jobs: 1 });
    assert.equal(
      issues.some((i) => i.code === "locked_config_changed" && i.path === "espalier.config.yaml" && /changes `extends` from @scope\/fw\/espalier to nothing.*decides the project's shape/.test(i.message)), true,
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

    // Adding a lock is free, and from then on a change asks.
    writeFiles(dir, { "espalier/ESPALIER.mjs": `export const protection = "locked";\n` });
    assert.deepEqual(await issues(), []);
    commit();
    writeFiles(dir, {
      "espalier/ESPALIER.mjs": `export const protection = "locked";\nexport const guidance = "Edited again.";\n`,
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

test("adding a local instanceOf declaration passes lint --base", async () => {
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

test("a project in a monorepo reads a base it extends by a relative path, and reports no edit to it", async () => {
  await withTemp(async (dir) => {
    writeFiles(dir, {
      "packages/framework/espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\n",
      "packages/framework/espalier/ESPALIER.mjs": `export const protection = "locked";\nexport const guidance = "V1 framework.";\n`,
      "packages/framework/espalier/src/main.ts.mjs": `export const description = "entry";\n`,
      "packages/app/espalier.config.yaml": "name: app\nextends: ../../packages/framework\n",
      "packages/app/src/main.ts": "",
    });
    initRepo(dir);

    const appDir = path.join(dir, "packages/app");
    assert.deepEqual(await check({ cwd: appDir, base: "HEAD", jobs: 1 }), []);

    writeFileSync(
      path.join(dir, "packages/framework/espalier/ESPALIER.mjs"),
      `export const protection = "locked";\nexport const guidance = "V2 framework.";\n`,
    );
    assert.deepEqual(await check({ cwd: appDir, base: "HEAD", jobs: 1 }), []);
  });
});

// --- Each layer by its own locks -----------------------------------------

type Files = Record<string, string | null>;
const LOCKED = 'export const protection = "locked";\n';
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

/** Each issue `lint --base` adds, with the module that decided it. */
async function against(dir: string, base: string): Promise<string[]> {
  const issues = await check({ cwd: path.join(dir, "app"), base, jobs: 1 });
  return issues.filter((issue) => issue.metadata?.["base"] !== undefined).map(({ path: at, code, metadata = {} }) => {
    const by = metadata["lockedBy"] ?? metadata["frozenBy"];
    return `${at}: ${code}${by === null || by === undefined ? "" : ` by ${[by].flat().join()}`}`;
  }).sort();
}

test("an instance is added freely under any lock, and edited and removed freely under a base's alone", async () => {
  const vault = "app/espalier/src/Vault/ESPALIER.mjs";
  const main = "app/espalier/src/Vault/main.tolk.mjs";
  const add: Files = { [vault]: INERT, [main]: INERT };
  const edit: Files = { [vault]: `export const description = "the vault";\n` };
  await steps(BASE, [add, []], [edit, []], [{ [vault]: null }, []], [{ [main]: null }, []]);
  await steps({ ...BASE, ...PROJECT_LOCK },
    [add, []],
    [edit, ["espalier/src/Vault/ESPALIER.mjs: locked_module_changed by ESPALIER.mjs"]],
    // The directory module goes, and the file that stays keeps it an instance.
    [{ [vault]: null }, ["espalier/src/Vault/ESPALIER.mjs: locked_module_changed by ESPALIER.mjs"]],
    [{ [main]: null }, ["espalier/src/Vault/main.tolk.mjs: locked_module_changed by ESPALIER.mjs"]],
    // A path the base declares is an overlay on it, not a new module.
    [{ [`app/espalier/${CONTRACT}/main.tolk.mjs`]: INERT }, [`espalier/${CONTRACT}/main.tolk.mjs: locked_module_changed by ESPALIER.mjs`]],
  );
  // One directory the project locks, and another it leaves.
  await steps({ ...BASE, "app/espalier/src/Vault/ESPALIER.mjs": LOCKED },
    [{ [main]: INERT, "app/espalier/src/Safe/ESPALIER.mjs": INERT }, []],
    [{ [main]: `export const description = "2";\n`, "app/espalier/src/Safe/ESPALIER.mjs": edit[vault]! }, ["espalier/src/Vault/main.tolk.mjs: locked_module_changed by src/Vault/ESPALIER.mjs"]]);
});

test("the project's own protection is compared beside a base's at the same path", async () => {
  const at = "espalier/src/ESPALIER.mjs";
  const removed = [`${at}: locked_module_changed by src/ESPALIER.mjs`];
  await steps(BASE,
    // What the two layers give together stays "locked" throughout.
    [{ [`app/${at}`]: LOCKED }, []],
    [{ [`app/${at}`]: INERT }, removed],
    // Both change theirs at once, and only the project's is its own.
    [{ [`app/${at}`]: LOCKED, [`l0/${at}`]: INERT }, []],
    [{ [`l0/${at}`]: LOCKED, [`app/${at}`]: null }, removed],
  );
});

/** The chain `l0`, `l1`, `app`, with files each layer's modules read. */
const importing = (from: string): string => `import "${from}/tools/help.mjs";\n${INERT}`;
const HELP = "export const a = 1;\n";
const RULE = `espalier/${CONTRACT}/main.tolk.mjs`;
const VAULT = "espalier/src/Vault/main.tolk.mjs";
const CHAIN: Files = {
  ...BASE,
  "l0/espalier.config.yaml": config(null, "addons: ./addons.mjs\n"), "l0/addons.mjs": "export default {};\n",
  [`l0/${RULE}`]: importing("../../.."), "l0/tools/help.mjs": HELP,
  "l0/espalier/docs/a.md.mjs": 'export const optional = true;\nexport const protection = "frozen";\n', "app/espalier/docs/a.md.mjs": 'export const protection = "frozen";\n',
  "l1/espalier.config.yaml": config("../l0", "lint:\n  bases: ./tools/bases.mjs\n"),
  "l1/tools/bases.mjs": `import "./more.mjs";\nexport default ({ base }) => [base];\n`, "l1/tools/more.mjs": HELP,
  "l1/espalier/ESPALIER.mjs": LOCKED,
  "app/espalier.config.yaml": config("../l1", "addons: ./addons.mjs\n"), "app/addons.mjs": "export default {};\n",
  [`app/${VAULT}`]: importing("../../.."), "app/tools/help.mjs": HELP, "app/docs/a.md": "1",
};

test("no edit to a base is reported, whether a relative path or a workspace package reaches it", async () => {
  const edits: Record<string, Files> = {
    "a locked rule": { [`l0/${RULE}`]: `${importing("../../..")}export const description = "2";\n` },
    "a rule added": { "l0/espalier/src/[name].css.mjs": INERT },
    "a rule removed": { "l0/espalier/docs/a.md.mjs": null, "app/espalier/docs/a.md.mjs": null, "app/docs/a.md": null },
    "a locked export": { "l0/espalier/src/ESPALIER.mjs": INERT, "l1/espalier/ESPALIER.mjs": INERT, "l1/espalier/src/ESPALIER.mjs": LOCKED },
    "an imported helper": { "l0/tools/help.mjs": "export const a = 2;\n" },
    "a computed import": { "l0/tools/help.mjs": `const at = "./x.mjs";\nexport const load = () => import(at);\n` },
    "its addons": { "l0/addons.mjs": "export default { };\n" },
    "its own extends": { "l1/espalier.config.yaml": config(null), [`l1/${RULE}`]: INERT, [`l1/espalier/${CONTRACT}/ESPALIER.mjs`]: INERT, "l1/espalier/docs/a.md.mjs": INERT },
    "the bases module": { "l1/tools/bases.mjs": "export default async ({ base }) => [base];\n", "l1/tools/more.mjs": "export const a = 2;\n" },
    "naming no bases module": { "l1/espalier.config.yaml": config("../l0") },
  };
  const project: Files = { [`app/${VAULT}`]: `${importing("../../..")}export const description = "2";\n`, "app/tools/help.mjs": "export const a = 2;\n", "app/addons.mjs": "export default { };\n" };
  const own = ["addons.mjs: locked_module_changed by docs/a.md.mjs,ESPALIER.mjs", ...["tools/help.mjs", VAULT].map((file) => `${file}: locked_module_changed by ESPALIER.mjs`)];
  // A workspace links its packages into `node_modules`, which git does not track.
  const linked: Files = {
    ".gitignore": "node_modules\n", "app/espalier.config.yaml": CHAIN["app/espalier.config.yaml"]!.replace("../l1", "fw/espalier"),
    "l1/package.json": JSON.stringify({ name: "fw", type: "module", exports: { "./espalier": "./espalier.config.yaml" } }),
  };
  for (const [how, files] of Object.entries({ relative: {}, workspace: linked })) {
    for (const [what, edit] of Object.entries(edits)) {
      for (const lock of [{}, PROJECT_LOCK]) {
        await withTemp(async (dir) => {
          const write = (changes: Files): void => {
            for (const [file, text] of Object.entries(changes)) {
              if (text === null) rmSync(path.join(dir, file));
              else writeFiles(dir, { [file]: text });
            }
          };
          write({ ...CHAIN, ...files, ...lock });
          if (how === "workspace") {
            mkdirSync(path.join(dir, "node_modules"));
            symlinkSync("../l1", path.join(dir, "node_modules/fw"), "dir");
          }
          initRepo(dir);
          write(edit);
          // The project's own freeze and the file it held go with the base's rule.
          const frozen = what === "a rule removed" ? ["docs/a.md: frozen_file_changed by docs/a.md.mjs", "espalier/docs/a.md.mjs: locked_module_changed by docs/a.md.mjs"] : [];
          assert.deepEqual(await against(dir, "HEAD"), frozen, `${how}: ${what}`);
          if (what === "a rule removed") return;
          write({ ...project, "app/docs/a.md": "2" });
          const expected = [...(lock === PROJECT_LOCK ? own : ["addons.mjs: locked_module_changed by docs/a.md.mjs"]), "docs/a.md: frozen_file_changed by docs/a.md.mjs"];
          assert.deepEqual(await against(dir, "HEAD"), expected.sort(), `${how}: ${what}, beside the project's own`);
        });
      }
    }
  }
});

test("a module moved between the project and a base is a change where the project's lock covers it", async () => {
  const at = "espalier/src/Vault/ESPALIER.mjs";
  const project: Files = { ...BASE, [`app/${at}`]: INERT };
  const move: Files = { [`app/${at}`]: null, [`l0/${at}`]: `export const instanceOf = "../[contract@Pascal]";\n` };
  await steps(project, [move, []], [{ [`l0/${at}`]: null, [`app/${at}`]: INERT }, []]);
  await steps({ ...project, ...PROJECT_LOCK }, [move, [`${at}: locked_module_changed by ESPALIER.mjs`]]);
});

test("starting or stopping to extend is one change to the configuration, and the project's modules keep their own locks", async () => {
  const alone: Files = {
    ...BASE, "l0/espalier/own/a.ts.mjs": INERT, "app/espalier.config.yaml": config(null), "app/espalier/own/ESPALIER.mjs": LOCKED, "app/espalier/own/a.ts.mjs": INERT,
    "app/espalier/src/Vault/main.tolk.mjs": INERT,
  };
  const both = ["espalier.config.yaml: locked_config_changed by own/ESPALIER.mjs", "espalier/own/a.ts.mjs: locked_module_changed by own/ESPALIER.mjs"];
  await steps(alone,
    [{ "app/espalier.config.yaml": config("../l0"), "app/espalier/own/a.ts.mjs": `export const guidance = "2";\n` }, both],
    [{ "app/espalier.config.yaml": config(null), "app/espalier/own/a.ts.mjs": INERT }, both],
  );
  // With no lock in force, taking a base asks for nothing, and leaving it, naming
  // another or reading the rules from elsewhere does.
  const leaves = ["espalier.config.yaml: locked_config_changed by "];
  const plain: Files = { ...alone, "l2/espalier.config.yaml": config("../l0"), "l2/espalier/ESPALIER.mjs": INERT, "app/rules/ESPALIER.mjs": INERT, "app/espalier/own/ESPALIER.mjs": INERT };
  delete plain["app/espalier/own/a.ts.mjs"];
  await steps(plain,
    [{ "app/espalier.config.yaml": config("../l0") }, []],
    [{ "app/espalier.config.yaml": config("../l2") }, leaves],
    [{ "app/espalier.config.yaml": config("../l2", "root: rules\n") }, leaves],
    [{ "app/espalier.config.yaml": config("../l2", "root: rules\nbuild:\n  filename: GUIDE.md\n") }, []],
    [{ "app/espalier.config.yaml": config(null) }, leaves],
  );
});

test("the project's computed imports are reported under its own lock alone", async () => {
  const edit: Files = { "app/tools/help.mjs": `const at = "./x.mjs";\nexport const load = () => import(at);\n` };
  await steps(CHAIN, [edit, []]);
  await steps({ ...CHAIN, ...PROJECT_LOCK }, [edit, ["tools/help.mjs: locked_module_changed by ESPALIER.mjs", `${VAULT}: untraceable_import by ESPALIER.mjs`]]);
});

test("the project's own choice of a bases module is reported while the project has locks", async () => {
  const changed = ["espalier.config.yaml: locked_config_changed by docs/a.md.mjs"];
  const naming = (module: string): string => config("../l1", `lint:\n  bases: ${module}\n`);
  const script = "export default ({ base }) => [base];\n";
  await steps({ ...CHAIN, "app/bases.mjs": script },
    [{ "app/espalier.config.yaml": naming("./bases.mjs") }, changed],
    [{ "app/bases.mjs": `// edited\n${script}` }, changed],
    // A file in the base's folder is the base's, though the project names it.
    [{ "app/espalier.config.yaml": naming("../l1/tools/bases.mjs") }, changed],
    [{ "l1/tools/bases.mjs": `// edited\n${script}` }, []],
    // Declaring none over the base's, and then taking the base's.
    [{ "app/espalier.config.yaml": config("../l1", "lint:\n  jobs: 1\n") }, changed],
    [{ "app/espalier.config.yaml": config("../l1") }, changed],
  );
});

test("a member the project freezes is held with or without a note on its files, and the base's own freeze holds nothing", async () => {
  const at = "app/espalier/src/Vault/ESPALIER.mjs";
  const vault: Files = { ...BASE, [`l0/espalier/${CONTRACT}/[part].md.mjs`]: INERT, "l0/espalier/ESPALIER.mjs": 'export const protection = "frozen";\n' };
  const change: Files = { "app/src/Vault/main.tolk": "changed", "app/src/Vault/a.md": "" };
  await steps(vault, [change, []]);
  const by = "src/Vault/ESPALIER.mjs";
  const expected = [`src/Vault/main.tolk: frozen_file_changed by ${by}`, `src/Vault/a.md: frozen_file_changed by ${by}`];
  for (const declared of [{}, { "app/espalier/src/Vault/main.tolk.mjs": INERT }] as Files[]) {
    const frozen = { ...vault, ...declared, [at]: 'export const protection = "frozen";\n' };
    await steps(frozen, [change, expected]);
    // Reopening it in the same change does not let it out.
    await steps(frozen, [{ ...change, [at]: INERT }, [...expected, `espalier/${by}: locked_module_changed by ${by}`]]);
  }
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
    writeFiles(dir, { [overlay]: `export const guidance = "2";\n` });
    assert.deepEqual(await against(dir, "HEAD"), [
      "espalier/ESPALIER.mjs: locked_module_changed by ESPALIER.mjs",
      "espalier/src/Vault/ESPALIER.mjs: locked_module_changed by ESPALIER.mjs",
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

test("a base may enclose the project, lie inside it, or have packages of its own", async () => {
  await steps({
    "espalier.config.yaml": config(null), "espalier/src/ESPALIER.mjs": LOCKED, "espalier/src/main.ts.mjs": INERT,
    "app/espalier.config.yaml": config(".."), "app/src/main.ts": "",
  }, [{ "espalier/src/main.ts.mjs": `export const guidance = "2";\n` }, []]);
  // Inside the project's root, a file the project's locked module imports is the project's.
  const inside: Files = {
    "app/base/espalier.config.yaml": config(null, "lint:\n  bases: ./bases.mjs\n"), "app/base/bases.mjs": "export default ({ base }) => [base];\n",
    "app/base/espalier/src/ESPALIER.mjs": LOCKED, "app/base/espalier/src/main.ts.mjs": INERT, "app/base/help.mjs": HELP,
    "app/espalier.config.yaml": config("./base"), "app/.espalierignore": "base/\n", ...PROJECT_LOCK,
    "app/espalier/src/main.ts.mjs": `import "../../base/help.mjs";\n${INERT}`, "app/src/main.ts": "",
  };
  await steps(inside,
    [{ "app/base/espalier/src/main.ts.mjs": `export const guidance = "2";\n`, "app/base/bases.mjs": "export default async ({ base }) => [base];\n" }, []],
    [{ "app/base/help.mjs": "export const a = 2;\n" }, ["base/help.mjs: locked_module_changed by ESPALIER.mjs"]]);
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
    // The opening holds; the rest does not change, the base's contracts and
    // the espalier included. Describing a member stays free.
    writeFiles(dir, {
      "app/src/Vault/main.tolk": "work", "app/src/Safe/main.tolk": "work", "app/src/Other/main.tolk": "",
      "app/espalier/src/Safe/ESPALIER.mjs": `export const guidance = "2";\n`, "app/espalier/src/Vault/main.tolk.mjs": INERT,
    });
    assert.deepEqual(await against(dir, "HEAD"), [
      "espalier/src/Safe/ESPALIER.mjs: locked_module_changed by ESPALIER.mjs",
      "src/Other/main.tolk: frozen_file_changed by ESPALIER.mjs",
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

test("an upgrade of a base is judged by the rules installed now, and its locks and freezes are its own", async () => {
  const sql = "migrations/[number=00000]_[name@snake].sql.mjs";
  const open: Files = { [sql]: INERT, "src/[name@kebab].ts.mjs": INERT };
  const locked: Files = { ...open, "migrations/ESPALIER.mjs": 'export const protection = "frozen";\n', "src/ESPALIER.mjs": LOCKED };
  const note = "espalier/migrations/00001_films.sql.mjs";
  const files: Files = { "migrations/00001_films.sql": "1", "migrations/00002_users.sql": "2", [note]: 'export const protection = "open";\n' };
  await upgraded(open, locked, files, async (dir, issues) => {
    writeFiles(dir, { "migrations/00001_films.sql": "changed", "migrations/00002_users.sql": "changed", [note]: INERT });
    assert.deepEqual(await issues(), []);
  });
  // The project's own locks at the revision still ask, except for a module that says "open" itself.
  await upgraded(open, locked, { ...files, "espalier/ESPALIER.mjs": LOCKED }, async (dir, issues) => {
    writeFiles(dir, { [note]: INERT });
    assert.deepEqual(await issues(), []);
    writeFiles(dir, { "espalier/ESPALIER.mjs": INERT });
    assert.deepEqual(await issues(), ["espalier/ESPALIER.mjs: locked_module_changed"]);
  });
  // A new version that makes a collection append-only holds the members that are on the main branch.
  const main = `name: x\nextends: fw/espalier\nignoreFiles: [.gitignore]\nskip: []\nlint:\n  main: main\n`;
  await upgraded(open, { ...open, [sql]: "export const appendOnly = true;\n" }, { ...files, "espalier.config.yaml": main }, async (dir, issues) => {
    writeFiles(dir, { "migrations/00001_films.sql": "changed", "migrations/00003_items.sql": "3" });
    assert.deepEqual(await issues(), ["migrations/00001_films.sql: append_only_changed"]);
  });
});

test("a new version that admits less refuses what the project declared, and the revision is still read once it is gone", async () => {
  // A name the new base no longer admits.
  await upgraded({ "src/[name].md.mjs": INERT, "src/a.ts.mjs": INERT }, { "src/a.ts.mjs": INERT }, {
    "espalier/src/Notes.md.mjs": 'export const protection = "frozen";\n', "src/Notes.md": "1", "src/a.ts": "",
  }, async (dir, issues) => {
    await assert.rejects(issues(), { code: "outside_base" });
    rmSync(path.join(dir, "espalier/src/Notes.md.mjs"));
    rmSync(path.join(dir, "src/Notes.md"));
    assert.deepEqual(await issues(), ["espalier/src/Notes.md.mjs: locked_module_changed", "src/Notes.md: frozen_file_changed"]);
  });
});

test("a revision that fails for a reason of its own still stops the run, and names that reason", async () => {
  const open: Files = { "src/[name@kebab].ts.mjs": INERT };
  // The new version sets a minimum the overlay at the revision lowers, locked or not.
  const minimum = "export const minMatches = 2;\n";
  for (const lock of [{}, { "src/ESPALIER.mjs": LOCKED }] as Files[]) {
    await upgraded(open, { "src/[name@kebab].ts.mjs": minimum, ...lock }, {
      "espalier/src/[name@kebab].ts.mjs": "export const minMatches = 1;\n", "src/a.ts": "", "src/b.ts": "",
    }, async (dir, issues) => {
      rmSync(path.join(dir, "espalier"), { recursive: true });
      await assert.rejects(issues(), (error: Error & { code: string; detail: Record<string, unknown> }) => {
        assert.deepEqual([error.code, error.detail["cause"]], ["base_unreadable", "layer_weakens_base"]);
        assert.match(error.message, /minMatches/);
        return true;
      });
    });
  }
});

const lintIn = (cwd: string, ...args: string[]): { status: number | null; out: string } => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [cli, "lint", ...args], { cwd, encoding: "utf8" });
  return { status, out: stdout + stderr };
};

test("a layer's check reports a changed helper of its locked rules, by itself and with the project", async () => {
  const layer: Record<string, string> = {
    "low/espalier.config.yaml": "ignoreFiles: []\nskip: []\n", "low/espalier/c.txt.mjs": "export const optional = true;\n",
    "layer/espalier.config.yaml": "extends: ../low\nignoreFiles: [.only-projects]\n", "layer/espalier/ESPALIER.mjs": LOCKED,
    "layer/espalier/a.txt.mjs": 'import "../lib/h.mjs";\nexport const optional = true;\n', "layer/espalier/b.txt.mjs": "export const optional = true;\n", "layer/lib/h.mjs": "export const m = 1;\n",
  };
  await withTemp(async (dir) => {
    writeFiles(dir, { ...layer, "espalier.config.yaml": "extends: ./layer\nignoreFiles: []\nskip: []\n", ".espalierignore": ".git\n" });
    initRepo(dir);
    writeFiles(dir, { "layer/lib/h.mjs": "export const m = 2;\n" });
    const at = path.join(dir, "layer");
    const reported = /lib\/h\.mjs changed, and a\.txt\.mjs, which imports it, is locked by ESPALIER\.mjs/;
    for (const [cwd, ...args] of [[at, "espalier", "espalier.config.yaml"], [at, "espalier/a.txt.mjs", "espalier.config.yaml"], [dir]] as [string, ...string[]][]) {
      const { status, out } = lintIn(cwd, "--base", "HEAD", ...args);
      assert.match(out, reported);
      assert.equal(status, 1, out);
    }
    // A run on another rule is not about that helper.
    assert.equal(lintIn(at, "--base", "HEAD", "espalier/b.txt.mjs", "espalier.config.yaml").status, 0);
  });
});

test("leaving a base is reported where the project's rules no longer compile without it", async () => {
  await withTemp(async (dir) => {
    baseFrameworkPackage(dir);
    writeFiles(dir, {
      "espalier.config.yaml": 'extends: "@scope/fw/espalier"\n', "src/app/main.ts": "", "src/features/a/index.ts": "",
      "espalier/src/features/a/ESPALIER.mjs": 'export const instanceOf = "../[feature]";\n',
    });
    initRepo(dir);
    writeFiles(dir, { "espalier.config.yaml": "ignoreFiles: [.gitignore]\nskip: []\n" });
    const { status, out } = lintIn(dir, "--base", "HEAD");
    assert.equal(status, 2, out);
    assert.match(out, /locked_config_changed.*changes `extends` from @scope\/fw\/espalier to nothing/);
    assert.match(out, /invalid_instance/);
    assert.doesNotMatch(out, /no issues|1 error/);
    assert.doesNotMatch(lintIn(dir).out, /locked_config_changed/);
    assert.doesNotMatch(lintIn(dir, "--base", "HEAD", "src").out, /locked_config_changed/);
  });
});
