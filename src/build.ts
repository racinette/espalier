// `espalier build`. docs/cli/build/README.MD.
//
// Renders every document in memory first, then decides what to do with the
// filesystem. Nothing is written until every placement point of every espalier
// has been checked, because a run that fails halfway leaves a half-built
// documentation set and the user cannot see which half.
//
// The set, not this espalier's: a child that will not compile means no
// documents at all. Unlike `lint`, which writes to a stream that ends with the
// run, what `build` writes outlives it — and a root document sending readers
// into a directory with nothing in it says nothing about why.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  mergeArtifacts,
  type ArtifactTarget,
  type GeneratedArtifact,
} from "./artifacts.js";
import { fail, OperationalError } from "./errors.js";
import { directoryModule, ruleSetting } from "./protection.js";
import { IGNORE_FILENAME, type Config } from "./config.js";
import { collectCandidates, PROVENANCE } from "./files.js";
import { ignores, type IgnoreRule } from "./ignore.js";
import type { Reporter } from "./output.js";
import { eachChild } from "./nested.js";
import { unquote } from "./pattern.js";
import {
  assignChildren,
  isFolded,
  plan,
  renderDocument,
  type ExclusionGroup,
  type Outside,
  type Placement,
} from "./render.js";
import { compileConfig, isDelegated, open, type Repository } from "./repository.js";
import { guidePath, guidePredatesMap, guideWith, rulesMap } from "./rulesMap.js";

export interface BuildOptions {
  cwd: string;
  config: string | undefined;
  check: boolean;
  force: boolean;
}

/**
 * A documentation file's contents, or null when it will not open.
 *
 * Unreachable in a single run: the walk found the path a moment ago. It guards
 * the gap between finding and reading, which is a gap only another process can
 * widen — and a `build` that threw there would be a build that failed over a
 * file it was about to overwrite anyway.
 */
function read(absolute: string): string | null {
  try {
    return readFileSync(absolute, "utf8");
  } catch {
    return null;
  }
}

/**
 * The outer espalier, then every child below it. docs/cli/build/README.MD
 * "Nested espaliers".
 *
 * Each espalier renders as its own committed configuration says to. Document
 * placement is repository architecture, not an invocation-time choice.
 */
/** One espalier's rendered documents, and what is already on disk beside them. */
interface Plan {
  /** Absolute root of the espalier this belongs to. */
  root: string;
  /** Reports through it, already re-rooted to where the command was invoked. */
  reporter: Reporter;
  planned: Map<string, GeneratedArtifact>;
  existing: Map<string, string>;
  orphans: string[];
  /** The guide at the espalier's root with its rules map, and what is there now; null where `skip` leaves no place for one. */
  guide: { path: string; contents: string; found: string | null } | null;
}

/**
 * Plans every espalier, then applies them — or, if any one of them could not be
 * planned, applies none.
 *
 * Each child reads its own configuration, including document placement.
 */
export async function build(options: BuildOptions, reporter: Reporter): Promise<number> {
  const repository = await open(options.config, options.cwd);
  const plans: Plan[] = [];

  const collect = async (
    where: Repository,
    into: Reporter,
  ): Promise<number> => {
    plans.push(planFor(where, options, into, await planGuide(where)));

    // A child that cannot be planned is reported and the walk carries on, so a
    // run that writes nothing still names all of what is wrong.
    return await eachChild(
      where.config.root,
      where.children.filter((child) => !where.layers.includes(child)),
      into,
      async (childRoot, childReporter) =>
        await collect(await open(undefined, childRoot), childReporter),
    );
  };

  const failed = await collect(repository, reporter);
  const files = plans.reduce((count, entry) => count + entry.planned.size + (entry.guide === null ? 0 : 1), 0);

  if (options.check) {
    // Nothing durable is produced either way, so a failure elsewhere is no
    // reason to withhold the drift this found.
    const drifted = plans.reduce((count, entry) => count + reportDrift(entry), 0);
    if (failed !== 2 && drifted === 0) reporter.buildComplete(files);
    return failed === 2 ? 2 : drifted === 0 ? 0 : 1;
  }

  if (failed === 2) return 2;

  for (const entry of plans) apply(entry);
  reporter.buildComplete(files);
  return 0;
}

/**
 * Materialized exclusion policy at its narrowest scope, and the entries
 * espalier itself owns beside each generated document. Only positive rules that
 * finally excluded something during the repository walk are useful to a reader
 * of the generated document.
 * docs/cli/build/README.MD "Other repository paths".
 */
interface ScopedExclusionGroup extends ExclusionGroup {
  scopes: string[];
  base: string;
}

function ignoreScope(rule: IgnoreRule): string {
  let glob = rule.pattern.trim();
  if (glob.startsWith("!")) glob = glob.slice(1);
  const rooted = glob.startsWith("/");
  if (rooted) glob = glob.slice(1);
  if (glob.endsWith("/")) glob = glob.slice(0, -1);

  // A bare name floats at every depth below its ignore file. An anchored path
  // can be narrowed only through literal segments before its first wildcard.
  if (!rooted && !glob.includes("/")) return rule.base;
  const fixed: string[] = [];
  for (const segment of glob.split("/")) {
    if (segment === "" || /[*?[]/.test(segment)) break;
    fixed.push(segment);
  }
  return [rule.base, ...fixed].filter(Boolean).join("/");
}

function exclusionGroups(rules: IgnoreRule[]): ScopedExclusionGroup[] {
  const groups: ScopedExclusionGroup[] = [];
  let previous: IgnoreRule | null = null;

  for (const rule of rules) {
    const sameGroup =
      previous !== null &&
      previous.origin === rule.origin &&
      previous.group === rule.group &&
      previous.comment === rule.comment;
    if (sameGroup) {
      groups[groups.length - 1]!.rules.push(rule.pattern);
      groups[groups.length - 1]!.scopes.push(ignoreScope(rule));
    } else {
      groups.push({ rules: [rule.pattern], reason: rule.comment, scopes: [ignoreScope(rule)], base: rule.base });
    }
    previous = rule;
  }

  return groups;
}

function commonScope(scopes: string[]): string {
  if (scopes.length === 0) return "";
  const parts = scopes.map((scope) => (scope === "" ? [] : scope.split("/")));
  const shared: string[] = [];
  for (let index = 0; index < parts[0]!.length; index += 1) {
    const segment = parts[0]![index]!;
    if (!parts.every((entry) => entry[index] === segment)) break;
    shared.push(segment);
  }
  return shared.join("/");
}

function pointFor(points: Placement[], scope: string): Placement {
  return points
    .filter((point) => point.path === "" || scope === point.path || scope.startsWith(`${point.path}/`))
    .sort((left, right) => left.path.length - right.path.length)
    .at(-1)!;
}

function linkFrom(at: string, target: string): string {
  const relative = path.posix.relative(at === "" ? "." : at, target);
  return relative
    .split("/")
    .map((segment) => (segment === ".." ? segment : encodeURIComponent(segment)))
    .join("/");
}

function generatedReason(repository: Repository, point: Placement): string {
  const source =
    point.at === ""
      ? repository.config.espalierRoot
      : `${repository.config.espalierRoot}/${point.at}`;
  const fixed = "Generated repository guidance; edits here will be overwritten.";
  const filename = point.doc?.source ?? "ESPALIER.mjs";
  // From where the document is written to where its source is authored.
  const href = linkFrom(point.path, `${source}/${filename}`);
  const sources = point.doc?.sources ?? [];
  const baseSources = sources.filter((entry) => !entry.local);
  const local = sources.find((entry) => entry.local);
  const approval = ruleSetting(repository.espalier, directoryModule(point.at)).protection === "open" ? "" : "; it is locked, so that needs approval";

  if (baseSources.length > 0) {
    const baseLabel = baseSources.map((entry) => `\`${entry.layer}\``).join(", ");
    // A module that only protects, say, has no guidance to change.
    if (local === undefined || local.silent === true) {
      return `${fixed} Guidance comes from read-only base architecture ${baseLabel}.`;
    }
    return `${fixed} Base guidance comes from read-only ${baseLabel}; modify [\`${filename}\`](${href}) to change this project's persistent guidance${approval}.`;
  }

  if (point.doc === null || point.doc.implicit === true) {
    return `${fixed} Create [\`${filename}\`](${href}) to add persistent guidance to this document.`;
  }
  if (local?.silent === true) return `${fixed} Add persistent guidance to this document in [\`${filename}\`](${href})${approval}.`;
  return `${fixed} Modify [\`${filename}\`](${href}) to change this document's persistent guidance${approval}.`;
}

function outsideAt(
  repository: Repository,
  points: Placement[],
  filename: string,
): Map<string, Outside> {
  const { root, espalierRoot, configPath } = repository.config;
  const configRelative = path.relative(root, configPath).split(path.sep).join("/");
  const MACHINERY = "Sources used to generate and check this repository guidance.";
  const machinery = new Set([configRelative, ...repository.config.ignoreFiles]);
  if (existsSync(path.join(root, espalierRoot))) machinery.add(espalierRoot);
  if (existsSync(path.join(root, IGNORE_FILENAME))) machinery.add(IGNORE_FILENAME);

  const exclusions = new Map<string, ExclusionGroup[]>();
  for (const point of points) exclusions.set(point.at, []);
  for (const group of exclusionGroups(repository.activeIgnoreRules)) {
    const target = pointFor(points, commonScope(group.scopes));
    const relativeTo = group.base !== target.path && isFolded(repository.espalier, group.base)
      ? `${path.posix.relative(target.path || ".", group.base)}/`
      : undefined;
    exclusions.get(target.at)!.push({ rules: group.rules, reason: group.reason, relativeTo });
  }

  const localMachinery = new Map<string, Set<string>>();
  for (const point of points) localMachinery.set(point.at, new Set());
  for (const rule of repository.ignoreRules) {
    if (rule.base === "" || path.posix.basename(rule.origin) !== IGNORE_FILENAME) continue;
    const target = pointFor(points, path.posix.dirname(rule.origin));
    localMachinery.get(target.at)!.add(path.posix.relative(target.path || ".", rule.origin));
  }
  for (const source of repository.visibilityRules) {
    if (source.base === "") continue;
    const target = pointFor(points, source.base);
    localMachinery.get(target.at)!.add(path.posix.relative(target.path || ".", source.origin));
  }
  const found = new Map<string, Outside>();
  for (const point of points) {
    const toolOwned = [
      { entries: [filename], reason: generatedReason(repository, point) },
    ];
    if (point.at === "") {
      toolOwned.push({ entries: [...machinery].sort(), reason: MACHINERY });
    }
    const nestedMachinery = localMachinery.get(point.at)!;
    if (nestedMachinery.size > 0) {
      toolOwned.push({ entries: [...nestedMachinery].sort(), reason: MACHINERY });
    }
    toolOwned.sort((left, right) =>
      left.entries[0]! < right.entries[0]! ? -1 : left.entries[0]! > right.entries[0]! ? 1 : 0,
    );

    found.set(point.at, {
      exclusions: exclusions.get(point.at)!,
      toolOwned,
    });
  }

  return found;
}

/**
 * The guide at the espalier's root with its rules map. An espalier whose guide
 * predates the map was not migrated: a name beside a pattern was a rule of its
 * own when it was written, and writing the guide would remove what shows that,
 * so such a build is refused. docs/cli/build/README.MD "The rules map".
 */
async function planGuide({ config, espalier, children, layers }: Repository): Promise<Plan["guide"]> {
  const at = guidePath(config);
  if (at === null) return null;
  const found = read(path.join(config.root, at));
  if (guidePredatesMap(found)) {
    const silent = await silentExceptions(config);
    if (silent.length > 0) {
      fail("not_migrated", `${at} is from a release in which a name beside a pattern was a rule of its own, and ${silent.join(", ")} ${silent.length === 1 ? "is one that does" : "are ones that do"} not say so; run espalier migrate first, which writes instanceOf = null there`, { modules: silent });
    }
  }
  return { path: at, contents: guideWith(rulesMap(espalier, config.espalierRoot, children.filter((child) => !layers.includes(child))), found, at), found };
}

/** The project's own names that were rules of their own beside a pattern, read as an older release read them. */
async function silentExceptions(config: Config): Promise<string[]> {
  try {
    const { upgrade } = await compileConfig(config, { upgrading: { unmarked: "old" } });
    return upgrade!.exceptions.filter(({ overBase }) => !overBase).map(({ module }) => module);
  } catch (cause) {
    // It reads as this release writes it, which got it here, and not otherwise.
    if (!(cause instanceof OperationalError)) throw cause;
    return [];
  }
}

function planFor(
  repository: Repository,
  options: BuildOptions,
  reporter: Reporter,
  guide: Plan["guide"],
): Plan {
  const { root, build: settings } = repository.config;
  const nested = isDelegated(root);

  const points = plan(repository.espalier).filter((point) => {
    const excluded = repository.ungoverned(point.path, true);
    if (excluded === "worktree") return false;
    // Rendering must not instantiate an absent optional source subtree.
    for (const [at, doc] of repository.espalier.nodes) {
      if (doc.instanceOf && doc.optional && (point.at === at || point.at.startsWith(`${at}/`)) &&
          !existsSync(path.join(root, ...at.split("/").map(unquote)))) return false;
    }
    return true;
  });

  const assigned = assignChildren(points, repository.children);
  const outside = outsideAt(repository, points, settings.filename);

  const artifacts: GeneratedArtifact[] = [];
  for (const point of points) {
    const at = point.path === "" ? settings.filename : `${point.path}/${settings.filename}`;
    artifacts.push({
      target: "default",
      path: at,
      contents: renderDocument(
        repository.espalier,
        points,
        point,
        repository.config.espalierRoot,
        repository.config.name,
        assigned.get(point.at) ?? [],
        outside.get(point.at) ?? { exclusions: [], toolOwned: [] },
        nested,
        settings.espalierGuidance,
        settings.filename,
        guide === null ? null : linkFrom(point.path, guide.path),
      ),
    });
  }

  const targets: ArtifactTarget[] = [
    {
      id: "default",
      owns: (candidate) => path.basename(candidate) === settings.filename,
      artifacts,
    },
  ];
  const planned = mergeArtifacts(targets);

  // Every documentation file already on disk, and whether espalier wrote it.
  // The raw walk rather than `repository.visible`, which excludes generated
  // files by design — they would otherwise be `unexpected_path` in every run —
  // and so would hide the very files this is looking for.
  const childPrefixes = repository.children.map((child) => `${child}/`);
  const existing = new Map<string, string>();
  for (const candidate of collectCandidates(
    root,
    repository.ignoreRules,
    repository.config.espalierRoot,
    undefined,
    undefined,
    repository.visibilityRules,
  )) {
    if (!targets.some((target) => target.owns(candidate))) continue;
    // A child espalier's subtree is not this run's to read, describe or delete.
    if (childPrefixes.some((prefix) => candidate.startsWith(prefix))) continue;
    const contents = read(path.join(root, candidate));
    if (contents !== null) existing.set(candidate, contents);
  }

  // Checked before anything is written. `build` will not eat a hand-written
  // file, and it will not leave a half-built tree behind while declining to.
  for (const [at, contents] of [...existing].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (contents.startsWith(PROVENANCE)) continue;
    if (!planned.has(at)) continue;
    if (options.force) continue;
    fail(
      "unmarked_documentation",
      `${at} exists without a provenance marker; move its content into the corresponding ESPALIER.mjs and run again`,
      { path: at },
    );
  }

  // Confined to what the configuration governs, and narrowed here rather than
  // above so that an unmarked file is still refused wherever it sits. The
  // marker says a file is generated documentation, not that it is this run's,
  // and a repository holding a copy of espalier's output — a golden fixture, a
  // vendored package — would lose it otherwise.
  // docs/cli/build/README.MD "Ownership".
  const generated = [...existing]
    .filter(([, contents]) => contents.startsWith(PROVENANCE))
    .filter(([at]) => !ignores(repository.ignoreRules, at))
    .map(([at]) => at);

  const orphans = generated.filter((at) => !planned.has(at)).sort();

  return { root, reporter, planned, existing, orphans, guide };
}

/** What `--check` found, as a count of drifted files. Writes nothing. */
function reportDrift({ reporter, planned, existing, orphans, guide }: Plan): number {
  let drifted = 0;

  for (const at of [...planned.keys()].sort()) {
    const found = existing.get(at);
    if (found === undefined) {
      reporter.record({ kind: "drift", path: at, state: "missing" });
      drifted += 1;
    } else if (found !== planned.get(at)?.contents) {
      reporter.record({ kind: "drift", path: at, state: "changed" });
      drifted += 1;
    }
  }

  if (guide !== null && guide.found !== guide.contents) {
    reporter.record({ kind: "drift", path: guide.path, state: guide.found === null ? "missing" : "changed" });
    drifted += 1;
  }

  for (const at of orphans) {
    reporter.record({ kind: "drift", path: at, state: "stale" });
    drifted += 1;
  }

  return drifted;
}

/** The only part that touches the filesystem, and it runs for every espalier or none. */
function apply({ root, reporter, planned, existing, orphans, guide }: Plan): void {
  for (const at of [...planned.keys()].sort()) {
    const wanted = planned.get(at)!.contents;
    // A file whose rendered bytes already match is left alone, so a second run
    // touches nothing and only reports the completion summary.
    if (existing.get(at) === wanted) continue;
    const absolute = path.join(root, at);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, wanted, "utf8");
    reporter.record({ kind: "written", path: at });
  }

  if (guide !== null && guide.found !== guide.contents) {
    writeFileSync(path.join(root, guide.path), guide.contents, "utf8");
    reporter.record({ kind: "written", path: guide.path });
  }

  // Only files are deleted. A directory left empty stays: git does not track
  // it, and a tool that removes directories it did not create is one bad path
  // away from removing something it should not have.
  for (const at of orphans) {
    rmSync(path.join(root, at), { force: true });
    reporter.record({ kind: "deleted", path: at });
  }
}
