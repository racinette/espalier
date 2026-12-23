// Ownership, requiredness, and the deepest recognized node.
// docs/MATCHING.MD "Ownership", "What must exist", "The deepest recognized node".

import { contractDirectories, declaredGroup, declaredGroups, rootGrouping, NODE_DESCRIPTION, type Constraint, type Espalier, type GroupInstance, type Grouping, type StructuralRule, type TrieNode } from "./compile.js";
import { captureNames, isStrictSubset, matchSegment, quoteName, resolveSegment, specificity, type CaptureValue, type Segment } from "./pattern.js";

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
  /**
   * The directory module that would declare it, espalier-relative, when it is
   * not `<path>/ESPALIER.mjs`: beneath a recursive directory, each bracketed
   * name on the way in quotes.
   */
  module?: string;
  /**
   * The statement that module would make, where it is not plain: the parent
   * of a `[name](0..)` contract declares itself with `instanceOf` naming the
   * contract, and a child that leads back with its own segment.
   * docs/INSTANCES.MD "Declaring the parent".
   */
  line?: string;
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
  /**
   * With `instance`: the repository directory that holds the recursive
   * contract, whose names precede the steps. A constraint beneath the contract
   * matches its path before `[name]+` against it. docs/MATCHING.MD
   * "Constraints beneath the contract".
   */
  holder?: string;
  /**
   * With `instance`, where the path went through a child that leads back to
   * the contract: the names the contract's own segment matched. The array
   * capture holds every directory down to the instance, those children
   * included. docs/MATCHING.MD "Leading back to the contract".
   */
  steps?: string[];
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
  /** As on `Ownership`. */
  holder?: string;
  /** As on `Ownership`. */
  steps?: string[];
  /**
   * Inside an instance: the directory is one of the contract's children that
   * leads back, or lies inside one, so what that child requires applies
   * wherever it exists. docs/MATCHING.MD "Leading back to the contract".
   */
  leading?: true;
}

/** An instance's place, as a constraint beneath its contract reads it. */
function placed(instance: NonNullable<Walk["instance"]>): Pick<Ownership, "instance" | "holder" | "steps"> {
  const span = instance.path === instance.holder ? 0 : instance.path.split("/").length - (instance.holder === "" ? 0 : instance.holder.split("/").length);
  return { instance: instance.path, holder: instance.holder, ...(instance.steps.length === span ? {} : { steps: instance.steps }) };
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
  return [...effectiveChildren(node).values()]
    .map((child) => (child.rule === null ? `${child.display}/` : child.display))
    .sort();
}

const effective = new WeakMap<TrieNode, ReadonlyMap<string, TrieNode>>();

/**
 * The node whose children a directory of a recursive contract has beside its
 * own: for a named level, the contract it is a step of; for one of the
 * contract's children named at its real path, that child; for a directory
 * refining one of the contract's at depth zero, the directory it refines; for
 * a level of a contract that reaches it, `[name](0..)` or `{name}(0..)`, that
 * contract.
 */
function offered(node: TrieNode): TrieNode | undefined {
  if (node.pathDirectory === true && node.stepOf !== undefined) return node.stepOf;
  if (node.through !== undefined) return node.through;
  if (node.refines !== undefined && node.rule === null) return node.refines;
  if (node.levelOf !== undefined) return node.levelOf;
  return undefined;
}

/**
 * Every child the walk tries at a node: its own, and where it is a directory
 * of a recursive contract that the rule tree names, the contract's children
 * at that place beside them, its own winning a shared name. The trie stays a
 * tree; this is where one contract is offered at more than one place.
 * docs/INSTANCES.MD "Directories on the way", docs/MATCHING.MD "The parent as
 * a level".
 */
export function effectiveChildren(node: TrieNode): ReadonlyMap<string, TrieNode> {
  const base = offered(node);
  if (base === undefined) return node.children;
  let children = effective.get(node);
  if (children === undefined) {
    children = new Map([...effectiveChildren(base), ...node.children]);
    effective.set(node, children);
  }
  return children;
}

const leading = new WeakMap<TrieNode, boolean>();

/** Whether a directory of a recursive contract leads back to it, or holds one that does. */
export function leadsOn(node: TrieNode): boolean {
  let known = leading.get(node);
  if (known === undefined) {
    known = node.leadsBack !== undefined || [...node.children.values()].some((child) => child.rule === null && leadsOn(child));
    leading.set(node, known);
  }
  return known;
}

const views = new WeakMap<TrieNode, TrieNode>();

/**
 * A node as a prefix answer sees it: a named level, or a directory
 * refining one of a contract's at depth zero, with its effective children. A
 * level keeps its own children, the contract among them, as the rule tree
 * writes it; any other node is itself.
 */
export function effectiveView(node: TrieNode): TrieNode {
  // A child that leads back, named at its real path or refined there, is
  // seen as that child: its children and its own, the way back among them.
  const child = node.through ?? (node.refines !== undefined && node.rule === null && node.leadsBack !== undefined ? node.refines : undefined);
  if (child !== undefined) {
    let view = views.get(node);
    if (view === undefined) {
      view = { ...node, children: new Map([...effectiveView(child).children, ...node.children]) };
      views.set(node, view);
    }
    return view;
  }
  if (node.levelOf !== undefined || offered(node) === undefined) return node;
  let view = views.get(node);
  if (view === undefined) {
    view = { ...node, children: new Map(effectiveChildren(node)) };
    views.set(node, view);
  }
  return view;
}

const levels = new WeakMap<TrieNode, TrieNode>();

/**
 * A level of a contract that reaches it, as an instance of it: the
 * contract's children, each replaced by the level's own that refines it.
 * Null for any other node. docs/MATCHING.MD "The parent as a level".
 */
export function levelView(node: TrieNode): TrieNode | null {
  const contract = node.levelOf;
  if (contract === undefined) return null;
  let view = levels.get(node);
  if (view === undefined) {
    // What refines the contract's here: the level's own, or the child it is.
    const own = (at: TrieNode, key: string): TrieNode | undefined => at.children.get(key)
      ?? (at.through !== undefined ? own(at.through, key) : at.refines !== undefined && at.rule === null ? own(at.refines, key) : undefined);
    view = { ...contract, children: new Map([...contract.children].map(([key, child]) => [key, own(node, key) ?? child])) };
    levels.set(node, view);
  }
  return view;
}

/**
 * Whether a child the walk took at a level is the contract's at depth zero,
 * refined, named at its real path, or as the contract has it.
 */
function atDepthZero(level: TrieNode, child: TrieNode): boolean {
  return child.refines !== undefined || [...level.levelOf!.children.values()].includes(child.through ?? child);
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
 * stay a tree. The children tried are a node's effective ones, so a level of
 * a `[name](0..)` contract offers the contract's beside its own.
 * docs/MATCHING.MD "Recursive directories".
 */
export function selectChild(
  node: TrieNode,
  name: string,
  captures: Record<string, CaptureValue>,
  directory: boolean,
): { node: TrieNode; captures: Record<string, string> } | null {
  const usable = (child: TrieNode): boolean =>
    directory ? child.children.size > 0 || child.directory === true : child.rule !== null;
  // A declared instance or named level is a step too, and continues the
  // contract; beneath a child that leads back, a name none of its own
  // children claims is a step of the contract again.
  const loop = node.segment.repeat === true ? node : node.stepOf ?? node.leadsBack;
  const step = directory && loop !== undefined ? [loop] : [];
  const children = effectiveChildren(node);
  const exact = children.get(name);
  if (exact !== undefined && !exact.segment.dynamic && !exact.segment.resolved && usable(exact)) {
    return { node: exact, captures: exact.baseSegment ? matchSegment(exact.baseSegment, name, captures) ?? {} : {} };
  }
  for (const child of children.values()) {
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
  for (const child of [...children.values(), ...step]) {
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
  /**
   * The directory a recursive contract's last level matched, that contract,
   * and the node the level is: the contract itself, a declared instance or
   * named level, the directory holding a `(0..)` contract, or a child that
   * leads back with `{name}(0..)`.
   */
  instance?: {
    path: string; holder: string; contract: TrieNode; node: TrieNode; captures: Record<string, CaptureValue>;
    /** The names the contract's own segment matched, in order: the array, less the children a way back went through. */
    steps: string[];
    /** How many names the walk had matched at the instance. */
    end: number;
  };
  /** One entry per name matched. */
  trail: TrailEntry[];
  /** Beneath a recursive contract: the walk where it held the contract, and the contract as authored. */
  contract?: { walked: string[]; ends: number[]; at: string };
}

/** One name a walk matched. */
interface TrailEntry {
  /** The node it reached, as the trie holds it. */
  node: TrieNode;
  /** The repository path through this name. */
  real: string;
  /** The authored directory the walk was at after it. */
  authored: string;
  /** A step of a recursive contract. */
  step: boolean;
  /** Inside an instance of a recursive contract: the same directory under the contract, as authored. */
  equivalent?: string;
  /** What the walk had captured after this name. */
  captures: Record<string, CaptureValue>;
}

/**
 * Walks names from `start`, which `prefix` is the repository path of. With
 * `file`, the final name resolves against a file leaf and every earlier one
 * against a directory.
 */
function walk(start: TrieNode, names: string[], initial: Record<string, CaptureValue>, file: boolean, prefix = ""): Walk {
  let walked: string[] = [];
  let ends: number[] = [];
  const captures: Record<string, CaptureValue> = { ...initial };
  const undeclared: UndeclaredDirectory[] = [];
  const trail: TrailEntry[] = [];
  let node = start;
  let instance: Walk["instance"];
  let contract: Walk["contract"];
  let equivalent: string[] = [];
  // Beneath a recursive contract: the first name after the directory holding
  // it, where the array begins, and the names the contract's segment matched.
  let from = 0;
  let stepped: string[] = [];
  const real = (count: number): string => [prefix, ...names.slice(0, count)].filter(Boolean).join("/");
  const done = (complete: boolean): Walk => ({
    node, complete, walked, ends, captures, undeclared, trail,
    ...(instance === undefined ? {} : { instance }),
    ...(contract === undefined ? {} : { contract }),
  });

  for (const [index, name] of names.entries()) {
    const leaf = file && index === names.length - 1;

    // A node is only a candidate if it can play the role this segment needs:
    // the final segment resolves against a file leaf, every earlier one against
    // a directory. This is what lets a dynamic directory and a dynamic leaf
    // share a parent — `clients/[provider]/client.ts` beside `clients/[list].ts`
    // — without either shadowing the other.
    const next = selectChild(node, name, captures, !leaf);
    if (next === null) return done(false);

    const here = real(index + 1);
    const family = next.node.segment.repeat === true ? next.node : next.node.stepOf;
    if (family !== undefined) {
      // Each step appends to the one array the contract captures, whether the
      // rule tree names the step or not. The array holds every directory
      // between the parent and the level, as written, the children a way back
      // went through included. docs/INSTANCES.MD "Declaring an instance at
      // depth", docs/MATCHING.MD "Leading back to the contract".
      const [capture] = captureNames(family.segment) as [string];
      const continuing = instance?.contract === family;
      if (!continuing) {
        contract = { walked: [...walked], ends: [...ends], at: [...walked, family.display].join("/") };
        from = index;
        stepped = [];
      }
      stepped.push(name);
      captures[capture] = names.slice(from, index + 1);
      if (next.node.stepOf !== undefined || !continuing) {
        // A declared instance or named level is where the rule tree names
        // it, and the first step is the contract's own segment.
        walked.push(next.node.display);
        ends.push(index + 1);
      } else if (node === family) {
        ends[ends.length - 1] = index + 1;
      } else {
        // An undeclared step beneath a named one, or beneath a child that
        // leads back, is the contract again.
        walked = [...contract!.walked, family.display];
        ends = [...contract!.ends, index + 1];
      }
      const holder = continuing ? instance!.holder : real(index);
      instance = { path: here, holder, contract: family, node: next.node, captures: { ...captures }, steps: [...stepped], end: index + 1 };
      equivalent = [contract!.at];
      trail.push({ node: next.node, real: here, authored: walked.join("/"), step: true, captures: { ...captures } });
    } else {
      const zero = node.levelOf;
      if (zero !== undefined && atDepthZero(node, next.node)) {
        const [capture] = captureNames(zero.segment) as [string];
        const at = real(index);
        if (node.leadsBack === undefined) {
          // The contract's child in the directory that holds it: the walk is in
          // the contract's level of depth zero, which captures no step.
          // docs/MATCHING.MD "The parent as a level".
          captures[capture] = [];
          contract = { walked: [...walked], ends: [...ends], at: [...walked, zero.display].join("/") };
          from = index;
          stepped = [];
          instance = { path: at, holder: at, contract: zero, node, captures: { ...captures }, steps: [], end: index };
          // A refinement, or a child named at its real path, is where the
          // parent writes it; the contract's own child is the contract's.
          if (next.node.refines === undefined && next.node.through === undefined) {
            walked.push(zero.display);
            ends.push(index);
          }
        } else {
          // A child that leads back with `{name}(0..)` is a level of the
          // contract too, its array every directory down to it.
          // docs/MATCHING.MD "Leading back to the contract".
          captures[capture] = names.slice(from, index);
          instance = { path: at, holder: instance!.holder, contract: zero, node, captures: { ...captures }, steps: [...stepped], end: index };
          if (next.node.refines === undefined && next.node.through === undefined) {
            walked = [...contract!.walked, zero.display];
            ends = [...contract!.ends, index];
          }
        }
        equivalent = [contract!.at];
      }
      walked.push(next.node.display);
      ends.push(index + 1);
      Object.assign(captures, next.captures);
      if (instance !== undefined) equivalent.push((next.node.refines ?? next.node.through ?? next.node).display);
      trail.push({ node: next.node, real: here, authored: walked.join("/"), step: false, captures: { ...captures }, ...(instance === undefined ? {} : { equivalent: equivalent.join("/") }) });
    }
    node = next.node;

    // A child that leads back, abstract, asks each directory it matches to
    // be declared at its real path, a directory named there that declares
    // nothing included. docs/MATCHING.MD "Leading back to the contract".
    const kind = node.through ?? node;
    if (!leaf && kind.abstract === true && kind.segment.dynamic && kind.segment.repeat !== true && node.instanceOf === undefined) {
      undeclared.push(instance === undefined
        ? { path: here, contract: walked.join("/") }
        : { path: here, contract: equivalent.join("/"), module: `${here.split("/").map(quoteName).join("/")}/${NODE_DESCRIPTION}` });
    }
  }
  // An abstract recursive contract asks each instance to be declared. A path
  // the walk passes through needs no declaration; the directory the last step
  // reached is the one its files occupy. The directory holding a `(0..)`
  // contract declares itself by naming the contract, and a child that leads
  // back by its own segment. docs/INSTANCES.MD "Abstract contracts",
  // "Declaring the parent".
  if (instance !== undefined && instance.contract.abstract === true && instance.node.instanceOf === undefined && instance.node.declaredLevel === undefined) {
    const spelled = trail.slice(from, instance.end).map((entry) => entry.node.stepOf !== undefined || entry.node.through !== undefined
      ? entry.node.display
      : quoteName(entry.real.slice(entry.real.lastIndexOf("/") + 1)));
    const level = instance.node.levelOf === instance.contract
      ? instance.node.leadsBack === undefined ? instance.contract : instance.node.through ?? instance.node.refines ?? instance.node
      : undefined;
    undeclared.push({
      path: instance.path,
      contract: contract!.at,
      module: [...contract!.walked, ...spelled, NODE_DESCRIPTION].join("/"),
      ...(level === undefined ? {} : { line: `export const instanceOf = ${JSON.stringify(level.display)};` }),
    });
  }
  return done(true);
}

/** Resolves the single structural owner of a path, or how far recognition got. */
export function resolve(espalier: Espalier, filePath: string): Ownership | Recognition {
  const found = walk(espalier.root, filePath.split("/"), {}, true);
  if (!found.complete || found.node.rule === null) return stopped(found.node, found.walked, found.captures);
  return {
    rule: found.node.rule,
    captures: found.captures,
    ...(found.undeclared.length === 0 ? {} : { undeclared: found.undeclared }),
    ...(found.instance === undefined ? {} : placed(found.instance)),
  };
}

/**
 * The rule-tree nodes a path's names reached, each with the name it matched,
 * or null when a name matched nothing. With `file`, the last name is a file.
 */
export function namesAlong(espalier: Espalier, filePath: string, file: boolean): Array<{ node: TrieNode; name: string }> | null {
  const found = walk(espalier.root, filePath.split("/").filter(Boolean), {}, file);
  if (!found.complete) return null;
  return found.trail.map((entry) => ({ node: entry.node, name: entry.real.slice(entry.real.lastIndexOf("/") + 1) }));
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
  const leading = found.instance !== undefined && found.trail.slice(found.instance.end).some((entry) => leadsOn(entry.node.through ?? entry.node));
  return {
    node: effectiveView(found.node),
    path: found.walked.join("/"),
    captures: found.captures,
    ...(found.undeclared.length === 0 ? {} : { undeclared: found.undeclared }),
    ...(found.instance === undefined ? {} : placed(found.instance)),
    ...(leading ? { leading: true as const } : {}),
  };
}

/**
 * The directory under a recursive contract, as authored, that a repository
 * directory inside one of its instances is, however the walk reached the
 * instance: directly, through a named level, a declared instance, or a way
 * back. Null for a step, a directory outside every instance, or one the
 * espalier does not recognize.
 */
export function contractEquivalent(espalier: Espalier, directoryPath: string): string | null {
  const found = walk(espalier.root, directoryPath.split("/").filter(Boolean), {}, false);
  if (!found.complete) return null;
  return found.trail.at(-1)?.equivalent ?? null;
}

/** Where a repository directory stands beneath a recursive contract. */
export interface RecursiveStep {
  /** The contract's directory as authored, with a trailing slash, e.g. `routes/[segment]+/`. */
  contract: string;
  /**
   * The instance the directory belongs to, with a trailing slash: the step
   * itself, or for one of the contract's own subdirectories the step it is
   * in. Null when that step is a path directory.
   */
  instance: string | null;
  /**
   * The directory module that declares the instance, espalier-relative, when
   * one does; its directory with a trailing slash when only files named in it do.
   */
  declaredBy: string | null;
  /**
   * The directory holding a contract that reaches it, `[name](0..)`, with a
   * trailing slash, when the directory asked about is that level of depth
   * zero or one of the contract's own directories in it. It is an instance
   * when it is occupied, and keeps declarations of its own.
   * docs/MATCHING.MD "The parent as a level".
   */
  parent?: string;
  /**
   * When the directory asked about is one of the contract's children that
   * leads back to it, that child's directory as authored, with a trailing
   * slash, such as `app/[segment](0..)/@[slot]/`. Under `{name}(0..)` the
   * directory is then a level of the contract itself, and `instance` is it
   * when it is occupied; under `{name}+` it is a directory of the level it
   * is in. docs/MATCHING.MD "Leading back to the contract".
   */
  child?: string;
  /**
   * With `child`: the child leads back with `{name}(0..)`, so it is a level
   * of the contract itself, whatever the contract's own repetition.
   */
  level?: true;
}

/**
 * Whether a directory beneath a recursive contract is an instance of it or
 * only a path directory, and what declares it. A step is an instance when it
 * is declared, or when a visible file the contract owns occupies it. Null for
 * a directory no recursive contract reaches. docs/MATCHING.MD "Instances are
 * occupied directories".
 */
export function recursiveStep(espalier: Espalier, directory: string, visible: readonly string[]): RecursiveStep | null {
  const found = walk(espalier.root, directory.split("/").filter(Boolean), {}, false);
  if (!found.complete) return null;
  const occupies = (step: string): boolean => visible.some((candidate) => {
    if (step !== "" && !candidate.startsWith(`${step}/`)) return false;
    const owner = resolve(espalier, candidate);
    return isOwnership(owner) && owner.instance === step;
  });
  const shown = (step: string): string => step === "" ? "" : `${step}/`;
  const zero = found.node.levelOf;
  if (found.instance === undefined && zero !== undefined) {
    // The directory holding a contract that reaches it is its level of depth
    // zero, occupied by its declaration when it has one.
    const declaredBy = found.node.declaredLevel?.module ?? null;
    return { contract: `${[...found.walked, zero.display].join("/")}/`, instance: declaredBy !== null || occupies(directory) ? shown(directory) : null, declaredBy, parent: shown(directory) };
  }
  if (found.instance === undefined || found.contract === undefined) return null;
  const last = found.trail.at(-1);
  const child = found.node.leadsBack !== undefined && last?.equivalent !== undefined ? { child: `${last.equivalent}/` } : {};
  if (found.node.leadsBack !== undefined && found.node.levelOf !== undefined) {
    // A child that leads back with `{name}(0..)` is a level of the contract.
    return { contract: `${found.contract.at}/`, instance: occupies(directory) ? shown(directory) : null, declaredBy: null, ...child, ...("child" in child ? { level: true as const } : {}) };
  }
  const step = found.instance.path;
  if (step === found.instance.holder) {
    const declaredBy = found.instance.node.declaredLevel?.module ?? null;
    return { contract: `${found.contract.at}/`, instance: declaredBy !== null || occupies(step) ? shown(step) : null, declaredBy, parent: shown(step) };
  }
  const authored = found.trail.find((entry) => entry.real === step)?.authored;
  const declaredBy = found.instance.node.instanceOf === undefined || authored === undefined
    ? null
    : espalier.nodes.get(authored)?.implicit === true ? `${authored}/`
    : `${authored}/${espalier.nodes.get(authored)?.source ?? NODE_DESCRIPTION}`;
  const occupied = declaredBy !== null || occupies(step);
  return { contract: `${found.contract.at}/`, instance: occupied ? `${step}/` : null, declaredBy, ...child };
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
 *
 * A level of a contract that reaches it, `[name](0..)`, requires what its own
 * modules require, and when it is an instance, what the contract requires at
 * depth zero, with the level's modules that refine the contract's in place:
 * those demand their files only then. A level declared an instance is one
 * wherever it exists. With `asLevel`, `node` itself is taken to be an
 * instance, as create makes it. docs/MATCHING.MD "The parent as a level".
 */
export function requirements(
  node: TrieNode,
  prefix: string,
  captures: Record<string, CaptureValue>,
  visible: ReadonlySet<string> = new Set(),
  directoryExists: (path: string) => boolean = () => false,
  includeOptionalFiles = false,
  asLevel = false,
): { files: RequiredFile[]; collections: RequiredCollection[]; directories: string[]; groups: RequiredGroup[] } {
  const files: RequiredFile[] = [];
  const groups: RequiredGroup[] = [];
  const directories: string[] = [];
  const collections: RequiredCollection[] = [];
  const paths = [...visible];

  /**
   * `level`: the children are effective ones, as within an instance at depth
   * zero, where a directory refining the contract's has the contract's
   * children too. Elsewhere a node's own children are what it requires.
   */
  /**
   * What a node requires: its own children, and where it is a named level,
   * or within an instance at depth zero, the effective ones. A
   * child that leads back requires its own children and, for one named at
   * its real path, the child's; the contract's at its level only where that
   * level is an instance, which the contract's own branch decides.
   */
  const childrenOf = (parent: TrieNode, level: boolean): ReadonlyMap<string, TrieNode> => {
    if (parent.leadsBack !== undefined || parent.through !== undefined) {
      const base = parent.instanceOf !== undefined && parent.through !== undefined ? undefined
        : parent.through ?? (parent.refines !== undefined && parent.rule === null ? parent.refines : undefined);
      return base === undefined ? parent.children : new Map([...childrenOf(base, false), ...parent.children]);
    }
    return level || (parent.pathDirectory === true && parent.stepOf !== undefined) ? effectiveChildren(parent) : parent.children;
  };
  const descend = (
    parent: TrieNode,
    prefix: string,
    captures: Record<string, CaptureValue>,
    level = false,
  ): void => {
    const children = childrenOf(parent, level);
    for (const [key, child] of children) {
      // A declared instance or named level of a recursive contract, and
      // one of its children named at its real path, are reached through the
      // contract, below.
      if (child.stepOf !== undefined || child.through !== undefined) continue;
      // A level's module or directory refining one of the contract's demands
      // what it declares only where the level is an instance, below, as
      // everything at a level is. docs/MATCHING.MD "The parent as a level".
      if (parent.levelOf !== undefined && child.refines !== undefined && parent.levelOf.children.has(key)) continue;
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
      // The directory holding a `(0..)` contract, declared an instance of it,
      // exists unless optional, and then holds the contract's files.
      // docs/INSTANCES.MD "Declaring the parent".
      if (child.declaredLevel !== undefined) {
        const present = directoryExists(at) || paths.some((candidate) => candidate.startsWith(`${at}/`));
        if (child.declaredLevel.optional && !present) continue;
        if (!child.declaredLevel.optional) directories.push(at);
      }
      if (child.children.size === 0) continue;
      if (child.segment.repeat === true) {
        // A recursive contract's instances are the directories its own files
        // occupy, at any depth, and the ones the rule tree declares, which
        // their declarations occupy; a directory it only passes through
        // requires nothing. docs/MATCHING.MD "Instances are occupied
        // directories", docs/INSTANCES.MD "Declaring an instance at depth".
        const [capture] = captureNames(child.segment) as [string];
        const declaredAt = new Set<string>();
        // A child that leads back, named at its real path, is on the way to
        // the steps the rule tree names; declared, it is an instance of that
        // child. docs/MATCHING.MD "Leading back to the contract".
        const declaredChildren = new Set<string>();
        const declaredSteps = (holder: TrieNode, at: string, steps: string[], bound: Record<string, CaptureValue>): void => {
          for (const step of holder.children.values()) {
            if (step.stepOf !== child && step.through === undefined) continue;
            const here = at === "" ? step.name : `${at}/${step.name}`;
            const named = [...steps, step.name];
            const present = directoryExists(here) || paths.some((candidate) => candidate.startsWith(`${here}/`));
            const own = step.through === undefined || step.baseSegment === undefined ? {} : matchSegment(step.baseSegment, step.name, bound) ?? {};
            if (step.instanceOf !== undefined) {
              (step.through === undefined ? declaredAt : declaredChildren).add(here);
              if (!step.optional) directories.push(here);
              if (!step.optional || present) descend(step, here, { ...bound, ...own, [capture]: step.through === undefined ? named : steps });
            }
            declaredSteps(step, here, named, { ...bound, ...own });
          }
        };
        declaredSteps(parent, prefix, [], captures);
        const root = prefix === "" ? "" : `${prefix}/`;
        const occupied = new Map<string, { level: TrieNode; captures: Record<string, CaptureValue> }>();
        // The directory holding the contract, declared an instance of it, is
        // occupied by its declaration. docs/INSTANCES.MD "Declaring the parent".
        if (parent.declaredLevel !== undefined && parent.levelOf === child) occupied.set(prefix, { level: parent, captures: { ...captures, [capture]: [] } });
        // Children that lead back exist where any governed file lies beneath
        // them, as a dynamic directory does, whether or not the level they
        // are in is occupied.
        const reached = new Map<string, { node: TrieNode; captures: Record<string, CaptureValue> }>();
        for (const candidate of paths) {
          if (!candidate.startsWith(root)) continue;
          const found = walk(parent, candidate.slice(root.length).split("/"), captures, true, prefix);
          for (const entry of found.trail) {
            if (entry.step || entry.equivalent === undefined || !leadsOn(entry.node.through ?? entry.node)) continue;
            if (!declaredChildren.has(entry.real) && !reached.has(entry.real)) reached.set(entry.real, { node: entry.node, captures: entry.captures });
          }
          if (!found.complete || found.node.rule === null || found.instance?.contract !== child) continue;
          if (declaredAt.has(found.instance.path)) continue;
          if (!occupied.has(found.instance.path)) occupied.set(found.instance.path, { level: found.instance.node, captures: found.instance.captures });
        }
        for (const [at, { level, captures: bound }] of occupied) {
          // The directory holding the contract, or a child that leads back
          // with `{name}(0..)`, at depth zero, with its own refinements in place.
          if (level.levelOf === child) descend(levelView(level)!, at, bound, true);
          else descend(child, at, bound);
        }
        for (const [at, { node: reachedNode, captures: bound }] of reached) descend(reachedNode, at, bound);
        continue;
      }
      if (!child.segment.dynamic) {
        const bound = child.baseSegment ? matchSegment(child.baseSegment, here, captures) ?? {} : {};
        descend(child, at, { ...captures, ...bound }, level);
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
        descend(child, prefix === "" ? name : `${prefix}/${name}`, { ...captures, ...bound }, level);
      }
    }
  };

  descend(node, prefix, captures);
  const view = asLevel ? levelView(node) : null;
  if (view !== null) {
    // The parent's array is empty; a child that leads back adds its own name.
    const [capture] = captureNames(node.levelOf!.segment) as [string];
    const outer = captures[capture];
    const array = node.leadsBack === undefined ? [] : [...(Array.isArray(outer) ? outer : []), prefix.slice(prefix.lastIndexOf("/") + 1)];
    descend(view, prefix, { ...captures, [capture]: array }, true);
  }
  // A level's own module and the contract's level of depth zero may both
  // require one file: it is required once, by the nearest declaration.
  const once = <T>(entries: T[], key: (entry: T) => string): T[] => {
    const seen = new Set<string>();
    return entries.filter((entry) => {
      const id = key(entry);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  };
  return {
    files: once(files, (file) => file.path),
    collections: once(collections, (collection) => JSON.stringify([collection.path, collection.declared])),
    directories: once(directories, (directory) => directory),
    groups: once(groups, (group) => JSON.stringify([group.path, group.instance.modulePath, group.grouping.name])),
  };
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
 *
 * A constraint beneath a recursive contract, `[name]+/…/[...path]/`, reaches
 * one instance's own files: a file the walk owned through that contract,
 * given as `owner`. Its path before `[name]+` matches the directory holding
 * the contract, `[name]+` captures the instance's steps, and the rest matches
 * within the instance. docs/MATCHING.MD "Constraints beneath the contract".
 */
export function constraintCaptures(
  constraint: Constraint,
  filePath: string,
  owner?: Pick<Ownership, "instance" | "holder" | "steps">,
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
  const repeated = pattern.findIndex((segment) => segment.repeat === true);
  if (repeated === -1) return aroundRecursive(pattern, directories, {});

  const instance = beneathContract(constraint, owner);
  if (instance === null || (instance.path !== "" && !filePath.startsWith(`${instance.path}/`))) return null;
  return aroundRecursive(pattern.slice(repeated + 1), directories.slice(instance.depth), instance.captures);
}

/**
 * The instance a file's owner places it in, as a constraint beneath its
 * recursive contract sees it: the instance's path, how many names it has, and
 * what the constraint's path down to `[name]+` captures there. Null when the
 * file was not owned through a recursive contract standing where the
 * constraint's `[name]+` does.
 */
export function beneathContract(
  constraint: Constraint,
  owner: Pick<Ownership, "instance" | "holder" | "steps"> | undefined,
): { path: string; depth: number; captures: Record<string, CaptureValue> } | null {
  if (owner?.instance === undefined || owner.holder === undefined) return null;
  const pattern = constraint.directory;
  const repeated = pattern.findIndex((segment) => segment.repeat === true);
  const holder = owner.holder === "" ? [] : owner.holder.split("/");
  if (repeated === -1 || holder.length !== repeated) return null;
  const captures: Record<string, CaptureValue> = {};
  for (const [index, segment] of pattern.slice(0, repeated).entries()) {
    const bound = matchSegment(segment, holder[index]!, captures);
    if (bound === null) return null;
    Object.assign(captures, bound);
  }
  const names = owner.instance === "" ? [] : owner.instance.split("/");
  const steps = names.slice(holder.length);
  const step = pattern[repeated]!;
  // Under `[name](0..)` the directory holding the contract is an instance with
  // no steps. A child a way back went through is in the array and is no step.
  if ((steps.length === 0 && step.zero !== true) || (owner.steps ?? steps).some((name) => matchSegment(step, name, captures) === null)) return null;
  captures[captureNames(step)[0]!] = steps;
  return { path: owner.instance, depth: names.length, captures };
}

/**
 * Directory names against a pattern holding one `[...name]`: the segments
 * before it from the front, the ones after it from the end, and the array
 * between. Segments are matched in path order, and each is handed what the
 * ones before it captured: a `{name}` resolves against the text its `[name]`
 * already bound. Compilation guarantees the placeholder comes first, and
 * excludes the recursive one, so nothing here refers forward.
 */
function aroundRecursive(
  pattern: readonly Segment[],
  directories: readonly string[],
  initial: Record<string, CaptureValue>,
): Record<string, CaptureValue> | null {
  const at = pattern.findIndex((segment) => segment.recursive !== null);
  const before = pattern.slice(0, at);
  const after = pattern.slice(at + 1);

  if (directories.length < before.length + after.length) return null;

  const captures: Record<string, CaptureValue> = { ...initial };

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
  const width = Math.max(segments[repeated]!.zero === true ? 0 : 1, parts.length - segments.length + 1);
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
  return directoryFreeze(espalier, directory, atLevel(owner, directory));
}

/**
 * Whether a file directly in the directory holding a contract that reaches
 * it is the contract's, at depth zero, rather than the directory's own.
 */
function atLevel(owner: Ownership | Recognition, directory: string): boolean {
  return isOwnership(owner) && owner.instance === directory && owner.holder === directory;
}

/** The module a directory's statement comes from. */
const directoryModule = (at: string): string => at === "" ? NODE_DESCRIPTION : `${at}/${NODE_DESCRIPTION}`;

/**
 * The directory modules that speak for files beneath a repository directory,
 * most specific first, in levels: within a level the first statement decides,
 * as a directory's own statement comes before its contract's. Each carries
 * the collection its seal makes.
 *
 * Outside a recursive contract a level is one directory, and its contract
 * equivalents. Beneath one, a statement about one real directory comes before
 * the contract's statement about all of them, each its own level: a declared
 * instance's own directories, then the declared instances and named levels
 * on the way, deepest first; then the contract's directories,
 * its own module last, whose seal is one collection for everything it
 * reaches; then the directories above the contract. docs/LOCKS.MD "Beneath a
 * recursive directory".
 *
 * At depth zero of a `[name](0..)` contract the directories the parent
 * refines come first, then the contract's, then its module and the parent.
 * With `level`, the directory is the parent and the files asked about are
 * the contract's there, refined or not, so the contract's module speaks
 * before the parent's, declared an instance or not; the parent's own files
 * never hear it.
 */
function speakerLevels(espalier: Espalier, directoryPath: string, level = false): { at: string; key: string }[][] {
  const parts = directoryPath.split("/").filter(Boolean);
  const found = walk(espalier.root, parts, {}, false);
  const levels: { at: string; key: string }[][] = [];
  let authored = found.walked;
  let ends = found.ends;
  // From the first name inside the contract, a step or a directory of it.
  const first = found.trail.findIndex((entry) => entry.step || entry.equivalent !== undefined);
  if (first !== -1 && found.contract !== undefined) {
    // Statements about real directories, deepest first: the steps the rule
    // tree names, the contract's children named at their real paths, the
    // directories inside a declared instance, and at depth zero the parent's
    // refining directories. Then the contract's directories, deepest first,
    // then its module, then the parent and above. A child that leads back is
    // one of the contract's directories, and a level reached through it is
    // the contract again. docs/LOCKS.MD "Beneath a recursive directory".
    const inside = found.trail.slice(first).reverse();
    for (const entry of inside) {
      if (entry.step ? entry.node.stepOf !== undefined : entry.authored !== entry.equivalent) levels.push([{ at: entry.authored, key: `directory ${entry.real}` }]);
    }
    for (const entry of inside) if (!entry.step) levels.push([{ at: entry.equivalent!, key: `directory ${entry.real}` }]);
    levels.push([{ at: found.contract.at, key: `contract ${found.contract.at}` }]);
    authored = found.contract.walked;
    ends = found.contract.ends;
  } else if (level && found.complete && found.node.levelOf !== undefined) {
    // The contract's files in the directory holding it hear the contract's
    // module first, and the parent's own files do not.
    const at = [...found.walked, found.node.levelOf.display].join("/");
    levels.push([{ at, key: `contract ${at}` }]);
  }
  for (let depth = authored.length; depth >= 0; depth -= 1) {
    const key = `directory ${parts.slice(0, depth === 0 ? 0 : ends[depth - 1]).join("/")}`;
    levels.push(contractDirectories(espalier.nodes, authored.slice(0, depth).join("/")).map((at) => ({ at, key })));
  }
  return levels;
}

/**
 * Whether files beneath a repository directory are frozen by a directory
 * module, and which: the first statement in the order of `speakerLevels`.
 */
export function directoryFreeze(espalier: Espalier, directoryPath: string, atLevel = false): Freeze {
  for (const level of speakerLevels(espalier, directoryPath, atLevel)) {
    for (const { at } of level) {
      const frozen = espalier.nodes.get(at)?.frozenExport;
      if (frozen !== undefined) return { frozen, by: directoryModule(at) };
    }
  }
  return { frozen: false, by: null };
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
 * first, in the order of `speakerLevels`; one saying `sealed = false` takes
 * the subtree out of every seal above it, and a seal below it counts again.
 */
export function directorySeals(espalier: Espalier, directoryPath: string, atLevel = false): Seal[] {
  const seals: Seal[] = [];
  levels: for (const level of speakerLevels(espalier, directoryPath, atLevel)) {
    for (const { at, key } of level) {
      const sealed = espalier.nodes.get(at)?.sealed;
      if (sealed === undefined) continue;
      if (!sealed) break levels;
      seals.unshift({ key, by: directoryModule(at) });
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
  const seals = directorySeals(espalier, directory, atLevel(owner, directory));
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
