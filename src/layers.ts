// What an espalier says of a module added to it: whether the rules there
// still hold for everything with it, or it is a rule of its own, or it takes
// something away from a rule. docs/LOCKS.MD "What locked means" and
// "With `extends`".

import { LEGACY_NODE_DESCRIPTION, NODE_DESCRIPTION, type NodeDoc, type StepDirectory, type TrieNode } from "./compile.js";
import { fail } from "./errors.js";
import { effectiveChildren, selectChild } from "./match.js";
import { directoryModule, type Setting } from "./protection.js";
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

/** The espalier a module is added to: the layers beneath an overlay, or a revision. */
export interface Existing {
  /** Its effective tree, instances filled in. */
  root: TrieNode;
  /** Its directory modules, the instances its names imply among them. */
  nodes: ReadonlyMap<string, NodeDoc>;
  /** Every module path it has. */
  entries: readonly string[];
  /** The directories of its recursive contracts that it names, each with its contract. */
  steps?: ReadonlyMap<string, StepDirectory>;
}

/** The espalier with the module in it. */
export interface Added {
  docs: ReadonlyMap<string, NodeDoc>;
  /** What each rule module exports as `instanceOf`. */
  exported: ReadonlyMap<string, unknown>;
}

/**
 * `free`: every rule there holds as before. `new`: a rule of its own, where
 * there was none. `against`: an exception to a rule there, or a pattern that
 * takes names from one.
 */
export type Addition = { kind: "free" } | { kind: "new"; reason: string } | {
  kind: "against";
  reason: string;
  /** The module of the rule it takes names from: a directory's `ESPALIER.mjs`, whether or not it has one. */
  rule: string;
};

/** One directory on the way to an added module, as the existing tree has it. */
interface Way {
  at: string;
  /** Whether the directory is its own, admitted by a pattern or a contract's step, or admitted by nothing. */
  kind: "own" | "member" | "none";
  /** The directory above it. */
  holder: TrieNode;
  /** The directory above it, and the pattern that admits it, as the tree writes them. */
  above: string;
  pattern: string | null;
}

interface Place {
  way: Way[];
  /** The directory itself; null when nothing admits it. */
  node: TrieNode | null;
  /** Whether it lies in an instance of a contract, declared or not. */
  inside: boolean;
  captures: Record<string, CaptureValue>;
}

const join = (at: string, name: string): string => at === "" ? name : `${at}/${name}`;
const parentOf = (at: string): string => at.includes("/") ? at.slice(0, at.lastIndexOf("/")) : "";
const isDirectoryNode = (node: TrieNode): boolean => node.children.size > 0 || node.directory === true;
const isStatic = (segment: Segment): boolean => !segment.dynamic && !segment.resolved && segment.recursive === null;
const isConstraint = (module: string): boolean => quoteMask(module).includes("[...");
/** Whether the contract's child, and not the directory's own, answers in a level of depth zero. */
const fromLevel = (node: TrieNode, child: TrieNode): boolean =>
  node.levelOf !== undefined && ![...node.children.values()].includes(child) && [...node.levelOf.children.values()].includes(child);

/** Follows an authored directory through the tree, by its own names first and then as the walk matches them. */
function locate(root: TrieNode, directory: string, module: string, steps?: ReadonlyMap<string, StepDirectory>): Place {
  let node: TrieNode = root;
  let above = "";
  const written = new Map<TrieNode, string>();
  let inside = false;
  const captures: Record<string, CaptureValue> = {};
  const way: Way[] = [];
  let at = "";
  for (const part of directory.split("/").filter(Boolean)) {
    at = join(at, part);
    const segment = parseSegment(part, module);
    const exact = effectiveChildren(node).get(trieKey(segment));
    const found = exact !== undefined && isDirectoryNode(exact) ? { node: exact, captures: {} }
      : isStatic(segment) ? selectChild(node, segmentName(segment), captures, true) : null;
    if (found === null) {
      way.push({ at, kind: "none", holder: node, above, pattern: null });
      return { way, node: null, inside, captures };
    }
    const next: TrieNode = found.node;
    Object.assign(captures, found.captures);
    const member = next.stepOf !== undefined || next.through !== undefined || (next !== exact && next.segment.dynamic);
    inside ||= member || fromLevel(node, next) || next.instanceOf !== undefined;
    const pattern = steps?.get(at)?.contract ?? written.get(next.through ?? next) ?? join(above, (next.through ?? next).display);
    way.push({ at, kind: member ? "member" : "own", holder: node, above, pattern: member ? pattern : null });
    if (next !== exact) written.set(next, pattern);
    above = next === exact ? join(above, part) : pattern;
    node = next;
  }
  return { way, node, inside, captures };
}

/** The rule that owns a file's name in a directory, or null when none does. */
function owningRule(node: TrieNode, captures: Record<string, CaptureValue>, leaf: Segment): TrieNode | null {
  if (!leaf.resolved) return selectChild(node, segmentName(leaf), captures, false)?.node ?? null;
  // A name with a back-reference is one file per instance: the narrowest
  // pattern it can match. Materialization refuses one a rival could take.
  return [...effectiveChildren(node).values()]
    .filter((child) => child.rule !== null && child.segment.dynamic && intersectSegments(leaf, child.segment))
    .sort((a, b) => specificity(a.segment) - specificity(b.segment)
      || (isStrictSubset(a.segment, b.segment) ? -1 : isStrictSubset(b.segment, a.segment) ? 1 : 0))[0] ?? null;
}

/** A new pattern in a directory: against the ones there it shares a name with, or new. */
function newPattern(holder: TrieNode, above: string, segment: Segment, directory: boolean): Addition {
  const loop = holder.segment.repeat === true ? holder : holder.stepOf ?? holder.leadsBack;
  const other = [...effectiveChildren(holder).values(), ...(directory && loop !== undefined ? [loop] : [])]
    .find((child) => (directory ? isDirectoryNode(child) : child.rule !== null) && child.segment.dynamic && intersectSegments(segment, child.segment));
  return other === undefined ? { kind: "new", reason: "it is a new pattern" }
    : { kind: "against", reason: `it is a pattern that shares names with ${other.display}${directory ? "/" : ""}`, rule: other.rule?.modulePath ?? directoryModule(join(above, other.display)) };
}

/** Reads what one espalier says of the modules added to it. */
export function classifier({ root, nodes, entries, steps }: Existing, { docs, exported }: Added): (module: string) => Addition {
  // The directories it declares, and those its constraints alone name: a
  // constraint selects in a directory without declaring it.
  const held = new Set<string>([""]);
  const selected = new Set<string>();
  for (const entry of entries) {
    for (let at = parentOf(entry); at !== ""; at = parentOf(at)) (isConstraint(entry) ? selected : held).add(at);
  }
  const free: Addition = { kind: "free" };
  const exception = (at: string, rule: string): Addition => ({ kind: "against", reason: `it makes ${at} an exception to the pattern that admits it`, rule });

  return (module) => {
    if (isConstraint(module)) return { kind: "new", reason: "it is a new constraint" };
    const directory = parentOf(module);
    const name = module.slice(directory === "" ? 0 : directory.length + 1);
    const describes = name === NODE_DESCRIPTION || name === LEGACY_NODE_DESCRIPTION;
    const place = locate(root, directory, module, steps);
    for (const { at, kind, holder, above, pattern } of place.way) {
      const excepted = docs.get(at)?.exception === true;
      if (held.has(at)) {
        // Its own exception, or a member the added module would take out.
        const followed = nodes.get(at)?.instanceOf;
        if (excepted && followed !== undefined) return exception(`${at}/`, directoryModule(pattern ?? join(above, followed.replace(/^\.\.\//, ""))));
        continue;
      }
      if (kind === "member" && excepted) return exception(`${at}/`, directoryModule(pattern!));
      if (kind !== "none") continue;
      if (describes && at === directory && selected.has(at)) return free;
      const segment = parseSegment(at.slice(at.lastIndexOf("/") + 1), module);
      return segment.dynamic ? newPattern(holder, above, segment, true) : { kind: "new", reason: `no contract admits ${at}/` };
    }
    if (describes || place.node === null) return free;

    const reference = exported.get(module);
    const declares = typeof reference === "string";
    const leaf = parseStructuralLeaf(name.slice(0, -".mjs".length), module, { singleLists: declares });
    // A group of a rule there, or the contract's own rule, restated.
    if (leaf.dynamic && declares) return free;
    const exact = effectiveChildren(place.node).get(trieKey(leaf));
    if (exact !== undefined && exact.rule !== null) {
      return reference === null && exact.rule.module.instanceOf !== undefined ? exception(directory === "" ? exact.display : `${directory}/${exact.display}`, exact.rule.inherited!.at(-1)!.modulePath) : free;
    }
    if (leaf.dynamic) return newPattern(place.node, directory, leaf, false);
    const owner = owningRule(place.node, place.captures, leaf);
    if (owner === null) return { kind: "new", reason: "no contract admits this name" };
    return reference === null && owner.segment.dynamic ? exception(module.slice(0, -".mjs".length), owner.rule!.modulePath) : free;
  };
}

export interface Overlay extends Added {
  base: Existing;
  /** The module paths this layer has and none beneath does. */
  added: readonly string[];
  /** What a layer beneath sets in a directory, or for a rule in it, when it is not open. */
  setting: (at: string, file?: string) => (Setting & { layer: string }) | null;
  /** Takes each refusal, so all are found; without it the first one fails. */
  refuse?: (refusal: Refusal) => void;
}

/** A module an overlay may not have, and why. */
export interface Refusal {
  module: string;
  code: string;
  message: string;
  /** The base's lock that refuses it, and the layer that has it; without one, a base's rule does. */
  lock?: { by: string; layer: string };
}

/**
 * Refuses what an overlay may not add to the layers beneath it: anywhere, an
 * exception to one of their rules or a pattern that shares names with one,
 * and where they lock, any rule of its own. A base cannot give approval, so
 * what would need it does not compile. docs/LOCKS.MD "With `extends`".
 */
export function checkOverlay({ base, added, docs, exported, setting, refuse }: Overlay): void {
  const classify = classifier(base, { docs, exported });
  const excepted = [...exported].filter(([module, reference]) => reference === null && !added.includes(module)).map(([module]) => module);
  const described = [...docs].filter(([at, doc]) => doc.exception === true && base.nodes.has(at)).map(([at, doc]) => join(at, doc.source ?? NODE_DESCRIPTION));
  for (const module of [...new Set([...added, ...excepted, ...described])].sort()) {
    const addition = classify(module);
    if (addition.kind === "free") continue;
    const directory = parentOf(module);
    const by = setting(directory, module.slice(0, -".mjs".length));
    if (by !== null) {
      const message = `${module}: ${addition.reason}, and ${by.by} in ${by.layer} locks this directory. Under a base's lock an overlay adds guidance and checks to the base's modules and declares members of its patterns; a new path, pattern or constraint belongs in the base, or in a layer of your own on a base that is not locked`;
      if (refuse === undefined) fail("locked_base_directory", message, { lockedBy: by.by, layer: by.layer });
      refuse({ module, code: "locked_base_directory", message, lock: { by: by.by!, layer: by.layer } });
      continue;
    }
    if (addition.kind === "against") {
      const message = `${module}: ${addition.reason} in a base layer, and a base's rule is never replaced; remove it, or change the base`;
      if (refuse === undefined) fail("layer_weakens_base", message);
      refuse({ module, code: "layer_weakens_base", message });
    }
  }
}
