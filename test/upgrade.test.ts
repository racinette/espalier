// An espalier written before `protection`: read as a revision, and rewritten
// by `migrate`. docs/cli/migrate/README.MD "`protection`".

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check } from "../src/api.js";
import { AUTHORING_SENTINEL } from "../src/config.js";
import { rewriteModule } from "../src/migrateProtection.js";
import type { Protection } from "../src/protection.js";

const cli = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), "dist", "src", "cli.js");

type Files = Record<string, string | null>;

const NOTE = 'export const description = "x";\n';
const NULL = "export const instanceOf = null;\n";
const CONFIG = "ignoreFiles: []\nskip: [AGENTS.MD]\n";

class Project {
  constructor(readonly root: string) {}
  /** Writes files, or removes those given as null; a module is named inside `espalier/`. */
  write(files: Files): void {
    for (const [name, text] of Object.entries(files)) {
      const file = path.join(this.root, name.endsWith(".mjs") && !name.includes(":") ? `espalier/${name}` : name.replace(":", ""));
      if (text === null) { rmSync(file, { recursive: true }); continue; }
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
  }
  read(module: string): string { return readFileSync(path.join(this.root, "espalier", module), "utf8"); }
  commit(): void {
    for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "step", "--allow-empty"]]) {
      const result = spawnSync("git", ["-C", this.root, ...args], { encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
    }
  }
  run(...args: string[]): { status: number | null; output: string } {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd: this.root, encoding: "utf8" });
    return { status: result.status, output: result.stdout + result.stderr };
  }
  /** Migrates, and returns what it says beside the files it writes. */
  migrate(...args: string[]): string[] {
    const { status, output } = this.run("migrate", "--format", "jsonl", ...args);
    assert.equal(status, 0, output);
    return output.split("\n").filter(Boolean).map((line) => JSON.parse(line) as { kind: string; message: string }).filter(({ kind }) => kind === "warning").map(({ message }) => message);
  }
  /** What changed since the last commit, by `lint --base`. */
  async against(): Promise<string[]> {
    return (await check({ cwd: this.root, base: "HEAD", jobs: 1 })).filter((issue) => issue.metadata?.["base"] !== undefined)
      .map(({ path: at, code, metadata }) => `${at.replace(/^espalier\//, "")}: ${code}${metadata?.["added"] === true ? " added" : ""}`).sort();
  }
  /** Every module of the espalier, with its source. */
  modules(): Record<string, string> {
    const rules = path.join(this.root, "espalier");
    return Object.fromEntries((readdirSync(rules, { recursive: true }) as string[])
      .filter((entry) => entry.endsWith(".mjs") && statSync(path.join(rules, entry)).isFile()).sort().map((entry) => [entry, readFileSync(path.join(rules, entry), "utf8")]));
  }
}

async function project(files: Files, body: (project: Project) => Promise<void> | void): Promise<void> {
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-upgrade-"));
  try {
    const made = new Project(root);
    made.write({ "espalier.config.yaml": CONFIG, ".espalierignore": ".git\nfw\nlib.mjs\n", ...files });
    await body(made);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const old = (...exports: string[]): string => exports.map((entry) => `export const ${entry};\n`).join("");
const now = (protection: Protection): string => `export const protection = "${protection}";\n`;

// --- Reading a revision ---------------------------------------------------

test("a revision with the old exports is read by the table, so an upgrade is checked like any change", async () => {
  await project({
    "ESPALIER.mjs": old("locked = true"), "src/[name].ts.mjs": NOTE, "src/index.ts.mjs": NOTE, "src/index.ts": "",
    "db/ESPALIER.mjs": old("locked = false"), "db/[n=00].sql.mjs": old("frozen = true"), "db/02.sql.mjs": old('instanceOf = "[n=00].sql.mjs"', "frozen = false"),
    "db/01.sql": "1", "db/02.sql": "2",
  }, async (at) => {
    at.commit();
    const upgraded: Files = { "ESPALIER.mjs": now("locked"), "db/ESPALIER.mjs": now("open"), "db/[n=00].sql.mjs": now("frozen"), "db/02.sql.mjs": now("open"), "src/index.ts.mjs": NOTE + NULL };
    at.write(upgraded);
    // What opened itself is its own to change; a frozen rule is fixed as a locked one is.
    const upgrade = ["ESPALIER.mjs: locked_module_changed", "db/[n=00].sql.mjs: locked_module_changed", "src/index.ts.mjs: locked_module_changed"];
    assert.deepEqual(await at.against(), upgrade);
    at.write({ "db/01.sql": "changed", "db/02.sql": "changed", "db/03.sql": "3" });
    assert.deepEqual(await at.against(), [...upgrade, "db/01.sql: frozen_file_changed"].sort());
    at.commit();
    at.write({ "src/a.ts.mjs": NOTE, "src/a.ts": "" });
    assert.deepEqual(await at.against(), []);
  });
});

test("a name that followed no pattern at the revision is read as the exception it was", async () => {
  await project({
    "src/[name].ts.mjs": old("frozen = true"), "src/index.ts.mjs": NOTE, "src/index.ts": "1", "src/a.ts": "1",
    "app/[segment]+/page.tsx.mjs": old("frozen = true"), "app/api/route.ts.mjs": NOTE, "app/api/route.ts": "1",
  }, async (at) => {
    at.commit();
    at.write({ "src/[name].ts.mjs": now("frozen"), "app/[segment]+/page.tsx.mjs": now("frozen"), "src/index.ts.mjs": NULL, "app/api/ESPALIER.mjs": NULL, "src/index.ts": "2", "app/api/route.ts": "2", "src/a.ts": "2" });
    assert.deepEqual(await at.against(), ["app/[segment]+/page.tsx.mjs: locked_module_changed", "src/[name].ts.mjs: locked_module_changed", "src/a.ts: frozen_file_changed"]);
  });
});

test("a revision that shows no age is read as it compiles", async () => {
  // As a member, shared/ would take names from its contract, which is refused.
  await project({ "src/[area]/[file].ts.mjs": NOTE, "src/shared/[file@Pascal].ts.mjs": NOTE, "src/shared/A.ts": "" }, async (at) => {
    at.commit();
    await assert.rejects(at.against(), { code: "invalid_instance" });
    at.write({ "src/shared/ESPALIER.mjs": NULL });
    assert.deepEqual(await at.against(), []);
  });
});

test("what the table leaves to a person is read as the stricter thing", async () => {
  await project({
    "lang/ESPALIER.mjs": old("sealed = true"), "lang/[name].json.mjs": NOTE, "lang/en.json": "1",
    "step/[n=0]_[name].sql.mjs": `${NOTE}export const groups = { step: { by: ["n"], sealed: true } };\n`, "step/1_a.sql": "1",
    "docs/[name].md.mjs": old("sealed = true", "frozen = true"), "docs/a.md": "1",
  }, async (at) => {
    at.commit();
    at.write({
      "lang/ESPALIER.mjs": now("frozen"), "step/[n=0]_[name].sql.mjs": now("frozen"), "docs/[name].md.mjs": now("frozen"),
      "lang/en.json": "2", "lang/de.json": "", "step/2_b.sql": "", "docs/b.md": "",
    });
    assert.deepEqual(await at.against(), [
      "docs/[name].md.mjs: locked_module_changed", "docs/b.md: frozen_file_changed added",
      "lang/ESPALIER.mjs: locked_module_changed", "lang/de.json: frozen_file_changed added", "lang/en.json: frozen_file_changed",
      "step/2_b.sql: frozen_file_changed added", "step/[n=0]_[name].sql.mjs: locked_module_changed",
    ]);
  });
});

const PACKAGE: Files = {
  "node_modules/fw/package.json": JSON.stringify({ name: "fw", type: "module", exports: { "./espalier": "./espalier.config.yaml" } }),
  "node_modules/fw/espalier.config.yaml": CONFIG, ".gitignore": "node_modules\n",
  "espalier.config.yaml": `extends: fw/espalier\nignoreFiles: [.gitignore]\nskip: [AGENTS.MD]\n`,
};
/** A base's modules, installed as a package. */
const base = (modules: Record<string, string>): Files => Object.fromEntries(Object.entries(modules).map(([module, text]) => [`:node_modules/fw/espalier/${module}`, text]));

test("each layer is read as it was written, so the project and its installed base are upgraded one at a time", async () => {
  const SQL = "db/[n=00].sql.mjs";
  const before = base({ [SQL]: old("frozen = true"), "db/ESPALIER.mjs": old("locked = true") });
  const after = base({ [SQL]: now("frozen"), "db/ESPALIER.mjs": now("locked") });
  const files: Files = { ...PACKAGE, "ESPALIER.mjs": old("locked = true"), "db/01.sql.mjs": old('instanceOf = "[n=00].sql.mjs"', "frozen = false"), "db/01.sql": "1", "db/02.sql": "2" };
  await project({ ...files, ...before }, async (at) => {
    at.commit();
    // The project moves on while the installed base is old: it says what to do.
    at.write({ "ESPALIER.mjs": now("locked"), "db/01.sql.mjs": old('instanceOf = "[n=00].sql.mjs"') });
    await assert.rejects(at.against(), (cause: Error & { code: string }) => {
      assert.equal(cause.code, "malformed_node_description");
      assert.match(cause.message, /in fw\/espalier, which this espalier extends: `locked` is replaced by `protection`; use a version of fw\/espalier written for it, or run espalier migrate --config .*node_modules\/fw\/espalier\.config\.yaml/);
      return true;
    });
    // With the new base installed, the old revision of the project is read over it.
    at.write(after);
    const upgrade = ["ESPALIER.mjs: locked_module_changed", "db/01.sql.mjs: locked_module_changed"];
    assert.deepEqual(await at.against(), upgrade);
    at.write({ "db/01.sql": "changed", "db/02.sql": "changed" });
    assert.deepEqual(await at.against(), [...upgrade, "db/01.sql: frozen_file_changed", "db/02.sql: frozen_file_changed"].sort());
    at.commit();
    // A new project at the revision, over an old base installed by mistake.
    at.write(before);
    await assert.rejects(at.against(), { code: "malformed_node_description" });
  });
});

// --- Migrating ------------------------------------------------------------

test("migrate rewrites every setting, and what depends on the whole espalier as the compiler sees it", async () => {
  const files: Files = {
    "ESPALIER.mjs": old("locked = true"),
    "scripts/ESPALIER.mjs": old("frozen = true", "sealed = true", "locked = true"), "scripts/[name].mjs.mjs": old("locked = true"),
    "db/ESPALIER.mjs": old("locked = false"), "db/[n=00].sql.mjs": old("frozen = true"), "db/02.sql.mjs": old('instanceOf = "[n=00].sql.mjs"', "frozen = false"),
    "src/[name].ts.mjs": old("frozen = true"), "src/index.ts.mjs": `// The entry.\n${NOTE}`, "src/open.ts.mjs": old('instanceOf = "[name].ts.mjs"', "frozen = false"),
    "src/features/[feature]/ESPALIER.mjs": NOTE, "src/features/[feature]/index.ts.mjs": NOTE, "src/features/shared/util.ts.mjs": NOTE,
    "src/features/shared/util.ts": "", "src/index.ts": "", "src/open.ts": "", "db/02.sql": "",
  };
  await project(files, async (at) => {
    at.commit();
    const before = at.modules();
    const dry = at.run("migrate", "--dry-run", "--format", "jsonl").output;
    assert.deepEqual(at.modules(), before, "a dry run writes nothing");
    const real = at.run("migrate", "--format", "jsonl").output;
    assert.equal(dry.split("\n").filter((line) => !line.includes("Dry run")).join("\n"), real);
    assert.doesNotMatch(real, /"kind":"warning"/);
    assert.deepEqual(at.modules(), {
      "ESPALIER.mjs": now("locked"),
      "scripts/ESPALIER.mjs": now("frozen"), "scripts/[name].mjs.mjs": now("frozen"),
      "db/ESPALIER.mjs": now("open"), "db/[n=00].sql.mjs": now("frozen"), "db/02.sql.mjs": old('instanceOf = "[n=00].sql.mjs"') + now("open"),
      "src/[name].ts.mjs": now("frozen"), "src/index.ts.mjs": `${NULL}// The entry.\n${NOTE}`, "src/open.ts.mjs": old('instanceOf = "[name].ts.mjs"') + now("locked"),
      "src/features/[feature]/ESPALIER.mjs": NOTE, "src/features/[feature]/index.ts.mjs": NOTE,
      // A directory held by a rule alone has a module to say it in.
      "src/features/shared/ESPALIER.mjs": NULL, "src/features/shared/util.ts.mjs": NOTE,
    });
    const written = at.modules();
    assert.deepEqual(at.migrate(), []);
    assert.deepEqual(at.modules(), written, "a second run changes nothing");
    assert.deepEqual((await check({ cwd: at.root, jobs: 1 })).map((issue) => issue.message), []);
    at.commit();
    // What is added since follows its pattern, and a later run names it and leaves it so.
    at.write({ "src/later.ts.mjs": NOTE });
    assert.match(at.migrate().join("\n"), /^espalier: src\/later\.ts follows the pattern beside it and does not say so, [^\n]*$/);
    assert.equal(at.read("src/later.ts.mjs"), NOTE);
  });
});

test("migrate reports what becomes stricter, what becomes looser and what a person decides", async () => {
  const files: Files = {
    "docs/ESPALIER.mjs": old("frozen = true"), "docs/[name].md.mjs": NOTE, "docs/notes/ESPALIER.mjs": old("locked = false"), "docs/notes/[name].md.mjs": NOTE,
    "lang/ESPALIER.mjs": old("sealed = true", "locked = true"), "lang/[name].json.mjs": NOTE,
    "db/[n=0]_[name].sql.mjs": `${old("frozen = true", "sealed = true")}export const groups = { step: { by: ["n"], sealed: false } };\n`,
    "seed/[n=0]_[name].sql.mjs": `${NOTE}export const groups = { step: { by: ["n"], sealed: true } };\n`,
  };
  await project(files, (at) => {
    const said = at.migrate();
    const about = (module: string): string => said.filter((message) => message.startsWith(`espalier/${module}: `)).join("\n");
    assert.match(about("docs/ESPALIER.mjs"), /stricter: this directory was frozen and not sealed.*"frozen" admits none/);
    assert.match(about("docs/notes/ESPALIER.mjs"), /stricter: `locked = false` under a freeze/);
    assert.match(about("lang/ESPALIER.mjs"), /decide: `sealed` is left as it is/);
    assert.match(about("db/[n=0]_[name].sql.mjs"), /looser: this pattern was sealed/);
    assert.match(about("seed/[n=0]_[name].sql.mjs"), /decide: `sealed` in groups\.step is left as it is/);
    assert.equal(said.length, 5, said.join("\n"));
    assert.equal(at.read("docs/ESPALIER.mjs"), now("frozen"));
    assert.equal(at.read("docs/notes/ESPALIER.mjs"), "");
    assert.equal(at.read("lang/ESPALIER.mjs"), old("sealed = true") + now("locked"));
    assert.equal(at.read("db/[n=0]_[name].sql.mjs"), `${now("frozen")}export const groups = { step: { by: ["n"] } };\n`);
    // What is left keeps lint refusing, and a second run asks for it again.
    assert.match(at.run("lint").output, /`sealed` is replaced by `protection`|sealed is replaced by `protection`/);
    assert.deepEqual(at.migrate(), said.filter((message) => message.includes("decide:")));
  });
});

test("migrate wants a base upgraded first, and removes a thaw the base's freeze holds against", async () => {
  const SQL = "db/[n=00].sql.mjs";
  const files: Files = {
    ...PACKAGE, "db/01.sql.mjs": old('instanceOf = "[n=00].sql.mjs"', "frozen = false"), "db/01.sql": "1",
    "src/index.ts.mjs": NOTE, "src/index.ts": "", "lib/[name].ts.mjs": NOTE, "lib/a.ts.mjs": NOTE, "lib/a.ts": "",
  };
  await project({ ...files, ...base({ [SQL]: old("frozen = true"), "src/[name].ts.mjs": NOTE }) }, async (at) => {
    at.commit();
    const before = at.modules();
    const refused = at.run("migrate", "--format", "jsonl");
    assert.equal(refused.status, 2);
    assert.match(refused.output, /"code":"base_not_migrated".*node_modules\/fw\/espalier\.config\.yaml/);
    assert.deepEqual(at.modules(), before);

    // A base is migrated as a project is, though the ignore file it names is not beside it.
    at.write({ ":node_modules/fw/espalier.config.yaml": CONFIG.replace("[]", "[.gitignore]") });
    const upgraded = at.run("migrate", "--config", "node_modules/fw/espalier.config.yaml");
    assert.equal(upgraded.status, 0, upgraded.output);
    assert.equal(readFileSync(path.join(at.root, `node_modules/fw/espalier/${SQL}`), "utf8"), now("frozen"));

    const said = at.migrate();
    assert.equal(at.read("db/01.sql.mjs"), old('instanceOf = "[n=00].sql.mjs"'));
    assert.match(said[0]!, /^espalier\/db\/01\.sql\.mjs: stricter: `frozen = false` is removed, since db\/\[n=00\]\.sql\.mjs says "frozen" for this in a base/);
    // It replaced a base's rule, which it now follows; beside its own pattern it stays an exception.
    assert.match(said[1]!, /^espalier\/src\/index\.ts\.mjs: src\/index\.ts had a rule of its own in place of src\/\[name\]\.ts, which a base declares/);
    assert.equal(at.read("src/index.ts.mjs"), NOTE);
    assert.equal(at.read("lib/a.ts.mjs"), NULL + NOTE);
    assert.equal(said.length, 2, said.join("\n"));
    assert.deepEqual((await check({ cwd: at.root, jobs: 1 })).map((issue) => issue.message), []);
  });
});

test("migrate lists a name it cannot date, and writes nothing for it", async () => {
  await project({ "src/[name].ts.mjs": NOTE, "src/a.ts.mjs": NOTE, "src/b.ts.mjs": old('instanceOf = "[name].ts.mjs"') }, (at) => {
    const said = at.migrate();
    assert.equal(said.length, 1);
    assert.match(said[0]!, /^espalier\/src\/a\.ts\.mjs: check: src\/a\.ts follows src\/\[name\]\.ts and does not say so, and nothing shows whether.*export instanceOf = null there; if it is a member, instanceOf = "\[name\]\.ts\.mjs" says so$/);
    assert.equal(at.read("src/a.ts.mjs"), NOTE, "a guess would release a member from its rule");
    // The guide this run wrote dates nothing, so the next one asks again.
    assert.deepEqual(at.migrate(), said);
    at.write({ "src/a.ts.mjs": NULL + NOTE, "src/c.ts.mjs": NOTE });
    const [line, ...rest] = at.migrate();
    assert.deepEqual(rest, []);
    assert.match(line!, /^espalier: src\/c\.ts follows the pattern beside it and does not say so, which is right for a member/);
  });
  // Nothing old and nothing beside a pattern: no module is imported.
  await project({ "a.ts.mjs": 'throw new Error("imported");\n' }, (at) => { assert.deepEqual(at.migrate(), []); });
});

/** The guide a release before `protection` shipped. */
const OLD_GUIDE = `${AUTHORING_SENTINEL}\n\n# Authoring rules\n`;
const GUIDE = ":espalier/AGENTS.MD";

test("migrate that cannot read an espalier writes nothing, so the next run still finds its exceptions", async () => {
  await project({
    "src/[file].ts.mjs": `import "absent-package";\n${NOTE}`, "src/app.ts.mjs": NOTE, [GUIDE]: OLD_GUIDE,
    ":espalier.config.yaml": `pin: 0.17.0\n${CONFIG}`,
  }, (at) => {
    const everything = (): string[] => ["espalier.config.yaml", "espalier/AGENTS.MD"].map((file) => readFileSync(path.join(at.root, file), "utf8"));
    const before = [everything(), at.modules()];
    const failed = at.run("migrate", "--format", "jsonl");
    assert.equal(failed.status, 2, failed.output);
    assert.match(failed.output, /"code":"espalier_unreadable"/);
    assert.doesNotMatch(failed.output, /"kind":"written"/);
    assert.deepEqual([everything(), at.modules()], before);
    at.write({ ":node_modules/absent-package/index.js": "", ":node_modules/absent-package/package.json": '{"name":"absent-package","type":"module","main":"index.js"}' });
    assert.match(at.migrate().join("\n"), /src\/app\.ts\.mjs now says instanceOf = null/);
    assert.equal(at.read("src/app.ts.mjs"), NULL + NOTE);
  });
});

test("one project that cannot be migrated leaves every project of the repository as it was", async () => {
  for (const [broken, sound] of [["", "packages/web/"], ["packages/web/", ""]]) {
    await project({
      ":packages/web/espalier.config.yaml": CONFIG, [GUIDE]: OLD_GUIDE,
      [`:${sound}espalier/a.ts.mjs`]: old("frozen = true"), [`:${broken}espalier/b.ts.mjs`]: `import "./absent.mjs";\n${old("frozen = true")}`,
    }, (at) => {
      const failed = at.run("migrate");
      assert.equal(failed.status, 2, failed.output);
      assert.match(failed.output, /could not be read, so nothing was written/);
      assert.equal(readFileSync(path.join(at.root, `${sound}espalier/a.ts.mjs`), "utf8"), old("frozen = true"));
      assert.equal(readFileSync(path.join(at.root, "espalier/AGENTS.MD"), "utf8"), OLD_GUIDE);
    });
  }
});

test("a build before the migration is refused while it would hide what is old, and init keeps the guide too", async () => {
  await project({ "src/[file].ts.mjs": NOTE, "src/app.ts.mjs": NOTE, [GUIDE]: OLD_GUIDE, ":src/app.ts": "" }, (at) => {
    for (const args of [["build"], ["build", "--check"]]) {
      const refused = at.run(...args, "--format", "jsonl");
      assert.equal(refused.status, 2, refused.output);
      assert.match(refused.output, /"code":"not_migrated"/);
      assert.match(refused.output, /src\/app\.ts\.mjs/);
    }
    at.write({ ":espalier.config.yaml": null });
    at.run("init", "--no-ignore-file");
    assert.equal(at.read("AGENTS.MD"), OLD_GUIDE);
    assert.match(at.migrate().join("\n"), /src\/app\.ts\.mjs now says instanceOf = null/);
    assert.equal(at.run("build").status, 0);
    assert.equal(at.read("src/app.ts.mjs"), NULL + NOTE);
  });
  // With no name to convert, a build may replace the guide.
  await project({ "src/[file].ts.mjs": NOTE, [GUIDE]: OLD_GUIDE }, (at) => {
    assert.equal(at.run("build").status, 0);
    assert.match(at.read("AGENTS.MD"), /Every rule here is open/);
  });
});

test("migrate leaves a guard to unguard", async () => {
  await project({ "a.ts.mjs": "// espalier guard: export const frozen = false;\n// espalier guard begin\nexport const frozen = true;\n// espalier guard end\n" }, (at) => {
    const refused = at.run("migrate");
    assert.equal(refused.status, 2);
    assert.match(refused.output, /run espalier unguard --no-build first/);
    assert.equal(at.run("unguard", "--no-build").status, 0);
    assert.deepEqual(at.migrate(), []);
    assert.equal(at.read("a.ts.mjs"), now("open"));
  });
});

test("migrate rewrites a child project and names its modules from here", async () => {
  await project({ ":packages/web/espalier.config.yaml": CONFIG, ":packages/web/espalier/docs/ESPALIER.mjs": old("frozen = true"), "a.ts.mjs": NOTE }, (at) => {
    const said = at.migrate();
    assert.equal(said.length, 1);
    assert.match(said[0]!, /^packages\/web\/espalier\/docs\/ESPALIER\.mjs: stricter/);
    assert.equal(existsSync(path.join(at.root, "packages/web/espalier/docs/ESPALIER.mjs")), true);
  });
});

/** Rewrites one module that says `frozen` and perhaps more, as a compile that found them would. */
function rewritten(source: string, replaced: { locked?: boolean; frozen?: boolean; sealed?: boolean }, protection: Protection | null, exception = false): { text: string; problems: string[] } {
  const { text, problems } = rewriteModule(source, { translation: { module: "x.mjs", layer: 0, replaced: { ...replaced, groupings: [] }, protection, effects: [] }, exception });
  return { text, problems };
}

test("each way to write an export is rewritten in place, and the rest keeps its bytes", () => {
  const frozen = { frozen: true };
  const both = { locked: true, frozen: true };
  const cases: Record<string, [source: string, replaced: typeof both | typeof frozen, protection: Protection | null, expected: string]> = {
    "a comment on its line": ["export const frozen = true; // since v2\n", frozen, "frozen", 'export const protection = "frozen"; // since v2\n'],
    "two on one line": ["export const locked = true; export const frozen = true;\nexport const a = 1;", both, "frozen", 'export const protection = "frozen";\nexport const a = 1;'],
    "two on one line, both gone": ["export const locked = true; export const frozen = true; // why\n", both, null, "// why\n"],
    "a comment above the one that goes": ["export const locked = true;\n// Finished.\nexport const frozen = true;\n", both, "frozen", 'export const protection = "frozen";\n// Finished.\n'],
    "several in one statement": ["export const locked = true, a = 1, frozen = true;\n", both, "frozen", 'export const protection = "frozen", a = 1;\n'],
    "the last two of three": ["export const a = 1, locked = true, frozen = true;\n", both, null, "export const a = 1;\n"],
    "no semicolon, and CRLF": ["export const a = 1\r\nexport const locked = true\r\nexport const frozen = true\r\n", both, "frozen", 'export const a = 1\r\nexport const protection = "frozen"\r\n'],
    "a list of exports": ["const frozen = true;\nconst a = 1;\nexport { a, frozen };\n", frozen, "frozen", 'const frozen = true;\nconst a = 1;\nexport { a };\nexport const protection = "frozen";\n'],
    "a list with nothing else": ['const x = true;\nexport { x as frozen };', frozen, "frozen", 'const x = true;\nexport const protection = "frozen";'],
    "from another module": ['export { frozen } from "./lib.mjs";\n', frozen, "frozen", 'export const protection = "frozen";\n'],
    "used elsewhere": ["export const frozen = true;\nexport const guidance = frozen ? 'a' : 'b';\n", frozen, "frozen", `const frozen = true;\nexport const protection = "frozen";\nexport const guidance = frozen ? 'a' : 'b';\n`],
    "a name taken": ['import { protection } from "./lib.mjs";\nexport const frozen = true;\nexport const guidance = protection;\n', frozen, "frozen",
      'import { protection } from "./lib.mjs";\nconst exportedProtection = "frozen";\nexport { exportedProtection as protection };\nexport const guidance = protection;\n'],
  };
  for (const [what, [source, replaced, protection, expected]] of Object.entries(cases)) {
    assert.deepEqual(rewritten(source, replaced, protection), { text: expected, problems: [] }, what);
  }
  const computed = rewritten("const on = true;\nexport const frozen = on;\n", frozen, "frozen");
  assert.equal(computed.text, 'const on = true;\nexport const protection = "frozen";\n');
  assert.match(computed.problems.join(), /^check: `frozen` was computed/);
  for (const source of ["export const { frozen } = { frozen: true };\n", 'export * from "./lib.mjs";\n']) {
    const { text, problems } = rewritten(source, frozen, "frozen");
    assert.match(problems.join(), /^decide: `frozen` (?:is exported by destructuring|comes through `export \*`)/);
    assert.ok(text.startsWith(source), "what a person decides is left");
  }
});

test("instanceOf = null goes beside the module's own exports", () => {
  const cases: Record<string, [source: string, expected: string]> = {
    "an empty module": ["", NULL],
    "after its imports": ['import a from "a";\n\nexport const b = a;\n', `import a from "a";\n\n${NULL}export const b = a;\n`],
    "above a comment on the first": [`/* One rule.\n   Two lines. */\n${NOTE}`, `${NULL}/* One rule.\n   Two lines. */\n${NOTE}`],
    "below a comment set apart": [`// A header.\n\n// On it.\n${NOTE}`, `// A header.\n\n${NULL}// On it.\n${NOTE}`],
    "a file that ends without a line": ['import "a";', `import "a";\n${NULL}`],
  };
  for (const [what, [source, expected]] of Object.entries(cases)) assert.equal(rewriteModule(source, { exception: true }).text, expected, what);
});
