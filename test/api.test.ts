// The programmatic surface. docs/API.MD.
//
// The conformance suite drives the CLI as a subprocess and can say nothing
// about what a caller in-process receives. These pin the other half: that the
// issues come back rather than going to a stream, and that a rule tested
// through `runRule` fails for the same reasons it would fail in production.

import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, OperationalError, runAggregate, runRule } from "../src/api.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(here, "..", "..", "fixtures");

// Rule invocations are evaluated afresh on every check.
const cold: typeof check = check;

async function rejects(run: () => Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(run, (error: unknown) => {
    assert.ok(error instanceof OperationalError, `expected an OperationalError, got ${String(error)}`);
    assert.equal(error.code, code);
    return true;
  });
}

test("check returns the issues a run would have printed", async () => {
  const issues = await cold({ cwd: path.join(fixturesDir, "unexpected-path-recognized-node") });

  assert.ok(issues.length > 0);
  assert.ok(issues.every((issue) => issue.code === "unexpected_path"));
  assert.ok(issues.every((issue) => typeof issue.path === "string"));
});

test("check reports nothing for a conforming repository", async () => {
  const issues = await cold({ cwd: path.join(fixturesDir, "ownership-static-beats-dynamic") });

  assert.deepEqual(
    issues.filter((issue) => issue.severity === "error"),
    [],
  );
});

test("check scopes to the paths it is given", async () => {
  const cwd = path.join(fixturesDir, "unexpected-path-recognized-node");
  const all = await cold({ cwd });
  const scoped = await cold({ cwd, paths: [path.join(cwd, "components")] });

  assert.ok(scoped.length < all.length);
  assert.ok(scoped.every((issue) => issue.path.startsWith("components/")));
});

test("required dynamic collections are scoped by directory and count full membership", async () => {
  const cwd = path.join(fixturesDir, "required-dynamic-leaf");
  const missing = await cold({ cwd, paths: ["features/missing"] });
  assert.deepEqual(missing.map((issue) => [issue.path, issue.code]), [
    ["features/missing", "missing_required_match"],
  ]);
  assert.deepEqual(await cold({ cwd, paths: ["features/good"] }), []);
  assert.deepEqual(await cold({ cwd, paths: ["features/shadowed/special.test.ts"] }), []);
});

test("check throws an OperationalError rather than returning it", async () => {
  await rejects(
    () => cold({ cwd: path.join(fixturesDir, "invalid-capture-names") }),
    "inconsistent_capture_names",
  );
});

test("check visits child espaliers and re-roots what they report", async () => {
  const issues = await cold({ cwd: path.join(fixturesDir, "nested-lint-recursion") });

  const stray = issues.find((issue) => issue.code === "unexpected_path");
  assert.equal(stray?.path, "packages/web/stray.ts");
  assert.equal(stray?.espalier, "packages/web");
  assert.ok(issues.some((issue) => issue.code === "child_ran"));
});

test("check raises a child's failure, but only once its siblings have run", async () => {
  // That the siblings ran is pinned by the fixture, which sees the report the
  // CLI writes. What is only visible here is that the failure survives the
  // recursion and says whose it was. docs/API.MD `check(options)`.
  const cwd = path.join(fixturesDir, "nested-child-failure");
  await rejects(() => cold({ cwd }), "invalid_espalier_entry");

  let raised: unknown;
  try {
    await cold({ cwd });
  } catch (cause) {
    raised = cause;
  }
  assert.ok((raised as Error).message.startsWith("packages/broken: "));
});

test("runRule returns what the module emitted, in the runner's shape", async () => {
  const module = {
    description: "a button component",
    guidance: "Name the component after its file.",
    referenceImplementation: "components/Button.tsx",
    lint({ path: target, captures, emit }: any) {
      emit({ code: "name_mismatch", message: `${target} is not ${captures["name"]}`, line: 3 });
    },
  };

  const issues = await runRule(module, {
    path: "components/Button.tsx",
    pattern: "components/*.tsx",
    captures: { name: "Button" },
    rule: "components/[name].tsx.mjs",
  });

  assert.deepEqual(issues, [
    {
      path: "components/Button.tsx",
      code: "name_mismatch",
      message: "components/Button.tsx is not Button",
      severity: "error",
      rule: "components/[name].tsx.mjs",
      pattern: "components/*.tsx",
      captures: { name: "Button" },
      line: 3,
      column: null,
      metadata: {},
      guidance: "Name the component after its file.",
      description: "a button component",
      referenceImplementation: "components/Button.tsx",
    },
  ]);
});

test("runRule defaults the pattern to the path and the module path to null", async () => {
  const module = {
    guidance: "anything",
    lint: ({ emit }: any) => void emit({ code: "ran", message: "ran", severity: "info" }),
  };

  const [issue] = await runRule(module, { path: "src/index.ts" });

  assert.equal(issue?.pattern, "src/index.ts");
  assert.equal(issue?.rule, null);
  assert.deepEqual(issue?.captures, {});
});

test("runRule serves read and files from the supplied tree", async () => {
  const module = {
    guidance: "anything",
    async lint({ read, files, emit }: any) {
      const own = await read();
      const other = await read("components/Other.tsx");
      const listed = await files("components/*.tsx");
      emit({ code: "seen", message: `${own}|${other}`, metadata: { listed } });
    },
  };

  const [issue] = await runRule(module, {
    path: "components/Button.tsx",
    tree: {
      "components/Other.tsx": "other",
      "components/Button.tsx": "button",
      "README.MD": "docs",
    },
  });

  assert.equal(issue?.message, "button|other");
  assert.deepEqual(issue?.metadata["listed"], ["components/Button.tsx", "components/Other.tsx"]);
});

test("runRule fails rather than inventing contents for a file the tree lacks", async () => {
  const module = {
    guidance: "anything",
    lint: ({ read }: any) => read(),
  };

  await rejects(() => runRule(module, { path: "src/index.ts" }), "read_failed");
});

test("runRule accepts an injected read and files", async () => {
  let reads = 0;
  const module = {
    guidance: "anything",
    async lint({ read, files, emit }: any) {
      await read();
      await read();
      emit({ code: "counted", message: "counted", metadata: { reads, listed: await files("*") } });
    },
  };

  const [issue] = await runRule(module, {
    path: "src/index.ts",
    read: async () => {
      reads += 1;
      return "";
    },
    files: async () => ["one", "two"],
  });

  assert.deepEqual(issue?.metadata["reads"], 2);
  assert.deepEqual(issue?.metadata["listed"], ["one", "two"]);
});

test("runRule hands the addons through untouched", async () => {
  const parser = { parse: () => "parsed" };
  const module = {
    guidance: "anything",
    lint: ({ addons, emit }: any) => void emit({ code: "used", message: addons["parser"].parse() }),
  };

  const [issue] = await runRule(module, { path: "src/index.ts", addons: { parser } });

  assert.equal(issue?.message, "parsed");
});

test("API emit deduplicates within each invocation for per-file and aggregate rules", async () => {
  const module = {
    guidance: "Report once per distinct finding.",
    lint({ emit }: any) {
      const issue = { code: "repeated", message: "same finding" };
      emit(issue);
      emit({ ...issue, severity: "error", path: "./a.ts", metadata: {} });
      emit({ ...issue, metadata: { detail: [1, 2] } });
      emit({ ...issue, metadata: { detail: [1, 2] } });
      emit({ ...issue, severity: "warning" });
    },
  };
  const perFile = await runRule(module, { path: "a.ts" });
  assert.equal(perFile.length, 3);
  assert.deepEqual(await runRule(module, { path: "a.ts" }), perFile);
  const aggregate = await runAggregate(
    { ...module, aggregate: true },
    { matches: [{ path: "a.ts" }], at: "a.ts" },
  );
  assert.deepEqual(aggregate.map(({ pattern, ...issue }) => issue),
    perFile.map(({ pattern, ...issue }) => issue));
});

test("runRule validates emitted issues exactly as the runner does", async () => {
  const emitting = (issue: unknown) => ({
    guidance: "anything",
    lint: ({ emit }: any) => void emit(issue),
  });

  await rejects(() => runRule(emitting("a string"), { path: "a.ts" }), "invalid_issue");
  await rejects(() => runRule(emitting({ message: "no code" }), { path: "a.ts" }), "invalid_issue");
  await rejects(() => runRule(emitting({ code: "c" }), { path: "a.ts" }), "invalid_issue");
  await rejects(
    () => runRule(emitting({ code: "c", message: "m", severity: "fatal" }), { path: "a.ts" }),
    "invalid_issue",
  );
  await rejects(
    () => runRule(emitting({ code: "c", message: "m", severity: "warning", ignorable: "no" }), { path: "a.ts" }),
    "invalid_issue",
  );
  await rejects(
    () => runRule(emitting({ code: "c", message: "m", path: "/etc/passwd" }), { path: "a.ts" }),
    "invalid_issue_path",
  );
  await rejects(
    () => runRule(emitting({ code: "c", message: "m", path: "../outside.ts" }), { path: "a.ts" }),
    "invalid_issue_path",
  );
});

test("runRule treats a throwing lint as a bug in the rule", async () => {
  const module = {
    guidance: "anything",
    lint: () => {
      throw new TypeError("cannot read properties of undefined");
    },
  };

  await rejects(() => runRule(module, { path: "a.ts" }), "rule_threw");
});

test("runRule rejects a lint that is not a function, and runs a module without one", async () => {
  await rejects(() => runRule({ guidance: "anything", lint: 1 } as never, { path: "a.ts" }), "module_invalid_export");
  assert.deepEqual(await runRule({ guidance: "anything" } as never, { path: "a.ts" }), []);
});

test("runRule rejects unsupported persistent-cache declarations", async () => {
  await rejects(
    () =>
      runRule(
        {
          guidance: "anything",
          lint() {},
          ...{ unobservedImplementationDependencies: ["../outside.wasm"] },
        },
        { path: "a.ts" },
      ),
    "module_invalid_export",
  );
});

test("runRule refuses something that is not a module", () => {
  // The API takes a module the caller imported, so it can be handed anything.
  // Both refusals are the ones compilation makes, said again at the boundary
  // where a test harness is the thing doing the importing.
  for (const given of [null, "a string", 42]) {
    assert.rejects(
      () => runRule(given as never, { path: "a.ts", pattern: "*.ts", captures: {} } as never),
      (error: unknown) =>
        error instanceof OperationalError && error.code === "module_invalid_export",
    );
  }
});
