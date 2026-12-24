// The programmatic surface. docs/API.MD.
//
// The CLI writes issues to a stream and returns an exit code; this returns the
// issues. That is the whole difference, and it is what makes rule modules
// testable without espalier owning a test framework.

import path from "node:path";
import { renderRuleText, type RuleGuidanceContext, type RuleModule } from "./compile.js";
import { createEmit } from "./context.js";
import { fail, OperationalError } from "./errors.js";
import { matchGlob } from "./files.js";
import { lint as runLint } from "./lint.js";
import type { CaptureValue } from "./match.js";
import type { Issue, Reporter } from "./output.js";
import type { Jobs } from "./workers.js";
export type { DirectoryGuidanceContext, RuleGuidanceContext } from "./compile.js";
export type { Jobs } from "./workers.js";
export type { PrepareContext } from "./execution.js";
import { templateDefinitionProblem } from "./template.js";

export type { Issue } from "./output.js";
export type { CaptureValue } from "./match.js";
export { OperationalError } from "./errors.js";
export {
  createAggregateLinter,
  createAggregateReleaseCheck,
  createGroupLinter,
  createGroupReleaseCheck,
  createLinter,
  createReleaseCheck,
  type AggregateLintContext,
  type AggregateLinter,
  type AggregateReadFile,
  type AggregateReleaseCheck,
  type AggregateReleaseContext,
  type EmitIssue,
  type EmitReleaseIssue,
  type GroupLintContext,
  type GroupLinter,
  type GroupReleaseCheck,
  type GroupReleaseContext,
  type LintContext,
  type Linter,
  type LintIssue,
  type LintMatch,
  type ListFiles,
  type ReadFile,
  type ReleaseCheck,
  type ReleaseContext,
  type ReleaseIssue,
  type Released,
  type ReleasedMatches,
} from "./linter.js";
export {
  createTemplate,
  type FlagTemplateOption,
  type StringTemplateOption,
  type TemplateArguments,
  type TemplateContext,
  type TemplateDefinition,
  type TemplateOption,
  type TemplateResult,
  type TemplateSchema,
} from "./template.js";

export interface CheckOptions {
  /** Where config discovery starts. */
  cwd: string;
  config?: string;
  /** Limit the run to these paths. Defaults to every visible file. */
  paths?: string[];
  /** Run one rule module only, by espalier-relative path. */
  rule?: string;
  /** Maximum lint workers; defaults to each project's lint.jobs setting. */
  jobs?: Jobs;
  /** A git revision the change is checked against, for what needed approval there and what is new since it. docs/APPROVAL.MD, docs/RELEASES.MD. */
  base?: string;
}

/**
 * Collects instead of printing. The exit code and the partial-run warning are
 * both ways of saying something to a person through a stream; a caller holding
 * the issues can decide for itself.
 */
function collector(into: Issue[], failures: OperationalError[]): Reporter {
  return {
    issue: (issue) => void into.push(issue),
    warning: () => {},
    // A child espalier's failure arrives here rather than being thrown, so that
    // its siblings still run. It is held and raised once they have: a caller
    // holding issues from a run where one espalier never compiled would have no
    // way to know which half of the repository the answer covers.
    failure: (code, message, detail, espalier) =>
      void failures.push(
        new OperationalError(code, espalier == null ? message : `${espalier}: ${message}`, detail),
      ),
    explanation: () => {},
    help: () => {},
    preview: () => {},
    record: () => {},
    buildComplete: () => {},
    finish: () => {},
  };
}

/** Runs the same lint the CLI runs, over a real repository. docs/API.MD. */
export async function check(options: CheckOptions): Promise<Issue[]> {
  if ("cache" in options) fail("invalid_check_options", "cache is not supported; use jobs to control parallel execution");
  const issues: Issue[] = [];
  const failures: OperationalError[] = [];
  await runLint(
    {
      cwd: options.cwd,
      config: options.config,
      paths: options.paths ?? [],
      rule: options.rule,
      guidance: true,
      jobs: options.jobs,
      ...(options.base === undefined ? {} : { base: options.base }),
    },
    collector(issues, failures),
  );
  if (failures[0] !== undefined) throw failures[0];
  return issues;
}

/** What the helpers below share. */
interface Context {
  /** Absolute path to the governed project root. Defaults to `process.cwd()`. */
  root?: string;
  /** The declaration recorded on issues. Defaults to the path issues are reported on. */
  pattern?: string;
  /** A virtual repository backing both `read` and `files`. */
  tree?: Record<string, string>;
  files?: (pattern: string) => Promise<string[]>;
  addons?: Record<string, unknown>;
  /** The module path to record on emitted issues. */
  rule?: string | null;
}

/** The last release, as a test gives it. With it, a helper runs `beforeRelease` in place of `lint`. */
export interface ReleasedContext {
  /** The files the release holds. */
  tree: Record<string, string>;
  /** Defaults to `released`. */
  revision?: string;
}

export interface RuleContext extends Context {
  /** Required for function-valued rule prose or descriptions; separate from the lint match. */
  guidance?: RuleGuidanceContext;
  /** The file being linted. */
  path: string;
  captures?: Record<string, CaptureValue>;
  read?: (path?: string) => Promise<string>;
  /** Runs `beforeRelease`: `change` is told from the two trees, and nothing runs where the file is the same in both. */
  released?: ReleasedContext;
}

export interface AggregateMatch {
  path: string;
  captures?: Record<string, CaptureValue>;
}

export interface ReleasedMatchesContext extends ReleasedContext {
  /** What the constraint or the group matched in the release. */
  matches: AggregateMatch[];
}

export interface AggregateRuleContext extends Context {
  /** Required for function-valued rule prose or descriptions; no match represents the group. */
  guidance?: RuleGuidanceContext;
  matches: AggregateMatch[];
  /** Admission globs. Defaults to the recursive all-files glob. */
  patterns?: string[];
  /** Default path for emitted issues. Defaults to `.`. */
  at?: string;
  read?: (path: string) => Promise<string>;
  released?: ReleasedMatchesContext;
}

export interface GroupRuleContext extends Context {
  /** The grouping to run, by its name in `groups`. */
  group: string;
  /** The values of the `by` captures the members share. */
  captures?: Record<string, CaptureValue>;
  matches: AggregateMatch[];
  /** Default path for emitted issues. Defaults to `.`. */
  at?: string;
  read?: (path: string) => Promise<string>;
  released?: ReleasedMatchesContext;
}

function validateTargets(targets: unknown, caller: string): void {
  if (
    targets !== undefined &&
    (!Array.isArray(targets) ||
      targets.length === 0 ||
      targets.some(
        (target) =>
          typeof target !== "string" ||
          target.length === 0 ||
          target.startsWith("!") ||
          target.startsWith("/") ||
          target.split("/").includes(".."),
      ))
  ) {
    fail(
      "module_invalid_export",
      `${caller}: \`targets\` must be a non-empty array of non-empty relative positive glob strings`,
    );
  }
}

function validateTemplate(template: unknown, caller: string): void {
  if (template === undefined) return;
  const problem = templateDefinitionProblem(template);
  if (problem !== null) {
    fail("module_invalid_export", `${caller}: \`template\` ${problem}`);
  }
}

type Check = "lint" | "beforeRelease";

function validateModule(module: RuleModule, caller: string): void {
  if (module === null || typeof module !== "object") fail("module_invalid_export", `${caller} expects a rule module`);
  if ("unobservedImplementationDependencies" in module) fail("module_invalid_export", "unobservedImplementationDependencies is not supported");
}

/** Both checks of a module or a grouping; `which` is the one that runs. */
function checkOf(owner: { lint?: unknown; beforeRelease?: unknown }, which: Check, invalid: (key: Check) => string): ((context: unknown) => unknown) | undefined {
  for (const key of ["lint", "beforeRelease"] as const) {
    if (owner[key] !== undefined && typeof owner[key] !== "function") fail("module_invalid_export", invalid(key));
  }
  return owner[which] as ((context: unknown) => unknown) | undefined;
}

/** `read` and `files` over a tree of plain data. */
function over(tree: Record<string, string>, whose: string, called = "the supplied tree"): { read: (target: string) => Promise<string>; files: (pattern: string) => Promise<string[]> } {
  return {
    // A rule reading a file it was not given gets `read_failed` rather than an
    // empty string: a test that silently linted nothing is the failure mode
    // this exists to prevent.
    async read(target) {
      const contents = Object.hasOwn(tree, target) ? tree[target] : undefined;
      if (contents === undefined) fail("read_failed", `${whose}: could not read "${target}": not in ${called}`);
      return contents;
    },
    files: async (pattern) => Object.keys(tree).filter((target) => matchGlob(pattern, target)).sort(),
  };
}

const sorted = (matches: readonly AggregateMatch[]): { path: string; captures: Record<string, CaptureValue> }[] => matches
  .map((match) => ({ path: match.path, captures: match.captures ?? {} }))
  .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));

/** The second side of a `beforeRelease` over many files. */
function releasedMatches(released: ReleasedMatchesContext | undefined, whose: string): Record<string, unknown> {
  return released === undefined ? {} : { released: { revision: released.revision ?? "released", ...over(released.tree, whose, "the released tree"), matches: sorted(released.matches) } };
}

/**
 * Runs one module's `lint` against a context you supply, or, with `released`,
 * its `beforeRelease`. No config, no espalier tree, no repository on disk: a
 * module's position in the tree is the matcher's business, pinned by
 * conformance fixtures rather than by unit tests.
 */
export async function runRule(module: RuleModule, context: RuleContext): Promise<Issue[]> {
  validateModule(module, "runRule");
  const { released } = context;
  const check = checkOf(module, released === undefined ? "lint" : "beforeRelease", (key) => `\`${key}\` must be a function`);
  validateTargets(module.targets, "runRule");
  validateTemplate(module.template, "runRule");
  if (module.aggregate !== undefined && typeof module.aggregate !== "boolean") {
    fail("module_invalid_export", "`aggregate` must be a boolean");
  }
  if (module.aggregate === true) {
    fail("module_invalid_export", "runRule cannot run an aggregate constraint; use runAggregate");
  }

  const modulePath = context.rule ?? null;
  const whose = modulePath ?? "rule";
  const tree = context.tree ?? {};
  const here = over(tree, whose);
  const issues: Issue[] = [];

  const { emit, settle } = createEmit({
    modulePath,
    pattern: context.pattern ?? context.path,
    path: context.path,
    captures: context.captures ?? {},
    guidance: await renderRuleText(module.guidance, context.guidance, whose),
    description: await renderRuleText(module.description, context.guidance, whose, "description"),
    referenceImplementation:
      typeof module.referenceImplementation === "string"
        ? module.referenceImplementation
        : null,
    ...(released === undefined ? {} : { approvable: true }),
    record: (issue) => void issues.push(issue),
  });

  if (check === undefined) return issues;
  let side = {};
  if (released !== undefined) {
    const [now, was] = [tree, released.tree].map((files) => Object.hasOwn(files, context.path) ? files[context.path] : undefined);
    // The runner asks nothing of a file that is as it was.
    if (now === was) return issues;
    const there = over(released.tree, whose, "the released tree");
    side = {
      change: was === undefined ? "added" : now === undefined ? "deleted" : "modified",
      released: { revision: released.revision ?? "released", files: there.files, read: (where?: string) => there.read(where ?? context.path) },
    };
  }
  try {
    await check({
      root: context.root ?? process.cwd(),
      path: context.path,
      pattern: context.pattern ?? context.path,
      captures: context.captures ?? {},
      read: context.read ?? ((where?: string) => here.read(where ?? context.path)),
      files: context.files ?? here.files,
      emit,
      addons: context.addons ?? {},
      ...side,
    });
  } catch (cause) {
    if (cause instanceof OperationalError) throw cause;
    // A rule that throws is a bug in the rule, not a finding about the
    // repository — the same judgement the runner makes.
    fail("rule_threw", `${whose} threw while linting ${context.path}: ${(cause as Error).message}`);
  }

  settle();
  return issues;
}

/** Runs one aggregate constraint against a complete match set supplied by a test. */
export async function runAggregate(
  module: RuleModule,
  context: AggregateRuleContext,
): Promise<Issue[]> {
  validateModule(module, "runAggregate");
  const { released } = context;
  const check = checkOf(module, released === undefined ? "lint" : "beforeRelease", (key) => `\`${key}\` must be a function`);
  validateTargets(module.targets, "runAggregate");
  validateTemplate(module.template, "runAggregate");
  if (module.template !== undefined) {
    fail(
      "module_invalid_export",
      "runAggregate: `template` has no meaning on a constraint; templates create structurally owned files",
    );
  }
  if (module.aggregate !== true) {
    fail("module_invalid_export", "runAggregate expects a module exporting `aggregate = true`");
  }

  const modulePath = context.rule ?? null;
  const whose = modulePath ?? "rule";
  const here = over(context.tree ?? {}, whose);
  const at = context.at ?? ".";
  const pattern = context.pattern ?? at;
  const issues: Issue[] = [];
  const { emit, settle } = createEmit({
    modulePath,
    pattern,
    path: at,
    captures: {},
    guidance: await renderRuleText(module.guidance, context.guidance, whose),
    description: await renderRuleText(module.description, context.guidance, whose, "description"),
    referenceImplementation:
      typeof module.referenceImplementation === "string"
        ? module.referenceImplementation
        : null,
    ...(released === undefined ? {} : { approvable: true }),
    record: (issue) => void issues.push(issue),
  });

  if (check === undefined) return issues;
  try {
    await check({
      root: context.root ?? process.cwd(),
      matches: sorted(context.matches),
      patterns: context.patterns ?? ["**/*"],
      read: context.read ?? here.read,
      files: context.files ?? here.files,
      emit,
      addons: context.addons ?? {},
      ...releasedMatches(released, whose),
    });
  } catch (cause) {
    if (cause instanceof OperationalError) throw cause;
    fail("rule_threw", `${whose} threw while linting aggregate ${pattern}: ${(cause as Error).message}`);
  }

  settle();
  return issues;
}

/**
 * Runs one grouping of a dynamic structural rule over the members a test
 * supplies, or a declared group's own check, given the module that declares
 * the group and the grouping's name. docs/API.MD "runGroup".
 */
export async function runGroup(module: RuleModule, context: GroupRuleContext): Promise<Issue[]> {
  validateModule(module, "runGroup");
  let grouping: unknown;
  if (module.instanceOf !== undefined) {
    // A declared group carries its prose and check at the top level.
    grouping = module;
  } else {
    const groups = module.groups;
    if (groups === null || typeof groups !== "object" || Array.isArray(groups)) {
      fail("module_invalid_export", "runGroup expects a module exporting `groups`, or one declaring a group with `instanceOf`");
    }
    grouping = (groups as Record<string, unknown>)[context.group];
  }
  const where = module.instanceOf !== undefined ? "the declared group" : `\`groups.${context.group}\``;
  if (grouping === null || typeof grouping !== "object") {
    fail("module_invalid_export", `runGroup: ${where} must be a grouping`);
  }
  const { released } = context;
  const { description, guidance } = grouping as { description?: unknown; guidance?: unknown };
  const check = checkOf(grouping as { lint?: unknown; beforeRelease?: unknown }, released === undefined ? "lint" : "beforeRelease", (key) => `runGroup: ${where}'s ${key} must be a function`);
  if ((description !== undefined && typeof description !== "string") || (guidance !== undefined && typeof guidance !== "string")) {
    fail("module_invalid_export", `runGroup: ${where}'s description and guidance must be strings`);
  }
  validateTemplate(module.template, "runGroup");

  const modulePath = context.rule ?? null;
  const whose = modulePath ?? "rule";
  const here = over(context.tree ?? {}, whose);
  const at = context.at ?? ".";
  const pattern = context.pattern ?? at;
  const captures = context.captures ?? {};
  const issues: Issue[] = [];
  const { emit, settle } = createEmit({
    modulePath,
    pattern,
    path: at,
    captures,
    guidance: (guidance as string | undefined) ?? "",
    description: (description as string | undefined) ?? null,
    referenceImplementation:
      typeof module.referenceImplementation === "string"
        ? module.referenceImplementation
        : null,
    group: context.group,
    ...(released === undefined ? {} : { approvable: true }),
    record: (issue) => void issues.push(issue),
  });

  if (check === undefined) return issues;
  try {
    await check({
      root: context.root ?? process.cwd(), group: context.group, path: at, pattern, captures, matches: sorted(context.matches),
      read: context.read ?? here.read, files: context.files ?? here.files, emit, addons: context.addons ?? {}, ...releasedMatches(released, whose),
    });
  } catch (cause) {
    if (cause instanceof OperationalError) throw cause;
    fail("rule_threw", `${whose} threw while linting group ${context.group} at ${at}: ${(cause as Error).message}`);
  }

  settle();
  return issues;
}
