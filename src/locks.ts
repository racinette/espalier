// Checking a change against a base revision: the espalier against the locks
// in force there, and the files against what was frozen there. docs/LOCKS.MD
// "Checking against a base revision".
//
// Every question is answered from the base: a change is judged by the locks
// that were in force before it, so a change cannot unlock what it edits. A
// module is compared together with every repository file it imports, since a
// locked rule changes when a helper it imports does.
//
// Of an espalier that extends another, only the project's own layer is
// compared, by the project's own locks. A base is the source code of whoever
// develops it, so an edit to one is not a project's to report, however
// `extends` reaches it. docs/LOCKS.MD "With `extends`".

import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { type Espalier } from "./compile.js";
import { CONFIG_FILENAME, isRelativeExtends, isReleaseModule, loadConfig, type Config } from "./config.js";
import { hashFiles, ignoredEntries, listTree, readObjects, repoLocation, resolveRevision, type TreeEntry } from "./git.js";
import { fileSetting } from "./match.js";
import { classifier } from "./layers.js";
import { describesDirectory, directoryModule, directoryOf, moduleAbove, ruleSetting, statements, stricter, type Setting } from "./protection.js";
import { openConfig, type Repository } from "./repository.js";
import { fail, OperationalError } from "./errors.js";
import { init, parse } from "es-module-lexer";
import { parse as parseYaml } from "yaml";

/** One change a lock forbids without explicit authorization. */
export interface LockViolation {
  /** Espalier-relative module path. */
  module: string;
  code: "locked_module_changed" | "locked_directory_changed" | "untraceable_import";
  message: string;
  /** The module whose `protection` export decided it. */
  lockedBy: string | null;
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
  /** The locked modules that import it, and the modules whose `protection` exports decided each. */
  modules: string[];
  lockedBy: string[];
}

/**
 * A configuration change that decides the project's shape, or could weaken or
 * bypass locks in force at the base revision.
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

/** A project's tracked files at a commit, written out. */
export interface Copy {
  /** Where the project's root is in the copy. */
  root: string;
  tree: Map<string, TreeEntry>;
  /** Removes it. */
  dispose(): void;
}

/**
 * Every `node_modules` at or above a directory, nearest first: the folders
 * the base's imports resolve from, in the order resolution tries them.
 */
export function packagesAbove(from: string): string[] {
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
 * Writes a project's tracked files at a commit to a temporary directory. Its
 * installed packages are linked beside them, outside the copy, so what runs
 * there imports what it would here and no walk wanders into them. The copy
 * holds the project and the bases it extends by path, or, on request, the
 * `whole` repository.
 */
export function copyAt(root: string, commit: string, whole = false): Copy {
  const tree = listTree(root, commit);
  const holder = mkdtempSync(path.join(os.tmpdir(), "espalier-base-"));
  // One folder around the copy for each `node_modules` above the project, so
  // each is linked where resolution reaches it in the project's own order:
  // the nearest beside the copy, the next beside the folder that holds it.
  const packages = packagesAbove(root);
  const mirrorRoot = path.join(holder, ...packages.slice(1).map(() => "above"), "repository");
  const dispose = (): void => rmSync(holder, { recursive: true, force: true });
  try {
    const contents = readObjects(root, [...tree.values()].map((entry) => entry.object));
    const configured = tree.get(CONFIG_FILENAME);
    const configText = configured === undefined ? "" : contents.get(configured.object)!.toString("utf8");
    const { toplevel, prefix } = repoLocation(root);
    const extraDirs = prefix === "" ? [] : whole ? [""] : collectRelativeExtendsDirs(toplevel, commit, prefix, configText);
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
    return { root: mirror, tree, dispose };
  } catch (cause) {
    dispose();
    throw cause;
  }
}

/** The file a module of a copy could not import, where the working tree has it: by its path from the project. */
function missingImport({ code, message }: OperationalError, mirror: string, root: string): string | null {
  const target = code !== "module_import_failed" ? undefined : /Cannot find module '([^']+)' imported from/.exec(message)?.[1];
  if (target === undefined || !path.isAbsolute(target)) return null;
  const file = path.relative(realpathSync(mirror), target);
  return existsSync(path.join(root, file)) ? file.split(path.sep).join("/") : null;
}

/**
 * Opens a git revision of this repository as a repository of its own, from a
 * copy of its files. Null when the revision has no espalier, and so no locks.
 * Where a rule module imports from elsewhere in the repository, as those of a
 * base inside a package may, the copy is made again with the `whole` of it.
 */
export async function loadBase(root: string, revision: string, rulesOnly = false, whole = false): Promise<Base | null> {
  const commit = resolveRevision(root, revision);
  const { prefix } = repoLocation(root);
  if (!listTree(root, commit).has(CONFIG_FILENAME)) return null;
  const { root: mirror, tree, dispose } = copyAt(root, commit, whole);
  try {
    let repository: Repository;
    try {
      // A base may predate a removed key, a directory module declaring its
      // directory, or `protection`, and is read as it was written. Its
      // packages are the ones installed now, and an upgraded base may refuse
      // what the project declared then, so nothing limits what it may add.
      // docs/LOCKS.MD "Reading a revision".
      const config = loadConfig(undefined, mirror, { ignoreRemoved: true });
      const read = (unmarked: "old" | "current"): Promise<Repository> =>
        openConfig(config, { predatesDeclaringModules: true, topmost: "revision", upgrading: { unmarked } }, rulesOnly);
      try {
        repository = await read("current");
      } catch (cause) {
        // A layer that protects nothing does not show when it was written.
        // What fails either way fails for a reason of its own, reported here.
        if (!(cause instanceof OperationalError)) throw cause;
        repository = await read("old").catch(() => { throw cause; });
      }
    } catch (cause) {
      // Said as the base's failure, so it is not mistaken for one in the change.
      if (!(cause instanceof OperationalError)) throw cause;
      if (cause.code === "module_import_failed" && prefix !== "" && !whole) {
        dispose();
        return await loadBase(root, revision, rulesOnly, true);
      }
      const missing = missingImport(cause, mirror, root);
      fail("base_unreadable", `${revision} could not be read: ${cause.message}${missing === null ? "" : `. The likely cause is that import: ${missing} is here and not in ${revision}. Git may ignore it, as it does build output, and of what git ignores only the entries at the top of the project's folder are there for a revision. Import a file that is committed, or the source it is built from`}`, {
        revision, cause: cause.code, ...(missing === null ? {} : { missing }),
      });
    }
    const { config } = repository;
    return { side: { config, espalier: repository.espalier }, repository, tree, dispose };
  } catch (cause) {
    dispose();
    throw cause;
  }
}

/** A file the working tree changed, removed or added against a freeze in force at the base. */
export interface FrozenViolation {
  path: string;
  /** The module whose freeze decided it. */
  frozenBy: string;
  deleted: boolean;
  /** It joined something frozen. */
  added: boolean;
}

/** Those of some files tracked at a revision that the working tree changed or removed. */
function changedSince({ tree }: Pick<Base, "tree">, files: readonly string[], root: string): Map<string, { deleted: boolean }> {
  const exists = (file: string): boolean => { try { lstatSync(path.join(root, file)); return true; } catch { return false; } };
  const present = new Set(files.filter(exists));
  const isLink = (file: string): boolean => tree.get(file)!.mode === "120000";
  const hashes = hashFiles(root, [...present].filter((file) => !isLink(file)));
  const linked = readObjects(root, [...present].filter(isLink).map((file) => tree.get(file)!.object));
  const differs = (file: string): boolean => {
    const was = tree.get(file)!.object;
    if (!isLink(file)) return hashes.get(file) !== was;
    try { return readlinkSync(path.join(root, file)) !== linked.get(was)!.toString("utf8"); } catch { return true; /* no longer a link */ }
  };
  return new Map(files.filter((file) => !present.has(file) || differs(file)).map((file) => [file, { deleted: !present.has(file) }]));
}

/**
 * Every file frozen at the base whose content differs in the working tree, or
 * which is gone, and every new one that joins something frozen there.
 * docs/LOCKS.MD "Frozen files".
 */
export function frozenViolations(base: Base, head: Pick<Repository, "visible">, root: string): FrozenViolation[] {
  const { espalier } = base.repository;
  const freeze = (file: string): string | null => ((setting) => setting.protection === "frozen" ? setting.by : null)(fileSetting(espalier, file, base.repository.resolve(file)));
  const frozen = new Map(base.repository.visible.filter((file) => base.tree.has(file)).flatMap((file) => ((by) => by === null ? [] : [[file, by] as const])(freeze(file))));
  return [
    ...[...changedSince(base, [...frozen.keys()], root)].map(([file, { deleted }]) => ({ path: file, frozenBy: frozen.get(file)!, deleted, added: false })),
    ...head.visible.filter((file) => !base.tree.has(file)).flatMap((file) => ((by) => by === null ? [] : [{ path: file, frozenBy: by, deleted: false, added: true }])(freeze(file))),
  ];
}

/** What a module's file and its local imports contain, by path relative to the project. */
interface Closure {
  files: Map<string, string>;
  /** An import whose target is computed, so no reading of the source can follow it. */
  untraceable: boolean;
}

/**
 * The entries and every file of the project reachable from them by relative
 * imports, read with a module lexer rather than guessed at. Packages
 * and `node:` built-ins are outside the repository's control and are not
 * followed; an import whose path is computed cannot be followed at all.
 */
function closure(root: string, entries: readonly string[]): Closure {
  const files = new Map<string, string>();
  let untraceable = false;
  const pending = [...entries];
  while (pending.length > 0) {
    const absolute = pending.pop()!;
    const relative = path.relative(root, absolute).split(path.sep).join("/");
    if (files.has(relative) || relative.startsWith("..") || !existsSync(absolute) || !statSync(absolute).isFile()) continue;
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
        pending.push(path.resolve(path.dirname(absolute), specifier));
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


/** What the project itself declares on one side, without what it extends. */
interface Own {
  /** The files of its modules, by espalier-relative path. */
  modules: Map<string, string>;
  /** Its own setting for a module's path, whether or not it has the module. */
  setting(module: string): Setting;
  /** A module's file and what it imports, the project's addons included. */
  closure(module: string): Closure;
}

function ownOf({ config, espalier }: Side): Own {
  const modules = new Map([...espalier.modules.values()].flatMap((record) =>
    (record.sources ?? []).filter((source) => source.local).map(({ file }): [string, string] => [record.path, file])));
  return {
    modules,
    setting: (module) => ruleSetting(espalier, module),
    // Every rule receives the addons.
    closure: (module) => closure(config.root, [
      modules.get(module)!,
      ...(!describesDirectory(module) && config.addons !== null ? [path.resolve(config.root, config.addons)] : []),
    ]),
  };
}

/**
 * A change to the configuration that needs approval. It reads the revision's
 * rules and never the current ones, so it is known where those do not compile,
 * as after a project leaves its base.
 */
export async function configViolation({ config: was, espalier }: Side, now: Config): Promise<ConfigViolation | null> {
  await init;
  // `extends` and `root` hold a project to its base's shape, so where the
  // revision extends a base a change to either is always reported. The other
  // keys, and `extends` where there was none, are guarded while something is
  // locked, so a change cannot alter what later ones are checked against.
  // docs/LOCKS.MD "In a project with a base".
  const baseLockHolders = [...statements(espalier)].filter(([, protection]) => protection !== "open").map(([module]) => module).sort();
  const fromTo = (from: string | null, to: string | null): string => ` from ${from ?? "nothing"} to ${to ?? "nothing"}`;
  const moved = new Map<string, string>([
    ...(was.extends !== now.extends ? [["extends", fromTo(was.extends, now.extends)] as const] : []),
    ...(was.espalierRoot !== now.espalierRoot ? [["root", fromTo(was.espalierRoot, now.espalierRoot)] as const] : []),
  ]);
  const shape = [...moved.keys()];
  const reshapes = was.extends !== null && shape.length > 0;
  if (baseLockHolders.length === 0 && !reshapes) return null;
  const changedKeys: string[] = [...shape];
  if (was.addons !== now.addons) changedKeys.push("addons");
  // What a change is compared with is not a change's to choose, so the
  // setting is guarded like the keys above, and the module it names with
  // everything it imports.
  const chose = ({ root, lint: { released } }: Config): Closure =>
    released === null || !isReleaseModule(released) ? { files: new Map(), untraceable: false } : closure(root, [path.join(root, released)]);
  if (was.lint.released !== now.lint.released || differs(chose(was), chose(now)).length > 0) {
    if (was.lint.released !== now.lint.released) moved.set("lint.released", fromTo(was.lint.released, now.lint.released));
    changedKeys.push("lint.released");
  }
  if (changedKeys.length === 0) return null;
  const configFile = path.relative(now.root, now.configPath).split(path.sep).join("/");
  return {
    configFile,
    code: "locked_config_changed",
    lockedBy: baseLockHolders,
    message: `${configFile} changes ${changedKeys.map((key) => `\`${key}\`${moved.get(key) ?? ""}`).join(", ")}${reshapes
      ? `; ${shape.length === 1 ? "that key decides" : "those keys decide"} the project's shape, so this needs approval whatever is locked`
      : ` while the espalier has locks in force`}`,
  };
}

/**
 * Every change between the base's espalier and this one that a base lock
 * covers.
 */
export async function lockViolations(base: Side, head: Side): Promise<Array<LockViolation | ImportViolation | ConfigViolation>> {
  await init;
  const violations: Array<LockViolation | ImportViolation | ConfigViolation> = [];
  const importers = new Map<string, Array<{ module: string; lockedBy: string | null }>>();
  const before = ownOf(base);
  const after = ownOf(head);

  const configured = await configViolation(base, head.config);
  if (configured !== null) violations.push(configured);

  // What is added is asked of the espalier at the base, by the classifier
  // that says what a project may add to its bases, so the two cannot disagree.
  // docs/LOCKS.MD "Checking against a base revision".
  const { root, nodes, steps, modules: known } = base.espalier;
  const classify = classifier({ root, nodes, steps, entries: [...known.keys()] }, {
    docs: head.espalier.nodes,
    exported: new Map([...head.espalier.modules.values()].flatMap(({ path: module, exported }) => exported === undefined ? [] : [[module, exported] as const])),
  });
  /** The base's setting for the directory a module is in. */
  const inherited = (module: string): Setting => ((above) => above === null ? { protection: "open" as const, by: null } : before.setting(above))(moduleAbove(module));
  /** What a new module, or one that newly says it is an exception, takes from a locked rule; null when nothing. */
  const escapes = (module: string): { reason: string; by: Setting; rule: string } | null => {
    const addition = classify(module);
    if (addition.kind !== "against") return null;
    const by = before.setting(addition.rule);
    return by.protection === "open" ? null : { reason: addition.reason, by, rule: addition.rule };
  };
  const loosened = new Set<string>();

  for (const module of [...new Set([...before.modules.keys(), ...after.modules.keys()])].sort()) {
    const was = before.modules.get(module);
    const now = after.modules.get(module);
    if (was !== undefined && now !== undefined) {
      const lock = before.setting(module);
      if (lock.protection !== "open") {
        const wasClosure = before.closure(module);
        const nowClosure = after.closure(module);
        const changed = differs(wasClosure, nowClosure);
        const itself = path.relative(base.config.root, was).split(path.sep).join("/");
        // The module's own edit is its own; an imported file's is reported once, on that file.
        if (changed.includes(itself)) {
          violations.push({ module, code: "locked_module_changed", lockedBy: lock.by, message: `${module} is ${lockedBy(module, lock.by)} and changed` });
        }
        // A file it imports counts when that file itself changed or went away;
        // one it merely stopped or started importing is its own edit's doing.
        const touched = changed.filter((file) => file !== itself && (nowClosure.files.has(file)
          ? wasClosure.files.has(file)
          : !existsSync(path.join(head.config.root, file))));
        for (const file of touched) importers.set(file, [...(importers.get(file) ?? []), { module, lockedBy: lock.by }]);
      } else if (head.espalier.modules.get(module)!.exported === null && known.get(module)?.exported !== null
        || describesDirectory(module) && nodes.get(directoryOf(module))?.exception !== true && head.espalier.nodes.get(directoryOf(module))?.exception === true) {
        // An open member of a locked pattern may change, and not leave it.
        const escape = escapes(module);
        if (escape !== null) {
          violations.push({ module, code: "locked_module_changed", lockedBy: escape.by.by, message: `${module} changed: ${escape.reason}, and ${escape.rule} is ${lockedBy(escape.rule, escape.by.by)}` });
        }
      }
    } else if (was !== undefined || known.has(module)) {
      const lock = before.setting(module);
      if (lock.protection !== "open") {
        // At a path a base declares, the project's module is an overlay on it.
        const locked = `${module} is ${lockedBy(module, lock.by)}`;
        violations.push({
          module, code: "locked_module_changed", lockedBy: lock.by,
          message: was === undefined ? `${locked} and adds a local overlay`
            : head.espalier.modules.has(module) ? `${locked} and removes its local overlay` : `${module} is removed, and it is ${lockedBy(module, lock.by)}`,
        });
      }
    } else {
      const lock = inherited(module);
      const addition = classify(module);
      const says = statements(head.espalier).get(module);
      const added = (why: string): string => `${module} is added in a place ${lockedBy("", lock.by)}, and ${why}`;
      const escape = escapes(module);
      if (addition.kind !== "free" && lock.protection !== "open") {
        violations.push({ module, code: "locked_directory_changed", lockedBy: lock.by, message: added(addition.reason) });
      } else if (lock.protection === "frozen") {
        violations.push({ module, code: "locked_directory_changed", lockedBy: lock.by, message: `${module} is added, and nothing joins what ${lock.by} freezes` });
      } else if (escape !== null) {
        violations.push({ module, code: "locked_directory_changed", lockedBy: escape.by.by, message: `${module} is added: ${escape.reason}, and ${escape.rule} is ${lockedBy(escape.rule, escape.by.by)}` });
      } else if (says !== undefined && stricter(lock.protection, says)) {
        violations.push({ module, code: "locked_directory_changed", lockedBy: lock.by, message: added(`its protection = "${says}" is looser than the "${lock.protection}" it would follow`) });
      }
    }
    // What an added module says may reach modules that were there.
    if (was !== undefined && now !== undefined) {
      const lock = before.setting(module);
      const set = after.setting(module);
      if (set.by !== null && stricter(lock.protection, set.protection) && after.modules.has(set.by) && !before.modules.has(set.by) && !known.has(set.by) && !loosened.has(set.by)
        && !stricter(inherited(set.by).protection, set.protection)) {
        loosened.add(set.by);
        violations.push({ module: set.by, code: "locked_directory_changed", lockedBy: lock.by, message: `${set.by} is added, and its protection = "${set.protection}" loosens ${module}, which is ${lockedBy(module, lock.by)}` });
      }
    }

    // A lock is only as good as the reading of what the module depends on.
    if (now === undefined) continue;
    const lock = after.setting(module);
    if (lock.protection !== "open" && after.closure(module).untraceable) {
      violations.push({
        module, code: "untraceable_import", lockedBy: lock.by,
        message: `${module} is ${lockedBy(module, lock.by)} and imports a computed path, which no check can follow; import with a literal path`,
      });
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
