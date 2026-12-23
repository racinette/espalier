// Multi-layer lint execution, physical worker paths, and addon composition. docs/CONFIG.MD
// "`extends`".

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { check, OperationalError, runAggregate, runGroup, runRule } from "../src/api.js";

function withTemp(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "espalier-layers-lint-"));
  return body(dir).finally(() => rmSync(dir, { recursive: true, force: true }));
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
}

test("base and local lint both execute on refined rules and constraints, with package-local imports and ctx.read", async () => {
  await withTemp(async (dir) => {
    const appDir = path.join(dir, "app");
    writeFiles(dir, {
      "app/.espalierignore": "node_modules/\n",
      "app/node_modules/@scope/fw/package.json": JSON.stringify({
        name: "@scope/fw",
        type: "module",
        exports: { "./espalier": "./espalier.config.yaml" },
      }),
      "app/node_modules/@scope/fw/espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\n",
      "app/node_modules/@scope/fw/helpers/check-word.mjs": `export function hasWord(text, word) { return text.includes(word); }\n`,
      "app/node_modules/@scope/fw/espalier/architecture.json.mjs": `export const description = "architecture config";\n`,
      "app/node_modules/@scope/fw/espalier/src/main.ts.mjs": [
        `import { hasWord } from "../../helpers/check-word.mjs";`,
        `export const guidance = "Base main guidance.";`,
        `export async function lint({ read, emit }) {`,
        `  const cfg = JSON.parse(await read("architecture.json"));`,
        `  const body = await read();`,
        `  if (hasWord(body, cfg.banned)) emit({ code: "base_banned", message: "found banned word from architecture.json" });`,
        `}`,
      ].join("\n") + "\n",
      "app/node_modules/@scope/fw/espalier/src/[...path]/no-eval.ts.mjs": [
        `export const guidance = "No eval.";`,
        `export async function lint({ read, emit }) {`,
        `  if ((await read()).includes("eval(")) emit({ code: "base_no_eval", message: "no eval" });`,
        `}`,
      ].join("\n") + "\n",
      "app/espalier.config.yaml": `name: app\nextends: "@scope/fw/espalier"\n`,
      "app/espalier/src/main.ts.mjs": [
        `export const guidance = "Local main guidance.";`,
        `export async function lint({ read, emit }) {`,
        `  if ((await read()).includes("LOCAL_BAD")) emit({ code: "local_bad", message: "local violation" });`,
        `}`,
      ].join("\n") + "\n",
      "app/espalier/src/[...path]/no-eval.ts.mjs": [
        `export const guidance = "Also no Function.";`,
        `export async function lint({ read, emit }) {`,
        `  if ((await read()).includes("new Function")) emit({ code: "local_no_fn", message: "no Function" });`,
        `}`,
      ].join("\n") + "\n",
      "app/architecture.json": JSON.stringify({ banned: "FORBIDDEN" }),
      "app/src/main.ts": "FORBIDDEN;\nLOCAL_BAD;\neval('1');\nnew Function('1');\n",
    });

    const issues = await check({ cwd: appDir, jobs: 1 });
    const codes = issues.map((i) => i.code).sort();
    assert.deepEqual(codes, ["base_banned", "base_no_eval", "local_bad", "local_no_fn"]);
    const mainIssue = issues.find((i) => i.code === "base_banned")!;
    assert.equal(mainIssue.guidance, "Base main guidance.\n\nLocal main guidance.");
  });
});

test("multi-layer addons compose in order and dispose in reverse order", async () => {
  await withTemp(async (dir) => {
    const logFile = path.join(dir, "dispose.log");
    writeFiles(dir, {
      "base/espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\naddons: ./base-addon.mjs\n",
      "base/base-addon.mjs": [
        `import { appendFileSync } from "node:fs";`,
        `export async function prepare({ files }) { return { count: (await files("**/*.ts")).length }; }`,
        `export function setup(prepared) {`,
        `  return {`,
        `    baseInfo: prepared.count,`,
        `    [Symbol.dispose]() { appendFileSync(${JSON.stringify(logFile)}, "base\\n"); },`,
        `  };`,
        `}`,
      ].join("\n") + "\n",
      "base/espalier/a.ts.mjs": [
        `export async function lint({ addons, emit }) {`,
        `  emit({ code: "seen", message: \`\${addons.baseInfo}:\${addons.localTag}\`, severity: "info" });`,
        `}`,
      ].join("\n") + "\n",
      "app/.espalierignore": "local-addon.mjs\n",
      "app/espalier.config.yaml": "name: app\nextends: ../base\naddons: ./local-addon.mjs\n",
      "app/local-addon.mjs": [
        `import { appendFileSync } from "node:fs";`,
        `export function prepare() { return { tag: "from-local" }; }`,
        `export function setup(prepared) {`,
        `  return {`,
        `    localTag: prepared.tag,`,
        `    async [Symbol.asyncDispose]() { appendFileSync(${JSON.stringify(logFile)}, "local\\n"); },`,
        `  };`,
        `}`,
      ].join("\n") + "\n",
      "app/a.ts": "export const x = 1;\n",
    });

    const issues = await check({ cwd: path.join(dir, "app"), jobs: 1 });
    assert.equal(issues.length, 1);
    assert.equal(issues[0]!.message, "1:from-local");
    assert.equal(readFileSync(logFile, "utf8"), "local\nbase\n");
  });
});

test("duplicate addon keys across layers fail with addons_key_conflict and dispose initialized base addons", async () => {
  await withTemp(async (dir) => {
    const logFile = path.join(dir, "dispose-conflict.log");
    writeFiles(dir, {
      "base/espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\naddons: ./base-addon.mjs\n",
      "base/base-addon.mjs": [
        `import { appendFileSync } from "node:fs";`,
        `export function setup() {`,
        `  return {`,
        `    compiler: "base",`,
        `    [Symbol.dispose]() { appendFileSync(${JSON.stringify(logFile)}, "base-disposed\\n"); },`,
        `  };`,
        `}`,
      ].join("\n") + "\n",
      "base/espalier/a.ts.mjs": "export function lint() {}\n",
      "app/.espalierignore": "local-addon.mjs\n",
      "app/espalier.config.yaml": "name: app\nextends: ../base\naddons: ./local-addon.mjs\n",
      "app/local-addon.mjs": `export function setup() { return { compiler: "hijack" }; }\n`,
      "app/a.ts": "",
    });

    await assert.rejects(
      () => check({ cwd: path.join(dir, "app"), jobs: 1 }),
      (err: unknown) => {
        assert.ok(err instanceof OperationalError);
        assert.equal(err.code, "addons_key_conflict");
        return true;
      },
    );
    assert.equal(readFileSync(logFile, "utf8"), "base-disposed\n");
  });
});

test("empty or absent local espalier root lints cleanly against base tree", async () => {
  await withTemp(async (dir) => {
    writeFiles(dir, {
      "base/espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\n",
      "base/espalier/src/index.ts.mjs": "export const description = 'entry';\n",
      "app/espalier.config.yaml": "name: app\nextends: ../base\n",
      "app/src/index.ts": "export const ok = true;\n",
    });

    const issues = await check({ cwd: path.join(dir, "app"), jobs: 1 });
    assert.deepEqual(issues, []);
  });
});

test("prepare and rule contexts expose consumer project root even when invoked from a subdirectory", async () => {
  await withTemp(async (dir) => {
    const appDir = path.join(dir, "app");
    writeFiles(dir, {
      "app/.espalierignore": "node_modules/\n",
      "app/node_modules/@scope/fw/package.json": JSON.stringify({
        name: "@scope/fw",
        type: "module",
        exports: { "./espalier": "./espalier.config.yaml" },
      }),
      "app/node_modules/@scope/fw/espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\naddons: ./addon.mjs\n",
      "app/node_modules/@scope/fw/addon.mjs": [
        `export function prepare({ root }) { return { root }; }`,
        `export function setup(prepared) { return { preparedRoot: prepared.root }; }`,
      ].join("\n") + "\n",
      "app/node_modules/@scope/fw/espalier/src/app/main.ts.mjs": [
        `export function lint({ root, addons, emit }) {`,
        `  emit({ code: "roots", message: \`\${addons.preparedRoot}===\${root}\`, severity: "info" });`,
        `}`,
      ].join("\n") + "\n",
      "app/node_modules/@scope/fw/espalier/src/[...path]/agg.ts.mjs": [
        `export const aggregate = true;`,
        `export function lint({ root, emit }) {`,
        `  emit({ code: "agg_root", message: root, severity: "info" });`,
        `}`,
      ].join("\n") + "\n",
      "app/espalier.config.yaml": `name: app\nextends: "@scope/fw/espalier"\n`,
      "app/src/app/main.ts": "export const x = 1;\n",
    });

    // Invoke from a nested subdirectory (src/app) so process.cwd() != consumer root
    const issues = await check({ cwd: path.join(appDir, "src/app"), jobs: 1 });
    const byCode = new Map(issues.map((i) => [i.code, i.message]));
    assert.equal(byCode.get("roots"), `${appDir}===${appDir}`);
    assert.equal(byCode.get("agg_root"), appDir);

    // runRule / runAggregate / runGroup forward explicit root
    const rIssues = await runRule(
      { lint: ({ root, emit }: any) => emit({ code: "r", message: root, severity: "info" }) },
      { root: "/virtual/project", path: "a.ts" },
    );
    assert.equal(rIssues[0]!.message, "/virtual/project");

    const aIssues = await runAggregate(
      { aggregate: true, lint: ({ root, emit }: any) => emit({ code: "a", message: root, severity: "info" }) },
      { root: "/virtual/project", matches: [] },
    );
    assert.equal(aIssues[0]!.message, "/virtual/project");

    const gIssues = await runGroup(
      { groups: { g: { by: ["x"], lint: ({ root, emit }: any) => emit({ code: "g", message: root, severity: "info" }) } } },
      { root: "/virtual/project", group: "g", matches: [] },
    );
    assert.equal(gIssues[0]!.message, "/virtual/project");
  });
});
