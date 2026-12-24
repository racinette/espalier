// The part of `espalier migrate` that needs the compiler: `locked`, `frozen`
// and `sealed` become `protection`, and a name that was a rule of its own
// beside a pattern says so. docs/cli/migrate/README.MD.
//
// Which names those are, and which lock or freeze covers a module, is a
// question about the whole espalier, so it is compiled as it was written
// (src/upgrade.ts) and never guessed from names. It is compiled from a copy
// holding the changes planned so far, so a dry run asks the same questions as
// a real one and nothing is written before every check has passed.

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse, tokenizer } from "acorn";
import { declaration, listEntries, NODE_DESCRIPTION, reimportModules, sourceCode, type Espalier } from "./compile.js";
import { loadConfig, type Config } from "./config.js";
import { fail, OperationalError } from "./errors.js";
import { guardedModules, topLevelNames } from "./guardMarks.js";
import { compileIgnore } from "./ignore.js";
import { packagesAbove } from "./locks.js";
import { quoteMask } from "./pattern.js";
import type { Refusal } from "./layers.js";
import { directoryModule, directorySpeakers, settle, type Protection } from "./protection.js";
import { compileConfig } from "./repository.js";
import type { Translation } from "./upgrade.js";

/** One planned write, as `migrate.ts` plans it. */
export interface Change {
  path: string;
  contents: string;
  remove?: string;
  drop?: boolean;
}

export interface ProtectionPlan {
  /** The project and the espalier in it. */
  root: string;
  espalierRoot: string;
  skip: string[];
  configPath: string;
  /** The configuration as this run rewrites it. */
  configText: string;
  /** Changes planned already, extended here. */
  changes: Change[];
  /** Says one thing about this project. */
  warn(message: string): void;
  /** Whether nothing will be written, so a base may be read as if it were upgraded. */
  dryRun: boolean;
  /** Whether `build` has written a rules map here, so what the upgrade changed was said before. */
  mapped: boolean;
  /** Whether something beside its modules shows that it was written before `protection`. */
  predates: boolean;
  /** Whether rule-tree entries wait for a review, so none is imported. */
  unreviewed: boolean;
}

type Key = "locked" | "frozen" | "sealed";
interface Node { type: string; start: number; end: number; [key: string]: unknown }

/**
 * What a run has to say, held until all of it is known: what was done, then
 * what is stricter or looser than it was, then what a person has to do or
 * decide. The same thing about many modules is said once.
 */
class Findings {
  private readonly parts: [string[], string[], string[]] = [[], [], []];
  private readonly modules = new Map<string, string[]>();

  constructor(private readonly at: string) {}

  done(message: string): void { this.parts[0].push(message); }
  changed(message: string): void { this.parts[1].push(message); }
  todo(message: string): void { this.parts[2].push(message); }
  on(module: string, message: string): void { this.modules.set(message, [...(this.modules.get(message) ?? []), module]); }

  say(warn: (message: string) => void): void {
    const [done, changed, todo] = this.parts.map((messages) => messages.map((message) => `${this.at}: ${message}`)) as [string[], string[], string[]];
    for (const [message, modules] of this.modules) {
      const into = /^(?:stricter|looser):/.test(message) ? changed : todo;
      if (modules.length < 4) into.push(...modules.map((module) => `${this.at}/${module}: ${message}`));
      else into.push(`${this.at}: ${message}${listed(modules)}`);
    }
    for (const message of [...done, ...changed, ...todo]) warn(message);
  }
}

const listed = (items: readonly string[]): string => items.map((item) => `\n  ${item}`).join("");

/** Some of many names, where which ones matters less than how many. */
const some = (names: readonly string[]): string => names.length > 5 ? `${names.slice(0, 4).join(", ")} and ${names.length - 4} more` : names.join(", ");

type Quote = "'" | '"';

/** The quote most strings of some modules are written in. */
export function quoteOf(sources: Iterable<string>, otherwise: Quote = '"'): Quote {
  let single = 0;
  let double = 0;
  for (const source of sources) {
    try {
      for (const token of tokenizer(source, { ecmaVersion: "latest", sourceType: "module" })) {
        if (token.type.label !== "string") continue;
        if (source[token.start] === "'") single += 1;
        else double += 1;
      }
    } catch { /* a module that does not parse is reported where it is read */ }
  }
  return single === double ? otherwise : single > double ? "'" : '"';
}

const directoryOf = (at: string): string => at.includes("/") ? at.slice(0, at.lastIndexOf("/")) : "";

/**
 * Whether the compiler could find anything here to rewrite: an old export, or
 * a name beside a pattern. Most runs have neither, and import nothing.
 */
function worthCompiling(sources: ReadonlyMap<string, string>): boolean {
  const patterns = new Set<string>();
  const names = new Set<string>();
  for (const [module, source] of sources) {
    if (/\b(?:locked|frozen|sealed)\b|\bexport\s*\*/.test(sourceCode(source)) || readsLocked(source)) return true;
    const parts = declaration(module).split("/");
    if (parts.some((part) => quoteMask(part).includes("[..."))) continue;
    for (const [index, part] of parts.entries()) {
      const directory = index < parts.length - 1 || part === "ESPALIER";
      if (part === "ESPALIER") continue;
      (quoteMask(part).includes("[") ? patterns : names).add(`${directory ? "directory" : "file"} ${parts.slice(0, index).join("/")}`);
    }
  }
  // A step beneath a recursive directory stands beside no pattern of its own.
  return [...patterns].some((beside) => names.has(beside)) || (names.size > 0 && [...sources.keys()].some((module) => /\[[^\]]*\](?:\+|\()/.test(quoteMask(module))));
}

/** The project's configuration as planned; null when it cannot be read, which the compile reports. */
function loadable({ configPath, root, configText }: ProtectionPlan): Config | null {
  try {
    return loadConfig(configPath, root, { ignoreRemoved: true, text: configText });
  } catch (cause) {
    if (!(cause instanceof OperationalError)) throw cause;
    return null;
  }
}

/**
 * A copy of the project whose espalier holds the planned changes, and
 * everything else is linked: the repository around it too, since a rule
 * module may import from there.
 */
function copyOf(root: string, espalierRoot: string, changes: readonly Change[]): { root: string; dispose(): void } {
  const holder = mkdtempSync(path.join(os.tmpdir(), "espalier-migrate-"));
  let top = root;
  while (!existsSync(path.join(top, ".git")) && path.dirname(top) !== top) top = path.dirname(top);
  if (!existsSync(path.join(top, ".git"))) top = root;
  // Packages installed above it, each where resolution reaches it in order.
  const packages = path.dirname(top) === top ? [] : packagesAbove(path.dirname(top));
  const base = path.join(holder, ...packages.map(() => "above"), "repository");
  mkdirSync(base, { recursive: true });
  let at = "";
  for (const part of path.relative(top, path.join(root, espalierRoot)).split(path.sep)) {
    for (const entry of readdirSync(path.join(top, at))) {
      if (entry !== part) symlinkSync(path.join(top, at, entry), path.join(base, at, entry));
    }
    at = path.join(at, part);
    mkdirSync(path.join(base, at));
    if (!existsSync(path.join(top, at))) break;
  }
  const copy = path.join(base, path.relative(top, root));
  mkdirSync(path.join(copy, espalierRoot), { recursive: true });
  const rules = path.join(root, espalierRoot);
  if (existsSync(rules)) cpSync(rules, path.join(copy, espalierRoot), { recursive: true });
  packages.forEach((folder, index) => {
    symlinkSync(folder, path.join(base, ...Array<string>(index + 1).fill(".."), "node_modules"), "dir");
  });
  const within = (absolute: string): string => path.join(copy, path.relative(root, absolute));
  for (const change of changes) {
    if (change.remove !== undefined) rmSync(within(change.remove), { force: true });
    if (change.drop === true) continue;
    mkdirSync(path.dirname(within(change.path)), { recursive: true });
    writeFileSync(within(change.path), change.contents);
  }
  return { root: copy, dispose: () => rmSync(holder, { recursive: true, force: true }) };
}

/** Plans the rewrite of every module that predates `protection`. */
export async function planProtection(plan: ProtectionPlan): Promise<void> {
  const findings = new Findings(plan.espalierRoot);
  await planWith(plan, findings);
  findings.say(plan.warn);
}

async function planWith(plan: ProtectionPlan, findings: Findings): Promise<void> {
  const { root, espalierRoot, changes } = plan;
  const report = (module: string, message: string): void => findings.on(module, message);
  const directory = path.join(root, espalierRoot);
  const skip = compileIgnore(plan.skip, "skip");
  const sources = new Map<string, string>();
  for (const entry of existsSync(directory) ? listEntries(directory, skip) : []) {
    if (entry.endsWith(".mjs")) sources.set(entry, readFileSync(path.join(directory, entry), "utf8"));
  }
  for (const change of changes) {
    const module = (absolute: string): string => path.relative(directory, absolute).split(path.sep).join("/");
    if (change.remove !== undefined) sources.delete(module(change.remove));
    if (change.drop !== true) sources.set(module(change.path), change.contents);
  }
  const extended = loadable(plan)?.extends ?? null;
  if (extended === null && !worthCompiling(sources)) return;
  if (plan.unreviewed) {
    findings.todo(`\`locked\`, \`frozen\` and \`sealed\` became \`protection\`, and names beside a pattern now follow it; reading them imports every module, so review the entries above, then run espalier migrate again`);
    return;
  }

  const shown = ({ configPath }: { configPath: string }): string => path.relative(process.cwd(), configPath).split(path.sep).join("/");
  const copy = copyOf(root, espalierRoot, changes);
  const rules = path.join(copy.root, espalierRoot);
  try {
    const guarded = guardedModules(rules, sources.keys());
    if (guarded.length > 0) {
      fail("already_guarded", `a guard is in place in ${guarded.map((module) => `${espalierRoot}/${module}`).join(", ")}, and unguard would bring the old exports back; run espalier unguard --no-build first`, { modules: guarded });
    }
    let config: Config;
    let espalier: Espalier;
    try {
      const read = loadConfig(plan.configPath, root, { ignoreRemoved: true, text: plan.configText });
      config = {
        ...read, root: copy.root,
        layers: read.layers.map((layer) => layer.local ? { ...layer, root: copy.root, rulesDir: rules } : layer),
      };
      espalier = await compileConfig(config, { predatesDeclaringModules: true, locksLimitNothing: true, upgrading: { unmarked: "old" } });
    } catch (cause) {
      if (!(cause instanceof OperationalError)) throw cause;
      // Which names are exceptions cannot be told, and the next run may no
      // longer see that it should ask, so nothing at all is written.
      fail("espalier_unreadable", `${espalierRoot} could not be read, so nothing was written: ${cause.message}. Fix that, then run espalier migrate again`, { cause: cause.code });
    }

    const upgrade = espalier.upgrade!;
    const local = espalier.layers.length - 1;
    const outdated = config.layers.filter((_, index) => index < local && upgrade.replacedIn(index).length > 0);
    if (outdated.length > 0 && plan.dryRun) {
      findings.done(`this preview reads ${outdated.map(shown).join(", then ")} as espalier migrate would leave ${outdated.length === 1 ? "it" : "them"}; upgrade ${outdated.length === 1 ? "it" : "them, in that order,"} before this espalier`);
    } else if (outdated.length > 0) {
      const names = outdated.map(shown).join(", then ");
      fail("base_not_migrated", `this espalier extends ${names}, written before \`protection\`, and what a project may say depends on its bases; upgrade ${outdated.length === 1 ? "it" : "them, in that order,"} first: install a version written for this release, or run espalier migrate --config <path> where it is developed. Then run espalier migrate here again. \`espalier migrate --dry-run\` shows now what it would do here`, {
        bases: outdated.map((layer) => layer.configPath),
      });
    }

    const beneath = espalier.layers.slice(0, local);
    const declaredIn = (module: string): number => beneath.findIndex((layer) => layer.modules.has(module)
      || (module.endsWith(`/${NODE_DESCRIPTION}`) && layer.directories.has(directoryOf(module))));
    for (const [index, layer] of config.layers.slice(0, local).entries()) {
      const silent = upgrade.written(index) === "unmarked" ? upgrade.exceptions.filter(({ module }) => declaredIn(module) === index).map(({ module }) => module) : [];
      if (silent.length > 0) {
        findings.todo(`${silent.join(", ")} in ${shown(layer)} follow the pattern beside them and do not say so. If that base was written before \`protection\` they were rules of their own, so run espalier migrate there first`);
      }
    }

    const wanted = new Map<string, Rewrite>();
    const rewriteOf = (module: string): Rewrite => {
      const found = wanted.get(module) ?? { exception: false };
      wanted.set(module, found);
      return found;
    };
    for (const translation of upgrade.translations) {
      if (translation.layer !== local) continue;
      rewriteOf(translation.module).translation = translation;
      for (const message of explain(translation, espalier)) report(translation.module, message);
    }

    // Silent names were rules of their own where the espalier is known to be
    // old. Nothing records when a module was written, so where that is not
    // known each one is listed and none is written: a wrong exception would
    // release a member from its rule.
    const written = upgrade.written(local);
    const old = written === "old" || (written === "unmarked" && plan.predates);
    const mixed = written === "mixed" || (written === "current" && plan.predates);
    // A project may add to what a base declares, so its names there are members plainly.
    const following = upgrade.members.filter(({ overBase }) => !overBase)
      .map(({ module }) => module.endsWith(`/${NODE_DESCRIPTION}`) ? `${directoryOf(module)}/` : declaration(module));
    const excepted = new Map<string, string[]>();
    for (const { module, contract, overBase } of upgrade.exceptions) {
      const describes = module.endsWith(`/${NODE_DESCRIPTION}`);
      const pattern = describes ? `${contract}/` : declaration(contract);
      const name = describes ? `${directoryOf(module)}/` : declaration(module);
      // How a member says so, where its contract is the pattern beside it.
      const beside = describes ? directoryOf(module) : module;
      const sibling = directoryOf(contract) !== directoryOf(beside) ? null
        : `${describes ? "../" : ""}${contract.slice(contract.lastIndexOf("/") + 1)}`;
      if (overBase) {
        // Both are a base's: its own module says which it is.
        if (declaredIn(module) === -1 && (old || mixed || written === "unmarked")) report(module, `${name} had a rule of its own in place of ${pattern}, which a base declares. A base's rule is not replaced now, so ${name} follows both; check that it can, or change the base`);
      } else if (mixed || (written === "unmarked" && !old)) {
        report(module, `check: ${name} follows ${pattern} and does not say so, and ${mixed ? "this espalier is partly upgraded" : "nothing shows whether it was written before names followed the pattern beside them"}. If it is a rule of its own, export instanceOf = null there; ${sibling === null ? "a member needs nothing" : `if it is a member, instanceOf = ${JSON.stringify(sibling)} says so`}`);
      } else if (!old) {
        following.push(name);
      } else {
        rewriteOf(module).exception = true;
        excepted.set(pattern, [...(excepted.get(pattern) ?? []), module]);
      }
    }
    if (excepted.size > 0) {
      findings.done(`a name beside a pattern was a rule of its own before \`protection\`, and says so now with instanceOf = null. Remove the line from one that should follow its pattern:${listed([...excepted].map(([pattern, modules]) => `beside ${pattern}: ${modules.join(", ")}`))}`);
    }
    if (following.length > 0) {
      findings.todo(`${some(following)} ${following.length === 1 ? "follows the pattern beside it and does not say so" : "follow the pattern beside them and do not say so"}, which is right for a member written since \`protection\`. One that was a rule of its own before it needs instanceOf = null`);
    }
    const dead = compareLocks(espalier, plan, findings, (index) => shown(config.layers[index]!));
    reviewLocked(sources, espalier, beneath, findings);
    let left = false;
    const project = quoteOf(sources.values());
    for (const [module, rewrite] of [...wanted].sort(([a], [b]) => a < b ? -1 : 1)) {
      const source = sources.get(module) ?? "";
      const { text, problems, unfinished } = rewriteModule(source, rewrite, quoteOf([source], project));
      left ||= unfinished;
      for (const problem of problems) report(module, problem);
      if (text === source && sources.has(module)) continue;
      const absolute = path.join(directory, module);
      const planned = changes.find((change) => change.path === absolute && change.drop !== true);
      if (planned !== undefined) planned.contents = text;
      else changes.push({ path: absolute, contents: text });
      mkdirSync(path.dirname(path.join(rules, module)), { recursive: true });
      writeFileSync(path.join(rules, module), text);
    }
    if (extended === null && wanted.size === 0) return;
    // An export left to a person, and a base this preview reads as upgraded,
    // still hold the old exports.
    const refused: Refusal[] = [];
    try {
      reimportModules();
      await compileConfig(config, { survey: { refused }, ...(left || outdated.length > 0 ? { upgrading: { unmarked: "current" } } : {}) });
    } catch (cause) {
      if (!(cause instanceof OperationalError)) throw cause;
      if (!left) findings.todo(`the espalier does not compile yet: ${cause.message}`);
    }
    const locks = new Map<string, string[]>();
    for (const { module, message, lock } of refused) {
      if (lock === undefined) { findings.todo(`lint and build refuse this espalier: ${message}`); continue; }
      const key = `${lock.by} in ${lock.layer}`;
      locks.set(key, [...(locks.get(key) ?? []), module]);
    }
    for (const [lock, modules] of locks) {
      const opened = dead.filter((at) => at === "" || modules.some((module) => module.startsWith(`${at}/`))).map((at) => directoryModule(at));
      findings.todo(`lint and build refuse these, which are rules of their own where ${lock} locks. ${opened.length === 0 ? "They belong in that base, or the base opens the place" : `That base opens the place with protection = "open" in its own ${some(opened)}`}; until then, remove them or extend a base that does not lock it:${listed(modules)}`);
    }
  } finally {
    copy.dispose();
    reimportModules();
  }
}

/**
 * Says where a lock covers something else than it did, which no one module
 * shows: a base's lock no longer speaks for what the project writes, each
 * layer's lock holds whatever a layer beneath opened, and a member answers to
 * its pattern before the directory it stands in. Returns the directories a
 * base opened to no effect.
 */
function compareLocks(espalier: Espalier, plan: ProtectionPlan, findings: Findings, shown: (layer: number) => string): string[] {
  const { layers, modules } = espalier;
  const upgrade = espalier.upgrade!;
  const local = layers.length - 1;
  const speakersOf = (module: string): readonly string[] => modules.get(module)?.speakers ?? directorySpeakers(espalier, directoryOf(module));
  const own = (module: string, layer = local) => settle([layers[layer]!], speakersOf(module));
  const was = (module: string) => upgrade.wasLocked(layers, module);
  const directories = [...new Set(["", ...layers.flatMap((layer) => [...layer.directories])])].sort();
  const topmost = (places: readonly string[]): string[] => places.filter((at) => !places.some((above) => above !== at && (above === "" || at.startsWith(`${above}/`))));
  /** The directories of `modules` that `holds` for as a whole, and the modules in none. */
  const places = (found: readonly string[], holds: (module: string) => boolean): string[] => {
    const whole = topmost(directories.filter((at) => at !== "" && layers[local]!.directories.has(at) && holds(directoryModule(at))));
    const within = (module: string): string | undefined => whole.find((at) => module.startsWith(`${at}/`));
    return [...new Set(found.map((module) => { const at = within(module); return at === undefined ? module : `${at}/`; }))].sort();
  };
  /** Whether a statement is the module's own or stands on the path above it, where the old order looked too. */
  const onPath = (module: string, by: string): boolean => by === module || (by.endsWith(NODE_DESCRIPTION) && (by === NODE_DESCRIPTION || module.startsWith(`${directoryOf(by)}/`)));

  // Members, by the pattern whose setting reaches them now.
  const reached = (locked: boolean) => (module: string): boolean => {
    const now = own(module);
    const before = was(module);
    if (now.by === null || onPath(module, now.by) || (now.protection !== "open") !== locked) return false;
    return locked ? !before.locked : before.locked && before.layer === local;
  };
  const translated = new Set(upgrade.translations.filter(({ layer, effects }) => layer === local && effects.length > 0).map(({ module }) => module));
  for (const locked of [true, false]) {
    const byPattern = new Map<string, string[]>();
    for (const module of [...layers[local]!.modules].sort()) {
      if (translated.has(module) || !reached(locked)(module)) continue;
      const { by } = own(module);
      byPattern.set(by!, [...(byPattern.get(by!) ?? []), module]);
    }
    for (const [by, found] of byPattern) {
      const names = some(places(found, (module) => reached(locked)(module) && own(module).by === by));
      findings.changed(locked
        ? `stricter: ${names} ${found.length === 1 ? "was" : "were"} free to change and now ${found.length === 1 ? "asks" : "ask"} approval, since a member answers to its pattern first and ${by} says "${own(found[0]!).protection}". To leave one open, say protection = "open" in its own module`
        : `looser: ${names} asked approval and no longer ${found.length === 1 ? "does" : "do"}, since a member answers to its pattern first and ${by} says "open". To lock one, say protection = "locked" in its own module`);
    }
  }
  if (local === 0) return [];

  // What a base opened, and a layer above it locks.
  const dead: string[] = [];
  const closed = new Map<string, { opened: string[]; layer: number; by: number }>();
  for (const module of [...modules.keys()].sort()) {
    const before = was(module);
    if (before.by !== module || before.locked || before.layer === local) continue;
    for (let by = local; by > before.layer; by -= 1) {
      if (own(module, by).protection === "open") continue;
      const key = `${before.layer} ${by}`;
      const found = closed.get(key) ?? { opened: [], layer: before.layer, by };
      closed.set(key, found);
      found.opened.push(module);
      if (by < local && module.endsWith(NODE_DESCRIPTION)) dead.push(directoryOf(module));
      break;
    }
  }
  for (const { opened, layer, by } of plan.mapped ? [] : closed.values()) {
    const names = opened.join(", ");
    findings.todo(by === local
      ? `${names} in ${shown(layer)} ${opened.length === 1 ? "opens a place" : "open places"} that a lock here covers now, since each layer's setting holds by itself. To keep ${opened.length === 1 ? "it" : "them"} open here and for projects that extend this, say protection = "open" in the same ${opened.length === 1 ? "module" : "modules"} here`
      : `${names} in ${shown(layer)} no longer ${opened.length === 1 ? "opens a place" : "open places"} for this project, since ${shown(by)} locks above ${opened.length === 1 ? "it" : "them"} and each layer's setting holds by itself. To open ${opened.length === 1 ? "it" : "them"}, ${shown(by)} says protection = "open" in the same ${opened.length === 1 ? "module" : "modules"}`);
  }

  // What only a base's lock covered here.
  const covered = (module: string): boolean => { const before = was(module); return before.locked && before.layer < local && own(module).protection === "open"; };
  if (plan.mapped) return dead;
  const lost = topmost(directories.filter((at) => covered(directoryModule(at))));
  const alone = [...layers[local]!.modules].filter((module) => covered(module) && !lost.some((at) => at === "" || module.startsWith(`${at}/`))).sort();
  if (lost.length === 0 && alone.length === 0) return dead;
  const why = "a base's lock asked approval for what this project adds and for its notes on the base's rules, and now speaks for the base alone";
  if (lost[0] === "") {
    // A place a base locks now cannot be opened here, whatever opened it before.
    const free = (at: string): boolean => settle(layers.slice(0, local), speakersOf(directoryModule(at))).protection === "open";
    const open = topmost(directories.filter((at) => at !== "" && !was(directoryModule(at)).locked && own(directoryModule(at)).by === null && free(at)));
    findings.todo(`${why}. To keep asking for approval, add this to ${plan.espalierRoot}/${NODE_DESCRIPTION}:\n  export const protection = "locked";${open.length === 0 ? "" : `\nThat covers ${some(open.map((at) => `${at}/`))} too, which stood open. Adding members there is free either way; to keep changing the rules and notes that are there free as well, say protection = "open" in ${open.map((at) => `${plan.espalierRoot}/${directoryModule(at)}`).join(", ")}`}`);
  } else {
    findings.todo(`${why}. To keep asking for approval, add protection = "locked" to:${listed([...lost.map(directoryModule), ...alone].map((module) => `${plan.espalierRoot}/${module}`))}`);
  }
  return dead;
}

/**
 * Names the modules whose computed guidance reads `locked` from its context:
 * those that read it while they were compiled, however it is spelled, and
 * those whose source reads a property of that name on a path not taken.
 */
function reviewLocked(sources: ReadonlyMap<string, string>, { upgrade }: Espalier, beneath: readonly { modules: ReadonlySet<string> }[], findings: Findings): void {
  const reading = [...sources].filter(([module, source]) => readsLocked(source)
    || (upgrade!.lockedReads.has(module) && !beneath.some((layer) => layer.modules.has(module)))).map(([module]) => module).sort();
  if (reading.length > 0) {
    findings.todo(`computed guidance here reads \`locked\`, which its context no longer has, and lint and build stop when it does. Read \`protection\` instead, which is "open", "locked" or "frozen"; \`protection !== "open"\` is what \`locked\` was:${listed(reading)}`);
  }
}

/** Whether a module computes its prose and reads a property named `locked` outside its `lint`. */
function readsLocked(source: string): boolean {
  let program: { body: Node[] };
  try { program = parse(source, { ecmaVersion: "latest", sourceType: "module" }) as unknown as { body: Node[] }; } catch { return false; }
  const keyed = (node: Node, key: string): boolean => {
    const name = node[key] as Node;
    return name.type === "Literal" ? name["value"] === "locked" : node["computed"] !== true && name.type === "Identifier" && name["name"] === "locked";
  };
  let computes = false;
  let reads = false;
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (value === null || typeof value !== "object") return;
    const node = value as Node;
    const name = node.type === "VariableDeclarator" || node.type === "FunctionDeclaration" ? (node["id"] as Node | null)?.["name"]
      : node.type === "Property" && node["computed"] !== true ? specifierName(node["key"] as Node) : undefined;
    if (name === "lint") return;
    if (name === "guidance" || name === "description") {
      const init = node.type === "VariableDeclarator" ? node["init"] as Node | null : node.type === "Property" ? node["value"] as Node : node;
      computes ||= init !== null && init.type !== "Literal" && init.type !== "TemplateLiteral";
    }
    if (node.type === "ExportSpecifier" && ["guidance", "description"].includes(specifierName(node["exported"] as Node))) computes = true;
    if (node.type === "MemberExpression" && keyed(node, "property")) reads = true;
    if (node.type === "ObjectPattern") reads ||= (node["properties"] as Node[]).some((property) => property.type === "Property" && keyed(property, "key"));
    Object.values(node).forEach(visit);
  };
  visit(program.body);
  return computes && reads;
}

/** What a translation changes, or leaves to a person, and what to do about it. */
function explain({ replaced, protection, effects, module, layer }: Translation, espalier: Espalier): string[] {
  const group = !module.endsWith(NODE_DESCRIPTION);
  return effects.map((effect) => {
    switch (effect) {
      case "closed":
        return protection === "frozen"
          ? `stricter: ${group ? "this group" : "this directory"} was frozen and not sealed, so files could join it, and "frozen" admits none. If new files should still come, say "locked" here and "frozen" on the ${group ? "pattern" : "patterns inside it, or on each finished file"}`
          : "stricter: `sealed = false` let files join beneath a freeze, and a freeze now admits none; it is removed. If new files should come here, say protection = \"locked\", which lets the files there change too, and \"frozen\" on each finished one";
      case "admits":
        return "looser: this pattern was sealed, so no file could join it, and a frozen pattern admits new files. To refuse them, say protection = \"frozen\" in the directory that holds it, or name each file in place of the pattern";
      case "decide": {
        const where = replaced.sealed === true ? "`sealed`" : `\`sealed\` in groups.${replaced.groupings.filter((grouping) => grouping.sealed).map((grouping) => grouping.name).join(" and groups.")}`;
        return `decide: ${where} is left as it is and has no translation. Files that do not change either take protection = "frozen", on this module${replaced.sealed === true ? "" : " or on each declared group"}; files that change in a set that does not are named one by one in place of a pattern. Then delete ${where}`;
      }
      case "follows":
        return "stricter: `locked = false` under a freeze left this rule free to change, and a freeze now fixes the rules too; \"open\" would open the files as well, so it is removed and the rule asks approval";
      case "base": {
        const { by, protection: given } = settle(espalier.layers.slice(0, layer), espalier.modules.get(module)!.speakers);
        return `stricter: \`${replaced.frozen === false ? "frozen" : "locked"} = false\` is removed, since ${by} says "${given}" for this in a base and nothing here loosens it; an edit to a file it freezes is approved as a finding`;
      }
    }
  });
}

/** What to make of one module. */
interface Rewrite {
  translation?: Translation;
  /** Whether it says `instanceOf = null`. */
  exception: boolean;
}

/**
 * Replaces the old exports in a module's source, and adds what it newly says.
 * Everything else keeps its bytes: comments stay where they are, and a
 * declaration is rewritten in place where one can be.
 */
export function rewriteModule(source: string, { translation, exception }: Rewrite, quote: Quote = quoteOf([source])): { text: string; problems: string[]; unfinished: boolean } {
  const problems: string[] = [];
  const quoted = (value: string): string => `${quote}${value}${quote}`;
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const comments: { start: number; end: number }[] = [];
  const program = parse(source, { ecmaVersion: "latest", sourceType: "module", onComment: (_block, _text, start, end) => { comments.push({ start, end }); } }) as unknown as { body: Node[] };
  const names = topLevelNames(program.body as never);
  const edits: { start: number; end: number; text: string }[] = [];
  /** An export with a name of its own where the module uses that name already. */
  const exporting = (name: string, value: string): string => {
    if (!names.has(name)) return `export const ${name} = ${value};`;
    const alias = `exported${name[0]!.toUpperCase()}${name.slice(1)}`;
    return `const ${alias} = ${value};${eol}export { ${alias} as ${name} };`;
  };
  let unfinished = false;
  const leave = (problem: string): void => { problems.push(problem); unfinished = true; };

  if (exception) {
    // Beside the module's own exports, above a comment on the first of them.
    let at = program.body.find((statement) => statement.type !== "ImportDeclaration")?.start ?? source.length;
    for (const comment of [...comments].reverse()) {
      if (comment.end <= at && /^[^\S\n]*(?:\n[^\S\n]*)?$/.test(source.slice(comment.end, at)) && /(?:^|\n)[^\S\n]*$/.test(source.slice(0, comment.start))) at = comment.start;
    }
    const line = source.lastIndexOf("\n", at - 1) + 1;
    if (source.slice(line, at).trim() === "") at = line;
    const lead = at > 0 && source[at - 1] !== "\n" ? eol : "";
    edits.push({ start: at, end: at, text: `${lead}${exporting("instanceOf", "null")}${eol}` });
  }

  if (translation !== undefined) {
    const { replaced, effects } = translation;
    const drop = new Set<string>((["locked", "frozen", "sealed"] as Key[]).filter((key) => replaced[key] !== undefined
      && !(key === "sealed" && replaced.sealed === true && effects.includes("decide"))));
    if (replaced.sealed === true && effects.includes("decide")) unfinished = true;
    const stated = names.has("protection") ? null : translation.protection;
    let pending: Protection | null = exportsName(program.body, "protection") ? null : translation.protection;
    let after: number | null = null;
    const seen = new Set<string>();
    /** The new export where a statement stood, or nothing there once it is written. */
    const inPlaceOf = (statement: Node): { start: number; end: number; text: string } => {
      if (pending === null) return wholeStatement(source, statement);
      const text = exporting("protection", quoted(pending));
      pending = null;
      return { start: statement.start, end: statement.end, text };
    };

    for (const statement of program.body) {
      if (statement.type !== "ExportNamedDeclaration") continue;
      const declared = statement["declaration"] as Node | null;
      if (declared?.type === "VariableDeclaration") {
        const declarators = declared["declarations"] as Node[];
        const taken: Node[] = [];
        for (const declarator of declarators) {
          const id = declarator["id"] as Node;
          if (id.type !== "Identifier") {
            const bound = [...drop].filter((name) => topLevelNames([{ type: "VariableDeclaration", declarations: [declarator] }] as never).has(name));
            for (const name of bound) seen.add(name);
            if (bound.length > 0) leave(`decide: \`${bound.join("` and `")}\` is exported by destructuring, which is left as it is; export protection = ${JSON.stringify(translation.protection ?? "open")} in its place`);
            continue;
          }
          if (!drop.has(id["name"] as string)) continue;
          seen.add(id["name"] as string);
          taken.push(declarator);
          const init = declarator["init"] as Node | null;
          if (init?.type !== "Literal") problems.push(`check: \`${id["name"] as string}\` was computed; protection is written as the value it has now`);
        }
        if (taken.length === 0) continue;
        // A name the module reads elsewhere stays, and is no longer exported.
        const used = taken.filter((declarator) => mentions(program.body, (declarator["id"] as Node)["name"] as string) > 1);
        if (used.length > 0) {
          if (used.length < declarators.length) {
            leave(`decide: \`${used.map((declarator) => (declarator["id"] as Node)["name"] as string).join("` and `")}\` is used elsewhere in this module and declared with other exports; declare it by itself without \`export\`, and export protection = ${JSON.stringify(translation.protection ?? "open")}`);
            continue;
          }
          edits.push({ start: statement.start, end: declared.start, text: "" });
          after = statement.end;
          continue;
        }
        const carried = stated !== null && pending !== null ? taken[0]! : null;
        if (carried !== null) {
          edits.push({ start: carried.start, end: carried.end, text: `protection = ${quoted(pending!)}` });
          pending = null;
        }
        const gone = taken.filter((declarator) => declarator !== carried);
        if (gone.length === declarators.length) {
          edits.push(inPlaceOf(statement));
          continue;
        }
        edits.push(...without(declarators, gone));
      } else if (declared === null) {
        const specifiers = statement["specifiers"] as Node[];
        const taken = specifiers.filter((specifier) => drop.has(specifierName(specifier["exported"] as Node)));
        if (taken.length === 0) continue;
        for (const specifier of taken) seen.add(specifierName(specifier["exported"] as Node));
        if (taken.length === specifiers.length) edits.push(inPlaceOf(statement));
        else {
          edits.push(...without(specifiers, taken));
          after = statement.end;
        }
      }
    }
    const starred = [...drop].filter((name) => !seen.has(name));
    if (starred.length > 0) {
      leave(`decide: \`${starred.join("` and `")}\` comes through \`export *\` from another module; remove it there`);
    }
    if (pending !== null) {
      const line = exporting("protection", quoted(pending));
      if (after !== null) edits.push({ start: after, end: after, text: `${eol}${line}` });
      else edits.push({ start: source.length, end: source.length, text: `${source === "" || source.endsWith("\n") ? "" : eol}${line}${eol}` });
    }
    for (const { name, sealed } of replaced.groupings) {
      if (sealed) { unfinished = true; continue; }
      const property = groupingSeal(program.body, name);
      if (property === null) leave(`decide: \`sealed = false\` in groups.${name} says nothing now and cannot be found in this source; delete it`);
      else edits.push(property);
    }
  }

  let text = "";
  let copied = 0;
  for (const { start, end, text: replacement } of edits.sort((a, b) => a.start - b.start || a.end - b.end)) {
    // Removals of two statements on one line share the space between them.
    text += source.slice(copied, Math.max(copied, start)) + replacement;
    copied = Math.max(copied, end);
  }
  text += source.slice(copied);
  return { text, problems, unfinished };
}

const specifierName = (node: Node): string => String(node.type === "Identifier" ? node["name"] : node["value"]);

/** Whether a module exports a name itself. */
function exportsName(body: readonly Node[], name: string): boolean {
  return body.some((statement) => statement.type === "ExportNamedDeclaration" && (statement["declaration"] === null
    ? (statement["specifiers"] as Node[]).some((specifier) => specifierName(specifier["exported"] as Node) === name)
    : topLevelNames([statement["declaration"]] as never).has(name)));
}

/** How often a module names a variable, its declaration included; a function with a parameter of that name has its own. */
function mentions(body: readonly Node[], name: string): number {
  let count = 0;
  const visit = (value: unknown, key: string, parent: Node | null): void => {
    if (Array.isArray(value)) { for (const entry of value) visit(entry, key, parent); return; }
    if (value === null || typeof value !== "object" || typeof (value as Node).type !== "string") return;
    const node = value as Node;
    if (Array.isArray(node["params"]) && topLevelNames([{ type: "VariableDeclaration", declarations: (node["params"] as Node[]).map((id) => ({ type: "VariableDeclarator", id })) }] as never).has(name)) return;
    if (node.type === "Identifier") {
      const label = (key === "property" && parent!.type === "MemberExpression" || key === "key" && parent!["shorthand"] !== true) && parent!["computed"] !== true;
      if (node["name"] === name && !label && !(key === "exported")) count += 1;
      return;
    }
    for (const [inner, child] of Object.entries(node)) {
      // A shorthand property holds one name twice.
      if (inner === "key" && node["shorthand"] === true) continue;
      visit(child, inner, node);
    }
  };
  visit(body, "body", null);
  return count;
}

/** The removal of a statement: its line with it, unless something else is there, such as a comment. */
function wholeStatement(source: string, statement: Node): { start: number; end: number; text: string } {
  const line = source.lastIndexOf("\n", statement.start - 1) + 1;
  const next = source.indexOf("\n", statement.end);
  const before = source.slice(line, statement.start);
  const rest = source.slice(statement.end, next === -1 ? source.length : next);
  if (before.trim() === "" && rest.trim() === "") return { start: line, end: next === -1 ? source.length : next + 1, text: "" };
  if (rest.trim() === "") return { start: line + before.trimEnd().length, end: statement.end, text: "" };
  return { start: statement.start, end: statement.end + rest.length - rest.trimStart().length, text: "" };
}

/** The removal of some items of a list, each run with the comma that set it apart; at least one item stays. */
function without(items: readonly Node[], gone: readonly Node[]): { start: number; end: number; text: string }[] {
  const removals: { start: number; end: number; text: string }[] = [];
  for (let index = 0; index < items.length; index += 1) {
    if (!gone.includes(items[index]!)) continue;
    const first = index;
    while (index + 1 < items.length && gone.includes(items[index + 1]!)) index += 1;
    removals.push(index + 1 < items.length
      ? { start: items[first]!.start, end: items[index + 1]!.start, text: "" }
      : { start: items[first - 1]!.end, end: items[index]!.end, text: "" });
  }
  return removals;
}

/** The removal of `sealed` in one grouping written out as an object. */
function groupingSeal(body: readonly Node[], name: string): { start: number; end: number; text: string } | null {
  const named = (object: Node | undefined, key: string): Node | undefined => object?.type !== "ObjectExpression" ? undefined
    : (object["properties"] as Node[]).find((property) => property.type === "Property" && property["computed"] !== true && specifierName(property["key"] as Node) === key);
  for (const statement of body) {
    const declared = statement["declaration"] as Node | null | undefined;
    if (statement.type !== "ExportNamedDeclaration" || declared?.type !== "VariableDeclaration") continue;
    const groups = (declared["declarations"] as Node[]).find((declarator) => (declarator["id"] as Node)["name"] === "groups");
    const grouping = named(groups?.["init"] as Node | undefined, name)?.["value"] as Node | undefined;
    const sealed = named(grouping, "sealed");
    if (sealed === undefined) continue;
    const properties = grouping!["properties"] as Node[];
    return properties.length === 1 ? { start: sealed.start, end: sealed.end, text: "" } : without(properties, [sealed])[0]!;
  }
  return null;
}

