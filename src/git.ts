// Reading revisions from git, for `lint --base`: the one it names, and what was
// released. docs/APPROVAL.MD "Checking against a base revision", docs/RELEASES.MD.
//
// Nothing else in espalier consults git: the repository walk is a pure
// function of the working tree. A check that asks what changed needs a
// reference state, and git is where the project keeps it.

import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";
import { fail } from "./errors.js";

/** One tracked entry at a revision: a blob, an executable blob, or a symlink. */
export interface TreeEntry {
  mode: string;
  object: string;
}

/**
 * The environment to run git in. In a linked worktree git runs a hook with `GIT_DIR` and no
 * `GIT_WORK_TREE`, and with that pair takes whatever directory it is run in for the top of the
 * worktree. A project in a folder of the repository would then be looked for at the top of the
 * revision, not be there, and seem to need no approval. Where the repository found from `root` is
 * the one `GIT_DIR` names, git is left to find it, and its top with it.
 */
function environment(root: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  if (env.GIT_DIR === undefined || env.GIT_WORK_TREE !== undefined) return env;
  const { GIT_DIR: named, ...without } = env;
  const found = spawnSync("git", ["-C", root, "rev-parse", "--absolute-git-dir"], { encoding: "utf8", env: without });
  if (found.status !== 0) return env;
  try { return realpathSync(found.stdout.trim()) === realpathSync(path.resolve(named!)) ? without : env; } catch { return env; }
}

function git(root: string, args: string[], input?: string | Buffer): Buffer {
  const result = spawnSync("git", ["-C", root, ...args], {
    input,
    maxBuffer: 1024 * 1024 * 1024,
    env: environment(root),
  });
  if (result.error) {
    fail("base_unreadable", `git could not be run to read the base: ${result.error.message}`, { args });
  }
  if (result.status !== 0) {
    fail("base_unreadable", `git ${args[0]} failed: ${result.stderr.toString("utf8").trim()}`, { args });
  }
  return result.stdout;
}

/** The commit a revision names, or a failure naming the revision. */
export function resolveRevision(root: string, revision: string): string {
  const spawned = spawnSync("git", ["-C", root, "rev-parse", "--verify", "--quiet", `${revision}^{commit}`], { encoding: "utf8", env: environment(root) });
  if (spawned.error) fail("base_unreadable", `git could not be run to read the base: ${spawned.error.message}`, { revision });
  if (spawned.status !== 0) {
    fail("base_unreadable", `${revision} is not a commit in the git repository at ${root}`, { revision });
  }
  return spawned.stdout.trim();
}

/** The commit two others last had in common, or null when the clone holds none. */
export function mergeBase(root: string, one: string, other: string): string | null {
  const spawned = spawnSync("git", ["-C", root, "merge-base", one, other], { encoding: "utf8", env: environment(root) });
  return spawned.status === 0 ? spawned.stdout.trim() : null;
}

/** Whether a commit is in the history of another, itself included. */
export function contains(root: string, commit: string, ancestor: string): boolean {
  return spawnSync("git", ["-C", root, "merge-base", "--is-ancestor", ancestor, commit], { env: environment(root) }).status === 0;
}

/** Whether a clone lacks part of its history, and so may lack what it does not find. */
export function isShallow(root: string): boolean {
  return git(root, ["rev-parse", "--is-shallow-repository"]).toString("utf8").trim() === "true";
}

/** The commit of the nearest tag matching a pattern in the history of `HEAD`, or null when none is there. */
export function nearestTag(root: string, pattern: string): string | null {
  if (git(root, ["tag", "--merged", "HEAD", "--list", pattern]).toString("utf8").trim() === "") return null;
  const tag = git(root, ["describe", "--tags", "--abbrev=0", "--match", pattern, "HEAD"]).toString("utf8").trim();
  return resolveRevision(root, `refs/tags/${tag}`);
}

/** The one pattern the version tags of a repository follow, such as `v*`; null where none or several do. */
export function tagPattern(root: string): string | null {
  const spawned = spawnSync("git", ["-C", root, "tag", "--list"], { encoding: "utf8", env: environment(root) });
  if (spawned.status !== 0) return null;
  const prefixes = new Set(spawned.stdout.split("\n").flatMap((tag) => /^(.*?)\d+(?:\.\d+)+/.exec(tag)?.[1] ?? []));
  return prefixes.size === 1 ? `${[...prefixes][0]!}*` : null;
}

/** The git repository toplevel and the prefix from toplevel to `root` (with trailing slash when nested). */
export function repoLocation(root: string): { toplevel: string; prefix: string } {
  const [toplevel, prefix = ""] = git(root, ["rev-parse", "--show-toplevel", "--show-prefix"]).toString("utf8").split("\n");
  return { toplevel: toplevel!, prefix };
}

/**
 * Every tracked file under `subpath` (relative to `root`) at a commit, by path
 * relative to `root`. Submodules are another repository's business and are left out.
 */
export function listTree(root: string, commit: string, subpath = "."): Map<string, TreeEntry> {
  const entries = new Map<string, TreeEntry>();
  for (const line of git(root, ["ls-tree", "-r", "-z", commit, "--", subpath]).toString("utf8").split("\0")) {
    if (line === "") continue;
    const tab = line.indexOf("\t");
    const [mode, type, object] = line.slice(0, tab).split(" ");
    if (type !== "blob") continue;
    entries.set(line.slice(tab + 1), { mode: mode!, object: object! });
  }
  return entries;
}

/** The contents of objects, read in one batch. */
export function readObjects(root: string, objects: string[]): Map<string, Buffer> {
  const contents = new Map<string, Buffer>();
  const wanted = [...new Set(objects)];
  if (wanted.length === 0) return contents;
  const output = git(root, ["cat-file", "--batch"], `${wanted.join("\n")}\n`);
  let at = 0;
  for (const object of wanted) {
    const end = output.indexOf(0x0a, at);
    const header = output.subarray(at, end).toString("utf8").split(" ");
    if (header[1] === "missing") fail("base_unreadable", `git has no object ${object}`, { object });
    const size = Number(header[2]);
    contents.set(object, output.subarray(end + 1, end + 1 + size));
    at = end + 1 + size + 1;
  }
  return contents;
}

/**
 * Reads objects one by one, each when it is asked for, from one git process
 * that the first read starts. A release may be large, and a rule reads little of it.
 */
export class ObjectReader {
  private process: ChildProcessWithoutNullStreams | null = null;
  private readonly waiting: { resolve(contents: string): void; reject(cause: Error): void }[] = [];
  private chunks: Buffer[] = [];
  private held = 0;
  /** Bytes to hold before there is anything to answer with. */
  private wanted = 1;

  constructor(private readonly root: string) {}

  read(object: string): Promise<string> {
    if (this.process === null) {
      this.process = spawn("git", ["-C", this.root, "cat-file", "--batch"], { env: environment(this.root) });
      const stop = (reason: string): void => { for (const { reject } of this.waiting.splice(0)) reject(new Error(reason)); };
      this.process.on("error", (cause) => stop(cause.message));
      this.process.on("close", () => stop("git ended before it answered"));
      this.process.stdin.on("error", () => { /* `close` says it */ });
      this.process.stderr.resume();
      this.process.stdout.on("data", (chunk: Buffer) => { this.chunks.push(chunk); this.held += chunk.length; this.answer(); });
    }
    return new Promise((resolve, reject) => {
      this.waiting.push({ resolve, reject });
      this.process!.stdin.write(`${object}\n`);
    });
  }

  private answer(): void {
    while (this.held >= this.wanted && this.waiting.length > 0) {
      const all = Buffer.concat(this.chunks);
      const keep = (from: number, wanted: number): void => { this.chunks = [all.subarray(from)]; this.held = all.length - from; this.wanted = wanted; };
      const end = all.indexOf(0x0a);
      if (end === -1) { keep(0, all.length + 1); return; }
      const [object, type, size] = all.subarray(0, end).toString("utf8").split(" ");
      if (type !== "blob") {
        this.waiting.shift()!.reject(new Error(`git has no file ${object}`));
        keep(end + 1, 1);
        continue;
      }
      const next = end + 1 + Number(size) + 1;
      if (all.length < next) { keep(0, next); return; }
      this.waiting.shift()!.resolve(all.subarray(end + 1, next - 1).toString("utf8"));
      keep(next, 1);
    }
  }

  close(): void { this.process?.kill(); }
}

/**
 * The object id each working-tree file would have, with the repository's own
 * filters applied, so a line-ending conversion is not mistaken for an edit.
 * Paths given on stdin are read from the top level, unlike arguments, so git
 * runs there and a root nested in its repository prefixes its own paths.
 */
export function hashFiles(root: string, paths: string[]): Map<string, string> {
  const hashes = new Map<string, string>();
  if (paths.length === 0) return hashes;
  const [top, prefix = ""] = git(root, ["rev-parse", "--show-toplevel", "--show-prefix"]).toString("utf8").split("\n");
  const output = git(top!, ["hash-object", "--stdin-paths"], `${paths.map((file) => prefix + file).join("\n")}\n`).toString("utf8").trim().split("\n");
  paths.forEach((file, index) => hashes.set(file, output[index]!));
  return hashes;
}

/**
 * Top-level entries of the working tree that git ignores, such as build
 * output. A base revision's modules may import them, as a package importing
 * itself by name reaches its own `dist/`, and git never has them.
 */
export function ignoredEntries(root: string): string[] {
  const output = git(root, ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"]).toString("utf8");
  return [...new Set(output.split("\0").filter(Boolean).map((entry) => entry.replace(/\/$/, "")).filter((entry) => !entry.includes("/")))];
}

/** Every file of the working tree that git tracks or would, by path from `root`. */
export function workingFiles(root: string): string[] {
  return git(root, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"]).toString("utf8").split("\0").filter(Boolean);
}
