// Reading an espalier written before `protection`: its `locked`, `frozen` and
// `sealed` exports, and a static name beside a pattern that was a rule of its
// own without saying so. `lint --base` reads a revision this way and
// `migrate` rewrites one from it, so both follow one table.
// docs/cli/migrate/README.MD "`protection`".

import { type EspalierLayer, type ModuleRecord, type RuleModule } from "./compile.js";
import { fail } from "./errors.js";
import { describesDirectory, directoryOf, isWildcard, moduleAbove, type Protection } from "./protection.js";

/** What one module says with the exports `protection` replaced. */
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
 * `closed`: files could join the frozen thing, and no longer can;
 * `decide`: it was sealed and not frozen, or a grouping was, which has no translation;
 * `released`: it held the files of a pattern, which a `beforeRelease` compares with the last release;
 * `group`: it held a declared group in each member of a pattern directory, which is no one thing;
 * `follows`: an unlocked module under a freeze, which now fixes rules too;
 * `held`: a member thawed under its pattern's freeze, which the pattern's `beforeRelease` checks with the others.
 */
export type Effect = "closed" | "decide" | "released" | "group" | "follows" | "held";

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
  /** What it says now; null where it says nothing and follows the setting above it. */
  protection: Protection | null;
  /** What it held of the files of a pattern, which a `beforeRelease` says now; null where it held one thing or none. */
  held: Held | null;
  effects: Effect[];
}

/** How an espalier is read when it may predate `protection`. */
export interface Upgrading {
  /** What a layer with nothing to tell by is taken as. */
  unmarked: "old" | "current";
}

const leafOf = (at: string): string => at.slice(at.lastIndexOf("/") + 1);

type Layer = EspalierLayer & { protection: Map<string, Protection> };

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
  /** Silent names in an espalier written since `protection`: members, which nothing states. */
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
    if (module.protection !== undefined || module.instanceOf === null) this.current[layer] = true;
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
   * The lock that covered a module before `protection`: its own export, else
   * that of the nearest directory above it on the path, whichever pattern it
   * followed; of two layers that said it of one module, the upper. `by` is
   * null where nothing locked or opened it. A `"frozen"` says nothing here,
   * since it does not tell which of the old exports it was.
   */
  wasLocked(layers: readonly EspalierLayer[], module: string): { locked: boolean; by: string | null; layer: number } {
    const views = layers as readonly Layer[];
    let at = module;
    for (;;) {
      for (let layer = views.length - 1; layer >= 0; layer -= 1) {
        const stated = views[layer]!.protection.get(at);
        const replaced = this.found[layer]?.get(at);
        const locked = replaced !== undefined ? replaced.locked : stated === undefined || stated === "frozen" ? undefined : stated === "locked";
        if (locked !== undefined) return { locked, by: at, layer };
      }
      const above = moduleAbove(at);
      if (above === null) return { locked: false, by: null, layer: -1 };
      at = above;
    }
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
    /** Whether a lock, a freeze or a seal above a module covers it: the nearest directory's that says so. */
    const covered = (key: "locked" | "frozen" | "sealed", layer: number, module: string): boolean => {
      for (let at = moduleAbove(module); at !== null; at = moduleAbove(at)) {
        const replaced = this.found[layer]!.get(at);
        const stated = views[layer]!.protection.get(at);
        const said = replaced !== undefined ? replaced[key] : stated === undefined ? undefined : key === "locked" ? stated !== "open" : stated === "frozen";
        if (said !== undefined && (key === "locked" || !isWildcard(at))) return said;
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
        const own = view.protection.get(module);
        let protection: Protection | null = own ?? (locked === undefined ? null : locked ? "locked" : "open");
        const held: Held | null = thing || (frozen !== true && sealed !== true) ? null : frozen !== true ? "members" : sealed === true ? "nothing" : "grows";
        if ((thing && sealed === true && own !== "frozen" && (own !== undefined || frozen !== true)) || replaced.groupings.some((grouping) => grouping.sealed)) effects.push("decide");
        if (held !== null) effects.push(group ? "group" : "released");
        if (own !== undefined) {
          // It says both: the new export is what it says, and a seal it leaves
          // is still a person's to decide, unless a freeze already does.
        } else if (!thing) {
          // Its rule keeps the lock it had, and its files are compared with the last release.
        } else if (frozen === true) {
          protection = "frozen";
          if ((describesDirectory(module) || group) && !(sealed ?? covered("sealed", layer, module))) effects.push("closed");
          if (locked === false) effects.push("follows");
        } else if (frozen === false && locked === undefined && this.froze(contract, checking) && !covered("frozen", layer, module)) {
          protection = null;
          effects.push("held");
        } else if (frozen === false) {
          protection = locked ?? covered("locked", layer, module) ? "locked" : "open";
        } else if (covered("frozen", layer, module)) {
          // Alone, either value would thaw what a freeze above it fixes.
          if (locked !== undefined) protection = null;
          if (locked === false) effects.push("follows");
          if (sealed === false) effects.push("closed");
        }
        this.translations.push({ module, layer, replaced, protection, held: group ? null : held, effects });
        const strict = sealed === true && thing ? "frozen" : protection;
        if (strict !== null) view.protection.set(module, strict);
      }
    }
    this.translations.sort((a, b) => a.layer - b.layer || (a.module < b.module ? -1 : 1));
  }
}
