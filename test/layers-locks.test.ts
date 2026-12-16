// Checking layered rule trees against a base git revision. design/LAYERS.MD.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { check } from "../src/api.js";

function withTemp(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "espalier-layers-locks-"));
  return body(dir).finally(() => rmSync(dir, { recursive: true, force: true }));
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
}

function git(cwd: string, args: string[]): void {
  const res = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
}

function initRepo(dir: string): void {
  git(dir, ["init", "-b", "main"]);
  git(dir, ["add", "."]);
  git(dir, ["commit", "-m", "initial"]);
}

function baseFrameworkPackage(appDir: string): void {
  writeFiles(appDir, {
    ".gitignore": ".git/\nnode_modules/\n",
    "node_modules/@scope/fw/package.json": JSON.stringify({
      name: "@scope/fw",
      type: "module",
      exports: { "./espalier": "./espalier.config.yaml" },
    }),
    "node_modules/@scope/fw/espalier.config.yaml": "root: espalier\nignoreFiles:\n  - .gitignore\nskip: []\n",
    "node_modules/@scope/fw/espalier/ESPALIER.mjs": `export const locked = true;\nexport const guidance = "Locked base.";\n`,
    "node_modules/@scope/fw/espalier/src/app/main.ts.mjs": `export const description = "entry";\n`,
    "node_modules/@scope/fw/espalier/src/features/ESPALIER.mjs": `export const locked = false;\n`,
    "node_modules/@scope/fw/espalier/src/features/[feature]/ESPALIER.mjs": `export const locked = true;\nexport const abstract = true;\n`,
    "node_modules/@scope/fw/espalier/src/features/[feature]/index.ts.mjs": `export const description = "feature entry";\n`,
  });
}

test("deleting extends in espalier.config.yaml is flagged as locked_config_changed", async () => {
  await withTemp(async (dir) => {
    baseFrameworkPackage(dir);
    writeFiles(dir, {
      "espalier.config.yaml": `name: app\nextends: "@scope/fw/espalier"\n`,
      "src/app/main.ts": "",
    });
    initRepo(dir);

    // Replace config dropping extends (and adding a permissive local espalier)
    writeFiles(dir, {
      "espalier.config.yaml": "name: app\nroot: espalier\nignoreFiles:\n  - .gitignore\nskip: []\n",
      "espalier/src/app/main.ts.mjs": "export const description = 'unrestricted';\n",
    });

    const issues = await check({ cwd: dir, base: "HEAD", jobs: 1 });
    assert.ok(
      issues.some((i) => i.code === "locked_config_changed" && i.path === "espalier.config.yaml"),
      `expected locked_config_changed, got ${JSON.stringify(issues.map((i) => ({ path: i.path, code: i.code })))}`,
    );
  });
});

test("first PR adding a local overlay on a locked base path or directory triggers a lock violation", async () => {
  await withTemp(async (dir) => {
    baseFrameworkPackage(dir);
    writeFiles(dir, {
      "espalier.config.yaml": `name: app\nextends: "@scope/fw/espalier"\n`,
      "src/app/main.ts": "",
    });
    initRepo(dir);

    // 1. Add brand-new local overlay at existing locked base path ESPALIER.mjs & src/app/main.ts.mjs
    writeFiles(dir, {
      "espalier/ESPALIER.mjs": `export const guidance = "Sneaky root guidance.";\n`,
      "espalier/src/app/main.ts.mjs": `export const guidance = "Sneaky rule guidance.";\n`,
      "espalier/src/app/ESPALIER.mjs": `export const guidance = "New dir module in locked base dir.";\n`,
    });

    const issues = await check({ cwd: dir, base: "HEAD", jobs: 1 });
    const byPath = new Map(issues.map((i) => [i.path, i.code]));
    assert.equal(byPath.get("espalier/ESPALIER.mjs"), "locked_module_changed");
    assert.equal(byPath.get("espalier/src/app/main.ts.mjs"), "locked_module_changed");
    assert.equal(byPath.get("espalier/src/app/ESPALIER.mjs"), "locked_directory_changed");

    // 2. Once committed (human approved), editing or removing the local overlay is caught
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "approve local overlays"]);

    const clean = await check({ cwd: dir, base: "HEAD", jobs: 1 });
    assert.deepEqual(clean, []);

    writeFileSync(path.join(dir, "espalier/ESPALIER.mjs"), `export const guidance = "Edited.";\n`);
    rmSync(path.join(dir, "espalier/src/app/main.ts.mjs"));

    const afterEdit = await check({ cwd: dir, base: "HEAD", jobs: 1 });
    const editByPath = new Map(afterEdit.map((i) => [i.path, i.code]));
    assert.equal(editByPath.get("espalier/ESPALIER.mjs"), "locked_module_changed");
    assert.equal(editByPath.get("espalier/src/app/main.ts.mjs"), "locked_module_changed");
  });
});

test("adding a local instanceOf declaration in a reopened base directory passes lint --base", async () => {
  await withTemp(async (dir) => {
    baseFrameworkPackage(dir);
    writeFiles(dir, {
      "espalier.config.yaml": `name: app\nextends: "@scope/fw/espalier"\n`,
      "src/app/main.ts": "",
    });
    initRepo(dir);

    writeFiles(dir, {
      "espalier/src/features/Billing/ESPALIER.mjs": `export const instanceOf = "../[feature]";\nexport const description = "billing";\n`,
      "src/features/Billing/index.ts": "export const ok = true;\n",
    });

    const issues = await check({ cwd: dir, base: "HEAD", jobs: 1 });
    assert.deepEqual(issues, []);
  });
});

test("nested monorepo project with relative extends resolves base commit cleanly in lint --base", async () => {
  await withTemp(async (dir) => {
    writeFiles(dir, {
      "packages/framework/espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\n",
      "packages/framework/espalier/ESPALIER.mjs": `export const locked = true;\nexport const guidance = "V1 framework.";\n`,
      "packages/framework/espalier/src/main.ts.mjs": `export const description = "entry";\n`,
      "packages/app/espalier.config.yaml": "name: app\nextends: ../../packages/framework\n",
      "packages/app/src/main.ts": "",
    });
    initRepo(dir);

    const appDir = path.join(dir, "packages/app");
    const clean = await check({ cwd: appDir, base: "HEAD", jobs: 1 });
    assert.deepEqual(clean, []);

    // Edit locked framework base file in the monorepo working tree
    writeFileSync(
      path.join(dir, "packages/framework/espalier/ESPALIER.mjs"),
      `export const locked = true;\nexport const guidance = "V2 framework.";\n`,
    );
    const issues = await check({ cwd: appDir, base: "HEAD", jobs: 1 });
    assert.ok(
      issues.some((i) => i.code === "locked_module_changed" && i.path === "espalier/ESPALIER.mjs"),
      `expected locked_module_changed on base edit, got ${JSON.stringify(issues)}`,
    );
  });
});
