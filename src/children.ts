// Where one espalier's authority ends. docs/CONFIG.MD "Nested espaliers".

import path from "node:path";
import { CONFIG_FILENAME } from "./config.js";
import { ignores, type IgnoreRule } from "./ignore.js";

/**
 * The child espaliers directly below this root: every directory holding a
 * config of its own that `ignore` does not match.
 *
 * `ignore` is consulted first, and demotes a config to plain content. That is
 * what a repository storing configs as data needs — this one keeps sixty under
 * `fixtures/` — and it is the only way to say a config is not a boundary.
 *
 * One boundary deep is all a run ever sees. A config inside a child belongs to
 * that child's run, which finds it the same way, so the recursion rather than
 * this function is what gives nesting its depth.
 */
export function findChildren(
  candidates: string[],
  configRelative: string,
  ignoreRules: IgnoreRule[],
): string[] {
  const found: string[] = [];

  for (const candidate of candidates) {
    if (!isBoundary(candidate, configRelative, ignoreRules)) continue;

    const at = path.dirname(candidate);
    // Candidates are sorted, so a child is always seen before its own children.
    if (found.some((child) => at === child || at.startsWith(`${child}/`))) continue;

    found.push(at);
  }

  return found;
}

/**
 * Whether one candidate file is a config that marks a boundary: named
 * `espalier.config.yaml`, not this espalier's own, not ignored, and not in the
 * root directory itself, where it is reachable only when `--config` named a
 * file by another name and there is no subtree to give up. `findChildren` and
 * `isDelegated` in `repository.ts` both decide through it.
 */
export function isBoundary(candidate: string, configRelative: string, ignoreRules: IgnoreRule[]): boolean {
  if (candidate === configRelative) return false;
  if (path.basename(candidate) !== CONFIG_FILENAME) return false;
  if (ignores(ignoreRules, candidate)) return false;
  return path.dirname(candidate) !== ".";
}
