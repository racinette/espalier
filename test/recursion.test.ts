// Recursive directories, docs/MATCHING.MD "Recursive directories". Fixtures
// pin ownership, occupancy and every rejection; these tests reach what a
// fixture cannot see: how the segment parses, the captures each check in an
// inherited chain receives, the seal a contract's subdirectory keys by, and
// what create, guard, explain and build do with a contract that loops.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { check } from "../src/api.js";
import { fileSeals, isOwnership } from "../src/match.js";
import { canonicalName, captureNames, matchSegment, parseSegment, parseStructuralLeaf, trieKey } from "../src/pattern.js";
import { open } from "../src/repository.js";

const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
const api = pathToFileURL(fileURLToPath(new URL("../src/api.js", import.meta.url))).href;

function run(root: string, args: string[]) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: "utf8" });
  if (result.error) throw result.error;
  return result;
}

async function scratch(body: (root: string, put: (name: string, contents?: string) => void) => void | Promise<void>): Promise<void> {
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-recursion-"));
  const put = (name: string, contents = "export {};\n"): void => {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), contents);
  };
  try {
    put("espalier.config.yaml", "ignoreFiles: []\nskip: []\n");
    await body(root, put);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** The four-file endpoint contract of docs/MATCHING.MD "Recursive directories". */
function endpoints(put: (name: string, contents?: string) => void): void {
  put("espalier/routes/[segment]+/ESPALIER.mjs", 'export const description = "an endpoint";\n');
  for (const name of ["schema", "queries", "present", "route"]) {
    put(`espalier/routes/[segment]+/${name}.ts.mjs`, `export const description = "the ${name}";\n`);
  }
}

test("only a placeholder followed by + repeats the segment", () => {
  const step = parseSegment("[segment]+", "test");
  assert.equal(step.repeat, true);
  assert.equal(step.dynamic, true);
  assert.deepEqual(captureNames(step), ["segment"]);
  assert.equal(canonicalName(step), "[segment]+");
  // The mask or style inside the brackets applies to each step on its own.
  const kebab = parseSegment("[segment@kebab]+", "test");
  assert.equal(kebab.repeat, true);
  assert.deepEqual(matchSegment(kebab, "order-history"), { segment: "order-history" });
  assert.equal(matchSegment(kebab, "OrderHistory"), null);
  assert.equal(parseSegment("[segment=k+]+", "test").repeat, true);
  // Anywhere else a + is literal text.
  for (const literal of ["[name]x+", "x[name]+", "[name]'+'", "[name](draft)", "{name}+"]) {
    assert.notEqual(parseSegment(literal, "test").repeat, true, literal);
  }
  assert.deepEqual(matchSegment(parseSegment("[name]x+", "test"), "ax+"), { name: "a" });
  // A filename's stem is never a repetition: `[name]+.ts` names files ending in `+.ts`.
  const file = parseStructuralLeaf("[name]+.ts", "test");
  assert.notEqual(file.repeat, true);
  assert.deepEqual(matchSegment(file, "a+.ts"), { name: "a" });
  // A step is a node of its own, never merged with a one-level sibling.
  assert.notEqual(trieKey(step), trieKey(parseSegment("[segment]", "test")));
});

test("a count or range after a whole-segment placeholder is refused", () => {
  for (const source of ["[segment](0..)", "[segment](1..)", "[segment](2..4)", "[segment](3)"]) {
    assert.throws(() => parseSegment(source, "test"), { code: "malformed_placeholder" }, source);
  }
});

test("each check in an inherited chain gets the steps the walk matched, not a position", async () => {
  await scratch(async (root, put) => {
    // A named instance of a dynamic directory whose contract holds a recursive one.
    const report = (label: string) => `export function lint({ captures, emit }) { emit({ code: "${label}", message: JSON.stringify(captures), severity: "info" }); }\n`;
    put("espalier/[app]/routes/[segment]+/route.ts.mjs", report("base"));
    put("espalier/shop/ESPALIER.mjs", 'export const instanceOf = "../[app]";\n');
    put("espalier/shop/routes/[segment]+/route.ts.mjs", report("local"));
    put("shop/routes/cart/items/route.ts");
    const issues = await check({ cwd: root, jobs: 1 });
    const seen = Object.fromEntries(issues.map((issue) => [issue.code, JSON.parse(issue.message)]));
    assert.deepEqual(seen["base"], { app: "shop", segment: ["cart", "items"] });
    assert.deepEqual(seen["local"], { app: "shop", segment: ["cart", "items"] });
  });
});

test("a sealed subdirectory of the contract is one collection per real directory", async () => {
  await scratch(async (root, put) => {
    endpoints(put);
    put("espalier/routes/[segment]+/components/[name].ts.mjs");
    put("espalier/routes/[segment]+/components/ESPALIER.mjs", "export const sealed = true;\n");
    const repository = await open(undefined, root);
    const target = "routes/markets/btc/components/chart.ts";
    const owner = repository.resolve(target);
    assert.ok(isOwnership(owner));
    assert.equal(owner.instance, "routes/markets/btc");
    assert.deepEqual(fileSeals(repository.espalier, target, owner).map((seal) => seal.key), ["directory routes/markets/btc/components"]);
  });
});

test("create derives the array capture for a file, and writes an instance's required files for a directory", async () => {
  await scratch(async (root, put) => {
    endpoints(put);
    put("espalier/routes/[segment]+/route.ts.mjs", `import { createTemplate } from ${JSON.stringify(api)};
export const template = createTemplate(({ captures }) => "// " + JSON.stringify(captures.segment) + "\\n");
`);
    const file = run(root, ["create", "routes/markets/btc/route.ts"]);
    assert.equal(file.status, 0, file.stdout + file.stderr);
    assert.equal(readFileSync(path.join(root, "routes/markets/btc/route.ts"), "utf8"), '// ["markets","btc"]\n');

    const directory = run(root, ["create", "routes/referrals/hops/"]);
    assert.equal(directory.status, 0, directory.stdout + directory.stderr);
    for (const name of ["schema", "queries", "present", "route"]) {
      assert.ok(existsSync(path.join(root, `routes/referrals/hops/${name}.ts`)), name);
    }
    // Nothing was created for the directories on the way: they are path.
    assert.equal(existsSync(path.join(root, "routes/referrals/route.ts")), false);
    assert.equal(existsSync(path.join(root, "routes/route.ts")), false);
  });
});

test("guard refuses a repository path beneath a recursive directory", async () => {
  await scratch(async (root, put) => {
    endpoints(put);
    for (const name of ["schema", "queries", "present", "route"]) put(`routes/markets/btc/${name}.ts`);
    const before = readFileSync(path.join(root, "espalier/routes/[segment]+/route.ts.mjs"), "utf8");
    for (const target of ["routes/markets/btc/route.ts", "routes/markets/"]) {
      const guarded = run(root, ["guard", "--freeze", target]);
      assert.equal(guarded.status, 2, guarded.stdout + guarded.stderr);
      assert.match(guarded.stdout + guarded.stderr, /guard_unknown_target/);
    }
    assert.equal(existsSync(path.join(root, "espalier/routes/markets")), false);
    assert.equal(readFileSync(path.join(root, "espalier/routes/[segment]+/route.ts.mjs"), "utf8"), before);
  });
});

test("explain answers an unowned file beneath the contract as a file", async () => {
  await scratch(async (root, put) => {
    endpoints(put);
    put("routes/markets/notes.md", "notes\n");
    const explained = run(root, ["explain", "routes/markets/notes.md", "--format", "jsonl"]);
    assert.equal(explained.status, 1, explained.stdout + explained.stderr);
    const answer = JSON.parse(explained.stdout);
    assert.equal(answer.path, "routes/markets/notes.md");
    assert.equal(answer.recognized, "routes/[segment]+");
    assert.deepEqual(answer.captures, { segment: ["markets"] });
  });
});

test("build states a recursive contract once, and check agrees with what it wrote", async () => {
  await scratch(async (root, put) => {
    endpoints(put);
    for (const name of ["schema", "queries", "present", "route"]) put(`routes/markets/btc/${name}.ts`);
    const built = run(root, ["build"]);
    assert.equal(built.status, 0, built.stdout + built.stderr);
    const document = readFileSync(path.join(root, "routes/AGENTS.MD"), "utf8");
    // The contract and its children once each, in the map of the directory that holds it.
    assert.equal(document.match(/\[segment\]\+\//g)?.length, 1, document);
    for (const name of ["schema", "queries", "present", "route"]) {
      assert.equal(document.match(new RegExp(`${name}\\.ts`, "g"))?.length, 1, name);
    }
    assert.equal(run(root, ["build", "--check"]).status, 0);
  });
});
