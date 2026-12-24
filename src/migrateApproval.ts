// The part of `espalier migrate` that needs the compiler: `locked`, `frozen`
// and `sealed` become `needsApproval`, and a name that was a rule of its own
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
import { CONFIG_FILENAME, isRelativeExtends, loadConfig, type Config } from "./config.js";
import { fail, OperationalError } from "./errors.js";
import { tagPattern } from "./git.js";
import { guardedModules, topLevelNames } from "./guardMarks.js";
import { compileIgnore } from "./ignore.js";
import { packagesAbove } from "./changes.js";
import { quoteMask, unquote } from "./pattern.js";
import type { Refusal } from "./layers.js";
import { APPROVAL_KEYS, approvalSource, describesDirectory, directoryModule, directoryOf, isWildcard, moduleAbove, settingOf } from "./approval.js";
import { compileConfig } from "./repository.js";
import { checksReleases } from "./releases.js";
import type { Held, Translation } from "./upgrade.js";

/** One planned write, as `migrate.ts` plans it. */
export interface Change {
  path: string;
  contents: string;
  remove?: string;
  drop?: boolean;
}

export interface ApprovalPlan {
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
  /** Whether something beside its modules shows that it was written before `needsApproval`. */
  predates: boolean;
  /** Whether this is a base that only the projects that extend it can check, so nothing is said about a project. */
  unbuilt: boolean;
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
  private last: string[] = [];

  constructor(private readonly at: string) {}

  done(message: string): void { this.parts[0].push(message); }
  changed(message: string): void { this.parts[1].push(message); }
  todo(message: string): void { this.parts[2].push(message); }
  /** What nobody should miss, said after everything else. */
  finally(message: string): void { this.last.push(`${this.at}: ${message}`); }
  on(module: string, message: string): void { this.modules.set(message, [...(this.modules.get(message) ?? []), module]); }

  say(warn: (message: string) => void): void {
    const [done, changed, todo] = this.parts.map((messages) => messages.map((message) => `${this.at}: ${message}`)) as [string[], string[], string[]];
    for (const [message, modules] of this.modules) {
      const into = /^(?:stricter|looser):/.test(message) ? changed : todo;
      if (modules.length < 4) into.push(...modules.map((module) => `${this.at}/${module}: ${message}`));
      else into.push(`${this.at}: ${message}${listed(modules)}`);
    }
    for (const message of [...done, ...changed, ...todo, ...this.last]) warn(message);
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
function loadable({ configPath, root, configText }: ApprovalPlan): Config | null {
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

/** Plans the rewrite of every module that predates `needsApproval`. */
export async function planApproval(plan: ApprovalPlan): Promise<void> {
  const findings = new Findings(plan.espalierRoot);
  await planWith(plan, findings);
  findings.say(plan.warn);
}

async function planWith(plan: ApprovalPlan, findings: Findings): Promise<void> {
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
    findings.todo(`\`locked\`, \`frozen\` and \`sealed\` became \`needsApproval\`, and names beside a pattern now follow it; reading them imports every module, so review the entries above, then run espalier migrate again`);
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
      espalier = await compileConfig(config, { predatesDeclaringModules: true, topmost: "revision", upgrading: { unmarked: "old" } });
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
      fail("base_not_migrated", `this espalier extends ${names}, written before \`needsApproval\`, and what a project may say depends on its bases; upgrade ${outdated.length === 1 ? "it" : "them, in that order,"} first: install a version written for this release, or run espalier migrate --config <path> where it is developed. Then run espalier migrate here again. \`espalier migrate --dry-run\` shows now what it would do here`, {
        bases: outdated.map((layer) => layer.configPath),
      });
    }

    const beneath = espalier.layers.slice(0, local);
    const declaredIn = (module: string): number => beneath.findIndex((layer) => layer.modules.has(module)
      || (module.endsWith(`/${NODE_DESCRIPTION}`) && layer.directories.has(directoryOf(module))));
    for (const [index, layer] of config.layers.slice(0, local).entries()) {
      const silent = upgrade.written(index) === "unmarked" ? upgrade.exceptions.filter(({ module }) => declaredIn(module) === index).map(({ module }) => module) : [];
      if (silent.length > 0) {
        findings.todo(`${silent.join(", ")} in ${shown(layer)} follow the pattern beside them and do not say so. If that base was written before \`needsApproval\` they were rules of their own, so run espalier migrate there first`);
      }
    }

    const write = (module: string, text: string): void => {
      const absolute = path.join(directory, module);
      const planned = changes.find((change) => change.path === absolute && change.drop !== true);
      if (planned !== undefined) planned.contents = text;
      else changes.push({ path: absolute, contents: text });
      mkdirSync(path.dirname(path.join(rules, module)), { recursive: true });
      writeFileSync(path.join(rules, module), text);
    };
    const wanted = new Map<string, Rewrite>();
    const rewriteOf = (module: string): Rewrite => {
      const found = wanted.get(module) ?? { exception: false };
      wanted.set(module, found);
      return found;
    };
    for (const translation of upgrade.translations) {
      if (translation.layer !== local) continue;
      rewriteOf(translation.module).translation = translation;
      for (const message of explain(translation)) report(translation.module, message);
    }
    if (local > 0 && !plan.unbuilt) idleOpens(espalier, findings);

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
      findings.done(`a name beside a pattern was a rule of its own before \`needsApproval\`, and says so now with instanceOf = null. Remove the line from one that should follow its pattern:${listed([...excepted].map(([pattern, modules]) => `beside ${pattern}: ${modules.join(", ")}`))}`);
    }
    if (following.length > 0) {
      findings.todo(`${some(following)} ${following.length === 1 ? "follows the pattern beside it and does not say so" : "follow the pattern beside them and do not say so"}, which is right for a member written since \`needsApproval\`. One that was a rule of its own before it needs instanceOf = null`);
    }
    if (!plan.mapped && !plan.unbuilt) {
      lostFreezes(espalier, plan, findings);
      lostLocks(espalier, plan, findings);
    }
    reviewLocked(sources, espalier, beneath, findings);
    let left = false;
    const holding: string[] = [];
    // An espalier with no string of its own takes the quotes of what it extends.
    const beside = config.layers.filter((layer) => !layer.local && existsSync(layer.rulesDir)).flatMap((layer) =>
      listEntries(layer.rulesDir, compileIgnore(layer.skip, "skip")).filter((entry) => entry.endsWith(".mjs")).map((entry) => readFileSync(path.join(layer.rulesDir, entry), "utf8")));
    const project = quoteOf(sources.values(), quoteOf(beside));
    for (const [module, rewrite] of [...wanted].sort(([a], [b]) => a < b ? -1 : 1)) {
      const held = rewrite.translation?.held ?? null;
      if (held === null || !describesDirectory(module)) continue;
      // A directory module checks nothing, so a constraint on its files does.
      const constraint = releasedConstraint(module, held, quoteOf([sources.get(module) ?? ""], project));
      if (constraint !== null && local === 0 && !sources.has(constraint.module)) {
        wanted.set(constraint.module, { exception: false });
        sources.set(constraint.module, constraint.source);
        holding.push(constraint.module);
        write(constraint.module, constraint.source);
        continue;
      }
      rewrite.leave = true;
      report(module, `decide: \`frozen\` or \`sealed\` is left as it is, and lint and build stop while it is there. It held the files of every directory a pattern matches, which a constraint on them with a \`beforeRelease\` does now${local > 0 ? ", in this project's base or in a layer over it, since a project adds none" : ""}. Write one like the example in \`espalier help releases\`, then delete the line`);
    }
    for (const [module, rewrite] of [...wanted].sort(([a], [b]) => a < b ? -1 : 1)) {
      if (holding.includes(module)) continue;
      const source = sources.get(module) ?? "";
      const { text, problems, unfinished } = rewriteModule(source, rewrite, quoteOf([source], project));
      left ||= unfinished;
      for (const problem of problems) report(module, problem);
      if (text === source && sources.has(module)) continue;
      write(module, text);
    }
    if (upgrade.translations.some((translation) => translation.layer === local && translation.held !== null && wanted.get(translation.module)?.leave !== true)) {
      findings.changed(`looser: files that were frozen or sealed by a pattern are checked by a \`beforeRelease\` now, which compares them with the last release and not with the revision --base names. A file may change until it is released, and a change to a released one can be approved. Say what may change in the rule's guidance too, since the documents do not mark it${holding.length === 0 ? "" : `. For a pattern directory it is a constraint of its own:${listed(holding)}`}`);
    }
    if (extended === null && wanted.size === 0) return;
    // An export left to a person, and a base this preview reads as upgraded,
    // still hold the old exports.
    const refused: Refusal[] = [];
    let compares = upgrade.translations.some(({ held }) => held !== null);
    try {
      reimportModules();
      const compiled = await compileConfig(config, { survey: { refused }, ...(left || outdated.length > 0 ? { upgrading: { unmarked: "current" } } : {}) });
      compares ||= checksReleases(compiled);
    } catch (cause) {
      if (!(cause instanceof OperationalError)) throw cause;
      if (!left) findings.todo(`the espalier does not compile yet: ${cause.message}`);
    }
    for (const { code, message } of refused) if (code !== "outside_base") findings.todo(`lint and build refuse this espalier: ${message}`);
    const outside = refused.filter(({ code }) => code === "outside_base").map(({ module }) => module);
    if (outside.length > 0 && !plan.unbuilt) findings.todo(layerFor(outside, extended!, plan));
    if (compares && config.lint.released === null && !plan.unbuilt) findings.todo(releasedFor(plan));
  } finally {
    copy.dispose();
    reimportModules();
  }
}

/** The layer that takes the rules a project may not add to its base. */
function layerFor(outside: readonly string[], extended: string, { espalierRoot, configPath, root }: ApprovalPlan): string {
  const from = isRelativeExtends(extended) ? path.posix.join("..", extended) : extended;
  const file = path.relative(root, configPath).split(path.sep).join("/");
  return `lint and build refuse ${outside.length === 1 ? "a rule" : "rules"} of this project's own that ${extended} has no place for, since a base is the shape of the projects that extend it. If other projects extend this espalier, it is a layer itself and this is right: check it by its rules, with espalier lint ${espalierRoot} ${file}. Otherwise move ${outside.length === 1 ? "it" : "them"} into a layer:\n  1. write layer/${CONFIG_FILENAME} with the line \`extends: ${JSON.stringify(from)}\`;\n  2. move the modules below to the same paths under layer/espalier/, and mend their relative imports;\n  3. say \`extends: ./layer/${CONFIG_FILENAME}\` in ${file}.${listed(outside)}`;
}

/**
 * Says that what was released has to be named, and which tags look right. It
 * is reported and not written: only `lint --base` reads it, which stops until
 * it is there, and a wrong one would pass quietly.
 */
function releasedFor({ root, configPath }: ApprovalPlan): string {
  const pattern = tagPattern(root);
  return `a beforeRelease compares with the last release, so lint --base stops until ${path.relative(root, configPath).split(path.sep).join("/")} says what that is. ${pattern === null
    ? "Name the form of the tags releases get, such as v*, or the branch, such as origin/main, where every merge goes live:"
    : `The tags here look like ${pattern}; if they mark releases, add:`}\n  lint:\n    released: ${pattern ?? "<tag pattern or branch>"}\nWhile no tag matches, nothing is compared and lint --base says so. CI needs the full history and the tags, such as fetch-depth: 0. Lint without --base, and build, do not need it, and neither does a base that is checked by its rules alone`;
}

/** The function that holds the files of a pattern as they were released, under the name it may have in a module. */
function releasedCheck(held: Held, quote: Quote, name = "beforeRelease"): string {
  const said = (text: string): string => `${quote}${text}${quote}`;
  const [passes, code, message] = {
    grows: ["added", "released_file_changed", "This file is released. Add a new one instead."],
    members: ["modified", "released_files_changed", "What is released here keeps its files: none joins and none leaves."],
    nothing: [null, "released_files_changed", "What is released here is finished: no file joins, changes or leaves."],
  }[held] as [string | null, string, string];
  return [
    `function ${name}({ ${passes === null ? "" : "change, "}emit }) {`,
    ...(passes === null ? [] : [`  if (change === ${said(passes)}) return;`]),
    `  emit({ code: ${said(code)}, message: ${said(message)} });`,
    "}",
  ].join("\n");
}

/**
 * The constraint that does the same for the files of a pattern directory; null
 * beneath a recursive one, whose depth no path tells. A seal was about each
 * directory, so a file may join one that was not released.
 */
function releasedConstraint(module: string, held: Held, quote: Quote): { module: string; source: string } | null {
  const directory = directoryOf(module);
  const parts = directory.split("/");
  if (parts.some((part) => /\[[^\]]*\](?:\+|\()/.test(quoteMask(part)))) return null;
  const rest = /\[path[\]=@]/.test(quoteMask(directory)) ? "rest" : "path";
  const check = held === "grows" ? releasedCheck(held, quote) : releasedCheck(held, quote)
    .replace(/^function beforeRelease\(.*$/m, "async function beforeRelease({ change, path, released, emit }) {")
    .replace(/^ {2}emit/m, `  const directory = \`\${path.split(${quote}/${quote}).slice(0, ${parts.length}).join(${quote}/${quote})}/\`;\n  if (change === ${quote}added${quote} && !(await released.files(${quote}**${quote})).some((file) => file.startsWith(directory))) return;\n  emit`);
  const guidance = { grows: "A released file here does not change: add a new one instead.", members: "A released directory keeps its files: none joins and none leaves.", nothing: "A released directory is finished: no file in it joins, changes or leaves." }[held];
  return {
    module: `${directory}/[...${rest}]/released.mjs`,
    source: `export const targets = [${quote}**${quote}];\nexport const guidance = ${quote}${guidance}${quote};\n\nexport ${check}\n`,
  };
}

/** Names what only a base's freeze held here: it holds the base's own files now. */
function lostFreezes(espalier: Espalier, plan: ApprovalPlan, findings: Findings): void {
  const { layers } = espalier;
  const frozen = new Set(layers.slice(0, -1).flatMap((layer) => [...layer.statements].filter(([, { files }]) => files === true).map(([module]) => module)));
  const place = (module: string): string => unquote(module.endsWith(NODE_DESCRIPTION) ? `${directoryOf(module) || "."}/` : declaration(module));
  const lost = [...frozen].filter((module) => !isWildcard(module) && !settingOf(espalier, module, "files").needed && existsSync(path.join(plan.root, place(module)))).sort();
  if (lost.length === 0) return;
  findings.todo(`a base froze ${some(lost.map(place))} in this project, and a base's settings are for its own files alone now, so ${lost.length === 1 ? "it changes" : "they change"} freely here. To ask approval for one, add needsApproval = { files: true } to its module here:${listed(lost.map((module) => `${plan.espalierRoot}/${module}`))}`);
}

/** Names the settings that opened something in a base, which nothing here has to open now. */
function idleOpens(espalier: Espalier, findings: Findings): void {
  const local = espalier.layers.length - 1;
  for (const { module, layer, statement } of espalier.upgrade!.translations) {
    const above = moduleAbove(module);
    if (layer !== local || statement === null) continue;
    for (const key of APPROVAL_KEYS) {
      if (statement[key] !== false || (above !== null && settingOf(espalier, above, key).needed)) continue;
      findings.on(module, `\`${key}: false\` does nothing here now: a base's settings stop at the base, and nothing of this project's own above it asks approval for ${key}. Delete it, unless you set \`${key}: true\` above it`);
    }
  }
}

/**
 * Says what only a base's lock covered here, which no one module shows: it
 * guards the base's own source now, and nothing in a project that extends it.
 * The places named are those where the answer changed, so that following the
 * advice asks approval for what the base asked it for, and nothing else.
 */
function lostLocks(espalier: Espalier, plan: ApprovalPlan, findings: Findings): void {
  const { layers } = espalier;
  const local = layers.length - 1;
  if (local === 0) return;
  const was = (module: string) => espalier.upgrade!.wasLocked(layers, module);
  const depth = (module: string): number => module.split("/").length + (describesDirectory(module) ? 0 : 1);
  const places = [...new Set(["", ...layers.flatMap((layer) => [...layer.directories])].map(directoryModule).concat(layers.flatMap((layer) => [...layer.modules])))]
    .sort((left, right) => depth(left) - depth(right) || (left < right ? -1 : 1));

  /** Whether each place asks approval once the advice is followed. */
  const advised = new Map<string, boolean>();
  const locks: string[] = [];
  const opens: string[] = [];
  for (const module of places) {
    let above = moduleAbove(module);
    while (above !== null && !advised.has(above)) above = moduleAbove(above);
    const follows = above !== null && advised.get(above)!;
    const before = was(module);
    const now = settingOf(espalier, module, "rules");
    // What the project says or locks itself it goes on saying.
    const lost = !now.needed && now.by !== module && before.locked !== follows && (!before.locked || before.layer < local);
    advised.set(module, lost ? before.locked : now.needed || (now.by !== module && follows));
    if (lost) (before.locked ? locks : opens).push(module);
  }
  if (locks.length === 0) return;
  const whole = locks[0] === NODE_DESCRIPTION;
  const inside = (module: string): boolean => whole ? module !== NODE_DESCRIPTION : opens.some((at) => describesDirectory(at) && module.startsWith(`${directoryOf(at)}/`));
  const again = locks.filter(inside);
  const name = (module: string): string => describesDirectory(module) ? `${directoryOf(module)}/` : declaration(module);
  const at = (module: string): string => `${plan.espalierRoot}/${module}`;
  findings.finally([
    `${whole ? "this project's rules are" : "some of this project's rules are"} free to change: a base's \`locked\` asked approval for this project's notes on the base's rules, and speaks for the base alone now. To keep asking for approval, ${whole
      ? `add this to ${at(NODE_DESCRIPTION)}:\n  export const needsApproval = { rules: true };`
      : `add needsApproval = { rules: true } to:${listed(locks.filter((module) => !inside(module)).map(at))}`}`,
    ...(opens.length === 0 ? [] : [`That covers ${some(opens.map(name))} too, which stood open. Adding members there is free either way; to keep changing the rules and notes that are there free as well, say needsApproval = { rules: false } in ${opens.map(at).join(", ")}`]),
    ...(again.length === 0 ? [] : [`The base locked ${some(again.map(name))} inside an open folder, so adding a note to one asked approval too. To keep that, say needsApproval = { rules: true } in ${again.map(at).join(", ")}`]),
  ].join("\n"));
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
    findings.todo(`computed guidance here reads \`locked\`, which its context no longer has, and lint and build stop when it does. Read \`needsApproval.rules\` instead, which is what \`locked\` was:${listed(reading)}`);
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
function explain({ replaced, statement, effects, module }: Translation): string[] {
  const group = !module.endsWith(NODE_DESCRIPTION);
  return effects.flatMap((effect) => sayOf(effect) ?? []);

  function sayOf(effect: Translation["effects"][number]): string | null {
    switch (effect) {
      case "closed":
        return statement?.files === true
          ? `stricter: ${group ? "this group" : "this directory"} was frozen and not sealed, so files could join it, and with \`files: true\` joining needs approval as changing does. If new files should still come, leave \`files\` out here and ${group ? "give the pattern a \`beforeRelease\`" : "say \`files: true\` on each finished file, or give the patterns inside it a \`beforeRelease\`"}`
          : "stricter: `sealed = false` let files join in a frozen place, and joining needs approval now as changing does; it is removed. If new files should come here, say `files: false`, which lets the files there change too, and `files: true` on each finished one";
      case "released":
        return null;
      case "held":
        return "stricter: `frozen = false` let this member change while its pattern was frozen, and the pattern's `beforeRelease` checks every member alike; the line is removed. To let this one change, tell it apart in that function";
      case "decide": {
        const thing = replaced.sealed === true;
        const where = thing ? "`sealed`" : `\`sealed\` in groups.${replaced.groupings.filter((grouping) => grouping.sealed).map((grouping) => grouping.name).join(" and groups.")}`;
        return `decide: ${where} is left as it is and has no translation. ${thing
          ? "It let no file join or leave and let the files change. If they do not change either, add `files: true` to `needsApproval` here; if they do, name each one in place of a pattern"
          : "It let no group appear or go. Give the grouping a `beforeRelease` that compares `matches` with `released.matches`, or name each group in place of the pattern"}. Then delete ${where}`;
      }
      case "thawed":
        return "stricter: `frozen = false` let the files of this pattern change in a frozen directory, and a pattern says nothing of files now; it is removed. To free a file, say `files: false` in its own module or on a directory inside";
      case "group":
        return "decide: this held a group in every directory a pattern matches, and `files` is for one thing, so it is left as it is, and lint and build stop while it is there. Give this module a `beforeRelease` that compares `matches` with `released.matches`, or say `files: true` on the group in one directory's own module. Then delete the line";
    }
  }
}

/** What to make of one module. */
interface Rewrite {
  translation?: Translation;
  /** Whether it says `instanceOf = null`. */
  exception: boolean;
  /** Whether its freeze and its seal wait for a person. */
  leave?: boolean;
}

/**
 * Replaces the old exports in a module's source, and adds what it newly says.
 * Everything else keeps its bytes: comments stay where they are, and a
 * declaration is rewritten in place where one can be.
 */
export function rewriteModule(source: string, { translation, exception, leave: waits }: Rewrite, quote: Quote = quoteOf([source])): { text: string; problems: string[]; unfinished: boolean } {
  const problems: string[] = [];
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
      && !(key === "sealed" && replaced.sealed === true && effects.includes("decide"))
      && !(key !== "locked" && (waits === true || effects.includes("group")))));
    if (waits === true || effects.includes("group") || (replaced.sealed === true && effects.includes("decide"))) unfinished = true;
    /** What the module newly exports, each with its text, and its declarator where it is one. */
    const said: { name: string; text: string; declarator?: string }[] = [];
    if (translation.statement !== null && !exportsName(program.body, "needsApproval")) {
      const value = approvalSource(translation.statement);
      said.push({ name: "needsApproval", text: exporting("needsApproval", value), declarator: `needsApproval = ${value}` });
    }
    if (translation.held !== null && waits !== true && !describesDirectory(translation.module)) {
      if (exportsName(program.body, "beforeRelease")) problems.push("check: this module has a `beforeRelease` already, so none was written; see that it does what `frozen` or `sealed` did");
      else {
        let name = "beforeRelease";
        while (names.has(name)) name = name === "beforeRelease" ? "exportedBeforeRelease" : `${name}_`;
        const check = releasedCheck(translation.held, quote, name).replaceAll("\n", eol);
        said.push({ name: "beforeRelease", text: name === "beforeRelease" ? `export ${check}` : `${check}${eol}export { ${name} as beforeRelease };` });
      }
    }
    let pending = said;
    let after: number | null = null;
    const seen = new Set<string>();
    /** The new export where a statement stood, or nothing there once it is written. */
    const inPlaceOf = (statement: Node): { start: number; end: number; text: string } => {
      if (pending.length === 0) return wholeStatement(source, statement);
      const text = pending.map(({ text }) => text).join(eol);
      pending = [];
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
            if (bound.length > 0) leave(`decide: \`${bound.join("` and `")}\` is exported by destructuring, which is left as it is; export needsApproval = ${approvalSource(translation.statement ?? { rules: false })} in its place`);
            continue;
          }
          if (!drop.has(id["name"] as string)) continue;
          seen.add(id["name"] as string);
          taken.push(declarator);
          const init = declarator["init"] as Node | null;
          if (init?.type !== "Literal") problems.push(`check: \`${id["name"] as string}\` was computed; what is written in its place says the value it has now`);
        }
        if (taken.length === 0) continue;
        // A name the module reads elsewhere stays, and is no longer exported.
        const used = taken.filter((declarator) => mentions(program.body, (declarator["id"] as Node)["name"] as string) > 1);
        if (used.length > 0) {
          if (used.length < declarators.length) {
            leave(`decide: \`${used.map((declarator) => (declarator["id"] as Node)["name"] as string).join("` and `")}\` is used elsewhere in this module and declared with other exports; declare it by itself without \`export\`, and export needsApproval = ${approvalSource(translation.statement ?? { rules: false })}`);
            continue;
          }
          edits.push({ start: statement.start, end: declared.start, text: "" });
          after = statement.end;
          continue;
        }
        const carried = pending.length > 0 && !pending.some(({ name, declarator }) => declarator === undefined || names.has(name)) ? taken[0]! : null;
        if (carried !== null) {
          edits.push({ start: carried.start, end: carried.end, text: pending.map(({ declarator }) => declarator).join(", ") });
          pending = [];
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
    if (pending.length > 0) {
      const line = pending.map(({ text }) => text).join(eol);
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

