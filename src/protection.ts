// Which `protection` applies to a module, a directory or a file: one order of
// statements for all of them, and one answer read from it.
// docs/LOCKS.MD "Which setting applies".

import path from "node:path";
import { isRecursiveReference, NODE_DESCRIPTION, RECURSIVE_NAME, type Espalier, type NodeDoc, type StepDirectory } from "./compile.js";
import { quoteMask } from "./pattern.js";

/** What an espalier module's `protection` export says is finished: nothing, the rules, or the rules and their files. */
export type Protection = "open" | "locked" | "frozen";

export const PROTECTIONS: readonly Protection[] = ["open", "locked", "frozen"];

/** Whether one value is stricter than another. */
export const stricter = (left: Protection, right: Protection): boolean => PROTECTIONS.indexOf(left) > PROTECTIONS.indexOf(right);

/** A setting in force, and the module whose export decided it; null for the open default. */
export interface Setting {
  protection: Protection;
  by: string | null;
}

/** What one layer of an espalier states, by module path. */
export interface Statements {
  protection: ReadonlyMap<string, Protection>;
  /** Patterns an old revision sealed: a freeze here that admits no new file either. `src/upgrade.ts`. */
  sealed?: Set<string>;
}

/**
 * The setting that applies where `speakers`, module paths from the most
 * specific to the least, may state one: the first statement. Layers do not
 * merge: each answers by its own statements, and the strictest answer holds,
 * the lowest layer's first, so nothing an overlay says loosens its bases.
 */
export function settle(layers: readonly Statements[], speakers: readonly string[]): Setting {
  let found: Setting = { protection: "open", by: null };
  for (const layer of layers) {
    const by = speakers.find((module) => layer.protection.has(module));
    if (by === undefined) continue;
    const protection = layer.protection.get(by)!;
    if (found.by === null || stricter(protection, found.protection)) found = { protection, by };
  }
  return found;
}

/** A module that may speak for a file, and the thing its `"frozen"` fixes there. */
export interface Speaker {
  module: string;
  /** Whether that thing had files already, so that a new one changes it. */
  occupied: () => boolean;
}

/**
 * The module whose freeze refuses a new file, or null when it may be added.
 * A `"frozen"` statement refuses it when what it freezes already has files,
 * and passes to the next statement when it has none. docs/LOCKS.MD
 * "Frozen files".
 */
export function refusesFile(layers: readonly Statements[], speakers: readonly Speaker[]): string | null {
  for (const layer of layers) {
    for (const { module, occupied } of speakers) {
      const protection = layer.protection.get(module);
      if (protection === undefined || (protection === "frozen" && !occupied() && layer.sealed?.has(module) !== true)) continue;
      if (protection === "frozen") return module;
      break;
    }
  }
  return null;
}

/** What the order of statements is read from. */
export interface Shape {
  nodes: ReadonlyMap<string, NodeDoc>;
  steps: ReadonlyMap<string, StepDirectory>;
  /** Each path that refines one of a `(0..)` contract's at depth zero, with that one's. */
  refined: ReadonlyMap<string, string>;
}

const directoryOf = (at: string): string => at.includes("/") ? at.slice(0, at.lastIndexOf("/")) : "";

/** The module that speaks for an espalier directory. */
export const directoryModule = (at: string): string => at === "" ? NODE_DESCRIPTION : `${at}/${NODE_DESCRIPTION}`;

/**
 * The espalier directories that speak for one, most specific first: itself,
 * then, where it or a directory above it is an instance, the same place under
 * the contract.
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
 * The directory modules that speak beneath an espalier directory that a
 * recursive contract reaches, most specific first, and the directory holding
 * the contract, whose levels speak after them; null for any other directory.
 * Statements about one real directory come before the contract's statement
 * about all of them: a declared instance's own directories, then declared
 * instances and named levels on the way, deepest first; then the contract's
 * directories, its own last. docs/LOCKS.MD "Beneath a recursive directory".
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
 * The directory modules that speak for an espalier directory, most specific
 * first: at each level the directory itself, then its contract equivalents,
 * then the level above. Beneath a recursive contract, `recursiveSpeakers`
 * come first. A directory, or with `file` a rule in it, that refines one of a
 * contract's at depth zero is spoken for by the refining directories, then
 * the contract's, its module last, then the directory that holds it.
 */
export function directorySpeakers({ nodes, steps, refined }: Shape, at: string, file?: string): string[] {
  const speakers: string[] = [];
  const equivalent = file === undefined ? refined.get(at) : refined.has(file) ? directoryOf(refined.get(file)!) : undefined;
  let from = at;
  if (equivalent !== undefined) {
    for (; refined.has(from); from = directoryOf(from)) speakers.push(from);
    const parts = equivalent.split("/");
    const contract = parts.findIndex((part) => RECURSIVE_NAME.test(quoteMask(part)));
    for (let depth = parts.length; depth > contract; depth -= 1) {
      // A named instance holding the contract speaks through its own contract.
      speakers.push(...contractDirectories(nodes, parts.slice(0, contract).join("/")).map((holder) => [holder, ...parts.slice(contract, depth)].filter(Boolean).join("/")));
    }
  }
  const recursive = recursiveSpeakers(from, steps);
  if (recursive !== null) {
    speakers.push(...recursive.speakers);
    from = recursive.parent;
  }
  for (let directory = from; ; directory = directoryOf(directory)) {
    speakers.push(...contractDirectories(nodes, directory));
    if (directory === "") return speakers.map(directoryModule);
  }
}

/**
 * The setting of an espalier directory, with or without a module of its own.
 * A layer covers its own modules, so the lowest that holds the directory, or
 * the nearest one above it, and those above that layer are asked.
 */
export function directorySetting(espalier: Pick<Espalier, "nodes" | "steps" | "refined" | "layers">, at: string): Setting {
  const { layers } = espalier;
  for (let directory = at; ; directory = directoryOf(directory)) {
    const lowest = layers.findIndex((layer) => layer.directories.has(directory));
    if (lowest !== -1) return settle(layers.slice(lowest), directorySpeakers(espalier, at));
    if (directory === "") return { protection: "open", by: null };
  }
}
