// Recording an error as debt. docs/cli/lint/README.MD "Recording debt" and
// docs/APPROVAL.MD "Debt". The fixture debt-markers pins a whole run; what is
// here needs a history, a scoped run, a beforeRelease or the API.
//
// Every marker is assembled from `DEBT`, so the file carries none itself.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, runRule } from "../src/api.js";

const DEBT = "espalier-debt";
const cli = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), "dist", "src", "cli.js");

const RULE = `export const description = "a module";
export async function lint({ read, emit }) {
  const text = await read();
  for (const [index, line] of text.split("\\n").entries()) {
    for (const [, code] of line.matchAll(/BAD\\((\\w+)\\)/g)) emit({ code, message: "bad", line: index + 1 });
  }
  if (text.includes("WHOLE")) emit({ code: "whole", message: "bad" });
}
`;

interface Repo {
  root: string;
  put(name: string, contents: string): void;
  /** `code line` of what `--base HEAD` says was added. */
  added(paths?: string[]): Promise<string[]>;
}

async function repository(files: Record<string, string>, body: (repo: Repo) => Promise<void>, rule = RULE): Promise<void> {
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-debt-"));
  const put = (name: string, contents: string): void => {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), contents);
  };
  const git = (...args: string[]): void => {
    const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  };
  try {
    put("espalier.config.yaml", "root: espalier\nignoreFiles: []\nskip: []\n");
    put(".espalierignore", ".git\n");
    put("espalier/[name].ts.mjs", rule);
    for (const [name, contents] of Object.entries(files)) put(name, contents);
    git("init", "-q");
    git("add", "-A");
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base");
    await body({
      root, put,
      added: async (paths = []) => (await check({ cwd: root, jobs: 1, base: "HEAD", paths }))
        .filter(({ code }) => code === "debt_added").map(({ path: file, line, metadata }) => `${file}:${line} ${String(metadata["code"])}`).sort(),
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("debt keeps its severity and carries its reason, and does not fail the run", async () => {
  await repository({ "a.ts": `BAD(old) // ${DEBT}: old (known)\n` }, async ({ root, put }) => {
    const [issue, ...others] = await check({ cwd: root, jobs: 1 });
    assert.deepEqual([issue!.severity, issue!.debt, others.length], ["error", { reason: "known", line: 1 }, 0]);
    const lint = (...args: string[]) => spawnSync(process.execPath, [cli, "lint", ...args], { cwd: root, encoding: "utf8" });
    const human = lint();
    assert.equal(human.status, 0, human.stdout);
    assert.match(human.stdout, /\n1 debt\n$/);
    put("a.ts", `// ${DEBT}: old (known)\n`);
    assert.equal(lint().status, 1);
    // A scoped run cannot say that the debt was paid.
    assert.equal(lint("a.ts").status, 0);
  });
});

test("--base reports debt that is new to the file, whatever moves within it", async () => {
  await repository({ "a.ts": `BAD(old) // ${DEBT}: old (known)\nBAD(old) // ${DEBT}: old (known too)\n` }, async ({ put, added }) => {
    assert.deepEqual(await added(), []);
    put("a.ts", `\n\n// ${DEBT}-next-line: old (reworded)\nBAD(old)\nBAD(old) // ${DEBT}: old (known too)\n`);
    assert.deepEqual(await added(), []);
    put("a.ts", `BAD(old) // ${DEBT}: old (one more)\nBAD(old) // ${DEBT}: old (known)\nBAD(old) // ${DEBT}: old (known too)\n`);
    assert.deepEqual(await added(), ["a.ts:1 old"]);
    put("a.ts", `BAD(other) // ${DEBT}: other (another code)\n`);
    assert.deepEqual(await added(), ["a.ts:1 other"]);
    put("a.ts", "");
    assert.deepEqual(await added(), []);
  });
});

test("--base tells a file marker from a line's, and reports debt in a file at a new path", async () => {
  await repository({ "a.ts": `BAD(whole) // ${DEBT}: whole (one line)\n`, "b.ts": `BAD(old) // ${DEBT}: old (known)\n`, "c.ts": "" }, async ({ root, put, added }) => {
    put("a.ts", `WHOLE\n// ${DEBT}-file: whole (the file)\n`);
    assert.deepEqual(await added(), ["a.ts:2 whole"]);
    renameSync(path.join(root, "b.ts"), path.join(root, "moved.ts"));
    assert.deepEqual(await added(), ["a.ts:2 whole", "moved.ts:1 old"]);
    assert.deepEqual(await added(["moved.ts"]), ["moved.ts:1 old"]);
  });
});

test("added debt is a person's to approve, fails the run, and no marker covers it", async () => {
  await repository({ "a.ts": "" }, async ({ root, put }) => {
    put("a.ts", `BAD(old) // ${DEBT}: old, debt_added (hush)\n`);
    const issues = await check({ cwd: root, jobs: 1, base: "HEAD" });
    const added = issues.find(({ code }) => code === "debt_added")!;
    assert.deepEqual([added.severity, added.approvable, added.debt, added.metadata], ["error", true, undefined, { code: "old", reason: "hush", base: "HEAD" }]);
    assert.ok(issues.some(({ code, metadata }) => code === "unused_debt" && metadata["code"] === "debt_added"));
    assert.equal(spawnSync(process.execPath, [cli, "lint", "--base", "HEAD"], { cwd: root }).status, 1);
  });
});

test("a finding of a beforeRelease cannot be debt", async () => {
  const rule = `export const description = "x"; export function beforeRelease({ emit }) { emit({ code: "broke", message: "m", line: 1 }); }\n`;
  await repository({ "a.ts": "" }, async ({ root, put }) => {
    assert.equal(spawnSync("git", ["-C", root, "tag", "v1.0.0"]).status, 0);
    put("espalier.config.yaml", "root: espalier\nignoreFiles: []\nskip: []\nlint:\n  released: v*\n");
    put("a.ts", `// ${DEBT}: broke (no)\n`);
    const issues = await check({ cwd: root, jobs: 1, base: "HEAD" });
    assert.equal(issues.find(({ code }) => code === "broke")?.debt, undefined);
    assert.equal(issues.find(({ code }) => code === "forbidden_debt")?.metadata["aimedAt"], "approvable");
  }, rule);
});

test("a rule's error says when it cannot be debt", async () => {
  const emitting = (extra: object) => ({ lint: ({ emit }: { emit: (issue: object) => void }) => emit({ code: "c", message: "m", ...extra }) });
  const [refused] = await runRule(emitting({ ignorable: false }) as never, { path: "a.ts" });
  const [open] = await runRule(emitting({}) as never, { path: "a.ts" });
  assert.deepEqual([refused!.ignorable, "ignorable" in open!], [false, false]);
});
