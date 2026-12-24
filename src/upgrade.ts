// Reading an espalier written before `protection`: its `locked`, `frozen` and
// `sealed` exports, and a static name beside a pattern that was a rule of its
// own without saying so. `lint --base` reads a revision this way and
// `migrate` rewrites one from it, so both follow one table.
// docs/cli/migrate/README.MD "`protection`".

import { NODE_DESCRIPTION, type EspalierLayer, type ModuleRecord, type RuleModule } from "./compile.js";
import { fail } from "./errors.js";
import { quoteMask } from "./pattern.js";
import type { Protection } from "./protection.js";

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
 * `admits`: no file could join the frozen pattern, and new ones now can;
 * `decide`: it was sealed and not frozen, which has no translation;
 * `follows`: an unlocked module under a freeze, which now fixes rules too;
 * `base`: it was looser than a base allows, and the base's setting now applies.
 */
export type Effect = "closed" | "admits" | "decide" | "follows" | "base";

/** One module's settings, translated. */
export interface Translation {
  module: string;
  /** The layer that says it, by its index. */
  layer: number;
  replaced: Replaced;
  /** What it says now; null where it says nothing and follows the setting above it. */
  protection: Protection | null;
  effects: Effect[];
}

/** How an espalier is read when it may predate `protection`. */
export interface Upgrading {
  /** What a layer with nothing to tell by is taken as. */
  unmarked: "old" | "current";
}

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
      if (at === NODE_DESCRIPTION) return { locked: false, by: null, layer: -1 };
      const directory = at.slice(0, Math.max(0, at.lastIndexOf("/")));
      const above = at.endsWith(`/${NODE_DESCRIPTION}`) ? directory.slice(0, Math.max(0, directory.lastIndexOf("/"))) : directory;
      at = above === "" ? NODE_DESCRIPTION : `${above}/${NODE_DESCRIPTION}`;
    }
  }

  /**
   * Translates every old setting, once the order modules are asked in is
   * known, and states it in its layer. Each question is asked of the setting
   * it was about: whether a lock covers the module, a freeze, a seal.
   */
  translate(layers: readonly EspalierLayer[], modules: ReadonlyMap<string, ModuleRecord>): void {
    const views = layers as readonly Layer[];
    const says = (key: "locked" | "frozen" | "sealed", index: number, module: string): boolean | undefined => {
      const replaced = this.found[index]?.get(module);
      if (replaced !== undefined) return replaced[key];
      const stated = views[index]!.protection.get(module);
      return stated === undefined ? undefined : key === "locked" ? stated !== "open" : stated === "frozen";
    };
    // Each layer answers by its own nearest statement.
    const covers = (key: "locked" | "frozen" | "sealed", upTo: number, speakers: readonly string[]): boolean =>
      views.slice(0, upTo).some((_, index) => {
        for (const module of speakers) {
          const said = says(key, index, module);
          if (said !== undefined) return said;
        }
        return false;
      });

    const stated: Translation[] = [];
    for (const [layer, view] of views.entries()) {
      for (const [module, replaced] of this.found[layer] ?? []) {
        // It says both: the new export is what it says, and a seal it leaves
        // is still a person's to decide, unless a freeze already does.
        const own = view.protection.get(module);
        if (own !== undefined) {
          const left = (replaced.sealed === true && own !== "frozen") || replaced.groupings.some((grouping) => grouping.sealed);
          stated.push({ module, layer, replaced, protection: own, effects: left ? ["decide"] : [] });
          continue;
        }
        const speakers = modules.get(module)?.speakers ?? [module];
        const above = speakers.filter((speaker) => speaker !== module);
        const inherits = (key: "locked" | "frozen" | "sealed"): boolean => covers(key, layer + 1, above) || covers(key, layer, speakers);
        const pattern = !/(^|\/)ESPALIER\.mjs$/.test(module);
        const name = quoteMask(module.slice(module.lastIndexOf("/") + 1));
        const constraint = quoteMask(module).includes("[...");
        const group = pattern && modules.get(module)?.contract !== undefined && /[[{]/.test(name);
        const effects: Effect[] = [];
        let protection: Protection | null = null;

        if (replaced.sealed === true && replaced.frozen !== true || replaced.groupings.some((grouping) => grouping.sealed)) effects.push("decide");
        if (replaced.frozen === true) {
          protection = "frozen";
          // A directory and a declared group hold files; a file and a pattern do not.
          if ((!pattern || group) && !(replaced.sealed ?? inherits("sealed"))) effects.push("closed");
          if (pattern && !group && replaced.sealed === true && name.includes("[")) effects.push("admits");
          if (replaced.locked === false) effects.push("follows");
        } else if (replaced.frozen === false) {
          if (covers("frozen", layer, speakers)) effects.push("base");
          else protection = (replaced.locked ?? inherits("locked")) || covers("locked", layer, speakers) ? "locked" : "open";
        } else if (replaced.locked !== undefined) {
          const frozen = inherits("frozen");
          // Alone, either value would thaw what a freeze above it fixes.
          if (replaced.locked) protection = !frozen ? "locked" : constraint ? null : "frozen";
          else if (frozen) effects.push("follows");
          else if (covers("locked", layer, speakers)) effects.push("base");
          else protection = "open";
        } else if (replaced.sealed === false && inherits("frozen")) effects.push("closed");
        stated.push({ module, layer, replaced, protection, effects });
      }
    }
    for (const translation of stated) {
      const view = views[translation.layer]!;
      if (translation.protection !== null) view.protection.set(translation.module, translation.protection);
    }
    this.translations.push(...stated.sort((a, b) => a.layer - b.layer || (a.module < b.module ? -1 : 1)));
  }

  /**
   * Reads what has no translation as the stricter thing: a sealed module's
   * files as frozen, and closed to new ones wherever they would join. It
   * reports edits as well as additions, and more additions than the seal did.
   */
  readSealsStrictly(layers: readonly EspalierLayer[]): void {
    for (const { module, layer, replaced } of this.translations) {
      if (replaced.sealed !== true && !replaced.groupings.some((grouping) => grouping.sealed)) continue;
      const view = (layers as readonly Layer[])[layer]!;
      view.protection.set(module, "frozen");
      // A frozen directory closes itself; a pattern does not.
      if (!/(^|\/)ESPALIER\.mjs$/.test(module)) (view.sealed ??= new Set()).add(module);
    }
  }
}
