// docs/CONFIG.MD, docs/AUTHORING.MD. Discovery, validation, and the shape
// everything else reads.

import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { fail } from "./errors.js";
import { isLinkedWorktree } from "./files.js";
import { compileIgnore, excludedBy, ignores } from "./ignore.js";

export const CONFIG_FILENAME = "espalier.config.yaml";
export const IGNORE_FILENAME = ".espalierignore";

/**
 * The removed `build.guidanceMode`, read only by migrate: `fixed` becomes
 * `needsApproval = { rules: true }` on the espalier root's ESPALIER.mjs. docs/APPROVAL.MD.
 */
export function parseLegacyGuidanceMode(value: unknown): "evolving" | "fixed" {
  if (value !== "evolving" && value !== "fixed") {
    fail("config_invalid_value", "build.guidanceMode must be evolving or fixed");
  }
  return value;
}

export interface Layer {
  /** Display label: the `extends` specifier for base layers, or `espalierRoot` for local. */
  label: string;
  /** What this layer's own configuration calls it, or null. */
  name: string | null;
  /** What this layer says it represents, as Markdown, or null. docs/CONFIG.MD "`description`". */
  description: string | null;
  /** Absolute path to this layer's configuration file. */
  configPath: string;
  /** Absolute path of the directory containing this layer's configuration file. */
  root: string;
  /** Layer-relative directory holding this layer's rule tree. */
  espalierRoot: string;
  /** Absolute path to this layer's rule tree directory (may not exist for an extending layer). */
  rulesDir: string;
  /** Gitignore-syntax skip patterns for walking this layer's rule tree. */
  skip: string[];
  /** Absolute path to this layer's addons module, or null. */
  addon: string | null;
  /** True only for the consuming repository's own layer. */
  local: boolean;
}

export interface Config {
  /** Absolute path of the directory containing the config file. */
  root: string;
  /** Absolute path of the config file itself. */
  configPath: string;
  /** What the project is called, and what heads every generated document. */
  name: string | null;
  /** What this espalier represents, in general terms, as Markdown; never a base's. */
  description: string | null;
  /** The `extends` specifier written in this config, or null. */
  extends: string | null;
  /** Ordered layers from base to local; always contains at least the local layer. */
  layers: Layer[];
  /** Repo-relative directory holding the local espalier tree. */
  espalierRoot: string;
  /** Repo-relative paths holding further ignore patterns, in order. */
  ignoreFiles: string[];
  /**
   * Gitignore-syntax patterns relative to the local espalier root. Matching files
   * are not compiled. docs/CONFIG.MD "`skip`".
   */
  skip: string[];
  /** Lines of `.espalierignore`, or none when the file is not there. */
  ignore: string[];
  /** Repo-relative path to the local addons module, or null. */
  addons: string | null;
  /** Absolute paths to all configured addon modules across layers, base to local. */
  addonPaths: string[];
  lint: {
    jobs: number | "auto";
    /**
     * What a `beforeRelease` compares with: a tag pattern, a revision, or the
     * path of a module that says; never a base's. docs/RELEASES.MD.
     */
    released: string | null;
  };
  build: { filename: string; espalierGuidance: boolean };
}

const KNOWN = new Set(["name", "description", "extends", "root", "ignoreFiles", "skip", "addons", "build", "lint"]);
const KNOWN_BUILD = new Set(["filename", "espalierGuidance"]);

/** Instruction files `init` and `migrate` write into `skip`. docs/CONFIG.MD "`skip`". */
export const SHIPPED_SKIP = ["AGENTS.MD", "AGENTS.md", "CLAUDE.md", ".git", ".gitkeep"];

/** Root instruction file `init` vendors into the espalier. docs/AUTHORING.MD. */
export const AUTHORING_FILENAME = "AGENTS.MD";

/** First line of the shipped contract. Delete it to keep a customized copy. */
export const AUTHORING_SENTINEL =
  "<!-- shipped by espalier; delete this line to keep your own copy -->";

/** The compact authoring contract shipped with the package. */
export function shippedAuthoring(): string {
  return readFileSync(fileURLToPath(new URL("../../authoring/AGENTS.MD", import.meta.url)), "utf8");
}

/** Whether `skip` would actually skip the root authoring file. */
export function skipCoversAuthoring(skip: string[]): boolean {
  return ignores(compileIgnore(skip, "skip"), AUTHORING_FILENAME);
}

/** Paths a `skip` pattern must not match, at the root or one directory down. */
const GRAMMAR_PROBES = ["ESPALIER.mjs", "nested/ESPALIER.mjs", "ESPALIER.MD", "placeholder.mjs", "nested/ESPALIER.MD", "nested/placeholder.mjs"];

export function locateConfig(explicit: string | undefined, cwd: string): string {
  if (explicit !== undefined) {
    const configPath = path.resolve(cwd, explicit);
    if (!existsSync(configPath)) {
      fail("config_not_found", `no config file at ${explicit}`);
    }
    return configPath;
  }

  let at = path.resolve(cwd);
  for (;;) {
    const candidate = path.join(at, CONFIG_FILENAME);
    if (existsSync(candidate)) return candidate;
    const up = path.dirname(at);
    if (up === at || isLinkedWorktree(at)) {
      fail(
        "config_not_found",
        `no ${CONFIG_FILENAME} found in ${cwd} or its enclosing project`,
      );
    }
    at = up;
  }
}

export function readConfigFile(configPath: string, planned?: string): { text: string; values: Record<string, unknown> } {
  const text = planned ?? readFileSync(configPath, "utf8");
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (cause) {
    fail("config_malformed", `${CONFIG_FILENAME} is not valid YAML: ${(cause as Error).message}`);
  }

  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    fail("config_malformed", `${CONFIG_FILENAME} must contain a mapping`);
  }

  return { text, values: raw as Record<string, unknown> };
}

/**
 * Every config in a directory above `from`, nearest first, up to the
 * filesystem root or a linked worktree. Which of them encloses `from`, and
 * whether it delegates it, is `isDelegated` in `repository.ts`.
 */
export function ancestorConfigs(from: string): string[] {
  const found: string[] = [];
  let at = path.resolve(from);
  for (;;) {
    if (isLinkedWorktree(at)) return found;
    const up = path.dirname(at);
    if (up === at) return found;
    at = up;
    const candidate = path.join(at, CONFIG_FILENAME);
    if (existsSync(candidate)) found.push(candidate);
  }
}

function asString(value: unknown, key: string): string {
  if (typeof value !== "string") {
    fail("config_invalid_value", `${key} must be a string`);
  }
  return value;
}

function asBoolean(value: unknown, key: string): boolean {
  if (typeof value !== "boolean") {
    fail("config_invalid_value", `${key} must be true or false`);
  }
  return value;
}

/** Whether `lint.released` names a module that says what was released. */
export const isReleaseModule = (released: string): boolean => released.endsWith(".mjs");

/** The configured limit stays unevaluated so each project sizes its own pool. */
export function parseLintConfig(value: unknown, ignoreRemoved = false, inherited: Config["lint"]["jobs"] = "auto"): Config["lint"] {
  if (value === undefined) return { jobs: inherited, released: null };
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    fail("config_invalid_value", "lint must be a mapping");
  }
  const entries = value as Record<string, unknown>;
  for (const key of Object.keys(entries)) {
    if (key === "bases") {
      if (ignoreRemoved) continue;
      fail("config_unknown_key", "lint.bases has been removed: rules and files that need approval are compared with the revision --base names alone, and what may not break since a release is a rule's `beforeRelease`, compared with the one lint.released names. Delete the key; `espalier help releases` describes both");
    }
    if (key !== "jobs" && key !== "released") fail("config_unknown_key", `unknown configuration key "lint.${key}"`);
  }
  const jobs = "jobs" in entries ? entries["jobs"] : inherited;
  if (jobs !== "auto" && (typeof jobs !== "number" || !Number.isSafeInteger(jobs) || jobs < 1)) {
    fail("config_invalid_value", "lint.jobs must be a positive safe integer or auto");
  }
  const released = entries["released"] ?? null;
  if (released !== null && (typeof released !== "string" || released === "" || /\s/.test(released) || released.startsWith("-"))) {
    fail("config_invalid_value", "lint.released must be a tag pattern such as v*, a revision such as origin/main, or the path of a module ending in .mjs");
  }
  if (released !== null && isReleaseModule(released) && (path.isAbsolute(released) || released.split(/[\\/]/).includes(".."))) {
    fail("config_invalid_value", "lint.released must name a module inside the project, since it is read at the revision --base names");
  }
  return { jobs, released };
}

function canonicalConfigPath(configPath: string): string {
  try { return realpathSync(configPath); }
  catch { return path.resolve(configPath); }
}

export function isRelativeExtends(specifier: string): boolean {
  return specifier === "." || specifier === ".." || specifier.startsWith("./") || specifier.startsWith("../");
}

/**
 * Resolves an `extends` specifier relative to the config file naming it.
 * Every extended target is an `espalier.config.yaml`: a relative directory
 * resolves to `<dir>/espalier.config.yaml`, and a package specifier resolves
 * via Node module resolution anchored at `fromConfigPath`.
 */
export function resolveExtends(specifier: string, fromConfigPath: string): string {
  if (path.isAbsolute(specifier)) {
    fail("config_invalid_value", "extends must be a relative path or package specifier");
  }
  if (isRelativeExtends(specifier)) {
    const resolved = path.resolve(path.dirname(fromConfigPath), specifier);
    if (!existsSync(resolved)) {
      fail("extends_not_found", `extends "${specifier}" could not be resolved from ${fromConfigPath}`, { specifier });
    }
    const stats = statSync(resolved);
    if (stats.isDirectory()) {
      const inside = path.join(resolved, CONFIG_FILENAME);
      if (!existsSync(inside) || !statSync(inside).isFile()) {
        fail("extends_not_found", `extends "${specifier}" directory contains no ${CONFIG_FILENAME}`, { specifier });
      }
      return inside;
    }
    if (stats.isFile()) return resolved;
    fail("extends_not_found", `extends "${specifier}" is not a configuration file or directory`, { specifier });
  }

  let resolved: string;
  try {
    resolved = createRequire(fromConfigPath).resolve(specifier);
  } catch (cause) {
    fail("extends_not_found", `extends "${specifier}" could not be resolved: ${(cause as Error).message}`, { specifier });
  }
  const stats = statSync(resolved, { throwIfNoEntry: false });
  if (stats?.isDirectory()) {
    const inside = path.join(resolved, CONFIG_FILENAME);
    if (!existsSync(inside) || !statSync(inside).isFile()) {
      fail("extends_not_found", `extends "${specifier}" directory contains no ${CONFIG_FILENAME}`, { specifier });
    }
    return inside;
  }
  if (stats?.isFile()) return resolved;
  fail("extends_not_found", `extends "${specifier}" did not resolve to a configuration file`, { specifier });
}

interface LoadOptions {
  ignoreRemoved?: boolean;
  /** Read in place of the named file's own text, as `migrate` plans to write it. */
  text?: string;
}

/**
 * Reads and validates a repository's configuration. A base revision is read
 * with `ignoreRemoved`: it predates the change being checked, so it may still
 * carry the removed `pin`, `version`, `build.guidanceMode`, `build.inline` or
 * `lint.bases`, which mean nothing now. A base that sets `build.guidanceMode` predates
 * them, so nothing needed approval there. docs/APPROVAL.MD "Checking against a base
 * revision".
 */
export function loadConfig(explicit: string | undefined, cwd: string, options: LoadOptions = {}): Config {
  const configPath = locateConfig(explicit, cwd);
  return loadConfigChain(configPath, new Set<string>(), options, null);
}

function loadConfigChain(
  configPath: string,
  visited: Set<string>,
  options: LoadOptions,
  label: string | null,
): Config {
  const canonical = canonicalConfigPath(configPath);
  if (visited.has(canonical)) {
    fail("extends_cycle", `circular extends involving ${label ?? configPath}`, { specifier: label ?? configPath });
  }
  const nextVisited = new Set(visited);
  nextVisited.add(canonical);

  const root = path.dirname(configPath);
  const { values } = readConfigFile(configPath, label === null ? options.text : undefined);

  for (const key of Object.keys(values)) {
    if (key === "version" || key === "pin") {
      if (options.ignoreRemoved === true) continue;
      // Removed version records, named so the fix is obvious. docs/CONFIG.MD.
      fail("config_unknown_key", `${key} has been removed: a repository no longer records an espalier version. Delete the line, or run espalier migrate`);
    }
    if (!KNOWN.has(key)) {
      // A typo in a config file is not something to discover three weeks later
      // when the rule it disabled turns out never to have run.
      fail("config_unknown_key", `unknown configuration key "${key}"`);
    }
  }

  let extendsSpecifier: string | null = null;
  if ("extends" in values && values["extends"] !== null) {
    const raw = asString(values["extends"], "extends").trim();
    if (raw === "" || raw.includes("\n")) {
      fail("config_invalid_value", "extends must be a single non-empty string");
    }
    extendsSpecifier = raw;
  }

  const base = extendsSpecifier === null
    ? null
    : loadConfigChain(resolveExtends(extendsSpecifier, configPath), nextVisited, options, extendsSpecifier);

  // A name rather than a description, so it is not re-wrapped, and one line
  // because a heading is one line. docs/CONFIG.MD "`name`". Never inherited.
  let name: string | null = null;
  if ("name" in values) {
    name = asString(values["name"], "name").trim();
    if (name === "" || name.includes("\n")) {
      fail("config_invalid_value", "name must be a single non-empty line");
    }
  }

  // Several lines are fine here, since it is shown as text and not as a
  // heading. docs/CONFIG.MD "`description`". Never inherited.
  let description: string | null = null;
  if ("description" in values) {
    description = asString(values["description"], "description").trim();
    if (description === "") fail("config_invalid_value", "description must be a non-empty string");
  }

  const written = "root" in values ? asString(values["root"], "root") : "espalier";
  if (path.isAbsolute(written) || written.split(/[\\/]/).includes("..")) {
    fail("config_invalid_value", "root must be a relative path inside the repository");
  }

  // `espalier/` and `./espalier` are the same directory, and the rest of the
  // file invites both spellings — `ignore` uses a trailing slash to *mean* a
  // directory. Every other use of this value compares it against a
  // repository-relative path, which carries neither, so a run configured with
  // one reported every rule module as `unexpected_path`: the espalier root is
  // invisible to matching, and a spelling was deciding whether it was.
  const espalierRoot = path.posix
    .normalize(written.split(path.sep).join("/"))
    .replace(/\/+$/, "");
  if (espalierRoot === "" || espalierRoot === ".") {
    fail("config_invalid_value", "root must name a directory inside the repository");
  }

  const ignoreFiles = base !== null && !("ignoreFiles" in values)
    ? base.ignoreFiles
    : requiredPathList(values, "ignoreFiles");
  const skip = base !== null && !("skip" in values)
    ? base.skip
    : requiredPathList(values, "skip");
  refuseSkipHidingGrammar(skip);

  // docs/CONFIG.MD "`.espalierignore`". Beside the config rather than inside
  // it, because entries carry comments and `build` reads those into the
  // documentation. Local only: never inherited from a base layer.
  let ignore: string[] = [];
  if (label === null) {
    const ignorePath = path.join(root, IGNORE_FILENAME);
    if (existsSync(ignorePath)) {
      ignore = readFileSync(ignorePath, "utf8").split("\n");
    }
  }

  let addons: string | null = null;
  if ("addons" in values && values["addons"] !== null) {
    addons = asString(values["addons"], "addons");
  }
  const resolvedAddon = addons === null ? null : path.resolve(root, addons);
  const addonPaths = [...(base?.addonPaths ?? []), ...(resolvedAddon === null ? [] : [resolvedAddon])];

  let filename = base?.build.filename ?? "AGENTS.MD";
  let espalierGuidance = base?.build.espalierGuidance ?? true;
  if ("build" in values && values["build"] !== null) {
    const build = values["build"];
    if (typeof build !== "object" || Array.isArray(build)) {
      fail("config_invalid_value", "build must be a mapping");
    }
    const entries = build as Record<string, unknown>;
    if ("inline" in entries && options.ignoreRemoved !== true) {
      fail("config_unknown_key", "build.inline has been removed; run espalier migrate to use the ESPALIER.mjs fold export");
    }
    if ("guidanceMode" in entries && options.ignoreRemoved !== true) {
      fail("config_unknown_key", "build.guidanceMode has been removed; run espalier migrate, which turns fixed into `needsApproval = { rules: true }` on the espalier root's ESPALIER.mjs");
    }
    for (const key of Object.keys(entries)) {
      if (!KNOWN_BUILD.has(key) && !(options.ignoreRemoved === true && (key === "inline" || key === "guidanceMode"))) {
        fail("config_unknown_key", `unknown configuration key "build.${key}"`);
      }
    }
    if ("filename" in entries) filename = asString(entries["filename"], "build.filename");
    if ("espalierGuidance" in entries) {
      espalierGuidance = asBoolean(entries["espalierGuidance"], "build.espalierGuidance");
    }
  }

  const lint = parseLintConfig(values["lint"], options.ignoreRemoved, base?.lint.jobs);

  const espalierAbsolute = path.join(root, espalierRoot);
  if (existsSync(espalierAbsolute)) {
    if (!statSync(espalierAbsolute).isDirectory()) {
      fail("espalier_root_missing", `the espalier root "${espalierRoot}" is not a directory`);
    }
  } else if (base === null) {
    fail("espalier_root_missing", `the espalier root "${espalierRoot}" is not a directory`);
  }

  const currentLayer: Layer = {
    label: label ?? espalierRoot,
    name,
    description,
    configPath,
    root,
    espalierRoot,
    rulesDir: espalierAbsolute,
    skip,
    addon: resolvedAddon,
    local: label === null,
  };
  const baseLayers = base === null
    ? []
    : base.layers.map((layer) => (layer.local ? { ...layer, local: false } : layer));

  return {
    root,
    configPath,
    name,
    description,
    extends: extendsSpecifier,
    layers: [...baseLayers, currentLayer],
    espalierRoot,
    ignoreFiles,
    skip,
    ignore,
    addons,
    addonPaths,
    lint,
    build: { filename, espalierGuidance },
  };
}

function requiredPathList(values: Record<string, unknown>, key: "ignoreFiles" | "skip"): string[] {
  if (!(key in values)) {
    if (key === "ignoreFiles") {
      fail(
        "config_missing_ignore_files",
        "ignoreFiles is required. An empty list is []. Run espalier migrate if this configuration predates the key",
      );
    }
    fail(
      "config_missing_skip",
      "skip is required. An empty list is []. Run espalier migrate if this configuration predates the key",
    );
  }
  const listed = values[key];
  if (!Array.isArray(listed) || listed.some((entry) => typeof entry !== "string")) {
    fail("config_invalid_value", `${key} must be a list of strings`);
  }
  for (const entry of listed as string[]) {
    if (entry === "" || path.isAbsolute(entry) || entry.split(/[\\/]/).includes("..")) {
      fail(
        "config_invalid_value",
        `${key} entry ${JSON.stringify(entry)} must be a relative path inside the repository`,
      );
    }
  }
  return listed as string[];
}

function refuseSkipHidingGrammar(skip: string[]): void {
  const rules = compileIgnore(skip, "skip");
  for (const probe of GRAMMAR_PROBES) {
    const parent = path.posix.dirname(probe);
    if (parent !== "." && ignores(rules, parent, true)) continue;
    const rule = excludedBy(rules, probe);
    if (rule !== null) {
      fail(
        "skip_hides_grammar",
        `skip pattern "${rule.pattern}" would hide a rule module or ESPALIER.mjs`,
        { pattern: rule.pattern },
      );
    }
  }
}
