// What an overlay may add under a base's lock, and which contract each added
// name follows. docs/CONFIG.MD "Building on a locked base".
//
// A unit test rather than fixtures because most cases differ from a neighbour
// by one export or one lock, and the claim is the difference: the same
// overlay on a locked and an unlocked base, written side by side.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check } from "../src/api.js";
import { espalierLock } from "../src/compile.js";
import { OperationalError } from "../src/errors.js";
import { isOwnership, recursiveStep, resolve } from "../src/match.js";
import { open, type Repository } from "../src/repository.js";

const cli = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), "dist", "src", "cli.js");

type Files = Record<string, string>;
type Outcome = { code: string; message: string } | { issues: string[]; repo: Repository };

const CONFIG = "ignoreFiles: []\nskip: []\nlint:\n  jobs: 1\n";
const LOCKED = "export const locked = true;\n";
const INERT = "export const guidance = \"\";\n";
/** A rule whose check reports every file it runs on, so an issue proves it ran. */
const checked = (name: string, extra = ""): string =>
  `${extra}export function lint({ emit }) { emit({ code: ${JSON.stringify(name)}, message: "ran" }); }\n`;

/** The layers base to local, each by its rule modules, and the project's files. */
async function outcome(layers: Files[], files: Files = {}, inspect?: (repo: Repository, app: string) => Promise<void> | void): Promise<Outcome> {
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-layers-overlay-"));
  try {
    for (const [index, layer] of layers.entries()) {
      const at = path.join(root, `l${index}`);
      const write = (relative: string, text: string): void => {
        mkdirSync(path.dirname(path.join(at, relative)), { recursive: true });
        writeFileSync(path.join(at, relative), text);
      };
      write("espalier.config.yaml", `name: l${index}\n${index === 0 ? "" : `extends: ../l${index - 1}\n`}${CONFIG}`);
      for (const [module, text] of Object.entries(layer)) write(`espalier/${module}`, text);
      if (index === layers.length - 1) for (const [file, text] of Object.entries(files)) write(file, text);
    }
    const app = path.join(root, `l${layers.length - 1}`);
    try {
      const repo = await open(undefined, app);
      await inspect?.(repo, app);
      const issues = await check({ cwd: app, jobs: 1 });
      return { repo, issues: issues.map((issue) => `${issue.path}: ${issue.code}`).sort() };
    } catch (error) {
      if (!(error instanceof OperationalError)) throw error;
      return { code: error.code, message: error.message };
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

async function refused(code: string, layers: Files[], message?: RegExp): Promise<void> {
  const result = await outcome(layers);
  assert.ok("code" in result, `expected ${code}, got it compiled: ${JSON.stringify("issues" in result ? result.issues : [])}`);
  assert.equal(result.code, code, result.message);
  if (message !== undefined) assert.match(result.message, message);
}

async function lints(expected: string[], layers: Files[], files: Files = {}, inspect?: (repo: Repository, app: string) => Promise<void> | void): Promise<void> {
  const result = await outcome(layers, files, inspect);
  assert.ok("issues" in result, `expected it to compile: ${JSON.stringify(result)}`);
  assert.deepEqual(result.issues, [...expected].sort());
}

const CONTRACT = "src/[contract@Pascal]";
const base = (extra: Files = {}, contract = INERT): Files => ({
  "src/ESPALIER.mjs": LOCKED,
  [`${CONTRACT}/ESPALIER.mjs`]: contract,
  [`${CONTRACT}/main.tolk.mjs`]: checked("contract"),
  ...extra,
});
const unlocked = (extra: Files = {}, contract = INERT): Files => {
  const { "src/ESPALIER.mjs": _, ...rest } = base(extra, contract);
  return rest;
};
const MAIN = { "src/Vault/main.tolk": "x\n" };
const RAN = ["src/Vault/main.tolk: contract"];

// --- Acceptance -----------------------------------------------------------

test("a declared instance compiles under a base's lock, and the contract's check runs, ordinary and abstract", async () => {
  const declared = { "src/Vault/ESPALIER.mjs": `export const instanceOf = "../[contract@Pascal]";\n` };
  await lints(RAN, [base(), declared], MAIN);
  await lints(RAN, [base({}, "export const abstract = true;\n"), declared], MAIN);
  // Undeclared, the abstract contract still reports.
  await lints([...RAN, "src/Vault/: undeclared_instance"], [base({}, "export const abstract = true;\n"), {}], MAIN);
});

test("without instanceOf a covered directory is the same instance: owned, declared, required and recorded", async () => {
  const layer = { "src/Vault/ESPALIER.mjs": `export const description = "the vault";\n` };
  for (const contract of [INERT, "export const abstract = true;\n"]) {
    await lints(RAN, [base({}, contract), layer], MAIN, (repo) => {
      assert.equal(repo.espalier.nodes.get("src/Vault")?.instanceOf, "../[contract@Pascal]");
      assert.equal(repo.espalier.modules.get("src/Vault/ESPALIER.mjs")?.contract, `${CONTRACT}/ESPALIER.mjs`);
    });
  }
  await lints(["src/Vault: missing_required_directory", "src/Vault/main.tolk: missing_required_file"], [base(), layer]);
  await lints([], [base(), { "src/Vault/ESPALIER.mjs": "export const optional = true;\n" }]);
});

test("a file alone makes its directory an instance, whose contract's check still runs", async () => {
  const layer = { "src/Vault/main.tolk.mjs": checked("own") };
  for (const contract of [INERT, "export const abstract = true;\n"]) {
    await lints([...RAN, "src/Vault/main.tolk: own"], [base({}, contract), layer], MAIN, (repo) => {
      const doc = repo.espalier.nodes.get("src/Vault")!;
      assert.equal(doc.implicit, true);
      assert.equal(repo.espalier.modules.has("src/Vault/ESPALIER.mjs"), false);
    });
  }
  await lints(["src/Vault: missing_required_directory", "src/Vault/main.tolk: missing_required_file"], [base(), layer]);
});

test("a file inside an instance follows the pattern that covers it, required unless optional", async () => {
  const contract = base({ [`${CONTRACT}/parts/[part].tolk.mjs`]: checked("part", "export const abstract = true;\n") });
  const files = { ...MAIN, "src/Vault/parts/lid.tolk": "x\n" };
  await lints([...RAN, "src/Vault/parts/lid.tolk: part", "src/Vault/parts/lid.tolk: own"],
    [contract, { "src/Vault/parts/lid.tolk.mjs": checked("own") }], files, (repo) => {
      assert.equal(repo.espalier.modules.get("src/Vault/parts/lid.tolk.mjs")?.contract, "src/Vault/parts/[part].tolk.mjs");
    });
  await lints([...RAN, "src/Vault/parts/lid.tolk: missing_required_file"], [contract, { "src/Vault/parts/lid.tolk.mjs": INERT }], MAIN);
  await lints(RAN, [contract, { "src/Vault/parts/lid.tolk.mjs": "export const optional = true;\n" }], MAIN);
  // Weakening the contract is what it is in any instance.
  await refused("invalid_instance", [base(), { "src/Vault/main.tolk.mjs": "export const optional = true;\n" }]);
});

test("a static file beside a pattern is its instance under a lock, and a rule of the project's own without one", async () => {
  const contract = { "src/[name].js.mjs": checked("contract", "export const abstract = true;\n") };
  const cat = { "src/cat.js.mjs": checked("own") };
  await lints(["src/cat.js: contract", "src/cat.js: own"], [{ "src/ESPALIER.mjs": LOCKED, ...contract }, cat], { "src/cat.js": "" }, (repo) => {
    assert.equal(repo.espalier.modules.get("src/cat.js.mjs")?.contract, "src/[name].js.mjs");
  });
  await lints(["src/cat.js: own"], [contract, cat], { "src/cat.js": "" });
});

test("what no contract of the base covers is refused, saying what to do", async () => {
  await refused("invalid_instance", [base(), { "src/Vault/[any].tolk.mjs": INERT }], /no child in the inherited contract admits/);
  await refused("locked_base_directory", [base(), { "src/lowercase/ESPALIER.mjs": INERT }], /layer of your own on a base that is not locked/);
  await refused("locked_base_directory", [base(), { "src/lowercase/main.tolk.mjs": INERT }]);
  await refused("locked_base_directory", [base(), { "src/[name].css.mjs": INERT }], /new pattern/);
  await refused("locked_base_directory", [base(), { "src/stray.css.mjs": INERT }]);
  await refused("locked_base_directory", [base(), { "src/V[rest=a+]/[any].tolk.mjs": INERT }]);
  await refused("locked_base_directory", [base(), { "src/V[rest=a+]/ESPALIER.mjs": INERT }]);
  await refused("locked_base_directory", [base(), { "src/[...path]/no-todo.tolk.mjs": INERT }], /new constraint/);
  await refused("locked_base_directory", [base(), { [`${CONTRACT}/extra.tolk.mjs`]: INERT }]);
});

test("a wrong explicit instanceOf is invalid_instance, as anywhere", async () => {
  await refused("invalid_instance", [base(), { "src/lowercase/ESPALIER.mjs": `export const instanceOf = "../[contract@Pascal]";\n` }]);
  await refused("invalid_instance", [base(), { "src/Vault/ESPALIER.mjs": `export const instanceOf = "../[other]";\n` }]);
  const two = base({ "src/[name].js.mjs": INERT, "src/test-[name].js.mjs": INERT });
  await refused("invalid_instance", [two, { "src/test-a.js.mjs": `export const instanceOf = "[name].js.mjs";\n` }]);
  // Its own module at a base's directory cannot become one.
  await refused("layer_weakens_base", [base({ "src/legacy/a.tolk.mjs": INERT }), { "src/legacy/ESPALIER.mjs": `export const instanceOf = "../[contract@Pascal]";\n` }]);
});

test("a constraint may hold one declared member to more", async () => {
  const layer = { "src/Vault/ESPALIER.mjs": INERT, "src/Vault/[...path]/extra.tolk.mjs": checked("extra") };
  await lints([...RAN, "src/Vault/main.tolk: extra"], [base(), layer], MAIN);
  await refused("locked_base_directory", [base(), { "src/Vault/[...path]/extra.tolk.mjs": INERT }]);
});

test("a directory a base only selects in is still its contract's", async () => {
  const contract = base({ "src/Vault/[...path]/selected.tolk.mjs": INERT });
  await lints(RAN, [contract, { "src/Vault/ESPALIER.mjs": INERT }], MAIN);
});

test("a base's directory without a module may be described, and not made an instance", async () => {
  const contract = base({ "src/legacy/a.tolk.mjs": INERT, "src/[abs]-x/a.tolk.mjs": INERT });
  await lints([], [contract, { "src/legacy/ESPALIER.mjs": `export const guidance = "Old.";\n` }], { "src/legacy/a.tolk": "" }, (repo) => {
    // Its own module is the project's to edit; the base's rule there is not.
    assert.equal(repo.espalier.modules.get("src/legacy/ESPALIER.mjs")?.locked, false);
    assert.equal(repo.espalier.modules.get("src/legacy/a.tolk.mjs")?.locked, true);
    // The directory is the base's, and stays locked under the project's module.
    assert.deepEqual(espalierLock(repo.espalier, "src/legacy"), { locked: true, by: "src/ESPALIER.mjs" });
  });
  await lints(["src/legacy/a.tolk: missing_required_file", "src/q-x/: undeclared_instance"],
    [contract, { "src/[abs]-x/ESPALIER.mjs": "export const abstract = true;\n" }], { "src/q-x/a.tolk": "" });
});

test("describing a member of an ordinary contract that already has files compiles", async () => {
  await lints(["src/Safe/main.tolk: contract", ...RAN], [base(), { "src/Vault/ESPALIER.mjs": `export const guidance = "Holds funds.";\n` }],
    { ...MAIN, "src/Safe/main.tolk": "" }, (repo) => assert.equal(repo.espalier.nodes.get("src/Vault")?.body, "Holds funds."));
});

test("nothing is implicit where no base locks, nor within one espalier", async () => {
  const own = { "src/Vault/ESPALIER.mjs": INERT, "src/Vault/main.tolk.mjs": INERT };
  await lints([], [unlocked(), own], MAIN);
  await lints([], [{ ...base(), ...own }], MAIN);
  await lints([], [base({ "src/open/ESPALIER.mjs": "export const locked = false;\n", "src/open/[name]/a.js.mjs": checked("contract") }),
    { "src/open/x/a.js.mjs": INERT }], { "src/open/x/a.js": "" });
  // An unlocked base takes anything, a pattern overlapping its own included.
  await lints(["src/x.css: css"], [unlocked(), { "src/[name].css.mjs": checked("css") }], { "src/x.css": "" });
});

// --- Freezes and seals ----------------------------------------------------

const VAULT = `export const instanceOf = "../[contract@Pascal]";\n`;

test("an instance reopens a base's freeze or seal only where no base locks", async () => {
  for (const key of ["frozen", "sealed"]) {
    const closed = `export const ${key} = true;\n`;
    const reopen = `export const ${key} = false;\n`;
    const layer = { "src/Vault/ESPALIER.mjs": `${VAULT}${reopen}` };
    await refused("layer_weakens_base", [base({}, closed), layer], /cannot reopen what src\/\[contract@Pascal\]\/ESPALIER\.mjs/);
    await refused("layer_weakens_base", [base({}, closed), { "src/Vault/ESPALIER.mjs": reopen }]);
    await lints(RAN, [unlocked({}, closed), layer], MAIN);
    // A directory around it closes it too.
    await refused("layer_weakens_base", [base({ "src/ESPALIER.mjs": `${LOCKED}${closed}` }), layer]);
    await lints(RAN, [base({ "src/ESPALIER.mjs": closed }), layer], MAIN);
    // The contract's own statement is nearer than the directory's.
    await lints(RAN, [base({ "src/ESPALIER.mjs": `${LOCKED}${closed}` }, reopen), layer], MAIN);
    // Matching paths, in either case.
    await refused("layer_weakens_base", [unlocked({ "src/Vault/ESPALIER.mjs": `${VAULT}${closed}` }), layer]);
  }
});

test("a restated file and a file instance reopen a base's freeze only where no base locks", async () => {
  const frozen = checked("contract", "export const frozen = true;\n");
  const thaw = { "src/Vault/ESPALIER.mjs": VAULT, "src/Vault/main.tolk.mjs": "export const frozen = false;\n" };
  const rule = { [`${CONTRACT}/main.tolk.mjs`]: frozen };
  await refused("layer_weakens_base", [base(rule), thaw], /main\.tolk\.mjs/);
  await lints(RAN, [unlocked(rule), thaw], MAIN);
  // The contract's directory freezes what its silent rule owns.
  await refused("layer_weakens_base", [base({}, "export const frozen = true;\n"), thaw]);

  const migrations = { "sql/[number=0000]_[name].sql.mjs": frozen };
  const one = { "sql/0001_users.sql.mjs": `export const instanceOf = "[number=0000]_[name].sql.mjs";\nexport const frozen = false;\n` };
  await refused("layer_weakens_base", [{ "sql/ESPALIER.mjs": LOCKED, ...migrations }, one]);
  await refused("layer_weakens_base", [{ "sql/ESPALIER.mjs": LOCKED, ...migrations }, { "sql/0001_users.sql.mjs": "export const frozen = false;\n" }]);
  await lints(["sql/0001_users.sql: contract"], [migrations, one], { "sql/0001_users.sql": "" });
});

test("a declared group is an instance by its own instanceOf, and reopens only where no base locks", async () => {
  const rule = (extra: string): Files => ({
    "sql/[number=0000]_[name].sql.mjs": `${extra}export const groups = { set: { by: ["number"], guidance: "" } };\n`,
  });
  const reference = `export const instanceOf = "[number=0000]_[name].sql.mjs";\n`;
  const lock = { "sql/ESPALIER.mjs": LOCKED };
  const files = { "sql/0001_a.sql": "" };
  await lints(["sql/0001_a.sql: own"], [{ ...lock, ...rule("") }, {
    "sql/0001_[name].sql.mjs": `${reference}export function lint({ matches, emit }) { emit({ path: matches[0].path, code: "own", message: "ran" }); }\n`,
  }], files);
  await refused("locked_base_directory", [{ ...lock, ...rule("") }, { "sql/0001_[name].sql.mjs": INERT }]);
  const thaw = { "sql/0001_[name].sql.mjs": `${reference}export const frozen = false;\n` };
  await refused("layer_weakens_base", [{ ...lock, ...rule("export const frozen = true;\n") }, thaw]);
  await lints([], [rule("export const frozen = true;\n"), thaw], files);

  // `sealed = false` reads as reopening the rule's or the grouping's seal.
  const unseal = { "sql/0001_[name].sql.mjs": `${reference}export const sealed = false;\n` };
  const grouping = { "sql/[number=0000]_[name].sql.mjs": `export const groups = { set: { by: ["number"], guidance: "", sealed: true } };\n` };
  await refused("layer_weakens_base", [{ ...lock, ...rule("export const sealed = true;\n") }, unseal]);
  await refused("layer_weakens_base", [{ ...lock, ...grouping }, unseal]);
  await lints([], [{ ...lock, ...rule("") }, unseal], files);
  await lints([], [grouping, unseal], files);

  // Inside a member: the contract's declaration of the same group speaks first.
  const steps = base({
    [`${CONTRACT}/steps/[number=0000]_[name].sql.mjs`]: `export const groups = { step: { by: ["number"], guidance: "" } };\n`,
    [`${CONTRACT}/steps/0001_[name].sql.mjs`]: `${reference}export const frozen = true;\nexport const optional = true;\n`,
  });
  const inner = (number: string): Files => ({ [`src/Vault/steps/${number}_[name].sql.mjs`]: `${reference}export const frozen = false;\n` });
  await refused("layer_weakens_base", [steps, inner("0001")]);
  await lints([...RAN], [steps, inner("0002")], { ...MAIN, "src/Vault/steps/0002_a.sql": "" });
});

test("a project may reopen what only it closed", async () => {
  await lints([...RAN], [base(), {
    "src/Vault/ESPALIER.mjs": "export const frozen = true;\nexport const sealed = true;\n",
    "src/Vault/main.tolk.mjs": "export const frozen = false;\n",
  }], MAIN);
});

// --- Locks ----------------------------------------------------------------

test("locked = false where a layer beneath locks is refused, with or without a lock of its own above", async () => {
  await refused("layer_weakens_base", [base(), { "src/ESPALIER.mjs": "export const locked = false;\n" }]);
  await refused("layer_weakens_base", [base(), { "ESPALIER.mjs": LOCKED, "src/ESPALIER.mjs": "export const locked = false;\n" }]);
  await refused("layer_weakens_base", [base(), { "src/Vault/ESPALIER.mjs": "export const locked = false;\n" }]);
  await refused("layer_weakens_base", [base(), { "src/Vault/main.tolk.mjs": "export const locked = false;\n" }]);
  // Two layers down, although the one between says nothing.
  await refused("layer_weakens_base", [base(), {}, { "src/ESPALIER.mjs": "export const locked = false;\n" }]);
});

test("a module is locked when a layer locks its path and that layer or one beneath it has it", async () => {
  const layer = { "src/Vault/ESPALIER.mjs": `export const guidance = ({ locked }) => \`locked: \${locked}\`;\n`, [`${CONTRACT}/main.tolk.mjs`]: INERT };
  await lints(RAN, [base(), layer], MAIN, (repo) => {
    const { espalier } = repo;
    assert.equal(espalier.modules.get("src/Vault/ESPALIER.mjs")?.locked, false);
    assert.equal(espalier.nodes.get("src/Vault")?.body, "locked: false");
    assert.equal(espalierLock(espalier, "src/Vault").locked, false);
    assert.equal(espalierLock(espalier, "src").locked, true);
    const rule = espalier.modules.get(`${CONTRACT}/main.tolk.mjs`)!;
    assert.deepEqual([rule.locked, rule.lockedBy], [true, "src/ESPALIER.mjs"]);
  });
  await lints(RAN, [base(), { ...layer, "ESPALIER.mjs": LOCKED }], MAIN, (repo) => {
    const vault = repo.espalier.modules.get("src/Vault/ESPALIER.mjs")!;
    assert.deepEqual([vault.locked, vault.lockedBy], [true, "ESPALIER.mjs"]);
    assert.equal(repo.espalier.modules.get(`${CONTRACT}/main.tolk.mjs`)?.lockedBy, "src/ESPALIER.mjs");
  });
});

test("three layers: a middle one builds on an unlocked base, and its lock then holds the project", async () => {
  const middle = { "src/ESPALIER.mjs": LOCKED, [`${CONTRACT}/spec.tolk.mjs`]: checked("spec"), "src/[name].css.mjs": checked("css") };
  const project = { "src/Vault/ESPALIER.mjs": INERT, "src/site.css.mjs": INERT };
  await lints([...RAN, "src/Vault/spec.tolk: missing_required_file", "src/site.css: css"], [unlocked(), middle, project], { ...MAIN, "src/site.css": "" });
  await refused("locked_base_directory", [unlocked(), middle, { "src/[name].js.mjs": INERT }]);
  // One a layer further down refuses is refused, whatever the nearer one says.
  await refused("locked_base_directory", [base(), {}, { "src/[name].js.mjs": INERT }]);
  // What the middle layer left implicit is a base's instance to the next.
  await lints(RAN, [base(), { "src/Vault/ESPALIER.mjs": INERT }, { "src/Vault/ESPALIER.mjs": VAULT }], MAIN);
  await refused("layer_weakens_base", [base(), { "src/Vault/ESPALIER.mjs": INERT }, { "src/Vault/ESPALIER.mjs": "export const optional = true;\n" }]);
  await refused("layer_weakens_base", [base(), { "src/Vault/main.tolk.mjs": INERT }, { "src/Vault/ESPALIER.mjs": "export const optional = true;\n" }]);
  await lints(RAN, [base(), { "src/Vault/main.tolk.mjs": INERT }, { "src/Vault/main.tolk.mjs": INERT, "src/Vault/ESPALIER.mjs": VAULT }], MAIN);
});

test("a base open at its root with one locked directory limits only that directory", async () => {
  await lints(["own/a.js: own", ...RAN], [base(), { "own/[name].js.mjs": checked("own"), "src/Vault/main.tolk.mjs": INERT }], { ...MAIN, "own/a.js": "" });
});

// --- Recursive contracts --------------------------------------------------

const routes = (extra: Files = {}, contract = INERT, segment = "[segment@kebab]+"): Files => ({
  "routes/ESPALIER.mjs": LOCKED,
  [`routes/${segment}/ESPALIER.mjs`]: contract,
  [`routes/${segment}/route.ts.mjs`]: checked("contract"),
  [`routes/${segment}/parts/[part].ts.mjs`]: checked("part"),
  ...extra,
});
const ROUTE = { "routes/markets/candles/route.ts": "" };
const ROUTE_RAN = ["routes/markets/candles/route.ts: contract"];

test("beneath a recursive contract the deepest step that holds a rule is the instance, and those above are named levels", async () => {
  await lints([...ROUTE_RAN, "routes/markets/candles/route.ts: own"], [routes({}, "export const abstract = true;\n"), {
    "routes/markets/ESPALIER.mjs": `export const description = "markets";\n`,
    "routes/markets/candles/route.ts.mjs": checked("own"),
  }], ROUTE, (repo) => {
    assert.deepEqual([...repo.espalier.steps].map(([at, step]) => [at, step.declared]), [["routes/markets", false], ["routes/markets/candles", true]]);
    assert.equal(repo.espalier.modules.get("routes/markets/ESPALIER.mjs")?.contract, undefined);
    assert.equal(recursiveStep(repo.espalier, "routes/markets/candles", repo.visible)?.declaredBy, "routes/markets/candles/");
  });
  // A rule in one of the contract's own directories belongs to the step that directory is in.
  await lints([...ROUTE_RAN, "routes/markets/candles/parts/bar.ts: own", "routes/markets/candles/parts/bar.ts: part"], [routes(), {
    "routes/markets/candles/parts/bar.ts.mjs": checked("own"),
  }], { ...ROUTE, "routes/markets/candles/parts/bar.ts": "" }, (repo) => {
    assert.equal(repo.espalier.steps.get("routes/markets")?.declared, false);
    assert.equal(repo.espalier.steps.get("routes/markets/candles")?.declared, true);
    assert.equal(repo.espalier.steps.has("routes/markets/candles/parts"), false);
  });
  // Instances nest.
  await lints(["routes/markets/route.ts: contract", ...ROUTE_RAN], [routes(), {
    "routes/markets/route.ts.mjs": INERT, "routes/markets/candles/route.ts.mjs": INERT,
  }], { ...ROUTE, "routes/markets/route.ts": "" });
  // Declared, with a described level on the way.
  await lints(ROUTE_RAN, [routes(), {
    "routes/markets/ESPALIER.mjs": INERT, "routes/markets/candles/ESPALIER.mjs": `export const instanceOf = "[segment@kebab]+";\n`,
  }], ROUTE);
});

test("a named level stays one, and what is not a step is refused", async () => {
  await lints(["routes/markets/: undeclared_instance", "routes/markets/route.ts: contract"],
    [routes({}, "export const abstract = true;\n"), { "routes/markets/ESPALIER.mjs": INERT }], { "routes/markets/route.ts": "" });
  await refused("malformed_node_description", [routes(), { "routes/markets/ESPALIER.mjs": "export const optional = true;\n" }]);
  await refused("invalid_instance", [routes(), { "routes/markets/other.ts.mjs": INERT }]);
  await refused("locked_base_directory", [routes(), { "routes/Bad/route.ts.mjs": INERT }]);
  await refused("locked_base_directory", [routes(), { "routes/markets/Bad/route.ts.mjs": INERT }]);
  await refused("invalid_instance", [routes(), { "routes/Bad/ESPALIER.mjs": `export const instanceOf = "[segment@kebab]+";\n` }]);
  await refused("locked_base_directory", [routes(), { "routes/route.ts.mjs": INERT }]);
  await refused("locked_base_directory", [routes(), { "routes/markets/[...path]/x.ts.mjs": INERT }]);
  // A level the base has without a module becomes an instance; one it describes stays the level it says.
  const inner = { "routes/api/x/ESPALIER.mjs": `export const instanceOf = "[segment@kebab]+";\nexport const optional = true;\n` };
  await lints(["routes/api/route.ts: contract"], [routes(inner), { "routes/api/route.ts.mjs": INERT }], { "routes/api/route.ts": "" });
  await refused("locked_base_directory", [routes({ ...inner, "routes/api/ESPALIER.mjs": INERT }), { "routes/api/route.ts.mjs": INERT }], /named level/);
  // Without the lock it is independent, as now.
  const { "routes/ESPALIER.mjs": _, ...bare } = routes();
  await lints([], [bare, { "routes/markets/route.ts.mjs": INERT }], { "routes/markets/route.ts": "" });
});

test("the directory holding a [segment](0..) contract is declared by an overlay, into the base's module or without one", async () => {
  const zero = (doc: Files): Files => ({ ...routes({}, "export const abstract = true;\n", "[segment](0..)"), ...doc });
  const declare = { "routes/ESPALIER.mjs": `export const instanceOf = "[segment](0..)";\n` };
  const files = { "routes/route.ts": "" };
  await lints(["routes/route.ts: contract", "routes/: undeclared_instance"], [zero({}), {}], files);
  await lints(["routes/route.ts: contract"], [zero({}), declare], files, (repo) => {
    assert.equal(repo.espalier.modules.get("routes/ESPALIER.mjs")?.contract, "routes/[segment](0..)/ESPALIER.mjs");
  });
  const { "routes/ESPALIER.mjs": _, ...bare } = zero({});
  await lints(["routes/route.ts: contract"], [{ "ESPALIER.mjs": LOCKED, ...bare }, declare], files);
  await lints(["routes/route.ts: contract"], [zero({}), declare, declare], files);
  await refused("layer_weakens_base", [zero({}), { "routes/ESPALIER.mjs": `export const instanceOf = "[other](0..)";\n` }]);
  await refused("layer_weakens_base", [routes(), { "routes/ESPALIER.mjs": `export const instanceOf = "[segment@kebab]+";\n` }]);
  await refused("layer_weakens_base", [base(), { "src/ESPALIER.mjs": `export const instanceOf = "../[x]";\n` }]);
  // Refining the contract at depth zero bypasses nothing; naming a member there has no form.
  await lints(["routes/route.ts: contract", "routes/route.ts: own"], [zero({}), { ...declare, "routes/route.ts.mjs": checked("own") }], files);
  const members = { ...zero({}), "routes/[segment](0..)/[name].test.ts.mjs": INERT };
  await refused("locked_base_directory", [members, { "routes/a.test.ts.mjs": INERT }], /recursive contract/);
  await refused("locked_base_directory", [members, { "routes/parts/bar.ts.mjs": INERT }], /recursive contract/);
});

test("a child that leads back still needs instanceOf, and steps beneath it do not", async () => {
  const slots = routes({
    "routes/[segment@kebab]+/@[slot]/default.ts.mjs": checked("slot"),
    "routes/[segment@kebab]+/@[slot]/{segment}(0..)/ESPALIER.mjs": INERT,
  });
  // The slot's own file occupies dash/, which then needs its route.
  const files = { "routes/dash/route.ts": "", "routes/dash/@a/default.ts": "", "routes/dash/@a/more/route.ts": "" };
  const ran = ["routes/dash/route.ts: contract", "routes/dash/@a/default.ts: slot", "routes/dash/@a/more/route.ts: contract"];
  await lints(ran, [slots, { "routes/dash/@a/more/route.ts.mjs": INERT }], files);
  await refused("invalid_instance", [slots, { "routes/dash/@a/default.ts.mjs": INERT }], /instanceOf = "@\[slot\]"/);
  await lints([...ran, "routes/dash/@a/default.ts: own"], [slots, {
    "routes/dash/@a/ESPALIER.mjs": `export const instanceOf = "@[slot]";\n`, "routes/dash/@a/default.ts.mjs": checked("own"),
  }], files);
});

test("a freeze reaches through a recursive contract, its own directories included", async () => {
  const thaw = { "routes/markets/ESPALIER.mjs": "export const frozen = false;\n" };
  const FROZEN = "export const frozen = true;\n";
  await refused("layer_weakens_base", [routes({}, FROZEN), thaw]);
  // Every real directory speaks before the contract's own ones.
  await refused("layer_weakens_base", [routes({ "routes/[segment@kebab]+/parts/ESPALIER.mjs": FROZEN }), thaw], /parts\/ESPALIER\.mjs/);
  await lints([], [routes(), thaw]);
  const { "routes/ESPALIER.mjs": _, ...bare } = routes({}, FROZEN);
  await lints([], [bare, thaw]);
  // At depth zero the contract's module speaks for the contract's file.
  const zero = routes({}, FROZEN, "[segment](0..)");
  await refused("layer_weakens_base", [zero, { "routes/route.ts.mjs": "export const frozen = false;\n" }]);
  await lints([], [routes({}, INERT, "[segment](0..)"), { "routes/route.ts.mjs": "export const frozen = false;\n" }]);
});

// --- Downstream -----------------------------------------------------------

/** The shape of a published framework: composable layers left open, the last one locked, and a project on it. */
const FRAMEWORK: Files[] = [
  {
    "src/app.ts.mjs": INERT,
    "src/clients/[service@kebab]/client.ts.mjs": checked("client"),
    "src/clients/[service@kebab]/ESPALIER.mjs": `export const description = "a service";\n`,
    "src/routes/api/ESPALIER.mjs": `export const locked = false;\nexport const description = "the API";\n`,
    "src/routes/api/alive/GET/ESPALIER.mjs": `export const instanceOf = "[segment]+";\n`,
    "src/routes/[segment]+/ESPALIER.mjs": "export const abstract = true;\n",
    "src/routes/[segment]+/route.ts.mjs": checked("route"),
  },
  { "src/routes/[segment]+/queries.ts.mjs": "export const optional = true;\n", "src/database/types.ts.mjs": INERT },
  {
    "ESPALIER.mjs": LOCKED,
    "migrations/ESPALIER.mjs": "export const locked = false;\n",
    "migrations/[number=00000]_[subject@snake].sql.mjs": checked("migration", "export const frozen = true;\n"),
  },
];
const PROJECT: Files = {
  "src/clients/cache/client.ts.mjs": `export const guidance = "Redis.";\n`,
  "src/routes/api/films/GET/ESPALIER.mjs": `export const instanceOf = "[segment]+";\nexport const description = "the films";\n`,
  "src/routes/api/films/GET/route.ts.mjs": checked("films"),
  "migrations/00001_films.sql.mjs": `export const instanceOf = "[number=00000]_[subject@snake].sql";\nexport const frozen = false;\n`,
};
const PROJECT_FILES: Files = {
  "src/app.ts": "", "src/database/types.ts": "", "src/clients/cache/client.ts": "", "migrations/00001_films.sql": "",
  "src/routes/api/alive/GET/route.ts": "", "src/routes/api/films/GET/route.ts": "",
};

test("a project on a framework whose last layer locks fills it in, and adds no architecture", async () => {
  await lints([
    "migrations/00001_films.sql: migration", "src/clients/cache/client.ts: client",
    "src/routes/api/alive/GET/route.ts: route", "src/routes/api/films/GET/route.ts: route", "src/routes/api/films/GET/route.ts: films",
  ], [...FRAMEWORK, PROJECT], PROJECT_FILES);
  await refused("locked_base_directory", [...FRAMEWORK, { "src/jobs/[job].ts.mjs": INERT }]);
  // The first layer leaves api/ open, and the last one's lock covers it all the same.
  await refused("locked_base_directory", [...FRAMEWORK, { "src/routes/api/[...path]/x.ts.mjs": INERT }]);
  await refused("layer_weakens_base", [...FRAMEWORK, { "src/routes/api/ESPALIER.mjs": "export const locked = false;\n" }]);
  // Where the locking layer itself opens a directory, anything may be added.
  await lints(["migrations/a.md: note", "src/routes/api/alive/GET/route.ts: route"], [...FRAMEWORK, { "migrations/[note].md.mjs": checked("note") }], {
    "src/app.ts": "", "src/database/types.ts": "", "src/routes/api/alive/GET/route.ts": "", "migrations/a.md": "",
  });
});

test("a last layer that locks its root locks every rule of the open layers beneath it, and no instance of the project's", async () => {
  const prose = `export const guidance = ({ locked }) => \`locked: \${locked}\`;\n`;
  const [first, second, last] = FRAMEWORK as [Files, Files, Files];
  const layers = [
    { ...first, "src/app.ts.mjs": prose, "src/clients/[service@kebab]/ESPALIER.mjs": prose, "src/clients/ESPALIER.mjs": prose },
    second, last,
    // An overlay on one of the open layers' rules leaves it locked.
    { ...PROJECT, "src/clients/cache/ESPALIER.mjs": prose, "src/database/types.ts.mjs": prose },
  ];
  await lints([
    "migrations/00001_films.sql: migration", "src/clients/cache/client.ts: client",
    "src/routes/api/alive/GET/route.ts: route", "src/routes/api/films/GET/route.ts: route", "src/routes/api/films/GET/route.ts: films",
  ], layers, PROJECT_FILES, ({ espalier }, app) => {
    const record = (module: string) => { const { locked, lockedBy } = espalier.modules.get(module)!; return [locked, lockedBy]; };
    for (const module of ["src/app.ts.mjs", "src/clients/[service@kebab]/client.ts.mjs", "src/clients/[service@kebab]/ESPALIER.mjs",
      "src/routes/[segment]+/queries.ts.mjs", "src/routes/api/ESPALIER.mjs", "src/database/types.ts.mjs", "ESPALIER.mjs"]) {
      assert.deepEqual(record(module), [true, "ESPALIER.mjs"], module);
    }
    for (const module of ["src/clients/cache/ESPALIER.mjs", "src/clients/cache/client.ts.mjs", "src/routes/api/films/GET/ESPALIER.mjs", "src/routes/api/films/GET/route.ts.mjs"]) {
      assert.deepEqual(record(module), [false, null], module);
    }
    assert.deepEqual(record("migrations/[number=00000]_[subject@snake].sql.mjs"), [false, "migrations/ESPALIER.mjs"]);
    assert.deepEqual(record("migrations/00001_films.sql.mjs"), [false, null]);
    const directory = (at: string) => espalierLock(espalier, at).locked;
    assert.deepEqual(["src", "src/clients", "src/routes/api", "src/database"].map(directory), [true, true, true, true]);
    assert.deepEqual(["src/clients/cache", "src/routes/api/films", "migrations"].map(directory), [false, false, false]);

    const rule = (at: string) => { const found = resolve(espalier, at); assert.ok(isOwnership(found)); return found.rule.module.guidance; };
    assert.equal(rule("src/app.ts"), "locked: true");
    assert.equal(rule("src/database/types.ts"), "locked: true");
    assert.equal(espalier.nodes.get("src/clients/[service@kebab]")?.body, "locked: true");
    assert.equal(espalier.nodes.get("src/clients/cache")?.body, "locked: false");

    const built = spawnSync(process.execPath, [cli, "build"], { cwd: app, encoding: "utf8" });
    assert.equal(built.status, 0, built.stderr);
    const map = readFileSync(path.join(app, "AGENTS.MD"), "utf8");
    assert.match(map, /^ *\.\/ 🔒$/m);
    assert.match(map, /migrations\/ 🔓/);
    assert.match(map, /🔒 marks where a lock begins/);
    const clients = readFileSync(path.join(app, "src/clients/AGENTS.MD"), "utf8");
    assert.match(clients, /src\/clients\/ 🔒/);
    assert.match(clients, /cache\/ 🔓/);
    const explained = spawnSync(process.execPath, [cli, "explain", "src/app.ts"], { cwd: app, encoding: "utf8" });
    assert.match(explained.stdout, /Locked by\s+ESPALIER\.mjs/);
  });
});

test("explain, create and build read an implicit instance as a declared one, and name no module that is not there", async () => {
  const abstract = base({ [`${CONTRACT}/main.tolk.mjs`]: `export const guidance = "Every main.";\n` }, "export const abstract = true;\n");
  await lints([], [abstract, { "src/Vault/main.tolk.mjs": `export const guidance = "The vault's.";\n` }], {}, (_, app) => {
    const run = (...args: string[]) => {
      const result = spawnSync(process.execPath, [cli, ...args], { cwd: app, encoding: "utf8" });
      return { status: result.status, out: result.stdout + result.stderr };
    };
    // A declared path of an abstract contract can be created, and another cannot.
    const created = run("create", "src/Vault/");
    assert.equal(created.status, 0, created.out);
    assert.equal(existsSync(path.join(app, "src/Vault/main.tolk")), true);
    const other = run("create", "src/Safe/main.tolk");
    assert.equal(other.status, 2);
    assert.match(other.out, /espalier\/src\/Safe\/ESPALIER\.mjs/);

    assert.match(run("explain", "src/Vault/").out, /An instance of src\/\[contract@Pascal\]\//);
    assert.match(run("explain", "src/Vault/main.tolk").out, /Inherits src\/\[contract@Pascal\]\/main\.tolk\.mjs/);

    const built = run("build");
    assert.equal(built.status, 0, built.out);
    assert.equal(run("build", "--check").status, 0);
    const document = readFileSync(path.join(app, "src/Vault/AGENTS.MD"), "utf8");
    assert.match(document, /An instance of `src\/\[contract@Pascal\]\/`/);
    assert.match(document, /The vault's\./);
    // It has no module, and the base would accept one.
    assert.match(document, /Create \[`ESPALIER\.mjs`\]\(\.\.\/\.\.\/espalier\/src\/Vault\/ESPALIER\.mjs\)/);
  });
});

// --- What a reader is told -----------------------------------------------

const cliIn = (app: string) => (...args: string[]): { status: number | null; out: string } => {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: app, encoding: "utf8" });
  return { status: result.status, out: result.stdout + result.stderr };
};

test("generated guidance says whose locks ask for authorization, and whose rules cannot be edited", async () => {
  const BASE_RULES = /Rules that come from an extended base cannot be edited here\./;
  const AUTHORIZATION = /in a locked directory, the members declared there included/;
  const OWN = /The project has locks of its own too, set in `src\/Vault\/ESPALIER\.mjs`\./;
  const LEGEND = /a locked rule of an extended base cannot be edited here, and changing what the project itself locks/;
  const root = async (layers: Files[], expected: [RegExp, boolean][], vault = MAIN): Promise<void> => {
    await lints(RAN, layers, vault, (_, app) => {
      const built = cliIn(app)("build");
      assert.equal(built.status, 0, built.out);
      const document = ["AGENTS.MD", "src/AGENTS.MD", "src/Vault/AGENTS.MD"].map((file) => path.join(app, file)).filter((file) => existsSync(file))
        .map((file) => readFileSync(file, "utf8")).join("\n").replace(/\s+/g, " ");
      for (const [text, present] of expected) assert.equal(text.test(document), present, `${text}: ${present}`);
    });
  };
  const vault = { "src/Vault/ESPALIER.mjs": INERT };
  const locked = { "src/Vault/ESPALIER.mjs": LOCKED };
  await root([base(), vault], [[BASE_RULES, true], [OWN, false], [AUTHORIZATION, false], [LEGEND, true]]);
  await root([base(), locked], [[BASE_RULES, true], [OWN, true], [AUTHORIZATION, true], [LEGEND, true]]);
  await root([unlocked(), { "src/Vault/ESPALIER.mjs": VAULT + LOCKED }], [[BASE_RULES, false], [OWN, false], [AUTHORIZATION, true], [LEGEND, true]]);
  await root([unlocked(), { "src/Vault/ESPALIER.mjs": VAULT }], [[BASE_RULES, false], [AUTHORIZATION, false], [LEGEND, false]]);
  // One espalier alone says what it always has.
  await root([{ ...base() }], [[BASE_RULES, false], [OWN, false], [AUTHORIZATION, true], [LEGEND, false]]);
});

test("a document without a module suggests one wherever creating it is the project's to do, and it then compiles", async () => {
  const stack = [
    routes({ "routes/[segment@kebab]+/deep/er/[name].ts.mjs": INERT, "src/ESPALIER.mjs": LOCKED, [`${CONTRACT}/lib/[any].tolk.mjs`]: `export const guidance = "Parts.";\n` }),
  ];
  const overlay = {
    "routes/markets/candles/route.ts.mjs": `export const guidance = "Candles.";\n`,
    "src/Vault/lib/a.tolk.mjs": `export const guidance = "The first.";\n`,
  };
  const files = { ...ROUTE, "src/Vault/lib/a.tolk": "" };
  const suggested = (app: string): string[] => cliIn(app)("build").out.split("\n").flatMap((line) => {
    const file = /written\s+(\S+)$/.exec(line)?.[1];
    if (file === undefined) return [];
    const link = /Create \[`ESPALIER\.mjs`\]\(([^)]*)\)/.exec(readFileSync(path.join(app, file), "utf8"))?.[1];
    return link === undefined ? [] : [path.join(path.dirname(file), link)];
  });
  await lints(ROUTE_RAN, [...stack, overlay], files, (_, app) => {
    const modules = suggested(app);
    assert.ok(modules.includes("espalier/src/Vault/lib/ESPALIER.mjs") && modules.includes("espalier/routes/markets/candles/ESPALIER.mjs"), modules.join());
    for (const module of modules) {
      const at = path.join(app, module);
      mkdirSync(path.dirname(at), { recursive: true });
      writeFileSync(at, `export const guidance = "Added.";\n`);
      const { status, out } = cliIn(app)("build");
      assert.equal(status, 0, `${module}: ${out}`);
      rmSync(at);
    }
  });
  // Under the project's own lock each would need authorization.
  await lints(ROUTE_RAN, [...stack, { ...overlay, "ESPALIER.mjs": LOCKED }], files, (_, app) => assert.deepEqual(suggested(app), []));
});

test("explain names the instance a rule alone declares by the rules inside it", async () => {
  await lints(ROUTE_RAN, [routes(), { "routes/markets/candles/route.ts.mjs": INERT }], ROUTE, (_, app) => {
    const run = cliIn(app);
    assert.match(run("explain", "routes/markets/candles/").out.replace(/\s+/g, " "), /An instance of routes\/\[segment@kebab\]\+\/, declared by the rules in routes\/markets\/candles\/\./);
    assert.match(run("explain", "routes/markets/candles/route.ts").out, /declared by the rules in routes\/markets\/candles\//);
  });
});

// --- Guarding ------------------------------------------------------------

test("a guard says which of its flags a base refuses, and writes nothing", async () => {
  for (const [closure, flags] of [["frozen", [["--edit", "src/Vault/main.tolk"], ["--open", "src/Vault/"]]], ["sealed", [["--add", "src/Vault/"], ["--open", "src/Vault/"]]]] as const) {
    await lints(RAN, [base({}, `export const ${closure} = true;\n`), {}], MAIN, (_, app) => {
      for (const [flag, target] of flags) {
        const { status, out } = cliIn(app)("guard", "--close", ".", flag, target, "--no-build");
        assert.equal(status, 2);
        assert.match(out, new RegExp(`${target}: ${flag} cannot open it, so nothing was written: src/\\[contract@Pascal\\]/ESPALIER\\.mjs ${closure === "frozen" ? "freezes" : "seals"} it in a base .*the base decides .*\\(guard_invalid_target\\)`));
        assert.equal(existsSync(path.join(app, "espalier")), false);
      }
    });
  }
});

test("a guard closes over what a base reopens, except a lock, which only the project's own export lifts", async () => {
  const at = "src/Vault/ESPALIER.mjs";
  const reopened = "export const locked = false;\nexport const frozen = false;\nexport const sealed = false;\n";
  const stack = (own: Files): Files[] => [unlocked({ [at]: `${VAULT}${reopened}` }), own];
  const guarded = async (own: Files, exports: Record<string, boolean>): Promise<void> => {
    await lints(RAN, stack(own), MAIN, async (_, app) => {
      const { status, out } = cliIn(app)("guard", "--close", ".", "--no-build");
      assert.equal(status, 0, out);
      const source = readFileSync(path.join(app, "espalier", at), "utf8");
      assert.deepEqual(Object.fromEntries([...source.matchAll(/^export const (locked|frozen|sealed) = (true|false);$/gm)].map((found) => [found[1], found[2] === "true"])), exports);
      const repo = await open(undefined, app);
      assert.deepEqual(espalierLock({ nodes: repo.espalier.nodes, layers: repo.espalier.layers!.slice(-1) }, "src/Vault").locked, true);
      assert.equal(cliIn(app)("unguard", "--no-build").status, 0);
      assert.equal(existsSync(path.join(app, "espalier", at)), Object.keys(own).length > 0);
    });
  };
  await guarded({}, { frozen: true, sealed: true });
  // A module of the project's that says nothing leaves the base's word standing, and so would taking its own away.
  await guarded({ [at]: INERT }, { frozen: true, sealed: true });
  await guarded({ [at]: reopened }, { frozen: true, sealed: true });
  // Nothing to write where the base reopens only a lock.
  await lints(RAN, [unlocked({ "src/Vault/ESPALIER.mjs": `${VAULT}export const locked = false;\n` }), {}], MAIN, (_, app) => {
    assert.match(cliIn(app)("guard", "--lock", ".", "--no-build").out, /1 written/);
    assert.equal(cliIn(app)("unguard", "--no-build").status, 0);
  });
});
