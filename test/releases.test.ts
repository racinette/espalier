// `beforeRelease` against the last release. docs/RELEASES.MD. Each case is a
// history: what was released, what was committed since, and what is not yet.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, createAggregateReleaseCheck, createGroupReleaseCheck, createReleaseCheck, runAggregate, runGroup, runRule, type Issue } from "../src/api.js";

type Files = Record<string, string | null>;

const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
/** Says how each file differs. */
const SAYS = 'export function beforeRelease({ change, path, emit }) { emit({ code: change, message: path }); }\n';
const config = (released: string | null = "v*", more = ""): string => `ignoreFiles: []\nskip: []\n${released === null ? "" : `lint:\n  released: ${released}\n`}${more}`;

function write(root: string, files: Files): void {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name.endsWith(".mjs") && !/^(?:\w+\/espalier|tools|espalier)\//.test(name) ? `espalier/${name}` : name);
    if (text === null) { rmSync(file, { recursive: true, force: true }); continue; }
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
}

class History {
  readonly root = mkdtempSync(path.join(os.tmpdir(), "espalier-releases-"));

  /** The first commit, released as v1.0.0 unless the case says otherwise. */
  constructor(files: Files, tag: string | null = "v1.0.0") {
    this.write({ "espalier.config.yaml": config(), ".espalierignore": ".git\ntools\n", ...files });
    this.git("init", "-qb", "main");
    this.commit();
    if (tag !== null) this.git("tag", tag);
  }

  write(files: Files): this { write(this.root, files); return this; }

  git(...args: string[]): string {
    const result = spawnSync("git", ["-C", this.root, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "protocol.file.allow=always", ...args], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }

  commit(): void {
    this.git("add", "-A");
    this.git("commit", "-qm", "step", "--allow-empty");
  }

  issues(base = "HEAD", more: { paths?: string[]; rule?: string; jobs?: number } = {}): Promise<Issue[]> {
    return check({ cwd: this.root, jobs: 1, base, ...more });
  }

  /** What `lint --base` reports, but for the missing members a case leaves out. */
  async found(base = "HEAD", more: { paths?: string[]; rule?: string; jobs?: number } = {}): Promise<string[]> {
    return (await this.issues(base, more)).filter((issue) => !issue.code.startsWith("missing_")).map((issue) => `${issue.code} ${issue.path}`).sort();
  }

  run(...args: string[]): { status: number | null; output: string } {
    const { status, stdout, stderr } = spawnSync(process.execPath, [cli, ...args], { cwd: this.root, encoding: "utf8" });
    return { status, output: stdout + stderr };
  }
}

async function history(files: Files, body: (repo: History) => Promise<void>, tag?: string | null): Promise<void> {
  const made = new History(files, tag);
  try { await body(made); } finally { rmSync(made.root, { recursive: true, force: true }); }
}

const refused = (repo: History, message: RegExp): Promise<void> => assert.rejects(repo.found(), { code: "released_unavailable", message });

test("a rule is asked once for each file that differs from the release, and told how", () =>
  history({ "sql/[name].sql.mjs": SAYS, "sql/a.sql": "a", "sql/b.sql": "b", "sql/c.sql": "c" }, async (repo) => {
    assert.deepEqual(await repo.found(), []);
    repo.write({ "sql/a.sql": "edited", "sql/b.sql": null, "sql/d.sql": "b" });
    // A renamed file is one that went and one that came.
    assert.deepEqual(await repo.found(), ["added sql/d.sql", "deleted sql/b.sql", "modified sql/a.sql"]);
    // Without --base nothing is compared.
    assert.deepEqual(await check({ cwd: repo.root, jobs: 1 }), []);
    // Before its first release a file is added however often it is corrected.
    repo.commit();
    repo.write({ "sql/d.sql": "corrected", "sql/a.sql": "a" });
    assert.deepEqual(await repo.found("v1.0.0"), ["added sql/d.sql", "deleted sql/b.sql"]);
  }));

test("each side reads its own files, a missing one fails, and `released` gives the commit", () => {
  const rule = `export async function beforeRelease({ change, read, files, released, emit }) {
  const tried = async (read) => { try { return await read(); } catch (cause) { return cause.code; } };
  emit({ code: "seen", message: [change, await tried(read), await tried(released.read), await files("**"), await released.files("sql/*"), await released.read("sql/a.sql"), released.revision].join("|") });
}\n`;
  return history({ "sql/[name].sql.mjs": rule, "sql/a.sql": "a", "sql/b.sql": "béton\n".repeat(20_000) }, async (repo) => {
    const commit = repo.git("rev-parse", "HEAD");
    repo.write({ "sql/b.sql": null, "sql/c.sql": "c" });
    const messages = (await repo.issues()).map((issue) => issue.message).sort();
    assert.deepEqual(messages, [
      `added|c|read_ungoverned|sql/a.sql,sql/c.sql|sql/a.sql,sql/b.sql|a|${commit}`,
      `deleted|read_ungoverned|${"béton\n".repeat(20_000)}|sql/a.sql,sql/c.sql|sql/a.sql,sql/b.sql|a|${commit}`,
    ]);
  });
});

test("a constraint, an aggregate and a grouping are asked over both sides", () => {
  const sides = `beforeRelease({ matches, released, emit }) { emit({ code: "sides", message: [matches, released.matches].map((side) => side.map((match) => match.path).join(",")).join(" / ") }); }`;
  return history({
    "db/[...path]/kept.mjs": `export const targets = ["**/*.sql"];\nexport function beforeRelease({ change, captures, emit }) { emit({ code: "kept", message: change + " " + captures.path.join("/") }); }\n`,
    "[...path]/all.sql.mjs": `export const aggregate = true;\nexport function ${sides}\n`,
    "db/[n=0]_[name].sql.mjs": `export const groups = { step: { by: ["n"], ${sides} } };\n`,
    "db/1_a.sql": "", "db/2_a.sql": "",
  }, async (repo) => {
    repo.write({ "db/1_a.sql": null, "db/2_b.sql": "", "db/3_a.sql": "" });
    const issues = await repo.issues();
    assert.deepEqual(issues.filter((issue) => issue.code === "sides").map(({ group, message }) => `${group}: ${message}`).sort(), [
      "step:  / db/1_a.sql", "step: db/2_a.sql,db/2_b.sql / db/2_a.sql", "step: db/3_a.sql / ", "undefined: db/2_a.sql,db/2_b.sql,db/3_a.sql / db/1_a.sql,db/2_a.sql",
    ]);
    assert.deepEqual(issues.filter((issue) => issue.code === "kept").map(({ path: at, message }) => `${at} ${message}`).sort(), ["db/1_a.sql deleted ", "db/2_b.sql added ", "db/3_a.sql added "]);
  });
});

test("an approved break that a key names is not reported again, whatever else changes in the file", () => {
  const rule = `export async function beforeRelease({ change, read, released, emit }) {
  if (change !== "modified") return;
  const now = (await read()).split("\\n");
  for (const [index, name] of (await released.read()).split("\\n").entries()) if (!now.includes(name)) emit({ code: "removed", key: name, message: name + " of " + now.length, line: index + now.length });
}\n`;
  return history({ "api.txt.mjs": rule, "api.txt": "one\ntwo\nthree" }, async (repo) => {
    repo.write({ "api.txt": "one\nthree" });
    const [issue, ...others] = await repo.issues();
    assert.deepEqual([issue!.code, issue!.key, issue!.approvable, others.length], ["removed", "two", true, 0]);
    repo.commit();
    assert.deepEqual(await repo.found(), []);
    // The same file again: the approved break is not news, and a second one is.
    repo.write({ "api.txt": "zero\none\nthree\nfour" });
    assert.deepEqual(await repo.found(), []);
    repo.write({ "api.txt": "zero\none\nfour" });
    assert.deepEqual((await repo.issues()).map(({ key }) => key), ["three"]);
    // A run against the release lists everything the next one breaks.
    assert.deepEqual((await repo.issues("v1.0.0")).map(({ key }) => key).sort(), ["three", "two"]);
    // What went away and came back is new.
    repo.write({ "api.txt": "one\ntwo\nthree" });
    repo.commit();
    repo.write({ "api.txt": "one\nthree" });
    assert.deepEqual((await repo.issues()).map(({ key }) => key), ["two"]);
    // Released, it is what the next change is compared with.
    repo.commit();
    repo.git("tag", "v2.0.0");
    repo.write({ "api.txt": "one" });
    assert.deepEqual((await repo.issues("v1.0.0")).map(({ key }) => key), ["three"]);
  });
});

test("an approval of a change without a key covers the files as they were approved", () =>
  history({ "[name].sql.mjs": 'export function beforeRelease({ change, emit }) { if (change !== "added") emit({ code: "migration_changed", message: "Add a new one." }); }\n', "a.sql": "1", "b.sql": "1" }, async (repo) => {
    repo.write({ "a.sql": "approved", "b.sql": null });
    assert.deepEqual(await repo.found(), ["migration_changed a.sql", "migration_changed b.sql"]);
    repo.commit();
    repo.write({ "c.sql": "" });
    assert.deepEqual(await repo.found(), []);
    // The rule says the same words of a second edit, and nobody has approved it.
    repo.write({ "a.sql": "not approved", "b.sql": "back, and different" });
    assert.deepEqual(await repo.found(), ["migration_changed a.sql", "migration_changed b.sql"]);
    // As it was released it is no change.
    repo.write({ "a.sql": "1", "b.sql": "1" });
    assert.deepEqual(await repo.found(), []);
  }));

test("an aggregate and a group are approved with the matches they had, or by key", async () => {
  // Each names the matches that are gone, which reads the same after any edit to the others.
  const check = (key: string): string => `beforeRelease({ matches, released, emit }) {
    for (const { path } of released.matches) if (!matches.some((match) => match.path === path)) emit({ code: "gone", message: path${key} });
  }`;
  for (const [key, again] of [["", true], [", key: path", false]] as const) {
    await history({
      "[...path]/all.md.mjs": `export const aggregate = true;\nexport function ${check(key)}\n`,
      "[n=0]_[name].sql.mjs": `export const groups = { step: { by: ["n"], ${check(key)} } };\n`, "[name].md.mjs": "",
      "a.md": "", "b.md": "", "1_a.sql": "", "1_b.sql": "", "2_a.sql": "", "2_b.sql": "",
    }, async (repo) => {
      const groups = async (): Promise<string[]> => (await repo.issues()).map(({ group, message }) => `${group ?? "all"}: ${message}`).sort();
      repo.write({ "a.md": null, "1_a.sql": null });
      assert.deepEqual(await groups(), ["all: a.md", "step: 1_a.sql"]);
      repo.commit();
      // Another group's files are none of its matter.
      repo.write({ "2_a.sql": "changed" });
      assert.deepEqual(await groups(), []);
      repo.write({ "b.md": "changed", "1_b.sql": "changed" });
      assert.deepEqual(await groups(), again ? ["all: a.md", "step: 1_a.sql"] : []);
      repo.write({ "b.md": "", "1_b.sql": "", "c.md": "", "1_c.sql": "" });
      assert.deepEqual(await groups(), again ? ["all: a.md", "step: 1_a.sql"] : []);
    });
  }
});

test("a finding on another file is approved with the file that was judged, and by key with none", async () => {
  // It reports on out.txt, by the lines of its own file.
  const rule = (key: string): string => `export async function beforeRelease({ read, emit }) {
  for (const [index, line] of (await read()).split("\\n").entries()) if (line === "break") emit({ code: "breaks", message: "x", path: "out.txt", line: index + 1${key} });
}\n`;
  const files = { "a.txt": "", "b.txt": "", "c.txt": "", "out.txt": "" };
  await history({ "[name].txt.mjs": rule(""), ...files }, async (repo) => {
    repo.write({ "a.txt": "break", "b.txt": "break\nbreak" });
    assert.equal((await repo.issues()).length, 3);
    repo.commit();
    repo.write({ "out.txt": "changed" });
    assert.deepEqual(await repo.found(), []);
    repo.write({ "a.txt": "more\nbreak", "c.txt": "break" });
    assert.equal((await repo.issues()).length, 2);
  });
  await history({ "[name].txt.mjs": rule(', key: "x"'), ...files }, async (repo) => {
    repo.write({ "a.txt": "break\nbreak", "b.txt": "break" });
    // Said twice by one file, and in the same words by another.
    assert.equal((await repo.issues()).length, 2);
    repo.commit();
    repo.write({ "a.txt": "", "c.txt": "break\nbreak\nbreak" });
    assert.deepEqual(await repo.found(), []);
  });
});

test("a key is a nonempty string, reported as given, and none of a lint's", () =>
  history({ "a.txt.mjs": 'export function beforeRelease({ read, emit }) { return read().then((key) => emit({ code: "x", message: "", key: key === "7" ? 7 : key })); }\n', "a.txt": "1" }, async (repo) => {
    repo.write({ "a.txt": "field" });
    assert.match(repo.run("lint", "--base", "HEAD", "--format", "jsonl").output, /"approvable":true,"key":"field"/);
    for (const text of ["", "7"]) {
      repo.write({ "a.txt": text });
      await assert.rejects(repo.found(), { code: "invalid_issue", message: /key must be a nonempty string/ });
    }
    repo.write({ "a.txt.mjs": 'export function lint({ emit }) { emit({ code: "x", message: "", key: "k" }); }\n' });
    await assert.rejects(check({ cwd: repo.root, jobs: 1 }), { code: "invalid_issue", message: /`key` belongs to a finding of a beforeRelease/ });
  }));

test("a base that the release came after approves nothing", () =>
  history({ "[name].txt.mjs": SAYS, "a.txt": "", "b.txt": "" }, async (repo) => {
    repo.write({ "b.txt": null });
    repo.commit();
    repo.write({ "b.txt": "" });
    repo.commit();
    repo.git("tag", "v2.0.0");
    repo.write({ "b.txt": null });
    // HEAD~1 lacked b.txt too, before the release had it.
    assert.deepEqual(await repo.found("HEAD~1"), ["deleted b.txt"]);
    assert.deepEqual(await repo.found("v2.0.0"), ["deleted b.txt"]);
  }));

test("a rule that fails on the base alone approves nothing, and the run says so", () =>
  history({ "api.txt.mjs": SAYS, "api.txt": "1" }, async (repo) => {
    repo.write({ "api.txt": "bad" });
    repo.commit();
    repo.write({ "api.txt": "2", "api.txt.mjs": `export async function beforeRelease({ read, path, emit }) { if ((await read()) === "bad") throw new Error("cannot parse"); emit({ code: "modified", message: path }); }\n` });
    const { status, output } = repo.run("lint", "--base", "HEAD", "--format", "jsonl");
    const lines = output.trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    assert.equal(status, 1);
    assert.deepEqual(lines.map(({ kind, code, approvable }) => [kind, code, approvable]), [["issue", "modified", true], ["warning", undefined, undefined]]);
    assert.match(String(lines[1]!["message"]), /what HEAD has already could not all be asked.*cannot parse/);
    // One that fails here stops the run, as a lint that throws does.
    repo.write({ "api.txt": "bad" });
    repo.git("checkout", "-q", "HEAD~1", "--", "api.txt");
    repo.commit();
    repo.write({ "api.txt": "bad" });
    await assert.rejects(repo.found(), { code: "rule_threw", message: /in beforeRelease on api\.txt: cannot parse/ });
  }));

test("addons and the root on the base side are those of the base", () => {
  const rule = `import { readFileSync } from "node:fs";
export function beforeRelease({ addons, root, emit }) { emit({ code: "seen", message: addons.index + readFileSync(root + "/a.txt", "utf8") }); }\n`;
  return history({
    "espalier.config.yaml": config("v*", "addons: tools/addons.mjs\n"), "a.txt": "1", "a.txt.mjs": rule,
    "tools/addons.mjs": `export const prepare = async ({ read }) => "prepared " + await read("a.txt") + " read ";\nexport const setup = (index) => ({ index });\n`,
  }, async (repo) => {
    repo.write({ "a.txt": "2" });
    repo.commit();
    assert.deepEqual(await repo.found(), []);
    repo.write({ "a.txt": "3" });
    assert.deepEqual((await repo.issues()).map(({ message }) => message), ["prepared 3 read 3"]);
  });
});

test("the rules of the working tree judge both sides, and a base with no espalier is still asked", async () => {
  await history({ "espalier.config.yaml": null, ".espalierignore": null, "a.txt": "1", "b.txt": "1" }, async (repo) => {
    repo.write({ "b.txt": "2" });
    repo.commit();
    repo.write({ "espalier.config.yaml": config(), ".espalierignore": ".git\n", "[name].txt.mjs": SAYS, "a.txt": "2" });
    assert.deepEqual(await repo.found(), ["modified a.txt"]);
  });
  // Every layer's hook runs, with its own captures.
  await history({
    "espalier.config.yaml": `extends: ./fw\nignoreFiles: []\nskip: []\nlint:\n  released: v*\n`, ".espalierignore": ".git\nfw\n",
    "fw/espalier.config.yaml": config("nothing-*"), "fw/espalier/[name].sql.mjs": `export function beforeRelease({ captures, emit }) { emit({ code: "base", message: captures.name }); }\n`,
    "fw/espalier/[name].txt.mjs": "", "espalier/[name].sql.mjs": SAYS, "a.sql": "1",
  }, async (repo) => {
    repo.write({ "a.sql": "2" });
    assert.deepEqual(await repo.found(), ["base a.sql", "modified a.sql"]);
    // A base's setting is its own.
    repo.write({ "espalier.config.yaml": "extends: ./fw\nignoreFiles: []\nskip: []\n" });
    repo.commit();
    await refused(repo, /espalier\.config\.yaml does not say what that is/);
  });
});

test("a restated rule and a declared group add their own check to the one they follow", () =>
  history({
    "db/[n=0]_[name].sql.mjs": `${SAYS}export const groups = { step: { by: ["n"], beforeRelease({ matches, emit }) { emit({ code: "step", message: String(matches.length) }); } } };\n`,
    "db/1_a.sql.mjs": `export const instanceOf = "[n=0]_[name].sql.mjs";\nexport function beforeRelease({ emit }) { emit({ code: "member", message: "" }); }\n`,
    "db/2_[name].sql.mjs": `export const instanceOf = "[n=0]_[name].sql.mjs";\nexport function beforeRelease({ matches, emit }) { emit({ code: "declared", message: String(matches.length) }); }\n`,
    "db/1_a.sql": "", "db/2_a.sql": "",
  }, async (repo) => {
    // One group's approved break approves none of another's, though they share a directory.
    repo.write({ "db/3_a.sql": "" });
    repo.commit();
    repo.write({ "db/4_a.sql": "" });
    assert.deepEqual(await repo.found("HEAD", { paths: ["db/4_a.sql"] }), ["added db/4_a.sql", "step db/"]);
    repo.git("tag", "v2.0.0");
    repo.write({ "db/4_a.sql": null });
    repo.write({ "db/1_a.sql": "2", "db/1_b.sql": "", "db/2_b.sql": "" });
    assert.deepEqual(await repo.found("HEAD", { rule: "db/1_a.sql.mjs" }), ["member db/1_a.sql"]);
    assert.deepEqual(await repo.found(), ["added db/1_b.sql", "added db/2_b.sql", "declared db/", "member db/1_a.sql", "modified db/1_a.sql", "step db/", "step db/"]);
  }));

test("a scoped run asks about what it names, deleted files included", () =>
  history({ "one/[name].txt.mjs": SAYS, "two/[name].txt.mjs": SAYS, "one/a.txt": "", "two/a.txt": "", "two/b.txt": "" }, async (repo) => {
    repo.write({ "one/a.txt": "2", "two/a.txt": null });
    assert.deepEqual(await repo.found("HEAD", { paths: ["two"] }), ["deleted two/a.txt"]);
    assert.deepEqual(await repo.found("HEAD", { paths: ["two/a.txt"] }), ["deleted two/a.txt"]);
    assert.deepEqual(await repo.found("HEAD", { rule: "one/[name].txt.mjs", jobs: 3 }), ["modified one/a.txt"]);
  }));

test("ignored files, generated documents and nested projects are on neither side", () => {
  const generated = "<!-- generated by espalier -->\n";
  return history({
    ".espalierignore": ".git\nout\n", "[...path]/any.mjs": `export const targets = ["**"];\n${SAYS}`,
    "[name].txt.mjs": "", "out/[name].txt.mjs": "", "docs/[name].MD.mjs": "", "app/[name].txt.mjs": "",
    "a.txt": "", "out/a.txt": "", "docs/AGENTS.MD": generated, "app/espalier.config.yaml": config(null), "app/espalier/[name].txt.mjs": SAYS, "app/a.txt": "",
  }, async (repo) => {
    repo.write({ "out/a.txt": null, "docs/AGENTS.MD": null, "app/a.txt": null });
    // The nested project has a check and does not say what was released: a branch or a tag is each project's own to name.
    await assert.rejects(repo.found(), { code: "released_unavailable", message: /^app: / });
    repo.write({ "app/espalier.config.yaml": config() });
    assert.deepEqual(await repo.found(), ["deleted app/a.txt"]);
  });
});

test("a finding is approved and never ignored, and a warning for it needs no marker", () =>
  history({ "a.txt.mjs": `export function beforeRelease({ emit }) { emit({ code: "old", message: "x", severity: "warning" }); }\n`, "a.txt": "1" }, async (repo) => {
    repo.write({ "a.txt": ["espalier", "ignore-file: old (known)\n"].join("-") });
    const issues = await repo.issues();
    assert.deepEqual(issues.map(({ code, ignorable, approvable }) => [code, ignorable, approvable]), [["old", false, true], ["forbidden_ignore", undefined, undefined]]);
  }));

test("a check is a function, and stands where a lint may", async () => {
  const refuse = (files: Files, message: RegExp): Promise<void> => history(files, async (repo) => {
    await assert.rejects(repo.found(), { message });
  });
  await refuse({ "a.txt.mjs": "export const beforeRelease = true;\n", "a.txt": "" }, /`beforeRelease` must be a function/);
  await refuse({ "[n=0]_[b].txt.mjs": 'export const groups = { n: { by: ["n"], beforeRelease: 1 } };\n' }, /\.n\.beforeRelease must be a function/);
  await refuse({ "[n]/ESPALIER.mjs": SAYS, "[n]/a.txt.mjs": "" }, /reserved for directory metadata/);
});

test("a link is compared by what it leads to", () =>
  history({ "[name].txt.mjs": SAYS, "real.txt": "1" }, async (repo) => {
    spawnSync("ln", ["-s", "real.txt", path.join(repo.root, "link.txt")]);
    repo.commit();
    repo.git("tag", "v2.0.0");
    assert.deepEqual(await repo.found(), []);
    repo.write({ "real.txt": "2" });
    assert.deepEqual(await repo.found(), ["modified link.txt", "modified real.txt"]);
  }));

// What counts as a release.

test("the nearest matching tag in the history of HEAD is the release", () =>
  history({ "[name].txt.mjs": SAYS, "a.txt": "1", "espalier.config.yaml": config("cinema@*") }, async (repo) => {
    const step = (name: string, ...tags: string[][]): void => { repo.write({ [`${name}.txt`]: "" }); repo.commit(); for (const tag of tags) repo.git("tag", ...tag); };
    step("b", ["cinema@1.0.0"], ["cinema@1.0.1", "-m", "annotated"], ["other/1.0.0"]);
    step("c", ["other/2.0.0"]);
    // One tagged on another branch is not in this history.
    repo.git("checkout", "-qb", "side");
    step("side", ["cinema@9.0.0"]);
    repo.git("checkout", "-q", "main");
    assert.deepEqual(await repo.found("v1.0.0"), ["added c.txt"]);
    repo.write({ "espalier.config.yaml": config("other/*") });
    repo.commit();
    // The tag on HEAD is the last release.
    repo.write({ "d.txt": "" });
    assert.deepEqual(await repo.found(), ["added d.txt"]);
    repo.commit();
    assert.deepEqual(await repo.found("HEAD~1"), ["added d.txt"]);
    repo.git("tag", "other/3.0.0");
    assert.deepEqual(await repo.found("HEAD~1"), []);
  }));

test("with no release yet nothing is promised, and one line says so in either format", () =>
  history({ "[name].txt.mjs": SAYS, "a.txt": "1" }, async (repo) => {
    repo.write({ "a.txt": "2" });
    const human = repo.run("lint", "--base", "HEAD");
    assert.equal(human.status, 0, human.output);
    assert.match(human.output, /no release to compare with yet, so no beforeRelease ran: no tag that matches v\* is in the history of HEAD/);
    assert.deepEqual(repo.run("lint", "--base", "HEAD", "--format", "jsonl").output.trim().split("\n").map((line) => Object.keys(JSON.parse(line) as object)), [["kind", "message"]]);
    assert.doesNotMatch(repo.run("lint").output, /release/);
  }, null));

test("a shallow clone that lacks the tag stops, and one that has it does not", () =>
  history({ "[name].txt.mjs": SAYS, "a.txt": "1" }, async (repo) => {
    repo.write({ "b.txt": "" });
    repo.commit();
    const clone = mkdtempSync(path.join(os.tmpdir(), "espalier-shallow-"));
    try {
      const cloned = (depth: number, name: string): string => { repo.git("clone", "-q", "--depth", String(depth), `file://${repo.root}`, path.join(clone, name)); return path.join(clone, name); };
      await assert.rejects(check({ cwd: cloned(1, "one"), jobs: 1, base: "HEAD" }), { code: "released_unavailable", message: /shallow.*fetch-depth: 0/ });
      const two = cloned(2, "two");
      spawnSync("git", ["-C", two, "fetch", "-q", "--tags"]);
      writeFileSync(path.join(two, "a.txt"), "2");
      assert.deepEqual((await check({ cwd: two, jobs: 1, base: "HEAD" })).map(({ path: at }) => at), ["a.txt"]);
    } finally { rmSync(clone, { recursive: true, force: true }); }
  }));

test("a branch is the release where HEAD left it, and one that is not there stops the run", () =>
  history({ "[name].txt.mjs": SAYS, "a.txt": "1", "espalier.config.yaml": config("main") }, async (repo) => {
    repo.git("checkout", "-qb", "work");
    repo.write({ "b.txt": "" });
    repo.git("checkout", "-q", "main");
    repo.write({ "b.txt": null, "c.txt": "" });
    repo.commit();
    repo.git("checkout", "-q", "work");
    repo.write({ "b.txt": "" });
    assert.deepEqual(await repo.found(), ["added b.txt"]);
    repo.commit();
    // Checked against main itself, as CI does.
    repo.write({ "a.txt": "2" });
    assert.deepEqual(await repo.found("main"), ["added b.txt", "modified a.txt"]);
    repo.git("update-ref", "refs/remotes/origin/main", "main");
    repo.git("branch", "-qD", "main");
    await refused(repo, /lint\.released, as of HEAD, names main.*while origin\/main is/);
  }));

test("a module may say what was released, even off this history, and says null for none yet", () => {
  const module = (answer: string): string => `import { it } from "./it.mjs";\nimport { existsSync } from "node:fs";\nexport default async ({ root }) => existsSync(root + "/a.txt") ? ${answer} : "no root";\n`;
  return history({ "[name].txt.mjs": SAYS, "a.txt": "1", "espalier.config.yaml": config("tools/released.mjs"), "tools/it.mjs": 'export const it = "deployed";\n', "tools/released.mjs": module("it") }, async (repo) => {
    repo.git("checkout", "-qb", "deployed");
    repo.write({ "a.txt": "hotfix" });
    repo.commit();
    repo.git("checkout", "-q", "main");
    assert.deepEqual(await repo.found("v1.0.0"), []);
    repo.write({ "b.txt": "" });
    // The fix that main lacks was a break before this change, and is approved with it.
    assert.deepEqual(await repo.found(), ["added b.txt"]);
    // It is read where the change starts, so a change does not choose.
    repo.write({ "tools/it.mjs": "export const it = null;\n" });
    assert.deepEqual(await repo.found(), ["added b.txt"]);
    repo.commit();
    repo.write({ "c.txt": "" });
    assert.match(repo.run("lint", "--base", "HEAD").output, /tools\/released\.mjs says that nothing was released/);
    for (const [answer, message] of [["7", /must return a revision, or null/], ['"gone"', /returned gone, which is not a commit here/], ["nowhere", /failed: nowhere is not defined/]] as const) {
      repo.write({ "tools/released.mjs": module(answer) });
      repo.commit();
      await refused(repo, message);
    }
    repo.write({ "tools/released.mjs": "export const other = 1;\n" });
    repo.commit();
    await refused(repo, /as of HEAD, tools\/released\.mjs, has no default export/);
  });
});

test("a setting is read at the base, and works in the change that adds it", () =>
  history({ "[name].txt.mjs": SAYS, "a.txt": "1", "espalier.config.yaml": config(null) }, async (repo) => {
    repo.write({ "a.txt": "2" });
    await refused(repo, /does not say what that is.*released: v\*/);
    repo.write({ "espalier.config.yaml": config() });
    assert.deepEqual(await repo.found(), ["modified a.txt"]);
    repo.commit();
    repo.write({ "espalier.config.yaml": config("w*"), "b.txt": "" });
    // v* is still what it is compared with, and the break was approved with the last commit.
    assert.deepEqual(await repo.found(), ["added b.txt"]);
    assert.doesNotMatch(repo.run("lint", "--base", "HEAD").output, /no release/);
    // A module that the change adds with the setting.
    repo.git("checkout", "-q", ".");
    repo.write({ "espalier.config.yaml": config(null), "b.txt": null });
    repo.commit();
    repo.write({ "espalier.config.yaml": config("tools/released.mjs"), "tools/released.mjs": 'export default () => "v1.0.0";\n', "b.txt": "" });
    assert.deepEqual(await repo.found(), ["added b.txt"]);
  }));

test("where a rule needs approval, a change to the setting or to its module needs approval", () =>
  history({ "ESPALIER.mjs": 'export const needsApproval = { rules: true };\n', "a.txt.mjs": "", "a.txt": "", "espalier.config.yaml": config("tools/released.mjs"), "tools/it.mjs": "export const it = null;\n", "tools/released.mjs": 'import { it } from "./it.mjs";\nexport default () => it;\n' }, async (repo) => {
    const changes = async (): Promise<string[]> => (await repo.issues()).filter((issue) => issue.approvable).map((issue) => `${issue.code}: ${issue.message}`);
    assert.deepEqual(await changes(), []);
    repo.write({ "tools/it.mjs": 'export const it = "HEAD";\n' });
    assert.deepEqual(await changes(), ["config_changed: espalier.config.yaml changes `lint.released`, which needs approval while anything in the espalier does"]);
    repo.write({ "espalier.config.yaml": config("v*") });
    assert.deepEqual(await changes(), ["config_changed: espalier.config.yaml changes `lint.released` from tools/released.mjs to v*, which needs approval while anything in the espalier does"]);
  }));

test("rules checked alone compare nothing, and the run says so", () =>
  history({ "[name].txt.mjs": SAYS, "espalier.config.yaml": "ignoreFiles: [.gitignore]\nskip: []\n" }, async (repo) => {
    const { status, output } = repo.run("lint", "--base", "HEAD", "espalier", "espalier.config.yaml");
    assert.equal(status, 0, output);
    assert.match(output, /the rules alone were checked.*No beforeRelease ran/);
    assert.doesNotMatch(repo.run("lint", "espalier", "espalier.config.yaml").output, /beforeRelease/);
  }));

// The configuration.

test("lint.released names a tag pattern, a revision or a module inside the project, and lint.bases is refused with its name", async () => {
  await history({ "a.txt.mjs": "", "a.txt": "" }, async (repo) => {
    for (const [value, message] of [["[v*]", /must be a tag pattern/], ["-x", /must be a tag pattern/], ["../released.mjs", /inside the project/], ["/released.mjs", /inside the project/]] as const) {
      repo.write({ "espalier.config.yaml": config(`"${value}"`.replace(/^"\[(.*)\]"$/, "[$1]")) });
      await assert.rejects(check({ cwd: repo.root }), { code: "config_invalid_value", message });
    }
    repo.write({ "espalier.config.yaml": "ignoreFiles: []\nskip: []\nlint:\n  bases: tools/bases.mjs\n" });
    await assert.rejects(check({ cwd: repo.root }), { code: "config_unknown_key", message: /lint\.bases has been removed.*lint\.released/ });
    // A revision that still has it is read without it.
    repo.commit();
    repo.write({ "espalier.config.yaml": config() });
    assert.deepEqual(await repo.found(), []);
  });
});

// Testing a check.

test("runRule, runAggregate and runGroup run a beforeRelease with two sides of plain data", async () => {
  const grows = { beforeRelease: createReleaseCheck<{ name: string }>(async ({ change, captures, read, released, emit }) => {
    if (change === "added") return;
    emit({ code: change, key: captures.name, message: `${captures.name} ${await released.read()} ${change === "deleted" ? "" : await read()}` });
  }), lint: () => assert.fail() };
  const at = { path: "sql/1.sql", captures: { name: "1" } };
  const run = async (tree: Record<string, string>, released: Record<string, string>): Promise<unknown[]> =>
    (await runRule(grows, { ...at, tree, released: { tree: released } })).map(({ code, message, approvable, key }) => { assert.equal(key, "1"); return [code, message, approvable]; });
  assert.deepEqual(await run({ "sql/1.sql": "b" }, { "sql/1.sql": "a" }), [["modified", "1 a b", true]]);
  assert.deepEqual(await run({}, { "sql/1.sql": "a" }), [["deleted", "1 a ", true]]);
  assert.deepEqual(await run({ "sql/1.sql": "b" }, {}), []);
  assert.deepEqual(await run({ "sql/1.sql": "a" }, { "sql/1.sql": "a" }), []);
  await assert.rejects(runRule({ beforeRelease: async ({ released }: { released: { read(): Promise<string> } }) => { await released.read(); } }, { ...at, tree: { "sql/1.sql": "" }, released: { tree: {} } }), { code: "read_failed", message: /not in the released tree/ });
  await assert.rejects(runRule({ beforeRelease: 1 }, at), { code: "module_invalid_export", message: /`beforeRelease` must be a function/ });

  const sides = { matches: [{ path: "a" }], released: { tree: { b: "old" }, matches: [{ path: "b" }], revision: "v1" } };
  const aggregate = { aggregate: true, beforeRelease: createAggregateReleaseCheck(async ({ matches, released, emit }) => {
    emit({ code: "x", message: [released.revision, matches[0]!.path, released.matches[0]!.path, await released.read("b"), await released.files("*")].join(" ") });
  }) };
  assert.deepEqual((await runAggregate(aggregate, sides)).map(({ message }) => message), ["v1 a b old b"]);
  const group = { groups: { n: { by: ["n"], beforeRelease: createGroupReleaseCheck<{ n: string }>(({ group, captures, released, emit }) => { emit({ code: group, message: `${captures.n} ${released.matches.length}` }); }) } } };
  assert.deepEqual((await runGroup(group, { group: "n", captures: { n: "1" }, ...sides })).map(({ code, message }) => `${code} ${message}`), ["n 1 1"]);
});

test("the example in docs/RELEASES.MD for a directory refuses a file in a released one and lets a new one come", () => {
  const page = readFileSync(fileURLToPath(new URL("../../docs/RELEASES.MD", import.meta.url)), "utf8");
  const example = /```js\n\/\/ espalier\/releases\/v\[release=0\+\]\/\[\.\.\.path\]\/finished\.mjs\n([\s\S]*?)```/.exec(page)![1]!;
  return history({ "releases/v[release=0+]/[...path]/finished.mjs": example, "releases/v[release=0+]/[name].md.mjs": "", "releases/v1/a.md": "" }, async (repo) => {
    repo.write({ "releases/v2/a.md": "", "releases/v1/b.md": "", "releases/v1/a.md": "2" });
    assert.deepEqual(await repo.found(), ["release_changed releases/v1/a.md", "release_changed releases/v1/b.md"]);
    // Approved, a second edit of either asks again.
    repo.commit();
    repo.write({ "releases/v1/b.md": "2" });
    assert.deepEqual(await repo.found(), ["release_changed releases/v1/b.md"]);
  });
});
