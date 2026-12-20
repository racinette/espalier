// `espalier explain`. docs/cli/explain/README.MD.
//
// The direct query. Everything it reports comes from the same functions `build`
// renders with and `lint` reports through, so the three cannot disagree about
// matching. Whether the `rule` prose and the `lint` function describe the same
// obligation is the author's.

import path from "node:path";
import { fail } from "./errors.js";
import type { ConstraintAnswer, DeclaredGroupAnswer, RecursiveAnswer, RuleAnswer } from "./explainText.js";
import { declaredGroup, directoryLock, rootGrouping, type Espalier, type GroupInstance, type Grouping, type LayerSource, type Lock, type StructuralRule } from "./compile.js";
import {
  isDirectoryOwnership,
  directoryFreeze,
  directorySeals,
  fileFrozen,
  fileSeals,
  type Seal,
  structuralChecks,
  isOwnership,
  recursiveStep,
  resolveDirectory,
  type Recognition,
  type RecursiveStep,
} from "./match.js";
import type { Reporter } from "./output.js";
import { closedSet, constraintGroups, instanceRequiresAnything, mapEntries, requiredUnder, subtree, type MapEntry } from "./render.js";
import { delegated } from "./nested.js";
import { open } from "./repository.js";
import { matchSegment, type CaptureValue } from "./pattern.js";
import { admitConstraint } from "./targets.js";

export interface ExplainOptions {
  cwd: string;
  config: string | undefined;
  target: string;
}

/**
 * A constraint is listed under a prefix when its static prefix and the queried
 * prefix are prefixes of one another — when the subtree could contain a file it
 * matches. Deliberately generous: a constraint that reaches a subtree but
 * happens to match nothing there today will match the next file added.
 */
function reaches(constraintPrefix: string, target: string): boolean {
  if (constraintPrefix === "" || target === "") return true;
  if (constraintPrefix === target) return true;
  return constraintPrefix.startsWith(`${target}/`) || target.startsWith(`${constraintPrefix}/`);
}

export async function explain(options: ExplainOptions, reporter: Reporter): Promise<number> {
  const repository = await open(options.config, options.cwd);
  const { espalier } = repository;

  const absolute = path.resolve(options.cwd, options.target);
  const target = path.relative(repository.config.root, absolute).split(path.sep).join("/");

  if (target === ".." || target.startsWith("../") || path.isAbsolute(target)) {
    fail("path_outside_repository", `${options.target} is outside the repository`);
  }

  // The espalier that answers is the nearest one at or above the path, so the
  // answer does not depend on the directory the command ran in.
  // docs/cli/explain/README.MD "Nested espaliers".
  const child = repository.children.find(
    (at) => target === at || target.startsWith(`${at}/`),
  );
  if (child !== undefined) {
    return await explain(
      {
        cwd: path.join(repository.config.root, child),
        config: undefined,
        // A trailing slash is the reader asking for a prefix, and resolving the
        // path away would silently change the question.
        target: absolute + (options.target.endsWith("/") ? "/" : ""),
      },
      delegated(reporter, child),
    );
  }

  const layered = repository.config.extends !== null;
  const layersOf = (sources: LayerSource[] | undefined): { layers?: string[] } =>
    layered && sources !== undefined && sources.length > 0
      ? { layers: sources.map((entry) => entry.layer) }
      : {};
  const groups = constraintGroups(espalier);
  const directoryAnswer = resolveDirectory(espalier, target);
  const found = isDirectoryOwnership(directoryAnswer) ? directoryAnswer : null;

  // A trailing slash always means a prefix. Without one, it is a prefix if the
  // espalier recognizes a directory there and no structural rule owns the path
  // as a file. Both can be true at once: where a dynamic directory sits beside
  // a dynamic leaf, `clients/registry.ts` matches `clients/[provider]` as
  // readily as `clients/[summary].ts`, and the file is the better answer —
  // something owns it, and that owner is what the reader asked about.
  // A trailing slash, or `.`, asks about a directory. The question stands even
  // where nothing answers it: a name the espalier declares as a file is not a
  // directory, and reporting its rule would answer something else.
  const spelled = options.target.endsWith("/") || options.target === "." || target === "";
  // Beneath a recursive directory every name is one more step, so a name the
  // rule tree does not give is a directory only where one is: a file there
  // that nothing owns, or one not written yet, is still a file.
  const anonymous = found !== null && found.instance !== undefined && found.node.segment.repeat === true;
  const asPrefix = spelled || (found !== null && !isOwnership(repository.resolve(target))
    && !(found.instance !== undefined && repository.visibleSet.has(target))
    && !(anonymous && !repository.visible.some((candidate) => candidate.startsWith(`${target}/`))));

  // Exclusion is checked before declaration for a prefix exactly as it is for a
  // path below, so the two forms of one question cannot give two answers.
  const ignored = repository.ungoverned(target, true);
  if (asPrefix && ignored !== null) {
    reporter.explanation({
      kind: "explanation",
      espalier: null,
      path: `${target}/`,
      ignoredBy: ignored,
      rule: null,
      pattern: null,
      captures: {},
      constraints: [],
    });
    return 1;
  }

  if (asPrefix) {
    // Nothing declares this prefix. The same answer a path nothing declares
    // gets, in the same words, and no constraints — a constraint runs on files
    // a structural rule owns, and nothing here owns anything.
    // docs/cli/explain/README.MD "A prefix the espalier does not recognize".
    if (found === null) {
      const recognition = directoryAnswer as Recognition;
      reporter.explanation({
        kind: "explanation",
        espalier: null,
        path: `${target}/`,
        rule: null,
        pattern: null,
        captures: recognition.captures,
        recognized: recognition.recognized,
        declared: recognition.declared,
        constraints: [],
      });
      return 1;
    }

    const prefix = target === "" ? "" : `${target}/`;
    const doc = espalier.nodes.get(found.path);
    // Beneath a recursive contract, a path directory requires nothing: the
    // contract's files are required only in an instance, and a step the rule
    // tree names below is an instance or not on its own. docs/MATCHING.MD
    // "Instances are occupied directories".
    const step = found.instance === undefined ? null : recursiveStep(espalier, target, repository.visible);
    // The directory holding a contract that reaches it is a level of it, and
    // an ordinary directory too: its own files are required as authored, and
    // those refining the contract's where it is an instance.
    // docs/MATCHING.MD "The parent as a level".
    const level = found.node.levelOf === undefined ? null : recursiveStep(espalier, target, repository.visible);
    const instances = new Map<string, boolean>();
    const inInstance = (file: string): boolean => {
      // What a child that leads back requires, it requires wherever it exists.
      if (step === null || found.leading === true) return true;
      const directory = path.posix.dirname(file);
      let known = instances.get(directory);
      if (known === undefined) {
        known = recursiveStep(espalier, directory, repository.visible)?.instance !== null;
        instances.set(directory, known);
      }
      return known;
    };
    const required = new Set(requiredUnder(found.node));
    // A level's module or directory refining one of the contract's demands
    // what it declares only where the level is an instance.
    const refinement = (relative: string): boolean => {
      const contract = found.node.levelOf;
      const first = relative.split("/")[0];
      return contract !== undefined && [...found.node.children].some(([key, child]) =>
        (child.display === first || child.name === first) && child.refines !== undefined && contract.children.has(key));
    };
    const demanded = (relative: string): boolean => level === null || level.instance !== null || !refinement(relative);

    // Beneath a child that leads back the contract's rules apply again, so
    // they are declared there too, through the way back as the rule tree
    // writes it. docs/MATCHING.MD "Leading back to the contract".
    const visits = [...subtree(found.node)];
    const back = [{ node: found.node, at: "", shown: "" }, ...visits].flatMap((visit) => {
      const way = visit.node.wayBack;
      const contract = visit.node.leadsBack;
      if (way === undefined || contract === undefined) return [];
      const join = (base: string, name: string): string => base === "" ? name : `${base}/${name}`;
      return [...subtree(contract)].map((inner) => ({
        ...inner,
        at: join(join(visit.at, way.display), inner.at),
        shown: join(join(visit.shown, way.display), inner.shown),
      }));
    });
    const rules: RuleAnswer[] = [...visits, ...back]
      .filter((visit) => visit.node.rule !== null)
      .map((visit) => ({
        path: `${prefix}${visit.shown}`,
        pattern: visit.node.rule!.pattern,
        ...(visit.node.rule!.inherited?.length ? { inherited: visit.node.rule!.inherited!.map((rule) => ({
          rule: rule.modulePath, pattern: rule.pattern, description: rule.module.description, guidance: rule.module.guidance.trim(),
        })) } : {}),
        rule: visit.node.rule!.modulePath,
        ...layersOf(visit.node.rule!.module.sources),
        ...(visit.node.rule!.module.abstract ? { abstract: true } : {}),
        ...(visit.node.rule!.module.locked ? { locked: true as const } : {}),
        description: visit.node.rule!.module.description,
        guidance: visit.node.rule!.module.guidance.trim(),
        referenceImplementation: visit.node.rule!.module.referenceImplementation,
        required: required.has(visit.at) && inInstance(`${prefix}${visit.shown}`) && demanded(visit.at),
        ...((groups) => groups.length > 0 ? { groups: groups.map(({ grouping, members, guidance, abstract, sealed }) => ({
          name: grouping.name, by: grouping.by, description: grouping.description, guidance,
          ...(abstract ? { abstract: true as const } : {}),
          ...(sealed ? { sealed: true as const } : {}),
          ...((here) => here.length > 0 ? { instances: here.map(declaredAnswer) } : {})(members.flatMap((member) => member.instances.filter((instance) =>
            instance.directory === null || instance.directory === path.posix.dirname(`${prefix}${visit.at}`)))),
        })) } : {})(gatherGroupings([...(visit.node.rule!.inherited ?? []), visit.node.rule!])),
      }));

    reporter.explanation({
      kind: "explanation",
      espalier: null,
      prefix,
      ...layersOf(doc?.sources),
      description: doc?.description ?? null,
      body: doc?.body ?? "",
      referenceImplementation: doc?.referenceImplementation ?? null,
      ...(doc?.instanceOf === undefined ? {} : { instanceOf: `${((step) => step?.child ?? step?.contract)(espalier.steps.get(found.path)) ?? path.posix.normalize(path.posix.join(found.path, doc.instanceOf))}/` }),
      ...((step ?? level) === null ? {} : { recursive: recursiveAnswer(espalier, (step ?? level)!) }),
      ...lockAnswer(directoryLock(espalier.nodes, found.path)),
      ...frozenAnswer((({ frozen, by }) => ({ locked: frozen, by }))(directoryFreeze(espalier, target))),
      ...sealedAnswer(directorySeals(espalier, prefix)),
      captures: found.captures,
      rules,
      // A refinement is drawn required where its level is an instance in
      // this repository, occupied or declared.
      map: mapEntries(espalier, found.node, found.path, [], (at) => (recursiveStep(espalier, at, repository.visible)?.instance ?? null) !== null).map((entry) =>
        entry.required !== true || entry.path.endsWith("/") || (inInstance(`${prefix}${entry.path}`) && demanded(entry.path)) ? entry : relaxed(entry)),
      closedSet: closedSet(target),
      // Named for the reason a generated document names them: the sentence
      // above is absolute, and a boundary the reader can see has to be one the
      // answer accounts for. docs/cli/build/README.MD "Governed elsewhere".
      governed: repository.children
        .filter((child) => target === "" || child === target || child.startsWith(`${target}/`))
        .map((child) => `${child.slice(prefix.length)}/`)
        .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)),
      constraints: groups
        .filter((group) => reaches(group.prefix, target))
        .map(({ members, prefix: _prefix, aggregate, targets, ...summary }) => ({
          ...summary,
          ...layersOf(members[0]?.module.sources),
          ...(aggregate ? { aggregate: true as const } : {}),
          ...(targets === null ? {} : { targets }),
        })),
    });

    return rules.length > 0 ? 0 : 1;
  }

  const excluded = repository.ungoverned(target);
  if (excluded !== null) {
    reporter.explanation({
      kind: "explanation",
      espalier: null,
      path: target,
      ignoredBy: excluded,
      rule: null,
      pattern: null,
      captures: {},
      constraints: [],
    });
    return 1;
  }

  const owner = repository.resolve(target);

  if (!isOwnership(owner)) {
    // A constraint only runs on a file that has a structural owner, so listing
    // the ones whose patterns happen to match would describe rules that will
    // never run on it.
    reporter.explanation({
      kind: "explanation",
      espalier: null,
      path: target,
      rule: null,
      pattern: null,
      captures: owner.captures,
      recognized: owner.recognized,
      declared: owner.declared,
      constraints: [],
    });
    return 1;
  }

  const constraints: ConstraintAnswer[] = [];
  for (const { members, prefix: _prefix, aggregate, targets, ...summary } of groups) {
    for (const member of members) {
      const captures = admitConstraint(member, target, owner);
      if (captures === null) continue;
      constraints.push({
        ...summary,
        ...layersOf(member.module.sources),
        captures,
        ...(aggregate ? { aggregate: true as const } : {}),
        ...(targets === null ? {} : { targets }),
      });
      break;
    }
  }

  // A file is in one group per grouping of each rule that checks it, keyed by
  // the shared captures. A grouping a restating rule adds to is one grouping:
  // its guidance gathers, and the nearest declared group answers.
  // docs/cli/explain/README.MD "Groupings".
  const directory = path.posix.dirname(target) === "." ? "" : path.posix.dirname(target);
  const checks = structuralChecks(owner.rule, target, owner.captures);
  const memberships = gatherGroupings(checks.map((check) => check.rule)).map(({ grouping, members, guidance, abstract, sealed }) => {
    // Every rule in the chain sees the file's captures under its own names; the grouping's are shared.
    const captures = checks.find((check) => check.rule.module.groups.includes(members[0]!))!.captures;
    let declared: GroupInstance | undefined;
    for (const member of members) declared = declaredGroup(member, captures, directory) ?? declared;
    return { grouping, guidance, abstract, sealed, captures, declared };
  }).map(({ grouping, guidance, abstract, sealed, captures, declared }) => ({
    name: grouping.name, by: grouping.by, description: grouping.description, guidance,
    ...(abstract ? { abstract: true as const } : {}),
    ...(sealed ? { sealed: true as const } : {}),
    captures: Object.fromEntries(grouping.by.map((name) => [name, captures[name]!])),
    ...(declared === undefined ? {} : { instance: {
      ...declaredAnswer(declared),
      ...(declared.narrows && matchSegment(declared.segment, path.posix.basename(target), captures) === null ? { outside: true as const } : {}),
    } }),
  }));

  // The instance a file beneath a recursive contract occupies, and what declares it.
  const step = owner.instance === undefined ? null : recursiveStep(espalier, owner.instance, repository.visible);

  reporter.explanation({
    kind: "explanation",
    espalier: null,
    path: target,
    ...(step === null ? {} : { recursive: recursiveAnswer(espalier, step) }),
    ...(owner.rule.inherited?.length ? { inherited: structuralChecks(owner.rule, target, owner.captures).slice(0, -1).map(({ rule, captures }) => ({
      rule: rule.modulePath, pattern: rule.pattern, captures, guidance: rule.module.guidance.trim(), description: rule.module.description,
    })) } : {}),
    ...(memberships.length > 0 ? { groups: memberships } : {}),
    rule: owner.rule.modulePath,
    ...layersOf(owner.rule.module.sources),
    ...(owner.rule.module.abstract ? { abstract: true } : {}),
    ...lockAnswer({ locked: owner.rule.module.locked, by: owner.rule.module.lockedBy }),
    ...frozenAnswer((({ frozen, by }) => ({ locked: frozen, by }))(fileFrozen(espalier, target, owner))),
    ...sealedAnswer(fileSeals(espalier, target, owner)),
    pattern: owner.rule.pattern,
    captures: owner.captures,
    description: owner.rule.module.description,
    guidance: owner.rule.module.guidance.trim(),
    referenceImplementation: owner.rule.module.referenceImplementation,
    constraints,
  });

  return 0;
}

/** Where a directory stands beneath a recursive contract, saying when the contract requires no file. */
function recursiveAnswer(espalier: Espalier, step: RecursiveStep): RecursiveAnswer {
  return instanceRequiresAnything(espalier, step) ? step : { ...step, requiresNothing: true };
}

/**
 * A map entry in a path directory: drawn as the contract declares it, and not
 * required there, since only an instance requires the contract's files.
 */
function relaxed(entry: MapEntry): MapEntry {
  return { ...entry, required: entry.segment.dynamic ? null : false };
}

/**
 * The groupings a chain of rules holds, contract first. A grouping a
 * restating rule adds to is one grouping: its guidance gathers in order, and
 * it is abstract or sealed when any part says so.
 */
function gatherGroupings(chain: readonly StructuralRule[]): { grouping: Grouping; members: Grouping[]; guidance: string; abstract: boolean; sealed: boolean }[] {
  const gathered = new Map<Grouping, Grouping[]>();
  for (const rule of chain) {
    for (const grouping of rule.module.groups) gathered.set(rootGrouping(grouping), [...(gathered.get(rootGrouping(grouping)) ?? []), grouping]);
  }
  return [...gathered].map(([grouping, members]) => ({
    grouping, members,
    guidance: members.map((member) => member.guidance.trim()).filter((text) => text !== "").join("\n\n"),
    abstract: members.some((member) => member.abstract),
    sealed: members.some((member) => member.sealed),
  }));
}

function declaredAnswer(instance: GroupInstance): DeclaredGroupAnswer {
  return {
    rule: instance.modulePath, pattern: instance.pattern, captures: instance.captures,
    description: instance.module.description, guidance: instance.module.guidance.trim(),
  };
}

/** A lock as explain reports it: present only when the module is locked. docs/LOCKS.MD. */
function lockAnswer(lock: Lock): { locked?: true; lockedBy?: string } {
  return lock.locked && lock.by !== null ? { locked: true, lockedBy: lock.by } : {};
}

/** The sealed collections a path belongs to, when there are any. docs/LOCKS.MD "Sealed collections". */
function sealedAnswer(seals: Seal[]): { sealedBy?: string[] } {
  return seals.length === 0 ? {} : { sealedBy: seals.map((seal) => seal.by) };
}

/** A freeze as explain reports it: present only when the files are frozen. docs/LOCKS.MD "Frozen files". */
function frozenAnswer(freeze: Lock): { frozen?: true; frozenBy?: string } {
  return freeze.locked && freeze.by !== null ? { frozen: true, frozenBy: freeze.by } : {};
}
