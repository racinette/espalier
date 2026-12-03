// Constraint selectors admit structurally governed candidates by filename or exported globs.
// docs/MATCHING.MD "Target selectors" and "Constraints beneath the contract".

import type { Constraint } from "./compile.js";
import { escape } from "minimatch";
import type { Segment } from "./pattern.js";
import { matchGlob } from "./files.js";
import { beneathContract, constraintCaptures, type CaptureValue, type Ownership } from "./match.js";

/** Where a file stands for a constraint beneath a recursive contract: its owner's instance. */
export type Owner = Pick<Ownership, "instance" | "holder" | "steps">;

/**
 * Only placeholders become wildcards; authored punctuation remains literal. A
 * recursive directory, `[name]+`, is one directory or more, and
 * `[name](0..)` none or more.
 */
function segmentGlob(segment: Segment): string {
  if (segment.recursive !== null) return "**";
  if (segment.repeat === true) return segment.zero === true ? "**" : "*/**";
  return segment.parts.map((part) => part.kind === "literal" ? escape(part.text) : "*").join("");
}

/**
 * The directory segments a constraint's selector is relative to, as globs:
 * those before `[...name]`. Beneath a recursive contract, with the instance a
 * file is in, the ones down to `[name]+` are that instance's own path.
 */
function originParts(constraint: Constraint, instance: string | null): string[] {
  const at = constraint.directory.findIndex((segment) => segment.recursive !== null);
  const repeated = constraint.directory.findIndex((segment) => segment.repeat === true);
  if (instance === null || repeated === -1) return constraint.directory.slice(0, at).map(segmentGlob);
  return [...instanceParts(instance), ...constraint.directory.slice(repeated + 1, at).map(segmentGlob)];
}

/** An instance's path as literal glob segments; the project root, a level of a contract there, has none. */
function instanceParts(instance: string): string[] {
  return instance === "" ? [] : instance.split("/").map((name) => escape(name));
}

/** Compiled prefix before `[...name]`, from directory segments. */
export function selectorOrigin(constraint: Constraint, instance: string | null = null): string {
  return originParts(constraint, instance).join("/");
}

/**
 * Candidate globs for selection and context. A filename-extension glob is an
 * overapproximation: `*.ts` also admits `foo.d.ts` as a glob, while the exact
 * filename selector rejects it in `constraintCaptures`. With an instance, a
 * constraint beneath a recursive contract selects within that instance alone.
 */
export function admissionGlobs(constraint: Constraint, instance: string | null = null): string[] {
  if (constraint.module.targets === null) {
    const repeated = constraint.directory.findIndex((segment) => segment.repeat === true);
    const directory = instance === null || repeated === -1
      ? constraint.directory.map(segmentGlob).join("/")
      : [...instanceParts(instance), ...constraint.directory.slice(repeated + 1).map(segmentGlob)].join("/");
    const suffix = constraint.extension === null ? "" : `.${escape(constraint.extension)}`;
    return [collapse(constraint, `${directory === "" ? "" : `${directory}/`}*${suffix}`)];
  }
  const origin = selectorOrigin(constraint, instance);
  return constraint.module.targets.map((target) => collapse(constraint, origin === "" ? target : `${origin}/${target}`));
}

// A recursive directory beside `[...name]` adds no second wildcard: two
// globstars in a row are one. Only such a constraint's globs are rewritten.
function collapse(constraint: Constraint, glob: string): string {
  if (!perInstance(constraint)) return glob;
  return glob.replace(/(^|\/)\*\*(?:\/\*\*)+(?=\/|$)/g, "$1**");
}

export function admitsTarget(constraint: Constraint, target: string, instance: string | null = null): boolean {
  return admissionGlobs(constraint, instance).some((pattern) => matchGlob(pattern, target));
}

/**
 * The captures a constraint runs with on a file, or null when it does not
 * select it. `owner` places a file beneath a recursive contract; a constraint
 * beneath one selects nothing without it.
 */
export function admitConstraint(
  constraint: Constraint,
  filePath: string,
  owner?: Owner,
): Record<string, CaptureValue> | null {
  const captures = constraintCaptures(constraint, filePath, owner);
  if (captures === null) return null;
  const instance = beneathContract(constraint, owner)?.path ?? null;
  if (!admitsTarget(constraint, filePath, instance)) return null;
  return captures;
}

/** Whether a constraint stands beneath a recursive contract, and so runs per instance. */
export function perInstance(constraint: Constraint): boolean {
  return constraint.directory.some((segment) => segment.repeat === true);
}
