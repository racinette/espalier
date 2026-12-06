// Ignoring a warning at the site. docs/cli/lint/README.MD "Ignoring a warning".
//
// The fixtures named ignore-markers* pin the behaviour of whole runs. What is
// here is what a fixture cannot hold or cannot see: line endings git may
// rewrite, a file with no final newline, a `--rule` run, the absence of the
// `ignored` field, and the API's copy of it.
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
import { check } from "../src/api.js";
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

/** A rule reporting `REPORT(code,severity)` on each line that asks for it. */
const RULE = `export const description = "a module";
export async function lint({ read, emit }) {
  for (const [index, line] of (await read()).split(/\\r?\\n/).entries()) {
    for (const [, code, severity] of line.matchAll(/REPORT\\((\\w+),(\\w+)\\)/g)) {
      emit({ code, severity, message: code, line: index + 1 });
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
    { form: "line", line: 2, column: 4, codes: ["a"], reason: "one" },
    { form: "next-line", line: 2, column: 4 + `${IGNORE}: a (one) `.length, codes: ["b", "c"], reason: "two (nested)" },
    { form: "file", line: 3, column: 4, codes: ["d"], reason: "three" },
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
