// Checking a change against a base revision: the espalier against the locks
// in force there, and the files against what was frozen and sealed there. docs/LOCKS.MD
// "Checking against a base revision".
//
// Every question is answered from the base: a change is judged by the locks
// that were in force before it, so a change cannot unlock what it edits. A
// module is compared together with every repository file it imports, since a
// locked rule changes when a helper it imports does.
//
// An espalier that extends another is compared a layer at a time, each layer
// with itself: the project's modules by the project's own locks, and those of
// a base in the same repository by the bases'. docs/LOCKS.MD "With
// `extends`".

import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { directoryLock, moduleLock, type Espalier, type EspalierLayer, type Lock } from "./compile.js";
import { CONFIG_FILENAME, isRelativeExtends, loadConfig, type Config } from "./config.js";
import { hashFiles, ignoredEntries, listTree, readObjects, repoLocation, resolveRevision, type TreeEntry } from "./git.js";
import { fileFrozen, fileSeals, isOwnership } from "./match.js";
import { openConfig, type Repository } from "./repository.js";
import { fail, OperationalError } from "./errors.js";
import { init, parse } from "es-module-lexer";
import { parse as parseYaml } from "yaml";

/** One change a lock forbids without explicit authorization. */
export interface LockViolation {
  /** Espalier-relative module path. */
  module: string;
  code: "locked_module_changed" | "locked_directory_changed" | "lock_changed" | "untraceable_import";
  message: string;
  /** The module whose `locked` export decided it; null for a lock change, which needs no lock. */
  lockedBy: string | null;
  /**
   * The file that changed, relative to the project, when it is an extended
   * base's: the module's path names the project's own module too.
   */
  source?: string;
}

/**
 * A repository file that changed and that locked modules import, reported
 * once on the file rather than once per module, since one edit is one change.
 */
export interface ImportViolation {
  /** Repository-relative path of the file that changed. */
  file: string;
  code: "locked_module_changed";
  message: string;
  /** The locked modules that import it, and the modules whose `locked` exports decided each. */
  modules: string[];
  lockedBy: string[];
}

/**
 * A configuration change that could weaken or bypass locks in force at the base
 * (editing `extends`, `addons` or `root` in `espalier.config.yaml`, or
 * `lint.bases` or the module it names).
 */
export interface ConfigViolation {
  /** Repository-relative path of the config file. */
  configFile: string;
  code: "locked_config_changed";
  message: string;
  lockedBy: string[];
}
/** Both sides of the comparison: an espalier and where its files live. */
interface Side {
  config: Config;
  espalier: Espalier;
  /**
   * The temporary copy of the whole repository a base revision is read from,
   * or of the project where nothing outside it is needed; absent for the
   * working tree.
   */
  copy?: string;
}

/** The base revision, opened as a repository of its own. */
export interface Base {
  side: Side;
  repository: Repository;
  /** Tracked files at the base, by path relative to the repository root. */
  tree: Map<string, TreeEntry>;
  /** Removes the temporary copy. */
  dispose(): void;
}

/**
 * Every `node_modules` at or above a directory, nearest first: the folders
 * the base's imports resolve from, in the order resolution tries them.
 */
function packagesAbove(from: string): string[] {
  const found: string[] = [];
  for (let directory = from; ; directory = path.dirname(directory)) {
    const candidate = path.join(directory, "node_modules");
    if (existsSync(candidate)) found.push(candidate);
    if (path.dirname(directory) === directory) return found;
  }
}

function readExtendsFromYaml(text: string): string | null {
  try {
    const raw = parseYaml(text);
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
    const value = (raw as Record<string, unknown>)["extends"];
    return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Collects git-relative directories of any relative `extends` targets that live
 * outside `prefix` but still inside the same git repository, so `loadBase` can
 * materialize them from the same commit.
 */
function collectRelativeExtendsDirs(
  toplevel: string,
  commit: string,
  prefix: string,
  rootConfigText: string,
): string[] {
  const startDir = prefix.replace(/\/+$/, "");
  const first = readExtendsFromYaml(rootConfigText);
  if (first === null || !isRelativeExtends(first)) return [];

  const dirs: string[] = [];
  const seen = new Set<string>();
  let currentDir = startDir;
  let specifier: string | null = first;
  while (specifier !== null && isRelativeExtends(specifier)) {
    const joined = path.posix.normalize(path.posix.join(currentDir || ".", specifier));
    if (joined === ".." || joined.startsWith("../")) break;
    // Check whether `joined` is a config file or a directory containing one in the commit.
    const fileTree = listTree(toplevel, commit, joined === "." ? "." : joined);
    let configRel: string | null = null;
    let targetDir: string;
    if (fileTree.has(joined)) {
      configRel = joined;
      targetDir = path.posix.dirname(joined);
      if (targetDir === ".") targetDir = "";
    } else {
      const candidate = joined === "." || joined === "" ? CONFIG_FILENAME : `${joined}/${CONFIG_FILENAME}`;
      if (!fileTree.has(candidate)) break;
      configRel = candidate;
      targetDir = joined === "." ? "" : joined;
    }
    if (seen.has(configRel)) break;
    seen.add(configRel);
    // Only need to materialize directories outside the project's own prefix.
    const insideOwn = startDir === "" || targetDir === startDir || targetDir.startsWith(`${startDir}/`);
    if (!insideOwn) dirs.push(targetDir);
    const configBlob = readObjects(toplevel, [fileTree.get(configRel)!.object]).get(fileTree.get(configRel)!.object)!;
    currentDir = targetDir;
    specifier = readExtendsFromYaml(configBlob.toString("utf8"));
  }
  return dirs;
}

/**
 * Opens a git revision of this repository as a repository of its own. Its
 * tracked files are written to a temporary directory, and the project's
 * installed packages are linked beside it, outside the copy, so the base's
 * rule modules import what the head's would and no walk wanders into them.
 * Null when the revision has no espalier, and so no locks.
 */
export async function loadBase(root: string, revision: string): Promise<Base | null> {
  const commit = resolveRevision(root, revision);
  const tree = listTree(root, commit);
  if (!tree.has("espalier.config.yaml")) return null;
  const holder = mkdtempSync(path.join(os.tmpdir(), "espalier-base-"));
  // One folder around the copy for each `node_modules` above the project, so
  // each is linked where resolution reaches it in the project's own order:
  // the nearest beside the copy, the next beside the folder that holds it.
  const packages = packagesAbove(root);
  const mirrorRoot = path.join(holder, ...packages.slice(1).map(() => "above"), "repository");
  const dispose = (): void => rmSync(holder, { recursive: true, force: true });
  try {
    const contents = readObjects(root, [...tree.values()].map((entry) => entry.object));
    const configText = contents.get(tree.get("espalier.config.yaml")!.object)!.toString("utf8");
    const { toplevel, prefix } = repoLocation(root);
    const extraDirs = prefix === "" ? [] : collectRelativeExtendsDirs(toplevel, commit, prefix, configText);
    const mirror = extraDirs.length === 0
      ? mirrorRoot
      : path.join(mirrorRoot, ...prefix.split("/").filter(Boolean));

    const writeEntries = (targetRoot: string, entries: Map<string, TreeEntry>, blobs: Map<string, Buffer>): void => {
      for (const [file, entry] of entries) {
        const target = path.join(targetRoot, file);
        mkdirSync(path.dirname(target), { recursive: true });
        const data = blobs.get(entry.object)!;
        if (entry.mode === "120000") {
          // A base that encloses the project holds the project's links too.
          rmSync(target, { force: true });
          symlinkSync(data.toString("utf8"), target);
        } else writeFileSync(target, data, { mode: entry.mode === "100755" ? 0o755 : 0o644 });
      }
    };

    writeEntries(mirror, tree, contents);
    for (const extDir of extraDirs) {
      const extTree = listTree(toplevel, commit, extDir === "" ? "." : extDir);
      const extBlobs = readObjects(toplevel, [...extTree.values()].map((entry) => entry.object));
      writeEntries(mirrorRoot, extTree, extBlobs);
      // Its own packages, as a workspace installs them; those of a directory
      // around the project are linked below with the project's.
      const installed = path.join(toplevel, extDir, "node_modules");
      const linked = path.join(mirrorRoot, extDir, "node_modules");
      if (!prefix.startsWith(extDir === "" ? "" : `${extDir}/`) && existsSync(installed) && !existsSync(linked)) symlinkSync(installed, linked, "dir");
    }

    // Installed packages are linked beside the copy, where resolution finds
    // them and no walk does. Other ignored build output, which a module may
    // import by the package's own name, is linked into the copy, where the
    // base's own ignore files keep it out of governance as they do here.
    packages.forEach((folder, index) => {
      const beside = path.join(mirrorRoot, ...Array<string>(index + 1).fill(".."));
      symlinkSync(folder, path.join(beside, "node_modules"), "dir");
    });
    for (const entry of ignoredEntries(root)) {
      if (entry === "node_modules" || existsSync(path.join(mirror, entry))) continue;
      symlinkSync(path.join(root, entry), path.join(mirror, entry));
    }

    let repository: Repository;
    try {
      // A base may predate a removed key or a directory module declaring its
      // directory, and is read as it was written. docs/LOCKS.MD.
      const config = loadConfig(undefined, mirror, { ignoreRemoved: true });
      try {
        repository = await openConfig(config, { predatesDeclaringModules: true });
      } catch (cause) {
        if (!(cause instanceof OperationalError) || config.layers.length === 1) throw cause;
        // The packages are the ones installed now, and an upgraded base may
        // lock what the project declared then. Read with no lock limiting the
        // layers above, the revision says what it said; what fails that way
        // too fails for a reason of its own, which is the one reported.
        // docs/LOCKS.MD "Reading a revision after a base upgrade".
        repository = await openConfig(config, { predatesDeclaringModules: true, locksLimitNothing: true });
      }
    } catch (cause) {
      // Said as the base's failure, so it is not mistaken for one in the change.
      if (!(cause instanceof OperationalError)) throw cause;
      fail("base_unreadable", `${revision} could not be read: ${cause.message}`, { revision, cause: cause.code });
    }
    const { config } = repository;
    return { side: { config, espalier: repository.espalier, copy: mirrorRoot }, repository, tree, dispose };
  } catch (cause) {
    dispose();
    throw cause;
  }
}

/** A frozen file at the base that the working tree changed or removed. */
export interface FrozenViolation {
  path: string;
  /** The module whose `frozen` export decided it. */
  frozenBy: string | null;
  deleted: boolean;
  /** Its rule is a pattern, so a new file can take its place; a named file has no such sibling. */
  appendable: boolean;
}

/**
 * Every file frozen at the base whose content differs in the working tree,
 * or which is gone. New files are never violations: a frozen collection is
 * append-only. docs/LOCKS.MD "Frozen files".
 */
export function frozenViolations(base: Base, root: string): FrozenViolation[] {
  const frozen: Array<{ path: string; by: string | null; appendable: boolean }> = [];
  for (const file of base.repository.visible) {
    const owner = base.repository.resolve(file);
    if (!isOwnership(owner)) continue;
    const freeze = fileFrozen(base.repository.espalier, file, owner);
    if (freeze.frozen && base.tree.has(file)) frozen.push({ path: file, by: freeze.by, appendable: owner.rule.segments?.at(-1)?.dynamic === true });
  }
  const exists = (file: string): boolean => { try { lstatSync(path.join(root, file)); return true; } catch { return false; } };
  const present = new Set(frozen.filter((entry) => exists(entry.path)).map((entry) => entry.path));
  const isLink = (file: string): boolean => base.tree.get(file)!.mode === "120000";
  const hashes = hashFiles(root, [...present].filter((file) => !isLink(file)));
  const linked = readObjects(root, [...present].filter(isLink).map((file) => base.tree.get(file)!.object));
  const violations: FrozenViolation[] = [];
  for (const entry of frozen) {
    const was = base.tree.get(entry.path)!;
    let changed: boolean;
    if (!present.has(entry.path)) changed = true;
    else if (isLink(entry.path)) {
      let target: string | null = null;
      try { target = readlinkSync(path.join(root, entry.path)); } catch { /* no longer a link */ }
      changed = target !== linked.get(was.object)!.toString("utf8");
    } else changed = hashes.get(entry.path) !== was.object;
    if (changed) violations.push({ path: entry.path, frozenBy: entry.by, deleted: !present.has(entry.path), appendable: entry.appendable });
  }
  return violations;
}

/**
 * The revisions `lint --base <revision>` checks against: whatever the module
 * `lint.bases` names in the configuration at that revision returns, or the
 * revision alone. The module is the base's copy, never the working tree's, so
 * a change cannot choose what it is judged against. docs/LOCKS.MD "Choosing
 * the bases".
 */
export async function baseRevisions(anchor: Base, revision: string, root: string): Promise<string[]> {
  const script = anchor.repository.config.lint.bases;
  if (script === null) return [revision];
  const shown = path.relative(anchor.repository.config.root, script).split(path.sep).join("/");
  const refuse = (problem: string): never =>
    fail("invalid_bases", `the lint.bases module ${shown}, as of ${revision}, ${problem}`, { module: shown, revision });
  let chosen: unknown;
  try {
    const loaded = (await import(pathToFileURL(script).href)) as { default?: unknown };
    if (typeof loaded.default !== "function") refuse("has no default export that is a function");
    chosen = await (loaded.default as (context: { base: string; root: string }) => unknown)({ base: revision, root });
  } catch (cause) {
    if (cause instanceof OperationalError) throw cause;
    refuse(`failed: ${cause instanceof Error ? cause.message : String(cause)}`);
  }
  if (!Array.isArray(chosen) || chosen.some((entry) => typeof entry !== "string" || entry === "")) {
    refuse("must return an array of revisions, each a non-empty string");
  }
  const revisions = chosen as string[];
  // An empty list would turn the check off without saying so.
  if (revisions.length === 0) refuse("returned no revisions; return the base itself to check against it alone");
  return [...new Set(revisions)];
}

/** A file that joined or left a collection sealed at the base. */
export interface SealViolation {
  path: string;
  /** True when it joined; false when it left, by removal or a rename. */
  added: boolean;
  /** The modules whose `sealed` exports sealed the collections it changed. */
  sealedBy: string[];
}

/**
 * Every file that joined or left a collection sealed at the base. Both sides
 * are read by the base's espalier, since a change is judged by the seals in
 * force before it. A sealed grouping changes only when a whole group joins or
 * leaves it. docs/LOCKS.MD "Sealed collections".
 */
export function sealedViolations(base: Base, head: Repository): SealViolation[] {
  const { espalier } = base.repository;
  const members = (files: Iterable<string>): Map<string, { by: string; files: Map<string, string | undefined> }> => {
    const collections = new Map<string, { by: string; files: Map<string, string | undefined> }>();
    for (const file of files) {
      for (const seal of fileSeals(espalier, file, base.repository.resolve(file))) {
        let collection = collections.get(seal.key);
        if (collection === undefined) collections.set(seal.key, collection = { by: seal.by, files: new Map() });
        collection.files.set(file, seal.group);
      }
    }
    return collections;
  };
  const before = members(base.repository.visible.filter((file) => base.tree.has(file)));
  const after = members(head.visible);
  const found = new Map<string, SealViolation>();
  const report = (file: string, added: boolean, by: string): void => {
    const key = `${added} ${file}`;
    const violation = found.get(key) ?? { path: file, added, sealedBy: [] };
    if (!violation.sealedBy.includes(by)) violation.sealedBy.push(by);
    found.set(key, violation);
  };
  for (const [key, was] of before) {
    const now = after.get(key)?.files ?? new Map<string, string | undefined>();
    const groupsWere = new Set(was.files.values());
    const groupsNow = new Set(now.values());
    for (const [file, group] of was.files) {
      if (group === undefined ? !now.has(file) : !groupsNow.has(group)) report(file, false, was.by);
    }
    for (const [file, group] of now) {
      if (group === undefined ? !was.files.has(file) : !groupsWere.has(group)) report(file, true, was.by);
    }
  }
  return [...found.values()].sort((left, right) => left.path.localeCompare(right.path) || Number(left.added) - Number(right.added));
}

/** What a module's file and its local imports contain, by path relative to the project. */
interface Closure {
  files: Map<string, string>;
  /** An import whose target is computed, so no reading of the source can follow it. */
  untraceable: boolean;
}

/** A file to read, and the directory whose files it may bring in by relative import. */
interface Entry {
  file: string;
  root: string;
}

/**
 * The entries and every file of their own project reachable from them by
 * relative imports, read with a module lexer rather than guessed at. Packages
 * and `node:` built-ins are outside the repository's control and are not
 * followed; an import whose path is computed cannot be followed at all.
 */
function closure(entries: readonly Entry[], shown: (file: string) => string): Closure {
  const files = new Map<string, string>();
  let untraceable = false;
  const pending = [...entries];
  while (pending.length > 0) {
    const { file: absolute, root } = pending.pop()!;
    const relative = shown(absolute);
    if (files.has(relative) || path.relative(root, absolute).startsWith("..") || !existsSync(absolute) || !statSync(absolute).isFile()) continue;
    const source = readFileSync(absolute, "utf8");
    files.set(relative, source);
    let imports: ReturnType<typeof parse>[0];
    try {
      [imports] = parse(source);
    } catch {
      // A file the lexer cannot read is one whose imports no check can name.
      untraceable = true;
      continue;
    }
    for (const found of imports) {
      // The lexer lists `import.meta` beside the imports, and it imports nothing.
      if (found.type === "import-meta") continue;
      const specifier = found.specifier;
      // A template with a substitution comes back as a glob, not a path.
      if (specifier === undefined || (found.type === "dynamic" && found.glob)) {
        untraceable = true;
        continue;
      }
      if (specifier.startsWith("./") || specifier.startsWith("../")) {
        pending.push({ file: path.resolve(path.dirname(absolute), specifier), root });
      }
    }
  }
  return { files, untraceable };
}

/** The files two closures differ on. */
function differs(before: Closure, after: Closure): string[] {
  const files = [...after.files].filter(([file, contents]) => before.files.get(file) !== contents).map(([file]) => file);
  return [...files, ...[...before.files.keys()].filter((file) => !after.files.has(file))];
}

/** "locked by src/core/ESPALIER.mjs", or "locked" when the module locks itself. */
const lockedBy = (module: string, by: string | null): string => by === null || by === module ? "locked" : `locked by ${by}`;

const isInside = (directory: string, file: string): boolean => !path.relative(directory, file).startsWith("..");
const isInsideNodeModules = (file: string): boolean => file.split(path.sep).includes("node_modules");
const isRule = (module: string): boolean => !/(^|\/)ESPALIER\.(mjs|MD)$/.test(module);
const directoryOf = (module: string): string => module.includes("/") ? module.slice(0, module.lastIndexOf("/")) : "";

/** One layer of a side, as the comparison reads it. */
interface Part {
  /** Its configuration file relative to the project, which names the same layer on both sides. */
  key: string;
  local: boolean;
  /** Installed as a package: the lockfile pins it, and both sides read the same copy. */
  installed: boolean;
  root: string;
  espalierRoot: string;
  addon: string | null;
  /** The files of its own modules, by espalier-relative path. */
  modules: Map<string, string>;
  /** Its own `locked` export of a module. */
  lockExport(module: string): boolean | undefined;
  /** Its own lock on a module's path, whether or not it has the module. */
  lock(module: string): Lock;
  /** Its own lock on the directory a module is in. */
  directory(module: string): Lock;
}

/** A side's layers, base to local; an espalier that extends nothing is its own only layer. */
function partsOf(side: Side, shown: (file: string) => string): Part[] {
  const { espalier, config } = side;
  const views: readonly Pick<EspalierLayer, "nodes" | "rules">[] = espalier.layers ?? [{
    nodes: espalier.nodes,
    rules: new Map([...espalier.modules.values()].filter((record) => isRule(record.path)).map((record) => [record.path, record.lockExport])),
  }];
  const sources = [...espalier.modules.values()].flatMap((record) => record.sources ?? []);
  return config.layers.map((layer, index) => {
    const { nodes, rules } = views[index]!;
    const inside = `${layer.rulesDir}${path.sep}`;
    const lockExport = (module: string): boolean | undefined => isRule(module) ? rules.get(module) : nodes.get(directoryOf(module))?.lockExport;
    const directory = (module: string): Lock => directoryLock(nodes, directoryOf(module));
    return {
      key: shown(layer.configPath), local: layer.local, installed: isInsideNodeModules(layer.configPath),
      root: layer.root, espalierRoot: layer.espalierRoot, addon: layer.addon,
      modules: new Map(sources.filter(({ file }) => file.startsWith(inside)).map(({ file }) => [file.slice(inside.length).split(path.sep).join("/"), file])),
      lockExport, directory,
      lock: (module) => isRule(module) ? moduleLock(nodes, module, rules.get(module)) : directory(module),
    };
  });
}

/**
 * The lock that asks for authorization of a change to one layer's modules.
 * The project answers to its own locks alone. A base answers to its own and
 * to those of the bases built on it, which lock what they are built on.
 */
function authority(parts: readonly Part[], part: Part, lockOf: (part: Part) => Lock): Lock {
  const answering = part.local ? [part] : parts.slice(parts.indexOf(part)).filter((entry) => !entry.local);
  return answering.map(lockOf).find((lock) => lock.locked) ?? { locked: false, by: null };
}

/**
 * Every change between the base's espalier and this one that a base lock
 * covers, and every lock export added, removed or changed.
 */
export async function lockViolations(base: Side, head: Side): Promise<Array<LockViolation | ImportViolation | ConfigViolation>> {
  await init;
  const violations: Array<LockViolation | ImportViolation | ConfigViolation> = [];
  const importers = new Map<string, Array<{ module: string; lockedBy: string | null }>>();
  // Both sides name a file by where it lies from the project. An installed
  // package is outside the copy, and is the working tree's on both sides.
  const shownIn = (side: Side) => (file: string): string =>
    path.relative(side.copy !== undefined && isInside(side.copy, file) ? side.config.root : head.config.root, file).split(path.sep).join("/");
  const shownBefore = shownIn(base);
  const shownAfter = shownIn(head);
  const partsBefore = partsOf(base, shownBefore);
  const partsAfter = partsOf(head, shownAfter);
  // A layer only one side has came or went with `extends`, which is guarded
  // below; its modules are not changes of their own.
  const pairs = partsAfter.map((after) => ({ after, before: partsBefore.find((part) => part.local === after.local && (part.local || part.key === after.key)) }));
  const closureOf = (parts: readonly Part[], part: Part, module: string, shown: (file: string) => string): Closure => {
    // Every rule receives the addons. The project's file is the project's to
    // lock, and a base's rules count those of every base.
    const addons = isRule(module) ? (part.local ? [part] : parts.filter((entry) => !entry.local)).flatMap(({ addon, root }) => addon === null ? [] : [{ file: addon, root }]) : [];
    return closure([{ file: part.modules.get(module)!, root: part.root }, ...addons], shown);
  };

  // If the base revision had any locked module, guard `extends`, `root`,
  // `addons` and `lint.bases` in `espalier.config.yaml` so a PR cannot drop or
  // repoint layers, or change what later changes are checked against.
  const baseLockHolders = [...new Set(
    [...base.espalier.modules.values()]
      .filter((entry) => entry.locked)
      .map((entry) => entry.lockedBy ?? entry.path),
  )].sort();
  if (baseLockHolders.length > 0) {
    const report = (configFile: string, changedKeys: string[]): void => {
      if (changedKeys.length === 0) return;
      violations.push({
        configFile,
        code: "locked_config_changed",
        lockedBy: baseLockHolders,
        message: `${configFile} changes ${changedKeys.map((k) => `\`${k}\``).join(", ")} while the espalier has locks in force`,
      });
    };
    const changedKeys: string[] = [];
    if (base.config.extends !== head.config.extends) changedKeys.push("extends");
    if (base.config.espalierRoot !== head.config.espalierRoot) changedKeys.push("root");
    if (base.config.addons !== head.config.addons) changedKeys.push("addons");
    // The bases module decides what later changes are judged against, so
    // under locks it is guarded like the keys above, its imports included.
    const bases = (side: Side, shown: (file: string) => string): { at: string | null; files: Map<string, string> } => {
      const script = side.config.lint.bases;
      if (script === null) return { at: null, files: new Map() };
      // A base's configuration may name it, and it then lies in that base.
      const root = side.config.layers.map((layer) => layer.root).filter((directory) => isInside(directory, script))
        .sort((left, right) => right.length - left.length)[0] ?? side.config.root;
      return { at: shown(script), files: closure([{ file: script, root }], shown).files };
    };
    const basesWere = bases(base, shownBefore);
    const basesNow = bases(head, shownAfter);
    if (basesWere.at !== basesNow.at
      || basesWere.files.size !== basesNow.files.size
      || [...basesWere.files].some(([file, source]) => basesNow.files.get(file) !== source)) {
      changedKeys.push("lint.bases");
    }
    report(path.relative(head.config.root, head.config.configPath).split(path.sep).join("/"), changedKeys);
    // A base in this repository could be emptied the same way.
    for (const { before, after } of pairs) {
      if (before === undefined || after.local || after.installed) continue;
      const beneath = (parts: readonly Part[], part: Part): string | undefined => parts[parts.indexOf(part) - 1]?.key;
      const addon = (part: Part, shown: (file: string) => string): string | null => part.addon === null ? null : shown(part.addon);
      report(after.key, [
        ...(beneath(partsBefore, before) === beneath(partsAfter, after) ? [] : ["extends"]),
        ...(before.espalierRoot === after.espalierRoot ? [] : ["root"]),
        ...(addon(before, shownBefore) === addon(after, shownAfter) ? [] : ["addons"]),
      ]);
    }
  }

  const all = new Set([...partsBefore, ...partsAfter].flatMap((part) => [...part.modules.keys()]));
  for (const module of [...all].sort()) {
    const declared = partsBefore.some((part) => part.modules.has(module));
    for (const { before, after } of pairs) {
      const was = before?.modules.get(module);
      const now = after.modules.get(module);
      if (was === undefined && now === undefined) continue;
      const where = after.local ? {} : { source: now === undefined ? shownBefore(was!) : shownAfter(now) };
      const inBase = after.local ? "" : ` in the extended base's ${where.source}`;

      if (before !== undefined) {
        const exported = before.lockExport(module);
        const exports = after.lockExport(module);
        if (exported !== exports) {
          violations.push({
            module, code: "lock_changed", lockedBy: null, ...where,
            message: `${module} ${exported === undefined ? "adds" : exports === undefined ? "removes" : "changes"} its \`locked\` export${inBase}, a policy change that always needs explicit authorization`,
          });
        }

        if (was !== undefined && now !== undefined) {
          const lock = authority(partsBefore, before, (part) => part.lock(module));
          if (lock.locked) {
            const wasClosure = closureOf(partsBefore, before, module, shownBefore);
            const nowClosure = closureOf(partsAfter, after, module, shownAfter);
            const changed = differs(wasClosure, nowClosure);
            const itself = shownBefore(was);
            // The module's own edit is its own; an imported file's is reported once, on that file.
            if (changed.includes(itself)) {
              violations.push({ module, code: "locked_module_changed", lockedBy: lock.by, ...where, message: `${module} is ${lockedBy(module, lock.by)} and changed${inBase}` });
            }
            // A file it imports counts when that file itself changed or went away;
            // one it merely stopped or started importing is its own edit's doing.
            const touched = changed.filter((file) => file !== itself && (nowClosure.files.has(file)
              ? wasClosure.files.has(file)
              : !existsSync(path.join(head.config.root, file))));
            for (const file of touched) {
              const known = importers.get(file) ?? [];
              if (!known.some((entry) => entry.module === module && entry.lockedBy === lock.by)) known.push({ module, lockedBy: lock.by });
              importers.set(file, known);
            }
          }
        } else {
          // A directory module is added to its directory, which its parent's lock governs.
          const directory = authority(partsBefore, before, (part) => part.directory(module));
          const lock = directory.locked || was === undefined ? directory : authority(partsBefore, before, (part) => part.lock(module));
          if (lock.locked) {
            const overlay = after.local && partsAfter.some((part) => !part.local && part.modules.has(module));
            violations.push({
              module, code: declared ? "locked_module_changed" : "locked_directory_changed", lockedBy: lock.by, ...where,
              message: was === undefined
                ? declared
                  ? `${module} is ${lockedBy(module, lock.by)} and ${after.local ? "adds a local overlay" : `is added${inBase}`}`
                  : `${module} is added to a directory ${lockedBy("", lock.by)}${inBase}`
                : overlay
                  ? `${module} is ${lockedBy(module, lock.by)} and removes its local overlay`
                  : `${module} is removed${inBase}, and it is ${lockedBy(module, lock.by)}`,
            });
          }
        }
      }

      // A lock is only as good as the reading of what the module depends on.
      if (now === undefined || after.installed) continue;
      const lock = authority(partsAfter, after, (part) => part.lock(module));
      if (lock.locked && closureOf(partsAfter, after, module, shownAfter).untraceable) {
        violations.push({
          module, code: "untraceable_import", lockedBy: lock.by, ...where,
          message: `${module} is ${lockedBy(module, lock.by)} and imports a computed path${inBase}, which no check can follow; import with a literal path`,
        });
      }
    }
  }
  for (const [file, modules] of [...importers].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    const named = modules.slice(0, 3).map((entry) => entry.module).join(", ");
    const more = modules.length > 3 ? ` and ${modules.length - 3} more` : "";
    violations.push({
      file, code: "locked_module_changed",
      modules: modules.map((entry) => entry.module),
      lockedBy: [...new Set(modules.flatMap((entry) => entry.lockedBy === null ? [] : [entry.lockedBy]))],
      message: modules.length === 1
        ? `${file} changed, and ${modules[0]!.module}, which imports it, is ${lockedBy(modules[0]!.module, modules[0]!.lockedBy)}`
        : `${file} changed, and ${modules.length} locked modules import it: ${named}${more}`,
    });
  }
  return violations;
}
