// `create` writing into a sealed collection: it writes, exits 0, and warns once
// per collection the new files join. A unit test rather than a fixture because
// the conformance suite runs lint, not create, and the observable is a write
// together with the warning beside it. docs/cli/create/README.MD "Sealed
// collections".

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
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-create-seals-"));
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

/** Runs `create`, returning its exit status and every seal warning it printed. */
function create(root: string, ...args: string[]): { status: number; warnings: string[] } {
  const result = spawnSync(process.execPath, [cli, "create", ...args], { cwd: root, encoding: "utf8" });
  if (result.error) throw result.error;
  const warnings = `${result.stdout}\n${result.stderr}`.split("\n").filter((line) => line.includes("a collection sealed by"));
  return { status: result.status ?? -1, warnings };
}

const SETS = {
  "espalier/migrations/[num=0000][ord=00]_[table=a+].sql.mjs": `${RULE}export const groups = { set: { by: ["num", "table"], sealed: true, description: "a set", guidance: "" } };\n`,
  "migrations/000101_users.sql": "",
};

test("a file of a group the sealed grouping already has writes without a warning", () => {
  scratch(SETS, (root) => {
    assert.deepEqual(create(root, "migrations/000102_users.sql"), { status: 0, warnings: [] });
    assert.ok(existsSync(path.join(root, "migrations/000102_users.sql")));
  });
});

test("a file starting a new group of a sealed grouping writes, and warns naming the grouping", () => {
  scratch(SETS, (root) => {
    const result = create(root, "migrations/000201_orders.sql");
    assert.equal(result.status, 0);
    assert.ok(existsSync(path.join(root, "migrations/000201_orders.sql")));
    assert.deepEqual(result.warnings, [
      "`migrations/000201_orders.sql` joins a collection sealed by `espalier/migrations/[num=0000][ord=00]_[table=a+].sql.mjs groups.set`; `lint --base` reports it as `sealed_collection_changed` against any base where that seal is in force",
    ]);
  });
});

test("a sealed declared group warns for every new file, and preview warns without writing", () => {
  scratch({
    "espalier/migrations/[num=0000][ord=00]_[table=a+].sql.mjs": `${RULE}export const groups = { set: { by: ["num", "table"], description: "a set", guidance: "" } };\n`,
    "espalier/migrations/0001[ord=00]_users.sql.mjs": 'export const instanceOf = "[num=0000][ord=00]_[table=a+].sql.mjs"; export const sealed = true;\n',
    "migrations/000101_users.sql": "",
  }, (root) => {
    const preview = create(root, "migrations/000102_users.sql", "preview");
    assert.equal(preview.status, 0);
    assert.equal(preview.warnings.length, 1);
    assert.ok(!existsSync(path.join(root, "migrations/000102_users.sql")));
    const written = create(root, "migrations/000102_users.sql");
    assert.equal(written.status, 0);
    assert.deepEqual(written.warnings, [
      "`migrations/000102_users.sql` joins a collection sealed by `espalier/migrations/0001[ord=00]_users.sql.mjs`; `lint --base` reports it as `sealed_collection_changed` against any base where that seal is in force",
    ]);
    // Another group of the grouping is not sealed.
    assert.deepEqual(create(root, "migrations/000201_orders.sql"), { status: 0, warnings: [] });
  });
});

test("a directory written into a sealed directory warns once, naming every file it adds", () => {
  scratch({
    "espalier/packs/ESPALIER.mjs": `${RULE}export const sealed = true;\n`,
    "espalier/packs/[pack=a+]/a.md.mjs": RULE,
    "espalier/packs/[pack=a+]/b.md.mjs": RULE,
    "espalier/notes/[note=a+].md.mjs": RULE,
  }, (root) => {
    assert.deepEqual(create(root, "packs/core/"), {
      status: 0,
      warnings: [
        "`packs/core/a.md`, `packs/core/b.md` join a collection sealed by `espalier/packs/ESPALIER.mjs`; `lint --base` reports them as `sealed_collection_changed` against any base where that seal is in force",
      ],
    });
    assert.deepEqual(create(root, "notes/today.md"), { status: 0, warnings: [] });
  });
});
