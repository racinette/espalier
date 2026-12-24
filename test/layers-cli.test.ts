// CLI commands (`build`, `explain`, `create`, `guard`, `unguard`) with layered trees. docs/CONFIG.MD
// "Layer merging".

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const cli = path.join(repoRoot, "dist", "src", "cli.js");
const apiUrl = pathToFileURL(path.join(repoRoot, "dist", "src", "api.js")).href;

function run(cwd: string, args: string[]) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
  if (result.error) throw result.error;
  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

function withTemp(body: (dir: string) => void): void {
  const dir = mkdtempSync(path.join(os.tmpdir(), "espalier-layers-cli-"));
  try {
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
}

function setupFramework(appDir: string): void {
  writeFiles(appDir, {
    ".gitignore": "node_modules/\n",
    "node_modules/@scope/fw/package.json": JSON.stringify({
      name: "@scope/fw",
      type: "module",
      exports: { "./espalier": "./espalier.config.yaml" },
    }),
    "node_modules/@scope/fw/espalier.config.yaml": "root: espalier\nignoreFiles:\n  - .gitignore\nskip: []\n",
    "node_modules/@scope/fw/espalier/ESPALIER.mjs": `export const needsApproval = { rules: true };\nexport const guidance = "Framework root guidance.";\n`,
    "node_modules/@scope/fw/espalier/src/app/ESPALIER.mjs": `export const description = "app shell";\nexport const guidance = "Framework app guidance.";\n`,
    "node_modules/@scope/fw/espalier/src/app/main.ts.mjs": [
      `import { createTemplate } from ${JSON.stringify(apiUrl)};`,
      `export const description = "app entry";`,
      `export const guidance = "Base main rule.";`,
      `export const template = createTemplate(() => "// from base\\n");`,
    ].join("\n") + "\n",
    "node_modules/@scope/fw/espalier/src/app/held.ts.mjs": `export const needsApproval = { rules: true, files: true };\nexport const optional = true;\nexport const description = "held base file";\n`,
    "node_modules/@scope/fw/espalier/src/features/ESPALIER.mjs": `export const needsApproval = { rules: false };\nexport const description = "features";\n`,
    "node_modules/@scope/fw/espalier/src/features/[feature]/ESPALIER.mjs": `export const needsApproval = { rules: true };\nexport const abstract = true;\nexport const description = "a feature";\n`,
    "node_modules/@scope/fw/espalier/src/features/[feature]/index.ts.mjs": [
      `import { createTemplate } from ${JSON.stringify(apiUrl)};`,
      `export const description = "feature entry";`,
      `export const template = createTemplate(({ captures }) => \`export const feature = \${JSON.stringify(captures.feature)};\\n\`);`,
    ].join("\n") + "\n",
    "node_modules/@scope/fw/espalier/src/[...path]/no-todo.ts.mjs": `export const guidance = "No TODOs.";\n`,
  });
}

test("a module that only asks approval is not named as the place of guidance", () => {
  for (const extended of [true, false]) withTemp((dir) => {
    setupFramework(dir);
    writeFiles(dir, { "espalier.config.yaml": extended ? `extends: "@scope/fw/espalier"\n` : "ignoreFiles: [.gitignore]\nskip: []\n", "espalier/ESPALIER.mjs": `export const needsApproval = { rules: true };\n` });
    const built = run(dir, ["build"]);
    assert.equal(built.status, 0, built.stdout + built.stderr);
    const document = readFileSync(path.join(dir, "AGENTS.MD"), "utf8");
    assert.match(document, extended ? /Guidance comes from read-only base architecture `@scope\/fw\/espalier`\. \|/
      : /Add persistent guidance to this document in \[`ESPALIER\.mjs`\]\(espalier\/ESPALIER\.mjs\), which needs a person's approval\./);
    assert.doesNotMatch(document, /to change this/);
    writeFiles(dir, { "espalier/ESPALIER.mjs": `export const needsApproval = { rules: true };\nexport const guidance = "Ours.";\n` });
    assert.equal(run(dir, ["build"]).status, 0);
    assert.match(readFileSync(path.join(dir, "AGENTS.MD"), "utf8"), /odify \[`ESPALIER\.mjs`\]\(espalier\/ESPALIER\.mjs\) to change this \w+'s persistent guidance, which needs a person's approval\./);
  });
});

test("espalier build emits accurate read-only base and merged provenance without node_modules links", () => {
  withTemp((dir) => {
    setupFramework(dir);
    writeFiles(dir, {
      "espalier.config.yaml": `name: my-app\nextends: "@scope/fw/espalier"\n`,
      "espalier/ESPALIER.mjs": `export const guidance = "My app domain context.";\n`,
      "espalier/src/features/Billing/ESPALIER.mjs": `export const instanceOf = "../[feature]";\nexport const description = "billing";\n`,
      "src/app/main.ts": "",
      "src/features/Billing/index.ts": "",
    });

    const built = run(dir, ["build"]);
    assert.equal(built.status, 0, built.stdout + built.stderr);

    const checkRes = run(dir, ["build", "--check"]);
    assert.equal(checkRes.status, 0, checkRes.stdout + checkRes.stderr);

    // Merged root: base + local provenance, both guidances, local link
    const rootDoc = readFileSync(path.join(dir, "AGENTS.MD"), "utf8");
    assert.match(rootDoc, /source: @scope\/fw\/espalier \+ espalier -->/);
    assert.match(rootDoc, /Framework root guidance\./);
    assert.match(rootDoc, /My app domain context\./);
    assert.match(rootDoc, /Base guidance comes from read-only `@scope\/fw\/espalier`; modify \[`ESPALIER\.mjs`\]\(espalier\/ESPALIER\.mjs\)/);
    assert.doesNotMatch(rootDoc, /node_modules/);

    // Base-only src/app: read-only base provenance, no local link, no node_modules link
    const appDoc = readFileSync(path.join(dir, "src/app/AGENTS.MD"), "utf8");
    assert.match(appDoc, /source: @scope\/fw\/espalier\/src\/app \(read-only\) -->/);
    assert.match(appDoc, /Guidance comes from read-only base architecture `@scope\/fw\/espalier`\./);
    assert.doesNotMatch(appDoc, /node_modules/);
    assert.doesNotMatch(appDoc, /Modify \[`ESPALIER\.mjs`\]/);

    // Local-only Billing: standard local link
    const billingDoc = readFileSync(path.join(dir, "src/features/Billing/AGENTS.MD"), "utf8");
    assert.match(billingDoc, /source: espalier\/src\/features\/Billing -->/);
    assert.match(billingDoc, /Modify \[`ESPALIER\.mjs`\]/);
  });
});

test("espalier explain reports layer provenance in jsonl and human output", () => {
  withTemp((dir) => {
    setupFramework(dir);
    writeFiles(dir, {
      "espalier.config.yaml": `name: my-app\nextends: "@scope/fw/espalier"\n`,
      "espalier/src/app/main.ts.mjs": `export const guidance = "Local main refinement.";\n`,
      "espalier/src/features/Billing/ESPALIER.mjs": `export const instanceOf = "../[feature]";\n`,
      "src/app/main.ts": "",
      "src/features/Billing/index.ts": "",
    });

    // Refined file: base + local
    const mainJson = run(dir, ["explain", "src/app/main.ts", "--format", "jsonl"]);
    assert.equal(mainJson.status, 0, mainJson.stdout + mainJson.stderr);
    const parsedMain = JSON.parse(mainJson.stdout.trim());
    assert.deepEqual(parsedMain.layers, ["@scope/fw/espalier", "espalier"]);
    assert.deepEqual(parsedMain.constraints[0].layers, ["@scope/fw/espalier"]);

    const mainHuman = run(dir, ["explain", "src/app/main.ts"]);
    assert.equal(mainHuman.status, 0, mainHuman.stdout + mainHuman.stderr);
    assert.match(mainHuman.stdout, /Layer\s+@scope\/fw\/espalier \+ espalier/);

    // Base-only prefix
    const prefixJson = run(dir, ["explain", "src/app/", "--format", "jsonl"]);
    assert.equal(prefixJson.status, 0, prefixJson.stdout + prefixJson.stderr);
    const parsedPrefix = JSON.parse(prefixJson.stdout.trim());
    assert.deepEqual(parsedPrefix.layers, ["@scope/fw/espalier"]);
  });
});

test("espalier create uses base and overridden templates and points undeclared hints to local espalier", () => {
  withTemp((dir) => {
    setupFramework(dir);
    writeFiles(dir, {
      "espalier.config.yaml": `name: my-app\nextends: "@scope/fw/espalier"\n`,
      "espalier/src/features/Billing/ESPALIER.mjs": `export const instanceOf = "../[feature]";\n`,
    });

    // Create from base template
    const created1 = run(dir, ["create", "src/features/Billing/index.ts"]);
    assert.equal(created1.status, 0, created1.stdout + created1.stderr);
    assert.equal(readFileSync(path.join(dir, "src/features/Billing/index.ts"), "utf8"), `export const feature = "Billing";\n`);

    // Undeclared abstract feature points to local espalier
    const undeclared = run(dir, ["create", "src/features/Auth/index.ts"]);
    assert.equal(undeclared.status, 2);
    assert.match(undeclared.stderr + undeclared.stdout, /espalier\/src\/features\/Auth\/ESPALIER\.mjs/);

    // Local template override wins over base template
    writeFiles(dir, {
      "espalier/src/app/main.ts.mjs": [
        `import { createTemplate } from ${JSON.stringify(apiUrl)};`,
        `export const template = createTemplate(() => "// from local\\n");`,
      ].join("\n") + "\n",
    });
    const created2 = run(dir, ["create", "src/app/main.ts"]);
    assert.equal(created2.status, 0, created2.stdout + created2.stderr);
    assert.equal(readFileSync(path.join(dir, "src/app/main.ts"), "utf8"), "// from local\n");
  });
});

test("espalier guard writes into the project alone, a base's own setting stops nothing, and unguard cleans up", () => {
  withTemp((dir) => {
    setupFramework(dir);
    writeFiles(dir, {
      "espalier.config.yaml": `name: my-app\nextends: "@scope/fw/espalier"\n`,
      "espalier/src/features/Billing/ESPALIER.mjs": `export const instanceOf = "../[feature]";\n`,
      "src/app/main.ts": "",
      "src/app/held.ts": "",
      "src/features/Billing/index.ts": "",
    });

    const baseRootBefore = readFileSync(path.join(dir, "node_modules/@scope/fw/espalier/ESPALIER.mjs"), "utf8");

    // The base asks approval for its own held.ts, which is nothing to the project's.
    const guarded = run(dir, ["guard", "--close", ".", "--open", "src/features/Billing/", "--open", "src/app/held.ts", "--no-build"]);
    assert.equal(guarded.status, 0, guarded.stdout + guarded.stderr);
    assert.equal(readFileSync(path.join(dir, "node_modules/@scope/fw/espalier/ESPALIER.mjs"), "utf8"), baseRootBefore);
    assert.equal(existsSync(path.join(dir, "espalier/ESPALIER.mjs")), true);

    assert.equal(existsSync(path.join(dir, "espalier/src/app/held.ts.mjs")), true);

    // Unguard cleanly removes local guard overlay and restores Billing
    const unguarded = run(dir, ["unguard", "--no-build"]);
    assert.equal(unguarded.status, 0, unguarded.stdout + unguarded.stderr);
    assert.equal(existsSync(path.join(dir, "espalier/ESPALIER.mjs")), false);
  });
});
