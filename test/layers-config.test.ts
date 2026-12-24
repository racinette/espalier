// Layered rule tree configuration (`extends`). docs/CONFIG.MD "`extends`".

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../src/config.js";
import { OperationalError } from "../src/errors.js";
import { isDelegated } from "../src/repository.js";

function withTemp(body: (dir: string) => void): void {
  const dir = mkdtempSync(path.join(os.tmpdir(), "espalier-layers-config-"));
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

function assertFailCode(fn: () => unknown, code: string): void {
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof OperationalError, `expected OperationalError, got ${String(err)}`);
    assert.equal(err.code, code, `expected ${code}, got ${err.code}: ${err.message}`);
    return true;
  });
}

test("extends resolves relative directory and file paths, inherits defaults, keeps name and .espalierignore local", () => {
  withTemp((dir) => {
    writeFiles(dir, {
      "framework/espalier.config.yaml": [
        "name: base-framework",
        "root: rules",
        "ignoreFiles:",
        "  - .gitignore",
        "skip:",
        "  - AGENTS.MD",
        "  - helpers/**",
        "addons: ./analysis/base.mjs",
        "build:",
        "  filename: CLAUDE.md",
        "  espalierGuidance: false",
        "lint:",
        "  jobs: 2",
      ].join("\n") + "\n",
      "framework/.espalierignore": "base-ignored/\n",
      "framework/rules/.gitkeep": "",
      "framework/analysis/base.mjs": "export function setup() { return {}; }\n",
      "app/espalier.config.yaml": [
        "name: my-app",
        "extends: ../framework",
      ].join("\n") + "\n",
      "app/.espalierignore": "local-ignored/\n",
    });

    const config = loadConfig(undefined, path.join(dir, "app"));
    assert.equal(config.name, "my-app");
    assert.equal(config.extends, "../framework");
    assert.deepEqual(config.ignoreFiles, [".gitignore"]);
    assert.deepEqual(config.skip, ["AGENTS.MD", "helpers/**"]);
    assert.deepEqual(config.ignore, ["local-ignored/", ""]);
    assert.equal(config.build.filename, "CLAUDE.md");
    assert.equal(config.build.espalierGuidance, false);
    assert.equal(config.lint.jobs, 2);
    assert.equal(config.espalierRoot, "espalier");
    assert.equal(config.layers.length, 2);
    assert.equal(config.layers[0]!.label, "../framework");
    assert.equal(config.layers[0]!.local, false);
    assert.equal(config.layers[0]!.espalierRoot, "rules");
    assert.equal(config.layers[0]!.rulesDir, path.join(dir, "framework", "rules"));
    assert.equal(config.layers[0]!.addon, path.join(dir, "framework", "analysis", "base.mjs"));
    assert.equal(config.layers[1]!.label, "espalier");
    assert.equal(config.layers[1]!.local, true);
    assert.equal(config.layers[1]!.addon, null);
    assert.deepEqual(config.addonPaths, [path.join(dir, "framework", "analysis", "base.mjs")]);

    // Explicit config file path in extends works identically
    writeFiles(dir, {
      "app2/espalier.config.yaml": "extends: ../framework/espalier.config.yaml\n",
    });
    const config2 = loadConfig(undefined, path.join(dir, "app2"));
    assert.equal(config2.name, null);
    assert.equal(config2.layers[0]!.label, "../framework/espalier.config.yaml");
  });
});

test("extends resolves package export specifiers via Node module resolution", () => {
  withTemp((dir) => {
    writeFiles(dir, {
      "app/node_modules/@scope/react-framework/package.json": JSON.stringify({
        name: "@scope/react-framework",
        version: "1.0.0",
        exports: {
          "./espalier": "./espalier.config.yaml",
        },
      }),
      "app/node_modules/@scope/react-framework/espalier.config.yaml": [
        "root: espalier",
        "ignoreFiles: []",
        "skip:",
        "  - AGENTS.MD",
        "addons: ./compiler.mjs",
      ].join("\n") + "\n",
      "app/node_modules/@scope/react-framework/espalier/.gitkeep": "",
      "app/node_modules/@scope/react-framework/compiler.mjs": "export function setup() { return {}; }\n",
      "app/espalier.config.yaml": [
        "name: consumer",
        "extends: \"@scope/react-framework/espalier\"",
        "addons: ./local-addon.mjs",
      ].join("\n") + "\n",
      "app/local-addon.mjs": "export function setup() { return {}; }\n",
    });

    const config = loadConfig(undefined, path.join(dir, "app"));
    assert.equal(config.layers.length, 2);
    assert.equal(config.layers[0]!.label, "@scope/react-framework/espalier");
    assert.equal(config.layers[0]!.local, false);
    assert.equal(config.layers[1]!.local, true);
    assert.deepEqual(config.addonPaths, [
      path.join(dir, "app/node_modules/@scope/react-framework/compiler.mjs"),
      path.join(dir, "app/local-addon.mjs"),
    ]);
  });
});

test("extends chains transitively and preserves per-layer skip and local overrides", () => {
  withTemp((dir) => {
    writeFiles(dir, {
      "core/espalier.config.yaml": [
        "root: rules",
        "ignoreFiles:",
        "  - .gitignore",
        "skip:",
        "  - core-helper.js",
        "addons: ./core-addon.mjs",
        "build:",
        "  filename: AGENTS.MD",
        "  espalierGuidance: false",
      ].join("\n") + "\n",
      "core/rules/.gitkeep": "",
      "company/espalier.config.yaml": [
        "extends: ../core",
        "skip:",
        "  - company-helper.js",
        "addons: ./company-addon.mjs",
        "build:",
        "  filename: CLAUDE.md",
      ].join("\n") + "\n",
      "app/espalier.config.yaml": [
        "name: billing",
        "extends: ../company",
        "ignoreFiles: []",
        "skip: []",
        "lint:",
        "  jobs: 1",
      ].join("\n") + "\n",
    });

    const config = loadConfig(undefined, path.join(dir, "app"));
    assert.equal(config.layers.length, 3);
    assert.deepEqual(
      config.layers.map((l) => ({ label: l.label, skip: l.skip, local: l.local })),
      [
        { label: "../core", skip: ["core-helper.js"], local: false },
        { label: "../company", skip: ["company-helper.js"], local: false },
        { label: "espalier", skip: [], local: true },
      ],
    );
    assert.deepEqual(config.ignoreFiles, []);
    assert.equal(config.build.filename, "CLAUDE.md");
    assert.equal(config.build.espalierGuidance, false);
    assert.equal(config.lint.jobs, 1);
    assert.deepEqual(config.addonPaths, [
      path.join(dir, "core/core-addon.mjs"),
      path.join(dir, "company/company-addon.mjs"),
    ]);
  });
});

test("extends rejects cycles, missing targets, absolute paths, and non-directory local root", () => {
  withTemp((dir) => {
    writeFiles(dir, {
      "a/espalier.config.yaml": "extends: ../b\n",
      "b/espalier.config.yaml": "extends: ../a\n",
    });
    assertFailCode(() => loadConfig(undefined, path.join(dir, "a")), "extends_cycle");

    writeFiles(dir, {
      "missing/espalier.config.yaml": "extends: ../does-not-exist\n",
    });
    assertFailCode(() => loadConfig(undefined, path.join(dir, "missing")), "extends_not_found");

    writeFiles(dir, {
      "empty-dir/placeholder": "",
      "no-config/espalier.config.yaml": "extends: ../empty-dir\n",
    });
    assertFailCode(() => loadConfig(undefined, path.join(dir, "no-config")), "extends_not_found");

    writeFiles(dir, {
      "missing-pkg/espalier.config.yaml": "extends: \"@no-such-scope/no-such-pkg/espalier\"\n",
    });
    assertFailCode(() => loadConfig(undefined, path.join(dir, "missing-pkg")), "extends_not_found");

    writeFiles(dir, {
      "abs/espalier.config.yaml": `extends: ${JSON.stringify(path.join(dir, "a"))}\n`,
    });
    assertFailCode(() => loadConfig(undefined, path.join(dir, "abs")), "config_invalid_value");

    writeFiles(dir, {
      "base/espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\n",
      "base/espalier/.gitkeep": "",
      "bad-root/espalier.config.yaml": "extends: ../base\n",
      "bad-root/espalier": "i am a file, not a directory\n",
    });
    assertFailCode(() => loadConfig(undefined, path.join(dir, "bad-root")), "espalier_root_missing");
  });
});

test("nested espalier with extends stays independent from parent", () => {
  withTemp((dir) => {
    writeFiles(dir, {
      "base/espalier.config.yaml": "root: espalier\nignoreFiles: []\nskip: []\n",
      "base/espalier/.gitkeep": "",
      "repo/espalier.config.yaml": "name: parent\nroot: espalier\nignoreFiles: []\nskip: []\n",
      "repo/espalier/.gitkeep": "",
      "repo/packages/web/espalier.config.yaml": "name: web\nextends: ../../../base\n",
    });

    const parent = loadConfig(undefined, path.join(dir, "repo"));
    const child = loadConfig(undefined, path.join(dir, "repo/packages/web"));
    assert.equal(parent.extends, null);
    assert.equal(parent.layers.length, 1);
    assert.equal(child.extends, "../../../base");
    assert.equal(child.layers.length, 2);
    assert.equal(isDelegated(path.join(dir, "repo/packages/web")), true);
  });
});

test("a project that names its own release keeps the base's lint.jobs", () => {
  withTemp((dir) => {
    writeFiles(dir, {
      "base/espalier.config.yaml": "ignoreFiles: []\nskip: []\nlint:\n  jobs: 2\n  released: base-v*\n",
      "base/espalier/ESPALIER.mjs": "",
      "app/espalier.config.yaml": "extends: ../base\nlint:\n  released: v*\n",
    });
    assert.deepEqual(loadConfig(undefined, path.join(dir, "app")).lint, { jobs: 2, released: "v*" });
    writeFiles(dir, { "app/espalier.config.yaml": "extends: ../base\n" });
    assert.deepEqual(loadConfig(undefined, path.join(dir, "app")).lint, { jobs: 2, released: null });
  });
});
