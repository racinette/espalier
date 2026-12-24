// The map of which rules may change, the guide that carries it, and the
// members a document counts. docs/cli/build/README.MD "The rules map".

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AUTHORING_SENTINEL } from "../src/config.js";

const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
const CONFIG = "ignoreFiles: []\nskip: [AGENTS.MD]\n";
const NOTE = 'export const description = "x";\n';
const LOCKED = 'export const protection = "locked";\n';
const FROZEN = 'export const protection = "frozen";\n';
const OPEN = 'export const protection = "open";\n';
const GUIDE = "espalier/AGENTS.MD";

interface Project {
  root: string;
  run(...args: string[]): { status: number | null; output: string };
  write(files: Record<string, string>): void;
  read(file: string): string;
  has(file: string): boolean;
  /** Builds, and returns the text block of the rules map. */
  map(): string;
}

function project(files: Record<string, string>, body: (at: Project) => void): void {
  const top = mkdtempSync(path.join(os.tmpdir(), "espalier-rules-map-"));
  const root = path.join(top, "app");
  const at: Project = {
    root,
    run(...args) {
      const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: "utf8" });
      return { status: result.status, output: result.stdout + result.stderr };
    },
    write(entries) {
      for (const [file, text] of Object.entries(entries)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), text);
      }
    },
    read: (file) => readFileSync(path.join(root, file), "utf8"),
    has: (file) => existsSync(path.join(root, file)),
    map() {
      const built = at.run("build");
      assert.equal(built.status, 0, built.output);
      return /```text\n(.*?)\n```/s.exec(at.read(GUIDE))?.[1] ?? "";
    },
  };
  try {
    mkdirSync(root);
    at.write({ "espalier.config.yaml": CONFIG, ...files });
    body(at);
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
}

test("the map lists where the answer changes, and what leads there", () => {
  project({
    "espalier/ESPALIER.mjs": LOCKED,
    "espalier/src/features/ESPALIER.mjs": OPEN,
    "espalier/src/features/checkout/ESPALIER.mjs": LOCKED,
    "espalier/src/index.ts.mjs": OPEN,
    "espalier/src/other.ts.mjs": NOTE,
    "espalier/migrations/[n=00].sql.mjs": "export const appendOnly = true;\n",
  }, (at) => {
    assert.equal(at.map(), [
      "espalier/           locked",
      "└─ src/",
      "   ├─ features/     open",
      "   │  └─ checkout/  locked",
      "   └─ index.ts.mjs  open",
    ].join("\n"));
  });
});

test("under a base the map shows the project's own protection, and says the base is its shape", () => {
  project({
    "espalier.config.yaml": `extends: ../base\n${CONFIG}`,
    "../base/espalier.config.yaml": CONFIG,
    "../base/espalier/lib/[name].ts.mjs": NOTE,
    "../base/espalier/db/[n=00].sql.mjs": LOCKED,
    "../base/espalier/own/[name].ts.mjs": NOTE,
    "espalier/db/ESPALIER.mjs": LOCKED,
    "espalier/own/a.ts.mjs": NOTE,
  }, (at) => {
    const map = at.map();
    assert.equal(map, "espalier/  open\n└─ db/     locked");
    const shape = /This project's shape comes from `\.\.\/base`.*\n?.*You\s+may\s+declare\s+members.*it belongs in a\s+layer/s;
    assert.match(at.read(GUIDE), shape);
    const approval = /which\s+changes\s+a\s+rule\s+here\s+and\s+so\s+needs\s+approval\s+where\s+this\s+map\s+says\s+locked/;
    assert.match(at.read(GUIDE), approval);
    // A base's own protection is not the project's, so with none of its own there is nothing to draw.
    at.write({ "espalier/db/ESPALIER.mjs": NOTE });
    at.map();
    assert.doesNotMatch(at.read(GUIDE).split("<!-- end of the rules map")[0]!, /```/);
    assert.match(at.read(GUIDE), /Every rule this project wrote is open\./);
    assert.doesNotMatch(at.read(GUIDE), approval);
    assert.match(at.read(GUIDE), shape);
    assert.match(at.read("AGENTS.MD"), /read which rules may change in \[`espalier\/AGENTS\.MD`\]\(espalier\/AGENTS\.MD\)/);
  });
});

test("declaring an ordinary member leaves the guide as it is, and one that answers otherwise is listed", () => {
  const members = (name: string): Record<string, string> => ({
    [`espalier/docs/${name}.md.mjs`]: 'export const guidance = "A note.";\n',
    [`espalier/src/${name}/ESPALIER.mjs`]: NOTE,
    [`espalier/src/${name}/api/ESPALIER.mjs`]: NOTE,
    [`espalier/src/${name}/index.ts.mjs`]: NOTE,
    [`espalier/routes/a/${name}/ESPALIER.mjs`]: 'export const instanceOf = "[segment]+";\n',
    [`docs/${name}.md`]: "", [`src/${name}/index.ts`]: "", [`src/${name}/api/a.ts`]: "", [`routes/a/${name}/page.ts`]: "",
  });
  const rules = {
    "ESPALIER.mjs": LOCKED, "docs/[name].md.mjs": OPEN,
    "src/ESPALIER.mjs": OPEN, "src/[feature]/ESPALIER.mjs": LOCKED, "src/[feature]/index.ts.mjs": NOTE,
    "src/[feature]/api/ESPALIER.mjs": OPEN, "src/[feature]/api/[file].ts.mjs": NOTE, "routes/[segment]+/page.ts.mjs": NOTE, "routes/[segment]+/ESPALIER.mjs": OPEN,
  };
  const at = (root: string) => Object.fromEntries(Object.entries(rules).map(([module, text]) => [`${root}/${module}`, text]));
  const base = { "espalier.config.yaml": `extends: ../base\n${CONFIG}`, "../base/espalier.config.yaml": CONFIG, ...at("../base/espalier") };
  for (const files of [at("espalier"), base, { ...base, "espalier/ESPALIER.mjs": LOCKED }] as Record<string, string>[]) {
    project({ ...files, ...members("a") }, (made) => {
      made.map();
      const guide = made.read(GUIDE);
      if (files !== base) assert.match(guide, /Anything that is not listed follows the folder above it\./);
      for (const name of ["b", "c", "d", "e"]) {
        made.write(members(name));
        made.map();
        assert.equal(made.read(GUIDE), guide);
      }
      const own = files["espalier/ESPALIER.mjs"] === undefined ? LOCKED : OPEN;
      made.write({ "espalier/src/b/ESPALIER.mjs": files === base ? LOCKED : own === LOCKED ? LOCKED : OPEN });
      if (files === base) assert.match(made.map(), /─ b\/ +locked$/m);
    });
  }
});

test("the map names the espaliers nested in this one, and leaves their rules to them", () => {
  project({ "espalier/c.ts.mjs": NOTE, "packages/web/espalier.config.yaml": CONFIG, "packages/web/espalier/a.ts.mjs": LOCKED, "packages/web/a.ts": "" }, (at) => {
    at.map();
    const guide = at.read(GUIDE);
    assert.match(guide, /Every rule here is open.*A nested espalier has rules and a map of\sits own: `packages\/web\/`\./s);
    assert.match(at.read("packages/web/espalier/AGENTS.MD"), /a\.ts\.mjs +locked/);
    at.write({ "packages/web/espalier/b.ts.mjs": LOCKED, "packages/web/b.ts": "" });
    at.map();
    assert.equal(at.read(GUIDE), guide);
  });
});

test("check reports the map's drift", () => {
  project({}, (at) => {
    at.write({ "espalier/a.ts.mjs": NOTE });
    assert.equal(at.run("build").status, 0);
    const built = at.read(GUIDE);
    assert.match(built, /Every rule here is open/);
    at.write({ "espalier/a.ts.mjs": LOCKED });
    const drift = at.run("build", "--check");
    assert.equal(drift.status, 1);
    assert.match(drift.output, /changed +espalier\/AGENTS\.MD/);
    assert.equal(at.read(GUIDE), built, "a check writes nothing");
    assert.match(at.map(), /a\.ts\.mjs +locked$/m);
    const kept = at.read(GUIDE);
    assert.equal(at.run("migrate").status, 0);
    assert.equal(at.read(GUIDE), kept, "migrate keeps the map that is there");
    assert.equal(at.run("build", "--check").status, 0);
  });
});

test("the guide init writes is the one the first build would write", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "espalier-rules-map-"));
  try {
    const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: "utf8" });
    assert.equal(run("init", "--no-ignore-file").status, 0);
    const written = readFileSync(path.join(root, GUIDE), "utf8");
    assert.equal(run("build").status, 0);
    assert.equal(readFileSync(path.join(root, GUIDE), "utf8"), written);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a guide the project keeps gets only the map, wherever its markers are", () => {
  project({ [GUIDE]: "# Ours\r\n\r\nLocal notes.\r\n", "espalier/a.ts.mjs": LOCKED }, (at) => {
    at.map();
    const first = at.read(GUIDE);
    assert.match(first, /^<!-- espalier rules map: .*-->\r\n/);
    assert.ok(first.endsWith("<!-- end of the rules map -->\r\n\r\n# Ours\r\n\r\nLocal notes.\r\n"), first);
    assert.doesNotMatch(first, /Authoring rules/);
    const [, section] = /^(.*?-->.*?-->)\r\n\r\n/s.exec(first)!;
    at.write({ [GUIDE]: `# Ours\r\n\r\n${section}\r\n\r\nAfter.\r\n`, "espalier/a.ts.mjs": NOTE });
    assert.equal(at.run("build").status, 0);
    assert.match(at.read(GUIDE), /^# Ours\r\n\r\n<!-- .*Every rule here is open.*-->\r\n\r\nAfter\.\r\n$/s);

    at.write({ [GUIDE]: "# Ours\n\n<!-- end of the rules map -->\n" });
    const refused = at.run("build", "--format", "jsonl");
    assert.equal(refused.status, 2);
    assert.match(refused.output, /"code":"rules_map_markers"/);
  });
});

test("where skip leaves the name to the rule tree, there is no map and the documents name explain", () => {
  project({ "espalier.config.yaml": "ignoreFiles: []\nskip: []\n", "espalier/a.ts.mjs": LOCKED }, (at) => {
    assert.equal(at.run("build").status, 0);
    assert.equal(at.has(GUIDE), false);
    assert.match(at.read("AGENTS.MD"), /^Before changing a rule, ask `espalier explain <path>` whether it is locked\.$/m);
  });
});

test("an absent guide is written, and a project without protection says nothing about locks", () => {
  project({ "espalier/a.ts.mjs": NOTE }, (at) => {
    assert.equal(at.run("build").status, 0);
    assert.ok(at.read(GUIDE).startsWith(AUTHORING_SENTINEL));
    assert.doesNotMatch(at.read("AGENTS.MD"), /Before changing a rule|locked/);
  });
});

test("members that only say they are frozen are counted from the fourth on, and one with a note is not", () => {
  const release = (count: number): Record<string, string> => Object.fromEntries(
    Array.from({ length: count }, (_, index) => [`espalier/notes/0${index}.md.mjs`, FROZEN]),
  );
  project({ "espalier/notes/[n=00].md.mjs": NOTE, ...release(3) }, (at) => {
    assert.match(at.map(), /00\.md\.mjs +locked/);
    assert.match(at.read("notes/AGENTS.MD"), /─ 00\.md ❄️/);
    at.write(release(6));
    at.write({ "espalier/notes/05.md.mjs": `export const guidance = "Read this one.";\n${FROZEN}` });
    const map = at.map();
    assert.match(map, /─ members of \[n=00\]\.md\.mjs that say so +locked$/m);
    at.write({ "espalier/notes/06.md.mjs": FROZEN });
    assert.equal(at.map(), map, "freezing one more finished file leaves the map as it is");
    at.write({ "espalier/notes/06.md.mjs": NOTE });
    assert.equal(at.map(), map);
    rmSync(path.join(at.root, "espalier/notes/06.md.mjs"));
    at.map();
    const document = at.read("notes/AGENTS.MD");
    assert.doesNotMatch(document, /00\.md/);
    assert.match(document, /\(5 frozen members declared\)/);
    assert.match(document, /^5 members are declared only to freeze them: their files do not change once\nmerged\.\n\nConcrete instances/m);
    assert.match(document, /05\.md` ❄️/);
    assert.match(at.run("explain", "notes/").output, /00\.md/);
  });
});
