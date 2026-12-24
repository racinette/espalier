// What does not change here without a person's approval: which
// `needsApproval` applies to a module, a directory or a file. Rules and files
// are two questions, and each is answered by the nearest module that states
// it. Only the espalier a command runs on answers; a base's settings guard the
// base's own source. docs/APPROVAL.MD "Which setting applies".

import { LEGACY_NODE_DESCRIPTION, NODE_DESCRIPTION, type Espalier } from "./compile.js";
import { quoteMask } from "./pattern.js";

/** What needs approval to change in one place: its rules, its files, both or neither. */
export interface Approval {
  rules: boolean;
  files: boolean;
}

export type ApprovalKey = keyof Approval;

/** What one module's `needsApproval` export states, one key or both. */
export type ApprovalStatement = Readonly<Partial<Approval>>;

export const APPROVAL_KEYS: readonly ApprovalKey[] = ["rules", "files"];

/** A statement as a module writes it. */
export const approvalSource = (statement: ApprovalStatement): string =>
  `{ ${APPROVAL_KEYS.filter((key) => statement[key] !== undefined).map((key) => `${key}: ${statement[key]!}`).join(", ")} }`;

/** The answer to one of the two questions, and the module that gave it; null where none did and the answer is no. */
export interface Setting {
  needed: boolean;
  by: string | null;
}

type Layers = Pick<Espalier, "layers">;

/** What the espalier a command runs on states, by module path. */
export const statements = ({ layers }: Layers): ReadonlyMap<string, ApprovalStatement> => layers.at(-1)!.statements;

/** Whether a statement asks approval for anything. */
export const asksApproval = ({ rules, files }: ApprovalStatement): boolean => rules === true || files === true;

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

/** What the first of some modules that states a key says of it. */
export function firstStated(stated: ReadonlyMap<string, ApprovalStatement>, modules: Iterable<string>, key: ApprovalKey): Setting {
  for (const by of modules) {
    const needed = stated.get(by)?.[key];
    if (needed !== undefined) return { needed, by };
  }
  return { needed: false, by: null };
}

/** A module, whether or not it exists, and the directory modules above it. */
function* upwards(module: string): Generator<string> {
  for (let at: string | null = module; at !== null; at = moduleAbove(at)) yield at;
}

/**
 * The setting along a module's authored path. For `files`, that of the files
 * the path stands for: only a module of one thing may state it, so a pattern on
 * the way says nothing.
 */
export const settingOf = (espalier: Layers, module: string, key: ApprovalKey): Setting => firstStated(statements(espalier), upwards(module), key);

/** Both answers for a module. */
export const approvalOf = (espalier: Layers, module: string): Approval => ({
  rules: settingOf(espalier, module, "rules").needed, files: settingOf(espalier, module, "files").needed,
});
