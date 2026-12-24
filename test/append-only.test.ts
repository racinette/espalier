// `appendOnly` against the main branch. docs/LOCKS.MD "Append-only
// collections". Each case is a history: what the main branch had when this one
// left it, what each has gained since, and what is not committed yet.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check } from "../src/api.js";

type Files = Record<string, string | null>;

const GROWS = "export const appendOnly = true;\n";
const config = (main: string | null = "main", more = ""): string => `ignoreFiles: []\nskip: []\n${main === null ? "" : `lint:\n  main: ${main}\n`}${more}`;

class History {
  readonly root = mkdtempSync(path.join(os.tmpdir(), "espalier-append-only-"));

  constructor(files: Files) {
    this.write({ "espalier.config.yaml": config(), ".espalierignore": ".git\n", ...files });
    this.git("init", "-qb", "main");
    this.commit();
    this.git("checkout", "-qb", "work");
  }

  write(files: Files): this {
    for (const [name, text] of Object.entries(files)) {
      const file = path.join(this.root, name.endsWith(".mjs") ? `espalier/${name}` : name);
      if (text === null) { rmSync(file, { recursive: true }); continue; }
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    return this;
  }

  git(...args: string[]): void {
    const result = spawnSync("git", ["-C", this.root, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }

  commit(): void {
    this.git("add", "-A");
    this.git("commit", "-qm", "step", "--allow-empty");
  }

  /** What `lint --base` reports, an added file marked; every code but the missing members a case leaves out. */
  async found(base = "HEAD"): Promise<string[]> {
    const issues = await check({ cwd: this.root, jobs: 1, base });
    return issues.filter((issue) => !issue.code.startsWith("missing_"))
      .map((issue) => `${issue.code} ${issue.path}${issue.metadata["added"] === true ? " added" : ""}`).sort();
  }
}

async function history(files: Files, body: (history: History) => Promise<void>): Promise<void> {
  const made = new History(files);
  try {
    await body(made);
  } finally {
    rmSync(made.root, { recursive: true, force: true });
  }
}

const changed = (...files: string[]): string[] => files.map((file) => `append_only_changed ${file}`).sort();

test("a file of a pattern is one member: new ones come, and an old one is not edited, removed or renamed", async () => {
  await history({ "sql/[n=0]_[name].sql.mjs": GROWS, "sql/1_a.sql": "1", "sql/2_b.sql": "2" }, async (repo) => {
    repo.write({ "sql/3_c.sql": "3" });
    assert.deepEqual(await repo.found(), []);
    repo.write({ "sql/1_a.sql": "edited", "sql/2_b.sql": null, "sql/4_b.sql": "2" });
    assert.deepEqual(await repo.found(), changed("sql/1_a.sql", "sql/2_b.sql"));
    // What this branch added stays its own to edit, committed or not.
    repo.git("checkout", "-q", ".");
    repo.commit();
    repo.write({ "sql/3_c.sql": "edited", "sql/4_b.sql": null });
    assert.deepEqual(await repo.found(), []);
  });
});

test("a directory of a pattern is one member, with everything beneath it", async () => {
  await history({
    "releases/[name]/ESPALIER.mjs": GROWS, "releases/[name]/notes.md.mjs": "", "releases/[name]/assets/[file].png.mjs": "",
    "releases/v1/notes.md": "1", "releases/v1/assets/a.png": "",
  }, async (repo) => {
    repo.write({ "releases/v2/notes.md": "2", "releases/v2/assets/b.png": "" });
    assert.deepEqual(await repo.found(), []);
    repo.write({ "releases/v1/assets/b.png": "", "releases/v1/assets/a.png": null, "releases/v1/notes.md": "one" });
    assert.deepEqual(await repo.found(), changed("releases/v1/assets/a.png", "releases/v1/assets/b.png added", "releases/v1/notes.md"));
  });
});

test("a group of a grouping is one member in each directory", async () => {
  const rule = `export const groups = { step: { by: ["n"], appendOnly: true } };\n`;
  await history({ "[app]/[n=0]_[name].sql.mjs": rule, "one/1_a.sql": "", "two/2_a.sql": "" }, async (repo) => {
    // The same number in another directory is another group.
    repo.write({ "one/2_a.sql": "", "two/1_a.sql": "", "two/1_b.sql": "" });
    assert.deepEqual(await repo.found(), []);
    repo.write({ "one/1_b.sql": "", "two/2_a.sql": "edited" });
    assert.deepEqual(await repo.found(), changed("one/1_b.sql added", "two/2_a.sql"));
  });
});

test("beneath a recursive contract each file is a member", async () => {
  await history({ "app/[segment]+/[name].log.mjs": GROWS, "app/x/a.log": "", "app/x/y/a.log": "" }, async (repo) => {
    repo.write({ "app/x/b.log": "", "app/x/y/z/a.log": "" });
    assert.deepEqual(await repo.found(), []);
    repo.write({ "app/x/y/a.log": "edited" });
    assert.deepEqual(await repo.found(), changed("app/x/y/a.log"));
  });
});

test("old is what the branch left main with, not what main has gained since", async () => {
  await history({ "sql/[name].sql.mjs": GROWS, "sql/a.sql": "a" }, async (repo) => {
    repo.git("checkout", "-q", "main");
    repo.write({ "sql/later.sql": "main's" });
    repo.commit();
    repo.git("checkout", "-q", "work");
    // Behind main, this branch deletes nothing.
    assert.deepEqual(await repo.found(), []);
    repo.write({ "sql/later.sql": "ours" });
    assert.deepEqual(await repo.found(), []);
    // Once main is merged in, what it had is old.
    repo.write({ "sql/later.sql": null });
    repo.git("merge", "-q", "--no-edit", "main");
    assert.deepEqual(await repo.found(), []);
    repo.write({ "sql/later.sql": "ours" });
    assert.deepEqual(await repo.found(), changed("sql/later.sql"));
  });
});

test("the rules are main's: dropping the statement does not free the old members, and adding it holds from the merge", async () => {
  await history({ "sql/[name].sql.mjs": GROWS, "sql/a.sql": "a" }, async (repo) => {
    repo.write({ "sql/[name].sql.mjs": "", "sql/a.sql": "edited" });
    assert.deepEqual(await repo.found(), changed("sql/a.sql"));
    repo.write({ "espalier.config.yaml": config(null) });
    assert.deepEqual(await repo.found(), ["append_only_changed sql/a.sql", "locked_config_changed espalier.config.yaml"].sort());
  });
  await history({ "sql/[name].sql.mjs": "", "sql/a.sql": "a" }, async (repo) => {
    repo.write({ "sql/[name].sql.mjs": GROWS, "sql/a.sql": "edited" });
    assert.deepEqual(await repo.found(), []);
  });
});

test("a branch's own member stays free, whatever `lint.bases` returns", async () => {
  const bases = "export default ({ base }) => [base, 'release'];\n";
  await history({ "espalier.config.yaml": config("main", "  bases: ./bases.js\n"), ".espalierignore": ".git\nbases.js\n", "bases.js": bases, "package.json": '{ "type": "module" }', "package.json.mjs": "", "sql/[name].sql.mjs": GROWS, "sql/a.sql": "a" }, async (repo) => {
    // Added on this branch and released from it, but not yet on main.
    repo.write({ "sql/b.sql": "b" });
    repo.commit();
    repo.git("tag", "release");
    repo.write({ "sql/b.sql": "edited" });
    assert.deepEqual(await repo.found(), []);
    repo.write({ "sql/a.sql": "edited" });
    assert.deepEqual(await repo.found(), changed("sql/a.sql"));
  });
});

test("an old member is reported for what changed since the revision `--base` names", async () => {
  // Each approved change is committed; the hook asks about HEAD, and CI about main.
  const files: Files = {
    "sql/[name].sql.mjs": GROWS, "sql/a.sql": "a", "sql/b.sql": "b", "sql/c.sql": "c",
    "rel/[v]/ESPALIER.mjs": GROWS, "rel/[v]/[name].md.mjs": "", "rel/one/a.md": "",
    "step/[n=0]_[name].sql.mjs": `export const groups = { step: { by: ["n"], appendOnly: true } };\n`, "step/1_a.sql": "",
  };
  await history(files, async (repo) => {
    repo.write({ "sql/a.sql": "edited", "sql/b.sql": null, "sql/c.sql": null, "sql/d.sql": "c", "rel/one/b.md": "", "step/1_b.sql": "" });
    const approved = changed("sql/a.sql", "sql/b.sql", "sql/c.sql", "rel/one/b.md added", "step/1_b.sql added");
    assert.deepEqual(await repo.found(), approved);
    repo.commit();
    assert.deepEqual(await repo.found(), []);
    assert.deepEqual(await repo.found("main"), approved);
    // The next edit is a new one, and what it leaves alone is not.
    repo.write({ "sql/a.sql": "again", "sql/b.sql": "back, and different", "rel/one/b.md": "again", "rel/one/c.md": "" });
    assert.deepEqual(await repo.found(), changed("sql/a.sql", "sql/b.sql", "rel/one/b.md added", "rel/one/c.md added"));
    // Undone, each is as main has it, whichever revision is asked.
    repo.write({ "sql/a.sql": "a", "sql/b.sql": "b", "sql/c.sql": "c", "rel/one/b.md": null, "rel/one/c.md": null, "step/1_b.sql": null });
    assert.deepEqual(await repo.found(), []);
    assert.deepEqual(await repo.found("main"), []);
  });
});

test("what main gained or changed after the branch left it is not the branch's change", async () => {
  await history({ "sql/[name].sql.mjs": GROWS, "sql/a.sql": "a", "sql/b.sql": "b", "sql/c.sql": "c", "rel/[v]/ESPALIER.mjs": GROWS, "rel/[v]/[name].md.mjs": "", "rel/one/a.md": "" }, async (repo) => {
    repo.git("checkout", "-q", "main");
    repo.write({ "sql/a.sql": "approved", "sql/b.sql": null, "sql/later.sql": "", "rel/one/b.md": "" });
    repo.commit();
    repo.git("checkout", "-q", "work");
    assert.deepEqual(await repo.found("main"), []);
    repo.write({ "sql/c.sql": "edited" });
    assert.deepEqual(await repo.found("main"), changed("sql/c.sql"));
    repo.write({ "sql/a.sql": "ours" });
    assert.deepEqual(await repo.found("main"), changed("sql/a.sql", "sql/c.sql"));
  });
});

test("a revision from before the branch left main still holds what was merged since", async () => {
  await history({ "sql/[name].sql.mjs": GROWS, "sql/a.sql": "a" }, async (repo) => {
    repo.git("checkout", "-q", "main");
    repo.git("branch", "release");
    repo.write({ "sql/a.sql": "approved", "sql/b.sql": "b" });
    repo.commit();
    repo.git("checkout", "-qB", "work");
    // What main approved since the release is nobody's change here.
    assert.deepEqual(await repo.found("release"), []);
    // Put back as the release had it, a merged member still changed.
    repo.write({ "sql/a.sql": "a", "sql/b.sql": null });
    const undone = changed("sql/a.sql", "sql/b.sql");
    assert.deepEqual(await repo.found("release"), undone);
    // The same against a release branch that went on by itself.
    repo.commit();
    repo.git("checkout", "-q", "release");
    repo.write({ "other.md.mjs": "", "other.md": "" });
    repo.commit();
    repo.git("checkout", "-q", "work");
    assert.deepEqual(await repo.found("release"), undone);
    assert.deepEqual(await repo.found(), []);
  });
});

test("an edit committed before main is merged in stays approved for an earlier revision of the branch", async () => {
  await history({ "sql/[name].sql.mjs": GROWS, "sql/a.sql": "a" }, async (repo) => {
    repo.write({ "sql/a.sql": "edited" });
    repo.commit();
    repo.git("tag", "guard");
    repo.git("checkout", "-q", "main");
    repo.write({ "sql/b.sql": "b" });
    repo.commit();
    repo.git("checkout", "-q", "work");
    repo.git("merge", "-q", "--no-edit", "main");
    assert.deepEqual(await repo.found("guard"), []);
    repo.write({ "sql/b.sql": "edited" });
    assert.deepEqual(await repo.found("guard"), changed("sql/b.sql"));
  });
});

test("several revisions report a change once, against the first that shows it", async () => {
  const bases = "export default ({ base }) => [base, 'main'];\n";
  await history({ "espalier.config.yaml": config("main", "  bases: ./bases.js\n"), ".espalierignore": ".git\nbases.js\n", "bases.js": bases, "package.json": '{ "type": "module" }', "package.json.mjs": "", "sql/[name].sql.mjs": GROWS, "sql/a.sql": "a", "sql/b.sql": "b" }, async (repo) => {
    repo.write({ "sql/a.sql": "approved" });
    repo.commit();
    repo.write({ "sql/b.sql": "edited" });
    const issues = (await check({ cwd: repo.root, jobs: 1, base: "HEAD" })).filter(({ code }) => code === "append_only_changed");
    assert.deepEqual(issues.map(({ path: at, metadata }) => [at, metadata["base"]]).sort(), [["sql/a.sql", "main"], ["sql/b.sql", "HEAD"]]);
  });
});

test("without a main branch to compare with, the run stops and says what to do", async () => {
  const stops = (repo: History, message: RegExp, base = "HEAD"): Promise<void> => assert.rejects(repo.found(base), (error: Error & { code: string }) => {
    assert.equal(error.code, "main_unavailable", error.message);
    assert.match(error.message, message);
    return true;
  });
  const files: Files = { "sql/[name].sql.mjs": GROWS, "sql/a.sql": "a" };
  await history({ ...files, "espalier.config.yaml": config(null) }, (repo) => stops(repo, /`main: origin\/main` under `lint`/));
  await history({ ...files, "espalier.config.yaml": config("origin/main") }, (repo) => stops(repo, /origin\/main.*fetch-depth: 0.*not pushed yet, push that branch first, or name a local one/));
  await history(files, async (repo) => {
    repo.git("checkout", "-q", "--orphan", "alone");
    repo.write({ "sql/b.sql": "b" });
    repo.commit();
    await stops(repo, /fetch-depth: 0/);
  });
  // A checkout in CI has the remote branch alone, and is told its name.
  await history(files, async (repo) => {
    repo.git("update-ref", "refs/remotes/origin/main", "main");
    repo.git("branch", "-qD", "main");
    await stops(repo, /^(?!.*fetch-depth).*while origin\/main is.*Write `main: origin\/main` under `lint`$/);
  });
  // With no collection nothing needs it, and plain lint never does.
  await history({ "sql/[name].sql.mjs": "", "sql/a.sql": "a", "espalier.config.yaml": config(null) }, async (repo) => assert.deepEqual(await repo.found(), []));
  await history({ ...files, "espalier.config.yaml": config(null) }, async (repo) => assert.deepEqual(await check({ cwd: repo.root, jobs: 1 }), []));
});

test("a shallow clone is told to fetch the history", async () => {
  await history({ "sql/[name].sql.mjs": GROWS, "sql/a.sql": "a" }, async (repo) => {
    repo.write({ "sql/b.sql": "b" });
    repo.commit();
    repo.git("checkout", "-q", "main");
    repo.write({ "sql/c.sql": "c" });
    repo.commit();
    const clone = `${repo.root}-shallow`;
    try {
      repo.git("clone", "-q", "--depth", "1", "--no-single-branch", "--branch", "work", `file://${repo.root}`, clone);
      spawnSync("git", ["-C", clone, "branch", "-q", "main", "origin/main"]);
      await assert.rejects(check({ cwd: clone, jobs: 1, base: "HEAD" }), { code: "main_unavailable", message: /fetch-depth: 0/ });
    } finally {
      rmSync(clone, { recursive: true, force: true });
    }
  });
});

test("the documents and explain tell whoever writes code what may be added", async () => {
  await history({
    "sql/[n=00].sql.mjs": GROWS, "rel/[v]/ESPALIER.mjs": GROWS, "rel/[v]/[name].md.mjs": "", "rel/one/ESPALIER.mjs": 'export const description = "x";\n', "rel/one/a.md": "",
    "steps/[n=0]_[name].sql.mjs": 'export const groups = { step: { by: ["n"], appendOnly: true } };\n', "steps/1_a.sql": "",
  }, async (repo) => {
    const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
    const run = (...args: string[]): string => {
      const result = spawnSync(process.execPath, [cli, ...args], { cwd: repo.root, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    };
    run("build");
    const read = (file: string): string => readFileSync(path.join(repo.root, file), "utf8");
    assert.match(read("AGENTS.MD"), /A collection marked append-only grows/);
    assert.match(read("sql/AGENTS.MD"), /\[n=00\]\.sql 0\+ +\(append-only\)/);
    assert.match(read("sql/AGENTS.MD"), /An `\(append-only\)` pattern grows: add a new match; do not edit, rename or delete one/);
    assert.match(read("rel/AGENTS.MD"), /\[v\]\/ 0\+ +\(append-only\)/);
    assert.match(read("steps/AGENTS.MD"), /### Together, by `n`\n\nAppend-only: add a new group/);
    assert.match(read("rel/one/AGENTS.MD"), /`rel\/one\/` is held by an append-only collection/);
    assert.doesNotMatch(read("steps/AGENTS.MD"), /is held by/);
    assert.match(run("explain", "sql/01.sql"), /Append-only {2}sql\/\[n=00\]\.sql\.mjs: once on the main branch, this file does not change; add a new one/);
    assert.match(run("explain", "steps/1_b.sql"), /Append-only .*this group takes no change and no new file; add a new group/);
    assert.deepEqual((JSON.parse(run("explain", "rel/one/", "--format", "jsonl")) as { appendOnly: unknown }).appendOnly, [{ unit: "directory", by: "rel/[v]/ESPALIER.mjs" }]);
  });
  await history({ "a.ts.mjs": "", "a.ts": "" }, (repo) => {
    assert.equal(spawnSync(process.execPath, [fileURLToPath(new URL("../src/cli.js", import.meta.url)), "build"], { cwd: repo.root }).status, 0);
    assert.doesNotMatch(readFileSync(path.join(repo.root, "AGENTS.MD"), "utf8"), /append-only/i);
    return Promise.resolve();
  });
});

test("changing `lint.main` asks for approval, and naming it first does not", async () => {
  await history({ "sql/[name].sql.mjs": GROWS, "sql/a.sql": "a" }, async (repo) => {
    repo.write({ "espalier.config.yaml": config("HEAD") });
    assert.deepEqual(await repo.found(), ["locked_config_changed espalier.config.yaml"]);
  });
  await history({ "espalier.config.yaml": config(null), "sql/[name].sql.mjs": GROWS, "sql/a.sql": "a" }, async (repo) => {
    repo.write({ "espalier.config.yaml": config() });
    assert.deepEqual(await repo.found(), []);
  });
});

test("a project keeps the collections of its base, and names its own main branch", async () => {
  const base: Files = {
    "base/espalier.config.yaml": config("nowhere"), "base/espalier/sql/[name].sql.mjs": GROWS, "sql/a.sql": "a",
    ".espalierignore": ".git\nbase\n",
  };
  const write = (repo: History): void => {
    // `write` puts modules in the project's own espalier, so the base's goes in by hand.
    mkdirSync(path.join(repo.root, "base/espalier/sql"), { recursive: true });
    writeFileSync(path.join(repo.root, "base/espalier/sql/[name].sql.mjs"), GROWS);
    rmSync(path.join(repo.root, "espalier"), { recursive: true });
  };
  for (const [main, expected] of [["main", changed("sql/a.sql")], [null, null]] as const) {
    await history({ ...base, "espalier.config.yaml": config(main, "extends: ./base\n") }, async (repo) => {
      repo.git("checkout", "-q", "main");
      write(repo);
      repo.commit();
      repo.git("checkout", "-qB", "work");
      repo.write({ "sql/a.sql": "edited", "sql/b.sql": "b" });
      if (expected === null) await assert.rejects(repo.found(), { code: "main_unavailable" });
      else assert.deepEqual(await repo.found(), expected);
    });
  }
});
