// `espalier lint`. docs/cli/lint/README.MD.

import { statSync } from "node:fs";
import path from "node:path";
import { declaredGroups, groupDeclared, groupModulePath, groupName, isRecursiveReference, type Constraint, type GroupInstance, type StructuralRule } from "./compile.js";
import { loadConfig, type Config } from "./config.js";
import { fail, OperationalError } from "./errors.js";
import { startImplementations } from "./implementation.js";
import { prepareAddons, snapshot, type Invocation, type Job, type SourceSnapshot } from "./execution.js";
import { applyMarkers } from "./suppression.js";
import { jobLimit, runJobs, type Jobs } from "./workers.js";
import { admitConstraint, admissionGlobs, perInstance } from "./targets.js";
import { beneathContract, isDirectoryOwnership, isOwnership, requirements, resolveDirectory, structuralChecks, type CaptureValue, type UndeclaredDirectory, hasAppendOnly } from "./match.js";
import type { Issue, Reporter } from "./output.js";
import { eachChild } from "./nested.js";
import { matchSegment, segmentName, unquote } from "./pattern.js";
import { openConfig, type Repository } from "./repository.js";
import { excludedBy } from "./ignore.js";
import { guardedModules } from "./guardMarks.js";
import { appendOnlyViolations, baseRevisions, configViolation, frozenViolations, loadBase, lockViolations, madeSince, mainRevision, type Base } from "./locks.js";
import { resolveRevision } from "./git.js";

export interface LintOptions {
  cwd: string;
  config: string | undefined;
  paths: string[];
  rule: string | undefined;
  guidance: boolean;
  jobs?: Jobs;
  /** A git revision whose locks and frozen files the change is checked against. docs/LOCKS.MD. */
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
 * docs/LOCKS.MD "A change to a base".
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
  const implementations = startImplementations(config.layers.map((layer) => layer.rulesDir), config.addonPaths);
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
  const base = options.base!;
  const loaded: Base[] = [];
  const at = async (revision: string): Promise<Base | null> => {
    const read = await loadBase(config.root, revision, rulesAlone);
    if (read !== null) loaded.push(read);
    return read;
  };
  try {
    const anchor = await at(base);
    for (const revision of anchor === null ? [] : await baseRevisions(anchor, base, config.root)) {
      const side = revision === base ? anchor : await at(revision);
      const found = side === null ? null : await configViolation(side.side, config);
      if (found === null) continue;
      const { configFile, code, message, lockedBy } = found;
      const named = path.join(config.root, configFile);
      const inScope = options.paths.map((entry) => path.resolve(options.cwd, entry))
        .some((entry) => entry === named || named.startsWith(entry === path.sep ? entry : `${entry}${path.sep}`));
      if (options.paths.length === 0 || inScope) reporter.issue(finding(configFile, code, message, { lockedBy, base: revision }));
      return;
    }
  } catch (cause) {
    // The run already fails for the reason the caller reports.
    if (!(cause instanceof OperationalError)) throw cause;
  } finally {
    for (const read of loaded) read.dispose();
  }
}

/** An issue of espalier's own, which no rule module reported. */
const finding = (target: string, code: string, message: string, metadata: Record<string, unknown>, severity: "error" | "warning" = "error"): Issue => ({
  path: target, code, message, severity, rule: null, pattern: null, captures: {}, line: null, column: null, metadata, guidance: null,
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
  const { sources, inScope, complete, partial } = run as Collected;
  const issues = applyMarkers(held, sources, { inScope, complete });
  for (const issue of issues) reporter.issue(issue);
  if (partial !== null) reporter.warning(partial);
  return issues.some((issue) => issue.severity === "error") ? 1 : 0;
}

interface Collected {
  sources: SourceSnapshot;
  inScope: (target: string) => boolean;
  /** Every rule ran over every file, so an unused marker is really unused. */
  complete: boolean;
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
  const { config, espalier } = repository;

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

  const owned: {
    path: string; rule: StructuralRule; captures: Record<string, CaptureValue>; undeclared?: UndeclaredDirectory[];
    /** Beneath a recursive contract: the instance the file is in, and the directory holding the contract. */
    instance?: string; holder?: string; steps?: string[];
  }[] = [];
  const allOwned: typeof owned = [];

  let considered = 0;

  for (const target of repository.visible) {
    const found = repository.resolve(target);
    if (isOwnership(found)) {
      const file = {
        path: target, rule: found.rule, captures: found.captures,
        ...(found.undeclared === undefined ? {} : { undeclared: found.undeclared }),
        ...(found.instance === undefined ? {} : { instance: found.instance, holder: found.holder!, ...(found.steps === undefined ? {} : { steps: found.steps }) }),
      };
      allOwned.push(file);
      if (inScope(target)) owned.push(file);
      if (inScope(target)) considered += 1;
      continue;
    }
    if (!inScope(target)) continue;
    considered += 1;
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

  // A change is judged against its base revision, opt-in: the espalier by
  // the locks in force there, the files by what was frozen there, and the
  // append-only collections by what the main branch has too.
  // docs/LOCKS.MD "Checking against a base revision".
  if (options.base !== undefined) {
    const rulesAlone = ofTheRules(options, config);
    const loaded = new Map<string, Base | null>();
    const at = async (revision: string): Promise<Base | null> => {
      const commit = resolveRevision(config.root, revision);
      if (!loaded.has(commit)) loaded.set(commit, await loadBase(config.root, revision, rulesAlone));
      return loaded.get(commit)!;
    };
    try {
      const anchor = await at(options.base);
      const revisions = anchor === null ? [options.base] : await baseRevisions(anchor, options.base, config.root);
      // A finding against several bases is reported once, against the first
      // that shows it. docs/LOCKS.MD "Choosing the bases".
      const reported = new Set<string>();
      const once = (target: string, code: string, message: string, metadata: Record<string, unknown>, reaches = inScope(target)): void => {
        const key = `${code}\0${target}\0${String(metadata["added"] ?? "")}`;
        if (reported.has(key) || !reaches) return;
        reported.add(key);
        builtin(target, code, message, metadata);
      };
      for (const revision of revisions) {
        const base = await at(revision);
        if (base === null) continue;
        for (const violation of await lockViolations(base.side, { config, espalier })) {
          const { code, message, lockedBy } = violation;
          if ("configFile" in violation) once(violation.configFile, code, message, { lockedBy, base: revision });
          // A layer is named by its rules, and a helper they import is part of them wherever it lies.
          else if ("file" in violation) once(violation.file, code, message, { via: violation.file, modules: violation.modules, lockedBy, base: revision },
            inScope(violation.file) || (rulesAlone && violation.modules.some((module) => inScope(`${config.espalierRoot}/${module}`))));
          else once(`${config.espalierRoot}/${violation.module}`, code, message, { module: violation.module, lockedBy, base: revision });
        }
        for (const { path: file, frozenBy, deleted, added } of frozenViolations(base, repository, config.root)) {
          once(file, "frozen_file_changed", added
            ? `this file joins what ${frozenBy} froze, and is new since ${revision}; adding to it needs explicit authorization`
            : `this file is frozen by ${frozenBy} and ${deleted ? "was removed" : "changed"} since ${revision}; changing it needs explicit authorization`,
          { frozenBy, deleted, added, base: revision });
        }
      }
      // The rules at both ends count, so dropping the collection or the key in
      // one change does not end the comparison.
      const { main } = config.lint.main === null && anchor !== null ? anchor.side.config.lint : config.lint;
      if (!rulesAlone && (main !== null || hasAppendOnly(espalier) || (anchor !== null && hasAppendOnly(anchor.side.espalier)))) {
        // Main says which members are old, and each revision whether one changed since.
        const fork = mainRevision(config.root, main);
        const old = await at(fork);
        const changes = old === null ? [] : appendOnlyViolations(old, repository, config.root);
        for (const revision of revisions) {
          for (const { path: file, unit, by, deleted, added } of madeSince(config.root, revision, fork, changes)) {
            const member = unit === "file" ? "this file is" : `this file ${added ? "joins" : "is in"} a ${unit} that is`;
            once(file, "append_only_changed",
              `${member} on ${main} already, and ${by} is append-only: ${added ? `a ${unit} there takes no new file` : `it ${deleted ? "was removed or renamed" : "changed"} since ${revision}`}; add a new ${unit} instead, or have this change approved`,
              { appendOnlyBy: by, unit, deleted, added, main, base: revision });
          }
        }
      }
    } finally {
      for (const base of loaded.values()) base?.dispose();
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
  const checkFiles = (module: StructuralRule["module"], modulePath: string): string[] => {
    if (module.checks !== undefined) return module.checks.map((entry) => entry.file);
    if (module.lint === undefined) return [];
    const fallback = module.sources?.at(-1)?.file ?? path.join(config.root, config.espalierRoot, modulePath);
    return [fallback];
  };
  const invocation = (
    modulePath: string, moduleFile: string, module: StructuralRule["module"], pattern: string,
    target: string, captures: Record<string, CaptureValue>,
  ): Invocation => ({
    modulePath, moduleFile, pattern, path: target, captures,
    guidance: options.guidance ? module.guidance : null,
    description: module.description, referenceImplementation: module.referenceImplementation,
  });
  const invocationsFor = (
    modulePath: string, module: StructuralRule["module"], pattern: string,
    target: string, captures: Record<string, CaptureValue>,
  ): Invocation[] =>
    checkFiles(module, modulePath).map((moduleFile) =>
      invocation(modulePath, moduleFile, module, pattern, target, captures));

  interface AggregateInvocation {
    modulePath: string;
    module: StructuralRule["module"];
    constraints: Constraint[];
    matches: Map<string, { path: string; captures: Record<string, CaptureValue> }>;
    prefix: string;
    /** Beneath a recursive contract, the instance this invocation checks. */
    instance?: string;
  }

  // An aggregate runs once per module, or, beneath a recursive contract, once
  // per instance with that instance's own files. docs/MATCHING.MD
  // "Constraints beneath the contract".
  const aggregates = new Map<string, AggregateInvocation>();
  const recursiveAggregates = new Map<string, Constraint[]>();
  for (const constraint of espalier.constraints) {
    if (!constraint.module.aggregate) continue;
    if (perInstance(constraint)) {
      recursiveAggregates.set(constraint.modulePath, [...(recursiveAggregates.get(constraint.modulePath) ?? []), constraint]);
      continue;
    }
    let aggregate = aggregates.get(constraint.modulePath);
    if (aggregate === undefined) {
      const fixed: string[] = [];
      for (const segment of constraint.directory) {
        if (segment.dynamic || segment.resolved) break;
        fixed.push(segmentName(segment));
      }
      aggregate = {
        modulePath: constraint.modulePath,
        module: constraint.module,
        constraints: [],
        matches: new Map(),
        prefix: fixed.join("/"),
      };
      aggregates.set(constraint.modulePath, aggregate);
    }
    aggregate.constraints.push(constraint);
  }
  const instanceAggregate = (constraints: Constraint[], instance: string): AggregateInvocation => {
    const first = constraints[0]!;
    const key = JSON.stringify([first.modulePath, instance]);
    let aggregate = aggregates.get(key);
    if (aggregate === undefined) {
      aggregate = { modulePath: first.modulePath, module: first.module, constraints, matches: new Map(), prefix: instance, instance };
      aggregates.set(key, aggregate);
    }
    return aggregate;
  };
  // Every instance present: each directory the contract's files occupy, and
  // each declared instance that holds anything. A path directory is none.
  for (const constraints of recursiveAggregates.values()) {
    for (const file of allOwned) {
      const instance = beneathContract(constraints[0]!, file);
      if (instance !== null) instanceAggregate(constraints, instance.path);
    }
    for (const [at, step] of espalier.steps) {
      // A declared instance of the contract, not of one of its children.
      if (!step.declared || step.child !== undefined) continue;
      const real = at.split("/").map(unquote).join("/");
      if (!repository.visible.some((candidate) => candidate.startsWith(`${real}/`))) continue;
      const found = resolveDirectory(espalier, real);
      if (!isDirectoryOwnership(found) || found.instance !== real) continue;
      if (beneathContract(constraints[0]!, found) !== null) instanceAggregate(constraints, real);
    }
    // The directory holding a `(0..)` contract, declared an instance of it.
    // docs/INSTANCES.MD "Declaring the parent".
    for (const [at, doc] of espalier.nodes) {
      if (doc.instanceOf === undefined || !isRecursiveReference(doc.instanceOf) || espalier.steps.has(at)) continue;
      const real = at.split("/").filter(Boolean).map(unquote).join("/");
      if (!repository.visible.some((candidate) => real === "" || candidate.startsWith(`${real}/`))) continue;
      const found = resolveDirectory(espalier, real);
      if (!isDirectoryOwnership(found) || found.node.declaredLevel === undefined) continue;
      if (beneathContract(constraints[0]!, { instance: real, holder: real }) !== null) instanceAggregate(constraints, real);
    }
  }

  for (const file of allOwned) {
    for (const aggregate of aggregates.values()) {
      if (aggregate.instance !== undefined && file.instance !== aggregate.instance) continue;
      for (const constraint of aggregate.constraints) {
        const captures = admitConstraint(constraint, file.path, file);
        if (captures === null) continue;
        aggregate.matches.set(file.path, { path: file.path, captures });
        break;
      }
    }
  }

  const pathsIntersect = (left: string, right: string): boolean =>
    left === "" ||
    right === "" ||
    left === right ||
    left.startsWith(`${right}/`) ||
    right.startsWith(`${left}/`);

  const aggregateInScope = (aggregate: AggregateInvocation): boolean =>
    scope === null ||
    scope.some((entry) => {
      if (aggregate.matches.size === 0) return pathsIntersect(entry, aggregate.prefix);
      return [...aggregate.matches.keys()].some((target) => pathsIntersect(entry, target));
    });

  const applicable = (target: (typeof owned)[number]): { constraint: Constraint; captures: Record<string, CaptureValue> }[] =>
    espalier.constraints.flatMap((constraint) => {
      if (constraint.module.aggregate) return [];
      const captures = admitConstraint(constraint, target.path, target);
      return captures === null ? [] : [{ constraint, captures }];
    });

  for (const file of owned) {
    const job: Job = structuralChecks(file.rule, file.path, file.captures).flatMap(({ rule, captures }) =>
      invocationsFor(rule.modulePath, rule.module, rule.pattern, file.path, captures));
    for (const { constraint, captures } of applicable(file)) {
      job.push(...invocationsFor(constraint.modulePath, constraint.module, constraint.pattern, file.path, captures));
    }
    const selected = job.filter((item) => options.rule === undefined || options.rule === item.modulePath);
    if (selected.length > 0) jobs.push(selected);
  }
  // docs/cli/lint/README.MD "Groupings". A group is induced by the files that
  // exist, so it is never empty, and it is scoped like an aggregate: a run
  // that touches one member receives the whole group.
  interface GroupInvocation {
    rule: StructuralRule;
    grouping: StructuralRule["module"]["groups"][number];
    directory: string;
    captures: Record<string, CaptureValue>;
    /** The rules that check its members, contract first. */
    chain: StructuralRule[];
    matches: { path: string; captures: Record<string, CaptureValue> }[];
  }
  const groups = new Map<string, GroupInvocation>();
  for (const file of allOwned) {
    const directory = path.posix.dirname(file.path);
    const checks = structuralChecks(file.rule, file.path, file.captures);
    for (const { rule, captures } of checks) {
      for (const grouping of rule.module.groups) {
        const key = Object.fromEntries(grouping.by.map((name) => [name, captures[name]!]));
        const id = JSON.stringify([directory, rule.modulePath, grouping.name, grouping.by.map((name) => captures[name])]);
        let group = groups.get(id);
        if (group === undefined) {
          group = { rule, grouping, directory: directory === "." ? "" : directory, captures: key, chain: checks.map((check) => check.rule), matches: [] };
          groups.set(id, group);
        }
        group.matches.push({ path: file.path, captures });
      }
    }
  }
  for (const group of groups.values()) {
    if (scope !== null && !group.matches.some((match) => inScope(match.path))) continue;
    const at = group.directory === "" ? "." : `${group.directory}/`;
    const matches = group.matches.sort((left, right) => left.path.localeCompare(right.path));
    // A group an abstract grouping does not see declared is reported where a
    // missing member would be: on the directory that holds it.
    if (group.grouping.abstract && !groupDeclared(group.chain, group.grouping, group.captures, group.directory)) {
      const name = groupName(group.rule.pattern.slice(group.rule.pattern.lastIndexOf("/") + 1), group.captures);
      builtin(at, "undeclared_instance",
        `the ${group.grouping.name} group \`${name}\` of the abstract grouping in \`${group.rule.pattern}\` is not declared; ${declareHint(groupModulePath(group.rule, group.grouping, group.captures))}`,
        { contract: group.rule.pattern, group: group.grouping.name, captures: group.captures });
    }
    const job: Job = [];
    if (options.rule === undefined || options.rule === group.rule.modulePath) {
      const groupFiles = group.grouping.checks !== undefined
        ? group.grouping.checks.map((entry) => entry.file)
        : [group.rule.module.sources?.at(-1)?.file ?? path.join(config.root, config.espalierRoot, group.rule.modulePath)];
      for (const moduleFile of groupFiles) {
        job.push({
          ...invocation(group.rule.modulePath, moduleFile, group.rule.module, group.rule.pattern, at, group.captures),
          guidance: options.guidance ? group.grouping.guidance : null,
          description: group.grouping.description,
          group: group.grouping.name,
          matches,
        });
      }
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
    // A declared group's own check runs beside the grouping's, over the same
    // members; a group the contract and the instance both declare runs both.
    for (const declared of declaredGroups(group.grouping, group.directory, group.captures)) {
      if (declared.module.lint === undefined || (options.rule !== undefined && options.rule !== declared.modulePath)) continue;
      for (const moduleFile of checkFiles(declared.module, declared.modulePath)) {
        job.push({
          ...invocation(declared.modulePath, moduleFile, declared.module, declared.pattern, at, group.captures),
          group: group.grouping.name,
          declaredGroup: true,
          matches,
        });
      }
    }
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
    if (options.rule !== undefined && options.rule !== aggregate.modulePath) continue;
    if (!aggregateInScope(aggregate)) continue;
    const patterns = [...new Set(aggregate.constraints.flatMap((constraint) => admissionGlobs(constraint, aggregate.instance ?? null)))].sort();
    const target = aggregate.prefix === "" ? "." : `${aggregate.prefix}/`;
    const aggJobs = checkFiles(aggregate.module, aggregate.modulePath).map((moduleFile) => ({
      ...invocation(aggregate.modulePath, moduleFile, aggregate.module, aggregate.constraints[0]!.pattern, target, {}),
      patterns,
      matches: [...aggregate.matches.values()].sort((left, right) => left.path.localeCompare(right.path)),
    }));
    if (aggJobs.length > 0) jobs.push(aggJobs);
  }
  if (!repository.rulesOnly) await runJobs({ root: config.root, addons: config.addonPaths, prepared, sources }, jobs, limit, record);

  run.inScope = inScope;
  // A rule may attach an issue to any path, so a marker's issue can come from
  // a rule invoked on another file. Only a run where every rule ran over every
  // file can say no rule reported it.
  run.complete = scope === null && options.rule === undefined;
  run.partial = scope === null || options.layer === true ? null : repository.rulesOnly ?
    "partial run: the rules alone were checked, as those of a base that others extend." :
    `partial run: ${considered} of ${repository.visible.length} file${repository.visible.length === 1 ? "" : "s"} checked. A scoped run cannot tell you the repository conforms.`;
}
