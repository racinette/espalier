// `espalier lint`. docs/cli/lint/README.MD.

import { statSync } from "node:fs";
import path from "node:path";
import { declaredGroups, groupDeclared, groupDeclarationLine, groupModulePath, groupName, type GroupInstance } from "./compile.js";
import { isReleaseModule, loadConfig, type Config } from "./config.js";
import { fail, OperationalError } from "./errors.js";
import { startImplementations } from "./implementation.js";
import { prepareAddons, snapshot, type Invocation, type Job, type ReleaseFiles, type SourceSnapshot } from "./execution.js";
import { aggregateInvocations, aggregateMatches, aggregatesOf, fileInvocations, groupInvocations, groupPath, groupsOf, invoker, ownedFile, type Match, type OwnedFile } from "./invocations.js";
import { addedDebt, applyMarkers, failing } from "./suppression.js";
import { jobLimit, runJobs, type Jobs } from "./workers.js";
import { requirements, structuralChecks, type CaptureValue, type Recognition, type UndeclaredDirectory } from "./match.js";
import type { Issue, Reporter } from "./output.js";
import { eachChild } from "./nested.js";
import { matchSegment } from "./pattern.js";
import { openConfig, type Repository } from "./repository.js";
import { excludedBy } from "./ignore.js";
import { guardedModules } from "./guardMarks.js";
import { boundaryChanges, configChange, copyAt, fileChanges, loadBase, ruleChanges, type Base } from "./changes.js";
import { answersTo, checksReleases, governedAt, judgedBy, judgedFiles, lastRelease, newFindings, releaseInvocations, type Finding } from "./releases.js";
import { hashFiles, readObjects, resolveRevision } from "./git.js";

export interface LintOptions {
  cwd: string;
  config: string | undefined;
  paths: string[];
  rule: string | undefined;
  guidance: boolean;
  jobs?: Jobs;
  /** A git revision against which the change is checked for what needs approval. docs/APPROVAL.MD. */
  base?: string;
  /** The espalier is a layer of the one that runs it, so a scope of its rules is all of it. */
  layer?: boolean;
}

/**
 * The outer espalier, then every child below it. docs/cli/lint/README.MD
 * "Nested espaliers".
 *
 * Scope arguments are resolved here and passed down absolute, because the
 * directory they were written relative to is this one and every run below has a
 * different root. A child the scope does not reach is not run at all.
 */
/** A declared group's name as authored, without its directory. */
const declaredName = (instance: GroupInstance): string => instance.pattern.slice(instance.pattern.lastIndexOf("/") + 1);

/**
 * Whether a declared group admits one of its group's files: every file, unless
 * it narrows a placeholder of its rule, and then those its name matches.
 */
function admittedBy(instance: GroupInstance, file: { path: string; captures: Record<string, CaptureValue> }): boolean {
  return !instance.narrows || matchSegment(instance.segment, file.path.slice(file.path.lastIndexOf("/") + 1), file.captures) !== null;
}

/** What a lint of an espalier's rules alone is given. */
const rulesOf = (config: Config): string[] => [path.join(config.root, config.espalierRoot), config.configPath];

/**
 * Whether only the espalier is asked about, its configuration named among its
 * rules: how a base is checked, which has no files of its own to check.
 * docs/APPROVAL.MD "A change to a base".
 */
function ofTheRules({ cwd, paths }: LintOptions, config: Config): boolean {
  const rules = path.join(config.root, config.espalierRoot);
  const named = paths.map((entry) => path.resolve(cwd, entry));
  return named.includes(config.configPath) && named
    .every((at) => at === config.configPath || at === rules || at.startsWith(`${rules}${path.sep}`));
}

export async function lint(options: LintOptions, reporter: Reporter): Promise<number> {
  const config = loadConfig(options.config, options.cwd);
  const limit = jobLimit(options.jobs === undefined ? config.lint.jobs : options.jobs);
  const implementations = startImplementations(config.layers.map((layer) => layer.rulesDir), [
    ...config.addonPaths,
    ...(config.lint.released !== null && isReleaseModule(config.lint.released) ? [path.join(config.root, config.lint.released)] : []),
  ]);
  let repository: Repository;
  let here: number;
  try {
    const rulesAlone = ofTheRules(options, config);
    try {
      repository = await openConfig(config, rulesAlone ? { topmost: "layer" } : {}, rulesAlone);
    } catch (cause) {
      // Rules that lost their base may not compile, so what the configuration changed is said beside why.
      if (options.base !== undefined && cause instanceof OperationalError) await reportConfigChange(config, options, rulesAlone, reporter);
      throw cause;
    }
    here = await lintOne(repository, { ...options, paths: options.paths }, reporter, limit);
  } finally {
    implementations.close();
  }
  const { root } = repository.config;

  const absolute = options.paths.map((entry) => path.resolve(options.cwd, entry));
  const reaches = (child: string): boolean => {
    if (absolute.length === 0) return true;
    const at = path.join(root, child);
    return absolute.some((target) => target === at || target.startsWith(`${at}${path.sep}`) || at.startsWith(`${target}${path.sep}`));
  };

  const below = await eachChild(root, repository.children.filter(reaches), reporter, (childRoot, childReporter) => {
    const layer = repository.layers.some((child) => path.join(root, child) === childRoot);
    return lint({
      ...options, cwd: childRoot, config: undefined, layer, paths: layer ? rulesOf(loadConfig(undefined, childRoot)) : absolute,
      // The same revision holds every child at the same place.
      ...(options.base === undefined ? {} : { base: options.base }),
    }, childReporter);
  });

  return Math.max(here, below);
}

/** Reports what a change to the configuration needs approval for, where the current rules cannot be read. */
async function reportConfigChange(config: Config, options: LintOptions, rulesAlone: boolean, reporter: Reporter): Promise<void> {
  let anchor: Base | null = null;
  try {
    anchor = await loadBase(config.root, options.base!, rulesAlone);
    const found = anchor === null ? null : await configChange(anchor.side, config);
    if (found === null) return;
    const { configFile, code, message, decidedBy } = found;
    const named = path.join(config.root, configFile);
    const inScope = options.paths.map((entry) => path.resolve(options.cwd, entry))
      .some((entry) => entry === named || named.startsWith(entry === path.sep ? entry : `${entry}${path.sep}`));
    if (options.paths.length === 0 || inScope) reporter.issue(changed(configFile, code, message, { decidedBy, base: options.base }));
  } catch (cause) {
    // The run already fails for the reason the caller reports.
    if (!(cause instanceof OperationalError)) throw cause;
  } finally {
    anchor?.dispose();
  }
}

/** An issue of espalier's own, which no rule module reported. */
const finding = (target: string, code: string, message: string, metadata: Record<string, unknown>, severity: "error" | "warning" = "error"): Issue => ({
  path: target, code, message, severity, rule: null, pattern: null, captures: {}, line: null, column: null, metadata, guidance: null,
});

/**
 * A change that needs a person's approval. A computed import in a rule that
 * needs it is no change: approving it would not last, since every run reports it.
 */
const changed = (target: string, code: string, message: string, metadata: Record<string, unknown>): Issue => ({
  ...finding(target, code, message, metadata), ...(code === "untraceable_import" ? {} : { approvable: true as const }),
});

/**
 * One espalier's run. Issues are held until every check has finished, because
 * whether a marker ignored anything is only known then; markers are applied
 * here, once, to this espalier's issues and its own files, so a child's issues
 * are never seen twice. docs/cli/lint/README.MD "Ignoring a warning".
 */
async function lintOne(
  repository: Repository,
  options: LintOptions,
  reporter: Reporter,
  limit: number,
): Promise<number> {
  const held: Issue[] = [];
  const run: Partial<Collected> = {};
  try {
    await collect(repository, options, (issue) => void held.push(issue), run, limit);
  } catch (cause) {
    // What was found before the failure is still reported, as it would have
    // been had it streamed; markers settle what they can, and nothing is
    // called unused or malformed in a run that did not finish. A marker aimed
    // at an issue that was reported is still forbidden, as in any partial run.
    const settled = run.sources === undefined ? held : applyMarkers(held, run.sources, { inScope: () => false, complete: false });
    for (const issue of settled) reporter.issue(issue);
    throw cause;
  }
  const { sources, inScope, complete, notices, partial } = run as Collected;
  const issues = applyMarkers(held, sources, { inScope, complete });
  if (options.base !== undefined) issues.push(...debtSince(repository, issues.filter((issue) => inScope(issue.path)), options.base));
  for (const issue of issues) reporter.issue(issue);
  for (const notice of notices) reporter.warning(notice);
  if (partial !== null) reporter.warning(partial);
  return issues.some(failing) ? 1 : 0;
}

/**
 * Debt that is new since the revision `--base` names. Read from git alone, so a
 * revision without an espalier had none. docs/APPROVAL.MD "Debt".
 */
function debtSince(repository: Repository, issues: readonly Issue[], base: string): Issue[] {
  const files = new Set(issues.flatMap((issue) => (issue.debt === undefined ? [] : [issue.path])));
  if (files.size === 0) return [];
  const { root } = repository.config;
  const objects = new Map([...governedAt(repository, resolveRevision(root, base))].filter(([file]) => files.has(file)));
  const contents = readObjects(root, [...objects.values()]);
  return addedDebt(issues, new Map([...objects].map(([file, object]) => [file, contents.get(object)!.toString("utf8")])), base);
}

interface Collected {
  sources: SourceSnapshot;
  inScope: (target: string) => boolean;
  /** Every rule ran over every file, so an unused marker is really unused. */
  complete: boolean;
  /** What the run could not compare, each said in one line. */
  notices: string[];
  /** The partial-run warning, when the run was scoped. */
  partial: string | null;
}

async function collect(
  repository: Repository,
  options: LintOptions,
  record: (issue: Issue) => void,
  run: Partial<Collected>,
  limit: number,
): Promise<void> {
  const anchor = options.base === undefined ? null : await loadBase(repository.config.root, options.base, ofTheRules(options, repository.config));
  try { await collectWith(repository, options, record, run, limit, anchor); }
  finally { anchor?.dispose(); }
}

async function collectWith(
  repository: Repository,
  options: LintOptions,
  record: (issue: Issue) => void,
  run: Partial<Collected>,
  limit: number,
  anchor: Base | null,
): Promise<void> {
  const { config, espalier } = repository;
  const notices: string[] = run.notices = [];

  let scope: string[] | null = null;
  if (options.paths.length > 0) {
    scope = options.paths.map((entry) => {
      const absolute = path.resolve(options.cwd, entry);
      return path.relative(config.root, absolute).split(path.sep).join("/");
    });
  }

  const inScope = (target: string): boolean =>
    scope === null || scope.some((entry) => entry === "" || target === entry || target.startsWith(`${entry}/`));

  const builtin = (
    target: string,
    code: string,
    message: string,
    metadata: Record<string, unknown>,
    severity: "error" | "warning" = "error",
  ): void => {
    record(finding(target, code, message, metadata, severity));
  };

  const owned: OwnedFile[] = [];
  const allOwned: OwnedFile[] = [];

  let considered = 0;

  for (const target of repository.visible) {
    const file = ownedFile(repository, target);
    if (file !== null) {
      allOwned.push(file);
      if (inScope(target)) owned.push(file);
      if (inScope(target)) considered += 1;
      continue;
    }
    if (!inScope(target)) continue;
    considered += 1;
    const found = repository.resolve(target) as Recognition;
    builtin(target, "unexpected_path", "this path is not declared in the espalier", {
      recognized: found.recognized,
      captures: found.captures,
      declared: found.declared,
    });
  }

  // An abstract contract admits a path, so the path is not unexpected, but it
  // asks every member to be declared. docs/INSTANCES.MD.
  const undeclaredDirectories = new Map<string, UndeclaredDirectory>();
  const declareHint = (module: string, line?: string): string => `declare it ${line === undefined ? "" : `with \`${line}\` `}in \`${config.espalierRoot}/${module}\`, or see \`espalier help instances\``;
  for (const file of allOwned) {
    for (const entry of file.undeclared ?? []) undeclaredDirectories.set(entry.path, entry);
    if (!file.rule.module.abstract || !inScope(file.path)) continue;
    builtin(file.path, "undeclared_instance",
      `this file matches the abstract contract \`${file.rule.pattern}\` and is not declared; ${declareHint(`${file.path}.mjs`)}`,
      { contract: file.rule.pattern, captures: file.captures });
  }
  for (const [directory, { contract, module, line }] of [...undeclaredDirectories].sort(([a], [b]) => a.localeCompare(b))) {
    if (!inScope(directory)) continue;
    // The project root, when it holds a `(0..)` contract.
    builtin(directory === "" ? "." : `${directory}/`, "undeclared_instance",
      `this directory matches the abstract contract \`${contract}/\` and is not declared; ${declareHint(module ?? `${directory}/ESPALIER.mjs`, line)}`,
      { contract: `${contract}/` });
  }

  // A guard belongs to one branch's work; one still in place is reported so
  // it is not merged. docs/cli/guard/README.MD.
  for (const module of guardedModules(path.join(config.root, config.espalierRoot), espalier.modules.keys())) {
    const target = `${config.espalierRoot}/${module}`;
    if (!inScope(target)) continue;
    builtin(target, "guard_in_place", "this module carries a guard; run espalier unguard before the work is merged", { module }, "warning");
  }

  // A change is judged against its base revision, opt-in, by what needed
  // approval there: rules, files, and what the change takes away of either.
  // docs/APPROVAL.MD "Checking against a base revision".
  if (anchor !== null) {
    const rulesAlone = ofTheRules(options, config);
    const base = options.base!;
    const reported = new Set<string>();
    const once = (target: string, code: string, message: string, metadata: Record<string, unknown>, reaches = inScope(target)): void => {
      const key = `${code}\0${target}`;
      if (reported.has(key) || !reaches) return;
      reported.add(key);
      record(changed(target, code, message, { ...metadata, base }));
    };
    const changes = await ruleChanges(anchor.side, { config, espalier });
    for (const change of [...changes, ...await boundaryChanges(anchor, repository, changes)]) {
      const { code, message, decidedBy } = change;
      if ("configFile" in change) once(change.configFile, code, message, { decidedBy });
      // A layer is named by its rules, and a helper they import is part of them wherever it lies.
      else if ("file" in change) once(change.file, code, message, { via: change.file, modules: change.modules, decidedBy },
        inScope(change.file) || (rulesAlone && change.modules.some((module) => inScope(`${config.espalierRoot}/${module}`))));
      else once(`${config.espalierRoot}/${change.module}`, code, message, { module: change.module, decidedBy });
    }
    for (const { path: file, decidedBy, deleted, added } of fileChanges(anchor, repository)) {
      once(file, "file_changed", added
        ? `this file is new since ${base} and joins files that need approval by ${decidedBy}`
        : `this file ${deleted ? "was removed" : "changed"} since ${base}, and it needs approval by ${decidedBy}`,
      { decidedBy, deleted, added });
    }
  }

  const requiredEntries = requirements(espalier.root, "", {}, repository.visibleSet, (at) => {
    try { return statSync(path.join(config.root, at)).isDirectory(); } catch { return false; }
  });
  for (const directory of requiredEntries.directories) {
    if (!inScope(directory) || repository.ungoverned(directory, true) === "worktree") continue;
    let exists = false;
    try { exists = statSync(path.join(config.root, directory)).isDirectory(); } catch { /* absent */ }
    if (repository.ungoverned(directory, true) !== null) {
      fail("ignored_required_path", `${directory} is a required named directory and is excluded from governance`, { path: directory });
    }
    if (!exists) builtin(directory, "missing_required_directory", "this named directory instance is required but does not exist", {});
  }
  for (const required of requiredEntries.files) {
    const excluded = repository.ungoverned(required.path);
    if (excluded === "worktree") continue;
    if (!inScope(required.path)) continue;
    if (repository.visibleSet.has(required.path)) continue;
    const ignoredBy = excludedBy(repository.ignoreRules, required.path)?.origin;
    if (ignoredBy !== undefined) {
      fail(
        "ignored_required_path",
        `${required.path} is required by the espalier and also ignored by ${ignoredBy}`,
        { path: required.path },
      );
    }
    builtin(required.path, "missing_required_file", "this file is required but does not exist", {});
  }

  const populated = new Map<string, number>();
  for (const file of allOwned) {
    for (const source of new Set(structuralChecks(file.rule, file.path, file.captures).map((entry) => entry.rule.modulePath))) {
      const key = JSON.stringify([path.posix.dirname(file.path), source]);
      populated.set(key, (populated.get(key) ?? 0) + 1);
    }
  }
  for (const collection of requiredEntries.collections) {
    if (repository.ungoverned(collection.path, true) === "worktree") continue;
    if (!inScope(collection.path)) continue;
    const directory = collection.path || ".";
    const minimum = collection.rule.module.minMatches ?? 1;
    if ((populated.get(JSON.stringify([directory, collection.rule.modulePath])) ?? 0) >= minimum) continue;
    builtin(directory, "missing_required_match",
      minimum === 1 ? `at least one file owned by ${collection.declared} is required` : `at least ${minimum} files owned by ${collection.declared} are required`, {
        declared: collection.declared,
        rule: collection.rule.modulePath,
        captures: collection.captures,
      });
  }

  const sources = snapshot(config.root, repository.visible);
  run.sources = sources;
  // Rules checked alone have no files, so no check runs and no addon is loaded.
  const prepared = repository.rulesOnly ? [] : await prepareAddons(config.addonPaths, sources, config.root);
  const jobs: Job[] = [];
  const invoke = invoker("lint", options.guidance);
  const aggregates = aggregatesOf(repository, allOwned, repository.visible);

  const pathsIntersect = (left: string, right: string): boolean =>
    left === "" ||
    right === "" ||
    left === right ||
    left.startsWith(`${right}/`) ||
    right.startsWith(`${left}/`);

  const reachesAggregate = (matches: readonly Match[], prefix: string): boolean =>
    scope === null || scope.some((entry) => matches.length === 0 ? pathsIntersect(entry, prefix) : matches.some((match) => pathsIntersect(entry, match.path)));
  const selects = ({ modulePath }: Invocation): boolean => options.rule === undefined || options.rule === modulePath;

  for (const file of owned) {
    const selected = fileInvocations(repository, file, invoke).filter(selects);
    if (selected.length > 0) jobs.push(selected);
  }
  // Scoped like an aggregate: a run that touches one member receives the whole group.
  const groups = groupsOf(allOwned);
  for (const group of groups.values()) {
    if (scope !== null && !group.matches.some((match) => inScope(match.path))) continue;
    const at = groupPath(group);
    const { matches } = group;
    // A group an abstract grouping does not see declared is reported where a
    // missing member would be: on the directory that holds it.
    if (group.grouping.abstract && !groupDeclared(group.chain, group.grouping, group.captures, group.directory)) {
      const name = groupName(group.rule.pattern.slice(group.rule.pattern.lastIndexOf("/") + 1), group.captures);
      builtin(at, "undeclared_instance",
        `the ${group.grouping.name} group \`${name}\` of the abstract grouping in \`${group.rule.pattern}\` is not declared; ${declareHint(groupModulePath(group.rule, group.grouping, group.captures), groupDeclarationLine(group.rule))}`,
        { contract: group.rule.pattern, group: group.grouping.name, captures: group.captures });
    }
    // A declaration that narrows a placeholder of its rule admits fewer of the
    // group's files than the rule does; each one it does not admit is
    // reported against it. docs/INSTANCES.MD "Narrowing a group".
    for (const declared of declaredGroups(group.grouping, group.directory, group.captures)) {
      if (!declared.narrows) continue;
      for (const match of matches) {
        if (!inScope(match.path) || admittedBy(declared, match)) continue;
        builtin(match.path, "outside_declared_group",
          `this file is in the ${group.grouping.name} group \`${declaredName(declared)}\`, whose declaration does not admit it; widen the declaration in \`${config.espalierRoot}/${declared.modulePath}\`, or rename the file`,
          { declared: declared.modulePath, group: group.grouping.name, captures: group.captures });
      }
    }
    const job = groupInvocations(group, matches, invoke).filter(selects);
    if (job.length > 0) jobs.push(job);
  }
  for (const required of requiredEntries.groups) {
    const directory = required.path === "" ? "." : required.path;
    if (repository.ungoverned(required.path, true) === "worktree" || !inScope(required.path)) continue;
    const id = JSON.stringify([directory, required.rule.modulePath, required.grouping.name, required.grouping.by.map((name) => required.instance.captures[name])]);
    // Only a file the declaration admits counts toward the group it requires.
    if (groups.get(id)?.matches.some((match) => admittedBy(required.instance, match)) === true) continue;
    const name = declaredName(required.instance);
    builtin(required.path === "" ? "." : `${required.path}/`, "missing_required_group",
      `the declared ${required.grouping.name} group \`${name}\` has no files here; it is declared in \`${config.espalierRoot}/${required.instance.modulePath}\``, {
        rule: required.rule.modulePath,
        group: required.grouping.name,
        captures: required.instance.captures,
        declared: required.instance.modulePath,
      });
  }

  for (const aggregate of aggregates.values()) {
    const matches = aggregateMatches(aggregate);
    if (!reachesAggregate(matches, aggregate.prefix)) continue;
    const job = aggregateInvocations(aggregate, matches, invoke).filter(selects);
    if (job.length > 0) jobs.push(job);
  }
  // What a change does to the last release, by the working tree's rules.
  // docs/RELEASES.MD.
  const releases = options.base !== undefined && checksReleases(espalier);
  let release: ReleaseFiles | undefined;
  if (releases && !repository.rulesOnly) {
    const last = await lastRelease(config, anchor === null ? null : { config: anchor.side.config, revision: options.base! });
    if ("none" in last) notices.push(`no release to compare with yet, so no beforeRelease ran: ${last.none}`);
    else release = { root: config.root, revision: last.commit, files: governedAt(repository, last.commit) };
  }
  const hooks = { guidance: options.guidance, rule: (modulePath: string) => options.rule === undefined || options.rule === modulePath, inScope, reachesAggregate };
  const compared = release === undefined ? [] : releaseInvocations(repository, repository.visible, null, release.files, hooks);
  if (!repository.rulesOnly) {
    const found: Finding[] = [];
    await runJobs({ root: config.root, addons: config.addonPaths, prepared, sources, ...(release === undefined ? {} : { release }) },
      [...jobs, ...compared.map((invocation) => [invocation])], limit,
      (issue, from) => { if (from === undefined) record(issue); else found.push({ issue, from: compared[from]! }); });
    if (found.length > 0) for (const issue of await notFoundAt(repository, options, limit, anchor, release!, found, notices)) record(issue);
  }

  run.inScope = inScope;
  // A rule may attach an issue to any path, so a marker's issue can come from
  // a rule invoked on another file. Only a run where every rule ran over every
  // file can say no rule reported it.
  run.complete = scope === null && options.rule === undefined;
  run.partial = scope === null || options.layer === true ? null : repository.rulesOnly ?
    `partial run: the rules alone were checked, as those of a base that others extend.${releases ? " No beforeRelease ran: it compares files, and runs in the projects on this base." : ""}` :
    `partial run: ${considered} of ${repository.visible.length} file${repository.visible.length === 1 ? "" : "s"} checked. A scoped run cannot tell you the repository conforms.`;
}

/**
 * The findings that the revision `--base` names does not hold, those of which
 * were approved when they came to be there. Only the modules that found something
 * are asked, all over the project, since a rule may report on any path. The
 * revision is a project of its own here, addons included, so nothing in the
 * answer comes from the working tree but the rules. What cannot be asked is
 * new: a rule that fails there, on files it was not written for, approves
 * nothing. docs/RELEASES.MD "Approval".
 */
async function notFoundAt(
  repository: Repository, options: LintOptions, limit: number, anchor: Base | null, release: ReleaseFiles, found: readonly Finding[], notices: string[],
): Promise<Issue[]> {
  const { config } = repository;
  const everything = newFindings(found);
  const base = options.base!;
  const commit = resolveRevision(config.root, base);
  if (!answersTo(config.root, commit, release.revision)) return everything;
  const objects = governedAt(repository, commit);
  const files = [...objects.keys()];
  const modules = new Set(found.map(({ issue }) => issue.rule));
  const invocations = releaseInvocations(repository, files, objects, release.files, {
    guidance: false, rule: (modulePath) => modules.has(modulePath), inScope: () => true, reachesAggregate: () => true,
  });
  if (invocations.length === 0) return everything;
  const before: Finding[] = [];
  const failed = new Set<string>();
  const copy = anchor === null ? copyAt(config.root, commit) : null;
  try {
    const root = copy?.root ?? anchor!.side.config.root;
    const sources = snapshot(root, files);
    await runJobs({ root, addons: config.addonPaths, prepared: await prepareAddons(config.addonPaths, sources, root), sources, release },
      invocations.map((invocation) => [invocation]), limit, (issue, from) => { if (from !== undefined) before.push({ issue, from: invocations[from]! }); },
      (cause) => void failed.add((cause as Error).message));
  } catch (cause) {
    if (!(cause instanceof OperationalError)) throw cause;
    failed.add(cause.message);
  } finally {
    copy?.dispose();
  }
  if (failed.size > 0) {
    notices.push(`what ${base} has already could not all be asked, so findings approved before it may be reported again: ${[...failed][0]!}${failed.size > 1 ? `, and ${failed.size - 1} more` : ""}`);
  }
  const now = judgedFiles(found).filter((file) => repository.visibleSet.has(file));
  return newFindings(found, before, judgedBy(hashFiles(config.root, now)), judgedBy(objects));
}
