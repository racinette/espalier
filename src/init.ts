// `espalier init`. docs/cli/init/README.MD, docs/AUTHORING.MD.
//
// Writes the configuration and creates the espalier root. It describes nothing:
// inferring shape from an existing tree is `espalier adopt`, one area at a time,
// where each guess is small enough to check.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AUTHORING_FILENAME,
  CONFIG_FILENAME,
  IGNORE_FILENAME,
  SHIPPED_SKIP,
  skipCoversAuthoring,
} from "./config.js";
import { fail } from "./errors.js";
import { isLinkedWorktree, probe } from "./files.js";
import { compileIgnore, ignores } from "./ignore.js";
import type { Reporter } from "./output.js";
import { guidePredatesMap, OPEN_RULES, shippedGuide } from "./rulesMap.js";

/**
 * The shipped ignore lists, as data rather than as code. One file per language,
 * plus `_common` for what belongs to no language and is written every time.
 *
 * They are copied into the config, never read at lint time, so upgrading
 * `espalier` cannot change what a repository governs. See
 * docs/cli/init/README.MD "--lang".
 */
const IGNORES = fileURLToPath(new URL("../../ignores/", import.meta.url));
const COMMON = "_common";

function listNames(): string[] {
  return readdirSync(IGNORES)
    .filter((entry) => entry.endsWith(".gitignore") && !entry.startsWith("_"))
    .map((entry) => entry.slice(0, -".gitignore".length))
    .sort();
}

/** One shipped list, verbatim: comments and blank lines are part of it. */
function readList(name: string): string[] {
  try {
    return readFileSync(path.join(IGNORES, `${name}.gitignore`), "utf8").trimEnd().split("\n");
  } catch {
    fail(
      "unknown_language",
      `no ignore list for "${name}". Available: ${listNames().join(", ")}`,
      { language: name, available: listNames() },
    );
  }
}

export interface InitOptions {
  cwd: string;
  config: string | undefined;
  root: string | undefined;
  /** Shipped list names from `--lang`, in the order given. */
  languages: string[];
  /** Paths from `--ignore-file`, in the order given, or undefined for the default. */
  ignoreFiles: string[] | undefined;
  /** `--no-ignore-file`: write an empty list rather than looking for one. */
  noIgnoreFile: boolean;
  /** `--no-common-ignore`: write none of the common block either. */
  noCommonIgnore: boolean;
  ignoreAll: boolean;
}

/**
 * One entry per top-level path — directories as `<dir>/**`, files by name —
 * in the same order everything else in `espalier` lists siblings: directories
 * before files, then lexicographic.
 *
 * Paths the default list already covers are left out, and so is the espalier
 * root. Listing either would be writing down something that was never going to
 * be reported, which is how a backlog turns into a junk drawer.
 */
/**
 * One `ignoreFiles` entry's patterns, or nothing when it is not there.
 *
 * The empty case is unreachable today — `init` refuses to name a file it cannot
 * find, and that refusal happens first — so this is a guard rather than a
 * branch anyone takes. Said out loud because an untaken branch reads as an
 * oversight otherwise.
 */
function readIgnoreFile(root: string, entry: string): string[] {
  try {
    return readFileSync(path.join(root, entry), "utf8").split("\n");
  } catch {
    return [];
  }
}

function topLevelIgnores(root: string, espalierRoot: string, written: string[]): string[] {
  const covered = compileIgnore(written);
  const directories: string[] = [];
  const files: string[] = [];

  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.name === espalierRoot) continue;
    if (entry.name === CONFIG_FILENAME) continue;

    // A link counts as what it points at, and one pointing nowhere is passed
    // over: this list is a proposal, and `lint` is where an unreadable path
    // becomes a verdict. docs/CONFIG.MD "Symlinks".
    const kind = probe(entry, path.join(root, entry.name));

    if (kind === "directory") {
      if (isLinkedWorktree(path.join(root, entry.name))) continue;
      // A directory is covered only if the list excludes the directory itself;
      // `package.json` says nothing about `src/`.
      if (ignores(covered, entry.name, true)) continue;
      directories.push(`${entry.name}/**`);
    } else if (kind === "file") {
      if (ignores(covered, entry.name)) continue;
      files.push(entry.name);
    }
  }

  const collate = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return [...directories.sort(collate), ...files.sort(collate)];
}

/**
 * A pattern that YAML would read as something other than a string. `*.swp`
 * opens an alias, `!foo` a tag, and a bare `:` or `#` ends the scalar early.
 *
 * Only `ignoreFiles` entries reach this now. The exclusion list is its own
 * file, where a pattern is a line and nothing needs escaping at all — see
 * docs/CONFIG.MD "`.espalierignore`".
 */
function quoted(pattern: string): string {
  const plain = /^[A-Za-z0-9._/]/.test(pattern) && !/[:#]/.test(pattern);
  return plain ? pattern : `"${pattern.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function render(name: string, espalierRoot: string, ignoreFiles: string[]): string {
  // The directory's own name, which is a guess an author can see and correct
  // rather than one buried in the tool. Without it every document `build`
  // writes would open with no heading. docs/CONFIG.MD "`name`".
  const lines = [
    `name: ${quoted(name)}`,
    "",
    `root: ${espalierRoot}`,
    "",
  ];
  // Written even when empty. `--no-ignore-file` is a decision, and a config
  // that omitted the key would leave the next reader to wonder whether one was
  // made at all.
  lines.push(
    ignoreFiles.length === 0 ? "ignoreFiles: []" : "ignoreFiles:",
    ...ignoreFiles.map((entry) => `  - ${quoted(entry)}`),
    "",
    "skip:",
    ...SHIPPED_SKIP.map((entry) => `  - ${quoted(entry)}`),
  );

  return `${lines.join("\n")}\n`;
}

/**
 * Write the shipped authoring contract at the espalier root when `skip` would
 * actually skip it. Absent or still marked as shipped is replaced. A
 * customized copy — sentinel removed — is left alone. Its rules map says
 * every rule is open, which is what `build` writes until a rule says
 * otherwise. Nested `AGENTS.MD` files are the project's; this never creates
 * those.
 */
function vendorAuthoring(
  root: string,
  espalierRoot: string,
  skip: string[],
  reporter: Reporter,
): void {
  if (!skipCoversAuthoring(skip)) return;
  const directory = path.join(root, espalierRoot);
  if (!existsSync(directory)) return;

  const at = path.join(directory, AUTHORING_FILENAME);
  const reported = `${espalierRoot}/${AUTHORING_FILENAME}`;
  const existing = existsSync(at) ? readFileSync(at, "utf8") : null;
  // Rules that are here already may need approval, or be older than this release:
  // `build` maps the first and sends the second to `migrate`.
  const empty = readdirSync(directory).every((entry) => entry === ".gitkeep" || entry === AUTHORING_FILENAME);
  if (!empty && guidePredatesMap(existing)) return;
  const wanted = shippedGuide(existing, reported, empty ? OPEN_RULES : undefined);
  if (wanted === null || wanted === existing) return;
  writeFileSync(at, wanted, "utf8");
  reporter.record({ kind: "written", path: reported });
}

export function init(options: InitOptions, reporter: Reporter): number {
  const configPath =
    options.config === undefined
      ? path.join(options.cwd, CONFIG_FILENAME)
      : path.resolve(options.cwd, options.config);
  const root = path.dirname(configPath);
  const espalierRoot = options.root ?? "espalier";

  if (path.isAbsolute(espalierRoot) || espalierRoot.split(/[\\/]/).includes("..")) {
    fail("config_invalid_value", "root must be a relative path inside the repository");
  }

  // Refusing rather than merging. A configuration is the one file in a
  // repository that says what everything else means, and a bootstrap command
  // is the last thing that should be allowed to rewrite it.
  if (existsSync(configPath)) {
    fail("config_exists", `${path.relative(root, configPath)} already exists`, {
      path: path.relative(root, configPath),
    });
  }

  if (options.noIgnoreFile && options.ignoreFiles !== undefined) {
    fail(
      "contradictory_flags",
      "--no-ignore-file and --ignore-file cannot both be honoured; drop one",
    );
  }

  // The choice is made here, once, and written down. A config that named a
  // file it does not have would govern everything while looking correct, so
  // the check belongs at the moment the claim is made.
  const ignoreFiles = options.noIgnoreFile ? [] : (options.ignoreFiles ?? [".gitignore"]);
  for (const entry of ignoreFiles) {
    if (!existsSync(path.join(root, entry))) {
      fail(
        "ignore_file_missing",
        `${entry} is not here. Name another with --ignore-file, or decline one with --no-ignore-file.`,
        { path: entry },
      );
    }
  }

  // Common repository purposes are authored defaults, unless declined.
  const wanted = options.noCommonIgnore ? options.languages : [COMMON, ...options.languages];
  const shipped = wanted.flatMap((name) => readList(name));
  // What the config will already exclude once written: the shipped lists, plus
  // whatever the `ignoreFiles` default is going to bring in. Listing a path
  // twice is how a backlog turns into a junk drawer.
  const covered = [
    ...shipped,
    // The ignore files themselves are invisible once the config names them.
    ...ignoreFiles,
    ...ignoreFiles.flatMap((entry) => readIgnoreFile(root, entry)),
  ];
  // Copied verbatim, comments and all: `build` reads each comment into the
  // documentation for the directory that entry excludes, so a shipped list is
  // also the wording an agent is given for why a path is not described.
  // The language marker is its own block, so a blank line separates it from the
  // shipped list's first comment. Run together they would read as one sentence
  // — "javascript Manifests and lockfiles." — in the documentation `build`
  // writes from it. A comment introducing no entries contributes nothing to
  // matching and stays where a person can see it.
  const blocks = wanted.flatMap((name) =>
    name === COMMON ? [readList(name)] : [[`# ${name}`], readList(name)],
  );

  if (options.ignoreAll) {
    const backlog = topLevelIgnores(root, espalierRoot, covered);
    if (backlog.length > 0) {
      blocks.push([
        "# espalier governs nothing yet.",
        "# Remove entries as you bring each area under the espalier — see `espalier adopt`.",
        ...backlog,
      ]);
    }
  }

  writeFileSync(configPath, render(path.basename(root), espalierRoot, ignoreFiles), "utf8");
  reporter.record({ kind: "written", path: path.relative(root, configPath) });

  const listed = blocks.filter((block) => block.length > 0);
  if (listed.length > 0) {
    writeFileSync(
      path.join(root, IGNORE_FILENAME),
      `${listed.map((block) => block.join("\n")).join("\n\n")}\n`,
      "utf8",
    );
    reporter.record({ kind: "written", path: IGNORE_FILENAME });
  }

  // Git does not track empty directories, so without this the espalier root
  // vanishes on the first commit and the next clone fails before anyone has
  // written a line. The shipped skip list explicitly excludes this marker.
  mkdirSync(path.join(root, espalierRoot), { recursive: true });
  vendorAuthoring(root, espalierRoot, SHIPPED_SKIP, reporter);
  const keep = path.join(root, espalierRoot, ".gitkeep");
  if (!existsSync(keep)) {
    writeFileSync(keep, "", "utf8");
    reporter.record({ kind: "written", path: `${espalierRoot}/.gitkeep` });
  }

  return 0;
}
