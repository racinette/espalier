// Checking a change against the last release: what `lint.released` names, what
// changed since, and which findings are new. docs/RELEASES.MD.
//
// A `beforeRelease` is the working tree's on every side. A release, and the
// revision `--base` names, are files here and nothing more: neither's rules are
// read, so a new check judges what was released before it existed.

import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import type { Espalier, LoadedModule, TrieNode } from "./compile.js";
import { isReleaseModule, type Config } from "./config.js";
import { fail, OperationalError } from "./errors.js";
import type { Change, Invocation } from "./execution.js";
import { PROVENANCE } from "./files.js";
import { contains, hashFiles, isShallow, listTree, mergeBase, nearestTag, readObjects, resolveRevision, type TreeEntry } from "./git.js";
import {
  aggregateInvocations, aggregateMatches, aggregatesOf, fileInvocations, groupInvocations, groupsOf, hookFiles, invoker, ownedFile,
  type Aggregate, type Group, type Match, type OwnedFile,
} from "./invocations.js";
import type { Issue } from "./output.js";
import type { Repository } from "./repository.js";

/** Whether any rule, grouping, declared group or constraint of an espalier, its bases' included, has a `beforeRelease`. */
export function checksReleases({ root, constraints }: Espalier): boolean {
  const has = (module: Pick<LoadedModule, "checks">): boolean => hookFiles(module, "beforeRelease").length > 0;
  const inside = (node: TrieNode): boolean => (node.rule !== null && [...(node.rule.inherited ?? []), node.rule].some(({ module }) =>
    has(module) || module.groups.some((grouping) => has(grouping) || grouping.instances.some((instance) => has(instance.module)))))
    || [...node.children.values()].some(inside);
  return constraints.some(({ module }) => has(module)) || inside(root);
}

/** The commit that was released last, or why there is none yet. */
export type LastRelease = { commit: string } | { none: string };

const FETCH = "in CI, check out the full history (`fetch-depth: 0`)";

/**
 * What `lint.released` names. The setting is read at the revision `--base`
 * names where that has it, so a change does not choose what it is compared
 * with, and from the working tree where it is new. docs/RELEASES.MD "What
 * counts as a release".
 */
export async function lastRelease(config: Config, base: { config: Config; revision: string } | null): Promise<LastRelease> {
  const { root } = config;
  const there = base === null ? null : base.config.lint.released;
  const old = there !== null && (!isReleaseModule(there) || existsSync(path.join(base!.config.root, there)));
  const released = old ? there : config.lint.released;
  const asOf = old ? `, as of ${base!.revision},` : "";
  const stop = (problem: string): never =>
    fail("released_unavailable", `a beforeRelease compares with the last release, and ${problem}`, { released, ...(old ? { revision: base!.revision } : {}) });
  const commitOf = (revision: string): string | null => {
    try { return resolveRevision(root, revision); } catch (cause) {
      if (!(cause instanceof OperationalError)) throw cause;
      return null;
    }
  };

  if (released === null) {
    return stop(`${path.relative(root, config.configPath)} does not say what that is. Under \`lint\`, add \`released: v*\` for the nearest tag of that form, \`released: origin/main\` where every merge goes live, or the path of a module that says (\`espalier help releases\`)`);
  }
  if (isReleaseModule(released)) {
    const failed = (problem: string): never => stop(`the module lint.released names${asOf} ${released}, ${problem}`);
    let answer: unknown;
    try {
      const module = (await import(pathToFileURL(path.join(old ? base!.config.root : root, released)).href)) as { default?: unknown };
      if (typeof module.default !== "function") failed("has no default export that is a function");
      answer = await (module.default as (context: { root: string }) => unknown)({ root });
    } catch (cause) {
      if (cause instanceof OperationalError) throw cause;
      failed(`failed: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
    if (answer === null) return { none: `${released} says that nothing was released` };
    if (typeof answer !== "string" || answer === "" || answer.startsWith("-")) return failed("must return a revision, or null where nothing was released yet");
    return { commit: commitOf(answer) ?? failed(`returned ${answer}, which is not a commit here; fetch it, or ${FETCH}`) };
  }
  if (released.includes("*")) {
    const commit = nearestTag(root, released);
    if (commit !== null) return { commit };
    if (isShallow(root)) return stop(`this clone is shallow, so it may only lack the tag that lint.released${asOf} names with ${released}; ${FETCH}, or run git fetch --unshallow --tags`);
    return { none: `no tag that matches ${released} is in the history of HEAD` };
  }
  const commit = commitOf(released);
  if (commit === null) {
    const remote = commitOf(`refs/remotes/origin/${released}`) !== null;
    return stop(`lint.released${asOf} names ${released}, which is not a commit here${remote ? `, while origin/${released} is: write \`released: origin/${released}\`` : `; fetch it, or ${FETCH}, or correct the setting`}`);
  }
  return { commit: mergeBase(root, "HEAD", commit) ?? stop(`HEAD and ${released}, which lint.released${asOf} names, have no commit in common here; if this clone is shallow, ${FETCH}`) };
}

/**
 * Whether what is found at a revision was found against this release. One that
 * the release came after differs from it for a reason of its own. A release
 * that is not in the history of `HEAD`, which only a module can name, is in no
 * revision's.
 */
export const answersTo = (root: string, revision: string, release: string): boolean =>
  contains(root, revision, release) || !contains(root, "HEAD", release);

/** Where a link leads inside a tree, or null where it leaves it. */
function follow(tree: ReadonlyMap<string, TreeEntry>, file: string, target: string): string | null {
  const at = path.posix.normalize(path.posix.join(path.posix.dirname(file), target));
  return tree.has(at) || [...tree.keys()].some((other) => other.startsWith(`${at}/`)) ? at : null;
}

/** The files of a commit that the working tree's espalier governs, each with its object; a link is what it leads to. */
export function governedAt(repository: Repository, commit: string): Map<string, string> {
  const { root, build } = repository.config;
  const tree = listTree(root, commit);
  const links = [...tree].filter(([, { mode }]) => mode === "120000");
  const targets = readObjects(root, links.map(([, { object }]) => object));
  const objects = new Map([...tree].filter(([, { mode }]) => mode !== "120000").map(([file, { object }]) => [file, object]));
  for (const [link, { object }] of links) {
    const at = follow(tree, link, targets.get(object)!.toString("utf8"));
    if (at === null) continue;
    for (const [file, { mode, object: held }] of tree) {
      if (mode !== "120000" && (file === at || file.startsWith(`${at}/`))) objects.set(`${link}${file.slice(at.length)}`, held);
    }
  }
  const governed = new Map([...objects].filter(([file]) => repository.visibleSet.has(file) || repository.ungoverned(file) === null));
  // A document `build` wrote is not a file of the project, there as here.
  const documents = [...governed].filter(([file]) => path.posix.basename(file) === build.filename);
  const contents = readObjects(root, documents.map(([, object]) => object));
  for (const [file, object] of documents) if (contents.get(object)!.toString("utf8").startsWith(PROVENANCE)) governed.delete(file);
  return new Map([...governed].sort(([left], [right]) => left < right ? -1 : 1));
}

/** One side of the comparison: the files that are there, and what the rules make of them. */
interface Side {
  files: { has(file: string): boolean };
  owned: OwnedFile[];
  aggregates: Map<string, Aggregate>;
  groups: Map<string, Group>;
}

function sideOf(repository: Repository, paths: readonly string[], files: Side["files"]): Side {
  const owned = paths.flatMap((file) => ownedFile(repository, file) ?? []);
  return { files, owned, aggregates: aggregatesOf(repository, owned, paths), groups: groupsOf(owned) };
}

export interface HookOptions {
  /** Whether the rules' guidance goes with what they find. */
  guidance: boolean;
  /** Whether a rule module is asked. */
  rule(modulePath: string): boolean;
  inScope(target: string): boolean;
  reachesAggregate(matches: readonly Match[], prefix: string): boolean;
}

/**
 * Every invocation of a `beforeRelease`: once for each file that differs, once
 * for each aggregate, and once for each group on either side. `now` is the
 * working tree's files, or, with their `objects`, those of a revision.
 */
export function releaseInvocations(repository: Repository, now: readonly string[], objects: ReadonlyMap<string, string> | null, released: ReadonlyMap<string, string>, options: HookOptions): Invocation[] {
  const { root } = repository.config;
  const invoke = invoker("beforeRelease", options.guidance);
  const here = sideOf(repository, now, new Set(now));
  const there = sideOf(repository, [...released.keys()], released);
  const found: Invocation[] = [];
  const add = (invocations: Invocation[], side: Omit<NonNullable<Invocation["released"]>, "id">): void => {
    for (const invocation of invocations) if (options.rule(invocation.modulePath)) found.push({ ...invocation, released: { ...side, id: found.length } });
  };

  const files = [...here.owned, ...there.owned.filter((file) => !here.files.has(file.path))].filter((file) => options.inScope(file.path))
    .map((file) => ({ file: file.path, invocations: fileInvocations(repository, file, invoke) })).filter(({ invocations }) => invocations.length > 0);
  // Only what a rule asks about is read, and compared by git's object ids.
  const both = files.map(({ file }) => file).filter((file) => here.files.has(file) && released.has(file));
  const hashes = objects ?? hashFiles(root, both);
  for (const { file, invocations } of files) {
    const change: Change | null = !released.has(file) ? "added" : !here.files.has(file) ? "deleted" : hashes.get(file) === released.get(file) ? null : "modified";
    if (change !== null) add(invocations, { change });
  }

  for (const key of new Set([...here.groups.keys(), ...there.groups.keys()])) {
    const matches = here.groups.get(key)?.matches ?? [];
    const old = there.groups.get(key)?.matches ?? [];
    if (![...matches, ...old].some((match) => options.inScope(match.path))) continue;
    add(groupInvocations(here.groups.get(key) ?? there.groups.get(key)!, matches, invoke), { matches: old });
  }

  for (const key of new Set([...here.aggregates.keys(), ...there.aggregates.keys()])) {
    const matches = aggregateMatches(here.aggregates.get(key));
    const old = aggregateMatches(there.aggregates.get(key));
    const aggregate = here.aggregates.get(key) ?? there.aggregates.get(key)!;
    if (!options.reachesAggregate([...matches, ...old], aggregate.prefix)) continue;
    add(aggregateInvocations(aggregate, matches, invoke), { matches: old });
  }
  return found;
}

/** What one invocation of a `beforeRelease` found. */
export interface Finding { issue: Issue; from: Invocation }

/** What an invocation judged: its file, or its matches, each with its content. */
export type Judged = (from: Invocation) => unknown;

/** Judges by the objects of a side, where a file that is not there has none. */
export const judgedBy = (objects: ReadonlyMap<string, string>): Judged => ({ path: file, matches }) =>
  (matches === undefined ? [file] : matches.map((match) => match.path)).map((judged) => [judged, objects.get(judged) ?? null]);

/** The files that decide whether these findings are known: those judged for one that names no `key`. */
export const judgedFiles = (found: readonly Finding[]): string[] =>
  [...new Set(found.filter(({ issue }) => issue.key === undefined).flatMap(({ from }) => from.matches === undefined ? [from.path] : from.matches.map((match) => match.path)))];

/**
 * The findings that the base revision does not have already. An approval
 * covers the change as it was approved: a finding is known where its rule
 * judged the same contents there and said the same. One with a `key` names the
 * thing that breaks, so it is known wherever that key is, whatever else
 * changed. The line never counts, and the group does, since the groups of one
 * directory share its path. docs/RELEASES.MD "Approval".
 */
export function newFindings(found: readonly Finding[], before: readonly Finding[] = [], now: Judged = () => null, then: Judged = now): Issue[] {
  const same = (left: unknown, right: unknown): boolean => isDeepStrictEqual(left, right);
  const said = (left: Issue, right: Issue): boolean => left.message === right.message && same(left.metadata, right.metadata);
  const about = (left: Finding, right: Finding): boolean => left.issue.code === right.issue.code && left.issue.path === right.issue.path
    && left.issue.rule === right.issue.rule && left.issue.key === right.issue.key && left.issue.group === right.issue.group
    && (left.from.group === undefined || same(left.from.captures, right.from.captures));

  const known = [...before];
  const fresh: Finding[] = [];
  // In the order they were asked, whichever worker answered first.
  for (const finding of [...found].sort((left, right) => left.from.released!.id - right.from.released!.id)) {
    const { issue, from } = finding;
    if (issue.key !== undefined) {
      // Several files may each report the thing: said alike, it is said once.
      if (!known.some((other) => about(other, finding)) && !fresh.some((other) => other.from !== from && about(other, finding) && said(other.issue, issue))) fresh.push(finding);
      continue;
    }
    const at = known.findIndex((other) => about(other, finding) && said(other.issue, issue) && other.from.path === from.path && same(then(other.from), now(from)));
    // Each finding there answers for one here.
    if (at === -1) fresh.push(finding);
    else known.splice(at, 1);
  }
  return fresh.map(({ issue }) => issue);
}
