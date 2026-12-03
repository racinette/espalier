// Ownership, requiredness, and the deepest recognized node.
// docs/MATCHING.MD "Ownership", "What must exist", "The deepest recognized node".

import { contractDirectories, declaredGroup, declaredGroups, directoryFrozen, rootGrouping, NODE_DESCRIPTION, type Constraint, type Espalier, type GroupInstance, type Grouping, type StructuralRule, type TrieNode } from "./compile.js";
import { captureNames, isStrictSubset, matchSegment, resolveSegment, specificity, type CaptureValue, type Segment } from "./pattern.js";

// Defined beside the parser, because what a capture can hold is a fact about
// segments rather than about matching. Re-exported here: every reader of an
// issue reaches for it through this module.
export type { CaptureValue } from "./pattern.js";

/** A concrete directory an abstract dynamic directory matched without a declaration. */
export interface UndeclaredDirectory {
  /** Concrete repository path, e.g. `app/blog`. */
  path: string;
  /** The authored contract it matched, e.g. `app/[route]`. */
  contract: string;
}

export interface Ownership {
  rule: StructuralRule;
  captures: Record<string, CaptureValue>;
  /** Directories on the way down that an abstract contract matched anonymously. */
  undeclared?: UndeclaredDirectory[];
  /**
   * The repository directory a recursive contract's last step matched, which
   * the file occupies, when the walk went through a `[name]+`. A file in one of
   * the contract's own subdirectories belongs to the directory that
   * subdirectory is in. docs/MATCHING.MD "Instances are occupied directories".
   */
  instance?: string;
}

export interface DirectoryOwnership {
  node: TrieNode;
  /** Authored directory path, e.g. `clients/[provider]`; empty at the root. */
  path: string;
  captures: Record<string, CaptureValue>;
  /** Directories on the way down, this one included, that an abstract contract matched anonymously. */
  undeclared?: UndeclaredDirectory[];
  /** As on `Ownership`: the directory a recursive contract's last step matched on the way, this one included. */
  instance?: string;
}

/** How far the espalier recognized a path before it stopped. */
export interface Recognition {
  /** Authored form, e.g. `clients/[provider]`. Null when the walk reached only the root. */
  recognized: string | null;
  captures: Record<string, CaptureValue>;
  declared: string[];
}

/** What is declared at a node: every child, directories with a trailing `/`, sorted. */
function declared(node: TrieNode): string[] {
  return [...node.children.values()]
    .map((child) => (child.rule === null ? `${child.display}/` : child.display))
    .sort();
}

/**
 * How far recognition got, for a walk that did not finish. Shared with
 * `explain`, so a prefix nothing declares is answered in the same terms as a
 * path nothing declares. docs/cli/explain/README.MD "A prefix the espalier
 * does not recognize".
 */
export function stopped(
  node: TrieNode,
  at: string[],
  captures: Record<string, CaptureValue>,
): Recognition {
  // Reaching only the root recognizes nothing, and there is nothing to report
  // beyond the violation itself.
  if (at.length === 0) return { recognized: null, captures: {}, declared: [] };
  return { recognized: at.join("/"), captures, declared: declared(node) };
}

/**
 * One winner for ownership, directory queries, and requiredness. Beneath a
 * recursive contract, `[name]+`, one more step of the contract competes for a
 * directory as a dynamic sibling of the contract's own children: the node
 * itself, which is the loop only this function follows. The trie's children
 * stay a tree. docs/MATCHING.MD "Recursive directories".
 */
function selectChild(
  node: TrieNode,
  name: string,
  captures: Record<string, CaptureValue>,
  directory: boolean,
): { node: TrieNode; captures: Record<string, string> } | null {
  const usable = (child: TrieNode): boolean =>
    directory ? child.children.size > 0 || child.directory === true : child.rule !== null;
  const step = directory && node.segment.repeat === true ? [node] : [];
  const exact = node.children.get(name);
  if (exact !== undefined && !exact.segment.dynamic && !exact.segment.resolved && usable(exact)) {
    return { node: exact, captures: exact.baseSegment ? matchSegment(exact.baseSegment, name, captures) ?? {} : {} };
  }
  for (const child of node.children.values()) {
    if (child.segment.resolved && usable(child) && resolveSegment(child.segment, captures) === name) {
      if (child.baseSegment === undefined) return { node: child, captures: {} };
      // An instance named by back-references names nothing where its value is
      // not a member of its contract. docs/INSTANCES.MD.
      const found = matchSegment(child.baseSegment, name, captures);
      if (found !== null) return { node: child, captures: found };
    }
  }
  // A pattern holding a back-reference outranks one without; within a rank,
  // compilation proved overlapping siblings ordered by containment.
  let winner: { node: TrieNode; captures: Record<string, string> } | null = null;
  for (const child of [...node.children.values(), ...step]) {
    if (!child.segment.dynamic || !usable(child)) continue;
    const found = matchSegment(child.segment, name, captures);
    if (found === null) continue;
    const rank = specificity(child.segment) - (winner === null ? 4 : specificity(winner.node.segment));
    if (rank < 0 || (rank === 0 && isStrictSubset(child.segment, winner!.node.segment))) {
      winner = { node: child, captures: found };
    }
  }
  return winner;
}

/** Where a walk through the trie got to. */
interface Walk {
  /** The node the last matched name reached, or the start. */
  node: TrieNode;
  /** Every name matched. */
  complete: boolean;
  /**
   * The authored segments passed through, one per authored segment: the steps
   * of a recursive contract after its first are the same segment again.
   */
  walked: string[];
  /** For each of `walked`, how many names the walk had matched when it ended. */
  ends: number[];
  captures: Record<string, CaptureValue>;
  undeclared: UndeclaredDirectory[];
  /** The directory a recursive contract's last step matched, and that contract. */
  instance?: { path: string; contract: TrieNode; captures: Record<string, CaptureValue> };
}

/**
 * Walks names from `start`, which `prefix` is the repository path of. With
 * `file`, the final name resolves against a file leaf and every earlier one
 * against a directory.
 */
function walk(start: TrieNode, names: string[], initial: Record<string, CaptureValue>, file: boolean, prefix = ""): Walk {
  const walked: string[] = [];
  const ends: number[] = [];
  const captures: Record<string, CaptureValue> = { ...initial };
  const undeclared: UndeclaredDirectory[] = [];
  let node = start;
  let instance: Walk["instance"];

  for (const [index, name] of names.entries()) {
    const leaf = file && index === names.length - 1;

    // A node is only a candidate if it can play the role this segment needs:
    // the final segment resolves against a file leaf, every earlier one against
    // a directory. This is what lets a dynamic directory and a dynamic leaf
    // share a parent — `clients/[provider]/client.ts` beside `clients/[list].ts`
    // — without either shadowing the other.
    const next = selectChild(node, name, captures, !leaf);
    if (next === null) return { node, complete: false, walked, ends, captures, undeclared, ...(instance === undefined ? {} : { instance }) };

    const here = [prefix, ...names.slice(0, index + 1)].filter(Boolean).join("/");
    if (next.node.segment.repeat === true) {
      // Each step appends to the one array the contract captures.
      const [capture] = captureNames(next.node.segment) as [string];
      const earlier = next.node === node ? captures[capture] : undefined;
      captures[capture] = [...(Array.isArray(earlier) ? earlier : []), next.captures[capture]!];
      if (next.node !== node) {
        walked.push(next.node.display);
        ends.push(index + 1);
      } else ends[ends.length - 1] = index + 1;
      instance = { path: here, contract: next.node, captures: { ...captures } };
    } else {
      walked.push(next.node.display);
      ends.push(index + 1);
      Object.assign(captures, next.captures);
    }
    node = next.node;

    if (!leaf && node.abstract === true && node.segment.dynamic) {
      undeclared.push({ path: here, contract: walked.join("/") });
    }
  }
  return { node, complete: true, walked, ends, captures, undeclared, ...(instance === undefined ? {} : { instance }) };
}

/** Resolves the single structural owner of a path, or how far recognition got. */
export function resolve(espalier: Espalier, filePath: string): Ownership | Recognition {
  const found = walk(espalier.root, filePath.split("/"), {}, true);
  if (!found.complete || found.node.rule === null) return stopped(found.node, found.walked, found.captures);
  return {
    rule: found.node.rule,
    captures: found.captures,
    ...(found.undeclared.length === 0 ? {} : { undeclared: found.undeclared }),
    ...(found.instance === undefined ? {} : { instance: found.instance.path }),
  };
}

export function isOwnership(result: Ownership | Recognition): result is Ownership {
  return "rule" in result;
}

/** Resolves one concrete directory to the structural node that declares its contents. */
export function resolveDirectory(
  espalier: Espalier,
  directoryPath: string,
): DirectoryOwnership | Recognition {
  if (directoryPath === "") return { node: espalier.root, path: "", captures: {} };

  const found = walk(espalier.root, directoryPath.split("/"), {}, false);
  if (!found.complete) return stopped(found.node, found.walked, found.captures);
  return {
    node: found.node,
    path: found.walked.join("/"),
    captures: found.captures,
    ...(found.undeclared.length === 0 ? {} : { undeclared: found.undeclared }),
    ...(found.instance === undefined ? {} : { instance: found.instance.path }),
  };
}

export function isDirectoryOwnership(
  result: DirectoryOwnership | Recognition,
): result is DirectoryOwnership {
  return "node" in result;
}

export interface RequiredFile {
  path: string;
  rule: StructuralRule;
  captures: Record<string, CaptureValue>;
}

export interface RequiredCollection {
  /** Concrete containing directory; empty at the repository root. */
  path: string;
  /** Declaration with concrete directory instances and an authored leaf pattern. */
  declared: string;
  rule: StructuralRule;
  captures: Record<string, CaptureValue>;
}

/** A declared group that must have members in one concrete directory. docs/INSTANCES.MD "Declaring a group". */
export interface RequiredGroup {
  /** Concrete containing directory; empty at the repository root. */
  path: string;
  /** The rule that declares the grouping, which may be inherited. */
  rule: StructuralRule;
  grouping: Grouping;
  instance: GroupInstance;
}

/**
 * Required named files and collections under a concrete directory.
 * Visible files instantiate dynamic directories using the ownership winner.
 * Without a visible set (as in create), only static/resolved directories descend.
 */
export function requirements(
  node: TrieNode,
  prefix: string,
  captures: Record<string, CaptureValue>,
  visible: ReadonlySet<string> = new Set(),
  directoryExists: (path: string) => boolean = () => false,
  includeOptionalFiles = false,
): { files: RequiredFile[]; collections: RequiredCollection[]; directories: string[]; groups: RequiredGroup[] } {
  const files: RequiredFile[] = [];
  const groups: RequiredGroup[] = [];
  const directories: string[] = [];
  const collections: RequiredCollection[] = [];
  const paths = [...visible];

  const descend = (
    parent: TrieNode,
    prefix: string,
    captures: Record<string, CaptureValue>,
  ): void => {
    for (const child of parent.children.values()) {
      // A static name as the repository holds it; a pattern as authored.
      const here = child.segment.resolved ? resolveSegment(child.segment, captures) : child.name;
      if (here === null) continue;
      // An instance named by back-references names nothing where its value is
      // not a member of its contract, so it requires nothing there either.
      if (child.segment.resolved && child.baseSegment !== undefined && matchSegment(child.baseSegment, here, captures) === null) continue;
      const at = prefix === "" ? here : `${prefix}/${here}`;

      if (child.rule !== null && child.segment.dynamic) {
        // A group the contract and the instance both declare is required once,
        // when either requires it, and named by the nearest declaration.
        const seen = new Map<Grouping, Set<string>>();
        for (const rule of [...(child.rule.inherited ?? []), child.rule].reverse()) {
          for (const grouping of rule.module.groups) {
            const named = seen.get(rootGrouping(grouping)) ?? new Set<string>();
            seen.set(rootGrouping(grouping), named);
            for (const instance of declaredGroups(grouping, prefix)) {
              const key = JSON.stringify(grouping.by.map((name) => instance.captures[name]));
              if (instance.module.optional || named.has(key)) continue;
              named.add(key);
              groups.push({ path: prefix, rule, grouping, instance });
            }
          }
        }
      }
      if (child.rule !== null && (!child.rule.module.optional || includeOptionalFiles)) {
        if (child.segment.dynamic) {
          if (!child.rule.module.optional) collections.push({ path: prefix, declared: at, rule: child.rule, captures: { ...captures } });
        } else {
          files.push({ path: at, rule: child.rule, captures: { ...captures, ...(child.baseSegment ? matchSegment(child.baseSegment, here, captures) ?? {} : {}) } });
        }
      }

      if (child.instanceOf !== undefined) {
        const present = directoryExists(at) || paths.some((candidate) => candidate.startsWith(`${at}/`));
        if (child.optional && !present) continue;
        if (!child.optional) directories.push(at);
      }
      if (child.children.size === 0) continue;
      if (child.segment.repeat === true) {
        // A recursive contract's instances are the directories its own files
        // occupy, at any depth; a directory it only passes through requires
        // nothing. docs/MATCHING.MD "Instances are occupied directories".
        const root = prefix === "" ? "" : `${prefix}/`;
        const occupied = new Map<string, Record<string, CaptureValue>>();
        for (const candidate of paths) {
          if (!candidate.startsWith(root)) continue;
          const found = walk(parent, candidate.slice(root.length).split("/"), captures, true, prefix);
          if (!found.complete || found.node.rule === null || found.instance?.contract !== child) continue;
          if (!occupied.has(found.instance.path)) occupied.set(found.instance.path, found.instance.captures);
        }
        for (const [at, bound] of occupied) descend(child, at, bound);
        continue;
      }
      if (!child.segment.dynamic) {
        const bound = child.baseSegment ? matchSegment(child.baseSegment, here, captures) ?? {} : {};
        descend(child, at, { ...captures, ...bound });
        continue;
      }

      // Any governed file beneath the winning instance instantiates it.
      const instances = new Map<string, Record<string, string>>();
      const root = prefix === "" ? "" : `${prefix}/`;
      for (const candidate of paths) {
        if (!candidate.startsWith(root)) continue;
        const rest = candidate.slice(root.length);
        const cut = rest.indexOf("/");
        if (cut === -1) continue;
        const name = rest.slice(0, cut);
        if (instances.has(name)) continue;
        const winner = selectChild(parent, name, captures, true);
        if (winner?.node === child) instances.set(name, winner.captures);
      }
      for (const [name, bound] of instances) {
        descend(child, prefix === "" ? name : `${prefix}/${name}`, { ...captures, ...bound });
      }
    }
  };

  descend(node, prefix, captures);
  return { files, collections, directories, groups };
}

/** Required named leaves for creation, without inventing dynamic instances. */
export function requiredDescendants(
  node: TrieNode,
  prefix: string,
  captures: Record<string, CaptureValue>,
): RequiredFile[] {
  return requirements(node, prefix, captures).files.sort((left, right) => left.path.localeCompare(right.path));
}

/**
 * Static leaves required regardless of what the repository contains. An
 * optional leaf is absent here for the same reason it is absent from
 * `requirements`: nothing promises it exists, so `ignore` covering it is a
 * configuration choice rather than a contradiction.
 */
export function unconditionallyRequired(espalier: Espalier): string[] {
  return requirements(espalier.root, "", {}).files.map((entry) => entry.path);
}

/**
 * Whether a constraint applies to a path, and what its directory portion
 * captures. The leaf is a rule name, not a placeholder, so the filename is
 * never captured. Either execution mode may require a target extension.
 */
export function constraintCaptures(
  constraint: Constraint,
  filePath: string,
): Record<string, CaptureValue> | null {
  const segments = filePath.split("/");
  const filename = segments[segments.length - 1]!;
  if (constraint.extension !== null) {
    const suffix = `.${constraint.extension}`;
    if (!filename.endsWith(suffix)) return null;
    const stem = filename.slice(0, -suffix.length);
    if (stem === "" || stem.includes(".")) return null;
  }

  const directories = segments.slice(0, -1);
  const pattern = constraint.directory;
  const at = pattern.findIndex((segment) => segment.recursive !== null);
  const before = pattern.slice(0, at);
  const after = pattern.slice(at + 1);

  if (directories.length < before.length + after.length) return null;

  // Segments are matched in path order, and each is handed what the ones
  // before it captured: a `{name}` resolves against the text its `[name]`
  // already bound. Compilation guarantees the placeholder comes first, and
  // excludes the recursive one, so nothing here refers forward.
  const captures: Record<string, CaptureValue> = {};

  for (const [index, segment] of before.entries()) {
    const bound = matchSegment(segment, directories[index]!, captures);
    if (bound === null) return null;
    Object.assign(captures, bound);
  }

  const tail = directories.length - after.length;
  for (const [index, segment] of after.entries()) {
    const bound = matchSegment(segment, directories[tail + index]!, captures);
    if (bound === null) return null;
    Object.assign(captures, bound);
  }

  captures[pattern[at]!.recursive!] = directories.slice(before.length, tail);
  return captures;
}

/**
 * The names of a path each authored segment of a rule matched, in order: one
 * each, except a recursive `[name]+`, which matched the names the others
 * leave. A path holds at most one, so this is the division the walk made.
 */
function spans(segments: readonly Segment[], parts: readonly string[]): string[][] {
  const repeated = segments.findIndex((segment) => segment.repeat === true);
  if (repeated === -1) return segments.map((_, index) => parts.slice(index, index + 1));
  const width = Math.max(1, parts.length - segments.length + 1);
  return segments.map((_, index) => index < repeated
    ? parts.slice(index, index + 1)
    : index === repeated ? parts.slice(index, index + width) : parts.slice(index + width - 1, index + width));
}

/** Every inherited check keeps its authored pattern and capture namespace. */
export function structuralChecks(rule: StructuralRule, target: string, bindings: Record<string, CaptureValue>): Ownership[] {
  return [...(rule.inherited ?? []), rule].map((source) => {
    const captures: Record<string, CaptureValue> = { ...bindings };
    const segments = source.segments ?? [];
    // Each segment is matched against what the walk matched it with, not
    // against the name at its own position.
    for (const [index, names] of spans(segments, target.split("/")).entries()) {
      const segment = segments[index]!;
      if (segment.repeat === true) {
        captures[captureNames(segment)[0]!] = names;
        continue;
      }
      Object.assign(captures, matchSegment(segment, names[0] ?? "", captures) ?? {});
    }
    // Base callbacks receive only captures declared by their own source path.
    const names = new Set((source.segments ?? []).flatMap(captureNames));
    const own = source === rule ? captures : Object.fromEntries(Object.entries(captures).filter(([name]) => names.has(name)));
    return { rule: source, captures: own };
  });
}

/** Whether a file keeps its content, and the module whose `frozen` export decided it. */
export interface Freeze {
  frozen: boolean;
  by: string | null;
}

/**
 * Whether an owned file is frozen. The most specific statement wins: a rule
 * before the contract it declares an instance of, and a rule's declared
 * groups, which hold some of its files, before the rule itself; then the
 * nearest directory module above it. Declared groups that share a file agree
 * on `frozen`, as compilation checks. docs/LOCKS.MD "Frozen files".
 */
export function fileFrozen(espalier: Espalier, filePath: string, owner: Ownership): Freeze {
  const cut = filePath.lastIndexOf("/");
  const directory = cut === -1 ? "" : filePath.slice(0, cut);
  for (const { rule, captures } of structuralChecks(owner.rule, filePath, owner.captures).reverse()) {
    for (const grouping of rule.module.groups) {
      const declared = declaredGroup(grouping, captures, directory);
      if (declared?.module.frozenExport !== undefined) return { frozen: declared.module.frozenExport, by: declared.modulePath };
    }
    if (rule.module.frozenExport !== undefined) return { frozen: rule.module.frozenExport, by: rule.modulePath };
  }
  const found = resolveDirectory(espalier, directory);
  if (!isDirectoryOwnership(found)) return { frozen: false, by: null };
  const decided = directoryFrozen(espalier.nodes, found.path);
  return { frozen: decided.locked, by: decided.by };
}

/** One sealed collection a file belongs to. docs/LOCKS.MD "Sealed collections". */
export interface Seal {
  /** Which collection: its module, and for a directory or grouping, which one. */
  key: string;
  /** The module whose `sealed` export sealed it; a grouping as `module groups.name`. */
  by: string;
  /** For a grouping, the file's group: only a group joining or leaving changes it. */
  group?: string;
}

/**
 * The sealed directories a directory lies in, itself included, outermost
 * first. At each level the directory's own statement comes before its
 * contract's, as for `frozen`; one saying `sealed = false` takes the subtree
 * out of every seal above it, and a seal below it counts again.
 */
export function directorySeals(espalier: Espalier, directoryPath: string): Seal[] {
  const parts = directoryPath.split("/").filter(Boolean);
  const found = walk(espalier.root, parts, {}, false);
  const authored = found.walked;
  const seals: Seal[] = [];
  levels: for (let depth = authored.length; depth >= 0; depth -= 1) {
    for (const at of contractDirectories(espalier.nodes, authored.slice(0, depth).join("/"))) {
      const sealed = espalier.nodes.get(at)?.sealed;
      if (sealed === undefined) continue;
      if (!sealed) break levels;
      // A recursive contract's steps are one authored segment, so the real
      // directory is where the walk's authored segment ended.
      seals.unshift({ key: `directory ${parts.slice(0, depth === 0 ? 0 : found.ends[depth - 1]).join("/")}`, by: at === "" ? NODE_DESCRIPTION : `${at}/${NODE_DESCRIPTION}` });
      break;
    }
  }
  return seals;
}

/**
 * Every sealed collection a path belongs to. A sealed directory holds every
 * file beneath it, owned or not; a sealed rule the files it owns, a contract
 * its instances' too; a sealed grouping its groups; a sealed declared group
 * its files. Seals are never inherited: each is the collection's own.
 */
export function fileSeals(espalier: Espalier, filePath: string, owner: Ownership | Recognition): Seal[] {
  const cut = filePath.lastIndexOf("/");
  const directory = cut === -1 ? "" : filePath.slice(0, cut);
  const seals = directorySeals(espalier, directory);
  if (!isOwnership(owner)) return seals;
  for (const { rule, captures } of structuralChecks(owner.rule, filePath, owner.captures)) {
    if (rule.module.sealed === true) seals.push({ key: `rule ${rule.modulePath}`, by: rule.modulePath });
    for (const grouping of rule.module.groups) {
      if (grouping.sealed) {
        seals.push({
          key: `grouping ${rule.modulePath} ${grouping.name}`,
          by: `${rule.modulePath} groups.${grouping.name}`,
          group: JSON.stringify([directory, ...grouping.by.map((name) => captures[name] ?? null)]),
        });
      }
      const declared = declaredGroup(grouping, captures, directory);
      if (declared?.module.sealed === true) seals.push({ key: `group ${declared.modulePath}`, by: declared.modulePath });
    }
  }
  return seals;
}
