// Reading the espalier tree into a matcher. docs/MATCHING.MD "Node kinds",
// "Classification", "Ambiguity is rejected".

import { existsSync, readFileSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parse as parseYaml } from "yaml";
import type { Config, Layer } from "./config.js";
import { fail, OperationalError } from "./errors.js";
import { inspect, readEntries } from "./files.js";
import { compileIgnore, ignores, type IgnoreRule } from "./ignore.js";
import { adoptOverlay } from "./layers.js";
import {
  isTemplateDefinition,
  templateDefinitionProblem,
  type TemplateDefinition,
} from "./template.js";
import {
  canonicalName,
  matchSegment,
  optionalCaptureNames,
  quoteMask,
  quoteName,
  segmentName,
  unquote,
  resolveSegment,
  ambiguousSplit,
  backrefNames,
  captureNames,
  commonName,
  intersectSegments,
  isStrictSubset,
  parseSegment,
  parseStructuralLeaf,
  specificity,
  trieKey,
  type CaptureValue,
  type Segment,
} from "./pattern.js";

export const NODE_DESCRIPTION = "ESPALIER.mjs";
/**
 * `{name}+` or `{name}(…)`: where `name` is a recursive directory's capture, a
 * way back to that contract. docs/MATCHING.MD "Leading back to the contract".
 */
const WAY_BACK = /^\{([A-Za-z_][A-Za-z0-9_]*)\}(\+|\(([^)]*)\))$/;
/** A reference whose last segment is a recursive directory, `[name]+`. */
const RECURSIVE_NAME = /^\[[^\]']*\](?:\+|\([^)]*\))$/;

/** Whether an `instanceOf` names a recursive directory, by its segment or, wrongly, by a path ending in one. */
export function isRecursiveReference(reference: string): boolean {
  return RECURSIVE_NAME.test(quoteMask(reference.slice(reference.lastIndexOf("/") + 1)));
}

/**
 * A static directory the rule tree names beside a recursive contract, or
 * beneath one of its declarations, that is a step of the contract: a declared
 * instance or a named level. Keyed by its rule-tree path.
 * docs/INSTANCES.MD "Declaring an instance at depth".
 */
export interface StepDirectory {
  /** The contract's directory as authored, e.g. `routes/[segment]+`. */
  contract: string;
  /** Declared with `instanceOf`; otherwise a named level. */
  declared: boolean;
  /**
   * Not a step: one of the contract's child directories that leads back to
   * it, named at its real path, e.g. `app/[segment](0..)/@[slot]` for
   * `app/dashboard/@analytics`. With `declared`, an instance of that child.
   * docs/MATCHING.MD "Leading back to the contract".
   */
  child?: string;
}
export const LEGACY_NODE_DESCRIPTION = "ESPALIER.MD";

export interface RuleModule {
  description?: unknown;
  guidance?: unknown;
  /** The old name of `guidance`, rejected with a pointer rather than ignored. */
  rule?: unknown;
  lint?: unknown;
  referenceImplementation?: unknown;
  optional?: unknown;
  minMatches?: unknown;
  instanceOf?: unknown;
  aggregate?: unknown;
  targets?: unknown;
  template?: unknown;
  groups?: unknown;
  /** Removed: a name is quoted instead. Rejected with the quoted name. */
  literalName?: unknown;
  abstract?: unknown;
  locked?: unknown;
  frozen?: unknown;
  sealed?: unknown;
}

/** One layer's physical file contribution to a virtual espalier module. */
export interface LayerSource {
  /** Display label: the `extends` specifier for base layers, or `espalierRoot` for local. */
  layer: string;
  /** Absolute physical file path on disk. */
  file: string;
  /** True when this contribution comes from the consuming repository's own layer. */
  local: boolean;
}

/** One layer's executable lint check on a rule, constraint or grouping. */
export interface LayerCheck {
  layer: string;
  file: string;
  local: boolean;
  lint?: (context: unknown) => unknown;
}

/**
 * One named grouping of a dynamic rule's files, by a subset of its captures.
 * docs/TYPES.MD "groups". The lint function stays on the module; workers
 * import the module and call `groups[name].lint`.
 */
export interface Grouping {
  name: string;
  /** Captures whose values identify a group; the rest vary within it. */
  by: string[];
  /** What one group is, for headings; null when the grouping does not say. */
  description: string | null;
  /** Empty when the grouping states no guidance. */
  guidance: string;
  /** Every group must be a declared instance; an undeclared one is reported. docs/INSTANCES.MD. */
  abstract: boolean;
  /** No group joins or leaves the grouping. docs/LOCKS.MD "Sealed collections". */
  sealed: boolean;
  /** Groups declared beside the rule, each with its own guidance, sorted by declaration. */
  instances: GroupInstance[];
  /**
   * In a rule restating an inherited one, the inherited grouping of the same
   * name this one adds to; null until materialization finds it. It only
   * tightens. docs/INSTANCES.MD "Adding to an inherited grouping".
   */
  extends?: Grouping | null;
  /** Physical layer files that define `groups[name].lint`, ordered base to local. */
  checks?: LayerCheck[];
}

/**
 * One group declared by a module at the rule's name with the grouping's
 * captures written as values: `0001[ord=00]_users.sql.mjs` is the `0001`,
 * `users` group of `[num=0000][ord=00]_[group=a+].sql.mjs`. It owns no file;
 * its members stay the rule's. docs/INSTANCES.MD "Declaring a group".
 */
export interface GroupInstance {
  modulePath: string;
  /** The declaration as authored, e.g. `migrations/0001[ord=00]_users.sql`. */
  pattern: string;
  /** The values it binds, one per capture of the grouping's `by`. */
  captures: Record<string, string>;
  /**
   * The one concrete directory it speaks for, when a named instance declares
   * a group of a grouping it inherits; null beside the grouping's own rule,
   * where it speaks for every directory the rule reaches.
   */
  directory: string | null;
  /**
   * Its name as a generated document shows it, parsed: the captures it binds
   * are text, and a placeholder it leaves bare has its rule's constraint.
   */
  segment: Segment;
  /**
   * Whether it narrows a placeholder of its rule, so the group's files must
   * also match `segment`. docs/INSTANCES.MD "Narrowing a group".
   */
  narrows: boolean;
  module: LoadedModule;
}

export interface LoadedModule {
  description: string | null;
  descriptionRenderer?: (context: RuleGuidanceContext) => unknown;
  guidance: string;
  guidanceRenderer?: (context: RuleGuidanceContext) => unknown;
  /** Absent when the module has nothing to check; guidance alone is a rule. */
  lint?: (context: unknown) => unknown;
  /** Every match must be a declared instance; an anonymous one is reported. docs/INSTANCES.MD. */
  abstract: boolean;
  referenceImplementation: string | null;
  /** Named absence policy; on collections, derived from the minimum for rendering. */
  optional: boolean;
  minMatches?: number;
  instanceOf?: string;
  /** docs/TYPES.MD "aggregate". Always false for structural rules. */
  aggregate: boolean;
  targets: string[] | null;
  /** A file-creation template, available only on structural rules. */
  template: TemplateDefinition | null;
  /** Named groupings, available only on dynamic structural rules. */
  groups: Grouping[];
  /** The module's own `locked` export, when it has one. docs/LOCKS.MD. */
  lockExport?: boolean;
  /** Whether the module is locked, its own export or its directory's. */
  locked: boolean;
  /** The module whose `locked` export decided it; null when nothing did. */
  lockedBy: string | null;
  /** The module's own `frozen` export: its files keep their content. docs/LOCKS.MD "Frozen files". */
  frozenExport?: boolean;
  /** No file joins or leaves the module's files. docs/LOCKS.MD "Sealed collections". */
  sealed?: true;
  /** Contributing layer files for this module, ordered base to local. */
  sources?: LayerSource[];
  /** Contributing layer lint checks for this module, ordered base to local. */
  checks?: LayerCheck[];
  /** True when a non-local base layer explicitly froze this module. */
  baseFrozen?: boolean;
  /** True when a non-local base layer explicitly sealed this module. */
  baseSealed?: boolean;
}

/** A module's lock and the module that set it. docs/LOCKS.MD "Which lock applies". */
export interface Lock {
  locked: boolean;
  /** Espalier-relative path of the module whose export decided it; null for the unlocked default. */
  by: string | null;
}

/** The lock of an espalier directory: its own module's export, else the nearest enclosing one's. */
export function directoryLock(nodes: ReadonlyMap<string, NodeDoc>, at: string): Lock {
  for (let directory = at; ; directory = directory.includes("/") ? directory.slice(0, directory.lastIndexOf("/")) : "") {
    const lock = nodes.get(directory)?.lockExport;
    if (lock !== undefined) return { locked: lock, by: directory === "" ? NODE_DESCRIPTION : `${directory}/${NODE_DESCRIPTION}` };
    if (directory === "") return { locked: false, by: null };
  }
}

/**
 * One layer of an espalier that extends another, by what it alone declares:
 * layers do not merge `locked`, so each answers for its own modules and
 * limits the layers above it. docs/LOCKS.MD "Across layers".
 */
export interface EspalierLayer {
  /** Display label: the `extends` specifier for base layers, or `espalierRoot` for local. */
  label: string;
  /** The consuming repository's own layer, always the last. */
  local: boolean;
  /** This layer's own directory modules, before any merging. */
  nodes: ReadonlyMap<string, NodeDoc>;
  /** Every directory of this layer's rule tree, `""` included when it holds anything. */
  directories: ReadonlySet<string>;
  /** This layer's rule modules, each with its own `locked` export. */
  rules: ReadonlyMap<string, boolean | undefined>;
}

/**
 * What several layers say of one path: the lowest that locks it, else the
 * lowest that says anything. Only the first layer that has the path and those
 * above it are asked, since a layer beneath locks nothing it does not have.
 * Null when no layer has it. docs/LOCKS.MD "Across layers".
 */
function joinLocks(layers: readonly EspalierLayer[], has: (layer: EspalierLayer) => boolean, lockOf: (layer: EspalierLayer) => Lock): Lock | null {
  const lowest = layers.findIndex(has);
  if (lowest === -1) return null;
  const locks = layers.slice(lowest).map(lockOf);
  return locks.find((lock) => lock.locked) ?? locks.find((lock) => lock.by !== null) ?? { locked: false, by: null };
}

/** The lock some of `layers` puts on a directory, and the layer it comes from; null when none locks it. */
export function limitingLock(layers: readonly EspalierLayer[], at: string): (Lock & { layer: string }) | null {
  for (const layer of layers) {
    const lock = directoryLock(layer.nodes, at);
    if (lock.locked) return { ...lock, layer: layer.label };
  }
  return null;
}

/** As `limitingLock`, for a module, which its layer may lock by itself. */
function limitingModuleLock(layers: readonly EspalierLayer[], modulePath: string): (Lock & { layer: string }) | null {
  for (const layer of layers) {
    const lock = moduleLock(layer.nodes, modulePath, layer.rules.get(modulePath));
    if (lock.locked) return { ...lock, layer: layer.label };
  }
  return null;
}

/**
 * The lock of a directory of a compiled espalier: locked when a layer locks
 * its path and that layer, or one beneath it, holds the directory. One no
 * layer holds, which an instance inherits, is as the directory above it.
 * docs/LOCKS.MD "Across layers".
 */
export function espalierLock(espalier: Pick<Espalier, "nodes" | "layers">, at: string): Lock {
  const { layers } = espalier;
  if (layers === undefined) return directoryLock(espalier.nodes, at);
  for (let directory = at; ; directory = directoryOf(directory)) {
    const lock = joinLocks(layers, (layer) => layer.directories.has(directory), (layer) => directoryLock(layer.nodes, directory));
    if (lock !== null) return lock;
    if (directory === "") return { locked: false, by: null };
  }
}

/**
 * The espalier directories that speak for the files of one, most specific
 * first: itself, then, where it or a directory above it is a declared
 * instance, the same place under the contract. Freezing and sealing protect
 * files, and declaring a member adds guidance without taking it out of its
 * contract's collection. Locks protect modules, so they do not follow this.
 * docs/LOCKS.MD "Frozen files".
 */
export function contractDirectories(nodes: ReadonlyMap<string, NodeDoc>, at: string, steps?: ReadonlyMap<string, StepDirectory>): string[] {
  const recursive = recursiveSpeakers(at, steps);
  if (recursive !== null) return recursive.speakers;
  const parts = at.split("/").filter(Boolean);
  for (let depth = parts.length; depth > 0; depth -= 1) {
    const instance = parts.slice(0, depth).join("/");
    const reference = nodes.get(instance)?.instanceOf;
    // A declaration at depth is not a relative path; `steps` places it.
    if (reference === undefined || isRecursiveReference(reference)) continue;
    const contract = path.posix.normalize(path.posix.join(instance, reference));
    return [at, ...contractDirectories(nodes, [contract, ...parts.slice(depth)].join("/"))];
  }
  return [at];
}

/**
 * The directory modules that speak for files beneath an espalier directory
 * that a recursive contract reaches, most specific first, and the directory
 * holding the contract, whose levels speak after them; null for any other
 * directory. Statements about one real directory come before the contract's
 * statement about all of them: a declared instance's own directories, then
 * declared instances and named levels on the way, deepest first; then the
 * contract's directories, its own last. docs/LOCKS.MD "Beneath a recursive
 * directory".
 */
function recursiveSpeakers(at: string, steps?: ReadonlyMap<string, StepDirectory>): { speakers: string[]; parent: string } | null {
  const parts = at.split("/").filter(Boolean);
  const prefix = (count: number): string => parts.slice(0, count).join("/");
  for (let index = 0; index < parts.length; index += 1) {
    const step = steps?.get(prefix(index + 1));
    const contract = step?.contract ?? (RECURSIVE_NAME.test(quoteMask(parts[index]!)) ? prefix(index + 1) : undefined);
    if (contract === undefined) continue;
    // Deepest first: statements about real directories, then the contract's.
    const real: string[] = [];
    const equivalents: string[] = [];
    if (step === undefined) {
      for (let depth = parts.length; depth > index + 1; depth -= 1) equivalents.push([contract, ...parts.slice(index + 1, depth)].join("/"));
    } else {
      // Steps and the contract's children that lead back, named at their real
      // paths, follow each other from the directory holding the contract; a
      // declared one's own directories are named where it is.
      let equivalent: string[] = [contract];
      let declared = false;
      for (let depth = index + 1; depth <= parts.length; depth += 1) {
        const here = prefix(depth);
        const entry = steps!.get(here);
        if (entry !== undefined && entry.child === undefined) {
          real.unshift(here);
          equivalent = [contract];
          declared = entry.declared;
          continue;
        }
        if (entry !== undefined) {
          real.unshift(here);
          equivalent = [entry.child!];
          equivalents.unshift(entry.child!);
          declared = entry.declared;
          continue;
        }
        equivalent = [...equivalent, parts[depth - 1]!];
        if (declared) real.unshift(here);
        equivalents.unshift(equivalent.join("/"));
      }
    }
    return { speakers: [...real, ...equivalents, contract], parent: prefix(index) };
  }
  return null;
}

/**
 * The nearest directory module's statement about files beneath an espalier
 * directory, and which module made it: at each level the directory itself,
 * then its contract equivalents, then the level above. Beneath a recursive
 * contract, `steps` gives the order of `recursiveSpeakers` first.
 */
function nearestStatement(nodes: ReadonlyMap<string, NodeDoc>, at: string, statement: (doc: NodeDoc) => boolean | undefined, steps?: ReadonlyMap<string, StepDirectory>): Lock {
  const said = (speaker: string): Lock | null => {
    const doc = nodes.get(speaker);
    const value = doc === undefined ? undefined : statement(doc);
    return value === undefined ? null : { locked: value, by: speaker === "" ? NODE_DESCRIPTION : `${speaker}/${NODE_DESCRIPTION}` };
  };
  const recursive = recursiveSpeakers(at, steps);
  if (recursive !== null) {
    for (const speaker of recursive.speakers) {
      const found = said(speaker);
      if (found !== null) return found;
    }
    at = recursive.parent;
  }
  for (let directory = at; ; directory = directory.includes("/") ? directory.slice(0, directory.lastIndexOf("/")) : "") {
    for (const speaker of contractDirectories(nodes, directory)) {
      const found = said(speaker);
      if (found !== null) return found;
    }
    if (directory === "") return { locked: false, by: null };
  }
}

/** Whether files beneath an espalier directory are frozen, and which directory module said so. */
export function directoryFrozen(nodes: ReadonlyMap<string, NodeDoc>, at: string, steps?: ReadonlyMap<string, StepDirectory>): Lock {
  return nearestStatement(nodes, at, (doc) => doc.frozenExport, steps);
}

/**
 * Whether an espalier directory lies in a sealed directory, so no file joins
 * or leaves it, and which directory module sealed it: the nearest `sealed`
 * statement, since `sealed = false` takes a subtree out of the seals above.
 * docs/LOCKS.MD "Sealed collections".
 */
export function directorySealed(nodes: ReadonlyMap<string, NodeDoc>, at: string, steps?: ReadonlyMap<string, StepDirectory>): Lock {
  return nearestStatement(nodes, at, (doc) => doc.sealed, steps);
}

/** The lock of a module file: its own export, else its directory's. */
export function moduleLock(nodes: ReadonlyMap<string, NodeDoc>, modulePath: string, own: boolean | undefined): Lock {
  if (own !== undefined) return { locked: own, by: modulePath };
  const cut = modulePath.lastIndexOf("/");
  return directoryLock(nodes, cut === -1 ? "" : modulePath.slice(0, cut));
}

/**
 * The module kind determines requiredness defaults and valid exports. A
 * `group` module is a dynamic name with `instanceOf`: a declared group.
 */
type ModuleKind = "constraint" | "static" | "dynamic" | "group";

/**
 * What a rule reports as its `pattern`: the declaration exactly as authored,
 * relative to the rule-tree root. Placeholder names, masks and
 * back-references survive, where a glob would have lost them. The matched
 * `path` and the `captures` carry everything the declaration leaves open.
 */
export function declaration(modulePath: string): string {
  return modulePath.slice(0, -".mjs".length);
}

export interface StructuralRule {
  /** Espalier-relative module path, e.g. `clients/[provider]/client.ts.mjs`. */
  modulePath: string;
  /** The declaration as authored, e.g. `clients/[provider]/client.ts`: the module path without `.mjs`. */
  pattern: string;
  module: LoadedModule;
  segments?: Segment[];
  inherited?: StructuralRule[];
  templateRule?: StructuralRule;
}

export interface TrieNode {
  /** Authored form of this segment: `clients`, `[provider]`, `client.ts`, `'[slug]'`. What a reference names. */
  display: string;
  /**
   * How the segment reads in the repository: a static name as the repository
   * holds it, `[slug]` for `'[slug]'`, and any other name as authored.
   */
  name: string;
  segment: Segment;
  captures: string[];
  children: Map<string, TrieNode>;
  /** Set when this node is a file leaf. */
  rule: StructuralRule | null;
  directory?: boolean;
  baseSegment?: Segment;
  instanceOf?: string;
  optional?: boolean;
  /** A dynamic directory whose every match must be a declared instance. */
  abstract?: boolean;
  /**
   * The recursive contract this static directory is a step of: a declared
   * instance, which also has `instanceOf`, or a named level.
   * docs/INSTANCES.MD "Declaring an instance at depth".
   */
  stepOf?: TrieNode;
  /**
   * A named level, docs/INSTANCES.MD "Directories on the way"; the field
   * keeps the term's earlier name. Its children are only the steps the rule
   * tree names inside it, and the walk offers the contract's children beside
   * them.
   */
  pathDirectory?: true;
  /**
   * The contract, `[name](0..)`, whose level of depth zero this directory is:
   * the directory that holds it. Its children are its own, and the walk
   * offers the contract's children beside them. docs/MATCHING.MD "The parent
   * as a level".
   */
  levelOf?: TrieNode;
  /**
   * The directory holding a `[name](0..)` contract, declared an instance of it
   * by its own directory module, which names the contract's segment in
   * `instanceOf`: it must exist unless `optional`, and its declaration
   * occupies it. `module` is that directory module, espalier-relative.
   * docs/INSTANCES.MD "Declaring the parent".
   */
  declaredLevel?: { optional: boolean; module: string };
  /**
   * A module or directory the parent of a `[name](0..)` contract writes, at
   * depth zero, with the name of one of the contract's own: the contract's
   * node it refines. A refined directory's children are only the ones it
   * refines, and the walk offers the contract's beside them.
   */
  refines?: TrieNode;
  /**
   * The recursive contract a child directory of it leads back to, with
   * `{name}+` or `{name}(0..)`: beneath this directory a name none of its own
   * children claims is one more step of the contract. Under `(0..)` the
   * directory is a level of the contract as well, and has `levelOf` too.
   * docs/MATCHING.MD "Leading back to the contract".
   */
  leadsBack?: TrieNode;
  /** With `leadsBack`: the way back as the rule tree writes it, which only the layout shows. */
  wayBack?: TrieNode;
  /**
   * A static directory the rule tree names at its real path where the walk
   * would take one of a contract's child directories that leads back, or one
   * on the way to such a child: that child. Its own children are the
   * directories named beneath it, and the walk offers the child's beside them.
   */
  through?: TrieNode;
}

export interface Constraint {
  modulePath: string;
  /** The rule name before any extension selector, e.g. `no-as-any`. */
  name: string;
  /** Directory segments, containing exactly one recursive placeholder. */
  directory: Segment[];
  /** Filename extension selector; null when the module selects with `targets`. */
  extension: string | null;
  /** The declaration as authored, e.g. `src/[...path]/no-as-any.{ts,tsx}`: the module path without `.mjs`. */
  pattern: string;
  module: LoadedModule;
}

/** Directory metadata and rendered prose, independently of file rules. */
export interface NodeDoc {
  /** Fold this directory and its descendants into an enclosing document. */
  fold: boolean;
  /** The one line that appears in the project map. */
  description: string | null;
  renderDescription?: (context: DirectoryGuidanceContext) => unknown;
  /** The rendered Markdown guidance. */
  body: string;
  render?: (context: DirectoryGuidanceContext) => unknown;
  source?: string;
  instanceOf?: string;
  optional?: boolean;
  /** Every directory this pattern matches must be a declared instance. */
  abstract?: boolean;
  /**
   * The directory has no module: a file an overlay names inside it makes it
   * an instance of a contract a base locks. docs/INSTANCES.MD "Under a base's lock".
   */
  implicit?: true;
  /**
   * The directory module's own `locked` export, the topmost layer's where
   * several have one. `espalierLock` answers whether it is locked.
   */
  lockExport?: boolean;
  /** The directory module's own `frozen` export: files beneath keep their content. */
  frozenExport?: boolean;
  /**
   * The directory module's own `sealed` export: true seals every file beneath,
   * false takes this subtree out of the seals above. docs/LOCKS.MD "Sealed collections".
   */
  sealed?: boolean;
  /**
   * One repository directory this placeholder directory matches, with a
   * trailing slash: for a recursive contract, an instance of it. Validated
   * when the repository opens. docs/TYPES.MD "referenceImplementation".
   */
  referenceImplementation?: string;
  /** Contributing layer files for this directory module, ordered base to local. */
  sources?: LayerSource[];
}

/**
 * One module as the lock check sees it: what it says about locks, and what it
 * belongs to. docs/LOCKS.MD "Enforcing locks".
 */
export interface ModuleRecord {
  /** Espalier-relative path, e.g. `clients/[provider].ts.mjs` or `app/ESPALIER.mjs`. */
  path: string;
  /** Its own `locked` export, if any. */
  lockExport?: boolean;
  locked: boolean;
  lockedBy: string | null;
  /** The module path of the contract it declares an instance or group of. */
  contract?: string;
  /** Contributing layer files for this module, ordered base to local. */
  sources?: LayerSource[];
}

export interface Espalier {
  root: TrieNode;
  constraints: Constraint[];
  /** Every module read, by espalier-relative path. */
  modules: Map<string, ModuleRecord>;
  /**
   * Espalier-relative directory path to its directory metadata, with `""` for the
   * root. Kept beside the trie rather than on it: a placeholder directory's
   * module speaks for every directory its node is cloned into, and locks,
   * freezes and seals are read along authored paths. A static directory with
   * a module also has a node of its own. docs/MATCHING.MD "Node kinds".
   */
  nodes: Map<string, NodeDoc>;
  /** Each layer by itself, base to local (present when `extends` is set). */
  layers?: EspalierLayer[];
  /** Every declared instance and named level of a recursive contract, by rule-tree path. */
  steps: Map<string, StepDirectory>;
}

function emptyNode(display: string, segment: Segment): TrieNode {
  return { display, name: segmentName(segment), segment, captures: captureNames(segment), children: new Map(), rule: null };
}

/**
 * `literalName` is removed: a name holding brackets quotes them. The message
 * names what to rename the module or directory to. docs/MATCHING.MD "Literal names".
 */
function literalNameRemoved(code: "module_invalid_export" | "malformed_node_description", at: string, name: string | null, value: unknown): never {
  const quoted = name === null ? null : quoteName(name);
  return fail(code, `${at}: \`literalName\` is removed; ${value === true && quoted !== null && quoted !== name
    ? `quote the name instead: rename "${name}" to "${quoted}" and drop the export (espalier migrate does both)`
    : "quote the brackets or braces in a name instead, and drop the export"}`);
}

export function listEntries(absolute: string, skip: IgnoreRule[] = []): string[] {
  return collectEntries(absolute, "", skip);
}

function collectEntries(
  absolute: string,
  prefix: string,
  skip: IgnoreRule[],
  ancestors?: Set<string>,
): string[] {
  const found: string[] = [];
  // The espalier tree follows links for the same reason the repository does —
  // docs/CONFIG.MD "Symlinks" — which is what lets two espaliers share a rule
  // module by linking it rather than copying it. Nothing here is subject to
  // `ignore`, so a link that will not resolve has no way to be excused: it is a
  // rule the run cannot read, and the run stops.
  const seen = ancestors ?? new Set<string>([identify(absolute)]);

  for (const entry of readEntries(absolute, prefix).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  )) {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    const at = path.join(absolute, entry.name);
    // This directory is reserved for tool bookkeeping, not authored rules.
    if (relative === ".cache") continue;
    if (entry.isDirectory() && ignores(skip, relative, true)) continue;
    // Resolve no excluded link, including a broken one. File-shaped grammar
    // exclusions still fail; a directory-only exclusion is a subtree boundary.
    if (entry.isSymbolicLink() && ignores(skip, relative, true)) {
      if (ignores(skip, relative) &&
          ((entry.name === NODE_DESCRIPTION || entry.name === LEGACY_NODE_DESCRIPTION) || entry.name.endsWith(".mjs"))) {
        fail("skip_hides_grammar", `${relative}: skip hides a rule module or ${NODE_DESCRIPTION}`, { path: relative });
      }
      continue;
    }
    const resolved = inspect(entry, at, relative);

    if (resolved.kind === "directory") {
      if (ignores(skip, relative, true)) continue;
      // A link onto an ancestor, which is the only arrangement that would not
      // terminate. Two links onto one directory are two rule paths, and an
      // espalier declaring the same rule twice is caught where every other
      // duplicate is — `duplicate_structural_rule`, with both paths named.
      if (seen.has(resolved.id!)) continue;
      seen.add(resolved.id!);
      found.push(...collectEntries(at, relative, skip, seen));
      seen.delete(resolved.id!);
    } else if (resolved.kind === "file") {
      if (ignores(skip, relative)) {
        // Excluded directories were pruned above. Grammar encountered in an
        // inspected directory cannot be individually hidden by a file pattern.
        if ((entry.name === NODE_DESCRIPTION || entry.name === LEGACY_NODE_DESCRIPTION) || entry.name.endsWith(".mjs")) {
          fail(
            "skip_hides_grammar",
            `${relative}: skip hides a rule module or ${NODE_DESCRIPTION}`,
            { path: relative },
          );
        }
        continue;
      }
      found.push(relative);
    }
  }

  return found;
}

/** The identity of a directory already known to open — the tree root. */
function identify(absolute: string): string {
  const stats = statSync(absolute);
  return `${stats.dev}:${stats.ino}`;
}

/** Recover V8's parse location without evaluating the failed module again.
 * docs/ERRORS.MD "Rule-module parse locations".
 */
function syntaxLocation(absolute: string, cause: unknown): { line: number; column?: number } | null {
  if (!(cause instanceof SyntaxError)) return null;
  try {
    const checked = spawnSync(process.execPath, ["--check", "--input-type=module"], {
      input: readFileSync(absolute, "utf8"),
      encoding: "utf8",
      timeout: 3000,
      maxBuffer: 1024 * 1024,
      // Check only syntax: do not inherit preloads, loaders, or output caches.
      env: {
        ...process.env,
        NODE_OPTIONS: "",
        NODE_V8_COVERAGE: undefined,
        NODE_COMPILE_CACHE: undefined,
        NODE_DISABLE_COMPILE_CACHE: "1",
      },
    });
    if (checked.error || checked.status !== 1) return null;
    const lines = checked.stderr.split(/\r?\n/);
    const at = lines.findIndex((line) => /^\[stdin\]:\d+$/.test(line));
    if (at === -1) return null;
    const line = Number(lines[at]!.slice("[stdin]:".length));
    if (!Number.isSafeInteger(line) || line < 1) return null;
    const caret = /^([ \t]*)\^/.exec(lines[at + 2] ?? "");
    return { line, ...(caret === null ? {} : { column: caret[1]!.length + 1 }) };
  } catch {
    return null;
  }
}

/**
 * Node caches a module by its URL for the life of the process, so a command
 * that edits espalier modules and then compiles again, as `guard` does,
 * imports them under a new generation. Ordinary runs compile once and never
 * advance it.
 */
let generation = 0;

/** Read espalier modules afresh on the next compile. */
export function reimportModules(): void {
  generation += 1;
}

export function moduleUrl(absolute: string): string {
  const href = pathToFileURL(absolute).href;
  return generation === 0 ? href : `${href}?generation=${generation}`;
}

/** Import a rule module, turning a syntax error into a located failure. */
async function importRuleModule(absolute: string, modulePath: string, root: string): Promise<RuleModule> {
  try {
    return (await import(moduleUrl(absolute))) as RuleModule;
  } catch (cause) {
    const location = syntaxLocation(absolute, cause);
    const source = path.relative(root, absolute).split(path.sep).join("/");
    const label = location === null
      ? modulePath
      : `${source}:${location.line}${location.column === undefined ? "" : `:${location.column}`}`;
    fail(
      "module_import_failed",
      `${label} could not be imported: ${(cause as Error).message}`,
      { path: source, ...location },
    );
  }
}

async function loadModule(
  absolute: string,
  modulePath: string,
  kind: ModuleKind,
  root: string,
  imported?: RuleModule,
  source?: LayerSource,
): Promise<LoadedModule> {
  const structural = kind !== "constraint";
  const loaded = imported ?? await importRuleModule(absolute, modulePath, root);
  if (loaded.abstract !== undefined && typeof loaded.abstract !== "boolean") {
    fail("module_invalid_export", `${modulePath}: \`abstract\` must be a boolean`);
  }
  if (loaded.abstract === true && kind !== "dynamic") {
    fail("module_invalid_export", `${modulePath}: \`abstract\` applies to a dynamic structural rule, whose every match must then be a declared instance`);
  }

  if (loaded.locked !== undefined && typeof loaded.locked !== "boolean") {
    fail("module_invalid_export", `${modulePath}: \`locked\` must be a boolean`);
  }
  if (loaded.frozen !== undefined && typeof loaded.frozen !== "boolean") {
    fail("module_invalid_export", `${modulePath}: \`frozen\` must be a boolean`);
  }
  if (loaded.frozen !== undefined && kind === "constraint") {
    fail("module_invalid_export", `${modulePath}: \`frozen\` has no meaning on a constraint, which owns no files; freeze the rule or directory that owns them`);
  }
  if (loaded.sealed !== undefined && typeof loaded.sealed !== "boolean") {
    fail("module_invalid_export", `${modulePath}: \`sealed\` must be a boolean`);
  }
  if (loaded.sealed !== undefined && kind === "constraint") {
    fail("module_invalid_export", `${modulePath}: \`sealed\` has no meaning on a constraint, which owns no files; seal the rule or directory that owns them`);
  }

  if ("unobservedImplementationDependencies" in loaded) fail("module_invalid_export", `${modulePath}: unobservedImplementationDependencies is not supported`);
  if ("rule" in loaded) {
    fail("module_invalid_export", `${modulePath}: \`rule\` was renamed to \`guidance\`; espalier migrate rewrites it`);
  }
  if (loaded.guidance !== undefined && typeof loaded.guidance !== "string" && typeof loaded.guidance !== "function") {
    fail("module_invalid_export", `${modulePath}: \`guidance\` must be a string or function`);
  }
  if (loaded.lint !== undefined && typeof loaded.lint !== "function") {
    fail("module_invalid_export", `${modulePath}: \`lint\` must be a function`);
  }
  if (loaded.description !== undefined && typeof loaded.description !== "string" && typeof loaded.description !== "function") {
    fail("module_invalid_export", `${modulePath}: \`description\` must be a string or function`);
  }
  if ("example" in loaded) {
    fail(
      "module_invalid_export",
      `${modulePath}: \`example\` was renamed to \`referenceImplementation\``,
    );
  }
  if (
    loaded.referenceImplementation !== undefined &&
    typeof loaded.referenceImplementation !== "string"
  ) {
    fail(
      "module_invalid_export",
      `${modulePath}: \`referenceImplementation\` must be a string`,
    );
  }
  if (loaded.optional !== undefined && typeof loaded.optional !== "boolean") {
    fail("module_invalid_export", `${modulePath}: \`optional\` must be a boolean`);
  }
  if (loaded.optional !== undefined && kind === "constraint") {
    fail(
      "module_invalid_export",
      `${modulePath}: \`optional\` has no meaning on a constraint; constraints never require a file`,
    );
  }
  if (kind === "dynamic" && loaded.optional !== undefined) {
    fail("module_invalid_export", `${modulePath}: use minMatches on dynamic collections; optional applies only to named members`);
  }
  if (loaded.minMatches !== undefined && (kind !== "dynamic" ||
      !Number.isSafeInteger(loaded.minMatches) || (loaded.minMatches as number) < 0)) {
    fail("module_invalid_export", `${modulePath}: minMatches must be a nonnegative safe integer on a dynamic leaf`);
  }
  if (loaded.instanceOf !== undefined && ((kind !== "static" && kind !== "group") ||
      typeof loaded.instanceOf !== "string" || loaded.instanceOf.length === 0)) {
    fail("module_invalid_export", `${modulePath}: instanceOf must name a contract on a static leaf or a group's name`);
  }
  if (kind === "group") {
    for (const key of ["template", "referenceImplementation"] as const) {
      if (loaded[key] !== undefined) {
        fail("module_invalid_export", `${modulePath}: \`${key}\` describes one file, and a declared group is a set of files; it stays on the rule`);
      }
    }
  }
  if (loaded.aggregate !== undefined && typeof loaded.aggregate !== "boolean") {
    fail("module_invalid_export", `${modulePath}: \`aggregate\` must be a boolean`);
  }
  if (
    loaded.targets !== undefined &&
    (!Array.isArray(loaded.targets) ||
      loaded.targets.length === 0 ||
      loaded.targets.some(
        (target) =>
          typeof target !== "string" ||
          target.length === 0 ||
          target.startsWith("!") ||
          target.startsWith("/") ||
          target.split("/").includes("..")
      ))
  ) {
    fail(
      "module_invalid_export",
      `${modulePath}: \`targets\` must be a non-empty array of non-empty relative positive glob strings`
    );
  }
  if (loaded.template !== undefined) {
    const problem = templateDefinitionProblem(loaded.template);
    if (problem !== null) {
      fail("module_invalid_export", `${modulePath}: \`template\` ${problem}`);
    }
    if (!structural) {
      fail(
        "module_invalid_export",
        `${modulePath}: \`template\` has no meaning on a constraint; templates create structurally owned files`,
      );
    }
  }
  if (loaded.aggregate !== undefined && kind !== "constraint") {
    fail(
      "module_invalid_export",
      `${modulePath}: \`aggregate\` has no meaning on a structural rule; structural rules run once per owned file`,
    );
  }
  if (loaded.targets !== undefined && kind !== "constraint") {
    fail(
      "module_invalid_export",
      `${modulePath}: \`targets\` is available only to constraint modules; structural rules define ownership`
    );
  }
  const groups = loaded.groups === undefined ? [] : parseGroups(loaded.groups, modulePath, kind, source);

  return {
    description: typeof loaded.description === "string" ? loaded.description : null,
    ...(typeof loaded.description === "function"
      ? { descriptionRenderer: loaded.description as (context: RuleGuidanceContext) => unknown } : {}),
    guidance: typeof loaded.guidance === "string" ? loaded.guidance : "",
    ...(typeof loaded.guidance === "function"
      ? { guidanceRenderer: loaded.guidance as (context: RuleGuidanceContext) => unknown } : {}),
    ...(loaded.lint === undefined ? {} : { lint: loaded.lint as (context: unknown) => unknown }),
    abstract: loaded.abstract === true,
    referenceImplementation:
      typeof loaded.referenceImplementation === "string"
        ? loaded.referenceImplementation
        : null,
    optional: kind === "dynamic" ? (loaded.minMatches ?? 0) === 0 : loaded.optional === true,
    minMatches: kind === "dynamic" ? loaded.minMatches as number | undefined : undefined,
    instanceOf: loaded.instanceOf as string | undefined,
    aggregate: loaded.aggregate === true,
    targets:
      loaded.targets === undefined
        ? null
        : [...new Set(loaded.targets as string[])].sort((left, right) => left.localeCompare(right)),
    template: isTemplateDefinition(loaded.template) ? loaded.template : null,
    groups,
    ...(loaded.locked === undefined ? {} : { lockExport: loaded.locked as boolean }),
    ...(loaded.frozen === undefined ? {} : { frozenExport: loaded.frozen as boolean }),
    ...(loaded.sealed === true ? { sealed: true as const } : {}),
    ...(source === undefined ? {} : {
      sources: [source],
      checks: loaded.lint === undefined ? [] : [{ ...source, lint: loaded.lint as (context: unknown) => unknown }],
      ...(!source.local && loaded.frozen === true ? { baseFrozen: true } : {}),
      ...(!source.local && loaded.sealed === true ? { baseSealed: true } : {}),
    }),
    // Resolved once every directory module is read. docs/LOCKS.MD.
    locked: false,
    lockedBy: null,
  };
}

const GROUP_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/**
 * The shape of `groups`, without reference to the rule's path: which captures
 * exist is checked where the path is parsed, so a wrong name is reported
 * beside the names that do exist.
 */
function parseGroups(raw: unknown, modulePath: string, kind: ModuleKind, source?: LayerSource): Grouping[] {
  const bad = (reason: string): never => fail("module_invalid_export", `${modulePath}: \`groups\` ${reason}`);
  if (kind !== "dynamic") bad("has meaning only on a dynamic structural rule, whose captures identify the groups");
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) bad("must be an object naming each grouping");
  const groups: Grouping[] = [];
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!GROUP_NAME.test(name)) bad(`names a grouping "${name}", which is not an identifier`);
    if (value === null || typeof value !== "object" || Array.isArray(value)) bad(`.${name} must be an object with by`);
    const grouping = value as Record<string, unknown>;
    const by = grouping["by"];
    // Without `by`, it adds to the inherited grouping of that name; materialization finds it.
    const extending = by === undefined;
    if (!extending && (!Array.isArray(by) || by.some((entry) => typeof entry !== "string") || new Set(by).size !== by.length)) {
      bad(`.${name}.by must be an array of distinct capture names`);
    }
    if (extending && grouping["description"] !== undefined) {
      bad(`.${name} has no \`by\`, so it adds to the inherited grouping of that name, whose description it cannot replace`);
    }
    if (extending && (grouping["abstract"] === false || grouping["sealed"] === false)) {
      bad(`.${name} adds to an inherited grouping, and may only tighten it: set abstract or sealed to true, or leave it out`);
    }
    if (grouping["description"] !== undefined && (typeof grouping["description"] !== "string" || grouping["description"].trim() === "")) {
      bad(`.${name}.description must be a non-empty string`);
    }
    if ("rule" in grouping) bad(`.${name}.rule was renamed to guidance; espalier migrate rewrites it`);
    if (grouping["guidance"] !== undefined && typeof grouping["guidance"] !== "string") bad(`.${name}.guidance must be a string`);
    if (grouping["lint"] !== undefined && typeof grouping["lint"] !== "function") bad(`.${name}.lint must be a function`);
    if (grouping["abstract"] !== undefined && typeof grouping["abstract"] !== "boolean") bad(`.${name}.abstract must be a boolean`);
    if (grouping["sealed"] !== undefined && typeof grouping["sealed"] !== "boolean") bad(`.${name}.sealed must be a boolean`);
    if ("frozen" in grouping) {
      bad(`.${name}.frozen: a grouping holds every file of its rule, so freezing it would freeze the rule; freeze the rule, or one declared group`);
    }
    if (!extending && grouping["abstract"] === true && (by as string[]).length === 0) {
      bad(`.${name} groups by no captures, so its one group per directory has no name to declare it by; it cannot be abstract`);
    }
    const key = JSON.stringify([...((by ?? []) as string[])].sort());
    const twin = extending ? undefined : groups.find((other) => other.extends !== null && JSON.stringify([...other.by].sort()) === key);
    if (twin !== undefined) bad(`.${name} and .${twin.name} group by the same captures; one grouping can carry both rules`);
    groups.push({
      name, by: extending ? [] : by as string[], description: typeof grouping["description"] === "string" ? grouping["description"].trim() : null,
      guidance: typeof grouping["guidance"] === "string" ? grouping["guidance"] : "",
      abstract: grouping["abstract"] === true, sealed: grouping["sealed"] === true, instances: [],
      ...(extending ? { extends: null } : {}),
      ...(source !== undefined && typeof grouping["lint"] === "function"
        ? { checks: [{ ...source, lint: grouping["lint"] as (context: unknown) => unknown }] }
        : {}),
    });
  }
  return groups;
}

/**
 * Reads an `ESPALIER.MD`. YAML frontmatter carries `description` and `fold`;
 * the markdown body is the long form. All three fields are optional.
 */
export function readLegacyNodeDoc(absolute: string, modulePath: string): NodeDoc {
  const text = readFileSync(absolute, "utf8");
  const framed = /^---[^\S\n]*\r?\n(?:([\s\S]*?)\r?\n)?---[^\S\n]*(?:\r?\n|$)/.exec(text);

  if (framed === null) return { description: null, body: text.trim(), fold: false };

  let front: unknown;
  try {
    front = parseYaml(framed[1] ?? "");
  } catch (cause) {
    fail("malformed_node_description", `${modulePath}: frontmatter is not valid YAML: ${(cause as Error).message}`);
  }

  let description: string | null = null;
  let fold = false;
  if (front !== null && typeof front === "object" && !Array.isArray(front)) {
    const folded = (front as Record<string, unknown>)["fold"];
    if (folded !== undefined && typeof folded !== "boolean") {
      fail("malformed_node_description", `${modulePath}: \`fold\` must be a boolean`);
    }
    fold = folded === true;
    const value = (front as Record<string, unknown>)["description"];
    if (value !== undefined && typeof value !== "string") {
      fail("malformed_node_description", `${modulePath}: \`description\` must be a string`);
    }
    if (typeof value === "string") description = value;
  }

  return { description, body: text.slice(framed[0].length).trim(), fold };
}

/** The first dot separates the rule name from a possibly compound extension. */
function splitConstraintLeaf(leaf: string, modulePath: string): { name: string; extensions: string[] | null } {
  if (leaf.includes("'")) {
    fail("malformed_constraint_leaf", `${modulePath}: "${leaf}" holds a quote; a constraint's leaf is a rule name and a selector, not a path, and takes no quotes`);
  }
  const dot = leaf.indexOf(".");
  const name = dot === -1 ? leaf : leaf.slice(0, dot);
  if (name === "" || /[\[\]{}]/.test(name)) {
    fail("malformed_constraint_leaf", `${modulePath}: "${leaf}" needs a rule name before its selector`);
  }
  if (dot === -1) return { name, extensions: null };

  const suffix = leaf.slice(dot + 1);
  const braced = /^\{([^{}]*)\}$/.exec(suffix);
  const extensions = braced === null ? [suffix] : braced[1]!.split(",").map((entry) => entry.trim());
  if (
    extensions.some((extension) =>
      extension.split(".").some((part) => part === "" || /[\[\]{},*?/]/.test(part))
    ) || new Set(extensions).size !== extensions.length
  ) {
    fail("malformed_constraint_leaf", `${modulePath}: malformed extension selector in "${leaf}"`);
  }
  return { name, extensions };
}

function insert(root: TrieNode, segments: Segment[], rule: StructuralRule): void {
  let node = root;

  for (const [index, segment] of segments.entries()) {
    const key = trieKey(segment);
    let child = node.children.get(key);

    if (child === undefined) {
      child = emptyNode(segment.source, segment);
      node.children.set(key, child);
    } else if (child.captures.join("|") !== captureNames(segment).join("|")) {
      // A dynamic directory is one node in the trie, so it has one name.
      fail(
        "inconsistent_capture_names",
        `${rule.modulePath}: "${segment.source}" and "${child.display}" describe the same directory under two names`,
        { here: segment.source, there: child.display },
      );
    }

    node = child;

    if (index === segments.length - 1) {
      if (node.rule !== null) {
        fail(
          "duplicate_structural_rule",
          `${rule.modulePath} and ${node.rule.modulePath} both govern the same path`,
        );
      }
      node.rule = rule;
    }
  }
}

/**
 * Overlapping dynamic siblings conflict unless strict containment chooses a
 * winner. Only peers competing for the same role need comparison: two leaves
 * owning files or two directories claiming subtrees. A directory beside a leaf
 * is not a conflict: a directory never owns a file, and match.ts selects the
 * role the segment needs.
 */
function checkSiblings(node: TrieNode, at: string): void {
  const children = [...node.children.values()];
  const shown = (child: TrieNode): string => `${at === "" ? "" : `${at}/`}${child.display}`;

  // docs/MATCHING.MD "Recursive directories": one recursive contract in a
  // directory, and beneath one, a dynamic child directory that one more step
  // of the contract could also be is ambiguous unless it is strictly narrower.
  const repeated = children.filter((child) => child.segment.repeat === true);
  if (repeated.length > 1) {
    fail("multiple_recursive_placeholders", `${shown(repeated[0]!)} and ${shown(repeated[1]!)} are two recursive directories in one directory, which holds at most one`, {
      left: repeated[0]!.display, right: repeated[1]!.display,
    });
  }
  // Beneath a child that leads back, a further step competes the same way.
  // docs/MATCHING.MD "Leading back to the contract".
  const loop = node.segment.repeat === true ? node : node.through === undefined && node.refines === undefined ? node.leadsBack : undefined;
  if (loop !== undefined) {
    for (const child of children) {
      if (!(child.children.size > 0 || child.directory === true) || specificity(child.segment) !== 3) continue;
      if (!intersectSegments(child.segment, loop.segment) || isStrictSubset(child.segment, loop.segment)) continue;
      const name = commonName(child.segment, loop.segment);
      fail(
        "ambiguous_siblings",
        `${shown(child)} and a further step of ${loop === node ? at : loop.display} can both match one name${name === null ? "" : `, such as "${name}",`} and the child is not strictly narrower, so ownership would be undecidable`,
        { left: child.display, right: loop.display, ...(name === null ? {} : { name }) },
      );
    }
  }

  // A level's own children and the contract's compete in it as siblings,
  // except where the level refines one. docs/MATCHING.MD "The parent as a level".
  const contract = node.levelOf;
  if (contract !== undefined) {
    const isDirectoryNode = (child: TrieNode): boolean => child.children.size > 0 || child.directory === true;
    for (const [key, own] of node.children) {
      if (own === contract || own.stepOf !== undefined || contract.children.has(key)) continue;
      for (const theirs of contract.children.values()) {
        if (specificity(own.segment) !== specificity(theirs.segment)) continue;
        if (!(own.rule !== null && theirs.rule !== null) && !(isDirectoryNode(own) && isDirectoryNode(theirs))) continue;
        if (!intersectSegments(own.segment, theirs.segment)) continue;
        if (own.segment.dynamic && theirs.segment.dynamic && (isStrictSubset(own.segment, theirs.segment) || isStrictSubset(theirs.segment, own.segment))) continue;
        const name = commonName(own.segment, theirs.segment);
        fail(
          "ambiguous_siblings",
          `${shown(own)} and ${shown(contract)}/${theirs.display} compete in ${at === "" ? "the project root" : `${at}/`}, a level of ${shown(contract)}, and can both match one name${name === null ? "" : `, such as "${name}",`} without a strictly narrower winner, so ownership would be undecidable`,
          { left: own.display, right: theirs.display, ...(name === null ? {} : { name }) },
        );
      }
    }
  }

  // Within a tier only. Static names cannot collide with each other, and a
  // static or resolved sibling beside a dynamic one is settled by specificity
  // rather than by guessing. docs/MATCHING.MD "Ambiguity is rejected".
  // Only siblings of one specificity compete; docs/MATCHING.MD "Ownership".
  const tiers = ([1, 2, 3] as const).map((rank) => children.filter((child) => specificity(child.segment) === rank));

  for (const peers of tiers) {
    for (let i = 0; i < peers.length; i += 1) {
      for (let j = i + 1; j < peers.length; j += 1) {
        const left = peers[i]!;
        const right = peers[j]!;

        const bothLeaves = left.rule !== null && right.rule !== null;
        const bothDirectories = (left.children.size > 0 || left.directory === true) && (right.children.size > 0 || right.directory === true);
        if (!bothLeaves && !bothDirectories) continue;

        if (!intersectSegments(left.segment, right.segment)) continue;
        const narrowerWinner = left.segment.dynamic && right.segment.dynamic
          && (isStrictSubset(left.segment, right.segment) || isStrictSubset(right.segment, left.segment));
        if (!narrowerWinner) {
          const name = commonName(left.segment, right.segment);
          fail(
            "ambiguous_siblings",
            `${at === "" ? "" : `${at}/`}${left.display} and ${at === "" ? "" : `${at}/`}${right.display} can both match one name${name === null ? "" : `, such as "${name}",`} without a strictly narrower winner, so ownership would be undecidable`,
            { left: left.display, right: right.display, ...(name === null ? {} : { name }) },
          );
        }
      }
    }
  }

  for (const child of node.children.values()) {
    checkSiblings(child, at === "" ? child.display : `${at}/${child.display}`);
  }
}

/** How `compile` reads a rule tree it did not write. */
export interface CompileOptions {
  /**
   * The tree is a base revision, which may predate a directory module
   * declaring its directory: a placeholder directory's module that nothing
   * reads, and a static directory's module that writes a directory another
   * way, are read as they were then, with no effect, rather than refused.
   * docs/LOCKS.MD "Checking against a base revision".
   */
  predatesDeclaringModules?: boolean;
  /**
   * No layer's lock limits the ones above it, so every overlay module means
   * what it says: a revision whose bases were upgraded since may declare what
   * they lock now. Never for a working tree.
   * docs/LOCKS.MD "Reading a revision after a base upgrade".
   */
  locksLimitNothing?: boolean;
}

interface ExplicitDirectoryExports {
  fold: boolean;
  optional: boolean;
  description: boolean;
  referenceImplementation: boolean;
  abstract?: boolean;
}

function joinGuidance(first: string, second: string): string {
  return [first.trim(), second.trim()].filter(Boolean).join("\n\n");
}

function composeDirectoryGuidance(
  baseDoc: NodeDoc,
  overDoc: NodeDoc,
): { body: string; render?: (context: DirectoryGuidanceContext) => unknown } {
  if (!baseDoc.render && !overDoc.render) {
    return { body: joinGuidance(baseDoc.body, overDoc.body) };
  }
  const baseRender = baseDoc.render;
  const baseBody = baseDoc.body;
  const overRender = overDoc.render;
  const overBody = overDoc.body;
  return {
    body: "",
    render: async (context: DirectoryGuidanceContext): Promise<string> => {
      const first = baseRender ? await baseRender(structuredClone(context)) : baseBody;
      if (typeof first !== "string") throw new TypeError("guidance must return a string");
      const second = overRender ? await overRender(structuredClone(context)) : overBody;
      if (typeof second !== "string") throw new TypeError("guidance must return a string");
      return joinGuidance(first, second);
    },
  };
}

function composeRuleGuidance(
  baseMod: LoadedModule,
  overMod: LoadedModule,
  modulePath: string,
): { guidance: string; guidanceRenderer?: (context: RuleGuidanceContext) => unknown } {
  if (!baseMod.guidanceRenderer && !overMod.guidanceRenderer) {
    return { guidance: joinGuidance(baseMod.guidance, overMod.guidance) };
  }
  const baseRender = baseMod.guidanceRenderer;
  const baseText = baseMod.guidance;
  const overRender = overMod.guidanceRenderer;
  const overText = overMod.guidance;
  return {
    guidance: "",
    guidanceRenderer: async (context: RuleGuidanceContext): Promise<string> => {
      const first = baseRender ? await renderRuleText(baseRender, context, modulePath) : baseText;
      const second = overRender ? await renderRuleText(overRender, context, modulePath) : overText;
      return joinGuidance(first ?? "", second ?? "");
    },
  };
}

/** Whether two `instanceOf` values name one contract: `./` and a rule's `.mjs` are not part of its name. */
function sameReference(left: string, right: string): boolean {
  const plain = (reference: string): string => reference.replace(/^\.\//, "").replace(/\.mjs$/, "");
  return plain(left) === plain(right);
}

function mergeDirectoryDocs(
  at: string,
  modulePath: string,
  baseDoc: NodeDoc,
  overDoc: NodeDoc,
  explicit: ExplicitDirectoryExports,
  priorNodes: ReadonlyMap<string, NodeDoc>,
  sourceEntry: LayerSource,
): NodeDoc {
  const baseFreeze = directoryFrozen(priorNodes, at);
  if (baseFreeze.locked && overDoc.frozenExport === false) {
    fail("layer_weakens_base", `${modulePath}: cannot unfreeze directory frozen by ${baseFreeze.by ?? "base"}`, { module: modulePath, export: "frozen", by: baseFreeze.by });
  }
  const baseSeal = directorySealed(priorNodes, at);
  if (baseSeal.locked && overDoc.sealed === false) {
    fail("layer_weakens_base", `${modulePath}: cannot unseal directory sealed by ${baseSeal.by ?? "base"}`, { module: modulePath, export: "sealed", by: baseSeal.by });
  }
  if (baseDoc.abstract === true && explicit.abstract === false) {
    fail("layer_weakens_base", `${modulePath}: cannot remove \`abstract\` from a base directory module`);
  }
  // The directory holding a `[name](0..)` contract is declared an instance by
  // its own module, so an overlay may add that one; `checkAddedLevels` holds
  // it to it once the tree is known. docs/INSTANCES.MD "Declaring the parent".
  const declaresLevel = baseDoc.instanceOf === undefined && overDoc.instanceOf !== undefined
    && isRecursiveReference(overDoc.instanceOf) && !overDoc.instanceOf.includes("/");
  if (overDoc.instanceOf !== undefined && !declaresLevel
    && (baseDoc.instanceOf === undefined || !sameReference(overDoc.instanceOf, baseDoc.instanceOf))) {
    fail("layer_weakens_base", `${modulePath}: cannot change \`instanceOf\` on a base directory module`);
  }
  if (baseDoc.instanceOf !== undefined && !baseDoc.optional && explicit.optional && overDoc.optional === true) {
    fail("layer_weakens_base", `${modulePath}: cannot make a required base directory instance optional`);
  }

  const instanceOf = baseDoc.instanceOf ?? overDoc.instanceOf;
  const guidance = composeDirectoryGuidance(baseDoc, overDoc);
  const lockExport = overDoc.lockExport ?? baseDoc.lockExport;
  const frozenExport = overDoc.frozenExport ?? baseDoc.frozenExport;
  const sealed = overDoc.sealed ?? baseDoc.sealed;
  const abstract = overDoc.abstract === true || baseDoc.abstract === true;
  const optional = explicit.optional ? overDoc.optional : baseDoc.optional;
  const source = baseDoc.source === NODE_DESCRIPTION || overDoc.source === NODE_DESCRIPTION
    ? NODE_DESCRIPTION
    : LEGACY_NODE_DESCRIPTION;

  const description = explicit.description ? overDoc.description : baseDoc.description;
  const renderDescription = explicit.description ? overDoc.renderDescription : baseDoc.renderDescription;
  const referenceImplementation = explicit.referenceImplementation
    ? overDoc.referenceImplementation
    : baseDoc.referenceImplementation;

  return {
    description,
    ...(renderDescription ? { renderDescription } : {}),
    fold: explicit.fold ? overDoc.fold : baseDoc.fold,
    body: guidance.body,
    ...(guidance.render ? { render: guidance.render } : {}),
    source,
    ...(instanceOf !== undefined ? { instanceOf } : {}),
    ...(optional !== undefined ? { optional } : {}),
    ...(abstract ? { abstract: true } : {}),
    ...(lockExport !== undefined ? { lockExport } : {}),
    ...(frozenExport !== undefined ? { frozenExport } : {}),
    ...(sealed !== undefined ? { sealed } : {}),
    ...(referenceImplementation !== undefined ? { referenceImplementation } : {}),
    sources: [...(baseDoc.sources ?? []), sourceEntry],
  };
}

function mergeRuleModules(
  modulePath: string,
  kind: ModuleKind,
  baseMod: LoadedModule,
  overMod: LoadedModule,
  overRaw: RuleModule,
  priorNodes: ReadonlyMap<string, NodeDoc>,
  overSource: LayerSource,
): LoadedModule {
  const dir = directoryOf(modulePath);
  const baseFreeze = baseMod.frozenExport !== undefined
    ? { locked: baseMod.frozenExport, by: modulePath }
    : directoryFrozen(priorNodes, dir);
  if (baseFreeze.locked && overRaw.frozen === false) {
    fail("layer_weakens_base", `${modulePath}: cannot unfreeze module frozen by base`, { module: modulePath, export: "frozen", by: baseFreeze.by });
  }
  if (baseMod.sealed === true && overRaw.sealed === false) {
    fail("layer_weakens_base", `${modulePath}: cannot unseal collection sealed by base`, { module: modulePath, export: "sealed", by: modulePath });
  }
  if (baseMod.abstract && overRaw.abstract === false) {
    fail("layer_weakens_base", `${modulePath}: cannot remove \`abstract\` from a base rule`);
  }
  if ((kind === "static" || kind === "group") && !baseMod.optional && overRaw.optional === true) {
    fail("layer_weakens_base", `${modulePath}: cannot make a required base rule optional`);
  }
  if (kind === "dynamic" && overRaw.minMatches !== undefined && (overRaw.minMatches as number) < (baseMod.minMatches ?? 0)) {
    fail("layer_weakens_base", `${modulePath}: minMatches cannot weaken the base minimum (${baseMod.minMatches ?? 0})`);
  }
  if (kind === "constraint") {
    if (overMod.targets !== null && (baseMod.targets === null || JSON.stringify(overMod.targets) !== JSON.stringify(baseMod.targets))) {
      fail("layer_weakens_base", `${modulePath}: cannot change \`targets\` on a base constraint`);
    }
    if (overRaw.aggregate !== undefined && overRaw.aggregate !== baseMod.aggregate) {
      fail("layer_weakens_base", `${modulePath}: cannot change \`aggregate\` on a base constraint`);
    }
  }
  if (overRaw.instanceOf !== undefined && (baseMod.instanceOf === undefined || !sameReference(overRaw.instanceOf as string, baseMod.instanceOf))) {
    fail("layer_weakens_base", `${modulePath}: cannot change \`instanceOf\` on a base module`);
  }

  // Merge groupings monotonically.
  const mergedGroups = baseMod.groups.map((g) => ({
    ...g,
    by: [...g.by],
    instances: [...g.instances],
    checks: g.checks ? [...g.checks] : [],
  }));
  const rawGroups = (overRaw.groups ?? {}) as Record<string, Record<string, unknown>>;
  for (const og of overMod.groups) {
    const rawGroup = rawGroups[og.name] ?? {};
    const existing = mergedGroups.find((bg) => bg.name === og.name);
    if (existing !== undefined) {
      if (og.extends !== null) {
        if (JSON.stringify([...og.by].sort()) !== JSON.stringify([...existing.by].sort())) {
          fail("layer_weakens_base", `${modulePath}: \`groups.${og.name}.by\` cannot change the base grouping's captures`);
        }
      }
      if (existing.abstract && rawGroup["abstract"] === false) {
        fail("layer_weakens_base", `${modulePath}: \`groups.${og.name}\` cannot weaken \`abstract\` from base`);
      }
      if (existing.sealed && rawGroup["sealed"] === false) {
        fail("layer_weakens_base", `${modulePath}: \`groups.${og.name}\` cannot weaken \`sealed\` from base`);
      }
      existing.abstract = existing.abstract || og.abstract;
      existing.sealed = existing.sealed || og.sealed;
      existing.guidance = joinGuidance(existing.guidance, og.guidance);
      if (rawGroup["description"] !== undefined && og.description !== null) {
        existing.description = og.description;
      }
      if (og.checks && og.checks.length > 0) {
        existing.checks.push(...og.checks);
      }
    } else {
      if (og.extends !== null) {
        const key = JSON.stringify([...og.by].sort());
        const twin = mergedGroups.find((bg) => bg.extends !== null && JSON.stringify([...bg.by].sort()) === key);
        if (twin !== undefined) {
          fail("module_invalid_export", `${modulePath}: \`groups.${og.name}\` and \`groups.${twin.name}\` group by the same captures; one grouping can carry both rules`);
        }
      }
      mergedGroups.push({
        ...og,
        by: [...og.by],
        instances: [...og.instances],
        checks: og.checks ? [...og.checks] : [],
      });
    }
  }

  const guidance = composeRuleGuidance(baseMod, overMod, modulePath);
  const minMatches = kind === "dynamic"
    ? (overRaw.minMatches !== undefined ? overMod.minMatches : baseMod.minMatches)
    : undefined;
  const optional = kind === "dynamic"
    ? (minMatches ?? 0) === 0
    : (overRaw.optional !== undefined ? overMod.optional : baseMod.optional);
  const lockExport = overMod.lockExport ?? baseMod.lockExport;
  const frozenExport = overMod.frozenExport ?? baseMod.frozenExport;
  const sealed = baseMod.sealed === true || overMod.sealed === true ? true as const : undefined;
  const hasDescription = overRaw.description !== undefined;
  const checks = [
    ...(baseMod.checks ?? []),
    ...(overMod.lint === undefined ? [] : [{ ...overSource, lint: overMod.lint }]),
  ];

  return {
    description: hasDescription ? overMod.description : baseMod.description,
    ...(hasDescription
      ? (overMod.descriptionRenderer ? { descriptionRenderer: overMod.descriptionRenderer } : {})
      : (baseMod.descriptionRenderer ? { descriptionRenderer: baseMod.descriptionRenderer } : {})),
    guidance: guidance.guidance,
    ...(guidance.guidanceRenderer ? { guidanceRenderer: guidance.guidanceRenderer } : {}),
    ...(overMod.lint ?? baseMod.lint ? { lint: overMod.lint ?? baseMod.lint } : {}),
    abstract: baseMod.abstract || overMod.abstract,
    referenceImplementation: overRaw.referenceImplementation !== undefined
      ? overMod.referenceImplementation
      : baseMod.referenceImplementation,
    optional,
    minMatches,
    instanceOf: baseMod.instanceOf,
    aggregate: baseMod.aggregate,
    targets: baseMod.targets,
    template: overRaw.template !== undefined ? overMod.template : baseMod.template,
    groups: mergedGroups,
    ...(lockExport !== undefined ? { lockExport } : {}),
    ...(frozenExport !== undefined ? { frozenExport } : {}),
    ...(sealed ? { sealed } : {}),
    sources: [...(baseMod.sources ?? []), overSource],
    checks,
    ...(baseMod.baseFrozen || (!overSource.local && overRaw.frozen === true) ? { baseFrozen: true } : {}),
    ...(baseMod.baseSealed || (!overSource.local && overRaw.sealed === true) ? { baseSealed: true } : {}),
    locked: false,
    lockedBy: null,
  };
}

function addAncestorDirs(dirs: Set<string>, modulePath: string): void {
  dirs.add("");
  const parts = modulePath.split("/");
  for (let i = 1; i < parts.length; i += 1) {
    dirs.add(parts.slice(0, i).join("/"));
  }
}

export async function compile(root: string, espalierRoot: string, skip: string[], config: Config, options: CompileOptions = {}): Promise<Espalier> {
  const layers: Layer[] = config.layers ?? [{
    label: espalierRoot,
    configPath: config.configPath,
    root,
    espalierRoot,
    rulesDir: path.join(root, espalierRoot),
    skip,
    addon: config.addons === null ? null : path.resolve(root, config.addons),
    local: true,
  }];
  const trie = emptyNode("", parseSegment("", "the espalier root"));
  const constraints: Constraint[] = [];
  const nodes = new Map<string, NodeDoc>();
  const isDescription = (leaf: string): boolean => leaf === NODE_DESCRIPTION || leaf === LEGACY_NODE_DESCRIPTION;

  interface RuleContribution {
    layer: Layer;
    layerIndex: number;
    file: string;
  }
  const mergedRuleEntries = new Map<string, RuleContribution[]>();
  const allEntries = new Set<string>();
  const nodesAfterLayer: Map<string, NodeDoc>[] = [];
  const views: (EspalierLayer & { nodes: Map<string, NodeDoc>; directories: Set<string>; rules: Map<string, boolean | undefined> })[] = [];
  /** The layers whose locks limit what one adds. */
  const limiting = (layerIndex: number): EspalierLayer[] => options.locksLimitNothing === true ? [] : views.slice(0, layerIndex);
  // The contract each file an overlay names under a base's lock follows
  // without saying so, by module path. docs/INSTANCES.MD "Under a base's lock".
  const implicitRules = new Map<string, string>();
  // Directories an overlay's module declares an instance where the base's
  // module does not: only the one holding the contract may be.
  const addedLevels = new Set<string>();
  // What each module says of its files' content and collection, for the
  // layers above it that would say otherwise.
  const closures: Closure[] = [];

  for (let layerIndex = 0; layerIndex < layers.length; layerIndex += 1) {
    const layer = layers[layerIndex]!;
    const priorNodes = layerIndex === 0 ? new Map<string, NodeDoc>() : nodesAfterLayer[layerIndex - 1]!;
    const beneath = limiting(layerIndex);
    const layerEntries = existsSync(layer.rulesDir)
      ? listEntries(layer.rulesDir, compileIgnore(layer.skip, "skip"))
      : [];
    const added = layerEntries.filter((modulePath) => !allEntries.has(modulePath));
    const prior = [...allEntries];
    const view = { label: layer.label, local: layer.local, nodes: new Map<string, NodeDoc>(), directories: new Set<string>(), rules: new Map<string, boolean | undefined>() };
    // `optional` on a directory module needs an `instanceOf`, which under a
    // base's lock may be implicit, so it is judged once that is known.
    const undecided: { at: string; modulePath: string }[] = [];

    // Directory modules first: a module's lock depends on the directories above it.
    for (const modulePath of layerEntries) {
      allEntries.add(modulePath);
      const segments = modulePath.split("/");
      const leaf = segments[segments.length - 1]!;
      if (!isDescription(leaf)) continue;
      const at = segments.slice(0, -1).join("/");
      if (view.nodes.has(at)) fail("malformed_node_description", `${at}: declare only one directory guidance source`);

      const file = path.join(layer.rulesDir, modulePath);
      const sourceEntry: LayerSource = { layer: layer.label, file, local: layer.local };
      const baseDoc = priorNodes.get(at);
      const lock = limitingLock(beneath, at);
      const read = leaf === LEGACY_NODE_DESCRIPTION
        ? readLegacyLayerDoc(file, modulePath)
        : await readDirectoryLayerModule(file, modulePath, baseDoc?.instanceOf !== undefined || (baseDoc === undefined && lock !== null));
      view.nodes.set(at, read.doc);
      closures.push({ layerIndex, modulePath, directory: at, frozen: read.doc.frozenExport, sealed: read.doc.sealed });
      if (lock !== null && read.doc.lockExport === false) {
        fail("layer_weakens_base", `${modulePath}: cannot unlock a directory locked by ${lock.by} in ${lock.layer}; \`locked = false\` reads as unlocking the base, so remove it: a lock limits only the layers above its own`);
      }

      if (baseDoc !== undefined) {
        nodes.set(at, mergeDirectoryDocs(at, modulePath, baseDoc, { ...read.doc, source: leaf }, read.explicit, priorNodes, sourceEntry));
        if (baseDoc.instanceOf === undefined && read.doc.instanceOf !== undefined) addedLevels.add(at);
      } else {
        nodes.set(at, { ...read.doc, source: leaf, sources: [sourceEntry] });
        if (read.explicit.optional && read.doc.instanceOf === undefined) undecided.push({ at, modulePath });
      }
    }

    for (const modulePath of layerEntries) {
      const segments = modulePath.split("/");
      const leaf = segments[segments.length - 1]!;
      addAncestorDirs(view.directories, modulePath);
      if (isDescription(leaf)) continue;
      if (!leaf.endsWith(".mjs")) {
        fail(
          "invalid_espalier_entry",
          `${modulePath}: everything in the espalier is a rule module or an ${NODE_DESCRIPTION}`,
        );
      }
      const contribution: RuleContribution = { layer, layerIndex, file: path.join(layer.rulesDir, modulePath) };
      const existing = mergedRuleEntries.get(modulePath);
      if (existing === undefined) mergedRuleEntries.set(modulePath, [contribution]);
      else existing.push(contribution);
    }

    // What this layer adds where one beneath it locks: refused, or read as
    // the member of a base's contract it is. docs/CONFIG.MD "Building on
    // a locked base".
    if (added.some((modulePath) => limitingLock(beneath, directoryOf(modulePath)) !== null)) {
      const exportsOf = new Map<string, RuleModule>();
      for (const modulePath of added) {
        if (mergedRuleEntries.has(modulePath)) exportsOf.set(modulePath, await importRuleModule(path.join(layer.rulesDir, modulePath), modulePath, layer.root));
      }
      const found = adoptOverlay({
        base: await baseTree(prior, priorNodes, layerIndex),
        entries: prior, baseDocs: priorNodes, docs: nodes,
        added, exportsOf, lock: (at) => limitingLock(beneath, at),
      });
      for (const [modulePath, contract] of found) implicitRules.set(modulePath, contract);
    }
    for (const { at, modulePath } of undecided) if (nodes.get(at)!.instanceOf === undefined) optionalWithoutInstance(modulePath);
    views.push(view);
    nodesAfterLayer.push(new Map(nodes));
  }

  /**
   * The effective tree of the layers beneath one, which says what a path
   * would be owned by without that layer. Only what decides ownership and
   * composition is read from their rules.
   */
  async function baseTree(prior: readonly string[], docs: Map<string, NodeDoc>, below: number): Promise<TrieNode> {
    const root = emptyNode("", parseSegment("", "the espalier root"));
    for (const modulePath of [...prior].sort()) {
      const contributions = mergedRuleEntries.get(modulePath)?.filter((entry) => entry.layerIndex < below);
      if (contributions === undefined || quoteMask(modulePath).includes("[...")) continue;
      const parts = declaration(modulePath).split("/");
      const raw: RuleModule = {};
      for (const { file, layer } of contributions) {
        const { instanceOf, optional, minMatches } = await importRuleModule(file, modulePath, layer.root);
        Object.assign(raw, instanceOf === undefined ? {} : { instanceOf }, optional === undefined ? {} : { optional }, minMatches === undefined ? {} : { minMatches });
      }
      const segments = parts.map((part, index) => index === parts.length - 1
        ? parseStructuralLeaf(part, modulePath, { singleLists: raw.instanceOf !== undefined })
        : parseSegment(part, modulePath));
      const leaf = segments.at(-1)!;
      // A declared group owns no file.
      if (leaf.dynamic && raw.instanceOf !== undefined) continue;
      const module: LoadedModule = {
        description: null, guidance: "", abstract: false, referenceImplementation: null, aggregate: false, targets: null, template: null, groups: [],
        locked: false, lockedBy: null,
        optional: leaf.dynamic ? ((raw.minMatches as number | undefined) ?? 0) === 0 : raw.optional === true,
        minMatches: raw.minMatches as number | undefined,
        instanceOf: (raw.instanceOf as string | undefined) ?? implicitRules.get(modulePath),
      };
      insert(root, segments, { modulePath, segments, pattern: declaration(modulePath), module });
    }
    declareDescribedDirectories(root, docs, new Map(), options.predatesDeclaringModules === true);
    const ways = planWayBacks(root, docs);
    checkAddedLevels(root, docs, addedLevels);
    const levels = planLevels(root, docs);
    const { steps, independents } = planSteps(root, docs, [...prior], ways, levels);
    materializeInstances(root, docs, steps, independents, levels, new Map());
    return root;
  }

  const entries = [...allEntries].sort();

  // Each rule-tree directory by its canonical spelling, so one written twice,
  // `'src'/` beside `src/`, is caught. docs/MATCHING.MD "Literal names".
  const directories = new Map<string, string>();
  const groupDeclarations: GroupDeclaration[] = [];
  const extensions: { modulePath: string; grouping: Grouping }[] = [];
  // Every directory module is read by now, so a module's lock is decidable
  // the moment it loads.
  const modules = new Map<string, ModuleRecord>();
  const settleLock = (module: LoadedModule, modulePath: string): LoadedModule => {
    const lock = joinLocks(views, (view) => view.rules.has(modulePath), (view) => moduleLock(view.nodes, modulePath, view.rules.get(modulePath)))!;
    module.locked = lock.locked;
    module.lockedBy = lock.by;
    const cut = modulePath.lastIndexOf("/");
    modules.set(modulePath, {
      path: modulePath,
      ...(module.lockExport === undefined ? {} : { lockExport: module.lockExport }),
      locked: lock.locked,
      lockedBy: lock.by,
      ...(module.instanceOf === undefined ? {} : {
        contract: `${modulePath.slice(0, cut + 1)}${module.instanceOf.replace(/^\.\//, "").replace(/\.mjs$/, "")}.mjs`,
      }),
      ...(module.sources === undefined ? {} : { sources: module.sources }),
    });
    return module;
  };
  for (const [at, doc] of nodes) {
    // A directory that is an instance without a module has no record to keep.
    if (doc.implicit === true) continue;
    const modulePath = at === "" ? (doc.source ?? NODE_DESCRIPTION) : `${at}/${doc.source ?? NODE_DESCRIPTION}`;
    const lock = joinLocks(views, (view) => view.nodes.has(at), (view) => directoryLock(view.nodes, at))!;
    modules.set(modulePath, {
      path: modulePath,
      ...(doc.lockExport === undefined ? {} : { lockExport: doc.lockExport }),
      locked: lock.locked,
      lockedBy: lock.by,
      // A declaration at depth names its contract by segment; the contract is
      // filled in once the recursive directories are planned.
      ...(doc.instanceOf === undefined || isRecursiveReference(doc.instanceOf) ? {} : {
        contract: `${path.posix.normalize(path.posix.join(at, doc.instanceOf))}/${NODE_DESCRIPTION}`,
      }),
      ...(doc.sources === undefined ? {} : { sources: doc.sources }),
    });
  }

  for (const modulePath of [...mergedRuleEntries.keys()].sort()) {
    const contributions = mergedRuleEntries.get(modulePath)!;
    const segments = modulePath.split("/");
    const leaf = segments[segments.length - 1]!;
    const authored = [...segments.slice(0, -1), leaf.slice(0, -".mjs".length)];
    const importedList: Array<{ contribution: RuleContribution; imported: RuleModule; source: LayerSource }> = [];
    for (const contribution of contributions) {
      const imported = await importRuleModule(contribution.file, modulePath, contribution.layer.root);
      if (imported.literalName !== undefined) literalNameRemoved("module_invalid_export", modulePath, authored.at(-1)!, imported.literalName);
      views[contribution.layerIndex]!.rules.set(modulePath, typeof imported.locked === "boolean" ? imported.locked : undefined);
      if (imported.locked === false) {
        const lock = limitingModuleLock(limiting(contribution.layerIndex), modulePath);
        if (lock !== null) fail("layer_weakens_base", `${modulePath}: cannot unlock a module locked by ${lock.by} in ${lock.layer}; \`locked = false\` reads as unlocking the base, so remove it: a lock limits only the layers above its own`);
      }
      closures.push({ layerIndex: contribution.layerIndex, modulePath, directory: null, frozen: imported.frozen, sealed: imported.sealed, groupings: sealedGroupings(imported) });
      importedList.push({
        contribution,
        imported,
        source: { layer: contribution.layer.label, file: contribution.file, local: contribution.layer.local },
      });
    }
    const last = authored.length - 1;

    // A constraint leaf or dynamic structural leaf can list exact extensions.
    // A brace elsewhere is a back-reference.
    // Constraint-ness is a string test outside quotes, decidable before any parsing.
    const constraintPath = authored.some((segment) => quoteMask(segment).includes("[..."));
    if (constraintPath && authored[last]!.includes("'")) splitConstraintLeaf(authored[last]!, modulePath);
    // A group declaration may narrow a placeholder to one listed name.
    const declares = importedList[0]?.imported.instanceOf !== undefined;
    const parsed = authored.map((segment, index) => {
      if (index === last && !constraintPath) return parseStructuralLeaf(segment, modulePath, { singleLists: declares });
      return parseSegment(segment, modulePath, { backrefs: !(constraintPath && index === last) });
    });
    for (let index = 0; index < last; index += 1) {
      const spelled = authored.slice(0, index + 1).join("/");
      const canonical = parsed.slice(0, index + 1).map(canonicalName).join("/");
      const other = directories.get(canonical);
      if (other === undefined) directories.set(canonical, spelled);
      else if (other !== spelled) {
        fail("duplicate_structural_rule", `${spelled}/ and ${other}/ name the same directory; quotes are not part of a name, so write it one way`, { here: spelled, there: other });
      }
    }

    // A `{name}` matches what a `[name]` above it captured, so the placeholder
    // has to come first. `[...name]` is excluded deliberately: it captures an
    // array, and there is no text for a back-reference to stand for.

    // A recursive directory, `[name]+`, is structure: one in a path, only as a
    // directory, and in a constraint's path only before its `[...name]`.
    // docs/MATCHING.MD "Recursive directories".
    const repeats = parsed.filter((segment) => segment.repeat === true);
    const arrays = repeats.flatMap((segment) => captureNames(segment));
    if (repeats.length > 0) {
      if (parsed[last]!.repeat === true) {
        fail("malformed_placeholder", `${modulePath}: "${authored[last]}" matches ${parsed[last]!.zero === true ? "none or more" : "one or more"} nested directories, so it is legal only as a directory, never as a file`);
      }
      // A constraint beneath the contract is scoped to one instance; one that
      // skipped directories to reach the contract would have to search for it.
      // docs/MATCHING.MD "Constraints beneath the contract".
      const spread = parsed.findIndex((segment) => segment.recursive !== null);
      if (constraintPath && spread !== -1 && spread < parsed.indexOf(repeats[0]!)) {
        fail("multiple_recursive_placeholders", `${modulePath}: a constraint's "${parsed[spread]!.source}" stands before the recursive directory "${repeats[0]!.source}"; it may follow it, to check one instance's files, and never precede it`);
      }
      if (repeats.length > 1) {
        fail("multiple_recursive_placeholders", `${modulePath}: "${repeats[0]!.source}" and "${repeats[1]!.source}" are two recursive directories, and a path holds at most one`);
      }
      if (importedList.some((entry) => entry.imported.abstract === true)) {
        fail("module_invalid_export", `${modulePath}: \`abstract\` beneath the recursive directory "${repeats[0]!.source}" is not supported yet`);
      }
    }
    for (const segment of parsed) {
      const name = backrefNames(segment).find((reference) => arrays.includes(reference));
      if (name === undefined) continue;
      // A way back's directory holds a directory module and nothing else.
      // docs/MATCHING.MD "Leading back to the contract".
      if (WAY_BACK.test(quoteMask(segment.source))) {
        fail("invalid_espalier_entry", `${modulePath}: "${segment.source}" is a way back to the recursive directory "${repeats[0]!.source}", and its directory holds a directory module and nothing else; a rule module there, refining the contract for the levels reached through it, is not supported`);
      }
      fail("unbound_backreference", `${modulePath}: "{${name}}" refers to "${repeats[0]!.source}", which captures an array of directories, so it has no one text to repeat`, { name });
    }

    const recursive = parsed.filter((segment) => segment.recursive !== null);
    if (recursive.length > 1) {
      fail(
        "multiple_recursive_placeholders",
        `${modulePath}: a path may contain at most one recursive placeholder`,
      );
    }

    // A group declaration's name is read with its rule's constraints in place
    // of any placeholder it leaves bare, once the rule is known: checked here,
    // `[kind]` would be ambiguous beside `[name]` that the rule keeps apart.
    const declaresGroup = parsed[last]!.dynamic && importedList[0]?.imported.instanceOf !== undefined && !constraintPath;
    for (const segment of declaresGroup ? parsed.slice(0, -1) : parsed) {
      const split = ambiguousSplit(segment);
      if (split === null) continue;
      const shown = split.parses.map((parse) => Object.entries(parse).map(([name, value]) => `${name} = "${value}"`).join(", ")).join("  or  ");
      fail(
        "ambiguous_captures",
        `${modulePath}: "${segment.source}" would split "${split.text}" two ways: ${shown}; constrain a capture so the name has one reading`,
        { segment: segment.source, name: split.text, parses: split.parses },
      );
    }

    const names = parsed.flatMap((segment) => captureNames(segment));
    const duplicate = names.find((name, index) => names.indexOf(name) !== index);
    if (duplicate !== undefined) {
      fail(
        "duplicate_placeholder_name",
        `${modulePath}: "[${duplicate}]" appears twice; placeholder names must be unique within a path`,
      );
    }

    const loadMerged = async (kind: ModuleKind): Promise<LoadedModule> => {
      const first = importedList[0]!;
      let current = await loadModule(first.contribution.file, modulePath, kind, first.contribution.layer.root, first.imported, first.source);
      if (current.instanceOf === undefined && implicitRules.has(modulePath)) current.instanceOf = implicitRules.get(modulePath)!;
      for (let i = 1; i < importedList.length; i += 1) {
        const next = importedList[i]!;
        const over = await loadModule(next.contribution.file, modulePath, kind, next.contribution.layer.root, next.imported, next.source);
        const priorNodes = nodesAfterLayer[next.contribution.layerIndex - 1]!;
        current = mergeRuleModules(modulePath, kind, current, over, next.imported, priorNodes, next.source);
      }
      return settleLock(current, modulePath);
    };

    // A path containing `[...name]` is a constraint. Its selector comes from
    // the filename or `targets`; `aggregate` changes only the invocation.
    if (recursive.length === 1) {
      const directory = parsed.slice(0, -1);
      const leaf = authored[authored.length - 1]!;
      const module = await loadMerged("constraint");

      const { name, extensions } = splitConstraintLeaf(leaf, modulePath);
      if (extensions === null && module.targets === null) {
        fail("malformed_constraint_leaf", `${modulePath}: an extensionless constraint must export \`targets\``);
      }
      if (extensions !== null && module.targets !== null) {
        fail("module_invalid_export", `${modulePath}: a filename extension and \`targets\` are alternative selectors`);
      }
      for (const extension of extensions ?? [null]) {
        constraints.push({
          modulePath,
          name,
          directory,
          extension,
          pattern: declaration(modulePath),
          module,
        });
      }
      continue;
    }

    // Dynamic extension lists remain one structural leaf and one module. A
    // literal leaf still rejects a list: its requiredness would be ambiguous.
    const leafSegment = parsed[parsed.length - 1]!;

    // A dynamic name naming a contract is not a rule of its own: it declares
    // one group of that contract's files. docs/INSTANCES.MD "Declaring a group".
    if (leafSegment.dynamic && importedList[0]!.imported.instanceOf !== undefined) {
      const module = await loadMerged("group");
      groupDeclarations.push({ modulePath, directory: parsed.slice(0, -1), name: authored[last]!, module });
      continue;
    }

    const module = await loadMerged(leafSegment.dynamic ? "dynamic" : "static");
    for (const grouping of module.groups) {
      if (grouping.extends === null) {
        extensions.push({ modulePath, grouping });
        continue;
      }
      const unknown = grouping.by.find((name) => !names.includes(name));
      if (unknown !== undefined) {
        fail("module_invalid_export", `${modulePath}: \`groups.${grouping.name}.by\` names "${unknown}", which this path does not capture; it captures ${names.map((name) => `"${name}"`).join(", ")}`);
      }
      const array = grouping.by.find((name) => arrays.includes(name));
      if (array !== undefined) {
        fail("module_invalid_export", `${modulePath}: \`groups.${grouping.name}.by\` names "${array}", which captures an array of directories; a group is already counted per directory, so leave it out`);
      }
      const optional = grouping.by.find((name) => parsed.some((segment) => optionalCaptureNames(segment).includes(name)));
      if (optional !== undefined) {
        fail("module_invalid_export", `${modulePath}: \`groups.${grouping.name}.by\` names "${optional}", which an alternative leaves out, so some files would have no value for it; group by captures every match binds`);
      }
      if (grouping.by.length === names.filter((name) => !arrays.includes(name)).length) {
        fail("module_invalid_export", `${modulePath}: \`groups.${grouping.name}.by\` names every capture, so each group would hold one file; leave at least one capture to vary`);
      }
    }

    insert(trie, parsed, {
      modulePath,
      segments: parsed,
      pattern: declaration(modulePath),
      module,
    });
  }

  declareDescribedDirectories(trie, nodes, directories, options.predatesDeclaringModules === true);
  const ways = planWayBacks(trie, nodes);
  checkRecursiveDirectories(trie, nodes, ways);
  checkDirectoryReferences(nodes, ways);
  checkAddedLevels(trie, nodes, addedLevels);
  const levels = planLevels(trie, nodes);
  const { steps, independents } = planSteps(trie, nodes, entries, ways, levels);
  for (const [at, step] of steps) {
    if (step.declared && nodes.get(at)!.implicit !== true) modules.get(`${at}/${nodes.get(at)!.source ?? NODE_DESCRIPTION}`)!.contract = `${step.child ?? step.contract}/${NODE_DESCRIPTION}`;
  }
  for (const [at, contractAt] of levels) {
    modules.get(at === "" ? nodes.get(at)!.source ?? NODE_DESCRIPTION : `${at}/${nodes.get(at)!.source ?? NODE_DESCRIPTION}`)!.contract = `${contractAt}/${NODE_DESCRIPTION}`;
  }
  markAbstract(trie, nodes);
  const refined = new Map<string, string>();
  materializeInstances(trie, nodes, steps, independents, levels, refined);
  for (const { modulePath, grouping } of extensions) {
    if (grouping.extends !== null) continue;
    fail("module_invalid_export", `${modulePath}: \`groups.${grouping.name}\` has no \`by\`; only a rule restating an inherited one leaves it out, to add to the inherited grouping of that name`);
  }
  // After instances are filled in, so a named instance can declare a group
  // of a grouping it inherits. Instances share their contract's rule, so a
  // group declared beside the contract reaches every one of them.
  const declaredGroupings = new Set<Grouping[]>();
  const groupChains = new Map<string, StructuralRule[]>();
  for (const entry of groupDeclarations) {
    const { groupings, chain } = attachGroup(trie, entry, modules);
    declaredGroupings.add(groupings);
    groupChains.set(entry.modulePath, chain);
  }
  for (const groupings of declaredGroupings) checkGroupFreezes(groupings);
  if (layers.length > 1) {
    checkReopenings({
      root: trie, nodes, steps, ways, refined, closures, groupChains,
      below: (layerIndex) => nodesAfterLayer[layerIndex - 1]!,
      limited: (layerIndex, at) => limitingLock(limiting(layerIndex), at) !== null,
    });
  }
  validateBindings(trie, new Set());
  for (const constraint of constraints) validateSegments(constraint.directory, new Set(), constraint.modulePath);
  checkSiblings(trie, "");
  if (options.predatesDeclaringModules !== true) checkInertDirectories(trie, nodes, ways, constraints);

  const layered = layers.length > 1 ? { layers: views } : {};

  // Cloned inherited rules share their declaration's prose, not the context of
  // whichever concrete instance happens to be visited first.
  const renderedRules = new Map<string, { guidance: string; description: string | null }>();
  const renderModule = async (modulePath: string, module: LoadedModule, constraint = false): Promise<void> => {
    if (!module.guidanceRenderer && !module.descriptionRenderer) return;
    if (!renderedRules.has(modulePath)) {
      const context = ruleGuidanceContext(trie, config, declaration(modulePath), constraint, module.locked);
      renderedRules.set(modulePath, {
        guidance: (await renderRuleText(module.guidanceRenderer ?? module.guidance, context, modulePath))!,
        description: await renderRuleText(module.descriptionRenderer ?? module.description, context, modulePath, "description"),
      });
    }
    Object.assign(module, renderedRules.get(modulePath)!);
  };
  const visitedRules = new Set<StructuralRule>();
  const renderStructural = async (rule: StructuralRule): Promise<void> => {
    if (visitedRules.has(rule)) return;
    visitedRules.add(rule);
    for (const base of rule.inherited ?? []) await renderStructural(base);
    await renderModule(rule.modulePath, rule.module);
  };
  const renderTree = async (node: TrieNode): Promise<void> => {
    if (node.rule) await renderStructural(node.rule);
    for (const child of node.children.values()) await renderTree(child);
  };
  await renderTree(trie);
  for (const constraint of constraints) await renderModule(constraint.modulePath, constraint.module, true);
  for (const { module } of groupDeclarations) {
    if (!module.guidanceRenderer && !module.descriptionRenderer) continue;
    const instance = groupInstances.get(module)!;
    const context: RuleGuidanceContext = { config, pattern: instance.pattern, path: null, captures: instance.captures, locked: module.locked };
    module.guidance = (await renderRuleText(module.guidanceRenderer ?? module.guidance, context, instance.modulePath))!;
    module.description = await renderRuleText(module.descriptionRenderer ?? module.description, context, instance.modulePath, "description");
  }

  for (const [at, doc] of nodes) {
    if (!doc.render && !doc.renderDescription) continue;
    let node: TrieNode | undefined = trie;
    const captures: Record<string, string> = {};
    let concrete = true;
    // The pattern as authored, the path as the repository holds it.
    const repository: string[] = [];
    for (const part of at.split("/").filter(Boolean)) {
      const child: TrieNode | undefined = node === undefined ? undefined : [...node.children.values()].find((entry) => entry.display === part);
      if (child === undefined) {
        if (/[[{}]/.test(quoteMask(part))) concrete = false;
        repository.push(unquote(part));
        node = undefined;
        continue;
      }
      if (child.segment.dynamic || child.segment.resolved) concrete = false;
      if (child.baseSegment && !child.segment.dynamic && !child.segment.resolved) Object.assign(captures, matchSegment(child.baseSegment, child.name, captures));
      repository.push(child.name);
      node = child;
    }
    const context: DirectoryGuidanceContext = { config, pattern: at, path: concrete ? repository.join("/") : null, captures, locked: espalierLock({ nodes, ...layered }, at).locked };
    for (const [field, renderer] of [["description", doc.renderDescription], ["guidance", doc.render]] as const) {
      if (!renderer) continue;
      let result: unknown;
      try { result = await renderer(structuredClone(context)); }
      catch (cause) {
        fail("malformed_node_description", `${at}/${NODE_DESCRIPTION}: ${field} failed: ${cause instanceof Error ? cause.message : String(cause)}`);
      }
      if (typeof result !== "string") fail("malformed_node_description", `${at}/${NODE_DESCRIPTION}: ${field} must return a string`);
      if (field === "description") doc.description = result;
      else doc.body = result.trim();
    }
  }
  return { root: trie, constraints, nodes, ...layered, modules, steps };
}

export interface DirectoryGuidanceContext {
  config: Readonly<Config>;
  pattern: string;
  path: string | null;
  captures: Readonly<Record<string, string>>;
  /** Whether this directory is locked. docs/LOCKS.MD. */
  locked: boolean;
}

/** Compile-time declaration context, independent of individual lint matches. */
export interface RuleGuidanceContext {
  config: Readonly<Config>;
  /** Authored rule path without its final .mjs, including constraint names. */
  pattern: string;
  /** Concrete structural path when known; always null for constraints. */
  path: string | null;
  captures: Readonly<Record<string, string>>;
  /** Whether the declaring module is locked. docs/LOCKS.MD. */
  locked: boolean;
}

function ruleGuidanceContext(root: TrieNode, config: Config, pattern: string, constraint: boolean, locked: boolean): RuleGuidanceContext {
  let node = root;
  let concrete = !constraint;
  const captures: Record<string, string> = {};
  const resolved: string[] = [];
  for (const part of pattern.split("/")) {
    const child = [...node.children.values()].find((entry) => entry.display === part);
    if (!child) { concrete = false; break; }
    const name = child.segment.dynamic ? null
      : child.segment.resolved ? resolveSegment(child.segment, captures) : child.name;
    if (name === null) concrete = false;
    else {
      resolved.push(name);
      if (child.baseSegment) Object.assign(captures, matchSegment(child.baseSegment, name, captures));
    }
    node = child;
  }
  return { config, pattern, path: concrete ? resolved.join("/") : null, captures, locked };
}

/** Shared by compilation and standalone rule tests; neither guesses a context. */
export async function renderRuleText(value: unknown, context: RuleGuidanceContext | undefined, source: string, field: "guidance" | "description" = "guidance"): Promise<string | null> {
  if (typeof value !== "function") return typeof value === "string" ? value : null;
  if (!context) fail("module_invalid_export", `${source}: a function-valued ${field} requires a guidance context`);
  let result: unknown;
  try { result = await value(structuredClone(context)); }
  catch (cause) {
    if (cause instanceof OperationalError) throw cause;
    fail("rule_guidance_failed", `${source}: ${field} guidance failed: ${cause instanceof Error ? cause.message : String(cause)}`, { path: source });
  }
  if (typeof result !== "string") fail("module_invalid_export", `${source}: ${field} guidance must return a string`, { path: source });
  return result;
}

/** A directory module's reference implementation, a directory, shown with one trailing slash. */
function directoryReference(value: string): string {
  const trimmed = value.replace(/\/+$/, "");
  return trimmed === "" || trimmed === "." ? "./" : `${trimmed}/`;
}

function readLegacyLayerDoc(absolute: string, modulePath: string): { doc: NodeDoc; explicit: ExplicitDirectoryExports } {
  const text = readFileSync(absolute, "utf8");
  const framed = /^---[^\S\n]*\r?\n(?:([\s\S]*?)\r?\n)?---[^\S\n]*(?:\r?\n|$)/.exec(text);
  const doc = readLegacyNodeDoc(absolute, modulePath);
  let fold = false;
  let description = false;
  if (framed !== null) {
    const front = parseYaml(framed[1] ?? "");
    if (front !== null && typeof front === "object" && !Array.isArray(front)) {
      const entries = front as Record<string, unknown>;
      fold = "fold" in entries && entries["fold"] !== undefined;
      description = "description" in entries && entries["description"] !== undefined;
    }
  }
  return { doc, explicit: { fold, optional: false, description, referenceImplementation: false } };
}

function optionalWithoutInstance(source: string): never {
  return fail("malformed_node_description", `${source}: optional applies only to a named directory instance`);
}

async function readDirectoryLayerModule(
  absolute: string, source: string, mayBeInstance = false,
): Promise<{ doc: NodeDoc; explicit: ExplicitDirectoryExports }> {
  let module: Record<string, unknown>;
  try { module = await import(moduleUrl(absolute)); }
  catch (cause) { fail("module_import_failed", `${source} could not be imported: ${(cause as Error).message}`); }
  if (["rule", "lint", "template", "minMatches"].some((key) => key in module)) {
    fail("malformed_node_description", `${source}: ESPALIER.mjs is reserved for directory metadata; move structural rule exports to their governed filename`);
  }
  if (module.instanceOf !== undefined && (typeof module.instanceOf !== "string" || !module.instanceOf)) {
    fail("malformed_node_description", `${source}: instanceOf must be a nonempty string`);
  }
  if (module.literalName !== undefined) {
    const parts = source.split("/");
    literalNameRemoved("malformed_node_description", source, parts.length > 1 ? parts[parts.length - 2]! : null, module.literalName);
  }
  for (const key of ["fold", "optional", "abstract", "locked", "frozen", "sealed"] as const) {
    if (module[key] !== undefined && typeof module[key] !== "boolean") {
      fail("malformed_node_description", `${source}: ${key} must be a boolean`);
    }
  }
  if (module.optional !== undefined && module.instanceOf === undefined && !mayBeInstance) optionalWithoutInstance(source);
  for (const key of ["description", "guidance"] as const) {
    if (module[key] !== undefined && typeof module[key] !== "string" && typeof module[key] !== "function") {
      fail("malformed_node_description", `${source}: ${key} must be a string or function`);
    }
  }
  if (module.referenceImplementation !== undefined && (typeof module.referenceImplementation !== "string" || module.referenceImplementation === "")) {
    fail("malformed_node_description", `${source}: \`referenceImplementation\` must be a nonempty string, the path of one directory`);
  }
  const doc: NodeDoc = {
    ...(typeof module.referenceImplementation === "string" ? { referenceImplementation: directoryReference(module.referenceImplementation) } : {}),
    description: typeof module.description === "string" ? module.description : null,
    fold: module.fold === true, body: typeof module.guidance === "string" ? module.guidance.trim() : "",
    instanceOf: module.instanceOf as string | undefined, optional: module.optional === true,
    ...(module.abstract === true ? { abstract: true } : {}),
    ...(typeof module.locked === "boolean" ? { lockExport: module.locked } : {}),
    ...(typeof module.frozen === "boolean" ? { frozenExport: module.frozen } : {}),
    ...(typeof module.sealed === "boolean" ? { sealed: module.sealed } : {}),
    ...(typeof module.guidance === "function" ? { render: module.guidance as (context: DirectoryGuidanceContext) => unknown } : {}),
    ...(typeof module.description === "function" ? { renderDescription: module.description as (context: DirectoryGuidanceContext) => unknown } : {}),
  };
  return {
    doc,
    explicit: {
      fold: module.fold !== undefined,
      optional: module.optional !== undefined,
      description: module.description !== undefined,
      referenceImplementation: module.referenceImplementation !== undefined,
      ...(typeof module.abstract === "boolean" ? { abstract: module.abstract } : {}),
    },
  };
}

function validateSegments(segments: Segment[], known: Set<string>, source: string): Set<string> {
  const bound = new Set(known);
  for (const segment of segments) {
    for (const name of backrefNames(segment)) {
      if (!bound.has(name)) fail("unbound_backreference", `${source}: "{${name}}" refers to a capture no earlier segment declares`, { name });
    }
    for (const name of captureNames(segment)) {
      if (bound.has(name)) fail("duplicate_placeholder_name", `${source}: "[${name}]" appears twice; placeholder names must be unique within a path`);
      bound.add(name);
    }
  }
  return bound;
}

/**
 * `level` is what is bound in the directory holding a recursive contract: a
 * step the rule tree names is the contract again, so beneath a child that
 * leads back the names it binds are bound afresh, as the walk gives each its
 * nearest value. docs/MATCHING.MD "Leading back to the contract".
 */
function validateBindings(node: TrieNode, bound: Set<string>, level: Set<string> = bound): void {
  const holder = [...node.children.values()].some((child) => child.segment.repeat === true) ? bound : level;
  for (const child of node.children.values()) {
    const next = validateSegments([child.baseSegment ?? child.segment], child.stepOf !== undefined ? holder : bound, child.rule?.modulePath ?? child.display);
    validateBindings(child, next, holder);
  }
}

/** A module found at a dynamic name that names a contract, before it is resolved. */
interface GroupDeclaration {
  modulePath: string;
  /** Its directory, as parsed; the contract is a sibling in the same one. */
  directory: Segment[];
  /** The authored name, e.g. `0001[ord=00]_users.sql`. */
  name: string;
  module: LoadedModule;
}

/**
 * A dynamic name as authored, split into literal text and `[name…]`
 * placeholders. Brackets inside quotes are text, and the text tokens keep
 * their quotes as written.
 */
function nameTokens(name: string): Array<{ text: string; capture?: string }> {
  const tokens: Array<{ text: string; capture?: string }> = [];
  let last = 0;
  for (const found of quoteMask(name).matchAll(/\[([A-Za-z_][A-Za-z0-9_]*)(?:[=@][^\]']*)?\]/g)) {
    if (found.index! > last) tokens.push({ text: name.slice(last, found.index) });
    tokens.push({ text: found[0], capture: found[1]! });
    last = found.index! + found[0].length;
  }
  if (last < name.length) tokens.push({ text: name.slice(last) });
  return tokens;
}

/** A contract's name with some captures written as values: the name that declares that group. */
export function groupName(contract: string, values: Readonly<Record<string, CaptureValue>>): string {
  return nameTokens(contract)
    .map((token) => token.capture !== undefined && typeof values[token.capture] === "string" ? quoteName(values[token.capture] as string) : token.text)
    .join("");
}

/** Where a group of `rule` is declared, as an espalier-relative module path. */
export function groupModulePath(rule: StructuralRule, grouping: Grouping, captures: Readonly<Record<string, CaptureValue>>): string {
  const cut = rule.pattern.lastIndexOf("/");
  const values = Object.fromEntries(grouping.by.map((name) => [name, captures[name]!]));
  return `${rule.pattern.slice(0, cut + 1)}${groupName(rule.pattern.slice(cut + 1), values)}.mjs`;
}

/**
 * The declared group of `grouping` these captures name in `directory`, if one
 * is declared for it. A named instance's own declaration is the more specific
 * statement, so it answers before one beside the contract.
 */
export function declaredGroup(grouping: Grouping, captures: Readonly<Record<string, CaptureValue>>, directory: string): GroupInstance | undefined {
  return declaredGroups(grouping, directory, captures)[0];
}

/**
 * The declarations of `grouping` that speak for `directory`, the instance's
 * own first; with `captures`, only those of that one group. Their checks and
 * prose add up; the first one decides `frozen` and `sealed`.
 */
export function declaredGroups(grouping: Grouping, directory: string, captures?: Readonly<Record<string, CaptureValue>>): GroupInstance[] {
  const named = (instance: GroupInstance): boolean => captures === undefined || grouping.by.every((name) => instance.captures[name] === captures[name]);
  return [
    ...grouping.instances.filter((instance) => instance.directory === directory && named(instance)),
    ...grouping.instances.filter((instance) => instance.directory === null && named(instance)),
  ];
}

/**
 * Whether a group is declared in `directory` by any grouping along a rule's
 * chain that adds to the same one: an abstract grouping is satisfied by a
 * declaration beside the contract or inside the instance alike.
 */
export function groupDeclared(chain: readonly StructuralRule[], grouping: Grouping, captures: Readonly<Record<string, CaptureValue>>, directory: string): boolean {
  const root = rootGrouping(grouping);
  return chain.some((rule) => rule.module.groups.some((other) => rootGrouping(other) === root && declaredGroup(other, captures, directory) !== undefined));
}

/**
 * How `name` writes `contract`'s name: which captures it writes as values, and
 * how it writes each other placeholder, or null when it is not the contract's
 * name read that way. A placeholder may be written as the contract writes it,
 * bare as `[kind]`, or with another constraint, which `narrowing` judges.
 * Every other character must be the contract's own. docs/INSTANCES.MD
 * "Declaring a group".
 */
export function readDeclaredName(contract: string, name: string): DeclaredName | null {
  const tokens = nameTokens(contract);
  const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const source = tokens.map((token, index) => token.capture === undefined
    ? escape(token.text)
    : `(?:(?<p${index}>\\[${token.capture}(?:[=@][^\\]']*)?\\])|(?<v${index}>(?:[^\\[\\]{}/']|'(?:[^']|'')+')+))`).join("");
  const found = new RegExp(`^${source}$`).exec(name);
  if (found === null) return null;
  const bound: Record<string, string> = {};
  const placeholders: DeclaredName["placeholders"] = [];
  const effective: string[] = [];
  for (const [index, token] of tokens.entries()) {
    if (token.capture === undefined) {
      effective.push(token.text);
      continue;
    }
    const value = found.groups?.[`v${index}`];
    if (value !== undefined) {
      // A value holding syntax is written quoted; the capture holds its text.
      bound[token.capture] = unquote(value);
      effective.push(value);
      continue;
    }
    const written = found.groups![`p${index}`]!;
    const bare = written === `[${token.capture}]`;
    placeholders.push({ capture: token.capture, written, contract: token.text });
    // A bare placeholder takes the contract's constraint and adds nothing.
    effective.push(bare ? token.text : written);
  }
  return { bound, placeholders, effective: effective.join("") };
}

/** A declaration's name read against its contract's. */
export interface DeclaredName {
  /** The captures written as values. */
  bound: Record<string, string>;
  /** Every other placeholder: as the declaration writes it, and as the contract does. */
  placeholders: Array<{ capture: string; written: string; contract: string }>;
  /** The name with each bare placeholder given the contract's constraint. */
  effective: string;
}

/**
 * Which captures `name` writes as values in place of `contract`'s
 * placeholders, or null when it is not the contract's name with some of them
 * filled in, its other placeholders written as `readDeclaredName` allows.
 */
export function boundCaptures(contract: string, name: string): Record<string, string> | null {
  return readDeclaredName(contract, name)?.bound ?? null;
}

/**
 * Whether a placeholder a declaration writes narrows its contract's: the
 * same constraint, none, or a list whose every name the contract's admits.
 * Null when it narrows; otherwise why not. A mask or a case style cannot be
 * compared with another, so only an identical one is accepted.
 */
function narrowing(written: string, contract: string, dotless: boolean, modulePath: string): string | null {
  if (written === contract || /^\[[A-Za-z_][A-Za-z0-9_]*\]$/.test(written)) return null;
  const list = /^\[[A-Za-z_][A-Za-z0-9_]*=\{([^}]*)\}\]$/.exec(written);
  if (list === null) {
    return `writes ${written} where ${contract} stands; a placeholder is written as the rule writes it, bare, or narrowed to a list of names it admits`;
  }
  const placeholder = parseSegment(contract, modulePath);
  for (const alternative of list[1]!.split(",")) {
    if (matchSegment(placeholder, alternative, {}) === null || (dotless && alternative.includes("."))) {
      return `lists "${alternative}" in ${written}, which ${contract} does not admit`;
    }
  }
  return null;
}

/** The resolved group of each declaring module, for rendering its prose. */
const groupInstances = new WeakMap<LoadedModule, GroupInstance>();

/**
 * Resolve a group declaration against its sibling contract and attach it to
 * the grouping whose `by` it binds, the nearest along the contract's chain.
 * Two groupings of one rule never share a capture set, so the captures
 * written as values choose exactly one. A declaration inside a named
 * instance of a grouping it inherits speaks only for that directory.
 * Returns the groupings of the rule that defines it, and the rules its files
 * answer to, nearest first.
 */
function attachGroup(root: TrieNode, entry: GroupDeclaration, modules: Map<string, ModuleRecord>): { groupings: Grouping[]; chain: StructuralRule[] } {
  const { modulePath, module } = entry;
  let parent: TrieNode | undefined = root;
  for (const segment of entry.directory) parent = parent?.children.get(trieKey(segment));
  const reference = module.instanceOf!.replace(/^\.\//, "").replace(/\.mjs$/, "");
  const contract = parent === undefined ? undefined
    : [...parent.children.values()].find((child) => child.rule !== null && child.display === reference);
  if (contract === undefined || !contract.segment.dynamic) {
    fail("invalid_instance", `${modulePath}: instanceOf must name a sibling dynamic rule; ${reference} is not one beside it`);
  }
  const chain = [...(contract.rule!.inherited ?? []), contract.rule!].reverse();
  if (chain.every((rule) => rule.module.groups.length === 0)) {
    fail("invalid_instance", `${modulePath}: ${reference} declares no groupings, so a narrower name declares no group of it; a single file is declared at its full name`);
  }
  const read = readDeclaredName(reference, entry.name);
  if (read === null || Object.keys(read.bound).length === 0) {
    fail("invalid_instance", `${modulePath}: a group of ${reference} is declared at that name with its grouping's captures written as values, each other placeholder as the rule writes it, bare, or narrowed, and every other character unchanged`);
  }
  const { bound } = read;
  for (const { written, contract: own } of read.placeholders) {
    const problem = narrowing(written, own, contract.segment.dotlessCaptures === true, modulePath);
    if (problem !== null) fail("invalid_instance", `${modulePath}: ${problem}`);
  }
  // Read with the rule's constraints where it leaves a placeholder bare, the
  // name must still have one reading. docs/MATCHING.MD "Captures must be unambiguous".
  const segment = parseStructuralLeaf(read.effective, modulePath, { singleLists: true });
  const split = ambiguousSplit(segment);
  if (split !== null) {
    const shown = split.parses.map((parse) => Object.entries(parse).map(([name, value]) => `${name} = "${value}"`).join(", ")).join("  or  ");
    fail("ambiguous_captures", `${modulePath}: "${segment.source}" would split "${split.text}" two ways: ${shown}; constrain a capture so the name has one reading`,
      { segment: segment.source, name: split.text, parses: split.parses });
  }
  for (const [name, value] of Object.entries(bound)) {
    const placeholder = nameTokens(reference).find((token) => token.capture === name)!.text;
    const admitted = matchSegment(parseSegment(placeholder, modulePath), value, {}) !== null
      && !(contract.segment.dotlessCaptures === true && value.includes("."));
    if (!admitted) fail("invalid_instance", `${modulePath}: "${value}" is not a value ${placeholder} admits`);
  }
  const names = Object.keys(bound).sort().join();
  const binds = (candidate: Grouping): boolean => [...candidate.by].sort().join() === names;
  const owner = chain.find((rule) => rule.module.groups.some(binds));
  if (owner === undefined) {
    const known = chain.flatMap((rule) => rule.module.groups)
      .map((candidate) => `${candidate.name} by ${candidate.by.length === 0 ? "nothing" : candidate.by.join(", ")}`).join("; ");
    fail("invalid_instance", `${modulePath}: binds ${Object.keys(bound).sort().join(", ")}, and no grouping of ${reference} groups by exactly those captures (${known})`);
  }
  const grouping = owner.module.groups.find(binds)!;
  const directory = directoryOf(modulePath);
  const scoped = directory !== directoryOf(owner.modulePath);
  if (scoped && entry.directory.some((segment) => segment.dynamic || segment.resolved)) {
    fail("invalid_instance", `${modulePath}: declares a group of ${owner.pattern} away from it; declare it beside that rule, or in one named instance directory`);
  }
  const instance: GroupInstance = {
    modulePath,
    pattern: declaration(modulePath),
    captures: bound,
    directory: scoped ? directory : null,
    segment,
    narrows: read.placeholders.some(({ capture, written, contract: own }) => written !== own && written !== `[${capture}]`),
    module,
  };
  groupInstances.set(module, instance);
  grouping.instances.push(instance);
  grouping.instances.sort((left, right) => left.pattern.localeCompare(right.pattern));
  modules.get(modulePath)!.contract = owner.modulePath;
  return { groupings: owner.module.groups, chain };
}

const directoryOf = (modulePath: string): string => modulePath.includes("/") ? modulePath.slice(0, modulePath.lastIndexOf("/")) : "";

/**
 * A rule restating an inherited one adds to the groupings it inherits and
 * never replaces one: a grouping without `by` names an inherited grouping and
 * may make it abstract or sealed, and add guidance and a check. Tightening
 * what is already tight states nothing new, and would report every finding
 * twice. docs/INSTANCES.MD "Adding to an inherited grouping".
 */
function extendGroupings(local: StructuralRule, base: StructuralRule): void {
  const inherited = [...(base.inherited ?? []), base].reverse().flatMap((rule) => rule.module.groups);
  for (const grouping of local.module.groups) {
    const same = inherited.find((candidate) => candidate.name === grouping.name);
    if (grouping.extends !== null) {
      if (same !== undefined) {
        fail("invalid_instance", `${local.modulePath}: \`groups.${grouping.name}\` would replace the grouping ${base.pattern} defines under that name; leave out \`by\` to add to it, or give a grouping of its own another name`);
      }
      continue;
    }
    if (same === undefined) {
      fail("invalid_instance", `${local.modulePath}: \`groups.${grouping.name}\` has no \`by\`, and ${base.pattern} has no grouping of that name to add to`);
    }
    grouping.by = same.by;
    grouping.extends = same;
    grouping.abstract &&= !tightened(same, "abstract");
    grouping.sealed &&= !tightened(same, "sealed");
  }
}

/** Whether a grouping, or one it adds to, sets `key`. */
function tightened(grouping: Grouping, key: "abstract" | "sealed"): boolean {
  for (let at: Grouping | null | undefined = grouping; at; at = at.extends) if (at[key]) return true;
  return false;
}

/** Whether a grouping is abstract, by itself or by the grouping it adds to. */
export function groupingAbstract(grouping: Grouping): boolean {
  return tightened(grouping, "abstract");
}

/** The grouping that defines what `grouping` adds to: itself, unless it extends one. */
export function rootGrouping(grouping: Grouping): Grouping {
  let at = grouping;
  while (at.extends) at = at.extends;
  return at;
}

/**
 * Two declared groups of different groupings may share files, and a file
 * cannot be both frozen and reopened. Groups that could share one, because
 * they agree on every capture both groupings group by, must agree on
 * `frozen`. A file that does not exist yet is still covered: the
 * contradiction is in the espalier. docs/LOCKS.MD "Frozen files".
 */
function checkGroupFreezes(groupings: Grouping[]): void {
  for (const [index, grouping] of groupings.entries()) {
    for (const other of groupings.slice(index + 1)) {
      for (const one of grouping.instances) {
        for (const two of other.instances) {
          if (one.directory !== null && two.directory !== null && one.directory !== two.directory) continue;
          const [a, b] = [one.module.frozenExport, two.module.frozenExport];
          if (a === undefined || b === undefined || a === b) continue;
          if (Object.keys(one.captures).some((name) => name in two.captures && one.captures[name] !== two.captures[name])) continue;
          const [frozen, reopened] = a ? [one, two] : [two, one];
          fail("conflicting_frozen", `${frozen.modulePath} freezes the files it shares with ${reopened.modulePath}, which reopens them; set \`frozen\` on only one of them, or make them agree`, {
            frozen: frozen.modulePath, reopened: reopened.modulePath,
          });
        }
      }
    }
  }
}

/** Every segment of a rule-tree directory names one directory: none is a placeholder or a back-reference. */
function staticPath(segments: readonly Segment[]): boolean {
  return segments.every((segment) => !segment.dynamic && !segment.resolved && segment.recursive === null && segment.repeat !== true);
}

/**
 * A static directory of the rule tree that holds a directory module is a
 * directory of the layout, whatever is beneath it: a node of its own, made
 * here, before planning, so it is planned as a directory a rule module made.
 * A directory module with `instanceOf` is placed where its declaration is
 * planned. A directory written two ways is the error it is for a rule module,
 * except in a base revision that may predate this, where the module that
 * writes it the other way declares nothing, as it did then.
 * docs/MATCHING.MD "Node kinds".
 */
function declareDescribedDirectories(root: TrieNode, docs: ReadonlyMap<string, NodeDoc>, directories: Map<string, string>, predates: boolean): void {
  for (const [at, doc] of docs) {
    if (at === "" || doc.instanceOf !== undefined) continue;
    const module = `${at}/${doc.source ?? NODE_DESCRIPTION}`;
    const parts = at.split("/");
    const segments = parts.map((part) => parseSegment(part, module));
    if (!staticPath(segments)) continue;
    const spellings = segments.map((_, index) => ({
      spelled: parts.slice(0, index + 1).join("/"),
      canonical: segments.slice(0, index + 1).map(canonicalName).join("/"),
    }));
    const conflict = spellings.find(({ spelled, canonical }) => (directories.get(canonical) ?? spelled) !== spelled);
    if (conflict !== undefined) {
      if (predates) continue;
      const other = directories.get(conflict.canonical)!;
      fail("duplicate_structural_rule", `${conflict.spelled}/ and ${other}/ name the same directory; quotes are not part of a name, so write it one way`, { here: conflict.spelled, there: other });
    }
    let node = root;
    for (const [index, segment] of segments.entries()) {
      directories.set(spellings[index]!.canonical, spellings[index]!.spelled);
      const key = trieKey(segment);
      let child = node.children.get(key);
      if (child === undefined) {
        child = emptyNode(parts[index]!, segment);
        node.children.set(key, child);
      }
      node = child;
    }
    node.directory = true;
  }
}

/**
 * How the rule tree reaches a directory module on a path with a placeholder
 * or a back-reference: through a directory the compiled tree has at its path,
 * or, with none there, only through a constraint whose path passes through
 * it, whose document then carries the module's prose. Null when nothing does.
 * Not asked of a static directory, which a directory module declares.
 * docs/MATCHING.MD "Node kinds".
 */
function placeholderReach(root: TrieNode, segments: readonly Segment[], constraints: readonly Constraint[]): "directory" | "constraint" | null {
  const isDirectoryNode = (node: TrieNode): boolean => node.children.size > 0 || node.directory === true;
  let node: TrieNode | undefined = root;
  for (const segment of segments) {
    const child: TrieNode | undefined = node?.children.get(trieKey(segment));
    node = child !== undefined && isDirectoryNode(child) ? child : undefined;
  }
  if (node !== undefined) return "directory";
  const keys = segments.map(trieKey);
  return constraints.some((constraint) => constraint.directory.length >= keys.length && keys.every((key, index) => trieKey(constraint.directory[index]!) === key))
    ? "constraint" : null;
}

/** The segments of a directory module's directory, or null when every one is static. */
function placeholderSegments(at: string, doc: NodeDoc): Segment[] | null {
  if (at === "") return null;
  const module = `${at}/${doc.source ?? NODE_DESCRIPTION}`;
  const segments = at.split("/").map((part) => parseSegment(part, module));
  return staticPath(segments) ? null : segments;
}

/**
 * The directory modules on a placeholder path that only a constraint reaches,
 * in path order, so the outermost comes first. Their prose is placed where
 * the constraint is. docs/cli/build/README.MD "Where files go".
 */
export function constraintScopedDirectories(espalier: Pick<Espalier, "root" | "nodes" | "constraints">): Array<{ at: string; prefix: string }> {
  return [...espalier.nodes].flatMap(([at, doc]) => {
    const segments = placeholderSegments(at, doc);
    if (segments === null || placeholderReach(espalier.root, segments, espalier.constraints) !== "constraint") return [];
    // The longest static prefix, as authored: the constraint's own.
    const stop = segments.findIndex((segment) => !staticPath([segment]));
    return [{ at, prefix: segments.slice(0, stop).map((segment) => segment.source).join("/") }];
  }).sort((left, right) => (left.at < right.at ? -1 : left.at > right.at ? 1 : 0));
}

/**
 * A directory module on a path with a placeholder or a back-reference that
 * the compiled tree has no directory for, and no constraint selects in:
 * nothing reads it, so it is refused rather than left silent. A static
 * directory's module always has its node. docs/MATCHING.MD "Node kinds".
 */
function checkInertDirectories(root: TrieNode, docs: ReadonlyMap<string, NodeDoc>, ways: ReadonlySet<string>, constraints: readonly Constraint[]): void {
  for (const [at, doc] of docs) {
    if (ways.has(at)) continue;
    const segments = placeholderSegments(at, doc);
    if (segments === null || placeholderReach(root, segments, constraints) !== null) continue;
    fail("malformed_node_description", `${at}/${doc.source ?? NODE_DESCRIPTION}: ${at}/ is a placeholder directory, and the rule tree declares nothing beneath it, so nothing reads this module; declare what the directory holds beneath it, or remove the module`);
  }
}

/**
 * The ways back to recursive contracts, `{name}+` and `{name}(0..)`, each a
 * directory holding a directory module and nothing else. Its directory, a
 * child of the contract at any depth beneath it, leads back: the node is made
 * if no rule module made it, and marked. Everything a way back may not be is
 * refused here. Returns the rule-tree paths of the ways back.
 * docs/MATCHING.MD "Leading back to the contract".
 */
function planWayBacks(root: TrieNode, docs: Map<string, NodeDoc>): Set<string> {
  const ways = new Set<string>();
  // Only names with brackets outside quotes can be recursive or capture.
  const parsed = (part: string, module: string): Segment | null => quoteMask(part).includes("[") ? parseSegment(part, module) : null;
  for (const [at, doc] of docs) {
    if (at === "") continue;
    const parts = at.split("/");
    const module = `${at}/${doc.source ?? NODE_DESCRIPTION}`;
    const index = parts.findIndex((part) => /^\{[^{}]*\}(?:\+|\([^)]*\))$/.test(quoteMask(part)));
    if (index === -1) continue;
    const part = parts[index]!;
    // A mask or case style in the braces is the parser's to refuse: a way
    // back is a whole segment, and the contract's mask applies.
    if (!WAY_BACK.test(quoteMask(part))) {
      if (/^\{[A-Za-z_][A-Za-z0-9_]*[=@]/.test(quoteMask(part))) parseSegment(part, module);
      continue;
    }
    const [, name, , range] = WAY_BACK.exec(quoteMask(part))!;
    const above = parts.slice(0, index).map((other) => parsed(other, module));
    const enclosing = above.findIndex((segment) => segment?.repeat === true && captureNames(segment)[0] === name);
    if (enclosing === -1) {
      // `{provider}+` after an ordinary capture is that text and a plus sign, as it always was.
      if (above.some((segment) => segment !== null && captureNames(segment).includes(name!))) continue;
      fail("unbound_backreference", `${module}: "${part}" leads back to a recursive directory "[${name}]+" or "[${name}](0..)", and none encloses it; a way back names a contract it stands beneath`, { name });
    }
    const contractAt = parts.slice(0, enclosing + 1).join("/");
    // Its repetition says whether the child is a level, whatever the
    // contract's says about the directory holding it.
    if (range !== undefined && range !== "0..") {
      fail("malformed_placeholder", `${module}: "${part}" is not a way back: one takes "+", for the directories beneath the child, or "(0..)", for the child itself as well, and so is written "{${name}}+" or "{${name}}(0..)"`);
    }
    if (index === enclosing + 1) {
      fail("malformed_placeholder", `${module}: "${part}" stands directly in ${contractAt}/, which already contains itself; a way back stands in one of its child directories`);
    }
    if (index !== parts.length - 1) {
      fail("invalid_espalier_entry", `${module}: is inside the way back ${parts.slice(0, index + 1).join("/")}/, whose directory holds a directory module and nothing else`);
    }
    const said = doc.instanceOf !== undefined ? "instanceOf" : doc.optional === true ? "optional" : doc.abstract === true ? "abstract"
      : doc.frozenExport !== undefined ? "frozen" : doc.sealed !== undefined ? "sealed" : doc.fold ? "fold"
      : doc.referenceImplementation !== undefined ? "referenceImplementation" : null;
    if (said !== null) {
      fail("malformed_node_description", `${module}: a way back's directory module carries \`description\`, \`guidance\` and \`locked\`; \`${said}\` belongs on the directory that holds it`);
    }
    // The child that leads back, made where no rule module made it.
    let node = root;
    let leading: TrieNode | null = null;
    for (const [depth, other] of parts.slice(0, index).entries()) {
      const segment = above[depth] ?? parseSegment(other, module);
      const key = trieKey(segment);
      let child = node.children.get(key);
      if (child === undefined) {
        child = emptyNode(other, segment);
        node.children.set(key, child);
      } else if (child.captures.join("|") !== captureNames(segment).join("|")) {
        fail("inconsistent_capture_names", `${module}: "${other}" and "${child.display}" describe the same directory under two names`, { here: other, there: child.display });
      }
      child.directory = true;
      if (depth === enclosing) leading = child;
      node = child;
    }
    if (node.wayBack !== undefined) {
      fail("multiple_recursive_placeholders", `${module}: ${parts.slice(0, index).join("/")}/ holds two ways back, "${node.wayBack.display}" and "${part}", and a directory holds at most one`, { left: node.wayBack.display, right: part });
    }
    node.leadsBack = leading!;
    node.wayBack = { ...emptyNode(part, parseSegment(part, module)), directory: true };
    if (range === "0..") node.levelOf = leading!;
    ways.add(at);
  }
  return ways;
}

/**
 * A directory module's `referenceImplementation` names one directory its
 * directory matches, so only a placeholder directory's module, recursive or
 * not, may export one. A way back's is refused by `planWayBacks`.
 * docs/TYPES.MD "referenceImplementation".
 */
function checkDirectoryReferences(docs: Map<string, NodeDoc>, ways: ReadonlySet<string>): void {
  for (const [at, doc] of docs) {
    if (doc.referenceImplementation === undefined || ways.has(at)) continue;
    const part = at === "" ? null : at.slice(at.lastIndexOf("/") + 1);
    const module = at === "" ? doc.source ?? NODE_DESCRIPTION : `${at}/${doc.source ?? NODE_DESCRIPTION}`;
    if (part !== null && quoteMask(part).includes("[") && parseSegment(part, module).dynamic) continue;
    fail("malformed_node_description", `${module}: ${at === "" ? "the project root" : `${at}/`} is a static directory, and \`referenceImplementation\` on a directory module names one directory that a placeholder directory, such as [name]/ or [name]+/, matches; a static directory's reference implementation is a file, on a rule module beneath it`);
  }
}

/**
 * What recursive directories leave out, refused rather than read some other
 * way: a directory module inside one that names no directory it declares,
 * and `abstract` beneath its directory module other than on a child that
 * leads back. docs/MATCHING.MD "What is not supported".
 */
function checkRecursiveDirectories(root: TrieNode, docs: Map<string, NodeDoc>, ways: ReadonlySet<string>): void {
  const isDirectoryNode = (node: TrieNode): boolean => node.children.size > 0 || node.directory === true;
  for (const [at, doc] of docs) {
    if (at === "" || ways.has(at)) continue;
    const module = `${at}/${doc.source ?? NODE_DESCRIPTION}`;
    let node = root;
    let within: TrieNode | null = null;
    const parts = at.split("/");
    for (const part of parts) {
      const child = [...node.children.values()].find((entry) => entry.display === part && isDirectoryNode(entry));
      if (child === undefined) {
        if (within !== null) {
          fail("invalid_instance", `${module}: describes a directory inside the recursive directory ${within.display} that declares no structural rule module; a directory the contract reaches is described at its own path, beside the contract`);
        }
        break;
      }
      if (child.segment.repeat === true) within = child;
      node = child;
    }
    // A child that leads back is a directory of its own kind, and may be abstract.
    if (doc.abstract === true && within !== null && node !== within && node.leadsBack === undefined) {
      fail("malformed_node_description", `${module}: \`abstract\` beneath the recursive directory ${within.display} is not supported yet; it goes on the contract's own directory module, or on a child directory that leads back to it`);
    }
  }
}

/**
 * The directories that hold a `[name](0..)` contract and declare themselves an
 * instance of it, with `instanceOf` naming its segment in their own directory
 * module: the contract's level of depth zero, declared. Each is marked, and
 * returned with the contract's directory as authored. A directory holding a
 * `[name]+` contract is never one of its levels, and one naming another
 * segment than the contract it holds names nothing it can be; both are
 * refused, as are a placeholder on the way and a declaration inside a named
 * instance, as for any declaration at depth. A directory holding no contract
 * is left to `planSteps`. docs/INSTANCES.MD "Declaring the parent".
 */
function planLevels(root: TrieNode, docs: Map<string, NodeDoc>): Map<string, string> {
  const levels = new Map<string, string>();
  const isDirectoryNode = (node: TrieNode): boolean => node.children.size > 0 || node.directory === true;
  for (const [at, doc] of docs) {
    const reference = doc.instanceOf;
    if (reference === undefined || !isRecursiveReference(reference) || reference.includes("/")) continue;
    const parts = at.split("/").filter(Boolean);
    let node: TrieNode | undefined = root;
    for (const part of parts) node = node === undefined ? undefined : [...node.children.values()].find((child) => child.display === part && isDirectoryNode(child));
    const contract = node === undefined ? undefined : [...node.children.values()].find((child) => child.segment.repeat === true);
    if (contract === undefined) continue;
    const module = at === "" ? doc.source ?? NODE_DESCRIPTION : `${at}/${doc.source ?? NODE_DESCRIPTION}`;
    const contractAt = at === "" ? contract.display : `${at}/${contract.display}`;
    const holder = at === "" ? "the project root" : `${at}/`;
    if (contract.segment.zero !== true) {
      fail("invalid_instance", `${module}: ${holder} holds ${contractAt}/, which matches one directory or more, so ${holder} is never one of its levels and cannot be declared an instance of it; only a contract written "[${captureNames(contract.segment)[0]}](0..)" reaches the directory holding it`);
    }
    if (canonicalName(parseSegment(reference, module)) !== canonicalName(contract.segment)) {
      fail("invalid_instance", `${module}: instanceOf names ${reference}, and the contract ${holder} holds is ${contractAt}/; the directory holding a contract declares itself an instance of that one, instanceOf = "${contract.display}"`);
    }
    for (const part of parts) {
      const segment = parseSegment(part, module);
      if (segment.dynamic || segment.resolved) {
        fail("invalid_instance", `${module}: "${part}" is a placeholder on the way to a declaration of ${contract.display}; a directory with that name is written ${quoteName(part)}, and one declaration for a family of directories is not supported`);
      }
    }
    for (let depth = 1; depth < parts.length; depth += 1) {
      const above = parts.slice(0, depth).join("/");
      const named = docs.get(above)?.instanceOf;
      if (named !== undefined && !isRecursiveReference(named)) {
        fail("invalid_instance", `${module}: declares an instance of ${contract.display} inside the named instance ${above}/, which is not supported yet`);
      }
    }
    node!.declaredLevel = { optional: doc.optional === true, module };
    levels.set(at, contractAt);
  }
  return levels;
}

/**
 * The static directories a recursive contract's rule tree names beside the
 * contract or beneath one of its declarations, classified by what the rule
 * tree holds beneath each: a declared instance, which exports `instanceOf`;
 * independent, with a structural rule module of its own; or a named level,
 * every structural rule module beneath which belongs to a declared instance.
 * Declared instances and named levels become steps of the
 * contract: static nodes the walk treats as one more step. A name one of the
 * contract's child directories takes, where that child leads back to the
 * contract or holds one that does, names the child at its real path: a node
 * the walk takes in the child's place, declared as an instance of the child
 * or not, beneath which the steps go on. Every refusal is made here, before
 * instances are materialized. docs/INSTANCES.MD "Declaring an instance at
 * depth", docs/MATCHING.MD "Leading back to the contract".
 */
function planSteps(root: TrieNode, docs: Map<string, NodeDoc>, entries: string[], ways: ReadonlySet<string>, levels: ReadonlyMap<string, string>): { steps: Map<string, StepDirectory>; independents: Set<TrieNode> } {
  const steps = new Map<string, StepDirectory>();
  const independents = new Set<TrieNode>();
  const join = (at: string, name: string): string => at === "" ? name : `${at}/${name}`;
  const beneath = (inner: string, at: string): boolean => at === "" ? inner !== "" : inner.startsWith(`${at}/`);
  const moduleOf = (at: string): string => join(at, docs.get(at)?.source ?? NODE_DESCRIPTION);
  const isDirectoryNode = (node: TrieNode): boolean => node.children.size > 0 || node.directory === true;

  // The rule tree as written: every directory, and every structural rule
  // module. A constraint takes no part: only structural rules own files.
  const directories = new Set<string>([...docs.keys()].filter((at) => !ways.has(at)));
  const structural: string[] = [];
  for (const entry of entries) {
    const parts = entry.split("/");
    for (let index = 1; index < parts.length; index += 1) directories.add(parts.slice(0, index).join("/"));
    const leaf = parts.at(-1)!;
    if (leaf === NODE_DESCRIPTION || leaf === LEGACY_NODE_DESCRIPTION || !leaf.endsWith(".mjs")) continue;
    if (parts.some((part) => quoteMask(part).includes("[..."))) continue;
    structural.push(entry);
  }
  for (const way of ways) directories.delete(way);
  const subdirectories = (at: string): string[] => [...directories]
    .filter((directory) => beneath(directory, at) && !directory.slice(at === "" ? 0 : at.length + 1).includes("/"))
    .map((directory) => directory.slice(at === "" ? 0 : at.length + 1))
    .sort();

  // The directories that hold a recursive contract.
  const parents: { at: string; node: TrieNode; contract: TrieNode }[] = [];
  const find = (node: TrieNode, at: string): void => {
    const contract = [...node.children.values()].find((child) => child.segment.repeat === true);
    if (contract !== undefined) parents.push({ at, node, contract });
    for (const child of node.children.values()) find(child, join(at, child.display));
  };
  find(root, "");

  // Declarations of a contract's child directory by its own segment, such as
  // `instanceOf = "@[slot]"`, beneath a directory that holds a contract. Where
  // the walk reaches one is decided below; known here, so the directories on
  // the way to one are path. docs/MATCHING.MD "Leading back to the contract".
  const childDeclarations = new Set<string>();
  for (const [at, doc] of docs) {
    const reference = doc.instanceOf;
    if (reference === undefined || isRecursiveReference(reference) || reference.includes("/")) continue;
    if (!parents.some((parent) => beneath(at, parent.at))) continue;
    if (!parseSegment(reference, moduleOf(at)).dynamic) continue;
    childDeclarations.add(at);
  }

  // Declarations: directory modules naming a recursive directory by segment.
  const declarations = new Map<string, string>();
  for (const [at, doc] of docs) {
    // The directory holding the contract it names is its level of depth zero.
    if (doc.instanceOf === undefined || !isRecursiveReference(doc.instanceOf) || levels.has(at)) continue;
    const module = moduleOf(at);
    const segment = doc.instanceOf.slice(doc.instanceOf.lastIndexOf("/") + 1);
    if (doc.instanceOf.includes("/")) {
      fail("invalid_instance", `${module}: instanceOf names a recursive directory by its segment alone, "${segment}", at any depth; "${doc.instanceOf}" is a path`);
    }
    if (at === "") fail("invalid_instance", "the project root cannot be an instance");
    for (const part of at.split("/")) {
      const parsed = parseSegment(part, module);
      if (parsed.dynamic || parsed.resolved || parsed.recursive !== null) {
        fail("invalid_instance", `${module}: "${part}" is a placeholder on the way to a declaration of ${segment}; a directory with that name is written ${quoteName(part)}, and one declaration for a family of directories is not supported`);
      }
    }
    const parts = at.split("/");
    for (let depth = 1; depth < parts.length; depth += 1) {
      const above = parts.slice(0, depth).join("/");
      const reference = docs.get(above)?.instanceOf;
      if (reference !== undefined && !isRecursiveReference(reference) && !childDeclarations.has(above)) {
        fail("invalid_instance", `${module}: declares an instance of ${segment} inside the named instance ${above}/, which is not supported yet`);
      }
    }
    declarations.set(at, segment);
  }
  const declared = [...declarations.keys(), ...childDeclarations];
  const ownsModule = (at: string): boolean =>
    structural.some((module) => beneath(module, at) && !declared.some((declaration) => beneath(declaration, at) && beneath(module, declaration)));
  const declaresBeneath = (at: string): string | undefined => declared.find((declaration) => beneath(declaration, at));

  for (const [at, segment] of declarations) {
    const owner = parents.filter((parent) => beneath(at, parent.at)).sort((a, b) => b.at.length - a.at.length)[0];
    if (owner === undefined) {
      fail("invalid_instance", `${moduleOf(at)}: instanceOf names ${segment}, and no recursive directory ${segment} stands beside a directory on the way`);
    }
    if (canonicalName(parseSegment(segment, moduleOf(at))) !== canonicalName(owner.contract.segment)) {
      fail("invalid_instance", `${moduleOf(at)}: instanceOf names ${segment}, and the contract that would own this directory is ${join(owner.at, owner.contract.display)}`);
    }
  }

  /**
   * The child of `children` that would take a static name rather than one
   * more step, if any. `step` is the contract when a name none of them takes
   * is a step, and null where it is not. The step competes only for a name
   * its own mask admits: a name it does not admit is a child's if one takes
   * it, however broad that child is.
   */
  const claimant = (children: ReadonlyMap<string, TrieNode>, segment: Segment, step: TrieNode | null): TrieNode | null => {
    const name = segmentName(segment);
    const exact = children.get(trieKey(segment));
    if (exact !== undefined && !exact.segment.dynamic && !exact.segment.resolved && isDirectoryNode(exact)) return exact;
    let winner: TrieNode | null = step !== null && matchSegment(step.segment, name) !== null ? step : null;
    for (const child of children.values()) {
      if (!child.segment.dynamic || !isDirectoryNode(child) || matchSegment(child.segment, name) === null) continue;
      if (winner === null) { winner = child; continue; }
      const rank = specificity(child.segment) - specificity(winner.segment);
      if (rank < 0 || (rank === 0 && isStrictSubset(child.segment, winner.segment))) winner = child;
    }
    return winner === step ? null : winner;
  };
  /** Whether a directory leads back to its contract, or holds one that does. */
  const leadsOn = (node: TrieNode): boolean => node.leadsBack !== undefined || [...node.children.values()].some((child) => isDirectoryNode(child) && leadsOn(child));

  for (const parent of parents) {
    const { contract } = parent;
    const contractAt = join(parent.at, contract.display);
    const placeholder = parent.at.split("/").filter(Boolean).find((part) => parseSegment(part, contractAt).dynamic || parseSegment(part, contractAt).resolved);
    const zero = contract.segment.zero === true;
    if (docs.get(contractAt)?.abstract === true && placeholder !== undefined) {
      fail("malformed_node_description", `${moduleOf(contractAt)}: \`abstract\` asks every instance to be declared, and a declaration needs a path with no placeholder; "${placeholder}" is one`);
    }
    const parts = parent.at.split("/").filter(Boolean);
    const named = parts.findIndex((_, depth) => {
      const reference = docs.get(parts.slice(0, depth + 1).join("/"))?.instanceOf;
      return reference !== undefined && !isRecursiveReference(reference);
    });
    /** A child's own directories and, where it is a level, the contract's beside them. */
    const offeredBy = (node: TrieNode): ReadonlyMap<string, TrieNode> => new Map([...(node.levelOf === contract ? contract.children : []), ...node.children]);
    /** Where a directory the walk takes is written, under the contract or under one of its children. */
    const authoredAt = (claimed: TrieNode, scope?: Scope): string =>
      scope !== undefined && [...scope.node.children.values()].includes(claimed) ? join(scope.at, claimed.display) : join(contractAt, claimed.display);

    /** A child directory of the contract that leads on to it, at its real path. */
    interface Scope { node: TrieNode; at: string; declared: boolean }

    /**
     * A directory that refines or restates one of the contract's children
     * that leads back names nothing beneath it but what that child declares:
     * a step there is not supported.
     */
    const onlyRestates = (at: string, claimed: TrieNode, claimedAt: string): void => {
      for (const inner of subdirectories(at)) {
        if (quoteMask(inner).includes("[...")) continue;
        const segment = parseSegment(inner, moduleOf(join(at, inner)));
        if (segment.dynamic || segment.resolved || claimant(offeredBy(claimed), segment, null) !== null) continue;
        fail("invalid_instance", `${join(at, inner)}/: ${at}/ restates ${claimedAt}/, which leads back to ${contractAt}/; naming a step of it beneath a restated directory is not supported`);
      }
    };

    /** A directory one of the contract's children takes, named at its real path. */
    const child = (at: string, name: string, segment: Segment, holder: TrieNode, claimed: TrieNode, claimedAt: string, composes: boolean): void => {
      const module = moduleOf(at);
      const doc = docs.get(at);
      const reference = doc?.instanceOf;
      if (reference !== undefined && reference !== claimed.display) {
        fail("invalid_instance", `${module}: ${at}/ is a directory of ${claimedAt}/, on the way back to ${contractAt}/; it is declared by that directory's own segment, instanceOf = "${claimed.display}"`);
      }
      if (doc?.abstract === true) {
        fail("malformed_node_description", `${module}: \`abstract\` goes on ${claimedAt}/'s own directory module, not on a directory it matches`);
      }
      const declaredChild = reference !== undefined;
      if (!declaredChild && ownsModule(at)) {
        fail("invalid_instance", `${at}/: is a directory of ${claimedAt}/ and holds a structural rule module of its own; declare it with instanceOf = "${claimed.display}" to restate that directory's files`);
      }
      const shown = declaredChild ? module : `${at}/`;
      if (composes && !claimed.segment.dynamic) {
        fail("invalid_instance", `${shown}: ${claimedAt}/ leads back to ${contractAt}/, and naming a step beneath it inside a declared instance, which restates that directory, is not supported`);
      }
      if (placeholder !== undefined) {
        fail("invalid_instance", `${shown}: "${placeholder}" is a placeholder on the way to ${at}/, a directory of ${claimedAt}/; a directory with that name is written ${quoteName(placeholder)}, and one declaration for a family of directories is not supported`);
      }
      if (named !== -1) {
        fail("invalid_instance", `${shown}: describes a directory of ${contractAt} inside the named instance ${parts.slice(0, named + 1).join("/")}/, which is not supported yet`);
      }
      const key = trieKey(segment);
      let node = holder.children.get(key);
      if (node === undefined) {
        node = emptyNode(name, segment);
        holder.children.set(key, node);
      }
      node.directory = true;
      node.through = claimed;
      if (claimed.segment.dynamic) node.baseSegment = claimed.segment;
      if (declaredChild) {
        node.instanceOf = reference;
        node.optional = doc!.optional === true;
      }
      steps.set(at, { contract: contractAt, declared: declaredChild, child: claimedAt });
      for (const inner of subdirectories(at)) visit(join(at, inner), inner, node, "through", { node: claimed, at: claimedAt, declared: declaredChild });
    };

    const visit = (at: string, name: string, holder: TrieNode, within: "parent" | "path" | "declared" | "through", scope?: Scope): void => {
      if (quoteMask(name).includes("[...")) return;
      const module = moduleOf(at);
      const segment = parseSegment(name, module);
      const real = segmentName(segment);
      const declared = declarations.has(at);
      const doc = docs.get(at);
      // Inside a child named at its real path, as inside a step: a declared
      // one restates what it names, and an undeclared one names only steps.
      const mode = within === "through" ? (scope!.declared ? "declared" : "path") : within;
      if (within === "parent") {
        // A pattern beside the contract is its sibling, and so is a named
        // instance of another sibling.
        if (segment.dynamic || segment.resolved) return;
        // Where the parent is a level, a directory with the name of one of
        // the contract's static directories is that directory at depth zero,
        // refined; beneath it nothing is a step. docs/MATCHING.MD "The parent
        // as a level".
        const claimed = zero ? claimant(contract.children, segment, contract) : null;
        if (claimed !== null && !claimed.segment.dynamic && !claimed.segment.resolved) {
          const deeper = declared ? at : declaresBeneath(at);
          if (deeper !== undefined) fail("invalid_instance", `${moduleOf(deeper)}: ${join(contractAt, claimed.display)}/ owns ${at}/ at depth zero, and nothing beneath it is a step of ${contractAt}`);
          if (leadsOn(claimed)) onlyRestates(at, claimed, join(contractAt, claimed.display));
          return;
        }
        // One of the contract's children that leads back, at depth zero.
        if (claimed !== null && leadsOn(claimed) && (doc?.instanceOf !== undefined || !ownsModule(at))) {
          child(at, name, segment, holder, claimed, join(contractAt, claimed.display), false);
          return;
        }
        if (!declared && doc?.instanceOf !== undefined) return;
      } else {
        if (segment.dynamic || segment.resolved) {
          if (mode === "path") fail("invalid_instance", `${module}: ${at}/ is inside a named level, which declares nothing of its own; only a declared instance refines ${contractAt}/`);
          return;
        }
        const step = within === "through" ? scope!.node.leadsBack ?? null : contract;
        const claimed = claimant(within === "through" ? offeredBy(scope!.node) : contract.children, segment, step);
        if (claimed !== null) {
          const claimedAt = authoredAt(claimed, scope);
          if (leadsOn(claimed) && (claimed.segment.dynamic || mode === "path")) {
            child(at, name, segment, holder, claimed, claimedAt, mode === "declared");
            return;
          }
          if (mode === "path") fail("invalid_instance", `${at}/: ${claimedAt}/ owns this name at every step, so a named level cannot describe it; declare the directory that holds it`);
          const deeper = declarations.has(at) ? at : declaresBeneath(at);
          if (deeper !== undefined) fail("invalid_instance", `${moduleOf(deeper)}: ${claimedAt}/ owns ${at}/, and nothing beneath it is a step of ${contractAt}`);
          if (leadsOn(claimed)) onlyRestates(at, claimed, claimedAt);
          return;
        }
        if (step === null) {
          fail("invalid_instance", `${at}/: ${scope!.at}/ declares no directory "${real}", and a step of ${contractAt} follows only a directory that leads back to it`);
        }
      }
      const owns = ownsModule(at);
      const below = declaresBeneath(at);
      if (!declared && owns) {
        if (below !== undefined) {
          fail("invalid_instance", `${at}/: holds a structural rule module of its own beside the declared instance ${below}/, so it would own its subtree and shadow ${contractAt}; move the rule into a declared instance, or out of the path to one`);
        }
        // Independent: a static directory that owns its subtree.
        if (mode === "declared") {
          const node = holder.children.get(trieKey(segment));
          if (node !== undefined) independents.add(node);
        }
        return;
      }
      const shown = declared ? module : `${at}/`;
      if (placeholder !== undefined) {
        fail("invalid_instance", `${shown}: "${placeholder}" is a placeholder on the way to ${at}/, a directory of ${contractAt}; a directory with that name is written ${quoteName(placeholder)}, and one declaration for a family of directories is not supported`);
      }
      if (named !== -1) {
        fail("invalid_instance", `${shown}: describes a directory of ${contractAt} inside the named instance ${parts.slice(0, named + 1).join("/")}/, which is not supported yet`);
      }
      if (within === "parent") {
        // The contract must be what owns this name without the declaration.
        const self = holder.children.get(trieKey(segment));
        let winner: TrieNode | null = null;
        // Where the parent is a level, the contract's own directories compete in it too.
        for (const other of [...holder.children.values(), ...(zero ? contract.children.values() : [])]) {
          if (other === self || !other.segment.dynamic || !isDirectoryNode(other) || matchSegment(other.segment, real) === null) continue;
          if (winner === null) { winner = other; continue; }
          const rank = specificity(other.segment) - specificity(winner.segment);
          if (rank < 0 || (rank === 0 && isStrictSubset(other.segment, winner.segment))) winner = other;
        }
        if (winner !== contract) {
          fail("invalid_instance", `${shown}: ${contractAt}/ would not own ${at}/${winner === null ? "" : `; ${join([...contract.children.values()].includes(winner) ? contractAt : parent.at, winner.display)}/ would`}`);
        }
      } else if (matchSegment(contract.segment, real) === null) {
        fail("invalid_instance", `${shown}: "${real}" is not a name ${contract.display} admits, so ${at}/ is not one of its steps`);
      }
      if (doc?.abstract === true) {
        fail("malformed_node_description", `${module}: \`abstract\` goes on the contract's directory module, ${moduleOf(contractAt)}, not on a ${declared ? "declared instance" : "named level"}`);
      }

      const key = trieKey(segment);
      let node = holder.children.get(key);
      if (node === undefined) {
        node = emptyNode(name, segment);
        holder.children.set(key, node);
      }
      node.directory = true;
      node.stepOf = contract;
      if (declared) {
        node.instanceOf = doc!.instanceOf;
        node.optional = doc!.optional === true;
      } else {
        node.pathDirectory = true;
      }
      steps.set(at, { contract: contractAt, declared });
      for (const inner of subdirectories(at)) visit(join(at, inner), inner, node, declared ? "declared" : "path");
    };

    for (const name of subdirectories(parent.at)) {
      if (name === contract.display) continue;
      visit(join(parent.at, name), name, parent.node, "parent");
    }
  }

  for (const [at] of declarations) {
    if (!steps.has(at)) fail("invalid_instance", `${moduleOf(at)}: is not on a path of steps from the recursive directory it names`);
  }
  return { steps, independents };
}

/**
 * An `instanceOf` an overlay adds to a base's directory module declares the
 * directory holding a `[name](0..)` contract, and nothing else.
 * docs/CONFIG.MD "Building on a locked base".
 */
function checkAddedLevels(root: TrieNode, docs: ReadonlyMap<string, NodeDoc>, added: ReadonlySet<string>): void {
  for (const at of added) {
    const doc = docs.get(at);
    if (doc?.instanceOf === undefined || holdsContract(root, at, doc.instanceOf)) continue;
    const module = at === "" ? doc.source ?? NODE_DESCRIPTION : `${at}/${doc.source ?? NODE_DESCRIPTION}`;
    fail("layer_weakens_base", `${module}: cannot change \`instanceOf\` on a base directory module; an overlay may add one only to the directory holding a "[name](0..)" contract, naming that contract`);
  }
}

/** Whether the directory at `at` holds a `[name](0..)` contract, and `reference` names it. */
export function holdsContract(root: TrieNode, at: string, reference: string): boolean {
  if (!isRecursiveReference(reference) || reference.includes("/")) return false;
  let node: TrieNode | undefined = root;
  for (const part of at.split("/").filter(Boolean)) node = node === undefined ? undefined : [...node.children.values()].find((child) => child.display === part && child.rule === null);
  const contract = node === undefined ? undefined : zeroContract(node);
  return contract !== undefined && canonicalName(parseSegment(reference, at)) === canonicalName(contract.segment);
}

/** One layer's module and what it says of `frozen` and `sealed`. */
interface Closure {
  layerIndex: number;
  modulePath: string;
  /** The directory a directory module speaks for; null for a rule module. */
  directory: string | null;
  frozen: unknown;
  sealed: unknown;
  /** The groupings a rule module seals. */
  groupings?: string[];
}

/** The groupings a rule module exports as sealed; their shape is checked where it loads. */
function sealedGroupings(module: RuleModule): string[] {
  if (module.groups === null || typeof module.groups !== "object") return [];
  return Object.entries(module.groups).filter(([, value]) => (value as { sealed?: unknown } | null)?.sealed === true).map(([name]) => name);
}

/**
 * An overlay may not reopen what a base closes, where the base declares the
 * path or locks the directory: `frozen = false` or `sealed = false` is
 * refused when a base's statement, read without it, would close the files it
 * speaks for. The statements are read in the order of docs/LOCKS.MD "Frozen
 * files", through the contract, which is why this waits for instances to be
 * filled in. docs/LOCKS.MD "What a base closes".
 */
function checkReopenings({ root, nodes, steps, ways, refined, closures, groupChains, below, limited }: {
  root: TrieNode;
  nodes: ReadonlyMap<string, NodeDoc>;
  steps: ReadonlyMap<string, StepDirectory>;
  ways: ReadonlySet<string>;
  refined: ReadonlyMap<string, string>;
  closures: readonly Closure[];
  /** The rules a declared group's files answer to, nearest first, by declaration. */
  groupChains: ReadonlyMap<string, StructuralRule[]>;
  /** The directory modules of every layer beneath one, merged. */
  below: (layerIndex: number) => ReadonlyMap<string, NodeDoc>;
  /** Whether a layer beneath this one locks a directory. */
  limited: (layerIndex: number, at: string) => boolean;
}): void {
  const reopening = closures.filter((entry) => entry.layerIndex > 0 && (entry.frozen === false || entry.sealed === false));
  if (reopening.length === 0) return;
  const declaredAt = new Map<string, Closure[]>();
  for (const entry of closures) declaredAt.set(entry.modulePath, [...declaredAt.get(entry.modulePath) ?? [], entry]);
  const rules = new Map<string, { node: TrieNode; at: string }>();
  const collect = (node: TrieNode, at: string): void => {
    for (const child of node.children.values()) {
      const here = at === "" ? child.display : `${at}/${child.display}`;
      if (child.rule !== null && !rules.has(child.rule.modulePath)) rules.set(child.rule.modulePath, { node: child, at: here });
      collect(child, here);
    }
  };
  collect(root, "");

  for (const { layerIndex, modulePath, directory, ...own } of reopening) {
    const at = directory ?? directoryOf(modulePath);
    const base = declaredAt.get(modulePath)!.some((entry) => entry.layerIndex < layerIndex)
      || (directory !== null && below(layerIndex).has(directory));
    if (!base && !limited(layerIndex, at)) continue;
    // The espalier's shape as it is, saying only what the layers beneath say.
    const view = new Map([...nodes].map(([key, doc]) => {
      const said = below(layerIndex).get(key);
      return [key, { ...doc, frozenExport: said?.frozenExport, sealed: said?.sealed }];
    }));

    for (const key of ["frozen", "sealed"] as const) {
      if (own[key] !== false) continue;
      const pick = (doc: NodeDoc): boolean | undefined => key === "frozen" ? doc.frozenExport : doc.sealed;
      /** What the layers beneath say in a rule module: the last to say anything. */
      const said = (module: string): boolean | undefined => declaredAt.get(module)
        ?.filter((entry) => entry.layerIndex < layerIndex && entry[key] !== undefined).at(-1)?.[key] as boolean | undefined;
      const closed = (by: string): never => fail("layer_weakens_base", `${modulePath}: \`${key} = false\` cannot reopen what ${by} ${key === "frozen" ? "freezes" : "seals"} in a base layer; remove it, or reopen the files in the base`, { module: modulePath, export: key, by });

      if (directory === null) {
        const found = rules.get(modulePath);
        const chain = groupChains.get(modulePath) ?? (found === undefined ? [] : [...(found.node.rule!.inherited ?? []), found.node.rule!].reverse());
        const captures = found === undefined || found.node.segment.dynamic || found.node.segment.resolved || found.node.baseSegment === undefined
          ? null : matchSegment(found.node.baseSegment, found.node.name, {});
        const group = groupChains.has(modulePath)
          ? chain.flatMap((rule) => rule.module.groups).flatMap((grouping) => grouping.instances).find((instance) => instance.modulePath === modulePath)?.captures ?? null
          : null;
        /** A declared group that holds every file this module speaks for. */
        const holds = (instance: GroupInstance): boolean => {
          if (instance.modulePath === modulePath || (instance.directory !== null && instance.directory !== at)) return false;
          const bound = group ?? captures;
          return bound !== null && Object.entries(instance.captures).every(([name, value]) => bound[name] === value);
        };
        let decided = false;
        for (const rule of chain) {
          for (const grouping of rule.module.groups) {
            for (const instance of grouping.instances.filter(holds)) {
              const value = said(instance.modulePath);
              if (value === true) closed(instance.modulePath);
              // A seal is each collection's own; a freeze is the first to speak.
              if (value === false && key === "frozen") decided = true;
            }
            if (key === "sealed" && group !== null && [...grouping.by].sort().join() === Object.keys(group).sort().join()
              && declaredAt.get(rule.modulePath)?.some((entry) => entry.layerIndex < layerIndex && entry.groupings?.includes(grouping.name))) {
              closed(`${rule.modulePath} groups.${grouping.name}`);
            }
          }
          const value = decided ? undefined : said(rule.modulePath);
          if (value === true) closed(rule.modulePath);
          if (value === false && key === "frozen") decided = true;
          if (decided) break;
        }
        if (decided) continue;
        const nearest = closedDirectory(view, at, pick, steps, refined, found === undefined ? undefined : refined.get(found.at));
        if (nearest.locked) closed(nearest.by!);
        continue;
      }

      const nearest = closedDirectory(view, at, pick, steps, refined);
      if (nearest.locked) closed(nearest.by!);
      // Beneath a recursive contract every real directory speaks before the
      // contract's own directories, so this statement would reopen those too.
      const contractAt = refined.get(at) ?? contractPlace(at, steps);
      if (contractAt === null) continue;
      const contract = contractRoot(contractAt);
      const holder = directoryOf(contract);
      const speaker = nearest.by === null ? "" : directoryOf(nearest.by);
      // The base already reopened this directory, or one inside it, itself.
      if (speaker !== "" && (holder === "" || speaker.startsWith(`${holder}/`)) && speaker !== contract && !speaker.startsWith(`${contract}/`)) continue;
      const reached = [...ways].some((way) => way.startsWith(`${contractAt}/`)) ? contract : contractAt;
      for (const [inner, doc] of view) if (inner.startsWith(`${reached}/`) && pick(doc) === true) closed(`${inner}/${doc.source ?? NODE_DESCRIPTION}`);
    }
  }
}

/** The recursive directory on an authored path. */
function contractRoot(at: string): string {
  const parts = at.split("/");
  return parts.slice(0, parts.findIndex((part) => RECURSIVE_NAME.test(quoteMask(part))) + 1).join("/");
}

/** The contract's directory that a directory beneath a recursive contract is, as authored; null elsewhere. */
function contractPlace(at: string, steps: ReadonlyMap<string, StepDirectory>): string | null {
  const recursive = recursiveSpeakers(at, steps);
  if (recursive === null) return null;
  const contract = recursive.speakers.at(-1)!;
  return recursive.speakers.find((speaker) => speaker === contract || speaker.startsWith(`${contract}/`))!;
}

/**
 * `nearestStatement`, where a directory, or a file in it, may refine one of
 * a contract's at depth zero: the refining directories speak first, then the
 * contract's, its module last, then the directory that holds it.
 * docs/LOCKS.MD "Beneath a recursive directory".
 */
function closedDirectory(
  nodes: ReadonlyMap<string, NodeDoc>, at: string, statement: (doc: NodeDoc) => boolean | undefined,
  steps: ReadonlyMap<string, StepDirectory>, refined: ReadonlyMap<string, string>, file?: string,
): Lock {
  const equivalent = file === undefined ? refined.get(at) : directoryOf(file);
  if (equivalent === undefined) return nearestStatement(nodes, at, statement, steps);
  const speakers: string[] = [];
  let holder = at;
  for (; refined.has(holder); holder = directoryOf(holder)) speakers.push(holder);
  const parts = equivalent.split("/");
  const contract = contractRoot(equivalent).split("/").length - 1;
  for (let depth = parts.length; depth > contract; depth -= 1) {
    const inner = parts.slice(0, depth).join("/");
    speakers.push(inner);
    // A named instance holding the contract speaks through its own contract.
    for (let above = contract; above > 0; above -= 1) {
      const instance = parts.slice(0, above).join("/");
      const reference = nodes.get(instance)?.instanceOf;
      if (reference === undefined || isRecursiveReference(reference)) continue;
      speakers.push([path.posix.normalize(path.posix.join(instance, reference)), ...parts.slice(above, depth)].join("/"));
      break;
    }
  }
  for (const speaker of speakers) {
    const doc = nodes.get(speaker);
    const value = doc === undefined ? undefined : statement(doc);
    if (value !== undefined) return { locked: value, by: `${speaker}/${doc!.source ?? NODE_DESCRIPTION}` };
  }
  return nearestStatement(nodes, holder, statement, steps);
}

/** An abstract directory module marks its dynamic node before instances are cloned from it. */
function markAbstract(root: TrieNode, docs: Map<string, NodeDoc>): void {
  for (const [at, doc] of docs) {
    if (!doc.abstract) continue;
    if (at === "") fail("malformed_node_description", "abstract applies to a dynamic directory, not the espalier root");
    let node: TrieNode | undefined = root;
    for (const part of at.split("/")) {
      node = node === undefined ? undefined : [...node.children.values()].find((child) => child.display === part && child.rule === null);
    }
    if (node === undefined) fail("malformed_node_description", `${at}: abstract applies to a dynamic directory that declares contents; this one declares none`);
    if (!node.segment.dynamic) fail("malformed_node_description", `${at}: only a dynamic directory such as \`[name]/\` can be abstract`);
    node.abstract = true;
  }
}

/**
 * Compile named instances into one effective tree, keeping source rule
 * identity. `refined` receives each path that refines one of a contract's at
 * depth zero, with that one's.
 */
function materializeInstances(root: TrieNode, docs: Map<string, NodeDoc>, steps: ReadonlyMap<string, StepDirectory>, independents: ReadonlySet<TrieNode>, levels: ReadonlyMap<string, string>, refined: Map<string, string>): void {
  // A static directory's module has declared its directory already. An
  // instance's is placed here. A declaration at depth is a step, and a
  // declared parent of a `(0..)` contract its level of depth zero, which
  // planning has placed.
  for (const [at, doc] of docs) {
    if (!doc.instanceOf || steps.has(at) || levels.has(at)) continue;
    let node = root;
    const parts = at.split("/");
    for (const part of parts) {
      if (!part) fail("invalid_instance", "the project root cannot be an instance");
      const segment = parseSegment(part, at);
      if (segment.recursive !== null) fail("invalid_instance", `${at}: named instances cannot be declared under a recursive constraint path`);
      const key = trieKey(segment);
      let child = node.children.get(key);
      if (!child) { child = emptyNode(part, segment); node.children.set(key, child); }
      child.directory = true;

      node = child;
    }
    if (node.segment.dynamic || node.segment.resolved) fail("invalid_instance", `${at}: only a static directory can declare instanceOf`);
    node.instanceOf = doc.instanceOf;
    const reference = path.posix.normalize(path.posix.join(at, doc.instanceOf));
    if (docs.has(reference)) {
      let base = root;
      const referenceParts = reference.split("/");
      for (const part of referenceParts) {
        const segment = parseSegment(part, reference);
        const key = trieKey(segment);
        let child = base.children.get(key);
        if (!child) { child = emptyNode(part, segment); base.children.set(key, child); }
        child.directory = true;
        base = child;
      }
    }
    node.optional = doc.optional;
  }
  const completed = new Set<TrieNode>();
  const active = new Set<TrieNode>();
  // A copy is of a node already expanded, which is never expanded again.
  const clone = (node: TrieNode): TrieNode => {
    const copy = { ...node, children: new Map([...node.children].map(([key, child]) => [key, clone(child)])) };
    completed.add(copy);
    return copy;
  };
  const referenceName = (reference: string, directory: boolean): string => {
    const name = directory ? reference.replace(/^\.\.\//, "") : reference.replace(/^\.\//, "").replace(/\.mjs$/, "");
    if (!name || name.includes("/") || name === "." || name === "..") fail("invalid_instance", `${reference}: instanceOf must name a sibling contract`);
    return name;
  };
  const choose = (parent: TrieNode, child: TrieNode, captures: Record<string, string>): TrieNode | undefined => {
    const directory = child.rule === null;
    const usable = (node: TrieNode) => directory ? node.rule === null : node.rule !== null;
    // Names are compared as the repository holds them, so a quoted spelling
    // names the same file as an unquoted one.
    const named = !child.segment.dynamic && !child.segment.resolved;
    const exact = [...parent.children.values()].find((node) => usable(node) && !node.segment.dynamic &&
      (node.segment.resolved ? named && resolveSegment(node.segment, captures) === child.name
        : named ? node.name === child.name : node.display === child.display));
    if (exact) return exact;
    const unresolved = [...parent.children.values()].find((node) => usable(node) && node.segment.resolved &&
      resolveSegment(node.segment, captures) === null && intersectSegments(node.segment, child.segment));
    if (unresolved) fail("invalid_instance", `${child.display}: may shadow inherited back-reference ${unresolved.display}; specialize only where its binding is known`);
    if (child.segment.dynamic || child.segment.resolved) return undefined;
    return [...parent.children.values()].filter((node) => usable(node) && node.segment.dynamic && matchSegment(node.segment, child.name, captures) !== null)
      .sort((a, b) => specificity(a.segment) - specificity(b.segment)
        || (isStrictSubset(a.segment, b.segment) ? -1 : isStrictSubset(b.segment, a.segment) ? 1 : 0))[0];
  };
  const compose = (local: TrieNode, base: TrieNode, at: string, captures: Record<string, string>): void => {
    if (local.rule !== null) {
      if (base.rule === null) fail("invalid_instance", `${at}: a file must specialize a file`);
      extendGroupings(local.rule, base.rule);
      if (!base.segment.dynamic && !base.rule.module.optional && local.rule.module.optional) {
        fail("invalid_instance", `${at}: a required inherited file cannot become optional`);
      }
      local.rule = { ...local.rule,
        inherited: [...(base.rule.inherited ?? []), base.rule],
        // A restatement without a description keeps its contract's: the
        // label says what the file is, which the restatement did not change.
        module: { ...local.rule.module, template: local.rule.module.template ?? base.rule.module.template,
          description: local.rule.module.description ?? base.rule.module.description,
          ...(local.segment.dynamic ? { minMatches: local.rule.module.minMatches ?? base.rule.module.minMatches,
            optional: (local.rule.module.minMatches ?? base.rule.module.minMatches ?? 0) === 0 } : {}),
        },
        templateRule: local.rule.module.template !== null ? local.rule : base.rule.templateRule ?? base.rule,
      };
      local.baseSegment = base.baseSegment ?? base.segment;
      return;
    }
    if (base.rule !== null) fail("invalid_instance", `${at}: a directory must specialize a directory`);
    const namedCaptures = local.segment.dynamic ? {} : matchSegment(base.baseSegment ?? base.segment, local.name, captures);
    const bound = { ...captures, ...namedCaptures };
    local.baseSegment = base.baseSegment ?? base.segment;
    local.directory = true;
    const children = new Map([...base.children].map(([key, child]) => [key, clone(child)]));
    for (const [key, child] of local.children) {
      const target = `${at}/${child.display}`;
      // Where the base is the parent of a contract that reaches it, a name of
      // the contract's own refines it at depth zero, as in the base itself.
      // So does a level reached through a child that leads back, `{name}(0..)`.
      const zero = base.children.has(key) ? undefined : zeroContract(base) ?? (base.leadsBack !== undefined ? base.levelOf : undefined);
      const deeper = zero?.children.get(key);
      if (zero !== undefined && deeper !== undefined) {
        refine(child, deeper, target, `${at}/${zero.display}/${deeper.display}`, true);
        children.set(key, child);
        continue;
      }
      const same = base.children.get(key);
      const matched = same ?? choose(base, child, bound);
      if (!matched) fail("invalid_instance", `${target}: no child in the inherited contract admits this path`);
      const ref = child.rule?.module.instanceOf ?? docs.get(target)?.instanceOf;
      if (ref !== undefined && referenceName(ref, child.rule === null) !== matched.display) {
        fail("invalid_instance", `${target}: instanceOf must name its owning inherited contract ${matched.display}`);
      }
      if (matched.segment.dynamic && !child.segment.dynamic && ref === undefined) {
        fail("invalid_instance", `${target}: naming a dynamic member requires instanceOf`);
      }
      if (child.segment.dynamic && canonicalName(child.segment) !== canonicalName(matched.segment)) fail("invalid_instance", `${target}: inherited collections cannot be replaced`);
      if (child.rule !== null && child.segment.dynamic) {
        if ((child.rule.module.minMatches ?? matched.rule?.module.minMatches ?? 0) < (matched.rule?.module.minMatches ?? 0)) fail("invalid_instance", `${target}: minMatches cannot weaken the inherited minimum`);
      }
      compose(child, matched, target, bound);
      // Restating a refinement of a level's contract refines that contract's node too.
      if (matched.refines !== undefined) child.refines = matched.refines;
      children.set(key, child);
    }
    local.children = children;
    const zero = zeroContract(local);
    if (zero !== undefined) local.levelOf = zero;
  };
  const isDirectoryNode = (node: TrieNode): boolean => node.children.size > 0 || node.directory === true;
  const join = (at: string, name: string): string => at === "" ? name : `${at}/${name}`;
  /**
   * Directories the rule tree describes in a level, or in a directory that
   * refines one of the contract's, with the name of one of the contract's
   * directories and no structural rule module beneath: nodes of their own, so
   * their directory modules speak for them.
   */
  const described = (holder: TrieNode, base: TrieNode, at: string): void => {
    for (const directory of docs.keys()) {
      if (at === "" ? directory === "" : !directory.startsWith(`${at}/`)) continue;
      const name = (at === "" ? directory : directory.slice(at.length + 1)).split("/")[0]!;
      const segment = parseSegment(name, directory);
      if (segment.dynamic || segment.resolved || segment.recursive !== null) continue;
      const key = trieKey(segment);
      const other = base.children.get(key);
      if (other === undefined || !isDirectoryNode(other) || holder.children.has(key)) continue;
      const node = emptyNode(name, segment);
      node.directory = true;
      holder.children.set(key, node);
    }
  };
  /**
   * A module or directory of a level, refining the contract's node of the
   * same name at depth zero: a file composes with it as a declared
   * instance's does, and a directory holds only what refines the contract's
   * directory, which the walk offers beside it. In the level itself a pattern
   * of the same name is a sibling of the contract's, and equivalent to it.
   * docs/MATCHING.MD "The parent as a level".
   */
  const refine = (own: TrieNode, base: TrieNode, at: string, contractAt: string, top: boolean): void => {
    if (top && (own.segment.dynamic || own.segment.resolved)) {
      const name = commonName(own.segment, base.segment);
      fail("ambiguous_siblings", `${at} and ${contractAt} compete in the directory that holds the contract, and can both match one name${name === null ? "" : `, such as "${name}",`} without a strictly narrower winner, so ownership would be undecidable`, {
        left: own.display, right: base.display, ...(name === null ? {} : { name }),
      });
    }
    // The contract's name is the one that owns the path at depth zero.
    const reference = own.rule?.module.instanceOf ?? own.instanceOf;
    if (top && reference !== undefined) {
      fail("invalid_instance", `${at}: ${contractAt} owns this name at depth zero, so it refines that and is not an instance of ${reference}`);
    }
    own.refines = base;
    refined.set(at, contractAt);
    // A refined child that leads back leads back where it is refined.
    if (base.leadsBack !== undefined) {
      own.leadsBack = base.leadsBack;
      own.wayBack = base.wayBack;
      if (base.levelOf !== undefined) own.levelOf = base.levelOf;
    }
    if (own.rule !== null) {
      if (base.rule === null) fail("invalid_instance", `${at}: ${contractAt}/ is a directory, so a file cannot refine it`);
      if (own.segment.dynamic && (own.rule.module.minMatches ?? 0) < (base.rule.module.minMatches ?? 0)) fail("invalid_instance", `${at}: minMatches cannot weaken the inherited minimum`);
      compose(own, base, at, {});
    }
    if (!isDirectoryNode(own)) return;
    if (!isDirectoryNode(base)) fail("invalid_instance", `${at}/: ${contractAt} is a file, so a directory cannot refine it`);
    own.directory = true;
    described(own, base, at);
    for (const [key, child] of own.children) {
      const inner = base.children.get(key);
      if (inner === undefined) {
        fail("invalid_instance", `${at}/${child.display}${child.rule === null ? "/" : ""}: ${at}/ is ${contractAt}/ at depth zero, which declares no ${child.display}; a directory that refines one of the contract's adds nothing`);
      }
      refine(child, inner, `${at}/${child.display}`, `${contractAt}/${inner.display}`, false);
    }
  };
  /**
   * The directory holding a contract that reaches it, `[name](0..)`: the
   * contract's level of depth zero, whose own modules and directories with
   * the names of the contract's refine them.
   */
  const level = (holder: TrieNode, contract: TrieNode, at: string): void => {
    holder.levelOf = contract;
    const contractAt = join(at, contract.display);
    described(holder, contract, at);
    for (const [key, own] of holder.children) {
      if (own === contract || own.stepOf !== undefined) continue;
      const base = contract.children.get(key);
      if (base !== undefined) refine(own, base, join(at, own.display), join(contractAt, base.display), true);
    }
  };
  const expand = (node: TrieNode, at: string, parent?: TrieNode): void => {
    if (completed.has(node)) return;
    if (active.has(node)) fail("invalid_instance", `${at}: cyclic instanceOf reference`);
    active.add(node);
    if (node.stepOf !== undefined) {
      // A step of a recursive contract. A declared instance composes with the
      // contract as a named instance does, and inherits nothing from a step
      // around it; the steps the rule tree names inside it, and the
      // independent directories there, stay its own.
      // docs/INSTANCES.MD "Declaring an instance at depth".
      const contract = node.stepOf;
      expand(contract, steps.get(at)!.contract);
      const kept = [...node.children].filter(([, child]) => child.stepOf !== undefined || child.through !== undefined || independents.has(child));
      if (node.instanceOf !== undefined) {
        for (const [key] of kept) node.children.delete(key);
        compose(node, contract, at, {});
        // Its steps are counted by the walk, which binds the contract's capture.
        delete node.baseSegment;
        for (const [key, child] of kept) node.children.set(key, child);
        // A child named inside it is this instance's copy of the contract's.
        for (const [, child] of kept) {
          const copy = child.through === undefined ? undefined : node.children.get(trieKey(child.through.segment));
          if (copy !== undefined && copy !== child) child.through = copy;
        }
      }
      for (const [, child] of kept) expand(child, `${at}/${child.display}`, node);
      active.delete(node);
      completed.add(node);
      return;
    }
    if (node.through !== undefined) {
      // One of a contract's child directories that leads back, named at its
      // real path. Declared, it composes with that child as a named instance
      // does; either way it leads back where the child does, and the
      // directories named inside it stay its own. docs/MATCHING.MD "Leading
      // back to the contract".
      const contractAt = steps.get(at)!.contract;
      let contract = root;
      for (const part of contractAt.split("/").filter(Boolean)) contract = [...contract.children.values()].find((child) => child.display === part)!;
      expand(contract, contractAt);
      const claimed = node.through;
      const kept = [...node.children].filter(([, child]) => child.stepOf !== undefined || child.through !== undefined || independents.has(child));
      if (node.instanceOf !== undefined) {
        for (const [key] of kept) node.children.delete(key);
        compose(node, claimed, at, {});
        for (const [key, child] of kept) node.children.set(key, child);
        for (const [, child] of kept) {
          const copy = child.through === undefined ? undefined : node.children.get(trieKey(child.through.segment));
          if (copy !== undefined && copy !== child) child.through = copy;
        }
      }
      if (claimed.leadsBack !== undefined) {
        node.leadsBack = claimed.leadsBack;
        node.wayBack = claimed.wayBack;
        if (claimed.levelOf !== undefined) node.levelOf = claimed.levelOf;
      }
      for (const [, child] of kept) expand(child, `${at}/${child.display}`, node);
      active.delete(node);
      completed.add(node);
      return;
    }
    const ref = node.rule?.module.instanceOf ?? node.instanceOf;
    if (ref !== undefined) {
      // A file named by a back-reference is one file per instance, as a static
      // name is one file; its value is checked against the contract when matched.
      const resolvedFile = node.segment.resolved && node.rule !== null;
      if (node.segment.dynamic || (node.segment.resolved && !resolvedFile)) fail("invalid_instance", `${at}: instanceOf requires a static name, or a file named by back-references`);
      const name = referenceName(ref, node.rule === null);
      const base = parent && [...parent.children.values()].find((candidate) => candidate.display === name);
      if (base?.segment.repeat === true) fail("invalid_instance", `${at}: a file cannot be an instance of the recursive directory ${base.display}; declare the directory at its own path with instanceOf = "${base.display}"`);
      if (!base || !base.segment.dynamic || base.segment.recursive !== null || base === node) fail("invalid_instance", `${at}: instanceOf must name a matching sibling dynamic contract`);
      expand(base, at.split("/").slice(0, -1).concat(base.display).join("/"), parent);
      if (resolvedFile) {
        if (!intersectSegments(node.segment, base.segment)) fail("invalid_instance", `${at}: the name can never match the named contract ${base.display}`);
        const rival = [...parent!.children.values()].find((other) => other !== node && other !== base && other.rule !== null && other.segment.dynamic
          && intersectSegments(node.segment, other.segment)
          && (specificity(other.segment) < specificity(base.segment) || (specificity(other.segment) === specificity(base.segment) && isStrictSubset(other.segment, base.segment))));
        if (rival !== undefined) fail("invalid_instance", `${at}: the named contract ${base.display} would not own this instance wherever ${rival.display} matches it`);
      } else {
        const winner = parent && choose({ ...parent, children: new Map([...parent.children].filter(([, child]) => child !== node)) }, node, {});
        if (winner === undefined) fail("invalid_instance", `${at}: the name does not match the named contract ${base.display}`);
        if (winner !== base) fail("invalid_instance", `${at}: the named contract ${base.display} would not own this instance; ${winner.display} would`);
      }
      compose(node, base, at, {});
    } else {
      for (const child of node.children.values()) expand(child, at ? `${at}/${child.display}` : child.display, node);
      const zero = zeroContract(node);
      if (zero !== undefined) level(node, zero, at);
      // A child that leads back with `{name}(0..)` is a level of its contract too.
      else if (node.leadsBack !== undefined && node.levelOf !== undefined) level(node, node.leadsBack, at);
    }
    active.delete(node);
    completed.add(node);
  };
  expand(root, "");
}

/** The recursive contract that reaches the directory holding it, `[name](0..)`, if this directory holds one. */
function zeroContract(node: TrieNode): TrieNode | undefined {
  return [...node.children.values()].find((child) => child.segment.zero === true);
}

/** Mask comments and strings so migration cannot rewrite prose containing JS. */
export function sourceCode(source: string): string {
  const masked = source.split("");
  const blank = (start: number, end: number): void => {
    for (let i = start; i < end; i++) if (masked[i] !== "\n" && masked[i] !== "\r") masked[i] = " ";
  };
  const quoted = (start: number): number => {
    const quote = source[start];
    let i = start + 1;
    while (i < source.length) {
      if (source[i] === "\\") { i += 2; continue; }
      if (source[i] === quote) return i + 1;
      if (quote === "`" && source.slice(i, i + 2) === "${") { i = expression(i + 2); continue; }
      i++;
    }
    return i;
  };
  const comment = (start: number): number => source[start + 1] === "/"
    ? (source.indexOf("\n", start) === -1 ? source.length : source.indexOf("\n", start))
    : (source.indexOf("*/", start + 2) === -1 ? source.length : source.indexOf("*/", start + 2) + 2);
  const expression = (start: number): number => {
    let depth = 1;
    for (let i = start; i < source.length;) {
      if (["'", '"', "`"].includes(source[i]!)) { i = quoted(i); continue; }
      if (source[i] === "/" && ["/", "*"].includes(source[i + 1]!)) { i = comment(i); continue; }
      if (source[i] === "{") depth++;
      if (source[i] === "}" && --depth === 0) return i + 1;
      i++;
    }
    return source.length;
  };
  for (let i = 0; i < source.length;) {
    if (["'", '"', "`"].includes(source[i]!)) {
      const end = quoted(i); blank(i, end); i = end;
    } else if (source[i] === "/" && ["/", "*"].includes(source[i + 1]!)) {
      const end = comment(i); blank(i, end); i = end;
    } else i++;
  }
  return masked.join("");
}
