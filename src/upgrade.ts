// Reading an espalier written before `needsApproval`: its `locked`, `frozen` and
// `sealed` exports, and a static name beside a pattern that was a rule of its
// own without saying so. `lint --base` reads a revision this way and
// `migrate` rewrites one from it, so both follow one table.
// docs/cli/migrate/README.MD "`needsApproval`".

import { type EspalierLayer, type ModuleRecord, type RuleModule } from "./compile.js";
import { fail } from "./errors.js";
import { describesDirectory, directoryOf, isWildcard, moduleAbove, type ApprovalStatement } from "./approval.js";

/** What one module says with the exports `needsApproval` replaced. */
export interface Replaced {
  locked?: boolean;
  frozen?: boolean;
  sealed?: boolean;
  /** Its groupings that say `sealed`, with what they say. */
  groupings: { name: string; sealed: boolean }[];
}

/** A static name that was a rule of its own beside the pattern that admits it, and says nothing about it. */
export interface SilentException {
  /** The module that would say `instanceOf = null`; a directory may have none yet. */
  module: string;
  /** The pattern beside it, by espalier-relative path. */
  contract: string;
  /** Whether a layer beneath the topmost declares the pattern. */
  overBase: boolean;
}

/**
 * What a translation changes that the setting does not say:
 * `closed`: files could join what was frozen, and joining needs approval now;
 * `decide`: it was sealed and not frozen, or a grouping was, which has no translation;
 * `released`: it held the files of a pattern, which a `beforeRelease` compares with the last release;
 * `group`: it held a declared group in each member of a pattern directory, which is no one thing;
 * `held`: a member thawed under its pattern's freeze, which the pattern's `beforeRelease` checks with the others;
 * `thawed`: a pattern thawed in a frozen directory, and a pattern says nothing of files now.
 */
export type Effect = "closed" | "decide" | "released" | "group" | "held" | "thawed";

/**
 * What a freeze or a seal on many files let a change do to them:
 * `"grows"`: files may join, and none may change or go;
 * `"members"`: files may change, and none may join or go;
 * `"nothing"`: neither.
 */
export type Held = "grows" | "members" | "nothing";

/** One module's settings, translated. */
export interface Translation {
  module: string;
  /** The layer that says it, by its index. */
  layer: number;
  replaced: Replaced;
  /** What it says now; null where it says nothing and follows the settings above it. */
  statement: ApprovalStatement | null;
  /** What it held of the files of a pattern, which a `beforeRelease` says now; null where it held one thing or none. */
  held: Held | null;
  effects: Effect[];
}

/** How an espalier is read when it may predate `needsApproval`. */
export interface Upgrading {
  /** What a layer with nothing to tell by is taken as. */
  unmarked: "old" | "current";
}

const leafOf = (at: string): string => at.slice(at.lastIndexOf("/") + 1);

type Layer = EspalierLayer & { statements: Map<string, ApprovalStatement> };

const KEYS = ["locked", "frozen", "sealed"] as const;

/** The settings a module makes with the old exports; null when it makes none. */
export function replacedBy(code: "module_invalid_export" | "malformed_node_description", modulePath: string, module: RuleModule): Replaced | null {
  const replaced: Replaced = { groupings: [] };
  for (const key of KEYS) {
    const value = module[key];
    if (value === undefined) continue;
    if (typeof value !== "boolean") fail(code, `${modulePath}: \`${key}\` must be a boolean`);
    replaced[key] = value;
  }
  if (module.groups !== null && typeof module.groups === "object" && !Array.isArray(module.groups)) {
    for (const [name, grouping] of Object.entries(module.groups as Record<string, unknown>)) {
      const sealed = (grouping as Record<string, unknown> | null)?.["sealed"];
      if (sealed !== undefined) replaced.groupings.push({ name, sealed: sealed === true });
    }
  }
  return KEYS.some((key) => replaced[key] !== undefined) || replaced.groupings.length > 0 ? replaced : null;
}

/** The record of one reading: which layers are old, and what was translated in them. */
export class Upgrade {
  readonly exceptions: SilentException[] = [];
  /** Silent names in an espalier written since `needsApproval`: members, which nothing states. */
  readonly members: SilentException[] = [];
  readonly translations: Translation[] = [];
  /** The modules whose guidance read `locked` from its context, by path. */
  readonly lockedReads = new Set<string>();
  private readonly found: Map<string, Replaced>[] = [];
  private readonly current: boolean[] = [];

  constructor(private readonly options: Upgrading) {}

  /** Notes what a module of a layer says. */
  read(layer: number, code: "module_invalid_export" | "malformed_node_description", modulePath: string, module: RuleModule): void {
    this.found[layer] ??= new Map();
    if (module.needsApproval !== undefined || module.instanceOf === null) this.current[layer] = true;
    const replaced = replacedBy(code, modulePath, module);
    if (replaced !== null) this.found[layer].set(modulePath, replaced);
  }

  /** How a layer is written: with the old exports, with the new, with both, or with neither. */
  written(layer: number): "old" | "current" | "mixed" | "unmarked" {
    const old = (this.found[layer]?.size ?? 0) > 0;
    const current = this.current[layer] === true;
    return old ? (current ? "mixed" : "old") : current ? "current" : "unmarked";
  }

  /** The modules of a layer that still make settings with the old exports. */
  replacedIn(layer: number): string[] {
    return [...(this.found[layer]?.keys() ?? [])].sort();
  }

  /** Whether a silent static name in a layer, or beside a pattern of it, was a rule of its own. */
  isOld(layer: number): boolean {
    const written = this.written(layer);
    return written === "old" || written === "mixed" || (written === "unmarked" && this.options.unmarked === "old");
  }

  /**
   * The lock that covered a module before `needsApproval`, once translated: its
   * own export, else that of the nearest directory above it on the path,
   * whichever pattern it followed; of two layers that said it of one module, the
   * upper. `by` is null where nothing locked or opened it.
   */
  wasLocked(layers: readonly EspalierLayer[], module: string): { locked: boolean; by: string | null; layer: number } {
    for (let at: string | null = module; at !== null; at = moduleAbove(at)) {
      for (let layer = layers.length - 1; layer >= 0; layer -= 1) {
        const locked = layers[layer]!.statements.get(at)?.rules;
        if (locked !== undefined) return { locked, by: at, layer };
      }
    }
    return { locked: false, by: null, layer: -1 };
  }

  /** Whether any layer froze the pattern a file is declared a member of, or did until its migration left a `beforeRelease` there. */
  private froze(contract: string | undefined, checking: ReadonlySet<string>): boolean {
    return contract !== undefined && !describesDirectory(contract) && (checking.has(contract) || this.found.some((layer) => layer?.get(contract)?.frozen === true));
  }

  /**
   * Translates every old setting, once each module's contract is known, and
   * states it in its layer. Each layer answers for itself: a base's freeze or
   * lock guards the base's own source now. `checking` names the modules with
   * a `beforeRelease`.
   */
  translate(layers: readonly EspalierLayer[], modules: ReadonlyMap<string, ModuleRecord>, checking: ReadonlySet<string>): void {
    const views = layers as readonly Layer[];
    /** Whether a freeze or a seal above a module covers it: the nearest directory's that says so. */
    const covered = (key: "frozen" | "sealed", layer: number, module: string): boolean => {
      for (let at = moduleAbove(module); at !== null; at = moduleAbove(at)) {
        if (isWildcard(at)) continue;
        const replaced = this.found[layer]!.get(at);
        const said = replaced !== undefined ? replaced[key] : views[layer]!.statements.get(at)?.files;
        if (said !== undefined) return said;
      }
      return false;
    };
    for (const [layer, view] of views.entries()) {
      for (const [module, replaced] of this.found[layer] ?? []) {
        const effects: Effect[] = [];
        const { locked, frozen, sealed } = replaced;
        // A declared group is one thing, whatever placeholders its name keeps.
        const contract = modules.get(module)?.contract;
        const group = isWildcard(leafOf(module)) && !describesDirectory(module) && contract !== undefined;
        const thing = !isWildcard(group ? directoryOf(module) : module);
        // Where it says both, the new export is what it says.
        const own = view.statements.get(module);
        let files = thing ? frozen : undefined;
        const held: Held | null = thing || (frozen !== true && sealed !== true) ? null : frozen !== true ? "members" : sealed === true ? "nothing" : "grows";
        if ((thing && sealed === true && (own === undefined ? frozen : own.files) !== true) || replaced.groupings.some((grouping) => grouping.sealed)) effects.push("decide");
        if (held !== null) effects.push(group ? "group" : "released");
        if (own !== undefined) {
          // A seal it leaves is still a person's to decide.
        } else if (!thing) {
          // Its files are compared with the last release, or answer to their directory.
          if (frozen === false && covered("frozen", layer, module)) effects.push("thawed");
        } else if (frozen === true) {
          if ((describesDirectory(module) || group) && !(sealed ?? covered("sealed", layer, module))) effects.push("closed");
        } else if (frozen === false && this.froze(contract, checking) && !covered("frozen", layer, module)) {
          files = undefined;
          effects.push("held");
        } else if (frozen === undefined && sealed === false && covered("frozen", layer, module)) effects.push("closed");
        const said: ApprovalStatement = own ?? { ...(locked === undefined ? {} : { rules: locked }), ...(files === undefined ? {} : { files }) };
        const statement = Object.keys(said).length === 0 ? null : said;
        this.translations.push({ module, layer, replaced, statement, held: group ? null : held, effects });
        // What waits for a person is read as the stricter thing.
        const strict = sealed === true && thing ? { ...said, files: true } : statement;
        if (strict !== null) view.statements.set(module, strict);
      }
    }
    this.translations.sort((a, b) => a.layer - b.layer || (a.module < b.module ? -1 : 1));
  }
}
