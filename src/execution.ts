// Addon lifecycle and isolated lint invocations. docs/CONFIG.MD "addons".

import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createEmit, within } from "./context.js";
import { fail, OperationalError } from "./errors.js";
import { matchGlob } from "./files.js";
import type { CaptureValue } from "./match.js";
import type { Issue } from "./output.js";

export interface PrepareContext {
  /** Absolute path to the governed project root. */
  root: string;
  files(pattern: string): Promise<string[]>;
  read(path: string): Promise<string>;
}

export type SourceSnapshot = Map<string, { contents: string } | { error: string }>;

/** Capture inputs once, deferring unreadable-file failures until a consumer reads. */
export function snapshot(root: string, visible: readonly string[]): SourceSnapshot {
  return new Map<string, { contents: string } | { error: string }>(visible.map((file) => {
    try { return [file, { contents: readFileSync(path.join(root, file), "utf8") }]; }
    catch (cause) { return [file, { error: (cause as Error).message }]; }
  }));
}

export function inputs(sources: SourceSnapshot, whose: string, root: string): PrepareContext {
  return {
    root,
    async files(pattern) { return [...sources.keys()].filter((file) => matchGlob(pattern, file)); },
    async read(target) {
      const normalized = within(target, whose);
      const source = sources.get(normalized);
      if (source === undefined) fail("read_ungoverned", `${whose}: "${normalized}" is not among the files this espalier governs — ignored, invisible, or absent`);
      if ("error" in source) fail("read_failed", `${whose}: could not read "${normalized}": ${source.error}`);
      return source.contents;
    },
  };
}

interface AddonModule {
  prepare?: (context: PrepareContext) => unknown;
  setup?: (prepared: unknown) => unknown;
}

async function loadAddon(filename: string | null): Promise<AddonModule> {
  if (filename === null) return {};
  let addon: AddonModule;
  try { addon = await import(pathToFileURL(filename).href); }
  catch (cause) { fail("addons_import_failed", `addons module could not be imported: ${(cause as Error).message}`); }
  if ("unobservedImplementationDependencies" in addon) fail("addons_invalid_export", "unobservedImplementationDependencies is not supported");
  for (const key of ["prepare", "setup"] as const) {
    if (addon[key] !== undefined && typeof addon[key] !== "function") {
      fail("addons_invalid_export", `addons ${key} must be a function`);
    }
  }
  return addon;
}

async function disposeAddon(addons: Record<string, unknown>): Promise<void> {
  try {
    const disposable = addons as Record<symbol, unknown>;
    if (typeof disposable[Symbol.asyncDispose] === "function") {
      await (disposable[Symbol.asyncDispose] as () => unknown).call(addons);
    } else if (typeof disposable[Symbol.dispose] === "function") {
      (disposable[Symbol.dispose] as () => unknown).call(addons);
    }
  } catch (cause) {
    fail("addons_dispose_failed", `addons disposal threw: ${(cause as Error).message}`);
  }
}

async function disposeAll(initialized: readonly Record<string, unknown>[]): Promise<void> {
  let firstError: unknown;
  for (let i = initialized.length - 1; i >= 0; i -= 1) {
    try { await disposeAddon(initialized[i]!); }
    catch (cause) { if (firstError === undefined) firstError = cause; }
  }
  if (firstError !== undefined) throw firstError;
}

export async function prepareAddons(filenames: readonly string[], sources: SourceSnapshot, root: string): Promise<unknown[]> {
  const results: unknown[] = [];
  for (const filename of filenames) {
    const addon = await loadAddon(filename);
    let prepared: unknown;
    try { prepared = await addon.prepare?.(inputs(sources, "addons prepare", root)); }
    catch (cause) {
      if (cause instanceof OperationalError) throw cause;
      fail("addons_prepare_failed", `addons prepare threw: ${(cause as Error).message}`);
    }
    try { results.push(structuredClone(prepared)); }
    catch (cause) { fail("addons_invalid_prepared", `addons prepare must return cloneable data: ${(cause as Error).message}`); }
  }
  return results;
}

export async function setupAddons(filenames: readonly string[], prepared: readonly unknown[]): Promise<{
  addons: Record<string, unknown>; dispose(): Promise<void>;
}> {
  const initialized: Record<string, unknown>[] = [];
  const merged: Record<string, unknown> = {};
  try {
    for (let i = 0; i < filenames.length; i += 1) {
      const addon = await loadAddon(filenames[i]!);
      let result: unknown;
      try { result = await addon.setup?.(prepared[i]); }
      catch (cause) {
        if (cause instanceof OperationalError) throw cause;
        fail("addons_setup_failed", `addons setup threw: ${(cause as Error).message}`);
      }
      if (result !== undefined && (result === null || typeof result !== "object" || Array.isArray(result))) {
        fail("addons_invalid_export", "addons setup must return an object or undefined");
      }
      const part = (result ?? {}) as Record<string, unknown>;
      initialized.push(part);
      for (const key of Object.keys(part)) {
        if (Object.prototype.hasOwnProperty.call(merged, key)) {
          fail("addons_key_conflict", `addons setup returned duplicate key "${key}" across layers`, { key });
        }
        merged[key] = part[key];
      }
    }
  } catch (cause) {
    try { await disposeAll(initialized); } catch { /* preserve setup failure */ }
    throw cause;
  }
  return {
    addons: merged,
    async dispose() { await disposeAll(initialized); },
  };
}

export interface Invocation {
  modulePath: string;
  /** Absolute physical file path of the layer module to import. */
  moduleFile: string;
  pattern: string;
  path: string;
  captures: Record<string, CaptureValue>;
  guidance: string | null;
  description: string | null;
  referenceImplementation: string | null;
  matches?: Array<{ path: string; captures: Record<string, CaptureValue> }>;
  patterns?: string[];
  /** A grouping of a dynamic structural rule: `module.groups[group].lint` runs over `matches`. */
  group?: string;
  /** The module declares one group of `group`, and its own `lint` runs over `matches`. */
  declaredGroup?: true;
}
export type Job = Invocation[];
export interface WorkerInputs {
  /** Absolute path to the governed project root. */
  root: string;
  addons: string[];
  prepared: unknown[];
  sources: SourceSnapshot;
}
export interface Failure { code: string; message: string; detail: Record<string, unknown> }
export function failure(cause: unknown): Failure {
  return cause instanceof OperationalError
    ? { code: cause.code, message: cause.message, detail: cause.detail }
    : { code: "worker_failed", message: (cause as Error)?.message ?? String(cause), detail: {} };
}

export async function executeJob(data: WorkerInputs, job: Job, addons: Record<string, unknown>, record: (issue: Issue) => void): Promise<void> {
  for (const invocation of job) {
    const module = await import(pathToFileURL(invocation.moduleFile).href);
    const context = inputs(data.sources, invocation.modulePath, data.root);
    const { emit, settle } = createEmit({ ...invocation, record });
    try {
      // A module, or a grouping, may carry guidance and nothing to check.
      const check = invocation.group === undefined || invocation.declaredGroup ? module.lint : module.groups[invocation.group].lint;
      if (typeof check !== "function") continue;
      if (invocation.group !== undefined) {
        await check({
          root: data.root, group: invocation.group, path: invocation.path, pattern: invocation.pattern, captures: invocation.captures,
          matches: invocation.matches, files: context.files, emit, addons,
          read: (target?: string) => {
            if (target === undefined) fail("read_failed", `${invocation.modulePath}: a grouping must name the file to read`);
            return context.read(target);
          },
        });
      } else if (invocation.matches !== undefined) {
        await check({
          root: data.root, matches: invocation.matches, patterns: invocation.patterns, files: context.files, emit, addons,
          read: (target?: string) => {
            if (target === undefined) fail("read_failed", `${invocation.modulePath}: an aggregate constraint must name the file to read`);
            return context.read(target);
          },
        });
      } else {
        await check({ root: data.root, path: invocation.path, pattern: invocation.pattern, captures: invocation.captures,
          read: (target?: string) => context.read(target ?? invocation.path), files: context.files, emit, addons });
      }
    } catch (cause) {
      if (cause instanceof OperationalError) throw cause;
      fail("rule_threw", `${invocation.modulePath} threw while linting ${invocation.path}: ${(cause as Error).message}`);
    } finally {
      settle();
    }
  }
}
