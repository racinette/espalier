// Which `protection` applies to a module, a directory or a file: its own
// statement, else that of the nearest directory above it. Only the espalier a
// command runs on answers; a base's statements guard the base's own source.
// docs/LOCKS.MD "Which setting applies".

import { LEGACY_NODE_DESCRIPTION, NODE_DESCRIPTION, type Espalier } from "./compile.js";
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

type Layers = Pick<Espalier, "layers">;

/** What the espalier a command runs on states, by module path. */
export const statements = ({ layers }: Layers): ReadonlyMap<string, Protection> => layers.at(-1)!.protection;

export const directoryOf = (at: string): string => at.includes("/") ? at.slice(0, at.lastIndexOf("/")) : "";

/** The module that speaks for an espalier directory. */
export const directoryModule = (at: string): string => at === "" ? NODE_DESCRIPTION : `${at}/${NODE_DESCRIPTION}`;

/** Whether a module describes a directory rather than files. */
export const describesDirectory = (module: string): boolean => [NODE_DESCRIPTION, LEGACY_NODE_DESCRIPTION].includes(module.slice(module.lastIndexOf("/") + 1));

/** The directory module above a module, null at the root. */
export function moduleAbove(module: string): string | null {
  const directory = directoryOf(module);
  if (!describesDirectory(module)) return directoryModule(directory);
  return directory === "" ? null : directoryModule(directoryOf(directory));
}

/**
 * Whether an authored path stands for more than one thing: it holds a
 * placeholder, so what it describes exists once for each match.
 */
export const isWildcard = (at: string): boolean => quoteMask(at).includes("[");

/** The first statement from a module upwards, of those `speaks` admits. */
function nearest(espalier: Layers, module: string, speaks: (at: string) => boolean): Setting {
  const stated = statements(espalier);
  for (let at: string | null = module; at !== null; at = moduleAbove(at)) {
    const protection = stated.get(at);
    if (protection !== undefined && speaks(at)) return { protection, by: at };
  }
  return { protection: "open", by: null };
}

/** The setting of a rule or directory module, whether or not it exists: its own, else the nearest directory's. */
export const ruleSetting = (espalier: Layers, module: string): Setting => nearest(espalier, module, () => true);

/**
 * The setting of the files a module's authored path stands for: read from
 * things alone, since a statement on a pattern is about its rule.
 */
export const thingSetting = (espalier: Layers, module: string): Setting => nearest(espalier, module, (at) => !isWildcard(at));
