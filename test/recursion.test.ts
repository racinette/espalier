// Recursive directories, docs/MATCHING.MD "Recursive directories", and their
// declarations at depth, docs/INSTANCES.MD "Declaring an instance at depth".
// Fixtures pin ownership, occupancy, declarations and every rejection; these
// tests reach what a fixture cannot see: how the segment parses, the captures
// each check in an inherited chain receives, which directory module decides a
// freeze and which collections a file's seals make, a change judged against a
// base revision, locks, constraints beneath a contract reached through a
// placeholder or scoped to one instance, and what create, guard, unguard,
// explain and build do with a contract that loops. Under `[name](0..)` they
// also reach the parent as a level: the order of its directory statements,
// declared or not, create and guard at depth zero, what explain requires of a
// parent that is not an instance, a contract at the project root, declared
// and abstract, and a named instance of a directory that holds one. Ways back,
// `{name}+` and `{name}(0..)`, reach what fixtures cannot see: which directory
// module decides a freeze or seal beneath a slot, guard at a slot's real path,
// the captures create passes a template, explain's sentence for a slot under
// either repetition, and a way back whose repetition differs from its
// contract's. A contract's reference implementation is one of its instances,
// however it is one, and an ordinary placeholder directory's a directory it
// matches, beneath a contract however its instance is reached; explain and create say nothing is required of an instance when the
// contract requires no file. create refuses a name with an extension that
// would become a level unless it is written with a trailing slash, and build
// tags a named level with its contract wherever the layout shows it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { check } from "../src/api.js";
import { directoryFrozen } from "../src/compile.js";
import { fileFrozen, fileSeals, isOwnership } from "../src/match.js";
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

test("a count or range after a whole-segment placeholder is refused, except none or more", () => {
  for (const source of ["[segment](1..)", "[segment](2..4)", "[segment](3)", "[segment](..3)", "[segment](0..1)"]) {
    assert.throws(() => parseSegment(source, "test"), { code: "malformed_placeholder" }, source);
  }
  const zero = parseSegment("[segment](0..)", "test");
  assert.equal(zero.repeat, true);
  assert.equal(zero.zero, true);
  assert.equal(canonicalName(zero), "[segment](0..)");
  assert.equal(canonicalName(parseSegment("[segment@kebab](0..)", "test")), "[segment@kebab](0..)");
  assert.deepEqual(matchSegment(zero, "blog"), { segment: "blog" });
  // One more step and none or more are two contracts, never one node.
  assert.notEqual(trieKey(zero), trieKey(parseSegment("[segment]+", "test")));
  // Anywhere else the range is text.
  for (const literal of ["x[name](0..)", "[name](0..)x", "[name]'(0..)'"]) {
    assert.notEqual(parseSegment(literal, "test").repeat, true, literal);
  }
  assert.deepEqual(matchSegment(parseSegment("x[name](0..)", "test"), "xa(0..)"), { name: "a" });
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

test("a constraint beneath a contract reached through a placeholder captures it, and runs per instance whatever the scope", async () => {
  await scratch(async (root, put) => {
    const report = (label: string) => `export function lint({ captures, matches, emit }) { emit({ code: "${label}", message: JSON.stringify(matches?.map((match) => match.path) ?? captures), severity: "info" }); }\n`;
    put("espalier/[app]/routes/[segment]+/route.ts.mjs");
    put("espalier/[app]/routes/[segment]+/schema.ts.mjs");
    put("espalier/[app]/routes/[segment]+/[...path]/each.ts.mjs", report("each"));
    put("espalier/[app]/routes/[segment]+/[...path]/together.mjs", `export const aggregate = true;\nexport const targets = ["*.ts"];\n${report("together")}`);
    for (const at of ["shop/routes/cart", "shop/routes/cart/items", "admin/routes/users"]) {
      put(`${at}/route.ts`);
      put(`${at}/schema.ts`);
    }
    const issues = await check({ cwd: root, jobs: 1 });
    const seen = (code: string) => issues.filter((issue) => issue.code === code).map((issue) => `${issue.path} ${issue.message}`).sort();
    assert.deepEqual(seen("each").filter((line) => line.includes("/route.ts")), [
      'admin/routes/users/route.ts {"app":"admin","segment":["users"],"path":[]}',
      'shop/routes/cart/items/route.ts {"app":"shop","segment":["cart","items"],"path":[]}',
      'shop/routes/cart/route.ts {"app":"shop","segment":["cart"],"path":[]}',
    ]);
    assert.deepEqual(seen("together"), [
      'admin/routes/users/ ["admin/routes/users/route.ts","admin/routes/users/schema.ts"]',
      'shop/routes/cart/ ["shop/routes/cart/route.ts","shop/routes/cart/schema.ts"]',
      'shop/routes/cart/items/ ["shop/routes/cart/items/route.ts","shop/routes/cart/items/schema.ts"]',
    ]);
    // A scoped run reaches the instances its scope touches, each with its whole group.
    const scoped = await check({ cwd: root, jobs: 1, paths: [path.join(root, "shop/routes/cart/items/route.ts")] });
    assert.deepEqual(scoped.filter((issue) => issue.code === "together").map((issue) => `${issue.path} ${issue.message}`), [
      'shop/routes/cart/items/ ["shop/routes/cart/items/route.ts","shop/routes/cart/items/schema.ts"]',
    ]);
  });
});

test("a constraint beneath the contract reaches no file owned beside it, and its reference implementation is checked per instance", async () => {
  await scratch(async (root, put) => {
    endpoints(put);
    put("espalier/routes/admin/index.ts.mjs");
    put("espalier/routes/[segment]+/[...path]/typed.ts.mjs", 'export const referenceImplementation = "routes/orders/route.ts";\nexport function lint({ emit }) { emit({ code: "typed", message: "ran", severity: "info" }); }\n');
    for (const name of ["schema", "queries", "present", "route"]) put(`routes/orders/${name}.ts`);
    put("routes/admin/index.ts");
    const issues = await check({ cwd: root, jobs: 1 });
    assert.deepEqual(issues.filter((issue) => issue.code === "typed").map((issue) => issue.path).sort(), [
      "routes/orders/present.ts", "routes/orders/queries.ts", "routes/orders/route.ts", "routes/orders/schema.ts",
    ]);
    // A reference outside every instance is not covered by the rule.
    put("espalier/routes/[segment]+/[...path]/typed.ts.mjs", 'export const referenceImplementation = "routes/admin/index.ts";\n');
    await assert.rejects(check({ cwd: root, jobs: 1 }), { code: "invalid_reference_implementation" });
  });
});

test("a recursive contract's reference implementation is one of its instances, however it is one", async () => {
  await scratch(async (root, put) => {
    put("espalier/app/[segment](0..)/page.tsx.mjs", "export const optional = true;\n");
    put("espalier/app/[segment](0..)/@[slot]/default.tsx.mjs");
    put("espalier/app/[segment](0..)/@[slot]/{segment}(0..)/ESPALIER.mjs");
    put("espalier/app/docs/ESPALIER.mjs", 'export const instanceOf = "[segment](0..)";\n');
    put("app/page.tsx");
    put("app/blog/page.tsx");
    put("app/blog/@side/default.tsx");
    put("app/blog/@side/page.tsx");
    put("app/docs/notes/page.tsx");
    const reference = (value: string): void => put("espalier/app/[segment](0..)/ESPALIER.mjs", `export const referenceImplementation = ${JSON.stringify(value)};\n`);
    // Occupied, without and with its trailing slash; the parent, occupied;
    // a level reached through a way back; one declared, which holds only a
    // deeper instance.
    for (const value of ["app/blog", "app/blog/", "app/", "app/blog/@side/", "app/docs/"]) {
      reference(value);
      await open(undefined, root);
    }
    // A leaf rule beneath the contract names a file it owns at depth.
    put("espalier/app/[segment](0..)/page.tsx.mjs", 'export const optional = true;\nexport const referenceImplementation = "app/blog/@side/page.tsx";\n');
    await open(undefined, root);
    put("espalier/app/[segment](0..)/page.tsx.mjs", 'export const optional = true;\nexport const referenceImplementation = "app/blog/@side/default.tsx";\n');
    await assert.rejects(open(undefined, root), { code: "invalid_reference_implementation" });
  });
});

test("an ordinary placeholder directory's reference implementation is a directory it matches, or a named instance of it", async () => {
  await scratch(async (root, put) => {
    put("espalier/clients/[provider]/client.ts.mjs");
    put("espalier/clients/stripe/ESPALIER.mjs", 'export const instanceOf = "../[provider]";\n');
    put("clients/adyen/client.ts");
    put("clients/stripe/client.ts");
    for (const value of ["clients/adyen/", "clients/stripe"]) {
      put("espalier/clients/[provider]/ESPALIER.mjs", `export const referenceImplementation = ${JSON.stringify(value)};\n`);
      await open(undefined, root);
    }
    const built = run(root, ["build"]);
    assert.equal(built.status, 0, built.stdout + built.stderr);
    assert.match(readFileSync(path.join(root, "clients/AGENTS.MD"), "utf8"), /## `\[provider\]\/`[^\n]*\n\nReference implementation: clients\/stripe\/\n/);
    const explained = run(root, ["explain", "clients/adyen/"]);
    assert.match(explained.stdout, /\n  Reference implementation\n    clients\/stripe\/\n/);
  });
});

test("a placeholder directory beneath a recursive contract takes a reference it governs, however the walk reached its instance", async () => {
  await scratch(async (root, put) => {
    put("espalier/app/[segment](0..)/page.tsx.mjs", "export const optional = true;\n");
    put("espalier/app/[segment](0..)/_[private]/[file].ts.mjs");
    put("espalier/app/[segment](0..)/@[slot]/default.tsx.mjs");
    put("espalier/app/[segment](0..)/@[slot]/{segment}(0..)/ESPALIER.mjs");
    put("espalier/app/blog/ESPALIER.mjs", 'export const description = "a named level";\n');
    put("espalier/app/docs/ESPALIER.mjs", 'export const instanceOf = "[segment](0..)";\n');
    put("app/page.tsx");
    put("app/dashboard/@side/default.tsx");
    for (const at of ["app/_lib", "app/blog/_lib", "app/docs/_lib", "app/dashboard/@side/_lib"]) put(`${at}/format.ts`);
    const reference = (value: string): void => put("espalier/app/[segment](0..)/_[private]/ESPALIER.mjs", `export const referenceImplementation = ${JSON.stringify(value)};\n`);
    // Directly, at depth zero; through a named level; in a declared
    // instance; through a way back.
    for (const value of ["app/_lib/", "app/blog/_lib/", "app/docs/_lib/", "app/dashboard/@side/_lib/"]) {
      reference(value);
      await open(undefined, root);
    }
    // A step of the contract is not a directory `_[private]/` matches.
    reference("app/blog/");
    await assert.rejects(open(undefined, root), { code: "invalid_reference_implementation", message: /"app\/blog\/" is not a directory this rule matches/ });
  });
});

test("explain and create say an instance needs nothing when the contract requires no file", async () => {
  await scratch(async (root, put) => {
    put("espalier/routes/[segment]+/route.ts.mjs", "export const optional = true;\n");
    put("routes/orders/history/route.ts");
    const explained = run(root, ["explain", "routes/orders/"]);
    assert.match(explained.stdout, /becomes\s+an\s+instance\s+once\s+it\s+holds\s+one\s+of\s+the\s+contract's\s+files;\s+none\s+of\s+them\s+is\s+required\./);
    assert.doesNotMatch(explained.stdout, /every\s+file the contract requires/);
    const help = run(root, ["create", "routes/orders/route.ts", "help"]);
    assert.match(help.stdout, /in routes\/orders\/, which this file makes an instance of routes\/\[segment\]\+\/;\n  none of the contract's files is required\n/);
    assert.doesNotMatch(help.stdout, /every file the contract requires/);
    // A required leaf brings the sentences back.
    put("espalier/routes/[segment]+/route.ts.mjs");
    assert.match(run(root, ["explain", "routes/orders/"]).stdout, /which\s+then\s+needs\s+every\s+file\s+the\s+contract\s+requires/);
    assert.match(run(root, ["create", "routes/orders/route.ts", "help"]).stdout, /an instance needs every file the contract requires/);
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

test("create help beneath a contract names the instance a file makes, and a directory's instance", async () => {
  await scratch(async (root, put) => {
    endpoints(put);
    put("espalier/routes/referrals/ESPALIER.mjs", 'export const instanceOf = "[segment]+";\nexport const description = "referrals";\n');
    for (const name of ["schema", "queries", "present", "route"]) put(`routes/referrals/${name}.ts`);
    const help = (target: string): string => {
      const result = run(root, ["create", target, "help"]);
      assert.equal(result.status, 0, result.stdout + result.stderr);
      return result.stdout;
    };
    // A file in a directory nothing occupies yet makes it an instance, which needs the rest.
    const fresh = help("routes/orders/history/route.ts");
    assert.match(fresh, /Owned by:\n  routes\/\[segment\]\+\/route\.ts — the route\n  in routes\/orders\/history\/, which this file makes an instance of routes\/\[segment\]\+\/;\n  an instance needs every file the contract requires, and\n  `espalier create routes\/orders\/history\/` writes them together\n/);
    // A file in a declared instance names the declaration.
    rmSync(path.join(root, "routes/referrals/route.ts"));
    assert.match(help("routes/referrals/route.ts"), /\n  in routes\/referrals\/, an instance of routes\/\[segment\]\+\/, declared in espalier\/routes\/referrals\/ESPALIER\.mjs\n/);
    // One the contract's files already occupy is an instance as it stands.
    put("routes/referrals/hops/route.ts");
    assert.match(help("routes/referrals/hops/schema.ts"), /\n  in routes\/referrals\/hops\/, an instance of routes\/\[segment\]\+\/\n/);
    // A directory is created as an instance, with every file the contract requires.
    const directory = help("routes/orders/history/");
    assert.match(directory, /Directory:\n  routes\/\[segment\]\+\/ — an endpoint\n  a level of routes\/\[segment\]\+\/, created as an instance of it\n/);
    for (const name of ["schema", "queries", "present", "route"]) assert.match(directory, new RegExp(`\\n  ${name}\\.ts — the ${name}`));
    rmSync(path.join(root, "routes/referrals"), { recursive: true });
    assert.match(help("routes/referrals/"), /Directory:\n  routes\/referrals\/ — referrals\n  an instance of routes\/\[segment\]\+\/, declared in espalier\/routes\/referrals\/ESPALIER\.mjs\n/);
    // Help writes nothing.
    assert.equal(existsSync(path.join(root, "routes/orders")), false);
  });
});

test("explain asks about a name beneath the contract as a directory only where the repository has one", async () => {
  await scratch(async (root, put) => {
    endpoints(put);
    for (const name of ["schema", "queries", "present", "route"]) put(`routes/markets/btc/${name}.ts`);
    const answer = (target: string) => {
      const result = run(root, ["explain", target, "--format", "jsonl"]);
      return { status: result.status, ...JSON.parse(result.stdout) };
    };
    // Not written yet, and no directory: a file nothing declares.
    const unwritten = answer("routes/markets/btc/handler.ts");
    assert.equal(unwritten.status, 1);
    assert.equal(unwritten.path, "routes/markets/btc/handler.ts");
    assert.equal(unwritten.recognized, "routes/[segment]+");
    assert.deepEqual(unwritten.declared, ["present.ts", "queries.ts", "route.ts", "schema.ts"]);
    // An existing directory, and one asked about with a slash, are prefixes.
    const existing = answer("routes/markets/btc");
    assert.equal(existing.prefix, "routes/markets/btc/");
    assert.deepEqual(existing.recursive, { contract: "routes/[segment]+/", instance: "routes/markets/btc/", declaredBy: null });
    const absent = answer("routes/markets/eth/");
    assert.deepEqual(absent.recursive, { contract: "routes/[segment]+/", instance: null, declaredBy: null });
    assert.ok(absent.rules.every((rule: { required: boolean }) => rule.required === false));
    // markets/ only leads to btc/, so it is a path directory too.
    assert.equal(answer("routes/markets").recursive.instance, null);
  });
});

test("guard opens a directory at depth through a directory module there, and nothing on the way", async () => {
  await scratch(async (root, put) => {
    endpoints(put);
    for (const name of ["schema", "queries", "present", "route"]) {
      put(`routes/markets/btc/${name}.ts`);
      put(`routes/markets/[address]/candles/${name}.ts`);
    }
    const before = readFileSync(path.join(root, "espalier/routes/[segment]+/route.ts.mjs"), "utf8");
    const opened = run(root, ["guard", "--no-build", "--close", "routes/", "--open", "routes/markets/btc/", "--add", "routes/markets/[address]/candles/"]);
    assert.equal(opened.status, 0, opened.stdout + opened.stderr);
    // Each one a directory module without instanceOf, with a bracketed name in quotes.
    const btc = readFileSync(path.join(root, "espalier/routes/markets/btc/ESPALIER.mjs"), "utf8");
    assert.match(btc, /export const frozen = false;/);
    assert.match(btc, /export const sealed = false;/);
    assert.doesNotMatch(btc, /instanceOf/);
    const candles = readFileSync(path.join(root, "espalier/routes/markets/'[address]'/candles/ESPALIER.mjs"), "utf8");
    assert.match(candles, /export const sealed = false;/);
    assert.doesNotMatch(candles, /instanceOf/);
    // Nothing for the directories on the way, so none of them is made an endpoint.
    assert.equal(existsSync(path.join(root, "espalier/routes/markets/ESPALIER.mjs")), false);
    assert.equal(existsSync(path.join(root, "espalier/routes/markets/'[address]'/ESPALIER.mjs")), false);
    assert.equal(readFileSync(path.join(root, "espalier/routes/[segment]+/route.ts.mjs"), "utf8"), before);
    const linted = run(root, ["lint", "--format", "jsonl"]);
    assert.equal(linted.status, 0, linted.stdout + linted.stderr);
    const repository = await open(undefined, root);
    const owner = repository.resolve("routes/markets/btc/route.ts");
    assert.ok(isOwnership(owner));
    assert.deepEqual(fileFrozen(repository.espalier, "routes/markets/btc/route.ts", owner), { frozen: false, by: "routes/markets/btc/ESPALIER.mjs" });

    const lifted = run(root, ["unguard", "--no-build"]);
    assert.equal(lifted.status, 0, lifted.stdout + lifted.stderr);
    assert.equal(existsSync(path.join(root, "espalier/routes/markets")), false);
    assert.equal(existsSync(path.join(root, "espalier/routes/ESPALIER.mjs")), false);
  });
});

test("guard refuses a file in an undeclared directory at depth, and guards one in a declared instance", async () => {
  await scratch(async (root, put) => {
    endpoints(put);
    put("espalier/routes/referrals/ESPALIER.mjs", 'export const instanceOf = "[segment]+";\n');
    for (const name of ["schema", "queries", "present", "route"]) {
      put(`routes/markets/btc/${name}.ts`);
      put(`routes/referrals/${name}.ts`);
    }
    const refused = run(root, ["guard", "--no-build", "--edit", "routes/markets/btc/route.ts"]);
    assert.equal(refused.status, 2, refused.stdout + refused.stderr);
    assert.match(refused.stdout + refused.stderr, /guard_unknown_target/);
    assert.equal(existsSync(path.join(root, "espalier/routes/markets")), false);

    const guarded = run(root, ["guard", "--no-build", "--close", "routes/", "--edit", "routes/referrals/route.ts"]);
    assert.equal(guarded.status, 0, guarded.stdout + guarded.stderr);
    const restated = readFileSync(path.join(root, "espalier/routes/referrals/route.ts.mjs"), "utf8");
    assert.match(restated, /export const frozen = false;/);
    assert.doesNotMatch(restated, /instanceOf/);
    const repository = await open(undefined, root);
    const owner = repository.resolve("routes/referrals/route.ts");
    assert.ok(isOwnership(owner));
    assert.equal(owner.rule.modulePath, "routes/referrals/route.ts.mjs");
    assert.equal(fileFrozen(repository.espalier, "routes/referrals/route.ts", owner).frozen, false);
    assert.equal(run(root, ["unguard", "--no-build"]).status, 0);
    assert.equal(existsSync(path.join(root, "espalier/routes/referrals/route.ts.mjs")), false);
  });
});

/**
 * The endpoint contract with statements about freezing at three depths: the
 * contract's directory module, a named level, and a declared instance
 * inside it.
 */
function frozenEndpoints(put: (name: string, contents?: string) => void): void {
  endpoints(put);
  put("espalier/routes/[segment]+/ESPALIER.mjs", "export const frozen = true;\nexport const sealed = true;\n");
  put("espalier/routes/markets/ESPALIER.mjs", "export const frozen = false;\nexport const sealed = false;\n");
  put("espalier/routes/markets/'[address]'/ESPALIER.mjs", "export const sealed = true;\n");
  put("espalier/routes/markets/'[address]'/candles/ESPALIER.mjs", 'export const instanceOf = "[segment]+";\nexport const frozen = true;\n');
  put("espalier/routes/index.ts.mjs");
  for (const at of ["orders", "orders/history", "markets/btc", "markets/[address]/candles"]) {
    for (const name of ["schema", "queries", "present", "route"]) put(`routes/${at}/${name}.ts`);
  }
  put("routes/index.ts");
}

test("beneath a recursive contract every real directory speaks before the contract's module", async () => {
  await scratch(async (root, put) => {
    frozenEndpoints(put);
    const { espalier, resolve } = await open(undefined, root);
    const frozen = (file: string) => {
      const owner = resolve(file);
      assert.ok(isOwnership(owner), file);
      return fileFrozen(espalier, file, owner);
    };
    assert.deepEqual(frozen("routes/orders/route.ts"), { frozen: true, by: "routes/[segment]+/ESPALIER.mjs" });
    assert.deepEqual(frozen("routes/orders/history/route.ts"), { frozen: true, by: "routes/[segment]+/ESPALIER.mjs" });
    // The interleaved order would ask the contract's module before markets/,
    // which is one directory up from the step: the contract would freeze it.
    assert.deepEqual(frozen("routes/markets/btc/route.ts"), { frozen: false, by: "routes/markets/ESPALIER.mjs" });
    // A declaration below the named level closes it again.
    assert.deepEqual(frozen("routes/markets/[address]/candles/route.ts"), { frozen: true, by: "routes/markets/'[address]'/candles/ESPALIER.mjs" });
    assert.deepEqual(frozen("routes/index.ts"), { frozen: false, by: null });
    // Generated guidance reads the same order from the rule tree.
    assert.deepEqual(directoryFrozen(espalier.nodes, "routes/markets", espalier.steps), { locked: false, by: "routes/markets/ESPALIER.mjs" });
    assert.deepEqual(directoryFrozen(espalier.nodes, "routes/markets/'[address]'", espalier.steps), { locked: false, by: "routes/markets/ESPALIER.mjs" });
    assert.deepEqual(directoryFrozen(espalier.nodes, "routes/[segment]+", espalier.steps), { locked: true, by: "routes/[segment]+/ESPALIER.mjs" });
  });
});

test("a directory never overrides a rule, and a declared instance's file thaws one endpoint", async () => {
  await scratch(async (root, put) => {
    frozenEndpoints(put);
    put("espalier/routes/[segment]+/route.ts.mjs", "export const frozen = true;\n");
    put("espalier/routes/markets/'[address]'/candles/route.ts.mjs", "export const frozen = false;\n");
    const { espalier, resolve } = await open(undefined, root);
    const frozen = (file: string) => {
      const owner = resolve(file);
      assert.ok(isOwnership(owner), file);
      return fileFrozen(espalier, file, owner);
    };
    assert.deepEqual(frozen("routes/markets/btc/route.ts"), { frozen: true, by: "routes/[segment]+/route.ts.mjs" });
    assert.deepEqual(frozen("routes/markets/btc/schema.ts"), { frozen: false, by: "routes/markets/ESPALIER.mjs" });
    assert.deepEqual(frozen("routes/markets/[address]/candles/route.ts"), { frozen: false, by: "routes/markets/'[address]'/candles/route.ts.mjs" });
  });
});

test("a seal on the contract's module is one collection for everything it reaches, and a deeper directory reopens it", async () => {
  await scratch(async (root, put) => {
    frozenEndpoints(put);
    put("espalier/routes/[segment]+/route.ts.mjs", "export const sealed = true;\n");
    put("routes/orders/notes.md", "notes\n");
    put("routes/markets/notes.md", "notes\n");
    const { espalier, resolve } = await open(undefined, root);
    const seals = (file: string) => fileSeals(espalier, file, resolve(file)).map((seal) => `${seal.key} by ${seal.by}`);
    const contract = "contract routes/[segment]+ by routes/[segment]+/ESPALIER.mjs";
    const rule = "rule routes/[segment]+/route.ts.mjs by routes/[segment]+/route.ts.mjs";
    assert.deepEqual(seals("routes/orders/schema.ts"), [contract]);
    assert.deepEqual(seals("routes/orders/history/schema.ts"), [contract]);
    // A sealed rule is a collection of its own, beside the directory's.
    assert.deepEqual(seals("routes/orders/route.ts"), [contract, rule]);
    // Every file beneath a directory the contract reaches, owned or not.
    assert.deepEqual(seals("routes/orders/notes.md"), [contract]);
    // A named level reopens what it holds, and one below it closes again,
    // as one collection named by its real path.
    assert.deepEqual(seals("routes/markets/notes.md"), []);
    assert.deepEqual(seals("routes/markets/btc/schema.ts"), []);
    assert.deepEqual(seals("routes/markets/btc/route.ts"), [rule]);
    assert.deepEqual(seals("routes/markets/[address]/candles/schema.ts"), ["directory routes/markets/[address] by routes/markets/'[address]'/ESPALIER.mjs"]);
    // The files directly in the directory holding the contract are not its.
    assert.deepEqual(seals("routes/index.ts"), []);
  });
});

/** Runs git in a scratch repository, failing loudly. */
function git(root: string, ...args: string[]): void {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

test("lint --base judges files beneath a recursive contract by the order of directory statements at the base", async () => {
  await scratch(async (root, put) => {
    frozenEndpoints(put);
    put(".espalierignore", ".git\n");
    git(root, "init", "-q");
    git(root, "add", "-A");
    git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base");
    put("routes/orders/route.ts", "// edited\n");
    put("routes/markets/btc/route.ts", "// edited\n");
    put("routes/markets/[address]/candles/route.ts", "// edited\n");
    put("routes/orders/history/deep/route.ts");
    put("routes/markets/eth/route.ts");
    put("routes/markets/[address]/extra.ts");
    rmSync(path.join(root, "routes/orders/history/present.ts"));
    const issues = await check({ cwd: root, jobs: 1, base: "HEAD" });
    const found = issues
      .filter((issue) => issue.code === "frozen_file_changed" || issue.code === "sealed_collection_changed")
      .map((issue) => `${issue.code} ${issue.path} ${JSON.stringify(issue.metadata["frozenBy"] ?? issue.metadata["sealedBy"])}`)
      .sort();
    assert.deepEqual(found, [
      'frozen_file_changed routes/markets/[address]/candles/route.ts "routes/markets/\'[address]\'/candles/ESPALIER.mjs"',
      'frozen_file_changed routes/orders/history/present.ts "routes/[segment]+/ESPALIER.mjs"',
      'frozen_file_changed routes/orders/route.ts "routes/[segment]+/ESPALIER.mjs"',
      'sealed_collection_changed routes/markets/[address]/extra.ts ["routes/markets/\'[address]\'/ESPALIER.mjs"]',
      'sealed_collection_changed routes/orders/history/deep/route.ts ["routes/[segment]+/ESPALIER.mjs"]',
      'sealed_collection_changed routes/orders/history/present.ts ["routes/[segment]+/ESPALIER.mjs"]',
    ]);
  });
});

test("a declaration at depth takes its lock from the rule tree around it, never from the contract", async () => {
  await scratch(async (root, put) => {
    endpoints(put);
    put("espalier/routes/[segment]+/ESPALIER.mjs", "export const locked = true;\n");
    put("espalier/routes/markets/ESPALIER.mjs", "export const locked = true;\n");
    put("espalier/routes/markets/'[address]'/candles/ESPALIER.mjs", 'export const instanceOf = "[segment]+";\n');
    put("espalier/routes/markets/'[address]'/candles/route.ts.mjs", 'export const guidance = "Candles by interval.";\n');
    put("espalier/routes/referrals/ESPALIER.mjs", 'export const instanceOf = "[segment]+";\n');
    const { espalier } = await open(undefined, root);
    const lock = (module: string) => {
      const record = espalier.modules.get(module)!;
      return { locked: record.locked, by: record.lockedBy };
    };
    assert.deepEqual(lock("routes/markets/'[address]'/candles/ESPALIER.mjs"), { locked: true, by: "routes/markets/ESPALIER.mjs" });
    assert.deepEqual(lock("routes/markets/'[address]'/candles/route.ts.mjs"), { locked: true, by: "routes/markets/ESPALIER.mjs" });
    assert.deepEqual(lock("routes/referrals/ESPALIER.mjs"), { locked: false, by: null });
    assert.equal(espalier.modules.get("routes/referrals/ESPALIER.mjs")!.contract, "routes/[segment]+/ESPALIER.mjs");
  });
});

test("create refuses a directory an abstract recursive contract has not declared, naming the module with its brackets quoted", async () => {
  await scratch(async (root, put) => {
    endpoints(put);
    put("espalier/routes/[segment]+/ESPALIER.mjs", "export const abstract = true;\n");
    put("espalier/routes/markets/'[address]'/candles/ESPALIER.mjs", 'export const instanceOf = "[segment]+";\n');
    for (const target of ["routes/markets/[address]/trades/route.ts", "routes/markets/[address]/trades/"]) {
      const refused = run(root, ["create", target]);
      assert.equal(refused.status, 2, refused.stdout + refused.stderr);
      const said = refused.stdout + refused.stderr;
      assert.match(said, /\(invalid_create_target\)/);
      assert.ok(said.includes("declare it in `espalier/routes/markets/'[address]'/trades/ESPALIER.mjs`"), said);
    }
    assert.equal(existsSync(path.join(root, "routes/markets/[address]/trades")), false);
    // A declared instance is created whole.
    const created = run(root, ["create", "routes/markets/[address]/candles/"]);
    assert.equal(created.status, 0, created.stdout + created.stderr);
    for (const name of ["schema", "queries", "present", "route"]) {
      assert.ok(existsSync(path.join(root, `routes/markets/[address]/candles/${name}.ts`)), name);
    }
    assert.equal(run(root, ["lint"]).status, 0);
  });
});

test("create refuses a name with an extension that would become a level, and makes the directory with a trailing slash", async () => {
  await scratch(async (root, put) => {
    endpoints(put);
    const refusal = (target: string, command: string): string =>
      `${target} is not a file \`routes/[segment]+/\` declares, and beneath a recursive directory a name it does not declare is one more level of it; to create that directory, write the path with a trailing slash: \`${command}\``;
    for (const [args, command] of [
      [["routes/orders/history/x.ts"], "espalier create routes/orders/history/x.ts/"],
      [["routes/orders/history/x.ts", "help"], "espalier create routes/orders/history/x.ts/ help"],
      [["routes/orders/history/x.ts", "preview"], "espalier create routes/orders/history/x.ts/ preview"],
      [["routes/orders/x.ts"], "espalier create routes/orders/x.ts/"],
    ] as const) {
      const refused = run(root, ["create", ...args]);
      assert.equal(refused.status, 2, refused.stdout + refused.stderr);
      const said = refused.stdout + refused.stderr;
      assert.ok(said.includes(`${refusal(args[0], command)}  (invalid_create_target)`), said);
    }
    assert.equal(existsSync(path.join(root, "routes/orders")), false);
    // A file the contract declares is a file, whatever its directory.
    const file = run(root, ["create", "routes/orders/history/route.ts"]);
    assert.equal(file.status, 0, file.stdout + file.stderr);
    assert.ok(statSync(path.join(root, "routes/orders/history/route.ts")).isFile());
    // With the trailing slash the level is created as an instance, and help
    // prints the commands with the slash it needs.
    const help = run(root, ["create", "routes/orders/history/x.ts/", "help"]);
    assert.equal(help.status, 0, help.stdout + help.stderr);
    assert.match(help.stdout, /\n {2}espalier create routes\/orders\/history\/x\.ts\/ help /);
    assert.match(help.stdout, /\nCreates routes\/orders\/history\/x\.ts\/ and its required and selected files\.\n/);
    const directory = run(root, ["create", "routes/orders/history/x.ts/"]);
    assert.equal(directory.status, 0, directory.stdout + directory.stderr);
    for (const name of ["schema", "queries", "present", "route"]) {
      assert.ok(existsSync(path.join(root, `routes/orders/history/x.ts/${name}.ts`)), name);
    }
    // A leading dot gives a name no extension, and only the last name is asked about.
    const dotted = run(root, ["create", "routes/a.b/.well-known"]);
    assert.equal(dotted.status, 0, dotted.stdout + dotted.stderr);
    assert.ok(existsSync(path.join(root, "routes/a.b/.well-known/route.ts")));
  });
});

test("create refuses a name with an extension through a way back and at the parent of a (0..) contract", async () => {
  await scratch(async (root, put) => {
    nextApp(put);
    for (const target of ["app/x.tsx", "app/dashboard/@a/x.tsx"]) {
      const refused = run(root, ["create", target]);
      assert.equal(refused.status, 2, refused.stdout + refused.stderr);
      const said = refused.stdout + refused.stderr;
      assert.ok(said.includes(`${target} is not a file \`app/[segment](0..)/\` declares`), said);
      assert.ok(said.includes(`\`espalier create ${target}/\``), said);
    }
    // The contract's own file at the parent, and through the way back, is a file.
    for (const target of ["app/page.tsx", "app/dashboard/@a/page.tsx"]) {
      const created = run(root, ["create", target]);
      assert.equal(created.status, 0, created.stdout + created.stderr);
      assert.ok(statSync(path.join(root, target)).isFile(), target);
    }
  });
});

test("build tags a named level with the contract it is a level of, wherever it appears, and leaves an independent directory bare", async () => {
  await scratch(async (root, put) => {
    endpoints(put);
    put("espalier/routes/markets/btc/ESPALIER.mjs", 'export const instanceOf = "[segment]+";\nexport const description = "bitcoin";\n');
    put("espalier/routes/markets/btc/deep/leaf/ESPALIER.mjs", 'export const instanceOf = "[segment]+";\n');
    put("espalier/routes/health/ping.ts.mjs", 'export const description = "the ping";\n');
    put("espalier/routes/health/ESPALIER.mjs", 'export const description = "health checks";\n');
    nextApp(put);
    put("espalier/app/dashboard/@a/reports/weekly/ESPALIER.mjs", 'export const instanceOf = "[segment](0..)";\n');
    const built = run(root, ["build"]);
    assert.equal(built.status, 0, built.stdout + built.stderr);
    const routes = readFileSync(path.join(root, "routes/AGENTS.MD"), "utf8");
    // Beside the contract, and on the way to a declared instance.
    assert.match(routes, /├─ markets\/ +\(level of \[segment\]\+\/\)\n/);
    assert.match(routes, /└─ btc\/ +bitcoin \(instance of \[segment\]\+\/\)\n/);
    // An independent directory owns its subtree and carries no tag.
    assert.match(routes, /├─ health\/ +health checks\n/);
    // Beneath a declared instance, in its own document, whose root is not tagged.
    const btc = readFileSync(path.join(root, "routes/markets/btc/AGENTS.MD"), "utf8");
    assert.match(btc, /\n {4}routes\/markets\/btc\/\n/);
    assert.match(btc, /├─ deep\/ +\(level of \[segment\]\+\/\)\n/);
    // Under a (0..) contract's parent, and under a way back.
    const app = readFileSync(path.join(root, "app/AGENTS.MD"), "utf8");
    assert.match(app, /├─ dashboard\/ +\(level of \[segment\]\(0\.\.\)\/\)\n/);
    assert.match(app, /├─ reports\/ +\(level of \[segment\]\(0\.\.\)\/\)\n/);
    assert.doesNotMatch(app, /@a\/ .*level of/);
    assert.equal(run(root, ["build", "--check"]).status, 0);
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
    put("espalier/routes/[segment]+/ESPALIER.mjs", 'export const description = "an endpoint";\nexport const guidance = "ENDPOINT GUIDANCE";\n');
    for (const name of ["schema", "queries", "present", "route"]) put(`routes/markets/btc/${name}.ts`);
    const built = run(root, ["build"]);
    assert.equal(built.status, 0, built.stdout + built.stderr);
    const document = readFileSync(path.join(root, "routes/AGENTS.MD"), "utf8");
    // The contract's guidance once, and its children once each, in the
    // document of the directory that holds it; no document beneath it.
    assert.equal(document.match(/ENDPOINT GUIDANCE/g)?.length, 1, document);
    for (const name of ["schema", "queries", "present", "route"]) {
      assert.equal(document.match(new RegExp(`${name}\\.ts`, "g"))?.length, 1, name);
    }
    assert.equal(existsSync(path.join(root, "routes/markets/btc/AGENTS.MD")), false);
    // The map marks it as reaching any depth, the legend says so once, and
    // its section says how a directory at any depth joins it.
    assert.match(document, /└─ \[segment\]\+\/ 🔁 /);
    assert.equal(document.match(/^- 🔁 a contract that repeats at any depth\./gm)?.length, 1);
    assert.match(document, /### Adding new instances\n\nA directory at any depth beneath `routes\/` that the layout does not name is one more `\[segment\]\+\/` level\./);
    assert.doesNotMatch(document, /0\+/);
    assert.equal(run(root, ["build", "--check"]).status, 0);
  });
});

/** The endpoint contract reaching its parent, with the parent's own index and a component directory. */
function parentEndpoints(put: (name: string, contents?: string) => void): void {
  put("espalier/routes/[segment](0..)/ESPALIER.mjs", 'export const description = "an endpoint";\n');
  for (const name of ["schema", "route"]) put(`espalier/routes/[segment](0..)/${name}.ts.mjs`, `export const description = "the ${name}";\n`);
  put("espalier/routes/[segment](0..)/components/[name].ts.mjs");
  put("espalier/routes/index.ts.mjs", 'export const description = "the index";\n');
}

test("under (0..) the contract's module speaks for its files in the parent before the parent's, and not for the parent's own", async () => {
  await scratch(async (root, put) => {
    parentEndpoints(put);
    put("espalier/routes/[segment](0..)/ESPALIER.mjs", "export const frozen = true;\nexport const sealed = true;\n");
    put("espalier/routes/ESPALIER.mjs", "export const frozen = false;\n");
    put("espalier/routes/components/ESPALIER.mjs", "export const frozen = false;\nexport const sealed = true;\n");
    for (const at of ["routes", "routes/orders"]) for (const name of ["schema", "route"]) put(`${at}/${name}.ts`);
    put("routes/index.ts");
    put("routes/components/chart.ts");
    put("routes/orders/components/table.ts");
    const { espalier, resolve } = await open(undefined, root);
    const frozen = (file: string) => {
      const owner = resolve(file);
      assert.ok(isOwnership(owner), file);
      return fileFrozen(espalier, file, owner);
    };
    const seals = (file: string) => fileSeals(espalier, file, resolve(file)).map((seal) => `${seal.key} by ${seal.by}`);
    const contract = "contract routes/[segment](0..) by routes/[segment](0..)/ESPALIER.mjs";
    // The contract's file at depth zero: the contract's module, before the parent's.
    assert.deepEqual(frozen("routes/route.ts"), { frozen: true, by: "routes/[segment](0..)/ESPALIER.mjs" });
    assert.deepEqual(seals("routes/route.ts"), [contract]);
    // The parent's own file: the contract's module says nothing about it.
    assert.deepEqual(frozen("routes/index.ts"), { frozen: false, by: "routes/ESPALIER.mjs" });
    assert.deepEqual(seals("routes/index.ts"), []);
    // A file in the contract's directory at depth zero: the parent's directory refining it speaks first.
    assert.deepEqual(frozen("routes/components/chart.ts"), { frozen: false, by: "routes/components/ESPALIER.mjs" });
    assert.deepEqual(seals("routes/components/chart.ts"), [contract, "directory routes/components by routes/components/ESPALIER.mjs"]);
    // Deeper levels are as under [segment]+, and the seal is one collection with depth zero.
    assert.deepEqual(frozen("routes/orders/route.ts"), { frozen: true, by: "routes/[segment](0..)/ESPALIER.mjs" });
    assert.deepEqual(seals("routes/orders/components/table.ts"), [contract]);
  });
});

test("a declared parent hears the contract's module before its own for the contract's files, and its own files hear only it", async () => {
  await scratch(async (root, put) => {
    parentEndpoints(put);
    put("espalier/routes/[segment](0..)/ESPALIER.mjs", "export const frozen = true;\nexport const sealed = true;\n");
    put("espalier/routes/ESPALIER.mjs", 'export const instanceOf = "[segment](0..)";\nexport const frozen = false;\nexport const sealed = true;\n');
    put("espalier/routes/route.ts.mjs", 'export const guidance = "The root handler.";\n');
    for (const name of ["schema", "route", "index"]) put(`routes/${name}.ts`);
    const { espalier, resolve } = await open(undefined, root);
    const frozen = (file: string) => {
      const owner = resolve(file);
      assert.ok(isOwnership(owner), file);
      return fileFrozen(espalier, file, owner);
    };
    const seals = (file: string) => fileSeals(espalier, file, resolve(file)).map((seal) => `${seal.key} by ${seal.by}`);
    const contract = "contract routes/[segment](0..) by routes/[segment](0..)/ESPALIER.mjs";
    const parent = "directory routes by routes/ESPALIER.mjs";
    // The contract's files in the parent, refined or not: the contract's module first.
    assert.deepEqual(frozen("routes/schema.ts"), { frozen: true, by: "routes/[segment](0..)/ESPALIER.mjs" });
    assert.deepEqual(frozen("routes/route.ts"), { frozen: true, by: "routes/[segment](0..)/ESPALIER.mjs" });
    assert.deepEqual(seals("routes/route.ts"), [parent, contract]);
    // The parent's own file hears the parent alone.
    assert.deepEqual(frozen("routes/index.ts"), { frozen: false, by: "routes/ESPALIER.mjs" });
    assert.deepEqual(seals("routes/index.ts"), [parent]);
  });
});

test("explain requires a parent's refinement only where the parent is an instance", async () => {
  await scratch(async (root, put) => {
    parentEndpoints(put);
    put("espalier/routes/route.ts.mjs", 'export const guidance = "The root handler.";\n');
    put("routes/index.ts");
    put("routes/orders/route.ts");
    put("routes/orders/schema.ts");
    const answer = () => {
      const result = run(root, ["explain", "routes/", "--format", "jsonl"]);
      assert.equal(result.status, 0, result.stdout + result.stderr);
      const parsed = JSON.parse(result.stdout);
      const rule = (at: string) => parsed.rules.find((entry: { path: string }) => entry.path === at).required;
      const mapped = (at: string) => parsed.map.find((entry: { path: string }) => entry.path === at).required;
      return { instance: parsed.recursive.instance, refined: rule("routes/route.ts"), own: rule("routes/index.ts"), map: mapped("route.ts") };
    };
    // Not an instance: the refinement requires nothing, and the parent's own file is required as authored.
    assert.deepEqual(answer(), { instance: null, refined: false, own: true, map: false });
    assert.equal(run(root, ["lint"]).status, 0);
    // Occupied, it is an instance, and the refinement is required with the contract's files.
    put("routes/schema.ts");
    assert.deepEqual(answer(), { instance: "routes/", refined: true, own: true, map: true });
    const linted = run(root, ["lint", "--format", "jsonl"]);
    assert.deepEqual(linted.stdout.trim().split("\n").map((line) => JSON.parse(line)).map((issue) => `${issue.code} ${issue.path}`), ["missing_required_file routes/route.ts"]);
  });
});

test("create refuses the parent of an abstract (0..) contract until it is declared, and creates a declared one whole", async () => {
  await scratch(async (root, put) => {
    parentEndpoints(put);
    put("espalier/routes/[segment](0..)/ESPALIER.mjs", "export const abstract = true;\n");
    for (const target of ["routes/", "routes/route.ts"]) {
      const refused = run(root, ["create", target]);
      assert.equal(refused.status, 2, refused.stdout + refused.stderr);
      const said = refused.stdout + refused.stderr;
      assert.match(said, /\(invalid_create_target\)/);
      assert.ok(said.includes('declare it with `export const instanceOf = "[segment](0..)";` in `espalier/routes/ESPALIER.mjs` first'), said);
    }
    assert.equal(existsSync(path.join(root, "routes")), false);
    put("espalier/routes/ESPALIER.mjs", 'export const instanceOf = "[segment](0..)";\n');
    put("espalier/routes/route.ts.mjs", 'export const guidance = "The root handler.";\n');
    const help = run(root, ["create", "routes/", "help"]);
    assert.equal(help.status, 0, help.stdout + help.stderr);
    assert.match(help.stdout, /\n {2}the directory holding routes\/\[segment\]\(0\.\.\)\/, and its level of depth zero, declared an instance of it in espalier\/routes\/ESPALIER\.mjs\n/);
    const created = run(root, ["create", "routes/"]);
    assert.equal(created.status, 0, created.stdout + created.stderr);
    for (const name of ["index", "schema", "route"]) assert.ok(existsSync(path.join(root, `routes/${name}.ts`)), name);
    assert.equal(run(root, ["lint"]).status, 0);
    // A file at depth zero of the declared parent is created as any other.
    rmSync(path.join(root, "routes/route.ts"));
    assert.equal(run(root, ["create", "routes/route.ts"]).status, 0);
  });
});

test("an abstract contract at the project root asks the root to be declared, and a declared root is an instance wherever it is", async () => {
  await scratch(async (root, put) => {
    put("espalier/[segment](0..)/ESPALIER.mjs", "export const abstract = true;\n");
    put("espalier/[segment](0..)/page.md.mjs");
    put("espalier/[segment](0..)/notes.md.mjs", "export const optional = true;\n");
    put("notes.md", "notes\n");
    const linted = run(root, ["lint", "--format", "jsonl"]);
    assert.equal(linted.status, 1, linted.stdout + linted.stderr);
    const issues = linted.stdout.trim().split("\n").map((line) => JSON.parse(line));
    // The root holds one of the contract's files, so it is an instance, undeclared and incomplete.
    assert.deepEqual(issues.map((issue) => `${issue.code} ${issue.path}`).sort(), ["missing_required_file page.md", "undeclared_instance ."]);
    assert.equal(issues.find((issue) => issue.code === "undeclared_instance").message, 'this directory matches the abstract contract `[segment](0..)/` and is not declared; declare it with `export const instanceOf = "[segment](0..)";` in `espalier/ESPALIER.mjs`, or see `espalier help instances`');
    const refused = run(root, ["create", "page.md"]);
    assert.equal(refused.status, 2, refused.stdout + refused.stderr);
    assert.ok((refused.stdout + refused.stderr).includes("in `espalier/ESPALIER.mjs` first"), refused.stdout + refused.stderr);
    // Declared, the root is an instance even with no file of the contract in it.
    put("espalier/ESPALIER.mjs", 'export const instanceOf = "[segment](0..)";\n');
    rmSync(path.join(root, "notes.md"));
    const declared = run(root, ["lint", "--format", "jsonl"]);
    assert.deepEqual(declared.stdout.trim().split("\n").map((line) => JSON.parse(line)).map((issue) => `${issue.code} ${issue.path}`), ["missing_required_file page.md"]);
    const explained = run(root, ["explain", "./", "--format", "jsonl"]);
    assert.equal(explained.status, 0, explained.stdout + explained.stderr);
    assert.deepEqual(JSON.parse(explained.stdout).recursive, { contract: "[segment](0..)/", instance: "", declaredBy: "ESPALIER.mjs", parent: "" });
    assert.equal(run(root, ["create", "page.md"]).status, 0);
    assert.equal(run(root, ["lint"]).status, 0);
  });
});

test("a declaration of the parent needs a path without a placeholder, and a parent outside a named instance", async () => {
  await scratch(async (root, put) => {
    put("espalier/[app]/routes/[segment](0..)/route.ts.mjs");
    put("espalier/[app]/routes/ESPALIER.mjs", 'export const instanceOf = "[segment](0..)";\n');
    await assert.rejects(open(undefined, root), { code: "invalid_instance", message: /"\[app\]" is a placeholder on the way/ });
    rmSync(path.join(root, "espalier/[app]/routes/ESPALIER.mjs"));
    put("espalier/shop/ESPALIER.mjs", 'export const instanceOf = "../[app]";\n');
    put("espalier/shop/routes/ESPALIER.mjs", 'export const instanceOf = "[segment](0..)";\n');
    await assert.rejects(open(undefined, root), { code: "invalid_instance", message: /inside the named instance shop\// });
  });
});

test("lint --base judges a file joining the parent of a (0..) contract by the contract's seal, and the parent's own by the parent's", async () => {
  await scratch(async (root, put) => {
    parentEndpoints(put);
    put("espalier/routes/[segment](0..)/ESPALIER.mjs", "export const sealed = true;\n");
    put("espalier/routes/[segment](0..)/present.ts.mjs", "export const optional = true;\n");
    put("espalier/routes/notes.md.mjs", "export const optional = true;\n");
    put(".espalierignore", ".git\n");
    for (const name of ["schema", "route"]) put(`routes/${name}.ts`);
    put("routes/index.ts");
    git(root, "init", "-q");
    git(root, "add", "-A");
    git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base");
    put("routes/present.ts");
    put("routes/notes.md", "notes\n");
    const issues = await check({ cwd: root, jobs: 1, base: "HEAD" });
    assert.deepEqual(issues.filter((issue) => issue.code === "sealed_collection_changed").map((issue) => issue.path), ["routes/present.ts"]);
  });
});

test("create writes a file at depth zero with an empty capture, and the parent as an instance", async () => {
  await scratch(async (root, put) => {
    parentEndpoints(put);
    put("espalier/routes/[segment](0..)/route.ts.mjs", `import { createTemplate } from ${JSON.stringify(api)};
export const template = createTemplate(({ captures }) => "// " + JSON.stringify(captures.segment) + "\\n");
`);
    const help = run(root, ["create", "routes/route.ts", "help"]);
    assert.equal(help.status, 0, help.stdout + help.stderr);
    assert.match(help.stdout, /\n {2}in routes\/, which this file makes an instance of routes\/\[segment\]\(0\.\.\)\/;\n/);
    const file = run(root, ["create", "routes/route.ts"]);
    assert.equal(file.status, 0, file.stdout + file.stderr);
    assert.equal(readFileSync(path.join(root, "routes/route.ts"), "utf8"), "// []\n");
    rmSync(path.join(root, "routes"), { recursive: true });

    const directory = run(root, ["create", "routes/", "help"]);
    assert.equal(directory.status, 0, directory.stdout + directory.stderr);
    assert.match(directory.stdout, /\n {2}the directory holding routes\/\[segment\]\(0\.\.\)\/, and its level of depth zero, created as an instance of it\n/);
    const created = run(root, ["create", "routes/"]);
    assert.equal(created.status, 0, created.stdout + created.stderr);
    for (const name of ["index", "schema", "route"]) assert.ok(existsSync(path.join(root, `routes/${name}.ts`)), name);
    assert.equal(readFileSync(path.join(root, "routes/route.ts"), "utf8"), "// []\n");
    assert.equal(run(root, ["lint"]).status, 0);
  });
});

test("guard restates a file at depth zero in the parent, where it refines the contract's", async () => {
  await scratch(async (root, put) => {
    parentEndpoints(put);
    for (const name of ["schema", "route"]) put(`routes/${name}.ts`);
    put("routes/index.ts");
    const guarded = run(root, ["guard", "--no-build", "--close", "routes/", "--edit", "routes/route.ts"]);
    assert.equal(guarded.status, 0, guarded.stdout + guarded.stderr);
    const restated = readFileSync(path.join(root, "espalier/routes/route.ts.mjs"), "utf8");
    assert.match(restated, /export const frozen = false;/);
    assert.doesNotMatch(restated, /instanceOf/);
    const { espalier, resolve } = await open(undefined, root);
    const owner = resolve("routes/route.ts");
    assert.ok(isOwnership(owner));
    assert.equal(owner.rule.modulePath, "routes/route.ts.mjs");
    assert.deepEqual(owner.rule.inherited?.map((rule) => rule.modulePath), ["routes/[segment](0..)/route.ts.mjs"]);
    assert.equal(fileFrozen(espalier, "routes/route.ts", owner).frozen, false);
    assert.equal(run(root, ["lint"]).status, 0);
    assert.equal(run(root, ["unguard", "--no-build"]).status, 0);
    assert.equal(existsSync(path.join(root, "espalier/routes/route.ts.mjs")), false);
  });
});

test("a pattern of the parent with the same name as one of the contract's is an equivalent sibling", async () => {
  await scratch(async (root, put) => {
    put("espalier/routes/[segment](0..)/[helper].ts.mjs");
    put("espalier/routes/[util].ts.mjs");
    await assert.rejects(open(undefined, root), { code: "ambiguous_siblings" });
    // The contract's static name owns its file at depth zero, so a module
    // there is not an instance of a pattern of the parent's.
    rmSync(path.join(root, "espalier/routes/[util].ts.mjs"));
    rmSync(path.join(root, "espalier/routes/[segment](0..)/[helper].ts.mjs"));
    put("espalier/routes/[segment](0..)/route.ts.mjs");
    put("espalier/routes/[file].ts.mjs");
    put("espalier/routes/route.ts.mjs", 'export const instanceOf = "[file].ts.mjs";\n');
    await assert.rejects(open(undefined, root), { code: "invalid_instance" });
  });
});

test("a contract at the project root makes the root its level of depth zero", async () => {
  await scratch(async (root, put) => {
    const report = (label: string) => `export function lint({ captures, matches, emit }) { emit({ code: "${label}", message: JSON.stringify(matches?.map((match) => match.path) ?? captures), severity: "info" }); }\n`;
    put("espalier/[segment](0..)/page.md.mjs", "export const optional = true;\n");
    put("espalier/[segment](0..)/[...path]/each.mjs", `export const targets = ["*.md"];\n${report("each")}`);
    put("espalier/[segment](0..)/[...path]/together.mjs", `export const aggregate = true;\nexport const targets = ["*.md"];\n${report("together")}`);
    put("page.md", "root\n");
    put("guide/page.md", "guide\n");
    const issues = await check({ cwd: root, jobs: 1 });
    const seen = (code: string) => issues.filter((issue) => issue.code === code).map((issue) => `${issue.path} ${issue.message}`).sort();
    assert.deepEqual(seen("each"), ['guide/page.md {"segment":["guide"],"path":[]}', 'page.md {"segment":[],"path":[]}']);
    assert.deepEqual(seen("together"), ['. ["page.md"]', 'guide/ ["guide/page.md"]']);
    const explained = run(root, ["explain", "page.md", "--format", "jsonl"]);
    assert.equal(explained.status, 0, explained.stdout + explained.stderr);
    // Its one leaf is optional, so an instance requires nothing.
    assert.deepEqual(JSON.parse(explained.stdout).recursive, { contract: "[segment](0..)/", instance: "", declaredBy: null, parent: "", requiresNothing: true });
  });
});

test("a named instance of a directory holding a (0..) contract refines the contract at depth zero", async () => {
  await scratch(async (root, put) => {
    const report = (label: string) => `export function lint({ emit }) { emit({ code: "${label}", message: "ran", severity: "info" }); }\n`;
    put("espalier/[app]/[segment](0..)/layout.tsx.mjs", `export const optional = true;\n${report("contract")}`);
    put("espalier/[app]/layout.tsx.mjs", report("app"));
    put("espalier/shop/ESPALIER.mjs", 'export const instanceOf = "../[app]";\n');
    put("espalier/shop/layout.tsx.mjs", report("shop"));
    put("espalier/admin/ESPALIER.mjs", 'export const instanceOf = "../[app]";\n');
    put("shop/layout.tsx");
    put("shop/cart/layout.tsx");
    put("admin/layout.tsx");
    const { resolve } = await open(undefined, root);
    const chain = (file: string) => {
      const owner = resolve(file);
      assert.ok(isOwnership(owner), file);
      return [...(owner.rule.inherited ?? []), owner.rule].map((rule) => rule.modulePath);
    };
    assert.deepEqual(chain("shop/layout.tsx"), ["[app]/[segment](0..)/layout.tsx.mjs", "[app]/layout.tsx.mjs", "shop/layout.tsx.mjs"]);
    assert.deepEqual(chain("admin/layout.tsx"), ["[app]/[segment](0..)/layout.tsx.mjs", "[app]/layout.tsx.mjs"]);
    assert.deepEqual(chain("shop/cart/layout.tsx"), ["[app]/[segment](0..)/layout.tsx.mjs"]);
    const issues = await check({ cwd: root, jobs: 1 });
    assert.deepEqual(issues.filter((issue) => issue.path === "shop/layout.tsx").map((issue) => issue.code), ["contract", "app", "shop"]);
  });
});

/**
 * The Next.js tree of docs/MATCHING.MD "Leading back to the contract": a slot,
 * a group and a parameter directory lead back to `[segment](0..)`, and a
 * private directory does not.
 */
function nextApp(put: (name: string, contents?: string) => void): void {
  put("espalier/app/[segment](0..)/ESPALIER.mjs", 'export const description = "a route segment";\n');
  put("espalier/app/[segment](0..)/page.tsx.mjs", 'export const optional = true;\nexport const description = "the page";\n');
  put("espalier/app/[segment](0..)/layout.tsx.mjs", 'export const optional = true;\nexport const description = "a layout";\n');
  put("espalier/app/[segment](0..)/@[slot]/default.tsx.mjs", 'export const description = "the slot\'s fallback";\n');
  put("espalier/app/[segment](0..)/@[slot]/{segment}(0..)/ESPALIER.mjs");
  put("espalier/app/[segment](0..)/([group])/{segment}(0..)/ESPALIER.mjs");
  put("espalier/app/[segment](0..)/'['[param]']'/{segment}(0..)/ESPALIER.mjs");
  put("espalier/app/[segment](0..)/_[private]/[file].ts.mjs");
}

test("a braced name after an ordinary capture keeps its literal meaning", async () => {
  await scratch(async (root, put) => {
    put("espalier/clients/[provider]/{provider}+/ESPALIER.mjs", 'export const description = "a literal name";\n');
    put("espalier/clients/[provider]/{provider}+/client.ts.mjs");
    const { resolve } = await open(undefined, root);
    const owner = resolve("clients/stripe/stripe+/client.ts");
    assert.ok(isOwnership(owner));
    assert.deepEqual(owner.captures, { provider: "stripe" });
    assert.equal(isOwnership(resolve("clients/stripe/twilio+/client.ts")), false);
  });
});

test("a child that leads back is frozen and sealed by its own directory module before the contract's", async () => {
  await scratch(async (root, put) => {
    nextApp(put);
    put("espalier/app/[segment](0..)/ESPALIER.mjs", "export const sealed = true;\n");
    put("espalier/app/[segment](0..)/@[slot]/ESPALIER.mjs", "export const frozen = true;\nexport const sealed = true;\n");
    put("espalier/app/dashboard/@a/x/ESPALIER.mjs", "export const frozen = false;\nexport const sealed = false;\n");
    for (const file of ["app/dashboard/page.tsx", "app/dashboard/@a/default.tsx", "app/dashboard/@a/page.tsx", "app/dashboard/@a/x/page.tsx", "app/dashboard/@a/y/page.tsx", "app/dashboard/@a/x/z/page.tsx"]) put(file);
    const { espalier, resolve } = await open(undefined, root);
    const frozen = (file: string) => {
      const owner = resolve(file);
      assert.ok(isOwnership(owner), file);
      return fileFrozen(espalier, file, owner);
    };
    const seals = (file: string) => fileSeals(espalier, file, resolve(file)).map((seal) => `${seal.key} by ${seal.by}`);
    const contract = "contract app/[segment](0..) by app/[segment](0..)/ESPALIER.mjs";
    const slot = "directory app/dashboard/@a by app/[segment](0..)/@[slot]/ESPALIER.mjs";
    // Outside the slot, only the contract's module speaks.
    assert.deepEqual(frozen("app/dashboard/page.tsx"), { frozen: false, by: null });
    assert.deepEqual(seals("app/dashboard/page.tsx"), [contract]);
    // The slot's own file, a page at its level, and a level beneath it all lie in the slot.
    for (const file of ["app/dashboard/@a/default.tsx", "app/dashboard/@a/page.tsx", "app/dashboard/@a/y/page.tsx"]) {
      assert.deepEqual(frozen(file), { frozen: true, by: "app/[segment](0..)/@[slot]/ESPALIER.mjs" }, file);
      assert.deepEqual(seals(file), [contract, slot], file);
    }
    // A level beneath the slot, named at its real path, reopens what it holds.
    assert.deepEqual(frozen("app/dashboard/@a/x/page.tsx"), { frozen: false, by: "app/dashboard/@a/x/ESPALIER.mjs" });
    assert.deepEqual(frozen("app/dashboard/@a/x/z/page.tsx"), { frozen: false, by: "app/dashboard/@a/x/ESPALIER.mjs" });
    assert.deepEqual(seals("app/dashboard/@a/x/page.tsx"), []);
    // The rule tree reads the same order for its marks.
    assert.deepEqual(directoryFrozen(espalier.nodes, "app/dashboard/@a/x", espalier.steps), { locked: false, by: "app/dashboard/@a/x/ESPALIER.mjs" });
    assert.deepEqual(directoryFrozen(espalier.nodes, "app/dashboard/@a", espalier.steps), { locked: true, by: "app/[segment](0..)/@[slot]/ESPALIER.mjs" });
  });
});

test("guard opens a slot and a level beneath it at their real paths", async () => {
  await scratch(async (root, put) => {
    nextApp(put);
    for (const file of ["app/dashboard/@a/default.tsx", "app/dashboard/@a/page.tsx", "app/dashboard/@a/x/page.tsx", "app/dashboard/page.tsx"]) put(file);
    // A directory of the slot that does not lead back is the slot level's own, which is not declared.
    const refused = run(root, ["guard", "--no-build", "--close", "app/", "--open", "app/dashboard/@a/x/", "--open", "app/dashboard/@a/_lib/"]);
    assert.equal(refused.status, 2, refused.stdout + refused.stderr);
    assert.match(refused.stdout + refused.stderr, /guard_unknown_target/);
    assert.equal(existsSync(path.join(root, "espalier/app/dashboard")), false);
    const guarded = run(root, ["guard", "--no-build", "--close", "app/", "--open", "app/dashboard/@a/x/", "--open", "app/dashboard/@a/"]);
    assert.equal(guarded.status, 0, guarded.stdout + guarded.stderr);
    for (const at of ["app/dashboard/@a", "app/dashboard/@a/x"]) {
      const module = readFileSync(path.join(root, `espalier/${at}/ESPALIER.mjs`), "utf8");
      assert.match(module, /export const frozen = false;/);
      assert.doesNotMatch(module, /instanceOf/);
    }
    // Nothing for the level on the way, a named level with no module of its own.
    assert.equal(existsSync(path.join(root, "espalier/app/dashboard/ESPALIER.mjs")), false);
    const { espalier, resolve } = await open(undefined, root);
    const frozen = (file: string) => {
      const owner = resolve(file);
      assert.ok(isOwnership(owner), file);
      return fileFrozen(espalier, file, owner);
    };
    assert.deepEqual(frozen("app/dashboard/page.tsx"), { frozen: true, by: "app/ESPALIER.mjs" });
    assert.deepEqual(frozen("app/dashboard/@a/page.tsx"), { frozen: false, by: "app/dashboard/@a/ESPALIER.mjs" });
    assert.deepEqual(frozen("app/dashboard/@a/x/page.tsx"), { frozen: false, by: "app/dashboard/@a/x/ESPALIER.mjs" });
    assert.equal(run(root, ["unguard", "--no-build"]).status, 0);
    assert.equal(existsSync(path.join(root, "espalier/app/dashboard")), false);
  });
});

test("create gives a file reached through a way back the array down to its level, and writes a slot whole", async () => {
  await scratch(async (root, put) => {
    nextApp(put);
    const echo = `import { createTemplate } from ${JSON.stringify(api)};
export const optional = true;
export const template = createTemplate(({ captures }) => "// " + JSON.stringify(captures) + "\\n");
`;
    put("espalier/app/[segment](0..)/page.tsx.mjs", echo);
    put("espalier/app/[segment](0..)/@[slot]/default.tsx.mjs", echo.replace("export const optional = true;\n", ""));
    put("app/dashboard/page.tsx");
    const created = run(root, ["create", "app/dashboard/@a/x/page.tsx"]);
    assert.equal(created.status, 0, created.stdout + created.stderr);
    assert.equal(readFileSync(path.join(root, "app/dashboard/@a/x/page.tsx"), "utf8"), '// {"segment":["dashboard","@a","x"],"slot":"a"}\n');
    const level = run(root, ["create", "app/(shop)/page.tsx"]);
    assert.equal(level.status, 0, level.stdout + level.stderr);
    assert.equal(readFileSync(path.join(root, "app/(shop)/page.tsx"), "utf8"), '// {"segment":["(shop)"],"group":"shop"}\n');
    // A slot is a level of the contract as well: it is created with its own
    // required file, and the contract's optional ones may be chosen.
    const help = run(root, ["create", "app/dashboard/@b/", "help"]);
    assert.equal(help.status, 0, help.stdout + help.stderr);
    assert.match(help.stdout, /\n {2}a level of app\/\[segment\]\(0\.\.\)\/, created as an instance of it\n/);
    assert.match(help.stdout, /default\.tsx/);
    const slot = run(root, ["create", "app/dashboard/@b/", "--with", "page.tsx"]);
    assert.equal(slot.status, 0, slot.stdout + slot.stderr);
    assert.equal(readFileSync(path.join(root, "app/dashboard/@b/default.tsx"), "utf8"), '// {"segment":["dashboard"],"slot":"b"}\n');
    assert.equal(readFileSync(path.join(root, "app/dashboard/@b/page.tsx"), "utf8"), '// {"segment":["dashboard","@b"],"slot":"b"}\n');
    // The page beneath @a made the slot exist, and a slot that exists needs its own file.
    const missing = run(root, ["lint", "--format", "jsonl"]);
    assert.equal(missing.status, 1);
    assert.deepEqual(missing.stdout.trim().split("\n").map((line) => JSON.parse(line)).map((issue) => `${issue.code} ${issue.path}`), ["missing_required_file app/dashboard/@a/default.tsx"]);
    assert.equal(run(root, ["create", "app/dashboard/@a/default.tsx"]).status, 0);
    assert.equal(run(root, ["lint"]).status, 0);
  });
});

test("explain says a child that leads back is a level of the contract, or leads to further levels", async () => {
  await scratch(async (root, put) => {
    nextApp(put);
    put("espalier/routes/[segment]+/route.ts.mjs");
    put("espalier/routes/[segment]+/@[slot]/{segment}+/ESPALIER.mjs");
    put("app/dashboard/@a/page.tsx");
    put("routes/shop/route.ts");
    put("routes/shop/@side/cart/route.ts");
    const human = (target: string): string => {
      const result = run(root, ["explain", target]);
      assert.equal(result.status, 0, result.stdout + result.stderr);
      return result.stdout.replace(/\s+/g, " ");
    };
    assert.match(human("app/dashboard/@a/"), /A directory of app\/\[segment\]\(0\.\.\)\/@\[slot\]\/, which leads back to app\/\[segment\]\(0\.\.\)\/: a level of it as well, and an instance of it, occupied by the contract's files\./);
    assert.match(human("app/dashboard/@b/"), /a level of it as well, which becomes an instance once it holds one of the contract's files\./);
    assert.match(human("routes/shop/@side/"), /A directory of routes\/\[segment\]\+\/@\[slot\]\/, which leads back to routes\/\[segment\]\+\/: each directory beneath it that it does not name is a level of the contract again\. It lies in the instance routes\/shop\/\./);
  });
});

test("a way back's repetition is its own: a parameter directory under {segment}+ is no endpoint, and under {segment}(0..) it is", async () => {
  await scratch(async (root, put) => {
    // The masked endpoint contract of docs/MATCHING.MD "Naming the steps".
    for (const name of ["schema", "queries", "present", "route"]) {
      put(`espalier/routes/[segment@kebab]+/${name}.ts.mjs`);
      put(`routes/markets/[address]/${name}.ts`);
      put(`routes/markets/[address]/candles/${name}.ts`);
    }
    put("espalier/routes/[segment@kebab]+/'['[param@camel]']'/{segment}+/ESPALIER.mjs");
    const plus = run(root, ["lint", "--format", "jsonl"]);
    assert.equal(plus.status, 1, plus.stdout + plus.stderr);
    assert.deepEqual(plus.stdout.trim().split("\n").map((line) => JSON.parse(line)).map((issue) => `${issue.code} ${issue.path}`).sort(),
      ["present", "queries", "route", "schema"].map((name) => `unexpected_path routes/markets/[address]/${name}.ts`));
    const child = run(root, ["explain", "routes/markets/[address]/"]);
    assert.match(child.stdout.replace(/\s+/g, " "), /which leads back to routes\/\[segment@kebab\]\+\/: each directory beneath it that it does not name is a level of the contract again\. It lies in a path directory\./);
    rmSync(path.join(root, "espalier/routes/[segment@kebab]+/'['[param@camel]']'/{segment}+"), { recursive: true });
    put("espalier/routes/[segment@kebab]+/'['[param@camel]']'/{segment}(0..)/ESPALIER.mjs");
    assert.equal(run(root, ["lint"]).status, 0);
    const level = run(root, ["explain", "routes/markets/[address]/"]);
    assert.match(level.stdout.replace(/\s+/g, " "), /which leads back to routes\/\[segment@kebab\]\+\/: a level of it as well, and an instance of it, occupied by the contract's files\./);
    // Without its files the parameter directory is a level that requires nothing, and its neighbour one that does.
    for (const name of ["schema", "queries", "present"]) rmSync(path.join(root, `routes/markets/[address]/${name}.ts`));
    const partial = run(root, ["lint", "--format", "jsonl"]);
    assert.deepEqual(partial.stdout.trim().split("\n").map((line) => JSON.parse(line)).map((issue) => `${issue.code} ${issue.path}`).sort(),
      ["present", "queries", "schema"].map((name) => `missing_required_file routes/markets/[address]/${name}.ts`));
  });
});

test("under an abstract (0..) contract an occupied slot level is declared at its real path by its own segment", async () => {
  await scratch(async (root, put) => {
    nextApp(put);
    put("espalier/app/[segment](0..)/ESPALIER.mjs", "export const abstract = true;\n");
    put("app/dashboard/@a/default.tsx");
    put("app/dashboard/@a/page.tsx");
    const undeclared = () => {
      const linted = run(root, ["lint", "--format", "jsonl"]);
      return linted.stdout.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)).map((issue) => `${issue.path} ${issue.message}`).sort();
    };
    const dashboard = "app/dashboard/ this directory matches the abstract contract `app/[segment](0..)/` and is not declared; declare it in `espalier/app/dashboard/ESPALIER.mjs`, or see `espalier help instances`";
    assert.deepEqual(undeclared(), [
      dashboard,
      'app/dashboard/@a/ this directory matches the abstract contract `app/[segment](0..)/` and is not declared; declare it with `export const instanceOf = "@[slot]";` in `espalier/app/dashboard/@a/ESPALIER.mjs`, or see `espalier help instances`',
    ]);
    put("espalier/app/dashboard/@a/ESPALIER.mjs", 'export const instanceOf = "@[slot]";\n');
    assert.deepEqual(undeclared(), [dashboard]);
  });
});

test("a child holds one way back", async () => {
  await scratch(async (root, put) => {
    put("espalier/app/[segment](0..)/page.tsx.mjs", "export const optional = true;\n");
    put("espalier/app/[segment](0..)/@[slot]/{segment}+/ESPALIER.mjs");
    put("espalier/app/[segment](0..)/@[slot]/{segment}(0..)/ESPALIER.mjs");
    await assert.rejects(open(undefined, root), { code: "multiple_recursive_placeholders" });
  });
});

test("create refuses a slot an abstract child has not declared, naming the module at its real path", async () => {
  await scratch(async (root, put) => {
    nextApp(put);
    put("espalier/app/[segment](0..)/@[slot]/ESPALIER.mjs", "export const abstract = true;\n");
    put("espalier/app/blog/'[slug]'/@team/ESPALIER.mjs", 'export const instanceOf = "@[slot]";\n');
    for (const target of ["app/blog/[slug]/@new/", "app/blog/[slug]/@new/default.tsx"]) {
      const refused = run(root, ["create", target]);
      assert.equal(refused.status, 2, refused.stdout + refused.stderr);
      assert.ok((refused.stdout + refused.stderr).includes("declare it in `espalier/app/blog/'[slug]'/@new/ESPALIER.mjs`"), refused.stdout + refused.stderr);
    }
    // A declared slot is created whole.
    const created = run(root, ["create", "app/blog/[slug]/@team/"]);
    assert.equal(created.status, 0, created.stdout + created.stderr);
    assert.ok(existsSync(path.join(root, "app/blog/[slug]/@team/default.tsx")));
    assert.equal(run(root, ["lint"]).status, 0);
  });
});

test("a child takes a name its contract's mask does not admit, so an instance beneath a parameter directory is declared under a masked segment", async () => {
  for (const contract of ["[segment@kebab]+", "[segment@kebab](0..)"]) {
    for (const back of ["{segment}(0..)", "{segment}+"]) {
      await scratch(async (root, put) => {
        const parameter = `espalier/routes/${contract}/'['[param@camel]']'`;
        put(`espalier/routes/${contract}/ESPALIER.mjs`, "export const abstract = true;\n");
        put(`espalier/routes/${contract}/route.ts.mjs`);
        put(`${parameter}/${back}/ESPALIER.mjs`, "");
        put("routes/markets/[address]/candles/route.ts", "");
        const undeclared = await check({ cwd: root, jobs: 1 });
        assert.deepEqual(undeclared.map((issue) => `${issue.code} ${issue.path}`), ["undeclared_instance routes/markets/[address]/candles/"], `${contract} ${back}`);
        assert.match(undeclared[0]!.message, /espalier\/routes\/markets\/'\[address\]'\/candles\/ESPALIER\.mjs/);
        put("espalier/routes/markets/'[address]'/candles/ESPALIER.mjs", `export const instanceOf = ${JSON.stringify(contract)};\n`);
        assert.deepEqual(await check({ cwd: root, jobs: 1 }), [], `${contract} ${back}`);
        const explained = run(root, ["explain", "routes/markets/[address]/candles/route.ts"]);
        assert.match(explained.stdout, /param = "address"/);
        // The parameter directory declared too, by its own segment.
        put("espalier/routes/markets/'[address]'/ESPALIER.mjs", `export const instanceOf = "'['[param@camel]']'";\n`);
        assert.deepEqual(await check({ cwd: root, jobs: 1 }), [], `${contract} ${back}, parameter declared`);
      });
    }
  }
});

test("a name neither the contract's mask nor a child admits is still refused as a step", async () => {
  await scratch(async (root, put) => {
    put("espalier/routes/[segment@kebab]+/ESPALIER.mjs", "export const abstract = true;\n");
    put("espalier/routes/[segment@kebab]+/route.ts.mjs");
    put("espalier/routes/markets/Not_Kebab/candles/ESPALIER.mjs", 'export const instanceOf = "[segment@kebab]+";\n');
    await assert.rejects(check({ cwd: root, jobs: 1 }), { code: "invalid_instance", message: /"Not_Kebab" is not a name \[segment@kebab\]\+ admits/ });
  });
});
