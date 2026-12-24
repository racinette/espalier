// Everything both `lint` and `explain` need: the config, the compiled espalier,
// and the set of files espalier can see.

import { startImplementations } from "./implementation.js";
import { existsSync, lstatSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { findChildren, isBoundary } from "./children.js";
import {
  compile,
  NODE_DESCRIPTION,
  type CompileOptions,
  type Constraint,
  type Espalier,
  type StructuralRule,
  type TrieNode,
} from "./compile.js";
import { CONFIG_FILENAME, IGNORE_FILENAME, loadConfig, ancestorConfigs, type Config } from "./config.js";
import { fail, OperationalError } from "./errors.js";
import {
  collectCandidates,
  gate,
  identify,
  isGenerated,
  type IgnoreLoader,
  type VisibilityLoader,
} from "./files.js";
import { compileIgnore, excludedBy, type IgnoreRule } from "./ignore.js";
import {
  contractEquivalent,
  isDirectoryOwnership,
  isOwnership,
  recursiveStep,
  requirements,
  resolve,
  resolveDirectory,
  unconditionallyRequired,
  type Ownership,
  type Recognition,
} from "./match.js";
import { admitConstraint } from "./targets.js";
import { compileVisibility, hiddenBy, type VisibilityRules } from "./visibility.js";

export interface Repository {
  config: Config;
  espalier: Espalier;
  /** Sorted, repo-relative, everything espalier governs. */
  visible: string[];
  visibleSet: Set<string>;
  /** User `ignore` only; the default list is a heuristic a declaration overrides. */
  ignoreRules: IgnoreRule[];
  /** External ignore files defining which filesystem paths Espalier can see. */
  visibilityRules: VisibilityRules[];
  /** Ignore rules that finally exclude at least one encountered entry. */
  activeIgnoreRules: IgnoreRule[];
  /** Repo-relative directories holding an espalier of their own, sorted. */
  children: string[];
  resolve(filePath: string): Ownership | Recognition;
  /**
   * What excludes this path, or null when espalier governs it: an ignore-file
   * origin, `"child"`, `"worktree"`, or `"espalier"` for tool machinery.
   */
  ungoverned(filePath: string, asDirectory?: boolean): string | null;
  /**
   * The children that are layers of this espalier: bases it extends that extend
   * another. Each is checked by its rules alone. docs/APPROVAL.MD "With `extends`".
   */
  layers: string[];
  /** Whether only the rules were asked about, so no file of the project was read. */
  rulesOnly: boolean;
}

interface ReferenceRule {
  referenceImplementation: string | null;
  structural: StructuralRule | null;
  constraints: Constraint[];
}

function validateReferenceImplementations(
  root: string,
  espalier: Espalier,
  visible: Set<string>,
  ungoverned: (filePath: string, asDirectory?: boolean) => string | null,
): void {
  const rules = new Map<string, ReferenceRule>();

  const walk = (node: (typeof espalier)["root"]): void => {
    if (node.rule !== null) {
      rules.set(node.rule.modulePath, {
        referenceImplementation: node.rule.module.referenceImplementation,
        structural: node.rule,
        constraints: [],
      });
    }
    for (const child of node.children.values()) walk(child);
  };
  walk(espalier.root);

  for (const constraint of espalier.constraints) {
    const entry = rules.get(constraint.modulePath);
    if (entry === undefined) {
      rules.set(constraint.modulePath, {
        referenceImplementation: constraint.module.referenceImplementation,
        structural: null,
        constraints: [constraint],
      });
    } else {
      entry.constraints.push(constraint);
    }
  }

  for (const [modulePath, rule] of rules) {
    const reference = rule.referenceImplementation;
    if (reference === null) continue;

    if (!existsSync(path.join(root, reference))) {
      fail(
        "invalid_reference_implementation",
        `${modulePath}: reference implementation "${reference}" does not exist`,
      );
    }
    if (!visible.has(reference)) {
      fail(
        "invalid_reference_implementation",
        `${modulePath}: reference implementation "${reference}" is not a governed file`,
      );
    }

    if (rule.structural !== null) {
      const owner = resolve(espalier, reference);
      if (!isOwnership(owner) || ![...(owner.rule.inherited ?? []), owner.rule].some((rule) => rule.modulePath === modulePath)) {
        fail(
          "invalid_reference_implementation",
          `${modulePath}: reference implementation "${reference}" is not owned by this rule`,
        );
      }
      continue;
    }

    if (
      !rule.constraints.some((constraint) => {
        const owner = resolve(espalier, reference);
        return admitConstraint(constraint, reference, isOwnership(owner) ? owner : undefined) !== null;
      })
    ) {
      fail(
        "invalid_reference_implementation",
        `${modulePath}: reference implementation "${reference}" is not covered by this rule`,
      );
    }
  }

  for (const [at, doc] of espalier.nodes) {
    if (doc.referenceImplementation !== undefined) {
      validateDirectoryReference(root, espalier, at, doc.source ?? NODE_DESCRIPTION, doc.referenceImplementation, visible, ungoverned);
    }
  }
}

/** The rule-tree directory at an authored path, if the trie has one. */
function directoryNode(espalier: Espalier, at: string): TrieNode | null {
  let node: TrieNode | undefined = espalier.root;
  for (const part of at.split("/").filter(Boolean)) {
    node = [...node.children.values()].find((child) => child.display === part && (child.children.size > 0 || child.directory === true));
    if (node === undefined) return null;
  }
  return node;
}

/**
 * A placeholder directory's reference implementation is one repository
 * directory it matches: for a recursive contract, an instance of it, reached
 * directly or through a way back, the parent of a `(0..)` contract included
 * when it is one; for a directory beneath a recursive contract, one it
 * governs however the walk reached its instance. `compile` has refused it on
 * a static directory and a way back. docs/TYPES.MD "referenceImplementation".
 */
function validateDirectoryReference(
  root: string,
  espalier: Espalier,
  at: string,
  source: string,
  reference: string,
  visible: Set<string>,
  ungoverned: (filePath: string, asDirectory?: boolean) => string | null,
): void {
  const modulePath = at === "" ? source : `${at}/${source}`;
  const refuse = (problem: string): never => fail(
    "invalid_reference_implementation",
    `${modulePath}: reference implementation "${reference}" ${problem}`,
  );
  // Shown with one trailing slash; the project root is "./".
  const directory = reference === "./" ? "" : reference.slice(0, -1);
  const stats = statSync(path.join(root, directory), { throwIfNoEntry: false });
  if (stats === undefined) refuse("does not exist");
  if (!stats!.isDirectory()) refuse("is not a directory; a directory module's reference implementation is one directory its directory matches");
  const inside = directory === "" ? "" : `${directory}/`;
  if ((directory !== "" && ungoverned(directory, true) !== null) || ![...visible].some((file) => file.startsWith(inside))) {
    refuse("is not a governed directory");
  }

  const node = directoryNode(espalier, at);
  if (node?.segment.repeat === true) {
    const step = recursiveStep(espalier, directory, [...visible]);
    if (step === null || step.contract !== `${at}/`) refuse("is not a directory this contract reaches");
    if (step!.instance === null) refuse("is not an instance of this contract: no file the contract owns occupies it, and nothing declares it one");
    if (step!.instance !== inside) refuse(`is not an instance of this contract: it lies in the instance ${step!.instance || "./"}`);
    return;
  }

  // An ordinary placeholder directory: the directory it matches, or a named
  // instance declared of it. Beneath a recursive contract the walk may reach
  // the directory through a named level, a declared instance or a way back,
  // where it is written otherwise; it is then the contract's directory it is
  // equivalent to.
  const found = node === null ? null : resolveDirectory(espalier, directory);
  const matched = found !== null && isDirectoryOwnership(found) && (found.path === at
    || contractEquivalent(espalier, directory) === at
    || espalier.modules.get(`${found.path}/${espalier.nodes.get(found.path)?.source ?? NODE_DESCRIPTION}`)?.contract === `${at}/${NODE_DESCRIPTION}`);
  if (!matched) refuse("is not a directory this rule matches");
}

/**
 * The contents of one `ignoreFiles` entry, as patterns.
 *
 * A file that is not there is an error rather than an empty contribution.
 * Carrying on would turn a typo or a deleted file into a repository that
 * governs everything and reports thousands of paths, with the cause several
 * steps removed from the symptom. A config that names a file depends on it.
 */
export function readIgnoreFile(root: string, entry: string): string[] {
  try {
    return readFileSync(path.join(root, entry), "utf8").split("\n");
  } catch {
    fail("ignore_file_missing", `ignoreFiles names "${entry}", which is not here`, {
      path: entry,
    });
  }
}

/** The `ignoreFiles` entries that are not there: a base names those of the projects that extend it. */
export const missingIgnoreFiles = ({ root, ignoreFiles }: Pick<Config, "root" | "ignoreFiles">): string[] =>
  ignoreFiles.filter((entry) => !existsSync(path.join(root, entry)));

/** A per-directory `.espalierignore`, discovered only after its directory opens. */
function readNestedIgnoreFile(root: string, entry: string): string[] {
  try {
    return readFileSync(path.join(root, entry), "utf8").split("\n");
  } catch (cause) {
    fail("unreadable_path", `${entry} could not be read: ${(cause as Error).message}`);
  }
}

/**
 * The rules an espalier's walk starts from, and the loaders that add each
 * directory's own as the walk enters it. `openConfig` walks the whole tree with
 * them and `discovery` walks one path, so both read the same files the same
 * way.
 *
 * External ignore files define the repository presented to Espalier.
 * `.espalierignore` is a separate, subsequent governance decision and alone
 * supplies the exclusions `build` explains to readers.
 */
function walkRules(config: Config): {
  visibilityRules: VisibilityRules[];
  ignoreRules: IgnoreRule[];
  loadIgnore: IgnoreLoader;
  loadVisibility: VisibilityLoader;
} {
  const missing = missingIgnoreFiles(config)[0];
  if (missing !== undefined) {
    const at = path.relative(config.root, config.configPath).split(path.sep).join("/");
    fail("ignore_file_missing", `ignoreFiles names "${missing}", which is not here. In a base, whose projects have it, nothing is built, and a change to its rules is checked with \`espalier lint --base <revision> ${config.espalierRoot} ${at}\``, { path: missing });
  }
  const visibilityRules = config.ignoreFiles.map((entry) =>
    compileVisibility(readIgnoreFile(config.root, entry), entry),
  );
  const ignoreRules = compileIgnore(config.ignore);
  const discoverGitignores = config.ignoreFiles.includes(".gitignore");

  return {
    visibilityRules,
    ignoreRules,
    loadIgnore: (absolute, at) => {
      const origin = `${at}/${IGNORE_FILENAME}`;
      if (!existsSync(path.join(absolute, IGNORE_FILENAME))) return [];
      if (hiddenBy(visibilityRules, origin) !== null) return [];
      return compileIgnore(readNestedIgnoreFile(config.root, origin), origin, at);
    },
    loadVisibility: (absolute, at) => {
      if (!discoverGitignores || !existsSync(path.join(absolute, ".gitignore"))) return [];
      const origin = `${at}/.gitignore`;
      return [compileVisibility(readNestedIgnoreFile(config.root, origin), origin, at)];
    },
  };
}

/**
 * Whether the espalier rooted at `root` is nested: its enclosing espalier would
 * find its config as a child. An enclosing espalier that excludes it leaves it
 * standalone, so the child and the parent give the same answer whichever of
 * them is asked. docs/CONFIG.MD "Suppressing discovery".
 *
 * The enclosing espalier is the nearest config above that is not data. A
 * config is data when the espalier enclosing it walks into its directory and
 * finds the file there as content rather than a boundary; it is an espalier
 * for nothing beneath it, and the question passes to the one that ignored it.
 * A config whose directory that walk never reaches stays an espalier. Data is
 * decided by the espalier above, so a data config is never read, and one that
 * is invalid cannot fail anything.
 *
 * Every config that is consulted must be readable: guessing either answer
 * would write a document that says the wrong thing about who governs the
 * subtree, so a failure is reported naming the config that could not be read.
 */
export function isDelegated(root: string): boolean {
  const ancestors = ancestorConfigs(root);
  const loaded = new Map<string, Config>();
  const ask = (configPath: string, at: string): Discovery => {
    try {
      let config = loaded.get(configPath);
      if (config === undefined) {
        config = loadConfig(configPath, at);
        loaded.set(configPath, config);
      }
      return discovery(config, at);
    } catch (cause) {
      const code = cause instanceof OperationalError
        ? cause.code
        : typeof (cause as NodeJS.ErrnoException).code === "string" ? "unreadable_path" : null;
      if (code === null) throw cause;
      fail(
        code,
        `the enclosing espalier's configuration ${configPath} could not be read while deciding whether this espalier is nested: ${(cause as Error).message}`,
      );
    }
  };

  // From the farthest config inward, `enclosing` is the espalier enclosing the
  // next config's directory: the nearest one above it that is not data. Each
  // config is decided only by that one, so each is read at most once.
  let enclosing: string | null = null;
  for (const configPath of [...ancestors].reverse()) {
    const data = enclosing !== null && ask(enclosing, path.dirname(configPath)) === "content";
    if (!data) enclosing = configPath;
  }
  return enclosing !== null && ask(enclosing, path.resolve(root)) === "boundary";
}

/**
 * What `config`'s walk makes of the config in `root`: never reaching the
 * directory, finding the file as content, or finding it as a child's boundary.
 */
type Discovery = "unreached" | "content" | "boundary";

/**
 * `config`'s walk, asked only of the directories on the way down to `root` and
 * then of the config in it, in the order `collectCandidates` asks, and
 * `findChildren`'s test of the result. Nothing else is walked.
 */
function discovery(config: Config, root: string): Discovery {
  const { visibilityRules, ignoreRules, loadIgnore, loadVisibility } = walkRules(config);
  const decide = gate(ignoreRules, config.espalierRoot, loadIgnore, undefined, visibilityRules, loadVisibility);
  const ancestors = new Set<string>([identify(config.root)]);

  let prefix = "";
  for (const name of path.relative(config.root, root).split(path.sep)) {
    const relative = prefix === "" ? name : `${prefix}/${name}`;
    const absolute = path.join(config.root, ...relative.split("/"));
    if (decide.leftOut(relative, lstatSync(absolute).isSymbolicLink())) return "unreached";
    if (decide.refuseDirectory(absolute, relative) !== null) return "unreached";
    const id = identify(absolute);
    if (ancestors.has(id)) return "unreached";
    ancestors.add(id);
    decide.enter(absolute, relative);
    prefix = relative;
  }

  // Run with `--config` naming a file by another name, the directory may hold
  // no config the walk would find, and nothing there is a boundary.
  const candidate = `${prefix}/${CONFIG_FILENAME}`;
  const absolute = path.join(root, CONFIG_FILENAME);
  const link = lstatSync(absolute, { throwIfNoEntry: false });
  if (link === undefined) return "content";
  if (decide.leftOut(candidate, link.isSymbolicLink())) return "content";
  if (!statSync(absolute).isFile()) return "content";
  if (!decide.admitsFile(candidate)) return "content";
  const configRelative = path.relative(config.root, config.configPath).split(path.sep).join("/");
  return isBoundary(candidate, configRelative, ignoreRules) ? "boundary" : "content";
}

/** Compiles the espalier a configuration names, without reading the repository it governs. */
export async function compileConfig(config: Config, options: CompileOptions = {}): Promise<Espalier> {
  const session = startImplementations(config.layers.map((layer) => layer.rulesDir), config.addonPaths);
  try { return await compile(config.root, config.espalierRoot, config.skip, config, options); }
  finally { session.close(); }
}

/**
 * Opens a project. With `rulesOnly`, only the espalier itself is asked about,
 * and no file of the project is read: a base has rules, and the project its
 * ignore files describe is another one.
 * docs/APPROVAL.MD "A change to a base".
 */
export async function openConfig(config: Config, options: CompileOptions = {}, rulesOnly = false): Promise<Repository> {
  const espalier = await compileConfig(config, options);

  const { visibilityRules, ignoreRules, loadIgnore, loadVisibility } = walkRules(rulesOnly ? { ...config, ignoreFiles: [] } : config);

  const espalierPrefix = `${config.espalierRoot}/`;
  const configRelative = path.relative(config.root, config.configPath).split(path.sep).join("/");

  const observedIgnoreRules = new Set<IgnoreRule>();
  const worktrees = new Set<string>();
  const candidates = rulesOnly ? [] : collectCandidates(
    config.root,
    ignoreRules,
    config.espalierRoot,
    loadIgnore,
    observedIgnoreRules,
    visibilityRules,
    loadVisibility,
    worktrees,
  );
  const children = findChildren(candidates, configRelative, ignoreRules);
  const childPrefixes = children.map((child) => `${child}/`);

  const ownership = new Map<string, Ownership | Recognition>();
  const lookup = (filePath: string): Ownership | Recognition => {
    let found = ownership.get(filePath);
    if (found === undefined) {
      found = resolve(espalier, filePath);
      ownership.set(filePath, found);
    }
    return found;
  };

  /**
   * Which of espalier's own inputs a path is, said the way an error names it,
   * or null. docs/CONFIG.MD "What is ignored without being configured".
   */
  const machinery = (candidate: string): string | null => {
    if (candidate === configRelative) return "the configuration file";
    // Ignore policy is configuration this run reads, like the file above it.
    if (path.basename(candidate) === IGNORE_FILENAME) return `an ${IGNORE_FILENAME} file`;
    // A file `ignoreFiles` names is configuration this run read, the same as
    // the config itself. Reporting it would be espalier reporting on its own
    // input — and `_common` covering `.gitignore` only ever hid that for the
    // default name.
    if (config.ignoreFiles.includes(candidate)) return "named in `ignoreFiles`";
    if (visibilityRules.some((rule) => rule.origin === candidate)) return "an ignore file `ignoreFiles` reads";
    if (candidate === config.espalierRoot || candidate.startsWith(espalierPrefix)) return "inside the espalier root";
    return null;
  };
  const generated = (candidate: string): boolean =>
    path.basename(candidate) === config.build.filename && isGenerated(config.root, candidate);

  const ungoverned = (candidate: string, asDirectory = false): string | null => {
    for (const at of worktrees) {
      if (candidate === at || candidate.startsWith(`${at}/`)) return "worktree";
    }
    // Invisible unconditionally: espalier reporting on its own machinery is a
    // bug rather than a finding.
    if (machinery(candidate) !== null) return "espalier";

    // External ignores define the input universe. `explain` still names the
    // source for a path explicitly requested by the user, but the path never
    // reaches structure matching or generated exclusion documentation.
    const hidden = hiddenBy(visibilityRules, candidate, asDirectory);
    if (hidden !== null) return hidden.origin;

    // A child espalier's subtree is not this espalier's to describe. Checked
    // before anything else it could be, because the answer is not that this
    // run excused the path — it is that the path was never this run's.
    if (childPrefixes.some((prefix) => candidate.startsWith(prefix))) return "child";
    if (generated(candidate)) return "espalier";

    // `origin` names the file the pattern came from, so `explain` can answer
    // with something the user can open rather than the name of a list.
    return excludedBy(ignoreRules, candidate, asDirectory)?.origin ?? null;
  };

  const visible: string[] = [];
  for (const candidate of candidates) {
    if (ungoverned(candidate) === null) visible.push(candidate);
  }
  if (!rulesOnly) validateReferenceImplementations(config.root, espalier, new Set(visible), ungoverned);

  // A rule for espalier's own machinery declares a path no run governs, so it
  // could never be checked: required, it would always be missing; optional,
  // it would promise a check that never runs. docs/CONFIG.MD "What is ignored
  // without being configured".
  const visibleSet = new Set(visible);
  const named = requirements(espalier.root, "", {}, visibleSet, (at) => {
    try { return statSync(path.join(config.root, at)).isDirectory(); } catch { return false; }
  }, true).files;
  for (const { path: declared, rule } of named) {
    if (ungoverned(declared) === "worktree") continue;
    const kind = machinery(declared) ?? (generated(declared) ? "generated by `espalier build`" : null);
    if (kind === null) continue;
    fail(
      "governs_machinery",
      `${config.espalierRoot}/${rule.modulePath} declares ${declared}, which is espalier's own machinery (${kind}) and cannot be governed; delete the rule`,
      { path: declared },
    );
  }

  // Ignoring is not declaring. A path both required and ignored is a
  // configuration that asks for both and gets neither.
  for (const required of unconditionallyRequired(espalier)) {
    if (ungoverned(required) === "worktree") continue;
    const by = hiddenBy(visibilityRules, required)?.origin ?? excludedBy(ignoreRules, required)?.origin;
    if (by !== undefined) {
      fail(
        "ignored_required_path",
        `${required} is required by the espalier and also ignored by ${by}`,
        { path: required },
      );
    }
  }

  return {
    config,
    espalier,
    visible,
    visibleSet,
    ignoreRules,
    visibilityRules,
    activeIgnoreRules: ignoreRules.filter((rule) => observedIgnoreRules.has(rule)),
    children,
    layers: children.filter((child) => config.layers.some((layer, index) => index > 0 && !layer.local && path.resolve(config.root, child) === path.dirname(layer.configPath))),
    resolve: lookup,
    ungoverned,
    rulesOnly,
  };
}

export async function open(configOption: string | undefined, cwd: string): Promise<Repository> {
  return openConfig(loadConfig(configOption, cwd));
}
