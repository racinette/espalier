// `needsApproval`, and membership by name. docs/APPROVAL.MD.
//
// A unit test rather than fixtures because each claim is a difference between
// neighbours: the same tree with one export added, moved or taken away. What
// `lint --base` makes of a setting is in approval.test.ts, and what an overlay
// may add in layers-overlay.test.ts.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { check } from "../src/api.js";
import { OperationalError } from "../src/errors.js";
import { fileSetting, isOwnership } from "../src/match.js";
import { approvalOf, approvalSource, settingOf, type ApprovalStatement } from "../src/approval.js";
import { open, type Repository } from "../src/repository.js";

type Files = Record<string, string>;

const INERT = 'export const guidance = "";\n';
const NULL = "export const instanceOf = null;\n";
const set = (statement: ApprovalStatement): string => `export const needsApproval = ${approvalSource(statement)};\n`;
/** A rule whose check reports every file it runs on, so an issue proves it ran. */
const checked = (name: string, extra = ""): string =>
  `${extra}export function lint({ emit }) { emit({ code: ${JSON.stringify(name)}, message: "ran" }); }\n`;

/** Opens a scratch repository, and lints it. */
async function repository(modules: Files, files: Files, body: (repo: Repository, issues: string[]) => void | Promise<void>): Promise<void> {
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-approval-"));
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

test("each key is answered by the nearest module that states it, and a contract does not speak for its members", async () => {
  // Nearest first, and no two alike, so an answer read from the wrong module shows.
  const order: Array<[module: string, statement: ApprovalStatement]> = [
    ["src/features/billing/api.ts.mjs", { files: true }],
    ["src/features/billing/ESPALIER.mjs", { rules: true }],
    ["src/features/ESPALIER.mjs", { rules: false, files: false }],
    ["src/ESPALIER.mjs", { files: true }],
    ["ESPALIER.mjs", { rules: true, files: false }],
  ];
  const modules: Files = {
    ...Object.fromEntries(order.map(([module, statement]) => [module, set(statement)])),
    // The contract and its rule, which answer for themselves alone.
    "src/features/[feature]/ESPALIER.mjs": set({ rules: false }), "src/features/[feature]/api.ts.mjs": set({ rules: true }),
  };
  const file = "src/features/billing/api.ts";
  const decides = (key: "rules" | "files") => {
    const found = order.find(([module, statement]) => modules[module] !== INERT && statement[key] !== undefined);
    return found === undefined ? { needed: false, by: null } : { needed: found[1][key]!, by: found[0] };
  };
  for (const [module] of [...order, [null]] as const) {
    await repository(modules, { [file]: "" }, ({ espalier, resolve }) => {
      const owner = resolve(file);
      assert.ok(isOwnership(owner));
      assert.deepEqual(fileSetting(espalier, file, owner), decides("files"), module ?? "none");
      assert.deepEqual(settingOf(espalier, `${file}.mjs`, "rules"), decides("rules"), module ?? "none");
      assert.deepEqual(approvalOf(espalier, `${file}.mjs`), { rules: decides("rules").needed, files: decides("files").needed });
    });
    if (module !== null) modules[module] = INERT;
  }
});

test("a declared group speaks for its files, between a file's own module and its directory", async () => {
  await repository({
    "sql/ESPALIER.mjs": set({ rules: true, files: true }),
    "sql/[num=0000]_[name].sql.mjs": `${set({ rules: false })}export const groups = { step: { by: ["num"] } };\n`,
    "sql/0001_[name].sql.mjs": `${set({ files: false })}export const instanceOf = "[num=0000]_[name].sql.mjs";\n`,
    "sql/0001_a.sql.mjs": set({ files: true }), "sql/0001_c.sql.mjs": set({ rules: false }),
    "sql/0002_users.sql.mjs": INERT,
  }, { "sql/0001_a.sql": "", "sql/0001_b.sql": "", "sql/0001_c.sql": "", "sql/0002_users.sql": "" }, ({ espalier, resolve }) => {
    const rule = (module: string) => { const { needed, by } = settingOf(espalier, module, "rules"); return [needed, by]; };
    const file = (at: string) => { const { needed, by } = fileSetting(espalier, at, resolve(at)); return [needed, by]; };
    // The pattern's setting is about the pattern's own module.
    assert.deepEqual(rule("sql/0002_users.sql.mjs"), [true, "sql/ESPALIER.mjs"]);
    assert.deepEqual(rule("sql/0001_[name].sql.mjs"), [true, "sql/ESPALIER.mjs"]);
    assert.deepEqual(file("sql/0001_a.sql"), [true, "sql/0001_a.sql.mjs"]);
    assert.deepEqual(file("sql/0001_b.sql"), [false, "sql/0001_[name].sql.mjs"]);
    // One that speaks of its rule alone leaves its files to the group.
    assert.deepEqual(file("sql/0001_c.sql"), [false, "sql/0001_[name].sql.mjs"]);
    assert.deepEqual(file("sql/0002_users.sql"), [true, "sql/ESPALIER.mjs"]);
  });
});

test("needsApproval is an object with rules, files or both, each a boolean", async () => {
  for (const value of ["true", "null", '"rules"', "[]", "{}", "{ rules: 1 }", "{ rules: undefined }", "{ files: true, rule: true }"]) {
    const text = `export const needsApproval = ${value};\n`;
    await refused("module_invalid_export", { "a.ts.mjs": text }, /^a\.ts\.mjs: `needsApproval` must be an object with `rules`, `files` or both/);
    await refused("malformed_node_description", { "src/ESPALIER.mjs": text, "src/a.ts.mjs": INERT }, /^src\/ESPALIER\.mjs: `needsApproval` must be/);
  }
  for (const rules of [undefined, true, false]) for (const files of [undefined, true, false]) {
    if (rules === undefined && files === undefined) continue;
    const statement = { ...(rules === undefined ? {} : { rules }), ...(files === undefined ? {} : { files }) };
    await repository({ "a.ts.mjs": set(statement) }, { "a.ts": "" }, ({ espalier }) => {
      assert.deepEqual(approvalOf(espalier, "a.ts.mjs"), { rules: rules === true, files: files === true });
    });
  }
});

test("files is refused wherever it is about a pattern, naming the directory and beforeRelease", async () => {
  const groups = 'export const groups = { step: { by: ["num"], needsApproval: { files: true } } };\n';
  const both = /set (?:it|`needsApproval`) on the directory that holds them.*`beforeRelease`/;
  for (const statement of [{ files: true }, { files: false }, { rules: true, files: true }]) {
    const cases: Files[] = [
      { "src/[name].ts.mjs": set(statement) },
      { "src/[feature]/ESPALIER.mjs": set(statement), "src/[feature]/a.ts.mjs": INERT },
      { "src/[segment]+/ESPALIER.mjs": set(statement), "src/[segment]+/a.ts.mjs": INERT },
      { "src/[segment]+/[name].ts.mjs": set(statement) },
      // One for each member, so it is no single thing either.
      { "src/[feature]/generated/ESPALIER.mjs": set(statement), "src/[feature]/generated/[name].ts.mjs": INERT },
      { "src/[feature]/index.ts.mjs": set(statement) },
      { "src/[feature]/[num=0]_[name].ts.mjs": 'export const groups = { step: { by: ["num"] } };\n', "src/[feature]/1_[name].ts.mjs": `${set(statement)}export const instanceOf = "[num=0]_[name].ts.mjs";\n` },
    ];
    for (const modules of cases) {
      const code = Object.keys(modules)[0]!.endsWith("/ESPALIER.mjs") ? "malformed_node_description" : "module_invalid_export";
      await refused(code, modules, both);
    }
    await refused("module_invalid_export", { "src/a.ts.mjs": INERT, "src/[...path]/one.ts.mjs": set(statement) }, /has no meaning on a constraint/);
  }
  await refused("module_invalid_export", { "src/[num=0]_[name].ts.mjs": groups }, both);
  // On one member, one directory in it or one group it is a thing.
  const thing = set({ files: true });
  for (const own of [{ "src/pay/ESPALIER.mjs": thing }, { "src/pay/generated/ESPALIER.mjs": thing }] as Files[]) {
    await lints([], { "src/[feature]/generated/[name].ts.mjs": INERT, ...own }, { "src/pay/generated/a.ts": "" });
  }
  await lints([], { "src/[num=0]_[name].ts.mjs": 'export const groups = { step: { by: ["num"] } };\n', "src/1_[name].ts.mjs": `${thing}export const instanceOf = "[num=0]_[name].ts.mjs";\n` }, { "src/1_a.ts": "" });
});

test("a constraint follows its directory's rules, and may state its own", async () => {
  await repository({
    "src/ESPALIER.mjs": set({ rules: true, files: true }), "src/a.ts.mjs": INERT,
    "src/[...path]/one.ts.mjs": INERT, "src/[...path]/two.ts.mjs": set({ rules: true }), "src/[...path]/three.ts.mjs": set({ rules: false }),
  }, { "src/a.ts": "" }, ({ espalier }) => {
    const setting = (name: string) => settingOf(espalier, `src/[...path]/${name}.ts.mjs`, "rules").needed;
    assert.deepEqual(["one", "two", "three"].map(setting), [true, true, false]);
  });
});

test("groups that could share a file agree on files, and each answers for its own rule", async () => {
  const group = (text: string): string => `export const instanceOf = "[a=0+]_[b].ts.mjs";\n${text}`;
  const modules = (other: string): Files => ({
    "src/[a=0+]_[b].ts.mjs": 'export const groups = { release: { by: ["a"] }, name: { by: ["b"] } };\n',
    "src/1_[b].ts.mjs": group(set({ rules: true, files: true })), "src/[a=0+]_users.ts.mjs": group(other),
  });
  const files = { "src/1_a.ts": "", "src/2_users.ts": "" };
  for (const other of [{ rules: true, files: true }, { rules: false, files: true }, { rules: false }]) await lints([], modules(set(other)), files);
  await refused("conflicting_approval", modules(set({ files: false })), /1_\[b\]\.ts\.mjs says `files: true` for the files it shares with .*users/);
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

test("a nested espalier asks approval for nothing until it says so itself", async () => {
  await repository({ "ESPALIER.mjs": set({ rules: true, files: true }), "a.ts.mjs": INERT }, {
    "a.ts": "", "child/espalier.config.yaml": "ignoreFiles: []\nskip: []\n", "child/espalier/b.ts.mjs": INERT, "child/b.ts": "",
  }, async ({ config }) => {
    const child = await open(undefined, path.join(config.root, "child"));
    assert.equal(settingOf(child.espalier, "b.ts.mjs", "rules").needed, false);
  });
});
