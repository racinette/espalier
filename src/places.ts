// Where the shape a base gives a project is open: the patterns of the layers
// beneath the project, which take whatever name a person gives. The rules map
// lists them. docs/APPROVAL.MD "The rules map".
//
// Only what a layer beneath the project wrote is read, and never a member, so
// nothing a project may do on its own changes the answer.

import type { Espalier } from "./compile.js";
import { directoryOf, isWildcard } from "./approval.js";
import { quoteMask } from "./pattern.js";

export interface Places {
  /** Each open pattern by rule-tree path: a directory, or a rule module with its `.mjs`. */
  all: ReadonlySet<string>;
  /**
   * A directory whose places are all, by name, those of another directory
   * too, and that other: `tests/unit` for `src`. Only the topmost.
   */
  mirrors: ReadonlyMap<string, string>;
}

const leafOf = (at: string): string => at.slice(at.lastIndexOf("/") + 1);
const join = (at: string, name: string): string => at === "" ? name : `${at}/${name}`;
const isConstraint = (module: string): boolean => quoteMask(module).includes("[...");

/** A file pattern's name before its extension: `[component]` of `[component].test.mjs.mjs`. */
export function placeStem(leaf: string): string {
  let depth = 0;
  const mask = quoteMask(leaf);
  for (let at = 0; at < mask.length; at += 1) {
    if ("[{".includes(mask[at]!)) depth += 1;
    else if ("]}".includes(mask[at]!)) depth -= 1;
    else if (mask[at] === "." && depth === 0) return leaf.slice(0, at);
  }
  return leaf;
}

/**
 * A path with each member on it read as its contract:
 * `features/billing/ui/[component].tsx.mjs` is
 * `features/[feature]/ui/[component].tsx.mjs`, a rule restated for one member.
 */
function contractPath({ nodes, steps }: Pick<Espalier, "nodes" | "steps">, at: string): string {
  let written = "";
  let read = "";
  for (const part of at.split("/")) {
    written = join(written, part);
    const step = steps.get(written);
    const member = nodes.get(written)?.instanceOf;
    if (step !== undefined) read = step.child ?? step.contract;
    // The directory holding a `[name](0..)` contract names it without `../`, and is no member of a pattern beside it.
    else if (member?.startsWith("../") === true) read = join(read, leafOf(member));
    else read = join(read, part);
  }
  return read;
}

/** The places of the layers beneath the project. */
export function openPlaces(espalier: Espalier): Places {
  const modules = new Set(espalier.layers.slice(0, -1).flatMap((layer) => [...layer.modules]).filter((at) => !isConstraint(at)));
  const directories = new Set<string>();
  for (const module of modules) {
    for (let at = directoryOf(module); at !== ""; at = directoryOf(at)) directories.add(at);
  }
  const all = new Set<string>();
  for (const at of [...directories, ...modules].sort()) {
    if (!isWildcard(leafOf(at))) continue;
    // A declared group is a member, at a name that holds placeholders.
    if (modules.has(at) && espalier.modules.get(at)?.contract !== undefined) continue;
    const contract = contractPath(espalier, at);
    if (contract !== at && (directories.has(contract) || modules.has(contract))) continue;
    all.add(at);
  }
  return { all, mirrors: mirrorsOf(all) };
}

/** Two directories repeat each other only with this many places in common; one alone, `[name].ts`, is a coincidence. */
const COMMON = 2;

function mirrorsOf(all: ReadonlySet<string>): Map<string, string> {
  /** By directory, its places relative to it, without file extensions. */
  const beneath = new Map<string, Set<string>>();
  for (const place of all) {
    const leaf = leafOf(place);
    const named = join(directoryOf(place), place.endsWith(".mjs") ? placeStem(leaf) : `${leaf}/`);
    for (let at = directoryOf(place); at !== ""; at = directoryOf(at)) {
      beneath.set(at, (beneath.get(at) ?? new Set()).add(named.slice(at.length + 1)));
    }
  }
  const apart = (a: string, b: string): boolean => a !== b && !a.startsWith(`${b}/`) && !b.startsWith(`${a}/`);
  /** The directory with more of them is the one mirrored and, between equals, the first by name. */
  const mirrored = (at: string, other: string): boolean => {
    const own = beneath.get(at)!;
    const theirs = beneath.get(other)!;
    return own.size >= COMMON && apart(at, other) && (own.size < theirs.size || (own.size === theirs.size && other < at)) && [...own].every((place) => theirs.has(place));
  };
  const names = [...beneath.keys()].sort();
  const found = names.filter((at) => names.some((other) => mirrored(at, other)));
  const topmost = found.filter((at) => !found.some((other) => at.startsWith(`${other}/`)));
  const listed = (at: string): boolean => !topmost.some((other) => at === other || at.startsWith(`${other}/`));
  const mirrors = new Map<string, string>();
  for (const at of topmost) {
    const other = names.find((name) => mirrored(at, name) && listed(name));
    if (other !== undefined) mirrors.set(at, other);
  }
  return mirrors;
}
