// Ignoring a warning at the site. docs/cli/lint/README.MD "Ignoring a warning".
//
// The fixtures named ignore-markers* pin the behaviour of whole runs. What is
// here is what a fixture cannot hold or cannot see: line endings git may
// rewrite, a file with no final newline, a `--rule` run, the absence of the
// `ignored` and `ignorable` fields, the API's copy of them, a rule that fails
// the run, and a rule repeating a finding.
//
// Every marker in this file is assembled from `IGNORE`, so the file carries
// none itself and this repository's own lint has nothing to report on it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, runRule } from "../src/api.js";
import { scan } from "../src/suppression.js";

const IGNORE = "espalier-ignore";

const cli = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), "dist", "src", "cli.js");

function run(cwd: string, args: string[]) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
  if (result.error) throw result.error;
  return { status: result.status ?? -1, stdout: result.stdout };
}

function lines(stdout: string): Record<string, unknown>[] {
  return stdout.split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as Record<string, unknown>);
}

/**
 * A rule reporting `REPORT(code,severity)` on each line that asks for it, and
 * forbidding a marker to ignore it when a third argument, `fixed`, follows.
 */
const RULE = `export const description = "a module";
export async function lint({ read, emit }) {
  for (const [index, line] of (await read()).split(/\\r?\\n/).entries()) {
    for (const [, code, severity, fixed] of line.matchAll(/REPORT\\((\\w+),(\\w+)(,fixed)?\\)/g)) {
      emit({ code, severity, message: code, line: index + 1, ...(fixed ? { ignorable: false } : {}) });
    }
  }
}
`;

async function scratch(files: Record<string, string>, body: (root: string) => Promise<void> | void): Promise<void> {
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-ignore-"));
  try {
    writeFileSync(path.join(root, "espalier.config.yaml"), "root: espalier\nignoreFiles: []\nskip: []\n");
    for (const [at, contents] of Object.entries({ "espalier/[name].ts.mjs": RULE, ...files })) {
      mkdirSync(path.join(root, path.dirname(at)), { recursive: true });
      writeFileSync(path.join(root, at), contents);
    }
    await body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("a marker is found on a CRLF line, beside another marker, and on a last line with no newline", () => {
  const text = [
    "first",
    `// ${IGNORE}: a (one) ${IGNORE}-next-line: b, b , c (two (nested))`,
    `// ${IGNORE}-file: d (three)`,
  ].join("\r\n");
  const { markers, malformed } = scan(text);
  assert.deepEqual(malformed, []);
  assert.deepEqual(markers, [
    { kind: "ignore", form: "line", line: 2, column: 4, codes: ["a"], reason: "one" },
    { kind: "ignore", form: "next-line", line: 2, column: 4 + `${IGNORE}: a (one) `.length, codes: ["b", "c"], reason: "two (nested)" },
    { kind: "ignore", form: "file", line: 3, column: 4, codes: ["d"], reason: "three" },
  ]);
});

test("a marker's name must stand alone and be followed directly by a colon", () => {
  const { markers, malformed } = scan([
    `x${IGNORE}: a (glued to a word)`,
    `${IGNORE} : a (space before the colon)`,
    `${IGNORE}-files: a (another name)`,
    `(${IGNORE}: a (in parentheses))`,
  ].join("\n"));
  assert.deepEqual(malformed, []);
  assert.deepEqual(markers.map((marker) => [marker.line, marker.codes, marker.reason]), [[4, ["a"], "in parentheses"]]);
});

test("a marker that does not parse says why", () => {
  const { markers, malformed } = scan([
    `${IGNORE}: (no code)`,
    `${IGNORE}: a`,
    `${IGNORE}: a (  )`,
    `${IGNORE}: a, (trailing comma)`,
    `${IGNORE}: a b (two words)`,
    `${IGNORE}: a (never closed`,
  ].join("\n"));
  assert.deepEqual(markers, []);
  assert.deepEqual(malformed.map((problem) => [problem.line, problem.message]), [
    [1, `this ${IGNORE} marker names no code, so it ignores nothing`],
    [2, `this ${IGNORE} marker gives no reason in parentheses after its codes, so it ignores nothing`],
    [3, `this ${IGNORE} marker has an empty reason, so it ignores nothing`],
    [4, `this ${IGNORE} marker lists something other than codes separated by commas, so it ignores nothing`],
    [5, `this ${IGNORE} marker lists something other than codes separated by commas, so it ignores nothing`],
    [6, `this ${IGNORE} marker has a reason with no closing parenthesis, so it ignores nothing`],
  ]);
});

test("CRLF files are ignored and reported on the right lines, and only ignored issues carry `ignored`", async () => {
  await scratch({
    "a.ts": [
      `REPORT(kept,warning)`,
      `REPORT(quiet,warning) // ${IGNORE}: quiet (expected)`,
      `// ${IGNORE}-next-line: gone (nothing comes after this line)`,
    ].join("\r\n"),
  }, (root) => {
    const shown = run(root, ["lint", "--format", "jsonl"]);
    assert.equal(shown.status, 0);
    const found = lines(shown.stdout).map((line) => [line["code"], line["line"], "ignored" in line ? line["ignored"] : "absent"]);
    assert.deepEqual(found, [
      ["kept", 1, "absent"],
      ["quiet", 2, { reason: "expected", line: 2 }],
      // A next-line marker on the last line covers a line that does not exist.
      ["unused_ignore", 3, "absent"],
    ]);
  });
});

test("a run limited by --rule reports no marker unused, and a complete run does", async () => {
  const files = {
    "espalier/other.ts.mjs": `export const description = "another module";
export async function lint({ emit }) { emit({ path: "a.ts", code: "far", severity: "warning", message: "far", line: 1 }); }
`,
    "other.ts": "",
    "a.ts": `// ${IGNORE}: far (the other module reports this)\n`,
  };
  await scratch(files, (root) => {
    // The other module is not selected, so `far` is never reported and the
    // marker only looks unused.
    const limited = lines(run(root, ["lint", "--format", "jsonl", "--rule", "[name].ts.mjs"]).stdout);
    assert.deepEqual(limited.filter((line) => line["kind"] === "issue"), []);
    const complete = lines(run(root, ["lint", "--format", "jsonl"]).stdout);
    assert.deepEqual(complete.map((line) => [line["code"], line["ignored"]]), [["far", { reason: "the other module reports this", line: 1 }]]);
  });
});

test("a run whose only issues were ignored says so in its summary", async () => {
  await scratch({ "a.ts": `REPORT(quiet,info) // ${IGNORE}: quiet (expected)\n` }, (root) => {
    const shown = run(root, ["lint"]);
    assert.equal(shown.stdout, "\n1 ignored\n");
    assert.equal(shown.status, 0);
  });
});

test("check returns an ignored issue with its marker's reason and line", async () => {
  await scratch({
    "a.ts": `// ${IGNORE}-next-line: quiet (expected)\nREPORT(quiet,warning)\nREPORT(loud,warning)\n`,
  }, async (root) => {
    const issues = await check({ cwd: root, jobs: 1 });
    const byCode = new Map(issues.map((issue) => [issue.code, issue]));
    assert.deepEqual(byCode.get("quiet")?.ignored, { reason: "expected", line: 1 });
    assert.equal("ignored" in byCode.get("loud")!, false);
  });
});

test("a run limited by --rule still reports a marker aimed at what cannot be ignored", async () => {
  const files = {
    "espalier/other.ts.mjs": `export const description = "another module";
export async function lint({ emit }) { emit({ path: "a.ts", code: "far", severity: "warning", message: "far", line: 1 }); }
`,
    "other.ts": "",
    "a.ts": [
      `REPORT(pinned,warning,fixed) // ${IGNORE}: pinned, far (one is forbidden, the other only looks stale)`,
      `REPORT(hard,error) // ${IGNORE}: hard (an error)`,
    ].join("\n"),
  };
  await scratch(files, (root) => {
    const limited = run(root, ["lint", "--format", "jsonl", "--rule", "[name].ts.mjs"]);
    assert.equal(limited.status, 1);
    const found = lines(limited.stdout).filter((line) => line["kind"] === "issue")
      .map((line) => [line["code"], line["line"], (line["metadata"] as Record<string, unknown>)["code"] ?? null]);
    assert.deepEqual(found, [
      ["pinned", 1, null],
      ["hard", 2, null],
      ["forbidden_ignore", 1, "pinned"],
      ["forbidden_ignore", 2, "hard"],
    ]);
  });
});

test("jsonl and the API carry ignorable: false on what sets it, an error included, and on nothing else", async () => {
  await scratch({
    "a.ts": [
      "REPORT(pinned,warning,fixed) REPORT(small,info,fixed)",
      "REPORT(plain,warning) REPORT(hard,error,fixed)",
    ].join("\n"),
  }, async (root) => {
    const shown = run(root, ["lint", "--format", "jsonl"]);
    assert.equal(shown.status, 1);
    const carried = (issues: Record<string, unknown>[]) =>
      issues.map((issue) => [issue["code"], "ignorable" in issue ? issue["ignorable"] : "absent"]);
    const expected = [["pinned", false], ["small", false], ["plain", "absent"], ["hard", false]];
    assert.deepEqual(carried(lines(shown.stdout)), expected);
    const issues = await check({ cwd: root, jobs: 1 });
    assert.deepEqual(carried(issues as unknown as Record<string, unknown>[]), expected);
  });
});

test("human output marks a finding that cannot be ignored, and counts the forbidden marker as an error", async () => {
  await scratch({
    "a.ts": [
      `REPORT(pinned,warning,fixed) // ${IGNORE}: pinned (expected)`,
      `REPORT(quiet,info) // ${IGNORE}: quiet (expected)`,
      "REPORT(plain,warning)",
    ].join("\n"),
  }, (root) => {
    const shown = run(root, ["lint"]);
    assert.equal(shown.status, 1);
    // The findings and the summary; the guidance above them is not at issue.
    assert.deepEqual(shown.stdout.split("\n").filter((line) => /^ {2}\d|^\d/.test(line)), [
      "  1  warning  pinned   pinned  (not ignorable)",
      "  3  warning  plain   plain",
      `  1:33  error  forbidden_ignore   \`pinned\` is reported on line 1 by a rule that forbids ignoring it; fix what it reports instead, and remove it from this ${IGNORE} marker`,
      "1 error, 2 warnings, 1 ignored",
    ]);
  });
});

test("a run whose rule emits an ignorable that is not true or false fails", async () => {
  await scratch({
    "espalier/[name].ts.mjs": `export const description = "a module";
export async function lint({ emit }) { emit({ code: "c", message: "m", severity: "warning", ignorable: "no" }); }
`,
    "a.ts": "",
  }, (root) => {
    const shown = run(root, ["lint", "--format", "jsonl"]);
    assert.equal(shown.status, 2);
    assert.deepEqual(lines(shown.stdout).map((line) => [line["kind"], line["code"]]), [["failure", "invalid_issue"]]);
  });
});

test("a finding repeated with ignorable: false is reported once, and cannot be ignored", async () => {
  // Identity leaves `ignorable` out, so the repeat is the same finding; it
  // forbids ignoring it whichever copy arrives first.
  const twice = (first: boolean, second: boolean) => `export const description = "a module";
export async function lint({ emit }) {
  emit({ code: "twice", message: "m", severity: "warning", line: 1, ignorable: ${first} });
  emit({ code: "twice", message: "m", severity: "warning", line: 1, ignorable: ${second} });
}
`;
  for (const [first, second] of [[true, false], [false, true]] as const) {
    await scratch({ "espalier/[name].ts.mjs": twice(first, second), "a.ts": `// ${IGNORE}: twice (expected)\n` }, async (root) => {
      const found = lines(run(root, ["lint", "--format", "jsonl"]).stdout)
        .map((line) => [line["code"], line["ignorable"] ?? "absent", "ignored" in line]);
      assert.deepEqual(found, [["twice", false, false], ["forbidden_ignore", "absent", false]]);
    });
    const module = {
      lint: ({ emit }: { emit: (issue: unknown) => void }) => {
        emit({ code: "twice", message: "m", severity: "warning", ignorable: first });
        emit({ code: "twice", message: "m", severity: "warning", ignorable: second });
      },
    };
    const issues = await runRule(module, { path: "a.ts" });
    assert.deepEqual(issues.map((issue) => [issue.code, issue.ignorable]), [["twice", false]]);
  }
});

test("a file marker naming forbidden_ignore is stale: reported unused on a complete run only, and covered by the opt-out", async () => {
  // A `forbidden_ignore` report always has a line, so nothing is reported at a
  // file marker's site.
  await scratch({
    "a.ts": `// ${IGNORE}-file: forbidden_ignore (an attempt to opt out)\n`,
    "b.ts": `// ${IGNORE}-file: forbidden_ignore (shown as an example) ${IGNORE}-file: unused_ignore, malformed_ignore (this file shows markers)\n`,
  }, (root) => {
    const complete = run(root, ["lint", "--format", "jsonl"]);
    assert.equal(complete.status, 0);
    assert.deepEqual(lines(complete.stdout).map((line) =>
      [line["path"], line["code"], line["severity"], (line["metadata"] as Record<string, unknown>)["code"], "ignored" in line]), [
      ["a.ts", "unused_ignore", "warning", "forbidden_ignore", false],
      ["b.ts", "unused_ignore", "warning", "forbidden_ignore", true],
      // The opt-out silenced nothing malformed, and says so.
      ["b.ts", "unused_ignore", "warning", "malformed_ignore", false],
    ]);
    const scoped = run(root, ["lint", "--format", "jsonl", "a.ts"]);
    assert.equal(scoped.status, 0);
    assert.deepEqual(lines(scoped.stdout).filter((line) => line["kind"] === "issue"), []);
  });
});

test("a run that stops with a failure still reports a marker aimed at an issue it found", async () => {
  // The rule reports, then throws: what it reported before is still settled
  // and reported, and the marker aimed at it is still forbidden.
  await scratch({
    "espalier/[name].ts.mjs": `export const description = "a module";
export async function lint({ emit }) {
  emit({ code: "pinned", message: "m", severity: "warning", line: 1, ignorable: false });
  throw new Error("a bug in the rule");
}
`,
    "a.ts": `// ${IGNORE}: pinned, stale (one forbidden, one never judged) ${IGNORE}: (malformed, never reported)\n`,
  }, (root) => {
    const shown = run(root, ["lint", "--format", "jsonl"]);
    assert.equal(shown.status, 2);
    assert.deepEqual(lines(shown.stdout).map((line) => [line["kind"], line["code"]]), [
      ["issue", "pinned"],
      ["issue", "forbidden_ignore"],
      ["failure", "rule_threw"],
    ]);
  });
});
