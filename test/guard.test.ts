// `espalier guard` and `espalier unguard`. docs/cli/guard/README.MD,
// docs/cli/unguard/README.MD. A guard is judged by three things: what it
// writes into the espalier, what `lint --base` then reports, and that
// `unguard` gives every module back byte for byte.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check } from "../src/api.js";
import { markExports, restoreSource } from "../src/guardMarks.js";
import type { ApprovalStatement } from "../src/approval.js";

const cli = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), "dist", "src", "cli.js");

function run(cwd: string, args: string[]) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

function git(root: string, ...args: string[]): void {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

/** A repository with a component contract, a routes rule, migrations checked against the release and grouped in sets, and a reopened plugins directory. */
const PROJECT: Record<string, string> = {
  "espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\nlint:\n  released: main\n",
  ".espalierignore": ".git\n",
  "espalier/components/[component]/index.tsx.mjs": 'export const description = "a component";\n',
  "espalier/routes/[route].ts.mjs": "",
  "espalier/migrations/[num=0000][ord=00]_[table=a+].sql.mjs":
    'export function beforeRelease({ change, emit }) { if (change !== "added") emit({ code: "migration_changed", message: change }); } export const groups = { set: { by: ["num", "table"] } };\n',
  "espalier/plugins/ESPALIER.mjs": 'export const description = "plugins";\nexport const needsApproval = (\n  { files: false }\n);\n',
  "espalier/plugins/[plugin].ts.mjs": "",
  "components/Button/index.tsx": "button\n",
  "routes/orders.ts": "orders\n",
  "routes/admin.ts": "admin\n",
  "migrations/000101_users.sql": "a\n",
  "migrations/000201_orders.sql": "a\n",
  "plugins/slack.ts": "slack\n",
};

function scratch(files: Record<string, string>, body: (root: string) => void | Promise<void>): Promise<void> | void {
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-guard-"));
  for (const [name, contents] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), contents);
  }
  const done = (): void => rmSync(root, { recursive: true, force: true });
  try {
    const result = body(root);
    if (result instanceof Promise) return result.finally(done);
    done();
  } catch (error) {
    done();
    throw error;
  }
}

/** Every file under the espalier root, by path, for comparing before and after. */
function espalierFiles(root: string): Record<string, string> {
  const found: Record<string, string> = {};
  const walk = (directory: string): void => {
    for (const entry of spawnSync("find", [directory, "-type", "f"], { encoding: "utf8" }).stdout.trim().split("\n").filter(Boolean)) {
      found[path.relative(root, entry)] = readFileSync(entry, "utf8");
    }
  };
  walk(path.join(root, "espalier"));
  return found;
}

const GUARD = [
  "guard", "--no-build",
  "--close", ".",
  "--open", "components/Checkout/",
  "--open", "routes/orders.ts",
  "--open", "migrations/0001[ord=00]_users.sql",
  "--open", "migrations/",
];

test("a guard closes the repository, opens what it names, and is checked against its commit", () =>
  scratch(PROJECT, async (root) => {
    const result = run(root, GUARD);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    // The root is closed, and the reopenings beneath it are taken away, marked.
    assert.match(readFileSync(path.join(root, "espalier/ESPALIER.mjs"), "utf8"), /^\/\/ espalier guard created [0-9a-f]+\nexport const needsApproval = { rules: true, files: true };\n$/);
    const plugins = readFileSync(path.join(root, "espalier/plugins/ESPALIER.mjs"), "utf8");
    assert.match(plugins, /^\/\/ espalier guard: export const needsApproval = \($/m);
    assert.match(plugins, /^\/\/ espalier guard: {3}\{ files: false \}$/m);
    // What the pattern checks is left as it is written.
    assert.match(readFileSync(path.join(root, "espalier/migrations/[num=0000][ord=00]_[table=a+].sql.mjs"), "utf8"), /^export function beforeRelease\(.*export const groups/);
    // Openings are declarations of exactly what was named.
    assert.match(readFileSync(path.join(root, "espalier/components/Checkout/ESPALIER.mjs"), "utf8"), /export const instanceOf = "\.\.\/\[component\]";\nexport const needsApproval = { rules: true, files: false };/);
    assert.match(readFileSync(path.join(root, "espalier/routes/orders.ts.mjs"), "utf8"), /export const instanceOf = "\[route\]\.ts\.mjs";\nexport const needsApproval = { rules: true, files: false };/);
    assert.match(readFileSync(path.join(root, "espalier/migrations/0001[ord=00]_users.sql.mjs"), "utf8"), /export const instanceOf = "\[num=0000\]\[ord=00\]_\[table=a\+\]\.sql\.mjs";\nexport const needsApproval = { rules: true, files: false };/);
    assert.match(readFileSync(path.join(root, "espalier/migrations/ESPALIER.mjs"), "utf8"), /export const needsApproval = { rules: true, files: false };/);

    const guarded = (await check({ cwd: root, jobs: 1 })).map((issue) => `${issue.code} ${issue.path}`);
    assert.ok(guarded.includes("guard_in_place espalier/ESPALIER.mjs"), guarded.join("\n"));
    // The declared component is the work to do: it must exist before the guard is lifted.
    assert.deepEqual(guarded.filter((line) => !line.startsWith("guard_in_place")).sort(),
      ["missing_required_directory components/Checkout", "missing_required_file components/Checkout/index.tsx"]);

    git(root, "init", "-qb", "main");
    git(root, "add", "-A");
    git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "guard");
    const change: Record<string, string> = {
      "components/Checkout/index.tsx": "checkout\n",
      "components/Cart/index.tsx": "cart\n",
      "routes/orders.ts": "orders, edited\n",
      "routes/admin.ts": "admin, edited\n",
      "routes/refunds.ts": "refunds\n",
      "migrations/000101_users.sql": "a, edited\n",
      "migrations/000201_orders.sql": "a, edited\n",
      "migrations/000301_items.sql": "a\n",
      "plugins/slack.ts": "slack, edited\n",
    };
    for (const [name, contents] of Object.entries(change)) {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), contents);
    }
    const issues = (await check({ cwd: root, jobs: 1, base: "HEAD" }))
      .filter((issue) => ["file_changed", "migration_changed"].includes(issue.code))
      .map((issue) => `${issue.code} ${issue.path}`).sort();
    // Opening migrations/, or one set in it, lets new ones come and leaves the old ones as they are.
    assert.deepEqual(issues, [
      "file_changed components/Cart/index.tsx",
      "file_changed plugins/slack.ts",
      "file_changed routes/admin.ts",
      "file_changed routes/refunds.ts",
      "migration_changed migrations/000101_users.sql",
      "migration_changed migrations/000201_orders.sql",
    ]);
  }));

/** Features matched by a contract, none of them declared. */
const FEATURES: Record<string, string> = {
  "espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\n",
  ".espalierignore": ".git\n",
  "espalier/features/[feature]/api.ts.mjs": "",
  "espalier/features/[feature]/components/[component]/index.tsx.mjs": "",
  "espalier/features/[feature]/routes/[route].ts.mjs": "",
  "espalier/features/[feature]/steps/[num=0000]_[t=a+].sql.mjs": 'export const groups = { step: { by: ["num"] } };\n',
  "features/checkout/api.ts": "checkout\n",
  "features/checkout/components/Button/index.tsx": "button\n",
  "features/checkout/routes/pay.ts": "pay\n",
  "features/checkout/steps/0001_users.sql": "a\n",
  "features/orders/api.ts": "orders\n",
  "features/orders/routes/list.ts": "list\n",
  "features/orders/steps/0001_items.sql": "a\n",
};

test("a guard declares the directories a contract admits on the way to its targets", () =>
  scratch(FEATURES, async (root) => {
    const before = espalierFiles(root);
    const result = run(root, ["guard", "--no-build", "--close", ".",
      "--open", "features/checkout/components/Cart/", "--open", "features/checkout/api.ts", "--open", "features/checkout/routes/pay.ts"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(readFileSync(path.join(root, "espalier/features/checkout/ESPALIER.mjs"), "utf8"), /^\/\/ espalier guard created [0-9a-f]+\nexport const instanceOf = "\.\.\/\[feature\]";\n$/);
    // A fixed name the contract carries is taken over at its own name; a pattern's file is declared as its instance.
    assert.doesNotMatch(readFileSync(path.join(root, "espalier/features/checkout/api.ts.mjs"), "utf8"), /instanceOf/);
    assert.match(readFileSync(path.join(root, "espalier/features/checkout/routes/pay.ts.mjs"), "utf8"), /instanceOf = "\[route\]\.ts\.mjs"/);

    git(root, "init", "-qb", "main");
    git(root, "add", "-A");
    git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "guard");
    for (const name of ["features/checkout/api.ts", "features/checkout/routes/pay.ts", "features/orders/api.ts", "features/orders/routes/list.ts"]) {
      writeFileSync(path.join(root, name), "edited\n");
    }
    mkdirSync(path.join(root, "features/checkout/components/Cart"));
    writeFileSync(path.join(root, "features/checkout/components/Cart/index.tsx"), "cart\n");
    writeFileSync(path.join(root, "features/checkout/routes/refund.ts"), "refund\n");
    const issues = (await check({ cwd: root, jobs: 1, base: "HEAD" }))
      .filter((issue) => issue.code === "file_changed")
      .map((issue) => `${issue.code} ${issue.path}`).sort();
    assert.deepEqual(issues, [
      "file_changed features/checkout/routes/refund.ts",
      "file_changed features/orders/api.ts",
      "file_changed features/orders/routes/list.ts",
    ]);

    git(root, "checkout", "-q", ".");
    git(root, "clean", "-qfd");
    assert.equal(run(root, ["unguard", "--no-build"]).status, 0);
    assert.deepEqual(espalierFiles(root), before);
    assert.equal(existsSync(path.join(root, "espalier/features/checkout")), false);
  }));

test("a group inside a directory a contract admits is declared there, and opens only that directory's files", () =>
  scratch(FEATURES, async (root) => {
    const result = run(root, ["guard", "--no-build", "--close", ".", "--open", "features/checkout/steps/0001_[t=a+].sql"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(readFileSync(path.join(root, "espalier/features/checkout/steps/0001_[t=a+].sql.mjs"), "utf8"), /instanceOf = "\[num=0000\]_\[t=a\+\]\.sql\.mjs"/);

    git(root, "init", "-qb", "main");
    git(root, "add", "-A");
    git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "guard");
    for (const name of ["features/checkout/steps/0001_users.sql", "features/orders/steps/0001_items.sql"]) {
      writeFileSync(path.join(root, name), "edited\n");
    }
    const issues = (await check({ cwd: root, jobs: 1, base: "HEAD" }))
      .filter((issue) => issue.code === "file_changed").map((issue) => issue.path);
    assert.deepEqual(issues, ["features/orders/steps/0001_items.sql"]);
  }));

/** A Next.js-shaped repository: a quoted `[slug]` route, a quoted `[id].tsx` page, and a `[route]` contract. */
const BRACKETED: Record<string, string> = {
  "espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\n",
  ".espalierignore": ".git\n",
  "espalier/app/[route]/ESPALIER.mjs": 'export const description = "a route";\n',
  "espalier/app/[route]/page.tsx.mjs": "",
  "espalier/app/'[slug]'/ESPALIER.mjs": 'export const instanceOf = "../[route]";\n',
  "espalier/pages/'[id]'.tsx.mjs": "",
  "app/[slug]/page.tsx": "slug\n",
  "app/[post]/page.tsx": "post\n",
  "pages/[id].tsx": "id\n",
};

test("a guard names a bracketed repository path by the quoted name the rule tree gives it", () =>
  scratch(BRACKETED, (root) => {
    const result = run(root, ["guard", "--no-build", "--close", "app/[slug]/", "--close", "app/[post]/", "--close", "pages/[id].tsx"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(readFileSync(path.join(root, "espalier/app/'[slug]'/ESPALIER.mjs"), "utf8"), /export const needsApproval = { rules: true, files: true }/);
    assert.match(readFileSync(path.join(root, "espalier/pages/'[id]'.tsx.mjs"), "utf8"), /export const needsApproval = { rules: true, files: true }/);
    // A concrete directory the contract admits is declared at its quoted name.
    assert.match(readFileSync(path.join(root, "espalier/app/'[post]'/ESPALIER.mjs"), "utf8"), /instanceOf = "\.\.\/\[route\]"/);
    for (const unquoted of ["espalier/app/[slug]", "espalier/app/[post]", "espalier/pages/[id].tsx.mjs"]) {
      assert.equal(existsSync(path.join(root, unquoted)), false, `${unquoted} is not written`);
    }
  }));

test("unguard gives every module back byte for byte, and deletes what the guard created", () =>
  scratch(PROJECT, (root) => {
    const before = espalierFiles(root);
    assert.equal(run(root, GUARD).status, 0);
    assert.notDeepEqual(espalierFiles(root), before);
    const result = run(root, ["unguard", "--no-build"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(espalierFiles(root), before);
    assert.equal(existsSync(path.join(root, "espalier/components/Checkout")), false);
    const again = run(root, ["unguard", "--no-build", "--format", "jsonl"]);
    assert.equal(again.status, 0);
    assert.match(again.stdout, /No guard is in place/);
  }));

test("a guard is refused, and nothing written, when it cannot be applied as asked", () =>
  scratch(PROJECT, (root) => {
    const before = espalierFiles(root);
    const refused = (args: string[], code: string): void => {
      const result = run(root, ["guard", "--no-build", "--format", "jsonl", ...args]);
      assert.equal(result.status, 2, result.stdout + result.stderr);
      assert.match(result.stdout, new RegExp(`"code":"${code}"`));
      assert.deepEqual(espalierFiles(root), before);
    };
    refused([], "missing_argument");
    refused(["--close", "nowhere/at/all.txt"], "guard_unknown_target");
    refused(["--close", "espalier/routes/"], "guard_unknown_target");
    refused(["--close", "routes/", "--open", "routes/"], "guard_conflict");
    refused(["--close", ".", "--open", "routes/deep/orders.ts"], "guard_unknown_target");

    assert.equal(run(root, ["guard", "--no-build", "--close", "."]).status, 0);
    const twice = run(root, ["guard", "--no-build", "--format", "jsonl", "--close", "."]);
    assert.equal(twice.status, 2);
    assert.match(twice.stdout, /"code":"already_guarded"/);
  }));

test("unguard refuses a module the guard wrote and someone edited since, and writes nothing", () =>
  scratch(PROJECT, (root) => {
    assert.equal(run(root, GUARD).status, 0);
    const created = path.join(root, "espalier/routes/orders.ts.mjs");
    writeFileSync(created, `${readFileSync(created, "utf8")}export const description = "orders";\n`);
    const guarded = espalierFiles(root);
    const result = run(root, ["unguard", "--no-build", "--format", "jsonl"]);
    assert.equal(result.status, 2);
    assert.match(result.stdout, /"code":"guard_tampered"/);
    assert.deepEqual(espalierFiles(root), guarded);
  }));

test("a guard sets an export however the module wrote it, and restores it exactly", () => {
  const CLOSED = { needsApproval: { rules: true, files: true } };
  const RULES = { needsApproval: { rules: true } };
  const forms: [string, string, { needsApproval: ApprovalStatement | null }][] = [
    ["a literal", 'export const description = "x";\nexport const needsApproval = { rules: false };\n', CLOSED],
    ["a computed value over lines", "const x = 1;\nexport const needsApproval = (\n  { rules: x < 0 }\n);\nexport const g = needsApproval;\n", RULES],
    ["several declarators", "export const needsApproval = { rules: false }, fold = true, tag = `a\nb`;\n", { needsApproval: null }],
    ["a local export list", 'const needsApproval = { rules: false };\nexport { needsApproval, needsApproval as other };\n', CLOSED],
    ["a re-export", 'export { fold, needsApproval } from "./shared.mjs";\n', RULES],
    ["a star export", 'export * from "./shared.mjs";\n', CLOSED],
    ["statements sharing a line", 'export const a = 1; export const needsApproval = { rules: false }; export const b = 2;\n', CLOSED],
    ["a local name it does not export", "const needsApproval = 1;\nexport const g = needsApproval;", CLOSED],
    ["CRLF line endings", 'export const needsApproval = { rules: false };\r\nexport const x = 1;\r\n', CLOSED],
    ["a mark-like line inside a string", "export const guidance = `\n// espalier guard begin\n`;\n", RULES],
  ];
  for (const [what, source, settings] of forms) {
    const guarded = markExports(source, settings, what);
    assert.notEqual(guarded, source, what);
    assert.equal(restoreSource(guarded, what), source, what);
  }
  assert.equal(markExports('export const needsApproval = { rules: true, files: true };\n', CLOSED, "equal"), 'export const needsApproval = { rules: true, files: true };\n');
  assert.throws(() => markExports("export const { needsApproval } = settings;\n", CLOSED, "destructured"), { code: "guard_unsupported_export" });
  const fenced = markExports('export const needsApproval = { rules: false };\n', CLOSED, "fenced");
  assert.throws(() => restoreSource(fenced.replace("// espalier guard end", "// end"), "unfenced"), { code: "guard_tampered" });
});

test("--open admits one file that does not exist yet, and --close-rules closes rules and leaves files", () =>
  scratch(PROJECT, async (root) => {
    const result = run(root, ["guard", "--no-build", "--close", "routes/", "--close-rules", "components/", "--open", "routes/refunds.ts"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(readFileSync(path.join(root, "espalier/components/ESPALIER.mjs"), "utf8"), /export const needsApproval = { rules: true };/);
    git(root, "init", "-qb", "main");
    git(root, "add", "-A");
    git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "guard");
    writeFileSync(path.join(root, "routes/refunds.ts"), "refunds\n");
    writeFileSync(path.join(root, "routes/other.ts"), "other\n");
    writeFileSync(path.join(root, "components/Button/index.tsx"), "edited\n");
    writeFileSync(path.join(root, "espalier/components/[component]/index.tsx.mjs"), 'export const description = "edited";\n');
    assert.deepEqual((await check({ cwd: root, jobs: 1, base: "HEAD" })).filter((issue) => issue.code !== "guard_in_place").map((issue) => `${issue.code} ${issue.path}`).sort(),
      ["file_changed routes/other.ts", "rule_changed espalier/components/[component]/index.tsx.mjs"]);
  }));

test("a guard over a pattern with a beforeRelease, a closed folder with looser settings and free notes keeps to what each says", () =>
  scratch({
    ...PROJECT,
    "espalier/migrations/ESPALIER.mjs": 'export const description = "migrations";\n',
    "espalier/docs/[page].md.mjs": 'export const needsApproval = { rules: true };\n', "espalier/docs/draft.md.mjs": 'export const needsApproval = { rules: false }; // for now\n',
    "espalier/seeds/ESPALIER.mjs": 'export const needsApproval = { rules: true, files: true };\n', "espalier/seeds/[name].sql.mjs": "", "espalier/seeds/wip/ESPALIER.mjs": 'export const needsApproval = { rules: false };\n', "espalier/seeds/wip/[name].sql.mjs": "",
    "docs/draft.md": "", "seeds/a.sql": "a\n",
  }, async (root) => {
    const before = espalierFiles(root);
    const result = run(root, ["guard", "--no-build", "--close", ".", "--close-rules", "seeds/", "--open", "migrations/", "--open", "components/Card/", "--open", "routes/refunds.ts"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const read = (module: string): string => readFileSync(path.join(root, "espalier", module), "utf8");
    // The looser settings beneath are taken away, and what already asks for as much stays.
    assert.doesNotMatch(read("docs/draft.md.mjs"), /^export const needsApproval/m);
    assert.doesNotMatch(read("seeds/wip/ESPALIER.mjs"), /^export const needsApproval/m);
    assert.equal(read("seeds/ESPALIER.mjs"), before["espalier/seeds/ESPALIER.mjs"]);
    assert.equal(read("docs/[page].md.mjs"), before["espalier/docs/[page].md.mjs"]);
    git(root, "init", "-qb", "main");
    git(root, "add", "-A");
    git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "guard");
    const report = async (): Promise<string[]> => (await check({ cwd: root, jobs: 1, base: "HEAD" })).filter((issue) => /(?:changed|added)$/.test(issue.code)).map((issue) => `${issue.code} ${issue.path}`).sort();
    const put = (name: string, contents: string): void => {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), contents);
    };
    // The opening admits a migration, the component and the one file; a member's first note is free inside the opening and beside it.
    put("migrations/000301_carts.sql", "c\n");
    put("components/Card/index.tsx", "card\n");
    put("routes/refunds.ts", "refunds\n");
    put("espalier/components/Card/index.tsx.mjs", 'export const description = "the card";\n');
    assert.deepEqual(await report(), []);
    put("espalier/routes/orders.ts.mjs", 'export const description = "orders";\n');
    put("migrations/000101_users.sql", "changed\n");
    put("seeds/a.sql", "changed\n");
    put("docs/draft.md", "changed\n");
    put("components/Modal/index.tsx", "modal\n");
    put("espalier/components/[component]/extra.ts.mjs", 'export const optional = true;\n');
    assert.deepEqual(await report(), [
      "file_changed components/Modal/index.tsx", "file_changed docs/draft.md", "file_changed seeds/a.sql",
      "migration_changed migrations/000101_users.sql", "rule_added espalier/components/[component]/extra.ts.mjs",
    ]);
    assert.ok((await check({ cwd: root, jobs: 1 })).some((issue) => issue.code === "guard_in_place"));
    git(root, "clean", "-fdq");
    git(root, "checkout", "-q", ".");
    const lifted = run(root, ["unguard", "--no-build"]);
    assert.equal(lifted.status, 0, lifted.stdout + lifted.stderr);
    assert.deepEqual(espalierFiles(root), before);
  }));

test("a guard over a base closes and opens the project's own part, and the base's beforeRelease still runs", () =>
  scratch({
    "node_modules/fw/package.json": JSON.stringify({ name: "fw", type: "module", exports: { "./espalier": "./espalier.config.yaml" } }),
    "node_modules/fw/espalier.config.yaml": "ignoreFiles: []\nskip: [AGENTS.MD]\n",
    "node_modules/fw/espalier/db/[n=00].sql.mjs": `export function beforeRelease({ change, emit }) { if (change !== "added") emit({ code: "migration_changed", message: change }); }\n`,
    "node_modules/fw/espalier/src/[name].ts.mjs": 'export const needsApproval = { rules: true };\n',
    "espalier.config.yaml": "extends: fw/espalier\nignoreFiles: [.gitignore]\nskip: [AGENTS.MD]\nlint:\n  released: main\n",
    ".gitignore": "node_modules\n", ".espalierignore": ".git\n",
    "espalier/src/a.ts.mjs": 'export const description = "a";\n',
    "db/01.sql": "1\n", "src/a.ts": "a\n",
  }, async (root) => {
    const before = espalierFiles(root);
    const result = run(root, ["guard", "--no-build", "--close", ".", "--open", "db/", "--open", "src/b.ts"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    git(root, "init", "-qb", "main");
    git(root, "add", "-A");
    git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "guard");
    const report = async (): Promise<string[]> => (await check({ cwd: root, jobs: 1, base: "HEAD" })).filter((issue) => /changed$/.test(issue.code)).map((issue) => `${issue.code} ${issue.path}`).sort();
    // The base's statement on src/ is its own, and the project's guard closes it all the same.
    writeFileSync(path.join(root, "db/02.sql"), "2\n");
    writeFileSync(path.join(root, "src/b.ts"), "b\n");
    assert.deepEqual(await report(), []);
    writeFileSync(path.join(root, "db/01.sql"), "changed\n");
    writeFileSync(path.join(root, "src/a.ts"), "changed\n");
    writeFileSync(path.join(root, "src/c.ts"), "c\n");
    assert.deepEqual(await report(), ["file_changed src/a.ts", "file_changed src/c.ts", "migration_changed db/01.sql"]);
    const lifted = run(root, ["unguard", "--no-build"]);
    assert.equal(lifted.status, 0, lifted.stdout + lifted.stderr);
    assert.deepEqual(espalierFiles(root), before);
  }));

test("a guard closes and opens things, and sends a pattern to the directory that holds it", () =>
  scratch(PROJECT, (root) => {
    const before = espalierFiles(root);
    for (const option of ["--close", "--open"]) {
      for (const [target, directory] of [["routes/[route].ts", "routes/"], ["components/[component]/", "components/"], ["components/[component]/index.tsx", "components/"], ["migrations/[num=0000][ord=00]_[table=a+].sql", "migrations/"]]) {
        const { status, stdout } = run(root, ["guard", "--no-build", "--format", "jsonl", option, target!]);
        assert.equal(status, 2, `${option} ${target}: ${stdout}`);
        assert.match(stdout, /"code":"guard_invalid_target"/);
        assert.ok(stdout.includes(directory!), stdout);
        assert.deepEqual(espalierFiles(root), before);
      }
    }
    // Rules can need approval, which a pattern has.
    const asking = run(root, ["guard", "--no-build", "--close-rules", "routes/[route].ts"]);
    assert.equal(asking.status, 0, asking.stdout + asking.stderr);
    assert.match(readFileSync(path.join(root, "espalier/routes/[route].ts.mjs"), "utf8"), /export const needsApproval = { rules: true };/);
  }));

test("a closed directory admits nothing, and opened again it answers to its beforeRelease alone", () =>
  scratch(PROJECT, async (root) => {
    const report = async (): Promise<string[]> => (await check({ cwd: root, jobs: 1, base: "HEAD" })).filter((issue) => /changed$/.test(issue.code)).map((issue) => `${issue.code} ${issue.path}`).sort();
    const commit = (): void => {
      git(root, "add", "-A");
      git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "step");
    };
    assert.equal(run(root, ["guard", "--no-build", "--close", "migrations/"]).status, 0);
    git(root, "init", "-qb", "main");
    commit();
    writeFileSync(path.join(root, "migrations/000301_items.sql"), "a\n");
    assert.deepEqual(await report(), ["file_changed migrations/000301_items.sql"]);
    rmSync(path.join(root, "migrations/000301_items.sql"));
    assert.equal(run(root, ["unguard", "--no-build"]).status, 0);
    commit();
    writeFileSync(path.join(root, "migrations/000301_items.sql"), "a\n");
    assert.deepEqual(await report(), []);
    writeFileSync(path.join(root, "migrations/000101_users.sql"), "edited\n");
    assert.deepEqual(await report(), ["migration_changed migrations/000101_users.sql"]);
  }));
