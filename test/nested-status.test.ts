// Whether an espalier is nested. docs/CONFIG.MD "Suppressing discovery" and
// docs/cli/build/README.MD "Nested espaliers".
//
// The parent decides by walking its tree and finding the child's config; the
// child decides by asking its nearest enclosing espalier the same question
// along one path. A fixture cannot see the disagreement this guards against:
// the harness always runs from the fixture root, where the parent's own walk
// answers, and the bug was the child answering differently when built from
// inside. So these run `build` from both places and compare, and pin the two
// decisions to each other directly over one tree holding every way a child
// can be excluded.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { isDelegated, open } from "../src/repository.js";

const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
const config = "root: espalier\nignoreFiles: []\nskip: []\n";
const gitignored = "root: espalier\nignoreFiles:\n  - .gitignore\nskip: []\n";
const rule = 'export const description = "source"; export const guidance = "Source."; export function lint() {}\n';

function write(root: string, at: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, at)), { recursive: true });
  writeFileSync(path.join(root, at), text);
}

/** An espalier at `at` with one rule and the file it owns. */
function project(root: string, at: string, text = config): void {
  const inside = at === "" ? "" : `${at}/`;
  write(root, `${inside}espalier.config.yaml`, text);
  write(root, `${inside}espalier/main.ts.mjs`, rule);
  write(root, `${inside}main.ts`, "export {};\n");
}

function run(cwd: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
  assert.ifError(result.error);
  return result;
}

function scratch(body: (root: string) => void): void {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "espalier-nested-status-")));
  try {
    body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function document(root: string, at: string): string {
  return readFileSync(path.join(root, at, "AGENTS.MD"), "utf8");
}

function assertStandalone(text: string): void {
  assert.match(text, /## Working with Espalier/);
  assert.doesNotMatch(text, /## Governance boundary/);
}

function assertNested(text: string): void {
  assert.match(text, /## Governance boundary/);
  assert.doesNotMatch(text, /## Working with Espalier/);
}

/**
 * The root build does not reach the child, and the child built from inside is
 * standalone.
 */
function assertExcluded(root: string, child: string): void {
  const fromRoot = run(root, "build");
  assert.equal(fromRoot.status, 0, fromRoot.stdout + fromRoot.stderr);
  assert.equal(existsSync(path.join(root, child, "AGENTS.MD")), false, "the root build skips the child");

  const fromChild = run(path.join(root, child), "build");
  assert.equal(fromChild.status, 0, fromChild.stdout + fromChild.stderr);
  assertStandalone(document(root, child));
}

/** Built from the root and from inside, the child is nested and says so identically. */
function assertIncluded(root: string, child: string): void {
  const fromRoot = run(root, "build");
  assert.equal(fromRoot.status, 0, fromRoot.stdout + fromRoot.stderr);
  const outer = document(root, child);
  assertNested(outer);

  rmSync(path.join(root, child, "AGENTS.MD"));
  const fromChild = run(path.join(root, child), "build");
  assert.equal(fromChild.status, 0, fromChild.stdout + fromChild.stderr);
  assert.equal(document(root, child), outer);
  assert.equal(run(root, "build", "--check").status, 0);
}

test("a child the root .espalierignore excludes by directory is standalone", () => {
  scratch((root) => {
    project(root, "");
    project(root, "app");
    write(root, ".espalierignore", "app/\n");
    assertExcluded(root, "app");
  });
});

test("a child whose config file alone is ignored is standalone", () => {
  scratch((root) => {
    project(root, "");
    project(root, "app");
    write(root, ".espalierignore", "app/espalier.config.yaml\n");
    const fromRoot = run(root, "build");
    assert.equal(fromRoot.status, 0, fromRoot.stdout + fromRoot.stderr);
    assert.doesNotMatch(fromRoot.stdout, /app\/AGENTS\.MD/);

    const fromChild = run(path.join(root, "app"), "build");
    assert.equal(fromChild.status, 0, fromChild.stdout + fromChild.stderr);
    assertStandalone(document(root, "app"));
  });
});

test("a child a nested .espalierignore excludes is standalone", () => {
  scratch((root) => {
    project(root, "");
    project(root, "packages/app");
    write(root, "packages/.espalierignore", "app/\n");
    assertExcluded(root, "packages/app");
  });
});

test("a nested .espalierignore hidden by .gitignore excludes nothing", () => {
  scratch((root) => {
    project(root, "", gitignored);
    project(root, "packages/app");
    write(root, ".gitignore", "packages/.espalierignore\n");
    write(root, "packages/.espalierignore", "app/\n");
    assertIncluded(root, "packages/app");
  });
});

test("a child a .gitignore named in ignoreFiles hides is standalone", () => {
  scratch((root) => {
    project(root, "", gitignored);
    project(root, "app");
    write(root, ".gitignore", "app/\n");
    assertExcluded(root, "app");
  });
});

test("a child a nested .gitignore hides is standalone", () => {
  scratch((root) => {
    project(root, "", gitignored);
    project(root, "packages/app");
    write(root, ".gitignore", "");
    write(root, "packages/.gitignore", "app/\n");
    assertExcluded(root, "packages/app");
  });
});

test("a child nothing excludes is nested, from the root and from inside alike", () => {
  scratch((root) => {
    project(root, "");
    project(root, "app");
    write(root, ".espalierignore", "other/\n");
    assertIncluded(root, "app");
  });
});

test("the nearest enclosing espalier decides, not one further up", () => {
  scratch((root) => {
    project(root, "");
    project(root, "mid");
    project(root, "mid/app");

    // The grandparent excludes the path, but it never reaches it: `mid` is its
    // child, and `mid` delegates `app`.
    write(root, ".espalierignore", "mid/app/\n");
    assertIncluded(root, "mid/app");

    // The grandparent includes everything, and `mid` excludes `app`.
    write(root, ".espalierignore", "");
    write(root, "mid/.espalierignore", "app/\n");
    rmSync(path.join(root, "mid", "app", "AGENTS.MD"));
    assertExcluded(root, "mid/app");
  });
});

const invalid = "root: [espalier\n";

test("a config ignored as data is not asked; the espalier that ignored it decides", () => {
  scratch((root) => {
    project(root, "");
    write(root, ".espalierignore", "mid/espalier.config.yaml\n");
    // Invalid, and never read: the root decides that it is content.
    write(root, "mid/espalier.config.yaml", invalid);
    project(root, "mid/app");
    assertIncluded(root, "mid/app");
  });
});

test("a valid config ignored as data is not asked either", () => {
  scratch((root) => {
    project(root, "");
    write(root, ".espalierignore", "mid/espalier.config.yaml\n");
    // `mid` would hide `app` through an ignore file only its own configuration
    // names. A nested .espalierignore would not do: the root's walk reads that
    // too, and would exclude `app` itself.
    write(root, "mid/espalier.config.yaml", "root: espalier\nignoreFiles:\n  - .hide\nskip: []\n");
    write(root, "mid/.hide", "app/\n");
    write(root, "mid/espalier/main.ts.mjs", rule);
    project(root, "mid/app");
    assertIncluded(root, "mid/app");
  });
});

test("a config whose whole directory is ignored is an espalier, and is asked", () => {
  scratch((root) => {
    project(root, "");
    write(root, ".espalierignore", "mid/\n");
    write(root, "mid/espalier.config.yaml", invalid);
    project(root, "mid/app");

    assert.equal(run(root, "build").status, 0);
    const result = run(path.join(root, "mid", "app"), "build", "--format", "jsonl");
    assert.equal(result.status, 2, result.stdout + result.stderr);
    const failure = JSON.parse(result.stdout.trim()) as { code: string; message: string };
    assert.equal(failure.code, "config_malformed");
    assert.ok(failure.message.includes(path.join(root, "mid", "espalier.config.yaml")), failure.message);
    assert.equal(existsSync(path.join(root, "mid", "app", "AGENTS.MD")), false);

    // Valid, it delegates `app` like any other parent.
    project(root, "mid");
    assertIncluded(path.join(root, "mid"), "app");
  });
});

test("stacked data configs pass the question to the espalier above both", () => {
  scratch((root) => {
    project(root, "");
    write(root, ".espalierignore", "a/espalier.config.yaml\na/b/espalier.config.yaml\n");
    write(root, "a/espalier.config.yaml", invalid);
    write(root, "a/b/espalier.config.yaml", invalid);
    project(root, "a/b/c");
    assertIncluded(root, "a/b/c");
  });
});

test("an enclosing configuration that cannot be read refuses the build", () => {
  scratch((root) => {
    project(root, "");
    project(root, "app");
    const enclosing = path.join(root, "espalier.config.yaml");

    write(root, "espalier.config.yaml", "root: [espalier\n");
    let result = run(path.join(root, "app"), "build", "--format", "jsonl");
    assert.equal(result.status, 2, result.stdout + result.stderr);
    let failure = JSON.parse(result.stdout.trim()) as { code: string; message: string };
    assert.equal(failure.code, "config_malformed");
    assert.ok(failure.message.includes(enclosing), failure.message);
    assert.match(failure.message, /enclosing espalier's configuration .* could not be read while deciding whether this espalier is nested/);
    assert.equal(existsSync(path.join(root, "app", "AGENTS.MD")), false);

    write(root, "espalier.config.yaml", gitignored);
    result = run(path.join(root, "app"), "build", "--format", "jsonl");
    assert.equal(result.status, 2, result.stdout + result.stderr);
    failure = JSON.parse(result.stdout.trim()) as { code: string; message: string };
    assert.equal(failure.code, "ignore_file_missing");
    assert.ok(failure.message.includes(enclosing), failure.message);
    assert.equal(existsSync(path.join(root, "app", "AGENTS.MD")), false);
  });
});

test("the child's answer is the parent's walk, over every way to exclude one", async () => {
  {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "espalier-nested-agree-")));
    try {
      // `skip` lets the espalier root hold a config, which is then the one
      // place no walk looks for a child.
      project(root, "", gitignored.replace("skip: []", "skip:\n  - inside/espalier.config.yaml"));
      write(root, ".espalierignore", [
        "dir-ignored/",
        "file-ignored/espalier.config.yaml",
        "data/espalier.config.yaml",
        "ignored-alias",
      ].join("\n"));
      write(root, ".gitignore", [
        "hidden/",
        "hidden-nested/.espalierignore",
        "negated/*",
        "!negated/kept/",
      ].join("\n"));
      write(root, "nested-ignore/.espalierignore", "x/\n");
      write(root, "hidden-nested/.espalierignore", "x/\n");
      write(root, "nested-gitignore/.gitignore", "x/\n");
      write(root, "own/.espalierignore", "espalier.config.yaml\n");
      // Visibility is loaded first, so a directory's own .gitignore can hide
      // its .espalierignore.
      write(root, "ordered/.gitignore", ".espalierignore\n");
      write(root, "ordered/.espalierignore", "x/\n");

      const children = [
        "plain",
        "deep/one/two",
        "dir-ignored",
        "file-ignored",
        "hidden",
        "nested-ignore/x",
        "hidden-nested/x",
        "nested-gitignore/x",
        "negated/kept",
        "negated/dropped",
        "own",
        "data",
        "data/real",
        "ordered/x",
        "espalier/inside",
      ];
      for (const child of children) write(root, `${child}/espalier.config.yaml`, config);
      // Content to the root, so never read, and the real child beneath it is
      // the root's.
      write(root, "data/espalier.config.yaml", invalid);
      symlinkSync("plain", path.join(root, "alias"), "dir");
      symlinkSync("plain", path.join(root, "ignored-alias"), "dir");

      const discovered = (await open(undefined, root)).children;
      for (const child of [...children, "alias", "ignored-alias"]) {
        assert.equal(isDelegated(path.join(root, child)), discovered.includes(child), child);
      }
      // Both outcomes are exercised, or agreement would be vacuous.
      assert.deepEqual(discovered, ["alias", "data/real", "deep/one/two", "hidden-nested/x", "negated/kept", "ordered/x", "plain"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});
