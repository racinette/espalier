// `espalier guard`: close parts of a repository for one piece of work, and
// open what the work needs. docs/cli/guard/README.MD, docs/APPROVAL.MD
// "Guarding a piece of work".
//
// A guard is an ordinary change to the espalier: `needsApproval` exports, and
// the declarations an opening needs. Every change is
// marked (src/guardMarks.ts) so `unguard` takes the whole guard back in one
// pass. Everything is planned and checked before the first write, and the
// written espalier is compiled before the guard is reported done; a guard
// that would not compile is taken back.

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { build } from "./build.js";
import {
  boundCaptures,
  declaration,
  moduleUrl,
  NODE_DESCRIPTION,
  reimportModules,
  type Espalier,
  type StructuralRule,
  type TrieNode,
} from "./compile.js";
import { fail, OperationalError } from "./errors.js";
import { createdModule, guardedModules, markExports } from "./guardMarks.js";
import { groupsHolding, isDirectoryOwnership, isOwnership, leadsOn, resolve, resolveDirectory } from "./match.js";
import type { Reporter } from "./output.js";
import { APPROVAL_KEYS, approvalSource, describesDirectory, directoryModule, directoryOf as parent, isWildcard, settingOf, statements, type Approval, type ApprovalKey, type ApprovalStatement } from "./approval.js";
import { quoteMask, quoteName, unquote } from "./pattern.js";
import { open, type Repository } from "./repository.js";

export interface GuardOptions {
  cwd: string;
  config: string | undefined;
  /** Its rules and its files need approval. */
  close: string[];
  /** Its rules need approval. */
  closeRules: string[];
  /** Inside what is closed: its files change freely, its rules do not. */
  open: string[];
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
}

/** What each flag writes. */
const CLOSED: Record<"close" | "close-rules", ApprovalStatement> = { close: { rules: true, files: true }, "close-rules": { rules: true } };
const OPENED: Approval = { rules: true, files: false };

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
      // ones on the way need nothing. docs/APPROVAL.MD "Beneath a recursive directory".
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
    return {
      target, module,
    };
  }
  const asDirectory = !wantsDirectory || rulesDirectory(relative) ? relative : spell(relative);
  if (wantsDirectory && rulesDirectory(asDirectory)) {
    const module = asDirectory === "" ? NODE_DESCRIPTION : `${asDirectory}/${NODE_DESCRIPTION}`;
    const source = espalier.nodes.get(asDirectory)?.source;
    if (source !== undefined && source !== NODE_DESCRIPTION) unknown(`its directory guidance is ${source}; run espalier migrate first`);
    return {
      target, module,
      ...(espalier.modules.has(module) ? {} : { create: { instanceOf: null } }),
    };
  }

  // Beneath a recursive directory a guard speaks through a directory module
  // at the directory's own path, which declares nothing: a step, or a
  // directory inside a declared instance. A file is guarded where a declared
  // instance can restate it. docs/APPROVAL.MD "Beneath a recursive directory".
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
        target, module,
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
      target, module,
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
        target, module: `${spell(parent(relative))}${parent(relative) === "" ? "" : "/"}${name}.mjs`,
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
      target, module: `${spell(relative, true)}.mjs`,
      // A pattern's file is declared as its instance; a fixed name the
      // directory's contract carries is taken over at the same name.
      create: { instanceOf: owner.rule.segments?.at(-1)?.name === leaf(relative) ? null : `${authored}.mjs` },
      declares,
    };
  }
  return unknown("the espalier admits no such file, directory, group or pattern");
}

export async function guard(options: GuardOptions, reporter: Reporter): Promise<number> {
  const repository = await open(options.config, options.cwd);
  const { config, espalier } = repository;
  const rulesRoot = path.join(config.root, config.espalierRoot);
  /** The slot of a target whose files a flag closes or opens, which is one thing: a pattern says nothing of files. */
  const thing = (flag: string, target: string): Slot => {
    const slot = resolveTarget(repository, options.cwd, target);
    // A declared group is one thing, whatever placeholders its name keeps.
    const group = (slot.create?.instanceOf ?? espalier.modules.get(slot.module)?.contract) != null && !describesDirectory(slot.module);
    const at = group ? parent(slot.module) : slot.module;
    if (isWildcard(at)) {
      const within = at.split("/").slice(0, at.split("/").findIndex(isWildcard)).join("/");
      fail("guard_invalid_target", `${target}: --${flag} takes a file, a directory or a declared group, and this is a pattern, which stands for every file or directory it matches; name the directory that holds it, --${flag} ${within === "" ? "." : `${within}/`}, or one member${flag === "close" ? ". --close-rules closes the rule alone" : ""}`, { target });
    }
    return slot;
  };
  const shown = (module: string): string => `${config.espalierRoot}/${module}`;

  const already = guardedModules(rulesRoot, espalier.modules.keys());
  if (already.length > 0) {
    fail("already_guarded", `a guard is already in place in ${already.map(shown).join(", ")}; run espalier unguard first`, { modules: already.map(shown) });
  }
  const closing = ([["close", options.close], ["close-rules", options.closeRules]] as const).flatMap(([flag, targets]) => targets.map((target) => ({ flag, target })));
  if (closing.length === 0 && options.open.length === 0) {
    fail("missing_argument", "guard needs something to close or open: --close, --close-rules or --open");
  }

  // What each module's `needsApproval` gains, and what is taken from it.
  interface Planned { slot: Slot; says: ApprovalStatement; drops: Set<ApprovalKey>; closed: boolean }
  const plan = new Map<string, Planned>();
  const entry = (slot: Slot): Planned => {
    const existing = plan.get(slot.module);
    if (existing !== undefined) return existing;
    const created: Planned = { slot, says: {}, drops: new Set(), closed: false };
    plan.set(slot.module, created);
    return created;
  };

  /** Whether a module is about something in what another closes: beneath a directory, or a file of a declared group. */
  const beneath = (closed: string, module: string): boolean => {
    if (describesDirectory(closed)) return closed === NODE_DESCRIPTION || module.startsWith(`${parent(closed)}/`);
    const file = module.split("/").map(unquote).join("/").slice(0, -".mjs".length);
    const owner = resolve(espalier, file);
    return !describesDirectory(module) && isOwnership(owner) && owner.rule.modulePath === module && groupsHolding(file, owner).includes(closed);
  };

  const declare = (slot: Slot): void => {
    for (const { module, instanceOf } of slot.declares ?? []) {
      if (!espalier.modules.has(module)) entry({ target: slot.target, module, create: { instanceOf }, declaresOnly: true });
    }
  };

  for (const { flag, target } of closing) {
    const slot = flag === "close" ? thing(flag, target) : resolveTarget(repository, options.cwd, target);
    declare(slot);
    const planned = entry(slot);
    planned.closed = true;
    const setting = CLOSED[flag];
    const keys = APPROVAL_KEYS.filter((key) => setting[key] === true);
    if (!keys.every((key) => settingOf(espalier, slot.module, key).needed)) planned.says = { ...planned.says, ...setting };
    // Closing covers everything beneath: a `false` there would leave a hole.
    for (const [module, stated] of statements(espalier)) {
      if (module === slot.module || !beneath(slot.module, module)) continue;
      for (const key of keys) if (stated[key] === false) entry({ target, module }).drops.add(key);
    }
  }

  for (const target of options.open) {
    const slot = thing("open", target);
    declare(slot);
    const planned = entry(slot);
    if (planned.closed) fail("guard_conflict", `${target} is both closed and opened; name it once`, { target, export: "needsApproval" });
    planned.says = OPENED;
  }

  // Plan every write before making one.
  const writes: { module: string; contents: string; created: boolean }[] = [];
  for (const [module, { slot, says, drops }] of [...plan].sort(([a], [b]) => a.localeCompare(b))) {
    const stated = Object.entries({ ...statements(espalier).get(module) }).filter(([key]) => !drops.has(key as ApprovalKey));
    const setting: ApprovalStatement = { ...Object.fromEntries(stated), ...says };
    const empty = Object.keys(setting).length === 0;
    const absolute = path.join(rulesRoot, module);
    if (existsSync(absolute)) {
      const source = readFileSync(absolute, "utf8");
      const guarded = markExports(source, Object.keys(says).length === 0 && drops.size === 0 ? {} : { needsApproval: empty ? null : setting }, shown(module));
      if (guarded !== source) writes.push({ module, contents: guarded, created: false });
      continue;
    }
    if (empty && slot.declaresOnly !== true) continue;
    const instanceOf = slot.create?.instanceOf ?? null;
    writes.push({
      module, created: true,
      contents: createdModule([
        ...(instanceOf === null ? [] : [`export const instanceOf = ${JSON.stringify(instanceOf)};`]),
        ...(empty ? [] : [`export const needsApproval = ${approvalSource(setting)};`]),
      ]),
    });
  }

  if (writes.length === 0) reporter.warning("The espalier already closes and opens this; nothing was changed.");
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
      fail("guard_invalid", `the guard would leave an espalier that does not compile, so nothing was written: ${cause.message}`, { cause: cause.code });
    }
    throw cause;
  }
  for (const write of writes) reporter.record({ kind: "written", path: shown(write.module) });
  if (!options.build) return 0;
  return await build({ cwd: options.cwd, config: options.config, check: false, force: false }, reporter);
}
