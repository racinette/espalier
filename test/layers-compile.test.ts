// Layered rule tree compilation and monotonic merging. docs/CONFIG.MD
// "Layer merging".

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { OperationalError } from "../src/errors.js";
import { open } from "../src/repository.js";

const apiUrl = pathToFileURL(
  path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), "dist", "src", "api.js"),
).href;

function withTemp(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "espalier-layers-compile-"));
  return body(dir).finally(() => rmSync(dir, { recursive: true, force: true }));
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
}

async function assertFailCode(fn: () => Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(fn, (err: unknown) => {
    assert.ok(err instanceof OperationalError, `expected OperationalError, got ${String(err)}`);
    assert.equal(err.code, code, `expected ${code}, got ${err.code}: ${err.message}`);
    return true;
  });
}

test("cross-layer instanceOf resolves against base contract in a reopened base directory", async () => {
  await withTemp(async (dir) => {
    writeFiles(dir, {
      "base/espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\n",
      "base/espalier/ESPALIER.mjs": `export const locked = true;\nexport const guidance = "Base root guidance.";\n`,
      "base/espalier/src/features/ESPALIER.mjs": `export const locked = false;\nexport const description = "product features";\n`,
      "base/espalier/src/features/[feature]/ESPALIER.mjs": `export const locked = true;\nexport const abstract = true;\nexport const description = "a feature";\n`,
      "base/espalier/src/features/[feature]/index.ts.mjs": `export const description = "feature entry";\nexport const guidance = "Export public API.";\n`,
      "app/espalier.config.yaml": "name: my-app\nextends: ../base\n",
      "app/espalier/src/features/Billing/ESPALIER.mjs": `export const instanceOf = "../[feature]";\nexport const description = "billing feature";\nexport const guidance = "Handles invoices.";\n`,
      "app/src/features/Billing/index.ts": "export const billing = true;\n",
    });

    const repo = await open(undefined, path.join(dir, "app"));
    const owner = repo.resolve("src/features/Billing/index.ts");
    assert.equal("rule" in owner, true);
    assert.equal(repo.espalier.nodes.get("src/features/Billing")?.instanceOf, "../[feature]");
    assert.deepEqual(
      repo.espalier.nodes.get("")?.sources?.map((s) => s.layer),
      ["../base"],
    );
    assert.deepEqual(
      repo.espalier.nodes.get("src/features/Billing")?.sources?.map((s) => s.layer),
      ["espalier"],
    );
  });
});

test("disjoint new module inside locked base directory is refused, while prose-only ESPALIER.mjs on existing base dir is allowed", async () => {
  await withTemp(async (dir) => {
    writeFiles(dir, {
      "base/espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\n",
      "base/espalier/ESPALIER.mjs": `export const locked = true;\n`,
      "base/espalier/src/app/main.ts.mjs": `export const description = "entry";\n`,
      "app/espalier.config.yaml": "name: my-app\nextends: ../base\n",
      "app/espalier/src/app/extra.ts.mjs": `export const description = "sneaky";\n`,
      "app/src/app/main.ts": "",
    });

    await assertFailCode(() => open(undefined, path.join(dir, "app")), "locked_base_directory");

    // Remove the disallowed rule and add prose-only ESPALIER.mjs on existing base dir src/app
    rmSync(path.join(dir, "app/espalier/src/app/extra.ts.mjs"));
    writeFiles(dir, {
      "app/espalier/src/app/ESPALIER.mjs": `export const guidance = "App-specific shell notes.";\n`,
    });

    const repo = await open(undefined, path.join(dir, "app"));
    assert.equal(repo.espalier.nodes.get("src/app")?.body, "App-specific shell notes.");
    // The project's own module: the base's lock limits what it may add, and does not lock it.
    assert.equal(repo.espalier.modules.get("src/app/ESPALIER.mjs")?.locked, false);
    assert.equal(repo.espalier.modules.get("src/app/main.ts.mjs")?.locked, true);

    // Adding a brand-new directory module for a directory NOT in base under locked root is refused
    writeFiles(dir, {
      "app/espalier/src/rogue/ESPALIER.mjs": `export const guidance = "Not in base.";\n`,
    });
    await assertFailCode(() => open(undefined, path.join(dir, "app")), "locked_base_directory");
  });
});

test("matching directory and rule modules merge guidance, inherit/override presentation, and allow tightening", async () => {
  await withTemp(async (dir) => {
    writeFiles(dir, {
      "base/espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\n",
      "base/espalier/ESPALIER.mjs": [
        `export const locked = true;`,
        `export const fold = true;`,
        `export const description = "base root";`,
        `export const guidance = ({ config }) => \`Base for \${config.name}.\`;`,
      ].join("\n") + "\n",
      "base/espalier/src/app.ts.mjs": [
        `import { createTemplate } from ${JSON.stringify(apiUrl)};`,
        `export const optional = true;`,
        `export const description = "base app";`,
        `export const guidance = "Base app rule.";`,
        `export const template = createTemplate(() => "// base\\n");`,
        `export function lint() {}`,
      ].join("\n") + "\n",
      "base/espalier/src/[name].ts.mjs": [
        `export const minMatches = 1;`,
        `export const guidance = "Base dynamic.";`,
      ].join("\n") + "\n",
      "base/espalier/src/[...path]/check.mjs": [
        `export const targets = ["**/*.ts"];`,
        `export const guidance = "Base constraint.";`,
        `export function lint() {}`,
      ].join("\n") + "\n",
      "app/espalier.config.yaml": "name: billing\nextends: ../base\n",
      "app/espalier/ESPALIER.mjs": [
        `export const guidance = "Local domain context.";`,
      ].join("\n") + "\n",
      "app/espalier/src/app.ts.mjs": [
        `export const optional = false;`,
        `export const description = "billing app";`,
        `export const guidance = ({ locked }) => \`Local rule (locked=\${locked}).\`;`,
        `export function lint() {}`,
      ].join("\n") + "\n",
      "app/espalier/src/[name].ts.mjs": [
        `export const minMatches = 2;`,
        `export const guidance = "Local dynamic.";`,
      ].join("\n") + "\n",
      "app/espalier/src/[...path]/check.mjs": [
        `export const guidance = "Local constraint.";`,
        `export function lint() {}`,
      ].join("\n") + "\n",
      "app/src/app.ts": "",
    });

    const repo = await open(undefined, path.join(dir, "app"));
    const rootDoc = repo.espalier.nodes.get("")!;
    assert.equal(rootDoc.fold, true); // inherited because omitted locally
    assert.equal(rootDoc.description, "base root"); // inherited
    assert.equal(rootDoc.body, "Base for billing.\n\nLocal domain context.");
    assert.equal(rootDoc.lockExport, true);
    assert.equal(rootDoc.sources?.length, 2);

    const appNode = repo.espalier.root.children.get("src")!.children.get("app.ts")!;
    const appRule = appNode.rule!;
    assert.equal(appRule.module.optional, false); // tightened
    assert.equal(appRule.module.description, "billing app"); // overridden
    assert.equal(appRule.module.guidance, "Base app rule.\n\nLocal rule (locked=true).");
    assert.ok(appRule.module.template !== null); // inherited base template
    assert.equal(appRule.module.checks?.length, 2);
    assert.equal(appRule.module.sources?.length, 2);

    const dynRule = [...repo.espalier.root.children.get("src")!.children.values()].find((c) => c.segment.dynamic)!.rule!;
    assert.equal(dynRule.module.minMatches, 2);
    assert.equal(dynRule.module.guidance, "Base dynamic.\n\nLocal dynamic.");

    assert.equal(repo.espalier.constraints.length, 1);
    const c = repo.espalier.constraints[0]!;
    assert.deepEqual(c.module.targets, ["**/*.ts"]);
    assert.equal(c.module.guidance, "Base constraint.\n\nLocal constraint.");
    assert.equal(c.module.checks?.length, 2);
  });
});

test("weakening base flags or changing constraint targets/aggregate is refused", async () => {
  const cases: Array<{ name: string; baseFiles: Record<string, string>; appFiles: Record<string, string> }> = [
    {
      name: "unlocking locked base directory",
      baseFiles: { "base/espalier/ESPALIER.mjs": "export const locked = true;\n" },
      appFiles: { "app/espalier/ESPALIER.mjs": "export const locked = false;\n" },
    },
    {
      name: "unfreezing frozen base directory",
      baseFiles: { "base/espalier/ESPALIER.mjs": "export const frozen = true;\n" },
      appFiles: { "app/espalier/ESPALIER.mjs": "export const frozen = false;\n" },
    },
    {
      name: "unsealing sealed base directory",
      baseFiles: { "base/espalier/ESPALIER.mjs": "export const sealed = true;\n" },
      appFiles: { "app/espalier/ESPALIER.mjs": "export const sealed = false;\n" },
    },
    {
      name: "making required base rule optional",
      baseFiles: { "base/espalier/a.ts.mjs": "export const description = 'a';\n" },
      appFiles: { "app/espalier/a.ts.mjs": "export const optional = true;\n" },
    },
    {
      name: "lowering minMatches on base dynamic rule",
      baseFiles: { "base/espalier/[name].ts.mjs": "export const minMatches = 2;\n" },
      appFiles: { "app/espalier/[name].ts.mjs": "export const minMatches = 1;\n" },
    },
    {
      name: "removing abstract on base dynamic rule",
      baseFiles: { "base/espalier/[name].ts.mjs": "export const abstract = true;\n" },
      appFiles: { "app/espalier/[name].ts.mjs": "export const abstract = false;\n" },
    },
    {
      name: "changing targets on base constraint",
      baseFiles: { "base/espalier/[...path]/c.mjs": "export const targets = ['**/*.ts'];\n" },
      appFiles: { "app/espalier/[...path]/c.mjs": "export const targets = ['**/*.js'];\n" },
    },
    {
      name: "changing aggregate on base constraint",
      baseFiles: { "base/espalier/[...path]/c.ts.mjs": "export const aggregate = true;\n" },
      appFiles: { "app/espalier/[...path]/c.ts.mjs": "export const aggregate = false;\n" },
    },
  ];

  for (const entry of cases) {
    await withTemp(async (dir) => {
      writeFiles(dir, {
        "base/espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\n",
        ...entry.baseFiles,
        "app/espalier.config.yaml": "name: app\nextends: ../base\n",
        ...entry.appFiles,
      });
      await assertFailCode(() => open(undefined, path.join(dir, "app")), "layer_weakens_base");
    });
  }
});

test("ESPALIER.MD merges onto base ESPALIER.mjs and canonical directory collisions across layers are caught", async () => {
  await withTemp(async (dir) => {
    writeFiles(dir, {
      "base/espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\n",
      "base/espalier/ESPALIER.mjs": "export const locked = true;\nexport const guidance = 'Base.';\n",
      "base/espalier/src/a.ts.mjs": "export const description = 'a';\n",
      "app/espalier.config.yaml": "name: app\nextends: ../base\n",
      "app/espalier/ESPALIER.MD": "Local markdown.\n",
      "app/src/a.ts": "",
    });
    const repo = await open(undefined, path.join(dir, "app"));
    assert.equal(repo.espalier.nodes.get("")?.body, "Base.\n\nLocal markdown.");
    assert.equal(repo.espalier.nodes.get("")?.lockExport, true);
  });

  await withTemp(async (dir) => {
    writeFiles(dir, {
      "base/espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\n",
      "base/espalier/src/a.ts.mjs": "export const description = 'a';\n",
      "app/espalier.config.yaml": "name: app\nextends: ../base\n",
      "app/espalier/'src'/b.ts.mjs": "export const description = 'b';\n",
    });
    await assertFailCode(() => open(undefined, path.join(dir, "app")), "duplicate_structural_rule");
  });
});
