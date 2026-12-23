// What an overlay may add under a base's lock, and which contract each added
// name follows. docs/CONFIG.MD "Building on a base".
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
import { OperationalError } from "../src/errors.js";
import { fileSetting, isOwnership, recursiveStep, resolve } from "../src/match.js";
import { directorySetting } from "../src/protection.js";
import { open, type Repository } from "../src/repository.js";

const cli = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), "dist", "src", "cli.js");

type Files = Record<string, string>;
type Outcome = { code: string; message: string } | { issues: string[]; repo: Repository };

const CONFIG = "ignoreFiles: []\nskip: []\nlint:\n  jobs: 1\n";
const LOCKED = 'export const protection = "locked";\n';
const FROZEN = 'export const protection = "frozen";\n';
const OPEN = 'export const protection = "open";\n';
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

test("a static file beside a base's pattern is its instance, whatever the base's setting", async () => {
  const contract = { "src/[name].js.mjs": checked("contract", "export const abstract = true;\n") };
  const cat = { "src/cat.js.mjs": checked("own") };
  for (const lock of [{ "src/ESPALIER.mjs": LOCKED }, {}] as Files[]) {
    await lints(["src/cat.js: contract", "src/cat.js: own"], [{ ...lock, ...contract }, cat], { "src/cat.js": "" }, (repo) => {
      assert.equal(repo.espalier.modules.get("src/cat.js.mjs")?.contract, "src/[name].js.mjs");
    });
  }
});

test("what no contract of the base covers is refused, saying what to do", async () => {
  await refused("locked_base_directory", [base(), { "src/Vault/[any].tolk.mjs": INERT }], /new pattern/);
  await refused("locked_base_directory", [base(), { "src/Vault/notes.md.mjs": INERT }]);
  await refused("locked_base_directory", [base(), { "src/lowercase/ESPALIER.mjs": INERT }], /no contract of|not locked/);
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
  // Nor one at a base's directory whose name the contract does not admit.
  await refused("invalid_instance", [base({ "src/legacy/a.tolk.mjs": INERT }), { "src/legacy/ESPALIER.mjs": `export const instanceOf = "../[contract@Pascal]";\n` }]);
});

test("a constraint may hold one declared member to more", async () => {
  const layer = { "src/Vault/ESPALIER.mjs": INERT, "src/Vault/[...path]/extra.tolk.mjs": checked("extra") };
  await lints([...RAN, "src/Vault/main.tolk: extra"], [unlocked(), layer], MAIN);
  // A constraint is a new rule, which a locked base has no way to approve.
  await refused("locked_base_directory", [base(), layer], /new constraint/);
});

test("a directory a base only selects in is still its contract's", async () => {
  const contract = base({ "src/Vault/[...path]/selected.tolk.mjs": INERT });
  await lints(RAN, [contract, { "src/Vault/ESPALIER.mjs": INERT }], MAIN);
});

test("a base's directory without a module may be described, and not made an instance", async () => {
  const contract = base({ "src/legacy/a.tolk.mjs": INERT, "src/[abs]-x/a.tolk.mjs": INERT });
  await lints([], [contract, { "src/legacy/ESPALIER.mjs": `export const guidance = "Old.";\n` }], { "src/legacy/a.tolk": "" }, (repo) => {
    // Its own module is the project's to edit; the base's rule there is not.
    assert.equal(repo.espalier.modules.get("src/legacy/ESPALIER.mjs")?.protection, "open");
    assert.equal(repo.espalier.modules.get("src/legacy/a.tolk.mjs")?.protection, "locked");
    // The directory is the base's, and stays locked under the project's module.
    assert.deepEqual(directorySetting(repo.espalier, "src/legacy"), { protection: "locked", by: "src/ESPALIER.mjs" });
  });
  await lints(["src/legacy/a.tolk: missing_required_file", "src/q-x/: undeclared_instance"],
    [contract, { "src/[abs]-x/ESPALIER.mjs": "export const abstract = true;\n" }], { "src/q-x/a.tolk": "" });
});

test("describing a member of an ordinary contract that already has files compiles", async () => {
  await lints(["src/Safe/main.tolk: contract", ...RAN], [base(), { "src/Vault/ESPALIER.mjs": `export const guidance = "Holds funds.";\n` }],
    { ...MAIN, "src/Safe/main.tolk": "" }, (repo) => assert.equal(repo.espalier.nodes.get("src/Vault")?.body, "Holds funds."));
});

test("within one espalier and on an open base a static name follows the pattern beside it", async () => {
  const own = { "src/Vault/ESPALIER.mjs": INERT, "src/Vault/main.tolk.mjs": checked("own") };
  const both = [...RAN, "src/Vault/main.tolk: own"];
  await lints(both, [unlocked(), own], MAIN);
  await lints(both, [{ ...base(), ...own }], MAIN);
  await lints(["src/open/x/a.js: contract"], [base({ "src/open/ESPALIER.mjs": OPEN, "src/open/[name]/a.js.mjs": checked("contract") }),
    { "src/open/x/a.js.mjs": INERT }], { "src/open/x/a.js": "" });
});

test("on an open base a project adds rules where the base is silent, and never an exception or an overlapping pattern", async () => {
  await lints(["src/x.css: css"], [unlocked(), { "src/[name].css.mjs": checked("css") }], { "src/x.css": "" });
  await lints(["src/lib/a.ts: lib"], [unlocked(), { "src/lib/a.ts.mjs": checked("lib") }], { "src/lib/a.ts": "" });
  // Inside a member too, where the contract says nothing.
  await lints([...RAN, "src/Vault/notes.md: notes"], [unlocked(), { "src/Vault/ESPALIER.mjs": INERT, "src/Vault/notes.md.mjs": checked("notes") }],
    { ...MAIN, "src/Vault/notes.md": "" });
  await refused("layer_weakens_base", [unlocked(), { "src/Vault/ESPALIER.mjs": "export const instanceOf = null;\n" }]);
  await refused("layer_weakens_base", [unlocked(), { "src/V[rest=a+]/any.tolk.mjs": INERT }]);
  const files = unlocked({ "src/[name].js.mjs": INERT });
  await refused("layer_weakens_base", [files, { "src/cat.js.mjs": "export const instanceOf = null;\n" }]);
  await refused("layer_weakens_base", [files, { "src/c[rest].js.mjs": INERT }]);
  // Under a lock the same are refused as additions to the locked place.
  await refused("locked_base_directory", [base(), { "src/Vault/ESPALIER.mjs": "export const instanceOf = null;\n" }], /exception/);
  // Within one espalier each is the project's own to write.
  await lints(["src/cat.js: own"], [{ "src/[name].js.mjs": checked("contract"), "src/cat.js.mjs": checked("own", "export const instanceOf = null;\n") }], { "src/cat.js": "" });
});

// --- A looser setting -----------------------------------------------------

const VAULT = `export const instanceOf = "../[contract@Pascal]";\n`;

test("an instance never sets a looser protection than a base gives it, whatever the base's own setting", async () => {
  for (const looser of [OPEN, LOCKED]) {
    const layer = { "src/Vault/ESPALIER.mjs": `${VAULT}${looser}` };
    await refused("layer_weakens_base", [base({}, FROZEN), layer], /src\/\[contract@Pascal\]\/ESPALIER\.mjs/);
    await refused("layer_weakens_base", [base({}, FROZEN), { "src/Vault/ESPALIER.mjs": looser }]);
    await refused("layer_weakens_base", [unlocked({}, FROZEN), layer]);
    // A directory around it answers where the contract says nothing, and the contract's own statement is nearer.
    await refused("layer_weakens_base", [base({ "src/ESPALIER.mjs": FROZEN }), layer]);
    await lints(RAN, [base({ "src/ESPALIER.mjs": FROZEN }, looser), layer], MAIN);
    // Matching paths, in either case.
    await refused("layer_weakens_base", [unlocked({ "src/Vault/ESPALIER.mjs": `${VAULT}${FROZEN}` }), layer]);
  }
  // Equal and stricter ones are free.
  await lints(RAN, [base({}, FROZEN), { "src/Vault/ESPALIER.mjs": FROZEN }], MAIN);
  await lints(RAN, [base(), { "src/Vault/ESPALIER.mjs": FROZEN }], MAIN);
});

test("a restated file and a file instance answer to the base's setting too", async () => {
  const frozen = checked("contract", FROZEN);
  const thaw = { "src/Vault/ESPALIER.mjs": VAULT, "src/Vault/main.tolk.mjs": OPEN };
  const rule = { [`${CONTRACT}/main.tolk.mjs`]: frozen };
  await refused("layer_weakens_base", [base(rule), thaw], /main\.tolk\.mjs/);
  await refused("layer_weakens_base", [unlocked(rule), thaw]);
  // The contract's directory freezes what its silent rule owns.
  await refused("layer_weakens_base", [base({}, FROZEN), thaw]);
  await lints(RAN, [unlocked(), thaw], MAIN);

  const migrations = { "sql/[number=0000]_[name].sql.mjs": frozen };
  for (const lock of [{ "sql/ESPALIER.mjs": LOCKED }, {}] as Files[]) {
    await refused("layer_weakens_base", [{ ...lock, ...migrations }, { "sql/0001_users.sql.mjs": OPEN }]);
    await lints(["sql/0001_users.sql: contract"], [{ ...lock, ...migrations }, { "sql/0001_users.sql.mjs": INERT }], { "sql/0001_users.sql": "" });
  }
});

test("a declared group is an instance by its own instanceOf, and answers to the base's setting", async () => {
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
  const thaw = { "sql/0001_[name].sql.mjs": `${reference}${OPEN}` };
  await refused("layer_weakens_base", [{ ...lock, ...rule(FROZEN) }, thaw]);
  await refused("layer_weakens_base", [rule(FROZEN), thaw]);
  await refused("layer_weakens_base", [{ ...lock, ...rule("") }, thaw]);
  await lints([], [rule(""), thaw], files);

  // Inside a member: the contract's declaration of the same group speaks first.
  const steps = unlocked({
    [`${CONTRACT}/steps/[number=0000]_[name].sql.mjs`]: `export const groups = { step: { by: ["number"], guidance: "" } };\n`,
    [`${CONTRACT}/steps/0001_[name].sql.mjs`]: `${reference}${FROZEN}export const optional = true;\n`,
  });
  const inner = (number: string): Files => ({ [`src/Vault/steps/${number}_[name].sql.mjs`]: `${reference}${OPEN}` });
  await refused("layer_weakens_base", [steps, inner("0001")]);
  await lints([...RAN], [steps, inner("0002")], { ...MAIN, "src/Vault/steps/0002_a.sql": "" });
});

test("a project may open what only it closed, down to what its base gives", async () => {
  await lints(RAN, [base(), { "src/Vault/ESPALIER.mjs": FROZEN, "src/Vault/main.tolk.mjs": LOCKED }], MAIN);
  await lints(RAN, [unlocked(), { "src/Vault/ESPALIER.mjs": FROZEN, "src/Vault/main.tolk.mjs": OPEN }], MAIN);
});

// --- Locks ----------------------------------------------------------------

test("\"open\" where a layer beneath locks is refused, with or without a lock of its own above", async () => {
  await refused("layer_weakens_base", [base(), { "src/ESPALIER.mjs": OPEN }]);
  await refused("layer_weakens_base", [base(), { "ESPALIER.mjs": LOCKED, "src/ESPALIER.mjs": OPEN }]);
  await refused("layer_weakens_base", [base(), { "src/Vault/ESPALIER.mjs": OPEN }]);
  await refused("layer_weakens_base", [base(), { "src/Vault/main.tolk.mjs": OPEN }]);
  // Two layers down, although the one between says nothing.
  await refused("layer_weakens_base", [base(), {}, { "src/ESPALIER.mjs": OPEN }]);
});

test("a module is locked when a layer locks its path and that layer or one beneath it has it", async () => {
  const layer = { "src/Vault/ESPALIER.mjs": `export const guidance = ({ protection }) => \`protection: \${protection}\`;\n`, [`${CONTRACT}/main.tolk.mjs`]: INERT };
  await lints(RAN, [base(), layer], MAIN, (repo) => {
    const { espalier } = repo;
    assert.equal(espalier.modules.get("src/Vault/ESPALIER.mjs")?.protection, "open");
    assert.equal(espalier.nodes.get("src/Vault")?.body, "protection: open");
    assert.equal(directorySetting(espalier, "src/Vault").protection, "open");
    assert.equal(directorySetting(espalier, "src").protection, "locked");
    const rule = espalier.modules.get(`${CONTRACT}/main.tolk.mjs`)!;
    assert.deepEqual([rule.protection, rule.protectedBy], ["locked", "src/ESPALIER.mjs"]);
  });
  await lints(RAN, [base(), { ...layer, "ESPALIER.mjs": LOCKED }], MAIN, (repo) => {
    const vault = repo.espalier.modules.get("src/Vault/ESPALIER.mjs")!;
    assert.deepEqual([vault.protection, vault.protectedBy], ["locked", "ESPALIER.mjs"]);
    assert.equal(repo.espalier.modules.get(`${CONTRACT}/main.tolk.mjs`)?.protectedBy, "src/ESPALIER.mjs");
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
  await refused("locked_base_directory", [routes(), { "routes/markets/other.ts.mjs": INERT }]);
  await refused("locked_base_directory", [routes(), { "routes/Bad/route.ts.mjs": INERT }]);
  await refused("locked_base_directory", [routes(), { "routes/markets/Bad/route.ts.mjs": INERT }]);
  await refused("invalid_instance", [routes(), { "routes/Bad/ESPALIER.mjs": `export const instanceOf = "[segment@kebab]+";\n` }]);
  await refused("locked_base_directory", [routes(), { "routes/route.ts.mjs": INERT }]);
  await refused("locked_base_directory", [routes(), { "routes/markets/[...path]/x.ts.mjs": INERT }]);
  // A level the base names becomes an instance once a rule stands in it, described there or not.
  const inner = { "routes/api/x/ESPALIER.mjs": `export const instanceOf = "[segment@kebab]+";\nexport const optional = true;\n` };
  await lints(["routes/api/route.ts: contract"], [routes(inner), { "routes/api/route.ts.mjs": INERT }], { "routes/api/route.ts": "" });
  await lints(["routes/api/route.ts: contract"], [routes({ ...inner, "routes/api/ESPALIER.mjs": INERT }), { "routes/api/route.ts.mjs": INERT }], { "routes/api/route.ts": "" });
  // Without the lock it is an instance all the same.
  const { "routes/ESPALIER.mjs": _, ...bare } = routes();
  await lints(["routes/markets/route.ts: contract"], [bare, { "routes/markets/route.ts.mjs": INERT }], { "routes/markets/route.ts": "" });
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
  await refused("invalid_instance", [zero({}), { "routes/ESPALIER.mjs": `export const instanceOf = "[other](0..)";\n` }]);
  await refused("invalid_instance", [routes(), { "routes/ESPALIER.mjs": `export const instanceOf = "[segment@kebab]+";\n` }]);
  await refused("invalid_instance", [base(), { "src/ESPALIER.mjs": `export const instanceOf = "../[x]";\n` }]);
  // Refining the contract at depth zero bypasses nothing; naming a member there has no form.
  await lints(["routes/route.ts: contract", "routes/route.ts: own"], [zero({}), { ...declare, "routes/route.ts.mjs": checked("own") }], files);
  const members = { ...zero({}), "routes/[segment](0..)/[name].test.ts.mjs": INERT };
  await refused("invalid_instance", [members, { "routes/a.test.ts.mjs": INERT }], /cannot be declared there yet/);
  await refused("invalid_instance", [members, { "routes/parts/bar.ts.mjs": INERT }]);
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
  const thaw = { "routes/markets/ESPALIER.mjs": OPEN };
  await refused("layer_weakens_base", [routes({}, FROZEN), thaw]);
  await refused("layer_weakens_base", [routes(), thaw]);
  const open = (extra: Files, contract?: string, segment?: string): Files => {
    const { "routes/ESPALIER.mjs": _, ...bare } = routes(extra, contract, segment);
    return bare;
  };
  await refused("layer_weakens_base", [open({}, FROZEN), thaw]);
  await lints([], [open({}), thaw]);
  // At depth zero the contract's module speaks for the contract's file.
  const file = { "routes/route.ts.mjs": OPEN };
  await refused("layer_weakens_base", [open({}, FROZEN, "[segment](0..)"), file]);
  await refused("layer_weakens_base", [routes({}, INERT, "[segment](0..)"), file]);
  await lints([], [open({}, INERT, "[segment](0..)"), file]);
});

// --- Downstream -----------------------------------------------------------

/** The shape of a published framework: composable layers left open, the last one locked, and a project on it. */
const FRAMEWORK: Files[] = [
  {
    "src/app.ts.mjs": INERT,
    "src/clients/[service@kebab]/client.ts.mjs": checked("client"),
    "src/clients/[service@kebab]/ESPALIER.mjs": `export const description = "a service";\n`,
    "src/routes/api/ESPALIER.mjs": `${OPEN}export const description = "the API";\n`,
    "src/routes/api/alive/GET/ESPALIER.mjs": `export const instanceOf = "[segment]+";\n`,
    "src/routes/[segment]+/ESPALIER.mjs": "export const abstract = true;\n",
    "src/routes/[segment]+/route.ts.mjs": checked("route"),
  },
  { "src/routes/[segment]+/queries.ts.mjs": "export const optional = true;\n", "src/database/types.ts.mjs": INERT },
  {
    "ESPALIER.mjs": LOCKED,
    "migrations/ESPALIER.mjs": OPEN,
    "migrations/[number=00000]_[subject@snake].sql.mjs": checked("migration", FROZEN),
  },
];
const PROJECT: Files = {
  "src/clients/cache/client.ts.mjs": `export const guidance = "Redis.";\n`,
  "src/routes/api/films/GET/ESPALIER.mjs": `export const instanceOf = "[segment]+";\nexport const description = "the films";\n`,
  "src/routes/api/films/GET/route.ts.mjs": checked("films"),
  "migrations/00001_films.sql.mjs": `export const description = "films";\n`,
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
  await refused("layer_weakens_base", [...FRAMEWORK, { "src/routes/api/ESPALIER.mjs": OPEN }]);
  // Where the locking layer itself opens a directory, anything may be added.
  await lints(["migrations/a.md: note", "src/routes/api/alive/GET/route.ts: route"], [...FRAMEWORK, { "migrations/[note].md.mjs": checked("note") }], {
    "src/app.ts": "", "src/database/types.ts": "", "src/routes/api/alive/GET/route.ts": "", "migrations/a.md": "",
  });
});

test("a last layer that locks its root locks every rule of the open layers beneath it, and no instance of the project's", async () => {
  const prose = `export const guidance = ({ protection }) => \`protection: \${protection}\`;\n`;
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
    const record = (module: string) => { const { protection, protectedBy } = espalier.modules.get(module)!; return [protection, protectedBy]; };
    for (const module of ["src/app.ts.mjs", "src/clients/[service@kebab]/client.ts.mjs", "src/clients/[service@kebab]/ESPALIER.mjs",
      "src/routes/[segment]+/queries.ts.mjs", "src/routes/api/ESPALIER.mjs", "src/database/types.ts.mjs", "ESPALIER.mjs"]) {
      assert.deepEqual(record(module), ["locked", "ESPALIER.mjs"], module);
    }
    for (const module of ["src/clients/cache/ESPALIER.mjs", "src/clients/cache/client.ts.mjs", "src/routes/api/films/GET/ESPALIER.mjs", "src/routes/api/films/GET/route.ts.mjs"]) {
      assert.deepEqual(record(module), ["open", null], module);
    }
    assert.deepEqual(record("migrations/[number=00000]_[subject@snake].sql.mjs"), ["frozen", "migrations/[number=00000]_[subject@snake].sql.mjs"]);
    assert.deepEqual(record("migrations/00001_films.sql.mjs"), ["open", null]);
    const directory = (at: string) => directorySetting(espalier, at).protection;
    assert.deepEqual(["src", "src/clients", "src/routes/api", "src/database"].map(directory), ["locked", "locked", "locked", "locked"]);
    assert.deepEqual(["src/clients/cache", "src/routes/api/films", "migrations"].map(directory), ["open", "open", "open"]);

    const rule = (at: string) => { const found = resolve(espalier, at); assert.ok(isOwnership(found)); return found.rule.module.guidance; };
    assert.equal(rule("src/app.ts"), "protection: locked");
    assert.equal(rule("src/database/types.ts"), "protection: locked");
    assert.equal(espalier.nodes.get("src/clients/[service@kebab]")?.body, "protection: locked");
    assert.equal(espalier.nodes.get("src/clients/cache")?.body, "protection: open");

    const built = spawnSync(process.execPath, [cli, "build"], { cwd: app, encoding: "utf8" });
    assert.equal(built.status, 0, built.stderr);
    const map = readFileSync(path.join(app, "AGENTS.MD"), "utf8");
    assert.match(map, /^    \.\/$/m, "a lock has no mark beside code");
    assert.match(map, /Rules that come from an extended base cannot be changed here/);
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

test("generated guidance says whose rules need approval, and whose cannot be changed", async () => {
  const BASE_RULES = /Rules that come from an extended base cannot be changed here\./;
  const APPROVAL = /So does adding a pattern, a constraint, an exception \(`instanceOf = null`\) or a name no pattern admits/;
  const POINTER = /Before changing a rule, ask `espalier explain <path>` whether it is locked\./;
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
  await root([base(), vault], [[BASE_RULES, true], [APPROVAL, false], [POINTER, true]]);
  await root([base(), locked], [[BASE_RULES, true], [APPROVAL, true], [POINTER, true]]);
  await root([unlocked(), { "src/Vault/ESPALIER.mjs": VAULT + LOCKED }], [[BASE_RULES, true], [APPROVAL, true], [POINTER, true]]);
  await root([unlocked(), { "src/Vault/ESPALIER.mjs": VAULT }], [[BASE_RULES, true], [APPROVAL, false], [POINTER, true]]);
  // One espalier alone says what it always has.
  await root([{ ...base() }], [[BASE_RULES, false], [APPROVAL, true], [POINTER, true]]);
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
  // A directory's first module is free under the project's own lock too.
  await lints(ROUTE_RAN, [...stack, { ...overlay, "ESPALIER.mjs": LOCKED }], files, (_, app) => {
    const modules = suggested(app);
    assert.ok(modules.includes("espalier/src/Vault/lib/ESPALIER.mjs") && modules.includes("espalier/routes/markets/candles/ESPALIER.mjs"), modules.join());
  });
});

test("explain names the instance a rule alone declares by the rules inside it", async () => {
  await lints(ROUTE_RAN, [routes(), { "routes/markets/candles/route.ts.mjs": INERT }], ROUTE, (_, app) => {
    const run = cliIn(app);
    assert.match(run("explain", "routes/markets/candles/").out.replace(/\s+/g, " "), /An instance of routes\/\[segment@kebab\]\+\/, declared by the rules in routes\/markets\/candles\/\./);
    assert.match(run("explain", "routes/markets/candles/route.ts").out, /declared by the rules in routes\/markets\/candles\//);
  });
});

// --- Guarding ------------------------------------------------------------

test("a guard refuses to open what a base freezes, and writes nothing", async () => {
  await lints(RAN, [base({}, FROZEN), {}], MAIN, (_, app) => {
    for (const target of ["src/Vault/main.tolk", "src/Vault/"]) {
      const { status, out } = cliIn(app)("guard", "--close", ".", "--open", target, "--no-build");
      assert.equal(status, 2);
      assert.match(out, new RegExp(`${target}: --open cannot open it, so nothing was written: src/\\[contract@Pascal\\]/ESPALIER\\.mjs freezes it in a base .*the base decides .*\\(guard_invalid_target\\)`));
      assert.equal(existsSync(path.join(app, "espalier")), false);
    }
  });
});

test("a guard closes over what a base opens, with nothing to write there: each layer answers for itself", async () => {
  const at = "src/Vault/ESPALIER.mjs";
  const guarded = async (own: Files): Promise<void> => {
    await lints(RAN, [unlocked({ [at]: `${VAULT}${OPEN}` }), own], MAIN, async (_, app) => {
      const { status, out } = cliIn(app)("guard", "--close", ".", "--no-build");
      assert.equal(status, 0, out);
      const module = path.join(app, "espalier", at);
      // The project's own looser setting is taken away, and nothing takes its place.
      if (existsSync(module)) assert.doesNotMatch(readFileSync(module, "utf8"), /^export const protection/m);
      assert.equal(existsSync(module), Object.keys(own).length > 0);
      const repo = await open(undefined, app);
      const owner = repo.resolve("src/Vault/main.tolk");
      assert.deepEqual(fileSetting(repo.espalier, "src/Vault/main.tolk", owner), { protection: "frozen", by: "ESPALIER.mjs" });
      assert.equal(cliIn(app)("unguard", "--no-build").status, 0);
      if (Object.keys(own).length > 0) assert.equal(readFileSync(module, "utf8"), own[at]);
    });
  };
  await guarded({});
  await guarded({ [at]: INERT });
  await guarded({ [at]: OPEN });
});

test("a name a base makes an exception stays one under an overlay that says nothing of it", async () => {
  const exception = { "src/[name].js.mjs": checked("contract"), "src/cat.js.mjs": checked("own", "export const instanceOf = null;\n") };
  for (const lock of [{ "src/ESPALIER.mjs": LOCKED }, {}] as Files[]) {
    await lints(["src/cat.js: own", "src/cat.js: more"], [{ ...lock, ...exception }, { "src/cat.js.mjs": checked("more") }], { "src/cat.js": "" });
    await refused("layer_weakens_base", [{ ...lock, ...exception }, { "src/cat.js.mjs": `export const instanceOf = "[name].js.mjs";\n` }]);
  }
});
