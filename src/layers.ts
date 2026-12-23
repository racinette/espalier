// What an overlay may add where a layer beneath it locks, and which of a
// base's contracts each added name follows. docs/CONFIG.MD "Building on a
// locked base".

import { holdsContract, NODE_DESCRIPTION, LEGACY_NODE_DESCRIPTION, type Lock, type NodeDoc, type RuleModule, type TrieNode } from "./compile.js";
import { fail } from "./errors.js";
import { effectiveChildren, leadsOn, selectChild } from "./match.js";
import {
  intersectSegments,
  isStrictSubset,
  parseSegment,
  parseStructuralLeaf,
  quoteMask,
  segmentName,
  specificity,
  trieKey,
  type CaptureValue,
  type Segment,
} from "./pattern.js";

export interface Overlay {
  /** The effective tree of every layer beneath, instances filled in. */
  base: TrieNode;
  /** Every module path of the layers beneath. */
  entries: readonly string[];
  /** The merged directory modules of the layers beneath. */
  baseDocs: ReadonlyMap<string, NodeDoc>;
  /** The same with this layer's merged in; an implicit instance is written into it. */
  docs: Map<string, NodeDoc>;
  /** The module paths this layer has and none beneath does. */
  added: readonly string[];
  /** What each added rule module exports. */
  exportsOf: ReadonlyMap<string, RuleModule>;
  /** The lock a layer beneath puts on a directory, if any does. */
  lock: (at: string) => (Lock & { layer: string }) | null;
}

/** One directory on the way to an added module, as the base's tree has it. */
interface Way {
  at: string;
  /**
   * `own`: a directory the base has there, or one its contract declares by
   * that name. `member`: a name one of its patterns admits. `step`: a further
   * step of a recursive contract. `child`: a child of one that leads back.
   * `none`: a name nothing in the base admits.
   */
  kind: "own" | "member" | "step" | "child" | "none";
  /** What the base would match the name with; null for `none`. */
  node: TrieNode | null;
  /** With `none`: it lies in an instance, whose contract refuses what it does not declare. */
  inside: boolean;
  /**
   * One of a recursive contract's own directories, or in one, in the
   * directory that holds the contract: refined by name, with no form for
   * declaring a member.
   */
  zero: boolean;
}

interface Place {
  way: Way[];
  /** The directory itself; null when nothing in the base admits it. */
  node: TrieNode | null;
  /** Whether it lies in an instance of a contract, declared or not. */
  inside: boolean;
  /** As on the last `Way`. */
  zero: boolean;
  captures: Record<string, CaptureValue>;
}

const join = (at: string, name: string): string => at === "" ? name : `${at}/${name}`;
const parentOf = (at: string): string => at.includes("/") ? at.slice(0, at.lastIndexOf("/")) : "";
const isDirectoryNode = (node: TrieNode): boolean => node.children.size > 0 || node.directory === true;
const isStatic = (segment: Segment): boolean => !segment.dynamic && !segment.resolved && segment.recursive === null;
/** Whether the contract's child, and not the directory's own, answers in a level of depth zero. */
const fromLevel = (node: TrieNode, child: TrieNode): boolean =>
  node.levelOf !== undefined && ![...node.children.values()].includes(child) && [...node.levelOf.children.values()].includes(child);

/** Follows an authored directory through the base's tree, by its own names first and then as the walk matches them. */
function locate(base: TrieNode, directory: string, module: string): Place {
  let node: TrieNode | null = base;
  let inside = false;
  // Beneath a recursive contract, where a child may lead back to it.
  let recursive = false;
  let zero = false;
  const captures: Record<string, CaptureValue> = {};
  const way: Way[] = [];
  let at = "";
  for (const part of directory.split("/").filter(Boolean)) {
    at = join(at, part);
    if (node === null) break;
    const holder: TrieNode = node;
    const segment = parseSegment(part, module);
    const exact = effectiveChildren(holder).get(trieKey(segment));
    const found = exact !== undefined && isDirectoryNode(exact) ? { node: exact, captures: {} }
      : isStatic(segment) ? selectChild(holder, segmentName(segment), captures, true) : null;
    if (found === null) {
      // Where a name would be a further step, a refused one is a name the
      // contract does not admit, and would own its subtree.
      const steps = holder.segment.repeat === true || holder.stepOf !== undefined || holder.leadsBack !== undefined;
      way.push({ at, kind: "none", node: null, inside: inside && !steps, zero });
      node = null;
      break;
    }
    const next: TrieNode = found.node;
    Object.assign(captures, found.captures);
    const offered = fromLevel(holder, next);
    recursive ||= offered;
    let kind: Way["kind"] = "own";
    if (next.stepOf !== undefined || (next.segment.repeat === true && next !== exact)) kind = "step";
    else if (next.through !== undefined || (next !== exact && next.segment.dynamic && recursive && leadsOn(next))) kind = "child";
    else if (next !== exact && next.segment.dynamic) kind = "member";
    if (kind === "step") recursive = true;
    zero = kind !== "step" && kind !== "child" && (zero || offered);
    if (kind !== "own" || offered || next.instanceOf !== undefined) inside = true;
    way.push({ at, kind, node: next, inside, zero });
    node = next;
  }
  return { way, node, inside, zero, captures };
}

/** The pattern of the base that would own a file, or null when none does. */
function owningPattern(place: Place, leaf: Segment): TrieNode | null {
  if (!leaf.resolved) {
    const found = selectChild(place.node!, segmentName(leaf), place.captures, false);
    return found?.node ?? null;
  }
  // A name with a back-reference is one file per instance: the narrowest
  // pattern it can match. Materialization refuses one a rival could take.
  return [...effectiveChildren(place.node!).values()]
    .filter((child) => child.rule !== null && child.segment.dynamic && intersectSegments(leaf, child.segment))
    .sort((a, b) => specificity(a.segment) - specificity(b.segment)
      || (isStrictSubset(a.segment, b.segment) ? -1 : isStrictSubset(b.segment, a.segment) ? 1 : 0))[0] ?? null;
}

/**
 * Decides every module a layer adds in a directory one beneath it locks: it
 * belongs to a contract of the base, or it is refused. A name a contract
 * covers is made an instance of it, as if its module said so: a directory in
 * `docs`, a file in the returned map of module path to contract. What is
 * wrong with an instance itself, declared or implicit, is left to the passes
 * that compose instances. docs/INSTANCES.MD
 * "Under a base's lock".
 */
export function adoptOverlay({ base, entries, baseDocs, docs, added, exportsOf, lock }: Overlay): Map<string, string> {
  const files = new Map<string, string>();
  const constraint = (module: string): boolean => quoteMask(module).includes("[...");
  // The directories the base declares, and those its constraints alone name:
  // a constraint selects in a directory without declaring it.
  const held = new Set<string>([""]);
  const selected = new Set<string>();
  for (const entry of entries) {
    for (let at = parentOf(entry); at !== ""; at = parentOf(at)) (constraint(entry) ? selected : held).add(at);
  }

  const refuse = (module: string, reason: string): never => {
    const by = lock(parentOf(module))!;
    return fail(
      "locked_base_directory",
      `${module}: ${reason}, and ${by.by} in ${by.layer} locks this directory. Under a base's lock an overlay adds guidance and checks to the base's modules and declares instances of its contracts; a new path, pattern or constraint belongs in the base, or in a layer of your own on a base that is not locked`,
      { lockedBy: by.by, layer: by.layer },
    );
  };
  const adopt = (at: string, contract: string): void => {
    const doc = docs.get(at);
    docs.set(at, doc === undefined
      ? { description: null, body: "", fold: false, optional: false, instanceOf: contract, implicit: true }
      : { ...doc, instanceOf: contract });
  };

  const deferred: string[] = [];
  modules: for (const module of [...added].sort()) {
    const directory = parentOf(module);
    if (lock(directory) === null) continue;
    if (constraint(module)) {
      deferred.push(module);
      continue;
    }
    const name = module.slice(directory === "" ? 0 : directory.length + 1);
    const describes = name === NODE_DESCRIPTION || name === LEGACY_NODE_DESCRIPTION;
    // A directory an implicit instance already stands in merged with it.
    if (describes && baseDocs.has(directory)) continue;
    const place = locate(base, directory, module);

    if (describes && held.has(directory)) {
      // The directory is the base's; its module only describes it, or
      // declares what a recursive contract already owns.
      const reference = docs.get(directory)!.instanceOf;
      if (reference !== undefined && place.node?.stepOf === undefined && !holdsContract(base, directory, reference)) {
        fail("layer_weakens_base", `${module}: \`instanceOf\` would make ${directory === "" ? "the project root" : `${directory}/`}, a directory of the base's own, an instance; remove it, and describe the directory as it is`);
      }
      continue;
    }

    for (const { at, kind, node, inside, zero } of place.way) {
      if (held.has(at)) continue;
      const declared = docs.get(at)?.instanceOf !== undefined;
      if (kind === "none") {
        // What it names is wrong, or its instance refuses it: both are said
        // where instances are composed.
        if (declared || inside) continue modules;
        if (describes && at === directory && selected.has(at)) continue modules;
        refuse(module, `nothing in the base admits ${at}/`);
      }
      if (kind !== "member" || declared) continue;
      if (zero) refuse(module, `${node!.display}/ of the recursive contract beside it owns ${at}/, and a member of that cannot be declared in the directory holding the contract`);
      adopt(at, `../${node!.display}`);
    }
    if (describes) continue;

    // A rule beneath a recursive contract makes the deepest step on its path
    // an instance; the steps above it are named levels.
    const last = place.way.findLast((entry) => entry.kind === "step" || entry.kind === "child");
    if (last !== undefined && last.node!.instanceOf === undefined && docs.get(last.at)?.instanceOf === undefined) {
      const node = last.node!;
      if (last.kind === "child") {
        const child = node.through ?? node;
        fail("invalid_instance", `${module}: ${last.at}/ is a directory of ${child.display}/, which leads back to its contract, and holds a rule module; declare it with instanceOf = "${child.display}" in ${last.at}/${NODE_DESCRIPTION}`);
      }
      if (baseDocs.has(last.at)) {
        refuse(module, `the base describes ${last.at}/ as a named level of its contract, which holds no rule of its own`);
      }
      adopt(last.at, (node.stepOf ?? node).display);
    }

    const reference = exportsOf.get(module)?.instanceOf;
    if (reference !== undefined || place.node === null) continue;
    const leaf = parseStructuralLeaf(name.slice(0, -".mjs".length), module);
    // The contract's own rule, restated in an instance or refined at depth zero.
    if (effectiveChildren(place.node).get(trieKey(leaf))?.rule && (!leaf.dynamic || place.inside)) continue;
    const owner = leaf.dynamic ? null : owningPattern(place, leaf);
    if (owner !== null && owner.segment.dynamic && (place.zero || fromLevel(place.node, owner))) {
      refuse(module, `${owner.display} of the recursive contract beside it owns this file, and a member of that cannot be declared in the directory holding the contract`);
    }
    if (owner?.segment.dynamic === true) files.set(module, `${owner.display}.mjs`);
    else if (!place.inside) refuse(module, leaf.dynamic ? "it is a new pattern" : "no contract of the base admits this name");
  }

  // A constraint is a rule for whatever it reaches, so it is refused unless
  // that is one declared member.
  for (const module of deferred) {
    const parts = module.split("/");
    const reach = parts.slice(0, parts.findIndex((part) => quoteMask(part).includes("[...")));
    const member = reach.some((_, index) => {
      const at = reach.slice(0, index + 1).join("/");
      const reference = docs.get(at)?.instanceOf;
      return reference !== undefined && !holdsContract(base, at, reference);
    });
    if (!member) refuse(module, "it is a new constraint");
  }
  return files;
}
