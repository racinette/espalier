// Addon lifecycle and isolated lint invocations. docs/CONFIG.MD "addons".

import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createEmit, within } from "./context.js";
import { fail, OperationalError } from "./errors.js";
import { matchGlob } from "./files.js";
import { ObjectReader } from "./git.js";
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
  /** It runs `beforeRelease` in place of `lint`, with what the release holds of the same thing. */
  released?: ReleasedSide;
}
/** How a file differs from the last release. */
export type Change = "added" | "modified" | "deleted";
export interface ReleasedSide {
  /** Tells the findings of one invocation from another's. */
  id: number;
  /** For one file. */
  change?: Change;
  /** For an aggregate or a group. */
  matches?: Array<{ path: string; captures: Record<string, CaptureValue> }>;
}
export type Job = Invocation[];
export interface WorkerInputs {
  /** Absolute path to the governed project root. */
  root: string;
  addons: string[];
  prepared: unknown[];
  sources: SourceSnapshot;
  /** The last release, where a `beforeRelease` runs. */
  release?: ReleaseFiles;
}
/** The files of a release that the espalier governs. */
export interface ReleaseFiles {
  /** The repository whose git holds them. */
  root: string;
  revision: string;
  /** Each file's object, by its path. */
  files: Map<string, string>;
}
/** The files of a release, read when a rule asks for one. */
export interface OpenRelease {
  revision: string;
  files(pattern: string): Promise<string[]>;
  read(path: string, whose: string): Promise<string>;
  close(): void;
}
export function openRelease(release: ReleaseFiles | undefined): OpenRelease | undefined {
  if (release === undefined) return undefined;
  const { root, revision, files } = release;
  const objects = new ObjectReader(root);
  return {
    revision,
    async files(pattern) { return [...files.keys()].filter((file) => matchGlob(pattern, file)); },
    async read(target, whose) {
      const normalized = within(target, whose);
      const object = files.get(normalized);
      if (object === undefined) fail("read_ungoverned", `${whose}: "${normalized}" is not among the files of the last release (${revision.slice(0, 12)}) that this espalier governs`);
      try { return await objects.read(object); }
      catch (cause) { fail("read_failed", `${whose}: could not read "${normalized}" in the last release: ${(cause as Error).message}`); }
    },
    close() { objects.close(); },
  };
}
export interface Failure { code: string; message: string; detail: Record<string, unknown> }
export function failure(cause: unknown): Failure {
  return cause instanceof OperationalError
    ? { code: cause.code, message: cause.message, detail: cause.detail }
    : { code: "worker_failed", message: (cause as Error)?.message ?? String(cause), detail: {} };
}

/** What each kind of check calls a file it may read only by name. */
const NAMES = { group: "a grouping", aggregate: "an aggregate constraint" } as const;

export async function executeJob(
  data: WorkerInputs, job: Job, addons: Record<string, unknown>, release: OpenRelease | undefined, record: (issue: Issue, from?: number) => void,
): Promise<void> {
  for (const invocation of job) {
    const { modulePath, group, matches, released } = invocation;
    const module = await import(pathToFileURL(invocation.moduleFile).href);
    const context = inputs(data.sources, modulePath, data.root);
    const { emit, settle } = createEmit({
      ...invocation, ...(released === undefined ? {} : { approvable: true }), record: (issue) => record(issue, released?.id),
    });
    const kind = group !== undefined ? "group" as const : matches !== undefined ? "aggregate" as const : null;
    /** Reads the invocation's own file where it has one, and else only what it names. */
    const reading = (read: (target: string) => Promise<string>) => async (target?: string): Promise<string> => {
      if (target === undefined && kind !== null) fail("read_failed", `${modulePath}: ${NAMES[kind]} must name the file to read`);
      return read(target ?? invocation.path);
    };
    try {
      // A module, or a grouping, may carry guidance and nothing to check.
      const owner = group === undefined || invocation.declaredGroup ? module : module.groups[group];
      const check = released === undefined ? owner.lint : owner.beforeRelease;
      if (typeof check !== "function") continue;
      await check({
        root: data.root,
        ...(kind === "aggregate" ? { patterns: invocation.patterns } : { path: invocation.path, pattern: invocation.pattern, captures: invocation.captures }),
        ...(group === undefined ? {} : { group }),
        ...(matches === undefined ? {} : { matches }),
        ...(released?.change === undefined ? {} : { change: released.change }),
        ...(released === undefined ? {} : { released: {
          revision: release!.revision, files: release!.files, read: reading((target) => release!.read(target, modulePath)),
          ...(released.matches === undefined ? {} : { matches: released.matches }),
        } }),
        read: reading(context.read), files: context.files, emit, addons,
      });
    } catch (cause) {
      if (cause instanceof OperationalError) throw cause;
      fail("rule_threw", `${modulePath} threw ${released === undefined ? "while linting" : "in beforeRelease on"} ${invocation.path}: ${(cause as Error).message}`);
    } finally {
      settle();
    }
  }
}
