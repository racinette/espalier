// `protection`, and membership by name. docs/LOCKS.MD.
//
// A unit test rather than fixtures because each claim is a difference between
// neighbours: the same tree with one export added, moved or taken away. What
// `lint --base` makes of a setting is in locks.test.ts, and what an overlay
// may add in layers-overlay.test.ts.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { check } from "../src/api.js";
import { OperationalError } from "../src/errors.js";
import { fileSetting, isOwnership } from "../src/match.js";
import { settle, refusesFile, type Protection } from "../src/protection.js";
import { open, type Repository } from "../src/repository.js";

type Files = Record<string, string>;

const INERT = 'export const guidance = "";\n';
const NULL = "export const instanceOf = null;\n";
const set = (protection: Protection): string => `export const protection = "${protection}";\n`;
/** A rule whose check reports every file it runs on, so an issue proves it ran. */
const checked = (name: string, extra = ""): string =>
  `${extra}export function lint({ emit }) { emit({ code: ${JSON.stringify(name)}, message: "ran" }); }\n`;

/** Opens a scratch repository, and lints it. */
async function repository(modules: Files, files: Files, body: (repo: Repository, issues: string[]) => void | Promise<void>): Promise<void> {
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-protection-"));
  try {
    const put = (name: string, contents: string): void => {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), contents);
    };
    put("espalier.config.yaml", "ignoreFiles: []\nskip: []\n");
    for (const [module, contents] of Object.entries(modules)) put(`espalier/${module}`, contents);
    for (const [file, contents] of Object.entries(files)) put(file, contents);
    const repo = await open(undefined, root);
    await body(repo, (await check({ cwd: root, jobs: 1 })).map((issue) => `${issue.path}: ${issue.code}`).sort());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const lints = (expected: string[], modules: Files, files: Files): Promise<void> =>
  repository(modules, files, (_, issues) => assert.deepEqual(issues, [...expected].sort()));

async function refused(code: string, modules: Files, message: RegExp): Promise<void> {
  await assert.rejects(repository(modules, {}, () => {}), (error: unknown) => {
    assert.ok(error instanceof OperationalError);
    assert.equal(error.code, code, error.message);
    assert.match(error.message, message);
    return true;
  });
}

// --- Which setting applies -----------------------------------------------

test("the most specific statement decides, in one order for a rule and its files", async () => {
  // Nearest first. Each is taken away in turn, and the next one answers.
  const order: Array<[module: string, protection: Protection]> = [
    ["src/features/billing/api.ts.mjs", "open"],
    ["src/features/[feature]/api.ts.mjs", "locked"],
    ["src/features/billing/ESPALIER.mjs", "frozen"],
    ["src/features/[feature]/ESPALIER.mjs", "open"],
    ["src/features/ESPALIER.mjs", "frozen"],
    ["src/ESPALIER.mjs", "open"],
    ["ESPALIER.mjs", "locked"],
  ];
  const modules: Files = Object.fromEntries(order.map(([module, protection]) => [module, set(protection)]));
  const answers = async (expected: { protection: Protection; by: string | null }): Promise<void> => {
    await repository(modules, { "src/features/billing/api.ts": "" }, ({ espalier, resolve }) => {
      const file = "src/features/billing/api.ts";
      const owner = resolve(file);
      assert.ok(isOwnership(owner));
      assert.deepEqual(fileSetting(espalier, file, owner), expected);
      const { protection, protectedBy } = espalier.modules.get("src/features/billing/api.ts.mjs")!;
      assert.deepEqual({ protection, by: protectedBy }, expected);
    });
  };
  for (const [module, protection] of order) {
    await answers({ protection, by: module });
    modules[module] = INERT;
  }
  await answers({ protection: "open", by: null });
});

test("a member's note and a group's declaration follow their contract before their directory", async () => {
  await repository({
    "sql/ESPALIER.mjs": set("open"),
    "sql/[num=0000]_[name].sql.mjs": `${set("locked")}export const groups = { step: { by: ["num"] } };\n`,
    "sql/0001_[name].sql.mjs": 'export const instanceOf = "[num=0000]_[name].sql.mjs";\n',
    "sql/0002_users.sql.mjs": INERT,
    "sql/other.sql.mjs": INERT,
  }, { "sql/0001_a.sql": "", "sql/0002_users.sql": "", "sql/other.sql": "" }, ({ espalier }) => {
    const setting = (module: string) => { const found = espalier.modules.get(module)!; return [found.protection, found.protectedBy]; };
    assert.deepEqual(setting("sql/0001_[name].sql.mjs"), ["locked", "sql/[num=0000]_[name].sql.mjs"]);
    assert.deepEqual(setting("sql/0002_users.sql.mjs"), ["locked", "sql/[num=0000]_[name].sql.mjs"]);
    assert.deepEqual(setting("sql/other.sql.mjs"), ["open", "sql/ESPALIER.mjs"]);
  });
});

test("a constraint is locked by its directory, and may say so itself", async () => {
  await repository({
    "src/ESPALIER.mjs": set("frozen"), "src/a.ts.mjs": INERT,
    "src/[...path]/one.ts.mjs": INERT, "src/[...path]/two.ts.mjs": set("locked"), "src/[...path]/three.ts.mjs": set("open"),
  }, { "src/a.ts": "" }, ({ espalier }) => {
    const setting = (name: string) => espalier.modules.get(`src/[...path]/${name}.ts.mjs`)!.protection;
    assert.deepEqual(["one", "two", "three"].map(setting), ["frozen", "locked", "open"]);
  });
});

test("groups that could share a file may state the same protection", async () => {
  const group = (text: string): string => `export const instanceOf = "[a=0+]_[b].ts.mjs";\n${text}`;
  const modules = (other: string): Files => ({
    "src/[a=0+]_[b].ts.mjs": 'export const groups = { release: { by: ["a"] }, name: { by: ["b"] } };\n',
    "src/1_[b].ts.mjs": group(set("frozen")), "src/[a=0+]_users.ts.mjs": group(other),
  });
  const files = { "src/1_a.ts": "", "src/2_users.ts": "" };
  await lints([], modules(set("frozen")), files);
  await refused("conflicting_protection", modules(set("locked")), /1_\[b\]\.ts/);
});

test("each layer answers alone and the strictest answer holds", () => {
  const layer = (statements: Record<string, Protection>) => ({ protection: new Map(Object.entries(statements)) });
  assert.deepEqual(settle([layer({ a: "open", b: "frozen" }), layer({ b: "locked" })], ["a", "b"]), { protection: "locked", by: "b" });
  assert.deepEqual(settle([layer({ b: "locked" }), layer({ a: "open" })], ["a", "b"]), { protection: "locked", by: "b" });
  assert.deepEqual(settle([layer({})], ["a", "b"]), { protection: "open", by: null });
});

test("a frozen statement refuses a file when its thing had some, and passes to the next when it had none", () => {
  const layer = { protection: new Map<string, Protection>([["pattern", "frozen"], ["inner", "frozen"], ["outer", "frozen"], ["reopened", "open"]]) };
  const speaker = (module: string, occupied: boolean) => ({ module, occupied: () => occupied });
  const pattern = speaker("pattern", false);
  assert.equal(refusesFile([layer], [pattern]), null);
  assert.equal(refusesFile([layer], [pattern, speaker("inner", true), speaker("outer", true)]), "inner");
  assert.equal(refusesFile([layer], [pattern, speaker("inner", false), speaker("outer", true)]), "outer");
  assert.equal(refusesFile([layer], [pattern, speaker("reopened", true), speaker("outer", true)]), null);
});

// --- A rule applies to everything it matches -----------------------------

test("a static name a sibling pattern admits is its instance, and instanceOf there changes nothing", async () => {
  const contract = { "src/[feature]/ESPALIER.mjs": INERT, "src/[feature]/api.ts.mjs": checked("contract"), "src/[feature]/[part].md.mjs": checked("part") };
  const files = { "src/billing/api.ts": "", "src/billing/notes.md": "" };
  const ran = ["src/billing/api.ts: contract", "src/billing/notes.md: part"];
  for (const own of [
    { "src/billing/ESPALIER.mjs": INERT },
    { "src/billing/ESPALIER.mjs": 'export const instanceOf = "../[feature]";\n' },
    { "src/billing/api.ts.mjs": INERT },
    { "src/billing/notes.md.mjs": INERT },
  ] as Files[]) {
    await repository({ ...contract, ...own }, files, ({ espalier }, issues) => {
      assert.deepEqual(issues, ran, Object.keys(own)[0]);
      assert.equal(espalier.nodes.get("src/billing")?.instanceOf, "../[feature]");
    });
  }
  // Declared, it is required, as any instance is.
  await lints(["src/billing: missing_required_directory", "src/billing/api.ts: missing_required_file"], { ...contract, "src/billing/ESPALIER.mjs": INERT }, {});
  // And a member of an abstract contract is declared by it.
  await lints(["src/a.ts: contract", "src/b.ts: contract", "src/b.ts: undeclared_instance"],
    { "src/[name].ts.mjs": checked("contract", "export const abstract = true;\n"), "src/a.ts.mjs": INERT }, { "src/a.ts": "", "src/b.ts": "" });
});

test("an exception is a rule of its own, which the pattern beside it does not reach", async () => {
  await lints(["src/special.ts: own"], { "src/[name].ts.mjs": checked("contract"), "src/special.ts.mjs": checked("own", NULL) }, { "src/special.ts": "" });
  await lints(["src/lib/other.md: own"], {
    "src/[feature]/api.ts.mjs": checked("contract"), "src/lib/ESPALIER.mjs": NULL, "src/lib/other.md.mjs": checked("own"),
  }, { "src/lib/other.md": "" });
});

test("a stale exception is refused, naming the module", async () => {
  await refused("invalid_instance", { "src/[name=a+].ts.mjs": INERT, "src/Special.ts.mjs": NULL }, /src\/Special\.ts/);
  await refused("invalid_instance", { "src/[feature=a+]/api.ts.mjs": INERT, "src/Lib/ESPALIER.mjs": NULL, "src/Lib/a.ts.mjs": INERT }, /src\/Lib/);
});

test("a narrower pattern owns its names, says nothing, and is no member", async () => {
  await lints(["src/a.ts: broad", "src/test-a.ts: narrow", "src/test-one.ts: narrow", "src/test-one.ts: own"], {
    "src/[name].ts.mjs": checked("broad"), "src/test-[name].ts.mjs": checked("narrow"),
    // Its contract is the pattern that owns the name, not the broader one.
    "src/test-one.ts.mjs": checked("own"),
  }, { "src/a.ts": "", "src/test-a.ts": "", "src/test-one.ts": "" });
});

// --- What an instance may add --------------------------------------------

test("an instance declares modules where its contract is silent, and the contract's own still hold", async () => {
  const base = { "packages/[package]/package.json.mjs": checked("manifest") };
  const own = { "packages/api/src/[file].ts.mjs": checked("source") };
  const file = { "packages/api/src/a.ts": "" };
  await lints(["packages/api/package.json: manifest", "packages/api/src/a.ts: source"], { ...base, ...own }, { ...file, "packages/api/package.json": "" });
  await lints(["packages/api/package.json: missing_required_file", "packages/api/src/a.ts: source"], { ...base, ...own }, file);
  // The addition is that instance's alone.
  await lints(["packages/api/package.json: manifest", "packages/api/src/a.ts: source", "packages/web/package.json: manifest", "packages/web/src/a.ts: unexpected_path"],
    { ...base, ...own }, { ...file, "packages/api/package.json": "", "packages/web/package.json": "", "packages/web/src/a.ts": "" });
  // A pattern there may be broader than the contract's names, and never take one of them.
  await lints(["packages/api/other.json: own", "packages/api/package.json: manifest"], { ...base, "packages/api/[name].json.mjs": checked("own") },
    { "packages/api/package.json": "", "packages/api/other.json": "" });
  await refused("invalid_instance", { "p/[package]/[name].ts.mjs": INERT, "p/api/test-[name].ts.mjs": INERT }, /would take names from \[name\]\.ts/);
});

test("a nested espalier starts open from its own root", async () => {
  await repository({ "ESPALIER.mjs": set("frozen"), "a.ts.mjs": INERT }, {
    "a.ts": "", "child/espalier.config.yaml": "ignoreFiles: []\nskip: []\n", "child/espalier/b.ts.mjs": INERT, "child/b.ts": "",
  }, async ({ config }) => {
    const child = await open(undefined, path.join(config.root, "child"));
    assert.equal(child.espalier.modules.get("b.ts.mjs")!.protection, "open");
  });
});
