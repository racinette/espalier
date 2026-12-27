// The parts of the lint context that both the runner and the API build.
//
// `emit` lives here rather than inside `lint` because docs/API.MD promises that
// a rule tested through `runRule` fails for the same reason and with the same
// code it would fail for in production. Two implementations of that validation
// would make the promise a coincidence.

import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { fail } from "./errors.js";
import type { CaptureValue } from "./match.js";
import type { Issue, Severity } from "./output.js";

const SEVERITIES = new Set<Severity>(["error", "warning", "info"]);

/** Normalizes a repo-relative path and rejects anything outside the repository. */
export function within(target: unknown, whose: string): string {
  if (typeof target !== "string" || target === "") {
    fail("invalid_issue_path", `${whose}: path must be a non-empty string`);
  }
  if (path.isAbsolute(target)) {
    fail("invalid_issue_path", `${whose}: "${target}" is absolute; paths are repository-relative`);
  }
  const normalized = path.posix.normalize(target.split(path.sep).join("/"));
  if (normalized === ".." || normalized.startsWith("../")) {
    fail("invalid_issue_path", `${whose}: "${target}" escapes the repository`);
  }
  return normalized;
}

export interface EmitOptions {
  /** Espalier-relative module path, or null when the caller has none. */
  modulePath: string | null;
  pattern: string;
  path: string;
  captures: Record<string, CaptureValue>;
  /** The module's `rule` text, or null when the caller suppressed it. */
  guidance: string | null;
  description?: string | null;
  referenceImplementation?: string | null;
  /** The grouping that is running, recorded on every issue it emits. */
  group?: string;
  /** A `beforeRelease` is running, whose findings a person may approve and a marker may not ignore. */
  approvable?: true;
  record: (issue: Issue) => void;
}

/**
 * `emit` holds what one invocation reports until `settle` records it, so a
 * repeat that forbids ignoring a finding can still mark the first occurrence:
 * identity leaves `ignorable` out, and the non-ignorable copy wins. Call
 * `settle` once the invocation ends, whether it returned or threw; anything
 * emitted after that is recorded as it arrives.
 */
export function createEmit(options: EmitOptions): { emit: (raw: unknown) => void; settle: () => void } {
  const whose = options.modulePath ?? "rule";
  const seen = new Map<string, Issue[]>();
  let held: Issue[] | null = [];

  const emit = (raw: unknown): void => {
    if (raw === null || typeof raw !== "object") {
      fail("invalid_issue", `${whose}: emit expects an issue object`);
    }
    const issue = raw as Record<string, unknown>;

    if (typeof issue["code"] !== "string" || issue["code"] === "") {
      fail("invalid_issue", `${whose}: an issue needs a string \`code\``);
    }
    if (typeof issue["message"] !== "string") {
      fail("invalid_issue", `${whose}: an issue needs a string \`message\``);
    }

    const severity = issue["severity"] ?? "error";
    if (typeof severity !== "string" || !SEVERITIES.has(severity as Severity)) {
      fail("invalid_issue", `${whose}: severity must be error, warning or info`);
    }
    const ignorable = issue["ignorable"] === undefined ? true : issue["ignorable"];
    if (typeof ignorable !== "boolean") {
      fail("invalid_issue", `${whose}: ignorable must be true or false`);
    }

    // Only an approval is recognized by it, and nothing a `lint` finds is
    // approved, so a rule that names one there expects what does not happen.
    const name = issue["key"];
    if (name !== undefined && options.approvable === undefined) {
      fail("invalid_issue", `${whose}: \`key\` belongs to a finding of a beforeRelease, where an approval is recognized by it; a lint reports what it finds in every run`);
    }
    if (name !== undefined && (typeof name !== "string" || name === "")) {
      fail("invalid_issue", `${whose}: key must be a nonempty string that names what breaks`);
    }

    // The target may be any path inside the repository — governed, declared,
    // existing or not. The file that has to change is often one the espalier
    // has not described yet.
    const attachedTo = issue["path"] === undefined ? options.path : within(issue["path"], whose);

    const normalized: Issue = {
      path: attachedTo,
      code: issue["code"],
      message: issue["message"],
      severity: severity as Severity,
      rule: options.modulePath,
      pattern: options.pattern,
      captures: options.captures,
      line: typeof issue["line"] === "number" ? issue["line"] : null,
      column: typeof issue["column"] === "number" ? issue["column"] : null,
      metadata: (issue["metadata"] ?? {}) as Record<string, unknown>,
      guidance: options.guidance,
      description: options.description,
      referenceImplementation: options.referenceImplementation,
      ...(options.group === undefined ? {} : { group: options.group }),
      // An error can be recorded as debt unless the rule says otherwise; a
      // beforeRelease's never can, which `approvable` says already.
      ...(ignorable && (options.approvable === undefined || severity === "error") ? {} : { ignorable: false as const }),
      ...(options.approvable === undefined ? {} : { approvable: true as const }),
      ...(name === undefined ? {} : { key: name }),
    };
    // The context fixes rule identity, pattern and captures. Only emitted
    // fields vary; compare metadata structurally without serializing it.
    const key = JSON.stringify([
      normalized.path, normalized.code, normalized.message, normalized.severity,
      normalized.line, normalized.column, normalized.key,
    ]);
    const previous = seen.get(key);
    const prior = previous?.find((candidate) =>
      Object.is(candidate.line, normalized.line) &&
      Object.is(candidate.column, normalized.column) &&
      isDeepStrictEqual(candidate.metadata, normalized.metadata));
    // A repeat that forbids ignoring the finding marks the first occurrence
    // while it is still held; one arriving after that, too late to mark it,
    // is recorded so that it is not lost.
    if (prior !== undefined) {
      if (normalized.ignorable !== false || prior.ignorable === false) return;
      if (held !== null) { prior.ignorable = false; return; }
      previous!.splice(previous!.indexOf(prior), 1);
    }
    if (previous === undefined) seen.set(key, [normalized]);
    else previous.push(normalized);
    if (held === null) options.record(normalized);
    else held.push(normalized);
  };

  const settle = (): void => {
    const pending = held ?? [];
    held = null;
    for (const issue of pending) options.record(issue);
  };

  return { emit, settle };
}
