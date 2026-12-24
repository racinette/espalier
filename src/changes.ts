// Checking a change against a base revision: the espalier against what needed
// approval there, and the files too. docs/APPROVAL.MD "Checking against a base
// revision".
//
// Every question is answered from the base: a change is judged by what needed
// approval before it, so a change cannot free what it edits. Approval that a
// change takes away is a change of its own, whichever of the two settings it is
// and whatever the other says. A module is compared together with every
// repository file it imports, since a rule changes when a helper it imports does.
//
// Of an espalier that extends another, only the project's own layer is
// compared, by the project's own settings. A base is the source code of whoever
// develops it, so an edit to one is not a project's to report, however
// `extends` reaches it. docs/APPROVAL.MD "With `extends`".

import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { type Espalier } from "./compile.js";
import { CONFIG_FILENAME, isRelativeExtends, isReleaseModule, loadConfig, type Config } from "./config.js";
import { hashFiles, ignoredEntries, listTree, readObjects, repoLocation, resolveRevision, workingFiles, type TreeEntry } from "./git.js";
import { fileSetting, isOwnership } from "./match.js";
import { classifier, type Addition } from "./layers.js";
import { APPROVAL_KEYS, asksApproval, describesDirectory, directoryOf, moduleAbove, settingOf, statements, type ApprovalKey, type Setting } from "./approval.js";
import { intersectSegments, parseStructuralLeaf } from "./pattern.js";
import { openConfig, type Repository } from "./repository.js";
import { fail, OperationalError } from "./errors.js";
import { init, parse } from "es-module-lexer";
import { parse as parseYaml } from "yaml";

/** One change to a module that needs approval. */
export interface ModuleChange {
  /** Espalier-relative module path. */
  module: string;
  code: "rule_changed" | "rule_added" | "approval_removed" | "untraceable_import";
  message: string;
  /** The module whose `needsApproval` decided it. */
  decidedBy: string | null;
}

/**
 * A repository file that changed and that rules needing approval import, reported
 * once on the file rather than once per module, since one edit is one change.
 */
export interface ImportChange {
  /** Repository-relative path of the file that changed. */
  file: string;
  code: "rule_changed";
  message: string;
  /** The modules needing approval that import it, and those whose `needsApproval` decided each. */
  modules: string[];
  decidedBy: string[];
}

/**
 * A configuration change that decides the project's shape, or could weaken or
 * bypass what needs approval at the base revision.
 */
export interface ConfigChange {
  /** Repository-relative path of the config file. */
  configFile: string;
  code: "config_changed" | "approval_removed";
  message: string;
  decidedBy: string[];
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
 * copy of its files. Null when the revision has no espalier, so nothing needed approval.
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
      repository = await openRevision(mirror, rulesOnly);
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

/**
 * Opens an espalier in a copy of a revision. It may predate a removed key, a
 * directory module declaring its directory, or `needsApproval`, and is read as it
 * was written. Its packages are the ones installed now, and an upgraded base
 * may refuse what the project declared then, so nothing limits what it may add.
 * docs/APPROVAL.MD "Reading a revision".
 */
async function openRevision(root: string, rulesOnly: boolean): Promise<Repository> {
  const config = loadConfig(undefined, root, { ignoreRemoved: true });
  const read = (unmarked: "old" | "current"): Promise<Repository> =>
    openConfig(config, { predatesDeclaringModules: true, topmost: "revision", upgrading: { unmarked } }, rulesOnly);
  try {
    return await read("current");
  } catch (cause) {
    // A layer that asks approval for nothing does not show when it was written.
    // What fails either way fails for a reason of its own, reported here.
    if (!(cause instanceof OperationalError)) throw cause;
    return await read("old").catch(() => { throw cause; });
  }
}

/** A file that needs approval at the base, and that the working tree changed, removed or added. */
export interface FileChange {
  path: string;
  /** The module whose `needsApproval` decided it. */
  decidedBy: string;
  deleted: boolean;
  /** It joined a directory or a group whose files need approval. */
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

const some = (names: readonly string[]): string => names.length > 4 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ");

/** Which module of the base asks approval for a file; null in place of the answer where none asks for any. */
function asksOf({ repository: { espalier, resolve } }: Base): ((file: string) => string | null) | null {
  if (![...statements(espalier).values()].some(({ files }) => files === true)) return null;
  return (file) => {
    const { needed, by } = fileSetting(espalier, file, resolve(file));
    return needed ? by : null;
  };
}

/**
 * Every file that needs approval at the base whose content differs in the working
 * tree, or which is gone, and every new one that joins a directory or group whose
 * files do. A new one counts where the changed espalier ignores it or leaves it
 * to a nested one, too. docs/APPROVAL.MD "Files".
 */
export function fileChanges(base: Base, head: Repository): FileChange[] {
  const { root } = head.config;
  const asks = asksOf(base);
  if (asks === null) return [];
  const held = new Map(base.repository.visible.filter((file) => base.tree.has(file)).flatMap((file) => ((by) => by === null ? [] : [[file, by] as const])(asks(file))));
  const elsewhere = (file: string): boolean => existsSync(path.join(root, file)) && base.repository.ungoverned(file) === null
    && !["espalier", "worktree", null].includes(head.ungoverned(file));
  return [
    ...[...changedSince(base, [...held.keys()], root)].map(([file, { deleted }]) => ({ path: file, decidedBy: held.get(file)!, deleted, added: false })),
    ...[...new Set([...head.visible, ...workingFiles(root)])].sort().filter((file) => !base.tree.has(file)).flatMap((file) => {
      const by = asks(file);
      return by === null || !(head.visibleSet.has(file) || elsewhere(file)) ? [] : [{ path: file, decidedBy: by, deleted: false, added: true }];
    }),
  ];
}

/**
 * What a change takes out of an espalier altogether, which no comparison of
 * modules shows: files that needed approval and are ignored now or have left the
 * group that covered them, those a new nested espalier takes from what needs
 * approval, and nested espaliers that are gone with the approval they asked for.
 * `reported` is what the modules themselves show, so an exception that took a
 * file from its group is named once.
 * docs/APPROVAL.MD "Taking approval away".
 */
export async function boundaryChanges(base: Base, head: Repository, reported: readonly (ModuleChange | ImportChange | ConfigChange)[]): Promise<Array<ModuleChange | ConfigChange>> {
  const { root } = head.config;
  const asks = asksOf(base);
  const was = base.repository;
  const configOf = (child: string): string => `${child}/${CONFIG_FILENAME}`;
  const begun = head.children.filter((child) => !was.children.includes(child));

  const left = new Map<string, Map<string, string[]>>();
  const taken = new Map<string, { files: Set<string>; by: Set<string> }>();
  for (const file of was.visible) {
    if (!base.tree.has(file) || !existsSync(path.join(root, file))) continue;
    const by = asks?.(file) ?? null;
    const child = begun.find((at) => file.startsWith(`${at}/`));
    if (child !== undefined) {
      const owner = was.resolve(file);
      const rule = isOwnership(owner) ? settingOf(was.espalier, owner.rule.modulePath, "rules") : null;
      for (const module of [by, rule?.needed === true ? rule.by : null]) {
        if (module === null) continue;
        const entry = taken.get(child) ?? { files: new Set(), by: new Set() };
        taken.set(child, entry);
        entry.files.add(file);
        entry.by.add(module);
      }
      continue;
    }
    // Where the setting itself is gone, the module that took it away is reported.
    if (by === null || statements(head.espalier).get(by)?.files !== true) continue;
    const origin = head.ungoverned(file);
    const owner = head.resolve(file);
    if (isOwnership(owner) && owner.rule.modulePath !== by && reported.some((change) => "module" in change && change.module === owner.rule.modulePath)) continue;
    const now = origin === null ? fileSetting(head.espalier, file, owner) : null;
    if (now?.needed === true || origin === "worktree") continue;
    // So is a new module that says no on the way to the file.
    if (now?.by != null && settingOf(was.espalier, now.by, "files").needed) continue;
    const why = origin === null ? now!.by === null ? "it covers no more" : `${now!.by} says are free`
      : origin === "espalier" ? "are files of espalier's own now" : `${origin} ignores now`;
    const reasons = left.get(by) ?? new Map<string, string[]>();
    left.set(by, reasons.set(why, [...(reasons.get(why) ?? []), file]));
  }
  const changes: Array<ModuleChange | ConfigChange> = [
    ...[...left].map(([module, reasons]) => ({
      module, code: "approval_removed" as const, decidedBy: module,
      message: `${module} asks approval for files that ${[...reasons].map(([why, files]) => `${why}: ${some(files)}`).join("; and that ")}`,
    })),
    ...[...taken].map(([child, { files, by }]) => ({
      configFile: configOf(child), code: "approval_removed" as const, decidedBy: [...by].sort(),
      message: `${child}/ becomes an espalier of its own, and takes files from what needs approval here: ${some([...files])}`,
    })),
  ];

  const ended = async (repository: Repository, prefix: string): Promise<void> => {
    for (const child of repository.children) {
      const at = prefix + child;
      if (head.children.includes(at)) continue;
      const gone = (decidedBy: string[], why: string): void => {
        changes.push({ configFile: configOf(at), code: "approval_removed", decidedBy, message: `the espalier in ${at}/ is gone, and ${why}` });
      };
      let nested: Repository;
      try { nested = await openRevision(path.join(was.config.root, at), false); }
      catch (cause) {
        if (!(cause instanceof OperationalError)) throw cause;
        gone([], `whether anything there needed approval cannot be read: ${cause.message}`);
        continue;
      }
      const asking = [...statements(nested.espalier)].filter(([, statement]) => asksApproval(statement)).map(([module]) => module).sort();
      if (asking.length > 0) gone(asking, `with it the approval it asked for in ${some(asking)}`);
      await ended(nested, `${at}/`);
    }
  };
  await ended(was, "");
  return changes;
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

/** " by src/core/ESPALIER.mjs", or nothing when the module says it of itself. */
const byOf = (module: string, by: string | null): string => by === null || by === module ? "" : ` by ${by}`;

/** What the project itself declares on one side, without what it extends. */
interface Own {
  /** The files of its modules, by espalier-relative path. */
  modules: Map<string, string>;
  /** Whether the rule at a module's path needs approval, whether or not it has the module. */
  setting(module: string): Setting;
  /** A module's file and what it imports, the project's addons included. */
  closure(module: string): Closure;
}

function ownOf({ config, espalier }: Side): Own {
  const modules = new Map([...espalier.modules.values()].flatMap((record) =>
    (record.sources ?? []).filter((source) => source.local).map(({ file }): [string, string] => [record.path, file])));
  return {
    modules,
    setting: (module) => settingOf(espalier, module, "rules"),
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
export async function configChange({ config: was, espalier }: Side, now: Config): Promise<ConfigChange | null> {
  await init;
  // `extends` and `root` hold a project to its base's shape, so where the
  // revision extends a base a change to either is always reported. The other
  // keys, and `extends` where there was none, are guarded while something
  // needs approval, so a change cannot alter what later ones are checked against.
  // docs/APPROVAL.MD "In a project with a base".
  const asking = [...statements(espalier)].filter(([, statement]) => asksApproval(statement)).map(([module]) => module).sort();
  const fromTo = (from: string | null, to: string | null): string => ` from ${from ?? "nothing"} to ${to ?? "nothing"}`;
  const moved = new Map<string, string>([
    ...(was.extends !== now.extends ? [["extends", fromTo(was.extends, now.extends)] as const] : []),
    ...(was.espalierRoot !== now.espalierRoot ? [["root", fromTo(was.espalierRoot, now.espalierRoot)] as const] : []),
  ]);
  const shape = [...moved.keys()];
  const reshapes = was.extends !== null && shape.length > 0;
  if (asking.length === 0 && !reshapes) return null;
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
    code: "config_changed",
    decidedBy: asking,
    message: `${configFile} changes ${changedKeys.map((key) => `\`${key}\`${moved.get(key) ?? ""}`).join(", ")}${reshapes
      ? `; ${shape.length === 1 ? "that key decides" : "those keys decide"} the project's shape, so this always needs approval`
      : ", which needs approval while anything in the espalier does"}`,
  };
}

/** Approval that a change took away: which of the two, the module that asked for it, and what to say. */
interface Lost { key: ApprovalKey; by: string; says: string }

/**
 * Where a module of the base asked approval for rules or for files and nothing
 * does now, by the module that took it away: the one that asked, or a nearer one
 * that newly says no. Each key by itself.
 */
function approvalLost(base: Espalier, head: Espalier): Map<string, Lost[]> {
  const lost = new Map<string, Lost[]>();
  const [asked, says] = [statements(base), statements(head)];
  for (const key of APPROVAL_KEYS) {
    const places = [...[...asked].filter(([, statement]) => statement[key] === true), ...[...says].filter(([, statement]) => statement[key] === false)];
    const seen = new Set<string>();
    for (const [place] of places) {
      const was = settingOf(base, place, key);
      const now = settingOf(head, place, key);
      if (!was.needed || now.needed) continue;
      const module = now.by !== null && asked.get(now.by)?.[key] !== false ? now.by : was.by!;
      if (seen.has(module)) continue;
      seen.add(module);
      lost.set(module, [...(lost.get(module) ?? []), {
        key, by: was.by!,
        says: module !== was.by ? `says \`${key}: false\`, where ${was.by!} asks approval for the ${key}`
          : head.modules.has(module) ? `takes back its \`${key}: true\`` : `takes its \`${key}: true\` with it`,
      }]);
    }
  }
  return lost;
}

/** Whether two rule modules of one directory can match the same name. */
function sharesNames(left: string, right: string): boolean {
  const leaf = (module: string) => parseStructuralLeaf(module.slice(module.lastIndexOf("/") + 1, -".mjs".length), module, { singleLists: true });
  return intersectSegments(leaf(left), leaf(right));
}

/**
 * Every change between the base's espalier and this one that needs approval by
 * what the base says.
 */
export async function ruleChanges(base: Side, head: Side): Promise<Array<ModuleChange | ImportChange | ConfigChange>> {
  await init;
  const found = new Map<string, ModuleChange>();
  const importers = new Map<string, Array<{ module: string; decidedBy: string | null }>>();
  const before = ownOf(base);
  const after = ownOf(head);

  // What is added is asked of the espalier at the base, by the classifier
  // that says what a project may add to its bases, so the two cannot disagree.
  // docs/APPROVAL.MD "Rules".
  const { root, nodes, steps, modules: known } = base.espalier;
  const classify = classifier({ root, nodes, steps, entries: [...known.keys()] }, {
    docs: head.espalier.nodes,
    exported: new Map([...head.espalier.modules.values()].flatMap(({ path: module, exported }) => exported === undefined ? [] : [[module, exported] as const])),
  });
  const lost = approvalLost(base.espalier, head.espalier);
  /** What a new module, or one that newly says it is an exception, takes from a rule that needs approval; null when nothing. */
  const escapes = (module: string, addition: Addition): { reason: string; by: string | null; rule: string } | null => {
    if (addition.kind !== "against") return null;
    // Names of a group whose files need approval count before a file has one.
    for (const [group, { files }] of statements(base.espalier)) {
      if (files !== true || known.get(group)?.contract !== addition.rule || directoryOf(group) !== directoryOf(module) || !sharesNames(module, group)) continue;
      lost.set(module, [...(lost.get(module) ?? []), { key: "files", by: group, says: `takes names from ${group}, which asks approval for the files` }]);
    }
    const { needed, by } = before.setting(addition.rule);
    return needed ? { reason: addition.reason, by, rule: addition.rule } : null;
  };

  for (const module of [...new Set([...before.modules.keys(), ...after.modules.keys()])].sort()) {
    const was = before.modules.get(module);
    const now = after.modules.get(module);
    const own = before.setting(module);
    const itself = `needs approval${byOf(module, own.by)}`;
    const change = (code: ModuleChange["code"], message: string, decidedBy: string | null = own.by): void => { found.set(module, { module, code, message, decidedBy }); };
    if (was !== undefined && now !== undefined) {
      if (own.needed) {
        const wasClosure = before.closure(module);
        const nowClosure = after.closure(module);
        const changed = differs(wasClosure, nowClosure);
        const written = path.relative(base.config.root, was).split(path.sep).join("/");
        // The module's own edit is its own; an imported file's is reported once, on that file.
        if (changed.includes(written)) change("rule_changed", `${module} changed, and it ${itself}`);
        // A file it imports counts when that file itself changed or went away;
        // one it merely stopped or started importing is its own edit's doing.
        const touched = changed.filter((file) => file !== written && (nowClosure.files.has(file)
          ? wasClosure.files.has(file)
          : !existsSync(path.join(head.config.root, file))));
        for (const file of touched) importers.set(file, [...(importers.get(file) ?? []), { module, decidedBy: own.by }]);
      }
      if (head.espalier.modules.get(module)!.exported === null && known.get(module)?.exported !== null
        || describesDirectory(module) && nodes.get(directoryOf(module))?.exception !== true && head.espalier.nodes.get(directoryOf(module))?.exception === true) {
        // A member that may change freely may still not leave a rule that needs approval.
        const escape = escapes(module, classify(module));
        if (escape !== null && !own.needed) change("rule_changed", `${module} changed: ${escape.reason}, and ${escape.rule} needs approval${byOf(escape.rule, escape.by)}`, escape.by);
      }
    } else if (was !== undefined || known.has(module)) {
      // At a path a base declares, the project's module is an overlay on it.
      if (own.needed) {
        change("rule_changed", was === undefined ? `${module} ${itself}, and this project's own module for it is added`
          : head.espalier.modules.has(module) ? `${module} ${itself}, and this project's own module for it is removed` : `${module} is removed, and it ${itself}`);
      }
    } else {
      const above = moduleAbove(module);
      const place: Setting = above === null ? { needed: false, by: null } : before.setting(above);
      const addition = classify(module);
      const escape = escapes(module, addition);
      if (addition.kind !== "free" && place.needed) {
        change("rule_added", `${module} is added where rules need approval${byOf("", place.by)}, and ${addition.reason}`, place.by);
      } else if (escape !== null) {
        change("rule_added", `${module} is added: ${escape.reason}, and ${escape.rule} needs approval${byOf(escape.rule, escape.by)}`, escape.by);
      }
    }
  }
  for (const [module, said] of lost) {
    const says = said.map((entry) => entry.says).join(", and it ");
    const change = found.get(module);
    if (change !== undefined) change.message += `; it ${says}`;
    else found.set(module, { module, code: "approval_removed", decidedBy: said[0]!.by, message: `${module} ${head.espalier.modules.has(module) ? "" : "is removed, and "}${says}` });
  }

  const configured = await configChange(base, head.config);
  return [
    ...(configured === null ? [] : [configured]),
    ...[...found.values()].sort((a, b) => a.module < b.module ? -1 : 1),
    // The check of a rule is only as good as the reading of what it depends on.
    ...[...after.modules.keys()].sort().flatMap((module): ModuleChange[] => {
      const { needed, by } = after.setting(module);
      return !needed || !after.closure(module).untraceable ? [] : [{
        module, code: "untraceable_import", decidedBy: by,
        message: `${module} needs approval${byOf(module, by)} and imports a computed path, which no check can follow; import with a literal path`,
      }];
    }),
    ...[...importers].sort(([a], [b]) => a < b ? -1 : 1).map(([file, modules]): ImportChange => ({
      file, code: "rule_changed",
      modules: modules.map((entry) => entry.module),
      decidedBy: [...new Set(modules.flatMap((entry) => entry.decidedBy === null ? [] : [entry.decidedBy]))],
      message: modules.length === 1
        ? `${file} changed, and ${modules[0]!.module}, which imports it, needs approval${byOf(modules[0]!.module, modules[0]!.decidedBy)}`
        : `${file} changed, and ${modules.length} rules that need approval import it: ${some(modules.map((entry) => entry.module))}`,
    })),
  ];
}
