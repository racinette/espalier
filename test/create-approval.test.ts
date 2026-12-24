// `create` writing a file where files need approval: it writes, exits 0, and warns once
// per module that refuses some. A unit test rather than a fixture because the
// conformance suite runs lint, not create, and the observable is a write
// together with the warning beside it. docs/cli/create/README.MD.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const cli = path.join(packageRoot, "dist", "src", "cli.js");

const RULE = 'export const description = "x"; export const guidance = "";\n';

/** A scratch repository holding `files`, removed after `body`. */
function scratch(files: Record<string, string>, body: (root: string) => void): void {
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-create-approval-"));
  try {
    const all = { "espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\n", ...files };
    for (const [name, contents] of Object.entries(all)) {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), contents, "utf8");
    }
    body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Runs `create`, returning its exit status and every approval warning it printed. */
function create(root: string, ...args: string[]): { status: number; warnings: string[] } {
  const result = spawnSync(process.execPath, [cli, "create", ...args], { cwd: root, encoding: "utf8" });
  if (result.error) throw result.error;
  const warnings = `${result.stdout}\n${result.stderr}`.split("\n").filter((line) => line.includes(" that need a person's approval by "));
  return { status: result.status ?? -1, warnings };
}

const refused = (files: string, module: string): string =>
  `${files} files that need a person's approval by \`espalier/${module}\`; \`lint --base\` reports ${files.includes(",") ? "them" : "it"} as \`file_changed\` against any base where that is in force`;

test("a pattern with a beforeRelease admits a new file without a warning", () => {
  scratch({
    "espalier/migrations/[num=0000]_[table=a+].sql.mjs": `${RULE}export function beforeRelease() {}\n`,
    "migrations/0001_users.sql": "",
  }, (root) => {
    assert.deepEqual(create(root, "migrations/0002_orders.sql"), { status: 0, warnings: [] });
    assert.ok(existsSync(path.join(root, "migrations/0002_orders.sql")));
  });
});

test("a declared group whose files need approval warns for every new file, and preview warns without writing", () => {
  const module = "migrations/0001[ord=00]_users.sql.mjs";
  scratch({
    "espalier/migrations/[num=0000][ord=00]_[table=a+].sql.mjs": `${RULE}export const groups = { set: { by: ["num", "table"], description: "a set", guidance: "" } };\n`,
    [`espalier/${module}`]: 'export const instanceOf = "[num=0000][ord=00]_[table=a+].sql.mjs"; export const needsApproval = { rules: true, files: true };\n',
    "migrations/000101_users.sql": "",
  }, (root) => {
    const preview = create(root, "migrations/000102_users.sql", "preview");
    assert.equal(preview.status, 0);
    assert.equal(preview.warnings.length, 1);
    assert.ok(!existsSync(path.join(root, "migrations/000102_users.sql")));
    assert.deepEqual(create(root, "migrations/000102_users.sql"), { status: 0, warnings: [refused("`migrations/000102_users.sql` joins", module)] });
    // Another group of the grouping is free.
    assert.deepEqual(create(root, "migrations/000201_orders.sql"), { status: 0, warnings: [] });
  });
});

test("a directory written where files need approval warns once, naming every file it adds, though it was empty", () => {
  const files = {
    "espalier/packs/ESPALIER.mjs": `${RULE}export const needsApproval = { rules: true, files: true };\n`,
    "espalier/packs/[pack=a+]/a.md.mjs": RULE,
    "espalier/packs/[pack=a+]/b.md.mjs": RULE,
  };
  scratch({ ...files, "packs/base/a.md": "", "packs/base/b.md": "" }, (root) => {
    assert.deepEqual(create(root, "packs/core/"), { status: 0, warnings: [refused("`packs/core/a.md`, `packs/core/b.md` join", "packs/ESPALIER.mjs")] });
  });
  scratch(files, (root) => {
    assert.equal(create(root, "packs/core/").warnings.length, 1);
  });
});
