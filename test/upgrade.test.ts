// An espalier written before `needsApproval`: read as a revision, and rewritten
// by `migrate`. docs/cli/migrate/README.MD "`needsApproval`".

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check } from "../src/api.js";
import { AUTHORING_SENTINEL } from "../src/config.js";
import { rewriteModule } from "../src/migrateApproval.js";
import { approvalSource, type ApprovalStatement } from "../src/approval.js";

const cli = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), "dist", "src", "cli.js");

type Files = Record<string, string | null>;

const NOTE = 'export const description = "x";\n';
const NULL = "export const instanceOf = null;\n";
// The commit itself is the release, so a file is released once it is committed.
const RELEASED = "lint:\n  released: HEAD\n";
const CONFIG = `ignoreFiles: []\nskip: [AGENTS.MD]\n${RELEASED}`;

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
    return (await check({ cwd: this.root, base: "HEAD", jobs: 1 })).filter((issue) => /changed$/.test(issue.code))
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
const holds = (args: string, passes: string, files: string, message: string): string =>
  `export function beforeRelease({ ${args} }) {\n${passes}  emit({ code: "released_${files}_changed", message: "${message}" });\n}\n`;
/** What `migrate` writes for a frozen pattern, and for one that was sealed too. */
const GROWS = holds("change, emit", '  if (change === "added") return;\n', "file", "This file is released. Add a new one instead.");
const FINISHED = holds("emit", "", "files", "What is released here is finished: no file joins, changes or leaves.");
const now = (statement: ApprovalStatement): string => `export const needsApproval = ${approvalSource(statement)};\n`;

// --- Reading a revision ---------------------------------------------------

test("a revision with the old exports is read by the table, so an upgrade is checked like any change", async () => {
  await project({
    "ESPALIER.mjs": old("locked = true"), "src/[name].ts.mjs": NOTE, "src/index.ts.mjs": NOTE, "src/index.ts": "",
    "db/ESPALIER.mjs": old("locked = false"), "db/[n=00].sql.mjs": old("frozen = true"), "db/02.sql.mjs": old('instanceOf = "[n=00].sql.mjs"', "frozen = false"),
    "db/01.sql": "1", "db/02.sql": "2",
  }, async (at) => {
    at.commit();
    const upgraded: Files = { "ESPALIER.mjs": now({ rules: true }), "db/ESPALIER.mjs": now({ rules: false }), "db/[n=00].sql.mjs": GROWS, "db/02.sql.mjs": NOTE, "src/index.ts.mjs": NOTE + NULL };
    at.write(upgraded);
    // What opened itself is its own to change, and a frozen pattern's rule follows its directory.
    const upgrade = ["ESPALIER.mjs: rule_changed", "src/index.ts.mjs: rule_changed"];
    assert.deepEqual(await at.against(), upgrade);
    at.write({ "db/01.sql": "changed", "db/02.sql": "changed", "db/03.sql": "3" });
    assert.deepEqual(await at.against(), [...upgrade, "db/01.sql: released_file_changed", "db/02.sql: released_file_changed"].sort());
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
    at.write({ "src/[name].ts.mjs": GROWS, "app/[segment]+/page.tsx.mjs": NOTE, "src/index.ts.mjs": NULL, "app/api/ESPALIER.mjs": NULL, "src/index.ts": "2", "app/api/route.ts": "2", "src/a.ts": "2" });
    assert.deepEqual(await at.against(), ["src/a.ts: released_file_changed"]);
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

test("a seal is read as a freeze on a directory, and on a pattern as nothing", async () => {
  await project({
    "lang/ESPALIER.mjs": old("sealed = true"), "lang/[name].json.mjs": NOTE, "lang/en.json": "1",
    "docs/[name].md.mjs": old("sealed = true", "frozen = true"), "docs/a.md": "1",
  }, async (at) => {
    at.commit();
    at.write({
      "lang/ESPALIER.mjs": now({ files: true }), "docs/[name].md.mjs": FINISHED,
      "lang/en.json": "2", "lang/de.json": "", "docs/a.md": "2", "docs/b.md": "",
    });
    assert.deepEqual(await at.against(), [
      "docs/a.md: released_files_changed", "docs/b.md: released_files_changed",
      "lang/de.json: file_changed added", "lang/en.json: file_changed",
    ]);
  });
});

const PACKAGE: Files = {
  "node_modules/fw/package.json": JSON.stringify({ name: "fw", type: "module", exports: { "./espalier": "./espalier.config.yaml" } }),
  "node_modules/fw/espalier.config.yaml": CONFIG, ".gitignore": "node_modules\n",
  "espalier.config.yaml": `extends: fw/espalier\nignoreFiles: [.gitignore]\nskip: [AGENTS.MD]\n${RELEASED}`,
};
/** A base's modules, installed as a package. */
const base = (modules: Record<string, string>): Files => Object.fromEntries(Object.entries(modules).map(([module, text]) => [`:node_modules/fw/espalier/${module}`, text]));

test("each layer is read as it was written, so the project and its installed base are upgraded one at a time", async () => {
  const SQL = "db/[n=00].sql.mjs";
  const before = base({ [SQL]: old("frozen = true"), "db/ESPALIER.mjs": old("locked = true") });
  const after = base({ [SQL]: GROWS, "db/ESPALIER.mjs": now({ rules: true }) });
  const files: Files = { ...PACKAGE, "ESPALIER.mjs": old("locked = true"), "db/01.sql.mjs": old('instanceOf = "[n=00].sql.mjs"', "frozen = false"), "db/01.sql": "1", "db/02.sql": "2" };
  await project({ ...files, ...before }, async (at) => {
    at.commit();
    // The project moves on while the installed base is old: it says what to do.
    at.write({ "ESPALIER.mjs": now({ rules: true }), "db/01.sql.mjs": old('instanceOf = "[n=00].sql.mjs"') });
    await assert.rejects(at.against(), (cause: Error & { code: string }) => {
      assert.equal(cause.code, "malformed_node_description");
      assert.match(cause.message, /in fw\/espalier, which this espalier extends: `locked` is replaced by `needsApproval`; use a version of fw\/espalier written for it, or run espalier migrate --config .*node_modules\/fw\/espalier\.config\.yaml/);
      return true;
    });
    // With the new base installed, the old revision of the project is read over it.
    at.write(after);
    const upgrade = ["ESPALIER.mjs: rule_changed", "db/01.sql.mjs: rule_changed"];
    assert.deepEqual(await at.against(), upgrade);
    at.write({ "db/01.sql": "changed", "db/02.sql": "changed" });
    assert.deepEqual(await at.against(), [...upgrade, "db/01.sql: released_file_changed", "db/02.sql: released_file_changed"].sort());
    at.commit();
    // A new project at the revision, over an old base installed by mistake.
    at.write(before);
    await assert.rejects(at.against(), { code: "malformed_node_description" });
  });
});

// --- Migrating ------------------------------------------------------------

test("each old setting answers its own question, whatever is above it", async () => {
  await project({
    "ESPALIER.mjs": old("locked = true"), "a.md.mjs": old("frozen = true"), "b.md.mjs": old("locked = false", "frozen = true"),
    "old/ESPALIER.mjs": old("frozen = true"), "old/ours.md.mjs": old("frozen = false"), "old/[name].md.mjs": NOTE,
    ":a.md": "", ":b.md": "", ":old/ours.md": "", ":old/x.md": "",
  }, async (at) => {
    at.commit();
    at.migrate();
    assert.deepEqual(at.modules(), {
      "ESPALIER.mjs": now({ rules: true }), "a.md.mjs": now({ files: true }), "b.md.mjs": now({ rules: false, files: true }),
      "old/ESPALIER.mjs": now({ files: true }), "old/ours.md.mjs": NULL + now({ files: false }), "old/[name].md.mjs": NOTE,
    });
    assert.equal(at.run("lint").status, 0, at.run("lint").output);
    // The rules are checked as they were: those the root locked, and not the one that opened itself.
    assert.deepEqual(await at.against(), ["ESPALIER.mjs: rule_changed", "a.md.mjs: rule_changed", "old/ESPALIER.mjs: rule_changed", "old/ours.md.mjs: rule_changed"]);
    at.write({ ":a.md": "2", ":b.md": "2", ":old/ours.md": "2", ":old/x.md": "2" });
    assert.deepEqual((await at.against()).filter((line) => line.includes("file_changed")), ["a.md: file_changed", "b.md: file_changed", "old/x.md: file_changed"]);
  });
  // A pattern that opened its files in a frozen directory says nothing of files now, which is reported.
  await project({ "gen/ESPALIER.mjs": old("frozen = true", "sealed = true"), "gen/[name].ts.mjs": old("frozen = false"), ":gen/a.ts": "" }, (at) => {
    const said = at.migrate().filter((message) => message.startsWith("espalier/gen/[name].ts.mjs"));
    assert.equal(said.length, 1);
    assert.match(said[0]!, /stricter: `frozen = false` let the files of this pattern change in a frozen directory/);
    assert.equal(at.read("gen/[name].ts.mjs"), "");
  });
  // With no lock above it a frozen file's rule was free, and is.
  await project({ "a.md.mjs": old("frozen = true"), ":a.md": "" }, async (at) => {
    at.commit();
    assert.deepEqual(at.migrate(), []);
    assert.equal(at.read("a.md.mjs"), now({ files: true }));
    assert.deepEqual(await at.against(), []);
  });
});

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
    const said = real.split("\n").filter((line) => line.includes('"kind":"warning"')).map((line) => (JSON.parse(line) as { message: string }).message);
    assert.deepEqual(said.slice(1).map((message) => message.slice(0, message.indexOf(":", 10))), ["espalier: looser", "espalier/db/02.sql.mjs", "espalier/src/open.ts.mjs"]);
    for (const message of said.slice(2)) assert.match(message, /: stricter: `frozen = false` let this member change.*`beforeRelease` checks every member alike/);
    assert.match(said[0]!, /says so now with instanceOf = null.*:\n {2}beside src\/features\/\[feature\]\/: src\/features\/shared\/ESPALIER\.mjs\n {2}beside src\/\[name\]\.ts: src\/index\.ts\.mjs$/s);
    assert.deepEqual(at.modules(), {
      "ESPALIER.mjs": now({ rules: true }),
      "scripts/ESPALIER.mjs": now({ rules: true, files: true }), "scripts/[name].mjs.mjs": now({ rules: true }),
      "db/ESPALIER.mjs": now({ rules: false }), "db/[n=00].sql.mjs": GROWS, "db/02.sql.mjs": old('instanceOf = "[n=00].sql.mjs"'),
      "src/[name].ts.mjs": GROWS, "src/index.ts.mjs": `${NULL}// The entry.\n${NOTE}`, "src/open.ts.mjs": old('instanceOf = "[name].ts.mjs"'),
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
    assert.match(about("docs/ESPALIER.mjs"), /stricter: this directory was frozen and not sealed.*joining needs approval as changing does/);
    assert.match(about("lang/ESPALIER.mjs"), /decide: `sealed` is left as it is/);
    assert.match(said.join("\n"), /^espalier: looser: files that were frozen or sealed by a pattern are checked by a `beforeRelease` now/m);
    assert.match(about("seed/[n=0]_[name].sql.mjs"), /decide: `sealed` in groups\.step is left as it is/);
    assert.equal(said.length, 4, said.join("\n"));
    assert.equal(at.read("docs/ESPALIER.mjs"), now({ files: true }));
    // The rule beneath it was free to change, and stays so.
    assert.equal(at.read("docs/notes/ESPALIER.mjs"), now({ rules: false }));
    assert.equal(at.read("lang/ESPALIER.mjs"), old("sealed = true") + now({ rules: true }));
    assert.equal(at.read("db/[n=0]_[name].sql.mjs"), `${FINISHED}export const groups = { step: { by: ["n"] } };\n`);
    // What is left keeps lint refusing, and a second run asks for it again.
    assert.match(at.run("lint").output, /`sealed` is replaced by `needsApproval`/);
    assert.deepEqual(at.migrate(), said.filter((message) => message.includes("decide:")));
  });
});

test("migrate wants a base upgraded first, and a name that replaced a base's rule follows it", async () => {
  const SQL = "db/[n=00].sql.mjs";
  const files: Files = {
    ...PACKAGE, "db/01.sql.mjs": old('instanceOf = "[n=00].sql.mjs"', "frozen = false"), "db/01.sql": "1",
    "src/index.ts.mjs": NOTE, "src/index.ts": "",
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
    assert.equal(readFileSync(path.join(at.root, `node_modules/fw/espalier/${SQL}`), "utf8"), GROWS);

    const said = at.migrate();
    assert.equal(at.read("db/01.sql.mjs"), old('instanceOf = "[n=00].sql.mjs"'));
    assert.match(said.shift()!, /^espalier\/db\/01\.sql\.mjs: stricter: `frozen = false` let this member change/);
    // It replaced a base's rule, which it now follows.
    assert.match(said[0]!, /^espalier\/src\/index\.ts\.mjs: src\/index\.ts had a rule of its own in place of src\/\[name\]\.ts, which a base declares/);
    assert.equal(at.read("src/index.ts.mjs"), NOTE);
    assert.equal(said.length, 1, said.join("\n"));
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

/** The guide a release before `needsApproval` shipped. */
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
    assert.match(at.migrate().join("\n"), /says so now with instanceOf = null.*src\/app\.ts\.mjs/s);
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
    assert.match(at.migrate().join("\n"), /says so now with instanceOf = null.*src\/app\.ts\.mjs/s);
    assert.equal(at.run("build").status, 0);
    assert.equal(at.read("src/app.ts.mjs"), NULL + NOTE);
  });
  // With no name to convert, a build may replace the guide.
  await project({ "src/[file].ts.mjs": NOTE, [GUIDE]: OLD_GUIDE }, (at) => {
    assert.equal(at.run("build").status, 0);
    assert.match(at.read("AGENTS.MD"), /No rule here needs approval/);
  });
});

test("migrate leaves a guard to unguard", async () => {
  await project({ "a.ts.mjs": "// espalier guard: export const frozen = false;\n// espalier guard begin\nexport const frozen = true;\n// espalier guard end\n" }, (at) => {
    const refused = at.run("migrate");
    assert.equal(refused.status, 2);
    assert.match(refused.output, /run espalier unguard --no-build first/);
    assert.equal(at.run("unguard", "--no-build").status, 0);
    assert.deepEqual(at.migrate(), []);
    assert.equal(at.read("a.ts.mjs"), now({ files: false }));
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

/** Two bases and a project, each in a folder of its own; `at.root` is the project. */
const STACK: Files = {
  "espalier.config.yaml": `extends: ./top/espalier.config.yaml\n${CONFIG}`, ".espalierignore": ".git\nlow\ntop\n",
  ":top/espalier.config.yaml": `extends: ../low/espalier.config.yaml\n${CONFIG}`, ":top/espalier/ESPALIER.mjs": old("locked = true"),
  ":low/espalier.config.yaml": CONFIG, ":low/espalier/src/api/ESPALIER.mjs": "export const description = 'api';\nexport const locked = false;\n",
  ":low/espalier/src/app.ts.mjs": NOTE, "src/app.ts.mjs": "export const guidance = 'Mine.';\n", "src/api/a.ts.mjs": NOTE, ":src/api/a.ts": "", ":src/app.ts": "",
};

test("a stack is previewed whole, and what the project loses is said where it can be mended", async () => {
  await project(STACK, (at) => {
    const layers = ["low", "top", "."];
    const run = (layer: string, ...args: string[]): string[] => at.migrate("--config", `${layer}/espalier.config.yaml`, ...args);
    const refused = at.run("migrate");
    assert.equal(refused.status, 2);
    assert.match(refused.output, /migrate --dry-run/);
    const files = ["low/espalier/src/api/ESPALIER.mjs", "top/espalier/ESPALIER.mjs"].map((file) => path.join(at.root, file));
    const before = files.map((file) => readFileSync(file, "utf8"));
    const previews = layers.map((layer) => run(layer, "--dry-run").filter((message) => !message.includes("Dry run")));
    assert.deepEqual(files.map((file) => readFileSync(file, "utf8")), before);
    assert.match(previews[1]![0]!, /this preview reads .*low\/espalier\.config\.yaml as espalier migrate would leave it/);
    assert.match(previews[2]![0]!, /low\/espalier\.config\.yaml, then .*top\/espalier\.config\.yaml as espalier migrate/);
    const real = layers.map((layer) => run(layer));
    assert.deepEqual(real, previews.map((said) => said.filter((message) => !message.includes("this preview reads"))));
    assert.equal(readFileSync(files[0]!, "utf8"), "export const description = 'api';\nexport const needsApproval = { rules: false };\n", "in the file's own quotes");

    const [low, top, app] = real as [string[], string[], string[]];
    assert.deepEqual([low, top], [[], []]);
    assert.equal(app.length, 2, app.join("\n"));
    assert.match(app[1]!, /this project's rules are free to change.*add this to espalier\/ESPALIER\.mjs:\n {2}export const needsApproval = { rules: true };\nThat covers src\/api\/ too, which stood open/);
    assert.match(app[0]!, /lint and build refuse a rule of this project's own that \.\/top\/espalier\.config\.yaml has no place for.*`extends: "\.\.\/top\/espalier\.config\.yaml"`.*\n {2}src\/api\/a\.ts\.mjs$/s);
    assert.match(at.run("lint").output, /src\/api\/a\.ts\.mjs.*outside_base/s);

    // The rule moves into a layer, and the project keeps its note.
    at.write({ ":top/espalier/src/api/a.ts.mjs": NOTE, "ESPALIER.mjs": now({ rules: true }), "src/api/ESPALIER.mjs": now({ rules: false }) });
    assert.equal(at.run("lint").status, 0, at.run("lint").output);
    assert.equal(at.run("build").status, 0);
    assert.deepEqual(at.migrate(), []);
  });
});

test("the advice to lock a project again can be followed as it is written, whichever layer opened a place", async () => {
  const stack: Files = {
    ...STACK,
    ":low/espalier/src/api/[name].ts.mjs": NOTE, "src/api/b.ts.mjs": old('instanceOf = "[name].ts.mjs"'), ":src/api/b.ts": "",
    ":low/espalier/db/[name].sql.mjs": NOTE, ":top/espalier/db/ESPALIER.mjs": old("locked = false"), "db/a.sql.mjs": old('instanceOf = "[name].sql.mjs"'), ":db/a.sql": "",
  };
  delete stack["src/api/a.ts.mjs"];
  delete stack[":src/api/a.ts"];
  // Once with src/api/ opened by the lower base alone, and once by both.
  const opened = ["db", "src/api"];
  for (const more of [{}, { ":top/espalier/src/api/ESPALIER.mjs": old("locked = false") }] as Files[]) {
    await project({ ...stack, ...more }, async (at) => {
      for (const layer of ["low", "top"]) at.migrate("--config", `${layer}/espalier.config.yaml`);
      const said = at.migrate().join("\n");
      const advice = /add this to espalier\/(\S+):\n {2}(.*;)\nThat covers (.*) too, which stood open\. Adding members there is free either way.*say needsApproval = { rules: false } in (.*)$/m.exec(said);
      assert.ok(advice !== null, said);
      assert.equal(advice[3], opened.map((place) => `${place}/`).join(", "));
      const places = advice[4]!.split(", ").map((module) => module.replace(/^espalier\//, ""));
      assert.deepEqual(places, opened.map((place) => `${place}/ESPALIER.mjs`));
      at.write({ [advice[1]!]: `${advice[2]!}\n`, ...Object.fromEntries(places.map((module) => [module, now({ rules: false })])) });
      const lint = at.run("lint");
      assert.equal(lint.status, 0, lint.output);
      // What the advice says of the opened places: a merged note there stays free, and elsewhere asks.
      at.commit();
      at.write({ "db/a.sql.mjs": `// edited\n${at.read("db/a.sql.mjs")}`, "src/app.ts.mjs": `// edited\n${at.read("src/app.ts.mjs")}` });
      assert.deepEqual(await at.against(), ["src/app.ts.mjs: rule_changed"]);
      // Left out, the note asks too, and a new member is free.
      at.write({ "db/ESPALIER.mjs": null });
      at.commit();
      at.write({ "db/a.sql.mjs": `// again\n${at.read("db/a.sql.mjs")}`, "db/b.sql.mjs": NOTE, ":db/b.sql": "" });
      assert.deepEqual(await at.against(), ["db/a.sql.mjs: rule_changed"]);
    });
  }
});

test("migrate names what a base held for the project, and the thaws that open nothing now", async () => {
  await project({
    ...PACKAGE, "espalier.config.yaml": PACKAGE["espalier.config.yaml"]!.replace(RELEASED, ""),
    ...base({ "ESPALIER.mjs": now({ rules: true, files: true }), "tsconfig.json.mjs": NOTE, "ci/ESPALIER.mjs": now({ rules: true, files: true }), "ci/run.sh.mjs": NOTE, "compose.yaml.mjs": now({ rules: true, files: true }) + "export const optional = true;\n", "gone/ESPALIER.mjs": now({ rules: true, files: true }), "gone/[name].md.mjs": NOTE, "db/[n=00].sql.mjs": GROWS, "docs/ESPALIER.mjs": now({ rules: false }), "docs/a.md.mjs": NOTE }),
    "docs/a.md.mjs": old("locked = false"), "tsconfig.json": "{}", "ci/run.sh": "", "docs/a.md": "",
  }, (at) => {
    at.commit();
    const said = at.migrate();
    assert.match(said.find((message) => message.includes("a base froze"))!, /a base froze \.\/, ci\/ in this project.*needsApproval = { files: true } to its module here:\n {2}espalier\/ESPALIER\.mjs\n {2}espalier\/ci\/ESPALIER\.mjs$/s);
    assert.match(said.find((message) => message.startsWith("espalier/docs/a.md.mjs"))!, /`rules: false` does nothing here now/);
    const release = (messages: string[]): string => messages.find((message) => message.includes("compares with the last release"))!;
    assert.match(release(said), /Name the form of the tags releases get.*\n {4}released: <tag pattern or branch>\n.*CI needs/s);
    assert.doesNotMatch(readFileSync(path.join(at.root, "espalier.config.yaml"), "utf8"), /released/, "a release is named and not written");
    const git = (...args: string[]) => assert.equal(spawnSync("git", ["-C", at.root, ...args]).status, 0);
    git("tag", "app@1.2.0");
    assert.match(release(at.migrate()), /The tags here look like app@\*; if they mark releases, add:\n {2}lint:\n {4}released: app@\*\n/);
    // Until it is named, only the comparison stops.
    assert.equal(at.run("lint").status, 0, at.run("lint").output);
    assert.match(at.run("lint", "--base", "HEAD").output, /released_unavailable/);
  });
});

test("an espalier with no string of its own takes the quotes of the bases it extends", async () => {
  const files: Files = {
    ":low/espalier.config.yaml": CONFIG, ":low/espalier/ESPALIER.mjs": "export const description = 'low';\nexport const needsApproval = { rules: true };\n",
    ":low/espalier/a.md.mjs": "export const description = 'x';\n",
    "espalier.config.yaml": `extends: ./low\n${CONFIG}`, ".espalierignore": ".git\nlow\n",
    "ESPALIER.mjs": "export const guidance = `Prose.`;\nexport const locked = true;\n", ":a.md": "",
  };
  await project(files, (at) => {
    at.migrate();
    assert.equal(at.read("ESPALIER.mjs"), "export const guidance = `Prose.`;\nexport const needsApproval = { rules: true };\n");
  });
});

test("a rule the base locked inside a folder it left open is named too, and following it all restores what asked approval", async () => {
  await project({
    ...PACKAGE, ...base({ "ESPALIER.mjs": now({ rules: true }), "src/ESPALIER.mjs": now({ rules: false }), "src/[feature]/ESPALIER.mjs": now({ rules: true }), "src/[feature]/index.ts.mjs": NOTE }),
    "src/a/ESPALIER.mjs": NOTE, ":src/a/index.ts": "",
  }, async (at) => {
    const said = at.migrate().at(-1)!;
    assert.match(said, /^espalier: this project's rules are free to change/);
    assert.match(said, /say needsApproval = { rules: false } in espalier\/src\/ESPALIER\.mjs\nThe base locked src\/\[feature\]\/ inside an open folder.*say needsApproval = { rules: true } in espalier\/src\/\[feature\]\/ESPALIER\.mjs$/);
    at.write({ "ESPALIER.mjs": now({ rules: true }), "src/ESPALIER.mjs": now({ rules: false }), "src/[feature]/ESPALIER.mjs": now({ rules: true }) });
    at.commit();
    assert.deepEqual(at.migrate(), []);
    at.write({ "src/[feature]/ESPALIER.mjs": now({ rules: true }) + 'export const guidance = "Mine.";\n', "src/a/ESPALIER.mjs": NOTE + NOTE.replace("description", "guidance") });
    assert.deepEqual(await at.against(), ["src/[feature]/ESPALIER.mjs: rule_changed"]);
  });
});

test("cover a base's lock gave is named by its places, and not once the project locks them", async () => {
  const stack = (own: Files): Files => ({
    ...PACKAGE, ...base({ "src/ESPALIER.mjs": now({ rules: true }), "src/[name].ts.mjs": NOTE, "lib.ts.mjs": now({ rules: true }), "db/[name].sql.mjs": NOTE }),
    "src/a.ts.mjs": old('instanceOf = "[name].ts.mjs"'), "lib.ts.mjs": 'export const guidance = "Mine.";\n', "db/a.sql.mjs": old('instanceOf = "[name].sql.mjs"'), ...own,
  });
  await project(stack({}), (at) => {
    const said = at.migrate();
    assert.equal(said.length, 1, said.join("\n"));
    assert.match(said[0]!, /add needsApproval = { rules: true } to:\n {2}espalier\/lib\.ts\.mjs\n {2}espalier\/src\/ESPALIER\.mjs$/);
    assert.equal(existsSync(path.join(at.root, "espalier/src/ESPALIER.mjs")), false, "it is reported and not written");
  });
  await project(stack({ "ESPALIER.mjs": now({ rules: true }) }), (at) => { assert.deepEqual(at.migrate(), []); });
});

test("a member answers to its directory as it always has, so migrate has nothing to say of it", async () => {
  const features = Object.fromEntries(["a", "b", "c", "d", "e", "f"].flatMap((name) => [
    [`src/${name}/ESPALIER.mjs`, old('instanceOf = "../[feature]"')], [`src/${name}/index.ts.mjs`, NOTE],
  ]));
  await project({
    "ESPALIER.mjs": old("locked = true"), "src/ESPALIER.mjs": old("locked = false"), "src/[feature]/ESPALIER.mjs": old("locked = true"), "src/[feature]/index.ts.mjs": NOTE, ...features,
    "docs/[name].md.mjs": old("locked = false"), "docs/a.md.mjs": old('instanceOf = "[name].md.mjs"'),
  }, (at) => {
    assert.deepEqual(at.migrate(), []);
  });
});

test("guidance that reads the context's `locked` is named by migrate, and refused by lint and build however it reads it", async () => {
  const reads: Record<string, string> = {
    "a destructured parameter": "export const guidance = ({ locked }) => `${locked}`;\n",
    "a default": "export const guidance = ({ locked = false }) => `${locked}`;\n",
    "an alias": "export const guidance = (context) => { const { locked: shut } = context; return `${shut}`; };\n",
    "a member": 'export const description = (context) => `${context["locked"]}`;\nexport const guidance = "x";\n',
    "a name apart": "const say = (it) => `${it.locked}`;\nexport { say as guidance };\n",
  };
  for (const [what, source] of Object.entries(reads)) {
    for (const module of ["ESPALIER.mjs", "src/a.ts.mjs"]) {
      await project({ [module]: source, ":src/a.ts": "" }, (at) => {
        const said = at.migrate();
        assert.equal(said.length, 1, `${what}: ${said.join("\n")}`);
        assert.match(said[0]!, new RegExp(`reads \`locked\`.*:\\n {2}${module.replaceAll(".", "\\.")}$`, "s"), what);
        for (const command of ["lint", "build"]) {
          const refused = at.run(command);
          assert.equal(refused.status, 2, what);
          assert.match(refused.output, /reads `locked` from its context, which has none; read `needsApproval\.rules`/, what);
        }
      });
    }
  }
  // What only running it shows, and names that are not the context's.
  await project({
    ":fw/say.mjs": 'export const say = (context) => `${context["loc" + "ked"]}`;\n', "ESPALIER.mjs": 'import { say } from "../fw/say.mjs";\nexport const guidance = (context) => say(context);\n',
    "a.ts.mjs": 'export const guidance = ({ needsApproval, ...rest }) => `${needsApproval.files} ${Object.keys({ ...rest }).length}`;\nexport async function lint(it) { return it.locked; }\n', ":a.ts": "",
    "b.ts.mjs": old("locked = true"), ":b.ts": "",
  }, (at) => {
    const said = at.migrate();
    assert.equal(said.length, 1);
    assert.match(said[0]!, /reads `locked`.*:\n {2}ESPALIER\.mjs$/s);
    at.write({ "ESPALIER.mjs": NOTE });
    assert.equal(at.run("lint").status, 0, at.run("lint").output);
  });
});

test("a revision whose guidance reads `locked` is still read", async () => {
  await project({ "ESPALIER.mjs": `${old("locked = true")}export const guidance = ({ locked }) => { if (locked !== true) throw new Error("open"); return "x"; };\n` }, async (at) => {
    at.commit();
    at.write({ "ESPALIER.mjs": now({ rules: true }) });
    assert.deepEqual(await at.against(), ["ESPALIER.mjs: rule_changed"]);
  });
});

test("what a person has to do comes last, and one thing about many modules is said once", async () => {
  await project({
    ...Object.fromEntries(["a", "b", "c", "d"].map((name) => [`${name}/ESPALIER.mjs`, old("sealed = true")])),
    "docs/ESPALIER.mjs": old("frozen = true"), "docs/x.md.mjs": NOTE, "src/[name].ts.mjs": NOTE, "src/a.ts.mjs": NOTE,
  }, (at) => {
    const said = at.migrate();
    assert.equal(said.length, 3, said.join("\n"));
    assert.match(said[0]!, /instanceOf = null/);
    assert.match(said[1]!, /stricter/);
    assert.match(said[2]!, /^espalier: decide: .*\n {2}a\/ESPALIER\.mjs\n {2}b\/ESPALIER\.mjs\n {2}c\/ESPALIER\.mjs\n {2}d\/ESPALIER\.mjs$/s);
  });
});

test("a base whose ignore file is its projects' gets no guide, and a change to its rules can still be checked", async () => {
  await project({
    ":pkg/shared/note.mjs": 'export const note = "x";\n', ":pkg/base/espalier.config.yaml": CONFIG.replace("[]", "[.gitignore]").replace("ignoreFiles", "root: rules\nignoreFiles"),
    ":pkg/base/rules/ESPALIER.mjs": old("locked = true"), ":pkg/base/rules/src/app.ts.mjs": 'import { note } from "../../../shared/note.mjs";\nexport const description = note;\n',
    ":pkg/guided/espalier.config.yaml": CONFIG.replace("[]", "[.gitignore]"), ":pkg/guided/espalier/a.ts.mjs": NOTE, ":pkg/guided/espalier/AGENTS.MD": OLD_GUIDE,
  }, (at) => {
    at.commit();
    const migrated = at.run("migrate", "--config", "pkg/base/espalier.config.yaml");
    assert.equal(migrated.status, 0, migrated.output);
    assert.equal(existsSync(path.join(at.root, "pkg/base/rules/AGENTS.MD")), false);
    assert.equal(at.run("migrate", "--config", "pkg/guided/espalier.config.yaml").status, 0);
    const guide = readFileSync(path.join(at.root, "pkg/guided/espalier/AGENTS.MD"), "utf8");
    assert.match(guide, /This espalier is a base, and is not built here/);
    assert.doesNotMatch(guide, /to write the map/);
    at.commit();
    const lint = (...args: string[]) => at.run("lint", "--config", "pkg/base/espalier.config.yaml", ...args);
    const whole = lint("--base", "HEAD");
    assert.equal(whole.status, 2);
    assert.match(whole.output, /espalier lint --base <revision> rules espalier\.config\.yaml.*ignore_file_missing/);
    const rules = ["--base", "HEAD", "pkg/base/rules", "pkg/base/espalier.config.yaml"];
    const clean = lint(...rules);
    assert.equal(clean.status, 0, clean.output);
    assert.match(clean.output, /the rules alone were checked, as those of a base that others extend/);
    at.write({ ":pkg/base/rules/src/app.ts.mjs": NOTE });
    const changed = lint(...rules);
    assert.equal(changed.status, 1, changed.output);
    assert.match(changed.output, /src\/app\.ts\.mjs changed, and it needs approval by ESPALIER\.mjs/);
  });
});

test("a directory module alone beneath a recursive contract describes a level, and says how to require it", async () => {
  const route = { "routes/[segment]+/page.ts.mjs": NOTE, "routes/a/page.ts.mjs": NOTE, ":routes/a/page.ts": "" };
  await project({ ...route, "routes/health/ESPALIER.mjs": NOTE }, (at) => {
    assert.equal(at.run("lint").status, 0, "a level nothing occupies is not required");
    at.write({ "routes/health/ESPALIER.mjs": old("optional = false") });
    const refused = at.run("lint");
    assert.equal(refused.status, 2);
    assert.match(refused.output, /routes\/health\/ESPALIER\.mjs: optional applies only to a named directory instance, and a directory module beneath routes\/\[segment\]\+\/ describes one of its levels.*until it says instanceOf = "\[segment\]\+"/);
    at.write({ "routes/health/ESPALIER.mjs": old('instanceOf = "[segment]+"') });
    assert.match(at.run("lint").output, /routes\/health\n +error +missing_required_directory/);
  });
});

test("migrate writes nothing where an older espalier would check the result, in a child project too", async () => {
  const installed = (at: string, version: string): Files => ({ [`:${at}node_modules/espalier/package.json`]: JSON.stringify({ name: "espalier", version }) });
  const web: Files = { ":packages/web/espalier.config.yaml": CONFIG, ":packages/web/espalier/a.ts.mjs": old("locked = true"), "b.ts.mjs": old("locked = true"), ":.gitignore": "node_modules\n", "espalier.config.yaml": CONFIG.replace("[]", "[.gitignore]") };
  const cases: [Files, RegExp | null][] = [
    [installed("", "0.18.0"), null],
    [{ ...installed("", "0.18.0"), ...installed("packages/web/", "0.17.0") }, /\n {2}packages\/web: node_modules\/espalier is 0\.17\.0\n/],
    [installed("", "0.17.0"), /\n {2}\.: node_modules\/espalier is 0\.17\.0\n {2}packages\/web: \.\.\/\.\.\/node_modules\/espalier is 0\.17\.0\n/],
    [{ ...installed("", "0.18.1"), ":packages/web/package.json": '{"devDependencies":{"espalier":"^0.17.0"}}' }, /\n {2}packages\/web: package\.json asks for \^0\.17\.0 in devDependencies\n/],
    [{ ":package.json": '{"devDependencies":{"espalier":">=0.16.0"}}', ":packages/web/package.json": '{"dependencies":{"espalier":"workspace:*"}}' }, null],
  ];
  for (const [files, refusal] of cases) {
    await project({ ...web, ...files }, (at) => {
      const modules = (): string[] => [at.read("b.ts.mjs"), readFileSync(path.join(at.root, "packages/web/espalier/a.ts.mjs"), "utf8")];
      const dry = at.migrate("--dry-run").at(-1)!;
      const run = at.run("migrate");
      if (refusal === null) {
        assert.equal(run.status, 0, run.output);
        assert.deepEqual(modules(), [now({ rules: true }), now({ rules: true })]);
        return;
      }
      assert.match(dry, refusal);
      assert.equal(run.status, 2, run.output);
      assert.match(run.output, refusal);
      assert.match(run.output, /older_espalier/);
      assert.deepEqual(modules(), [old("locked = true"), old("locked = true")]);
    });
  }
});

/** Rewrites one module that says `frozen` and perhaps more, as a compile that found them would. */
function rewritten(source: string, replaced: { locked?: boolean; frozen?: boolean; sealed?: boolean }, statement: ApprovalStatement | null, exception = false): { text: string; problems: string[] } {
  const { text, problems } = rewriteModule(source, { translation: { module: "x.mjs", layer: 0, replaced: { ...replaced, groupings: [] }, statement, held: null, effects: [] }, exception });
  return { text, problems };
}

test("each way to write an export is rewritten in place, and the rest keeps its bytes", () => {
  const frozen = { frozen: true };
  const both = { locked: true, frozen: true };
  const FILES = { files: true };
  const BOTH = { rules: true, files: true };
  const cases: Record<string, [source: string, replaced: typeof both | typeof frozen, statement: ApprovalStatement | null, expected: string]> = {
    "a comment on its line": ["export const frozen = true; // since v2\n", frozen, FILES, 'export const needsApproval = { files: true }; // since v2\n'],
    "two on one line": ["export const locked = true; export const frozen = true;\nexport const a = 1;", both, BOTH, 'export const needsApproval = { rules: true, files: true };\nexport const a = 1;'],
    "two on one line, both gone": ["export const locked = true; export const frozen = true; // why\n", both, null, "// why\n"],
    "a comment above the one that goes": ["export const locked = true;\n// Finished.\nexport const frozen = true;\n", both, BOTH, 'export const needsApproval = { rules: true, files: true };\n// Finished.\n'],
    "several in one statement": ["export const locked = true, a = 1, frozen = true;\n", both, BOTH, 'export const needsApproval = { rules: true, files: true }, a = 1;\n'],
    "the last two of three": ["export const a = 1, locked = true, frozen = true;\n", both, null, "export const a = 1;\n"],
    "no semicolon, and CRLF": ["export const a = 1\r\nexport const locked = true\r\nexport const frozen = true\r\n", both, BOTH, 'export const a = 1\r\nexport const needsApproval = { rules: true, files: true }\r\n'],
    "a list of exports": ["const frozen = true;\nconst a = 1;\nexport { a, frozen };\n", frozen, FILES, 'const frozen = true;\nconst a = 1;\nexport { a };\nexport const needsApproval = { files: true };\n'],
    "a list with nothing else": ['const x = true;\nexport { x as frozen };', frozen, FILES, 'const x = true;\nexport const needsApproval = { files: true };'],
    "from another module": ['export { frozen } from "./lib.mjs";\n', frozen, FILES, 'export const needsApproval = { files: true };\n'],
    "used elsewhere": ["export const frozen = true;\nexport const guidance = frozen ? 'a' : 'b';\n", frozen, FILES, `const frozen = true;\nexport const needsApproval = { files: true };\nexport const guidance = frozen ? 'a' : 'b';\n`],
    "a parameter of the same name": ["export const frozen = true;\nexport const guidance = ({ frozen }) => `${frozen}`;\n", frozen, FILES, 'export const needsApproval = { files: true };\nexport const guidance = ({ frozen }) => `${frozen}`;\n'],
    "a name taken": ['import { needsApproval } from "./lib.mjs";\nexport const frozen = true;\nexport const guidance = needsApproval;\n', frozen, FILES,
      'import { needsApproval } from "./lib.mjs";\nconst exportedNeedsApproval = { files: true };\nexport { exportedNeedsApproval as needsApproval };\nexport const guidance = needsApproval;\n'],
  };
  for (const [what, [source, replaced, statement, expected]] of Object.entries(cases)) {
    assert.deepEqual(rewritten(source, replaced, statement), { text: expected, problems: [] }, what);
  }
  const computed = rewritten("const on = true;\nexport const frozen = on;\n", frozen, FILES);
  assert.equal(computed.text, 'const on = true;\nexport const needsApproval = { files: true };\n');
  assert.match(computed.problems.join(), /^check: `frozen` was computed/);
  for (const source of ["export const { frozen } = { frozen: true };\n", 'export * from "./lib.mjs";\n']) {
    const { text, problems } = rewritten(source, frozen, FILES);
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

// --- Files that a pattern held --------------------------------------------

test("a directory that a pattern froze or sealed is held by a constraint, which lets a new one fill up", async () => {
  await project({
    "out/v[n=0+]/ESPALIER.mjs": old("frozen = true", "sealed = true"), "out/v[n=0+]/[name].md.mjs": "export const description = 'x';\n", "out/v[n=0+]/deep/a.md.mjs": NOTE,
    "sets/[set]/ESPALIER.mjs": old("sealed = true"), "sets/[set]/[name].md.mjs": NOTE,
    "logs/[path]/ESPALIER.mjs": old("frozen = true", "locked = true"), "logs/[path]/[name].md.mjs": NOTE,
    "out/v1/a.md": "", "out/v1/deep/a.md": "", "sets/one/a.md": "", "logs/x/a.md": "",
  }, async (at) => {
    at.commit();
    const said = at.migrate();
    assert.equal(said.length, 1, said.join("\n"));
    assert.match(said[0]!, /looser: files that were frozen or sealed.*:\n {2}logs\/\[path\]\/\[\.\.\.rest\]\/released\.mjs\n {2}out\/v\[n=0\+\]\/\[\.\.\.path\]\/released\.mjs\n {2}sets\/\[set\]\/\[\.\.\.path\]\/released\.mjs$/s);
    assert.equal(at.read("out/v[n=0+]/ESPALIER.mjs"), "");
    assert.equal(at.read("logs/[path]/ESPALIER.mjs"), now({ rules: true }));
    assert.deepEqual(at.migrate(), []);
    assert.deepEqual(await check({ cwd: at.root, jobs: 1 }), []);
    at.commit();
    const found = async (files: Files): Promise<string[]> => {
      at.write(files);
      return (await check({ cwd: at.root, jobs: 1, base: "HEAD" })).map(({ code, path: file }) => `${file}: ${code}`).sort();
    };
    assert.deepEqual(await found({ "out/v2/a.md": "", "out/v2/deep/a.md": "", "sets/two/a.md": "", "sets/one/a.md": "changed", "logs/x/b.md": "" }), []);
    assert.deepEqual(await found({ "out/v1/b.md": "", "out/v1/deep/a.md": "changed", "sets/one/b.md": "", "logs/x/a.md": "changed" }), [
      "logs/x/a.md: released_file_changed", "out/v1/b.md: released_files_changed", "out/v1/deep/a.md: released_files_changed", "sets/one/b.md: released_files_changed",
    ]);
    // What `migrate` writes names no key, so an approval ends with the next edit.
    at.write({ "espalier.config.yaml": CONFIG.replace("HEAD", "HEAD~1") });
    at.commit();
    assert.deepEqual(await found({}), []);
    assert.deepEqual(await found({ "logs/x/a.md": "again", "out/v1/b.md": "again" }), ["logs/x/a.md: released_file_changed", "out/v1/b.md: released_files_changed"]);
  });
});

test("what migrate cannot write is left, and named", async () => {
  await project({
    "a/[segment]+/ESPALIER.mjs": old("frozen = true"), "a/[segment]+/x.md.mjs": NOTE,
    "b/[name]/ESPALIER.mjs": old("frozen = true"), "b/[name]/x.md.mjs": NOTE, "b/[name]/[...path]/released.mjs": 'export const targets = ["*.md"];\n',
    "c/[name].md.mjs": `${old("frozen = true")}export function beforeRelease() {}\n`,
    "d/[n]/[k=0]_[name].md.mjs": 'export const groups = { step: { by: ["k"] } };\n', "d/[n]/1_[name].md.mjs": old('instanceOf = "[k=0]_[name].md.mjs"', "frozen = true"),
  }, (at) => {
    const said = at.migrate();
    const about = (module: string): string => said.filter((message) => message.startsWith(`espalier/${module}: `)).join("\n");
    for (const module of ["a/[segment]+/ESPALIER.mjs", "b/[name]/ESPALIER.mjs"]) {
      assert.match(about(module), /decide: `frozen` or `sealed` is left as it is.*espalier help releases/);
      assert.equal(at.read(module), old("frozen = true"));
    }
    assert.match(about("c/[name].md.mjs"), /check: this module has a `beforeRelease` already/);
    assert.equal(at.read("c/[name].md.mjs"), "export function beforeRelease() {}\n");
    assert.match(about("d/[n]/1_[name].md.mjs"), /decide: this held a group in every directory a pattern matches.*compares `matches` with `released\.matches`/);
    assert.match(at.run("lint").output, /module_invalid_export|malformed_node_description/);
  });
});

test("the check for a pattern takes the module's quotes and a name that is free, and lint.bases is reported", async () => {
  await project({
    "espalier.config.yaml": "ignoreFiles: []\nskip: [AGENTS.MD]\nlint:\n  bases: tools/bases.mjs\n",
    ":espalier/a/[n=0].md.mjs": "import { beforeRelease } from '../../lib.mjs';\nexport const frozen = true;\nexport const description = String(beforeRelease);\n",
    ":lib.mjs": "export const beforeRelease = 'x';\n", "b/[n=0].md.mjs": old("sealed = true"),
  }, (at) => {
    const said = at.migrate().join("\n");
    assert.match(said, /espalier\.config\.yaml: decide: `lint\.bases` is left as it is.*\n {2}lint:\n {4}released: <tag pattern or branch>/);
    assert.match(readFileSync(path.join(at.root, "espalier.config.yaml"), "utf8"), /bases/);
    assert.equal(at.read("a/[n=0].md.mjs"), `import { beforeRelease } from '../../lib.mjs';
function exportedBeforeRelease({ change, emit }) {
  if (change === 'added') return;
  emit({ code: 'released_file_changed', message: 'This file is released. Add a new one instead.' });
}
export { exportedBeforeRelease as beforeRelease };
export const description = String(beforeRelease);
`);
    assert.match(at.read("b/[n=0].md.mjs"), /if \(change === ['"]modified['"]\) return;/);
  });
});

test("a pattern that a base froze reaches the project once the base says what was released", async () => {
  // A preview reads the old base as it will be.
  await project({ ...PACKAGE, "espalier.config.yaml": PACKAGE["espalier.config.yaml"]!.replace(RELEASED, ""), ...base({ "[n=0].md.mjs": old("frozen = true") }) }, (at) => {
    assert.match(at.migrate("--dry-run").join("\n"), /a beforeRelease compares with the last release/);
  });
  const modules = { "[n=0].md.mjs": GROWS, "own/[n]/ESPALIER.mjs": NOTE, "own/[n]/a.md.mjs": NOTE };
  await project({ ...PACKAGE, "espalier.config.yaml": PACKAGE["espalier.config.yaml"]!.replace(RELEASED, ""), ...base(modules), "1.md": "" }, async (at) => {
    at.commit();
    // Nothing here is old, and the setting is missing all the same.
    assert.match(at.migrate().join("\n"), /a beforeRelease compares with the last release, so lint --base stops until/);
    at.write({ "espalier.config.yaml": PACKAGE["espalier.config.yaml"]!, "1.md": "changed" });
    assert.deepEqual(await at.against(), ["1.md: released_file_changed"]);
  });
});
