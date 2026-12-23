// `espalier guard`: close parts of a repository for one piece of work, and
// open what the work needs. docs/cli/guard/README.MD, docs/LOCKS.MD
// "Guarding a branch".
//
// A guard is an ordinary change to the espalier: `locked`, `frozen` and
// `sealed` exports, and the declarations an opening needs. Every change is
// marked (src/guardMarks.ts) so `unguard` takes the whole guard back in one
// pass. Everything is planned and checked before the first write, and the
// written espalier is compiled before the guard is reported done; a guard
// that would not compile is taken back.

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { build } from "./build.js";
import {
  boundCaptures,
  contractDirectories,
  declaration,
  moduleUrl,
  NODE_DESCRIPTION,
  reimportModules,
  type Espalier,
  type StructuralRule,
  type TrieNode,
} from "./compile.js";
import { fail, OperationalError } from "./errors.js";
import { createdModule, guardedModules, markExports, type Protection, type Setting } from "./guardMarks.js";
import { isDirectoryOwnership, isOwnership, leadsOn, resolve, resolveDirectory } from "./match.js";
import type { Reporter } from "./output.js";
import { quoteMask, quoteName } from "./pattern.js";
import { open, type Repository } from "./repository.js";

export interface GuardOptions {
  cwd: string;
  config: string | undefined;
  /** Lock, freeze and seal. */
  close: string[];
  freeze: string[];
  seal: string[];
  lock: string[];
  /** Edit, add and remove. */
  open: string[];
  edit: string[];
  add: string[];
  dryRun: boolean;
  /** Rebuild the generated documents afterwards. */
  build: boolean;
}

/** One module a target speaks through, and what lies beneath it. */
interface Slot {
  /** The target as given, for messages. */
  target: string;
  /** Espalier-relative module path. */
  module: string;
  /** What closing the target also closes: a directory's subtree, a contract's members, or nothing. */
  scope: { kind: "directory"; at: string } | { kind: "rule"; module: string } | { kind: "member" };
  /** For a module the guard creates: the contract it declares a member of, or null for a directory module. */
  create?: { instanceOf: string | null };
  /**
   * Directories on the way to the target that the espalier admits only
   * through a contract. A module beneath one means something only once the
   * directory is declared, so the guard declares it too.
   */
  declares?: { module: string; instanceOf: string }[];
  /** Written only to declare a directory on the way to another target. */
  declaresOnly?: boolean;
  /** The target names a repository file that exists. */
  file?: string;
}

const CLOSING: Record<"close" | "freeze" | "seal" | "lock", Protection[]> = {
  close: ["locked", "frozen", "sealed"],
  freeze: ["frozen"],
  seal: ["sealed"],
  lock: ["locked"],
};
const OPENING: Record<"open" | "edit" | "add", Protection[]> = {
  open: ["frozen", "sealed"],
  edit: ["frozen"],
  add: ["sealed"],
};

/** Every structural rule in the trie, with its authored directory. */
function rules(node: TrieNode, at = ""): { rule: StructuralRule; directory: string }[] {
  const found: { rule: StructuralRule; directory: string }[] = [];
  for (const child of node.children.values()) {
    if (child.rule !== null) found.push({ rule: child.rule, directory: at });
    const below = at === "" ? child.display : `${at}/${child.display}`;
    found.push(...rules(child, below));
  }
  return found;
}

const parent = (at: string): string => at.includes("/") ? at.slice(0, at.lastIndexOf("/")) : "";
const leaf = (at: string): string => at.slice(at.lastIndexOf("/") + 1);

/** The module that speaks for exactly the set a target names. */
function resolveTarget(repository: Repository, cwd: string, target: string): Slot {
  const { config, espalier } = repository;
  const rulesRoot = path.join(config.root, config.espalierRoot);
  const relative = path.relative(config.root, path.resolve(cwd, target)).split(path.sep).join("/");
  const unknown = (reason: string): never => fail("guard_unknown_target", `${target}: ${reason}`, { target });
  if (relative.startsWith("..") || path.isAbsolute(relative)) unknown("outside this repository");
  if (relative === config.espalierRoot || relative.startsWith(`${config.espalierRoot}/`)) {
    unknown("a guard names repository paths, never the espalier's own modules; a feature works within the architecture");
  }
  const wantsDirectory = target.endsWith("/") || relative === ""
    || (existsSync(path.join(config.root, relative)) && statSync(path.join(config.root, relative)).isDirectory());
  const rulesDirectory = (at: string): boolean => {
    try { return statSync(path.join(rulesRoot, at)).isDirectory(); } catch { return false; }
  };
  /**
   * A repository path as the rule tree spells it: each static name the
   * espalier declares as it is authored, `'[slug]'` for `[slug]`, and any
   * other name quoted where it holds syntax. docs/MATCHING.MD "Literal names".
   */
  const spell = (concrete: string, file = false): string => {
    const parts = concrete.split("/").filter(Boolean);
    return parts.map((name, index) => {
      const at = parts.slice(0, index + 1).join("/");
      if (file && index === parts.length - 1) {
        const owner = resolve(espalier, at);
        const rule = isOwnership(owner) ? owner.rule : undefined;
        return rule !== undefined && rule.segments?.at(-1)?.name === name ? leaf(declaration(rule.modulePath)) : quoteName(name);
      }
      const found = resolveDirectory(espalier, at);
      return isDirectoryOwnership(found) && found.node.segment.name === name ? found.node.display : quoteName(name);
    }).join("/");
  };
  /** The espalier's directory for a concrete one, and the declarations it takes to reach it. */
  const reach = (directory: string): { authored: string; declares: { module: string; instanceOf: string }[] } => {
    const parts = directory.split("/").filter(Boolean);
    const declares: { module: string; instanceOf: string }[] = [];
    let authored = "";
    for (let depth = 1; depth <= parts.length; depth += 1) {
      const concrete = parts.slice(0, depth).join("/");
      const found = resolveDirectory(espalier, concrete);
      if (!isDirectoryOwnership(found)) unknown(`no directory of the espalier admits ${concrete}/`);
      authored = (found as { path: string }).path;
      // A recursive contract's directories are named where they are, and the
      // ones on the way need nothing. docs/LOCKS.MD "Beneath a recursive directory".
      if ((found as { instance?: string }).instance !== undefined) continue;
      // A contract's own static child needs no declaration: it comes with its instance.
      if ((found as { node: TrieNode }).node.name !== leaf(concrete) && !rulesDirectory(spell(concrete))) {
        declares.push({ module: `${spell(concrete)}/${NODE_DESCRIPTION}`, instanceOf: `../${leaf(authored)}` });
      }
    }
    return { authored, declares };
  };

  // The espalier's own vocabulary first: a module or directory it already
  // has, named as the rule tree writes it or as the repository holds it.
  const asFile = wantsDirectory ? relative : espalier.modules.has(`${relative}.mjs`) ? relative : spell(relative, true);
  if (!wantsDirectory && espalier.modules.has(`${asFile}.mjs`)) {
    const module = `${asFile}.mjs`;
    const record = espalier.modules.get(module)!;
    const rule = rules(espalier.root).find((entry) => entry.rule.modulePath === module);
    return {
      target, module,
      scope: record.contract === undefined && rule !== undefined ? { kind: "rule", module } : { kind: "member" },
      ...(existsSync(path.join(config.root, relative)) ? { file: relative } : {}),
    };
  }
  const asDirectory = !wantsDirectory || rulesDirectory(relative) ? relative : spell(relative);
  if (wantsDirectory && rulesDirectory(asDirectory)) {
    const module = asDirectory === "" ? NODE_DESCRIPTION : `${asDirectory}/${NODE_DESCRIPTION}`;
    const source = espalier.nodes.get(asDirectory)?.source;
    if (source !== undefined && source !== NODE_DESCRIPTION) unknown(`its directory guidance is ${source}; run espalier migrate first`);
    return {
      target, module, scope: { kind: "directory", at: asDirectory },
      ...(espalier.modules.has(module) ? {} : { create: { instanceOf: null } }),
    };
  }

  // Beneath a recursive directory a guard speaks through a directory module
  // at the directory's own path, which declares nothing: a step, or a
  // directory inside a declared instance. A file is guarded where a declared
  // instance can restate it. docs/LOCKS.MD "Beneath a recursive directory".
  const through = resolveDirectory(espalier, wantsDirectory ? relative : parent(relative));
  if (isDirectoryOwnership(through) && through.instance !== undefined) {
    // A declared instance of the contract, not of one of its children.
    const step = espalier.steps.get(spell(through.instance));
    const declared = step?.declared === true && step.child === undefined;
    if (wantsDirectory) {
      // One of the contract's children that leads back is guarded at its
      // real path, as a step is. docs/MATCHING.MD "Leading back to the contract".
      if (through.instance !== relative && !declared && !leadsOn(through.node.through ?? through.node)) {
        unknown(`it lies inside ${through.instance}/, an undeclared instance of a recursive directory; guard ${through.instance}/, or declare it first`);
      }
      const module = `${asDirectory}/${NODE_DESCRIPTION}`;
      return {
        target, module, scope: { kind: "directory", at: asDirectory },
        ...(espalier.modules.has(module) ? {} : { create: { instanceOf: null } }),
      };
    }
    if (!declared) {
      unknown(`it lies in ${through.instance}/, which is not a declared instance of a recursive directory; guard its directory, or declare it first`);
    }
  }

  // A concrete directory the espalier admits through a contract: declare it,
  // and every directory on the way that needs it.
  if (wantsDirectory) {
    const module = `${asDirectory}/${NODE_DESCRIPTION}`;
    const { declares } = reach(relative);
    const own = declares.find((entry) => entry.module === module);
    return {
      target, module, scope: { kind: "directory", at: asDirectory },
      create: { instanceOf: own?.instanceOf ?? null },
      declares: declares.filter((entry) => entry !== own),
    };
  }

  // A group: a rule's name with its grouping's captures written as values.
  // Brackets outside quotes are the espalier's, so this comes before reading
  // it as a file. Only the name can hold a group's captures.
  if (quoteMask(leaf(relative)).includes("[") && isDirectoryOwnership(resolveDirectory(espalier, parent(relative)))) {
    const name = leaf(relative);
    const { authored: within, declares } = reach(parent(relative));
    const candidates = [...new Set(rules(espalier.root).filter(({ rule, directory }) => {
      const groupings = [...(rule.inherited ?? []), rule].flatMap((source) => source.module.groups);
      if (directory !== within || groupings.length === 0) return false;
      const bound = boundCaptures(leaf(declaration(rule.modulePath)), name);
      if (bound === null || Object.keys(bound).length === 0) return false;
      const names = Object.keys(bound).sort().join();
      return groupings.some((grouping) => [...grouping.by].sort().join() === names);
    }).map(({ rule }) => rule))];
    if (candidates.length > 1) {
      fail("guard_ambiguous_target", `${target} names a group of ${candidates.map((rule) => rule.modulePath).join(" and ")}; declare it by hand`, { target });
    }
    if (candidates.length === 1) {
      // Inside a named instance, the declaration speaks for that directory only.
      return {
        target, module: `${spell(parent(relative))}${parent(relative) === "" ? "" : "/"}${name}.mjs`, scope: { kind: "member" },
        create: { instanceOf: `${leaf(declaration(candidates[0]!.modulePath))}.mjs` },
        declares,
      };
    }
  }

  // A concrete file: its own rule when it has a fixed name, else a declaration.
  const owner = resolve(espalier, relative);
  if (isOwnership(owner)) {
    const authored = leaf(declaration(owner.rule.modulePath));
    const { declares } = reach(parent(relative));
    return {
      target, module: `${spell(relative, true)}.mjs`, scope: { kind: "member" },
      ...(existsSync(path.join(config.root, relative)) ? { file: relative } : {}),
      // A pattern's file is declared as its instance; a fixed name the
      // directory's contract carries is taken over at the same name.
      create: { instanceOf: owner.rule.segments?.at(-1)?.name === leaf(relative) ? null : `${authored}.mjs` },
      declares,
    };
  }
  return unknown("the espalier admits no such file, directory, group or pattern");
}

/** Whether a module lies beneath a closed directory, through a contract or not. */
function beneath(espalier: Espalier, module: string, at: string, throughContracts: boolean): boolean {
  // A directory module speaks for its own directory, a rule for the one it sits in.
  const directory = parent(module);
  const under = (candidate: string): boolean => at === "" || candidate === at || candidate.startsWith(`${at}/`);
  return throughContracts ? contractDirectories(espalier.nodes, directory, espalier.steps).some(under) : under(directory);
}

/** A module's current export values, as the compiled espalier read them. */
async function exported(rulesRoot: string, module: string): Promise<Record<string, unknown>> {
  try {
    return await import(moduleUrl(path.join(rulesRoot, module))) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export async function guard(options: GuardOptions, reporter: Reporter): Promise<number> {
  const repository = await open(options.config, options.cwd);
  const { config, espalier } = repository;
  const rulesRoot = path.join(config.root, config.espalierRoot);
  const shown = (module: string): string => `${config.espalierRoot}/${module}`;

  const already = guardedModules(rulesRoot, espalier.modules.keys());
  if (already.length > 0) {
    fail("already_guarded", `a guard is already in place in ${already.map(shown).join(", ")}; run espalier unguard first`, { modules: already.map(shown) });
  }
  const closing = (Object.keys(CLOSING) as (keyof typeof CLOSING)[]).flatMap((flag) => options[flag].map((target) => ({ flag, target })));
  const opening = (Object.keys(OPENING) as (keyof typeof OPENING)[]).flatMap((flag) => options[flag].map((target) => ({ flag, target })));
  if (closing.length === 0 && opening.length === 0) {
    fail("missing_argument", "guard needs something to close or open: --close, --freeze, --seal, --lock, --open, --edit or --add");
  }

  // What each module's exports become: a value, or null to take a reopening away.
  interface Planned { slot: Slot; settings: Partial<Record<Protection, Setting>>; closed: Set<Protection>; opened: { flag: keyof typeof OPENING; target: string }[] }
  const plan = new Map<string, Planned>();
  const entry = (slot: Slot): Planned => {
    const existing = plan.get(slot.module);
    if (existing !== undefined) return existing;
    const created: Planned = { slot, settings: {}, closed: new Set<Protection>(), opened: [] };
    plan.set(slot.module, created);
    return created;
  };

  const declare = (slot: Slot): void => {
    for (const { module, instanceOf } of slot.declares ?? []) {
      if (!espalier.modules.has(module)) entry({ target: slot.target, module, scope: { kind: "member" }, create: { instanceOf }, declaresOnly: true });
    }
  };

  for (const { flag, target } of closing) {
    const slot = resolveTarget(repository, options.cwd, target);
    declare(slot);
    const planned = entry(slot);
    for (const protection of CLOSING[flag]) {
      planned.settings[protection] = true;
      planned.closed.add(protection);
    }
    // Closing covers everything beneath: a reopening there would leave a hole.
    const below = [...espalier.modules.keys()].filter((module) => module !== slot.module && (
      slot.scope.kind === "directory" ? beneath(espalier, module, slot.scope.at, true)
        : slot.scope.kind === "rule" ? espalier.modules.get(module)?.contract === slot.module
          : false));
    for (const module of below) {
      // Each layer's own statement, the project's last.
      const said: { local: boolean; values: Record<string, unknown> }[] = [];
      for (const { file, local } of espalier.modules.get(module)?.sources ?? []) {
        said.push({ local, values: await exported(path.dirname(file), path.basename(file)) });
      }
      for (const protection of CLOSING[flag]) {
        const last = said.findLast(({ values }) => values[protection] !== undefined);
        if (last?.values[protection] !== false) continue;
        // Layers do not merge locks, so a base's says nothing of the project's.
        if (protection === "locked" && !last.local) continue;
        // Only a directory reopens a seal, and a lock follows directories, not contracts.
        const directoryModule = module === NODE_DESCRIPTION || module.endsWith(`/${NODE_DESCRIPTION}`);
        if (protection === "sealed" && !directoryModule) continue;
        if (protection === "locked" && (slot.scope.kind !== "directory" || !beneath(espalier, module, (slot.scope as { at: string }).at, false))) continue;
        const reopening = entry({ target, module, scope: { kind: "member" } });
        // Strip a local reopening (`null`); close over a base's (`true`),
        // which taking the project's own away would leave standing too.
        const inherited = said.findLast(({ local, values }) => !local && values[protection] !== undefined)?.values[protection];
        if (reopening.settings[protection] === undefined) reopening.settings[protection] = last.local && (protection === "locked" || inherited !== false) ? null : true;
      }
    }
  }

  for (const { flag, target } of opening) {
    const slot = resolveTarget(repository, options.cwd, target);
    declare(slot);
    if (flag !== "edit" && slot.scope.kind !== "directory") {
      fail("guard_invalid_target", `${target}: --${flag} opens a directory for new files, and this is not one; a single file is opened with --edit`, { target });
    }
    if (flag === "edit" && slot.scope.kind === "member" && slot.file === undefined && !quoteMask(path.basename(target)).includes("[")) {
      fail("guard_invalid_target", `${target} does not exist; to let the work create it, open its directory with --add or --open`, { target });
    }
    const planned = entry(slot);
    planned.opened.push({ flag, target });
    for (const protection of OPENING[flag]) {
      if (planned.closed.has(protection)) {
        fail("guard_conflict", `${target} is both closed and opened for ${protection}; name it once`, { target, export: protection });
      }
      planned.settings[protection] = false;
    }
  }

  // Plan every write before making one.
  const writes: { module: string; contents: string; created: boolean }[] = [];
  for (const [module, { slot, settings }] of [...plan].sort(([a], [b]) => a.localeCompare(b))) {
    const absolute = path.join(rulesRoot, module);
    if (existsSync(absolute)) {
      const source = readFileSync(absolute, "utf8");
      const guarded = markExports(source, settings, shown(module));
      if (guarded !== source) writes.push({ module, contents: guarded, created: false });
      continue;
    }
    const values = (Object.entries(settings) as [Protection, Setting][]).filter(([, value]) => value !== null);
    if (values.length === 0 && slot.declaresOnly !== true) continue;
    const instanceOf = slot.create?.instanceOf ?? null;
    writes.push({
      module, created: true,
      contents: createdModule([
        ...(instanceOf === null ? [] : [`export const instanceOf = ${JSON.stringify(instanceOf)};`]),
        ...values.map(([name, value]) => `export const ${name} = ${value};`),
      ]),
    });
  }

  if (options.dryRun) {
    for (const write of writes) reporter.record({ kind: "written", path: shown(write.module) });
    return 0;
  }

  const originals = new Map<string, string | null>();
  const createdDirectories: string[] = [];
  const takeBack = (): void => {
    for (const [module, contents] of originals) {
      const absolute = path.join(rulesRoot, module);
      if (contents === null) rmSync(absolute, { force: true });
      else writeFileSync(absolute, contents, "utf8");
    }
    for (const directory of createdDirectories.reverse()) rmSync(directory, { recursive: true, force: true });
  };
  try {
    for (const write of writes) {
      const absolute = path.join(rulesRoot, write.module);
      originals.set(write.module, write.created ? null : readFileSync(absolute, "utf8"));
      let missing = path.dirname(absolute);
      const toCreate: string[] = [];
      while (!existsSync(missing)) { toCreate.unshift(missing); missing = path.dirname(missing); }
      createdDirectories.push(...toCreate);
      mkdirSync(path.dirname(absolute), { recursive: true });
      writeFileSync(absolute, write.contents, "utf8");
    }
    // The guarded espalier must compile, or the guard is taken back.
    reimportModules();
    await open(options.config, options.cwd);
  } catch (cause) {
    takeBack();
    reimportModules();
    if (cause instanceof OperationalError) {
      const { module, export: closed, by } = cause.detail as { module?: string; export?: Protection; by?: string };
      const opened = cause.code !== "layer_weakens_base" || closed === undefined ? undefined
        : plan.get(module!)?.opened.find(({ flag }) => OPENING[flag].includes(closed));
      if (opened !== undefined) {
        fail("guard_invalid_target", `${opened.target}: --${opened.flag} cannot open it, so nothing was written: ${by} ${closed === "frozen" ? "freezes" : "seals"} it in a base this project extends, and the base decides what it closes; leave the target closed, or reopen it in the base`, { target: opened.target, export: closed, by });
      }
      fail("guard_invalid", `the guard would leave an espalier that does not compile, so nothing was written: ${cause.message}`, { cause: cause.code });
    }
    throw cause;
  }
  for (const write of writes) reporter.record({ kind: "written", path: shown(write.module) });
  if (!options.build) return 0;
  return await build({ cwd: options.cwd, config: options.config, check: false, force: false }, reporter);
}
