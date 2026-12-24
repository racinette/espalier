// Which checks an espalier runs, and over what: one for each owned file, one
// for each aggregate constraint, and one for each group.
// docs/cli/lint/README.MD, docs/MATCHING.MD "Constraints beneath the contract".
//
// Everything here is asked of a set of paths and never of the working tree, so
// `beforeRelease` reads the last release by the same rules. docs/RELEASES.MD.

import path from "node:path";
import { declaredGroups, isRecursiveReference, type Constraint, type LoadedModule, type StructuralRule } from "./compile.js";
import type { Invocation } from "./execution.js";
import { beneathContract, isDirectoryOwnership, isOwnership, resolveDirectory, structuralChecks, type CaptureValue, type UndeclaredDirectory } from "./match.js";
import { segmentName, unquote } from "./pattern.js";
import type { Repository } from "./repository.js";
import { admissionGlobs, admitConstraint, perInstance } from "./targets.js";

export interface OwnedFile {
  path: string;
  rule: StructuralRule;
  captures: Record<string, CaptureValue>;
  undeclared?: UndeclaredDirectory[];
  /** Beneath a recursive contract: the instance the file is in, and the directory holding the contract. */
  instance?: string;
  holder?: string;
  steps?: string[];
}

export interface Match { path: string; captures: Record<string, CaptureValue> }

/** A file as its rule owns it, or null where no rule does. */
export function ownedFile(repository: Repository, target: string): OwnedFile | null {
  const found = repository.resolve(target);
  if (!isOwnership(found)) return null;
  return {
    path: target, rule: found.rule, captures: found.captures,
    ...(found.undeclared === undefined ? {} : { undeclared: found.undeclared }),
    ...(found.instance === undefined ? {} : { instance: found.instance, holder: found.holder!, ...(found.steps === undefined ? {} : { steps: found.steps }) }),
  };
}

/** Which of a module's checks an invocation runs. */
export type Hook = "lint" | "beforeRelease";

/** The files whose hook of this kind runs for a module or a grouping, base to local. */
export const hookFiles = ({ checks }: Pick<LoadedModule, "checks">, hook: Hook): string[] =>
  (checks ?? []).filter((check) => check[hook] !== undefined).map((check) => check.file);

/** Builds the invocations of a module's hook, one for each layer that has it. */
export type Invoker = (modulePath: string, module: LoadedModule, pattern: string, target: string, captures: Record<string, CaptureValue>) => Invocation[];

export function invoker(hook: Hook, guidance: boolean): Invoker {
  return (modulePath, module, pattern, target, captures) => hookFiles(module, hook).map((moduleFile) => ({
    modulePath, moduleFile, pattern, path: target, captures,
    guidance: guidance ? module.guidance : null,
    description: module.description, referenceImplementation: module.referenceImplementation,
  }));
}

/** What runs once for a file: its rule's checks, contract first, then the constraints that select it. */
export function fileInvocations({ espalier }: Repository, file: OwnedFile, invoke: Invoker): Invocation[] {
  return [
    ...structuralChecks(file.rule, file.path, file.captures).flatMap(({ rule, captures }) =>
      invoke(rule.modulePath, rule.module, rule.pattern, file.path, captures)),
    ...espalier.constraints.flatMap((constraint) => {
      if (constraint.module.aggregate) return [];
      const captures = admitConstraint(constraint, file.path, file);
      return captures === null ? [] : invoke(constraint.modulePath, constraint.module, constraint.pattern, file.path, captures);
    }),
  ];
}

export interface Aggregate {
  modulePath: string;
  module: LoadedModule;
  constraints: Constraint[];
  matches: Map<string, Match>;
  prefix: string;
  /** Beneath a recursive contract, the instance this invocation checks. */
  instance?: string;
}

/**
 * An aggregate runs once per module, or, beneath a recursive contract, once
 * per instance with that instance's own files. docs/MATCHING.MD
 * "Constraints beneath the contract".
 */
export function aggregatesOf({ espalier }: Repository, files: readonly OwnedFile[], visible: readonly string[]): Map<string, Aggregate> {
  const aggregates = new Map<string, Aggregate>();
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
  const instanceAggregate = (constraints: Constraint[], instance: string): void => {
    const first = constraints[0]!;
    const key = JSON.stringify([first.modulePath, instance]);
    if (!aggregates.has(key)) aggregates.set(key, { modulePath: first.modulePath, module: first.module, constraints, matches: new Map(), prefix: instance, instance });
  };
  // Every instance present: each directory the contract's files occupy, and
  // each declared instance that holds anything. A path directory is none.
  for (const constraints of recursiveAggregates.values()) {
    for (const file of files) {
      const instance = beneathContract(constraints[0]!, file);
      if (instance !== null) instanceAggregate(constraints, instance.path);
    }
    for (const [at, step] of espalier.steps) {
      // A declared instance of the contract, not of one of its children.
      if (!step.declared || step.child !== undefined) continue;
      const real = at.split("/").map(unquote).join("/");
      if (!visible.some((candidate) => candidate.startsWith(`${real}/`))) continue;
      const found = resolveDirectory(espalier, real);
      if (!isDirectoryOwnership(found) || found.instance !== real) continue;
      if (beneathContract(constraints[0]!, found) !== null) instanceAggregate(constraints, real);
    }
    // The directory holding a `(0..)` contract, declared an instance of it.
    // docs/INSTANCES.MD "Declaring the parent".
    for (const [at, doc] of espalier.nodes) {
      if (doc.instanceOf === undefined || !isRecursiveReference(doc.instanceOf) || espalier.steps.has(at)) continue;
      const real = at.split("/").filter(Boolean).map(unquote).join("/");
      if (!visible.some((candidate) => real === "" || candidate.startsWith(`${real}/`))) continue;
      const found = resolveDirectory(espalier, real);
      if (!isDirectoryOwnership(found) || found.node.declaredLevel === undefined) continue;
      if (beneathContract(constraints[0]!, { instance: real, holder: real }) !== null) instanceAggregate(constraints, real);
    }
  }

  for (const file of files) {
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
  return aggregates;
}

const byPath = (left: Match, right: Match): number => left.path.localeCompare(right.path);

export const aggregateMatches = (aggregate: Aggregate | undefined): Match[] => [...(aggregate?.matches.values() ?? [])].sort(byPath);

export function aggregateInvocations(aggregate: Aggregate, matches: Match[], invoke: Invoker): Invocation[] {
  const patterns = [...new Set(aggregate.constraints.flatMap((constraint) => admissionGlobs(constraint, aggregate.instance ?? null)))].sort();
  return invoke(aggregate.modulePath, aggregate.module, aggregate.constraints[0]!.pattern, aggregate.prefix === "" ? "." : `${aggregate.prefix}/`, {})
    .map((invocation) => ({ ...invocation, patterns, matches }));
}

/**
 * A group is induced by the files that exist, so it is never empty.
 * docs/cli/lint/README.MD "Groupings".
 */
export interface Group {
  rule: StructuralRule;
  grouping: LoadedModule["groups"][number];
  directory: string;
  captures: Record<string, CaptureValue>;
  /** The rules that check its members, contract first. */
  chain: StructuralRule[];
  matches: Match[];
}

export function groupsOf(files: readonly OwnedFile[]): Map<string, Group> {
  const groups = new Map<string, Group>();
  for (const file of files) {
    const directory = path.posix.dirname(file.path);
    const checks = structuralChecks(file.rule, file.path, file.captures);
    for (const { rule, captures } of checks) {
      for (const grouping of rule.module.groups) {
        const id = JSON.stringify([directory, rule.modulePath, grouping.name, grouping.by.map((name) => captures[name])]);
        let group = groups.get(id);
        if (group === undefined) {
          group = {
            rule, grouping, directory: directory === "." ? "" : directory,
            captures: Object.fromEntries(grouping.by.map((name) => [name, captures[name]!])),
            chain: checks.map((check) => check.rule), matches: [],
          };
          groups.set(id, group);
        }
        group.matches.push({ path: file.path, captures });
      }
    }
  }
  for (const group of groups.values()) group.matches.sort(byPath);
  return groups;
}

export const groupPath = ({ directory }: Group): string => directory === "" ? "." : `${directory}/`;

/**
 * What runs over a group: the grouping's own check, then that of each module
 * that declares the group, over the same members. A group the contract and the
 * instance both declare runs both.
 */
export function groupInvocations(group: Group, matches: Match[], invoke: Invoker): Invocation[] {
  const { rule, grouping, captures, directory } = group;
  const at = groupPath(group);
  return [
    ...invoke(rule.modulePath, { ...rule.module, guidance: grouping.guidance, description: grouping.description, checks: grouping.checks ?? [] }, rule.pattern, at, captures)
      .map((invocation) => ({ ...invocation, group: grouping.name, matches })),
    ...declaredGroups(grouping, directory, captures).flatMap((declared) =>
      invoke(declared.modulePath, declared.module, declared.pattern, at, captures)
        .map((invocation) => ({ ...invocation, group: grouping.name, declaredGroup: true as const, matches }))),
  ];
}
