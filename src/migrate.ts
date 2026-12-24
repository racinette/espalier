// `espalier migrate`. docs/cli/migrate/README.MD, docs/AUTHORING.MD.
//
// Rewrites an older configuration and espalier into the current shape. Every
// other command refuses a removed setting in `loadConfig`; this one is allowed
// to see the old file, edit it as text, and visit children the way `lint` and
// `build` do.

import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmdirSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse } from "acorn";
import { isMap, isNode, parseDocument } from "yaml";
import { findChildren } from "./children.js";
import {
  CONFIG_FILENAME,
  IGNORE_FILENAME,
  SHIPPED_SKIP,
  loadConfig,
  locateConfig,
  parseLegacyGuidanceMode,
  parseLintConfig,
  readConfigFile,
} from "./config.js";
import { listEntries, NODE_DESCRIPTION, readLegacyNodeDoc, sourceCode } from "./compile.js";
import { parseSegment, parseStructuralLeaf, quoteMask, quoteName, unquote } from "./pattern.js";
import { fail, OperationalError } from "./errors.js";
import { collectCandidates } from "./files.js";
import { compileIgnore, ignores } from "./ignore.js";
import { tagPattern } from "./git.js";
import { olderEspaliers, PROTECTION_RELEASE } from "./installed.js";
import { eachChild } from "./nested.js";
import { planProtection, quoteOf, type Change } from "./migrateProtection.js";
import type { Reporter } from "./output.js";
import { missingIgnoreFiles, readIgnoreFile } from "./repository.js";
import { BASE_RULES, guideHasMap, guidePath, guidePredatesMap, shippedGuide } from "./rulesMap.js";
import { compileVisibility } from "./visibility.js";

const CURRENT_KEYS = new Set([
  "pin",
  "name",
  "extends",
  "root",
  "ignoreFiles",
  "skip",
  "addons",
  "build",
  "lint",
  "version",
]);

export interface MigrateOptions {
  cwd: string;
  config: string | undefined;
  dryRun: boolean;
  /** The project the command was run in, when this is one inside it. */
  from?: string;
}

function compareRelease(left: string, right: string): number {
  const parse = (value: string): number[] | null => {
    const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value);
    return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])];
  };
  const a = parse(left);
  const b = parse(right);
  if (a === null || b === null) return left === right ? 0 : left < right ? -1 : 1;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
  }
  return 0;
}

/** Rewrite one config's YAML as text so comments and key order survive. */
export function rewriteConfigText(
  text: string,
  values: Record<string, unknown>,
): string {
  parseLintConfig(values["lint"], true);
  const inline = legacyInline(values);
  const mode = legacyGuidanceMode(values);
  const skip = skipAfterRewrite(values);
  if (inline !== undefined || mode !== undefined || ("skip" in values && JSON.stringify(skip) !== JSON.stringify(values["skip"]))) {
    const document = parseDocument(text);
    if (inline !== undefined) document.deleteIn(["build", "inline"]);
    // The mode moved into the espalier; migrateOne writes it there.
    if (mode !== undefined) document.deleteIn(["build", "guidanceMode"]);
    const build = document.get("build");
    if (isMap(build) && build.items.length === 0) document.delete("build");
    if ("skip" in values) {
      for (const entry of skip.slice((values["skip"] as string[]).length)) {
        document.addIn(["skip"], entry);
      }
    }
    text = document.toString();
  }
  let lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines = lines.slice(0, -1);

  // Version records are gone, with the blank line that set each apart.
  lines = lines.filter((line, index) => !/^(version|pin)\s*:/.test(line) &&
    !(line.trim() === "" && index > 0 && /^(version|pin)\s*:/.test(lines[index - 1]!)));

  // A project that extends a base takes both from it.
  const additions: string[] = [];
  const inherits = "extends" in values && values["extends"] !== null;
  if (!inherits && !("ignoreFiles" in values)) additions.push("ignoreFiles: []");
  if (!inherits && !("skip" in values)) {
    additions.push(["skip:", ...SHIPPED_SKIP.map((entry) => `  - ${entry}`)].join("\n"));
  }

  let body = lines.join("\n").replace(/^\n+/, "").replace(/\n+$/, "");
  if (additions.length > 0) body = `${body}\n\n${additions.join("\n\n")}`;
  return `${body}\n`;
}

/** The removed `build.guidanceMode`, validated; undefined when the config has none. */
function legacyGuidanceMode(values: Record<string, unknown>): "evolving" | "fixed" | undefined {
  const build = values["build"];
  if (build === null || typeof build !== "object" || Array.isArray(build)) return undefined;
  const entries = build as Record<string, unknown>;
  return "guidanceMode" in entries ? parseLegacyGuidanceMode(entries["guidanceMode"]) : undefined;
}

/**
 * A fixed guidance mode is a lock on the whole espalier: `protection = "locked"`
 * on its root directory module, created when there is none. docs/LOCKS.MD.
 */
function lockRoot(root: string, espalierRoot: string, changes: Change[], others: readonly string[]): void {
  const destination = path.join(root, espalierRoot, "ESPALIER.mjs");
  const planned = changes.find((change) => change.path === destination);
  const declares = (source: string): boolean => /\bexport\s+const\s+protection\b/.test(sourceCode(source));
  // Set apart from what the module already says, by one blank line.
  const appended = (source: string): string => {
    const quote = quoteOf([source], quoteOf(others));
    return `${source}${source === "" || source.endsWith("\n\n") ? "" : source.endsWith("\n") ? "\n" : "\n\n"}export const protection = ${quote}locked${quote};\n`;
  };
  if (planned !== undefined) {
    if (!declares(planned.contents)) planned.contents = appended(planned.contents);
    return;
  }
  const current = existsSync(destination) ? readFileSync(destination, "utf8") : null;
  if (current !== null && declares(current)) return;
  changes.push({ path: destination, contents: appended(current ?? "") });
}

/** The modules of a rule tree, as written. */
function moduleSources(directory: string, skip: string[]): string[] {
  return existsSync(directory) ? listEntries(directory, compileIgnore(skip, "skip")).filter((entry) => entry.endsWith(".mjs")).map((entry) => readFileSync(path.join(directory, entry), "utf8")) : [];
}

/** Validate the obsolete setting before planning either migration write. */
function legacyInline(values: Record<string, unknown>): boolean | undefined {
  const build = values["build"];
  if (build === undefined || build === null) return undefined;
  if (typeof build !== "object" || Array.isArray(build)) {
    fail("config_invalid_value", "build must be a mapping");
  }
  const entries = build as Record<string, unknown>;
  for (const key of Object.keys(entries)) {
    if (!["filename", "espalierGuidance", "guidanceMode", "inline"].includes(key)) {
      fail("config_unknown_key", `unknown configuration key "build.${key}"`);
    }
  }
  if ("guidanceMode" in entries) parseLegacyGuidanceMode(entries["guidanceMode"]);
  if (!("inline" in entries)) return undefined;
  if (typeof entries["inline"] !== "boolean") {
    fail("config_invalid_value", "build.inline must be a boolean");
  }
  return entries["inline"];
}

/** Change only the frontmatter; the authored Markdown body stays byte-for-byte. */
function foldRoot(text: string, source: string): string {
  const framed = /^---[^\S\n]*\r?\n(?:([\s\S]*?)\r?\n)?---[^\S\n]*(?:\r?\n|$)/.exec(text);
  if (framed === null) {
    if (/^---[^\S\n]*(?:\r?\n|$)/.test(text)) {
      fail("malformed_node_description", `${source}: frontmatter has no closing delimiter`);
    }
    return `---\nfold: true\n---\n${text}`;
  }
  const document = parseDocument(framed[1] ?? "");
  if (document.errors.length > 0 || (document.contents !== null && !isMap(document.contents))) {
    fail("malformed_node_description", `${source}: frontmatter must be a valid YAML mapping`);
  }
  const description = document.get("description");
  const fold = document.get("fold");
  if (document.has("description") && typeof description !== "string") {
    fail("malformed_node_description", `${source}: \`description\` must be a string`);
  }
  if (document.has("fold") && typeof fold !== "boolean") {
    fail("malformed_node_description", `${source}: \`fold\` must be a boolean`);
  }
  if (fold === true) return text;
  document.set("fold", true);
  return `---\n${document.toString()}---\n${text.slice(framed[0].length)}`;
}

function discoverChildren(
  root: string,
  configPath: string,
  values: Record<string, unknown>,
  ignore: string[],
): string[] {
  const written = typeof values["root"] === "string" ? values["root"] : "espalier";
  const espalierRoot = path.posix
    .normalize(written.split(path.sep).join("/"))
    .replace(/\/+$/, "");

  let ignoreFiles: string[] = [];
  if ("ignoreFiles" in values) {
    const listed = values["ignoreFiles"];
    if (!Array.isArray(listed) || listed.some((entry) => typeof entry !== "string")) {
      fail("config_invalid_value", "ignoreFiles must be a list of strings");
    }
    ignoreFiles = listed as string[];
  }

  const ignoreRules = compileIgnore(ignore);
  // A base's configuration names ignore files of the projects that extend it.
  // Without them nothing says what is hidden here, installed packages
  // included, so no directory is taken for a child.
  if (ignoreFiles.some((entry) => !existsSync(path.join(root, entry)))) return [];
  const visibilityRules = ignoreFiles.map((entry) =>
    compileVisibility(readIgnoreFile(root, entry), entry),
  );
  const discoverGitignores = ignoreFiles.includes(".gitignore");
  const configRelative = path.relative(root, configPath).split(path.sep).join("/");

  const candidates = collectCandidates(
    root,
    ignoreRules,
    espalierRoot === "" || espalierRoot === "." ? undefined : espalierRoot,
    (absolute, at) => {
      const origin = `${at}/${IGNORE_FILENAME}`;
      if (!existsSync(path.join(absolute, IGNORE_FILENAME))) return [];
      return compileIgnore(readFileSync(path.join(absolute, IGNORE_FILENAME), "utf8").split("\n"), origin, at);
    },
    undefined,
    visibilityRules,
    (absolute, at) => {
      if (!discoverGitignores || !existsSync(path.join(absolute, ".gitignore"))) return [];
      const origin = `${at}/.gitignore`;
      return [compileVisibility(readFileSync(path.join(root, origin), "utf8").split("\n"), origin, at)];
    },
  );

  return findChildren(candidates, configRelative, ignoreRules);
}

/** One project's migration, planned: what it writes and removes, and what it reports once that is done. */
interface Planned {
  writes: { path: string; contents: string }[];
  removes: string[];
  /** The rule tree, whose directories a rename may empty. */
  rules: string;
  report: (() => void)[];
}

async function planOne(options: MigrateOptions, into: Reporter): Promise<{ root: string; children: string[]; planned: Planned }> {
  const configPath = locateConfig(options.config, options.cwd);
  const root = path.dirname(configPath);
  const { text, values } = readConfigFile(configPath);
  // Nothing is said to be written until every project has a plan.
  const planned: Planned = { writes: [], removes: [], rules: "", report: [] };
  const reporter: Pick<Reporter, "record" | "warning"> = {
    record: (entry) => { planned.report.push(() => into.record(entry)); },
    warning: (message) => { planned.report.push(() => into.warning(message)); },
  };

  for (const key of Object.keys(values)) {
    if (!CURRENT_KEYS.has(key)) {
      fail("config_unknown_key", `unknown configuration key "${key}"`);
    }
  }

  const inline = legacyInline(values);
  const written = "root" in values ? values["root"] : "espalier";
  if (typeof written !== "string" || path.isAbsolute(written) || written.split(/[\\/]/).includes("..")) {
    fail("config_invalid_value", "root must be a relative path inside the repository");
  }
  const espalierRoot = path.posix.normalize(written.split(path.sep).join("/")).replace(/\/+$/, "");
  if (espalierRoot === "" || espalierRoot === ".") {
    fail("config_invalid_value", "root must name a directory inside the repository");
  }
  const wanted = rewriteConfigText(text, values);
  const skip = "skip" in values || (values["extends"] ?? null) === null ? skipAfterRewrite(values) : inheritedSkip(configPath, root);
  const ignorePath = path.join(root, IGNORE_FILENAME);
  const previousIgnore = existsSync(ignorePath) ? readFileSync(ignorePath, "utf8") : "";
  let wantedIgnore = previousIgnore;
  let unreviewed = false;
  if (upgradesDotPaths(values)) {
    const rules = compileIgnore(previousIgnore.split("\n"));
    if (!ignores(rules, ".git") || !ignores(rules, ".git", true) ||
        !ignores(rules, "nested/.git") || !ignores(rules, "nested/.git", true)) {
      wantedIgnore += `${wantedIgnore.endsWith("\n") || wantedIgnore === "" ? "" : "\n"}\n# Version control metadata. Remove this entry to govern it explicitly.\n.git\n`;
    }
    unreviewed = reviewDotEntries(path.join(root, espalierRoot), espalierRoot, skip, reporter);
  }
  const changes = planGrammarMigration(root, espalierRoot, skip, inline === true);
  if (legacyGuidanceMode(values) === "fixed") lockRoot(root, espalierRoot, changes, moduleSources(path.join(root, espalierRoot), skip));
  // Every config before 0.11.0 records its version, and this run removes it,
  // so masks are rewritten exactly once.
  if ("pin" in values || "version" in values) {
    if (planEitherCaseMasks(root, espalierRoot, skip, changes) > 0) {
      reporter.warning("`A` and `X` in masks now mean capitals only; masks that used them were renamed to `l` and `w`, which match what they did. Tighten any that meant capitals back to `A` or `X`.");
    }
  }
  planQuotedNames(root, espalierRoot, skip, changes, reporter);
  // A config that records what older releases wrote dates its espalier.
  const dated = "pin" in values || "version" in values || inline !== undefined || legacyGuidanceMode(values) !== undefined;
  const guideAt = guidePath({ root, espalierRoot, skip });
  const guide = guideAt !== null && existsSync(path.join(root, guideAt)) ? readFileSync(path.join(root, guideAt), "utf8") : null;
  const within = path.relative(options.from ?? root, root).split(path.sep).join("/");
  const warn = (message: string): void => reporter.warning(within === "" ? message : `${within}/${message}`);
  await planProtection({
    root, espalierRoot, skip, configPath, configText: wanted, changes, warn, unreviewed, dryRun: options.dryRun,
    predates: dated || guidePredatesMap(guide), mapped: guideHasMap(guide), unbuilt: isUnbuiltBase(configPath, root),
  });
  if ((values["lint"] as Record<string, unknown> | undefined)?.["bases"] !== undefined) {
    warn(`${path.relative(root, configPath).split(path.sep).join("/")}: decide: \`lint.bases\` is left as it is, and lint and build stop while it is there. Locks and frozen files answer to the revision --base names alone now. If its module compared with a release too, that is \`lint.released\`, which a rule's \`beforeRelease\` compares with; write this in its place, or else delete the key:\n  lint:\n    released: ${tagPattern(root) ?? "<tag pattern or branch>"}`);
  }
  reviewGuidanceMode(path.join(root, espalierRoot), espalierRoot, skip, reporter);
  for (const change of changes) {
    if (!change.drop) planned.writes.push({ path: change.path, contents: change.contents });
    if (change.remove) planned.removes.push(change.remove);
    if (!change.drop) reporter.record({ kind: "written", path: path.relative(root, change.path).split(path.sep).join("/") });
    if (change.remove) reporter.record({ kind: "deleted", path: path.relative(root, change.remove).split(path.sep).join("/") });
  }
  planned.rules = path.join(root, espalierRoot);
  const reported = path.relative(root, configPath).split(path.sep).join("/") || CONFIG_FILENAME;
  if (wanted === text) {
    reporter.record({ kind: "skipped", path: reported });
  } else {
    planned.writes.push({ path: configPath, contents: wanted });
    reporter.record({ kind: "written", path: reported });
  }

  if (wantedIgnore !== previousIgnore) {
    planned.writes.push({ path: ignorePath, contents: wantedIgnore });
    reporter.record({ kind: "written", path: IGNORE_FILENAME });
  }
  // An old guide is what shows that this espalier is old, so it stays until
  // the upgrade it waits for is done. An absent one is the first build's to
  // write: a base's rules are published as they stand, and may never be built.
  if (guide !== null && guideAt !== null && !(unreviewed && guidePredatesMap(guide))) {
    const wantedGuide = shippedGuide(guide, guideAt, isUnbuiltBase(configPath, root) ? BASE_RULES : undefined);
    if (wantedGuide !== null && wantedGuide !== guide) {
      planned.writes.push({ path: path.join(root, guideAt), contents: wantedGuide });
      reporter.record({ kind: "written", path: guideAt });
    }
  }

  return { root, planned, children: discoverChildren(root, configPath, values, wantedIgnore.split("\n")) };
}

/** Writes every plan, or puts back what it wrote when one write fails. */
function apply(plans: readonly Planned[]): void {
  const originals = new Map<string, Buffer | null>();
  const keep = (file: string): void => { if (!originals.has(file)) originals.set(file, existsSync(file) ? readFileSync(file) : null); };
  try {
    for (const { writes, removes } of plans) {
      for (const { path: file, contents } of writes) {
        keep(file);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, contents, "utf8");
      }
      for (const file of removes) {
        keep(file);
        unlinkSync(file);
      }
    }
  } catch (cause) {
    for (const [file, contents] of originals) {
      if (contents === null) rmSync(file, { force: true });
      else writeFileSync(file, contents);
    }
    throw cause;
  }
  // A directory a rename emptied goes with it, deepest first.
  for (const { removes, rules } of plans) {
    for (let directory of [...new Set(removes.map((file) => path.dirname(file)))].sort((a, b) => b.length - a.length)) {
      while (directory.startsWith(rules + path.sep) && existsSync(directory) && readdirSync(directory).length === 0) {
        rmdirSync(directory);
        directory = path.dirname(directory);
      }
    }
  }
}

/**
 * Whether the config predates 0.7.0, which made dot-prefixed paths eligible:
 * a `version` key, or a `pin` below 0.7.0. The version record is read here
 * for the last time, as it is removed.
 */
function upgradesDotPaths(values: Record<string, unknown>): boolean {
  if ("version" in values) return true;
  return typeof values["pin"] === "string" && compareRelease(values["pin"], "0.7.0") < 0;
}

/** Report old hidden boundaries without opening them or importing rule modules, and whether there are any. */
function reviewDotEntries(root: string, source: string, skip: string[], reporter: Pick<Reporter, "warning">): boolean {
  if (!existsSync(root)) return false;
  let found = false;
  const rules = compileIgnore(skip, "skip");
  const ancestors = new Set<string>();
  const walk = (directory: string, prefix: string): void => {
    let identity: string;
    let entries;
    try {
      identity = realpathSync(directory);
      if (ancestors.has(identity)) return;
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      reporter.warning(`${source}${prefix ? `/${prefix}` : ""}: could not inspect rule-tree entries; review dot-prefixed paths before lint or build`);
      return;
    }
    ancestors.add(identity);
    for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (relative === ".cache" || ignores(rules, relative, entry.isDirectory()) ||
          (entry.isSymbolicLink() && ignores(rules, relative, true))) continue;
      if (entry.name.startsWith(".")) {
        reporter.warning(`${source}/${relative}: previously hidden rule-tree entry is now eligible; review it as a rule or exclude it explicitly with skip`);
        found = true;
        continue;
      }
      const absolute = path.join(directory, entry.name);
      let directoryEntry = entry.isDirectory();
      if (entry.isSymbolicLink()) {
        try { directoryEntry = statSync(absolute).isDirectory(); } catch { continue; }
      }
      if (directoryEntry) walk(absolute, relative);
    }
    ancestors.delete(identity);
  };
  walk(root, "");
  return found;
}

/** Whether the configuration names an ignore file only the projects that extend it have, so nothing is built here. */
function isUnbuiltBase(configPath: string, root: string): boolean {
  try {
    return missingIgnoreFiles(loadConfig(configPath, root, { ignoreRemoved: true })).length > 0;
  } catch (cause) {
    if (!(cause instanceof OperationalError)) throw cause;
    return false;
  }
}

/** The skip patterns a project that lists none takes from its base, or the shipped ones where that cannot be read. */
function inheritedSkip(configPath: string, root: string): string[] {
  try {
    return loadConfig(configPath, root, { ignoreRemoved: true }).skip;
  } catch (cause) {
    if (!(cause instanceof OperationalError)) throw cause;
    return SHIPPED_SKIP;
  }
}

function skipAfterRewrite(values: Record<string, unknown>): string[] {
  if (!("skip" in values)) return SHIPPED_SKIP;
  const listed = values["skip"];
  if (!Array.isArray(listed) || listed.some((entry) => typeof entry !== "string")) {
    fail("config_invalid_value", "skip must be a list of strings");
  }
  const skip = [...listed] as string[];
  if (upgradesDotPaths(values)) {
    for (const entry of [".git", ".gitkeep"]) {
      const rules = compileIgnore(skip, "skip");
      if (!ignores(rules, entry) || !ignores(rules, entry, true) ||
          !ignores(rules, `nested/${entry}`) || !ignores(rules, `nested/${entry}`, true)) skip.push(entry);
    }
  }
  return skip;
}

export async function migrate(options: MigrateOptions, reporter: Reporter): Promise<number> {
  const plans: Planned[] = [];
  const older: string[] = [];
  const collect = async (one: MigrateOptions, into: Reporter): Promise<number> => {
    const { root, children, planned } = await planOne(one, into);
    plans.push(planned);
    const from = one.from ?? root;
    for (const found of olderEspaliers(root)) older.push(`${path.relative(from, root).split(path.sep).join("/") || "."}: ${found}`);
    // A project that cannot be planned is reported and the walk carries on,
    // so a run that writes nothing still names all of what is wrong.
    return await eachChild(root, children, into, (childRoot, childReporter) =>
      collect({ ...one, cwd: childRoot, config: undefined, from }, childReporter));
  };
  const failed = await collect(options, reporter);
  if (failed !== 0) return failed;
  // An older release skips an export it does not know, so it would pass every
  // change to what the migrated rules protect. It says nothing, so this does.
  const release = `Releases before ${PROTECTION_RELEASE} skip \`protection\` and report nothing when a locked rule or a frozen file changes. Install ${PROTECTION_RELEASE} or later in every place named here, all at once`;
  if (older.length > 0 && !options.dryRun) {
    fail("older_espalier", `an older espalier would check what this run converts, so nothing was written:\n  ${older.join("\n  ")}\n${release}, then run espalier migrate again`, { found: older });
  }
  if (!options.dryRun) apply(plans);
  for (const { report } of plans) for (const say of report) say();
  if (older.length > 0) reporter.warning(`espalier migrate will refuse to write here while an older espalier is in use:\n  ${older.join("\n  ")}\n${release}`);
  return 0;
}

/** Keep authored annotations and unknown metadata without echoing converted fields. */
function remainingFrontmatter(source: string): string {
  const document = parseDocument(source);
  const comments: string[] = [];
  const retainComment = (text: string | null | undefined): void => {
    if (text) comments.push(...text.split("\n").map((line) => `#${line}`));
  };
  if (isMap(document.contents)) {
    for (const key of ["description", "fold"]) {
      const pair = document.contents.items.find((item) => isNode(item.key) && item.key.toJSON() === key);
      if (!pair) continue;
      for (const node of [pair.key, pair.value]) {
        if (isNode(node)) { retainComment(node.commentBefore); retainComment(node.comment); }
      }
      document.delete(key);
    }
    if (document.contents.items.length > 0) {
      comments.push(document.toString({ verifyAliasOrder: false }).trimEnd());
    } else {
      retainComment(document.commentBefore);
      retainComment(document.contents.commentBefore);
      retainComment(document.contents.comment);
      retainComment(document.comment);
    }
  } else {
    retainComment(document.commentBefore);
    retainComment(document.comment);
  }
  return comments.flatMap((text) => text.split("\n")).map((line) => `// ${line}\n`).join("");
}

/** Ordinary template literals retain readable line breaks without evaluating Markdown. */
function proseLiteral(body: string): string {
  const escaped = body.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${")
    .replace(/[\u0000-\u0008\u000b-\u001f]/g, (char) => `\\x${char.charCodeAt(0).toString(16).padStart(2, "0")}`);
  return `\`${escaped}\``;
}

/**
 * `rule` became `guidance`, on the module and inside each grouping. Only
 * direct declarations are rewritten; a destructured or re-exported `rule`
 * has no source-only rewrite and is reported instead.
 */
function renameRuleExport(source: string, entry: string): string {
  const code = sourceCode(source);
  const edits: Array<[number, number]> = [];
  for (const match of code.matchAll(/(^|\n)[ \t]*export\s+(?:const|async\s+function|function)\s+(rule)\b/g)) {
    const at = match.index! + match[0].length - "rule".length;
    edits.push([at, at + "rule".length]);
  }
  const groups = /export\s+const\s+groups\s*=\s*\{/.exec(code);
  if (groups !== null) {
    let depth = 0;
    let end = code.length;
    for (let i = groups.index + groups[0].length - 1; i < code.length; i += 1) {
      if (code[i] === "{") depth += 1;
      else if (code[i] === "}" && --depth === 0) { end = i; break; }
    }
    for (const match of code.slice(groups.index, end).matchAll(/(^|[{,]\s*)(rule)\s*:/g)) {
      const at = groups.index + match.index! + match[1]!.length;
      edits.push([at, at + "rule".length]);
    }
  }
  if (/export\s+(?:const\s*)?\{[^}]*\brule\b/.test(code)) {
    fail("module_invalid_export", `${entry}: rename the destructured or re-exported \`rule\` to \`guidance\` by hand before migrating`);
  }
  let out = source;
  for (const [start, end] of edits.sort((a, b) => b[0] - a[0])) out = `${out.slice(0, start)}guidance${out.slice(end)}`;
  return out;
}

/**
 * 0.11.0 made `A` and `X` capitals only; what they matched before is `l` and
 * `w`. Only a mask changes: a list keeps its letters, and so does a literal
 * name, which is not a pattern. docs/MATCHING.MD "Masks".
 */
export function eitherCaseMasks(name: string): string {
  return name.replace(/\[([A-Za-z_][A-Za-z0-9_]*)=([^\]{][^\]]*)\]/g, (_, capture: string, mask: string) =>
    `[${capture}=${mask.replace(/A/g, "l").replace(/X/g, "w")}]`);
}

/**
 * Rename every module whose path holds an `A` or `X` mask, and rewrite the
 * `instanceOf` paths that name one, on top of the conversions already planned.
 */
function planEitherCaseMasks(root: string, rules: string, skip: string[], changes: Change[]): number {
  const directory = path.join(root, rules);
  if (!existsSync(directory)) return 0;
  let renamed = 0;
  const entries = listEntries(directory, compileIgnore(skip, "skip"));
  const literal = (file: string): boolean => existsSync(file) && /\bliteralName\s*[=:]\s*true\b/.test(sourceCode(readFileSync(file, "utf8")));
  // A segment keeps its letters when its own module declares a literal name.
  const rename = (entry: string): string => {
    const segments = entry.split("/");
    return segments.map((segment, index) => {
      const last = index === segments.length - 1;
      const own = last ? [path.join(directory, entry)]
        : ["ESPALIER.mjs", "ESPALIER.MD"].map((name) => path.join(directory, ...segments.slice(0, index + 1), name));
      return own.some(literal) ? segment : eitherCaseMasks(segment);
    }).join("/");
  };
  const instanceOf = /(\bexport\s+const\s+instanceOf\s*=\s*)(["'`])([^"'`]*)\2/;
  for (const entry of entries) {
    const absolute = path.join(directory, entry);
    const planned = changes.find((change) => change.path === absolute || change.remove === absolute);
    const source = planned?.contents ?? readFileSync(absolute, "utf8");
    const contents = source.replace(instanceOf, (_, lead: string, quote: string, target: string) => `${lead}${quote}${eitherCaseMasks(target)}${quote}`);
    // A planned conversion, such as ESPALIER.MD to ESPALIER.mjs, moves with its directory.
    const destination = path.join(directory, rename(path.relative(directory, planned?.path ?? absolute).split(path.sep).join("/")));
    if (destination !== (planned?.path ?? absolute)) renamed += 1;
    if (planned !== undefined) {
      planned.contents = contents;
      if (destination !== planned.path) { planned.remove ??= absolute; planned.path = destination; }
    } else if (destination !== absolute || contents !== source) {
      changes.push({ path: destination, contents, ...(destination === absolute ? {} : { remove: absolute }) });
    }
  }
  return renamed;
}

/**
 * Computed guidance that read \`config.build.guidanceMode\` now reads nothing,
 * and its text changes without an error. Migration does not run authored code
 * or rewrite it, so it names each module whose code reads the setting: parsed,
 * so a read inside a template literal counts and prose that names it does not.
 */
function reviewGuidanceMode(directory: string, source: string, skip: string[], reporter: Pick<Reporter, "warning">): void {
  if (!existsSync(directory)) return;
  const reads = (node: unknown): boolean => {
    if (node === null || typeof node !== "object") return false;
    const record = node as Record<string, unknown>;
    if (record["type"] === "Identifier" && record["name"] === "guidanceMode") return true;
    if (record["type"] === "MemberExpression" && record["computed"] === true) {
      const property = record["property"] as Record<string, unknown>;
      if (property["type"] === "Literal" && property["value"] === "guidanceMode") return true;
    }
    return Object.values(record).some((value) => Array.isArray(value) ? value.some(reads) : reads(value));
  };
  for (const entry of listEntries(directory, compileIgnore(skip, "skip"))) {
    if (!entry.endsWith(".mjs")) continue;
    let program: unknown;
    // A module that does not parse is lint's to report, not migration's.
    try { program = parse(readFileSync(path.join(directory, entry), "utf8"), { ecmaVersion: "latest", sourceType: "module" }); } catch { continue; }
    if (reads(program)) reporter.warning(`${source}/${entry}: reads \`build.guidanceMode\`, which no longer exists; read the context's \`protection\` instead`);
  }
}

/** Plan all syntax conversions before changing configuration or authored inputs. */
function planGrammarMigration(root: string, rules: string, skip: string[], fold: boolean): Change[] {
  const directory = path.join(root, rules);
  const entries = existsSync(directory) ? listEntries(directory, compileIgnore(skip, "skip")) : [];
  const changes: Change[] = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry);
    if (path.basename(entry) === "ESPALIER.MD") {
      const destination = absolute.slice(0, -"ESPALIER.MD".length) + "ESPALIER.mjs";
      if (existsSync(destination)) fail("malformed_node_description", `${entry}: both directory formats exist; resolve the conflict before migrating`);
      const original = readFileSync(absolute, "utf8");
      // Validate the complete frontmatter before generating executable source.
      foldRoot(original, entry);
      const doc = readLegacyNodeDoc(absolute, entry);
      const framed = /^---[^\S\n]*\r?\n(?:([\s\S]*?)\r?\n)?---[^\S\n]*(?:\r?\n|$)/.exec(original);
      const comment = framed ? remainingFrontmatter(framed[1] ?? "") : "";
      const body = framed ? original.slice(framed[0].length) : original;
      const exports = [
        ...(doc.description === null ? [] : [`export const description = ${JSON.stringify(doc.description)};`]),
        ...(doc.fold || (fold && entry === "ESPALIER.MD") ? ["export const fold = true;"] : []),
        ...(body === "" ? [] : [`export const guidance = ${proseLiteral(body)};`]),
      ];
      changes.push({ path: destination, remove: absolute, contents: comment + exports.join("\n") + (exports.length ? "\n" : "") });
      continue;
    }
    if (!entry.endsWith(".mjs") || path.basename(entry) === "ESPALIER.mjs") continue;
    const original = readFileSync(absolute, "utf8");
    const source = renameRuleExport(original, entry);
    const renamed = source !== original;
    // Constraints have nothing else to migrate; a literal name only looks
    // dynamic, and its `optional` is a named file's; a dynamic name with
    // `instanceOf` declares a group, and its `optional` is the group's.
    if (quoteMask(entry).includes("[...") || /\bexport\s+const\s+(literalName\s*=\s*true|instanceOf)\b/.test(sourceCode(source))
        || !dynamicLeaf(path.basename(entry).slice(0, -4), entry)) {
      if (renamed) changes.push({ path: absolute, contents: source });
      continue;
    }
    // Only a direct literal declaration has a source-only, unambiguous rewrite.
    const declaration = /(^|\n)([ \t]*)export\s+const\s+optional\s*=\s*(true|false)\s*;/g;
    const code = sourceCode(source);
    const found = [...code.matchAll(declaration)];
    if (found.length === 1 && !/\bminMatches\b/.test(code)) {
      const match = found[0]!;
      const start = match.index!;
      const original = source.slice(start, start + match[0].length);
      const nameAt = match[0].indexOf("optional");
      const valueAt = match[0].lastIndexOf(match[3]!);
      const replacement = original.slice(0, nameAt) + "minMatches" + original.slice(nameAt + "optional".length, valueAt) +
        (match[3] === "false" ? "1" : "0") + original.slice(valueAt + match[3]!.length);
      changes.push({ path: absolute, contents: source.slice(0, start) + replacement + source.slice(start + match[0].length) });
    } else if (/export[^;]*\boptional\b/.test(code)) {
      fail("module_invalid_export", `${entry}: convert the computed or re-exported optional value to minMatches before migrating (false becomes 1; true becomes 0)`);
    } else if (renamed) {
      changes.push({ path: absolute, contents: source });
    }
  }
  if (fold && !entries.includes("ESPALIER.MD")) {
    const target = path.join(directory, "ESPALIER.mjs");
    if (existsSync(target)) {
      const source = readFileSync(target, "utf8");
      const code = sourceCode(source);
      if (/export\s+const\s+fold\s*=\s*true\s*;/.test(code)) return changes;
      const declaration = /export\s+const\s+fold\s*=\s*(false)\s*;/.exec(code);
      if (declaration) {
        const at = declaration.index + declaration[0].lastIndexOf("false");
        changes.push({ path: target, contents: source.slice(0, at) + "true" + source.slice(at + 5) });
      }
      else if (/\bfold\b/.test(code)) fail("malformed_node_description", "set fold = true in the directory module before migrating inline placement");
      else changes.push({ path: target, contents: `${source}\nexport const fold = true;\n` });
    } else changes.push({ path: target, contents: "export const fold = true;\n" });
  }
  return changes;
}

/** Whether a leaf reads as a dynamic name; one that does not parse is left for lint to report. */
function dynamicLeaf(leaf: string, entry: string): boolean {
  try {
    return parseStructuralLeaf(leaf, entry).dynamic;
  } catch {
    return false;
  }
}

/**
 * Whether a name's quotes read as quotes: each one opened and closed, none
 * empty, and none inside a placeholder or a pair of braces. A name where they
 * do not was written before quotes existed, with its apostrophes as text.
 */
export function quotesRead(name: string): boolean {
  let depth = 0;
  for (let i = 0; i < name.length; i += 1) {
    const char = name[i]!;
    if (char === "[" || char === "{") depth += 1;
    else if (char === "]" || char === "}") depth = Math.max(0, depth - 1);
    else if (char === "'") {
      if (depth > 0) return false;
      let close = i + 1;
      while (close < name.length && !(name[close] === "'" && name[close + 1] !== "'")) close += name[close] === "'" ? 2 : 1;
      if (close >= name.length || close === i + 1) return false;
      i = close;
    }
  }
  return true;
}

/**
 * A name written before quotes existed, with each apostrophe quoted as text:
 * the run of text around it, from the placeholder or start before it to the
 * end of its dotted part, so `it's.md` is `'it''s'.md`. Placeholders and
 * braces keep their meaning. docs/MATCHING.MD "Literal names".
 */
export function quoteApostrophes(name: string): string {
  let out = "";
  let run = "";
  let depth = 0;
  const flush = (): void => {
    if (!run.includes("'")) out += run;
    else {
      const last = run.lastIndexOf("'");
      const dot = run.indexOf(".", last);
      const end = dot === -1 ? run.length : dot;
      out += `'${run.slice(0, end).replace(/'/g, "''")}'${run.slice(end)}`;
    }
    run = "";
  };
  for (const char of name) {
    if (depth === 0 && (char === "[" || char === "{")) flush();
    if (char === "[" || char === "{") depth += 1;
    if (depth > 0) out += char;
    else run += char;
    if (char === "]" || char === "}") depth = Math.max(0, depth - 1);
  }
  flush();
  return out;
}

/** A direct `literalName` declaration, its line included. */
const LITERAL_NAME = /(^|\n)[ \t]*export\s+const\s+literalName\s*=\s*(true|false)\s*;?[ \t]*(?=\r?\n|$)/;

/** `instanceOf` as a plain string, in any of JavaScript's three quotes. */
const INSTANCE_OF = /(\bexport\s+const\s+instanceOf\s*=\s*)(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`([^`$\\]*)`)/;

/**
 * `literalName` is removed: a name holding brackets quotes them. A module
 * exporting `literalName = true` moves to its quoted name and loses the
 * export; a directory module left holding nothing is deleted when the
 * directory has other modules to keep it. A name with an apostrophe that does
 * not read as quotes has the apostrophe quoted, and an `instanceOf` naming a
 * renamed module or directory is rewritten to the new name. A name whose quotes
 * read as quotes but hold nothing that needed quoting is reported: it may be
 * an apostrophe written before quotes existed. docs/MATCHING.MD "Literal names".
 */
function planQuotedNames(root: string, rules: string, skip: string[], changes: Change[], reporter: Pick<Reporter, "warning">): void {
  const directory = path.join(root, rules);
  if (!existsSync(directory)) return;
  const entries = listEntries(directory, compileIgnore(skip, "skip"));
  const planned = (absolute: string): Change | undefined => changes.find((change) => change.path === absolute || change.remove === absolute);
  const contentsOf = (absolute: string): string | null => {
    const change = planned(absolute);
    if (change !== undefined) return change.contents;
    return existsSync(absolute) ? readFileSync(absolute, "utf8") : null;
  };
  const declared = (absolute: string): RegExpExecArray | null => {
    const source = contentsOf(absolute);
    if (source === null) return null;
    const found = LITERAL_NAME.exec(sourceCode(source));
    return found === null ? null : found;
  };
  const literal = (absolute: string): boolean => declared(absolute)?.[2] === "true";
  const warned = new Set<string>();
  /** Where a name of the current tree moves, segment by segment, judged on the original path. */
  const renamed = (original: string, current: string, module: boolean): string => {
    const segments = original.split("/");
    const now = current.split("/");
    return now.map((segment, index) => {
      const last = index === now.length - 1;
      const isModule = module && last;
      if (isModule && (segment === NODE_DESCRIPTION || segment === "ESPALIER.MD")) return segment;
      const own = isModule
        ? path.join(directory, original)
        : path.join(directory, ...segments.slice(0, index + 1), NODE_DESCRIPTION);
      const name = isModule ? segment.slice(0, -".mjs".length) : segment;
      const suffix = isModule ? ".mjs" : "";
      // A constraint's leaf is a rule name and a selector, and takes no quotes.
      if (isModule && segments.some((part) => quoteMask(part).includes("[..."))) return segment;
      if (literal(own)) return quoteName(name) + suffix;
      if (!name.includes("'")) return segment;
      if (!quotesRead(name)) return quoteApostrophes(name) + suffix;
      const where = segments.slice(0, index + 1).join("/");
      if (!warned.has(where) && needlessQuotes(name)) {
        warned.add(where);
        reporter.warning(`${rules}/${where}: a quote in a rule-tree name opens quoted text, so "${name}" names "${unquote(name)}"; if its quotes are apostrophes, write each as '' inside quotes, as in 'O''Brien'`);
      }
      return segment;
    }).join("/");
  };

  // Every move first, so a reference can be rewritten to where its target goes.
  const moves = new Map<string, string>();
  const moved: { absolute: string; from: string; to: string }[] = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry);
    const change = planned(absolute);
    const current = path.relative(directory, change?.path ?? absolute).split(path.sep).join("/");
    const destination = renamed(entry, current, true);
    moved.push({ absolute, from: current, to: destination });
    const from = current.split("/");
    const to = destination.split("/");
    for (let depth = 1; depth <= from.length; depth += 1) moves.set(from.slice(0, depth).join("/"), to.slice(0, depth).join("/"));
  }

  for (const { absolute, from, to } of moved) {
    const change = planned(absolute);
    const source = contentsOf(absolute)!;
    let contents = source;
    const own = LITERAL_NAME.exec(sourceCode(contents));
    if (own !== null) contents = contents.slice(0, own.index) + (own.index === 0 ? "" : "\n") + contents.slice(own.index + own[0].length).replace(/^\r?\n/, own.index === 0 ? "" : "");
    contents = contents.replace(INSTANCE_OF, (whole: string, lead: string, double?: string, single?: string, back?: string) => {
      const raw = double ?? single ?? back ?? "";
      const value = back !== undefined ? raw : raw.replace(/\\(.)/g, "$1");
      const at = path.posix.dirname(from) === "." ? "" : path.posix.dirname(from);
      const isDirectory = path.posix.basename(from) === NODE_DESCRIPTION;
      // A directory names a sibling directory, a rule module a sibling module.
      const target = isDirectory
        ? path.posix.normalize(path.posix.join(at, value))
        : path.posix.join(at, `${value.replace(/^\.\//, "").replace(/\.mjs$/, "")}.mjs`);
      const destination = moves.get(target);
      if (destination === undefined || destination === target) return whole;
      const name = path.posix.basename(destination);
      const written = `${value.slice(0, value.lastIndexOf("/") + 1)}${value.endsWith(".mjs") || isDirectory ? name : name.slice(0, -".mjs".length)}`;
      return `${lead}${JSON.stringify(written)}`;
    });
    const destination = path.join(directory, to);
    const drop = path.posix.basename(to) === NODE_DESCRIPTION && own !== null && sourceCode(contents).trim() === ""
      && entries.some((other) => other !== path.relative(directory, absolute).split(path.sep).join("/")
        && other.startsWith(`${path.posix.dirname(path.relative(directory, absolute).split(path.sep).join("/"))}/`));
    if (drop) {
      // Nothing is left but a name the directory's other modules already keep.
      if (change !== undefined) {
        change.drop = true;
        change.remove ??= absolute;
      } else changes.push({ path: destination, contents: "", remove: absolute, drop: true });
      continue;
    }
    if (change !== undefined) {
      change.contents = contents;
      if (destination !== change.path) {
        change.remove ??= absolute;
        change.path = destination;
      }
    } else if (destination !== absolute || contents !== source) {
      changes.push({ path: destination, contents, ...(destination === absolute ? {} : { remove: absolute }) });
    }
  }
}

/** Quotes that hold only text a name could have held without them. */
function needlessQuotes(name: string): boolean {
  try {
    parseSegment(name, name);
  } catch {
    return false;
  }
  // `[name]'+'` keeps its plus sign text: unquoted, it would repeat the segment.
  // docs/MATCHING.MD "Recursive directories".
  if (/^\[[^\]']*\](?:\+|\([^)]*\))$/.test(unquote(name))) return false;
  const spans = name.match(/'(?:[^']|'')*'/g) ?? [];
  return spans.length > 0 && spans.every((span) => !/[\[\]{}]|''/.test(span.slice(1, -1)));
}
