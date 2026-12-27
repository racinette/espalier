// Contextual typing helpers for rule linters. docs/TYPES.MD "Typed linter helpers".

import type { CaptureValue } from "./match.js";
import type { Severity } from "./output.js";

/** The author-supplied portion of an issue; the runner derives the rest. */
export interface LintIssue {
  code: string;
  message: string;
  severity?: Severity;
  /** `false` forbids a marker to ignore this warning or info, or to record this error as debt. docs/TYPES.MD. */
  ignorable?: boolean;
  path?: string;
  line?: number;
  column?: number;
  metadata?: Record<string, unknown>;
}

export type EmitIssue = (issue: LintIssue) => void;

/** What a `beforeRelease` reports. */
export interface ReleaseIssue extends LintIssue {
  /**
   * Names the thing that breaks, such as one field of an API. An approval then
   * holds for that thing, whatever else changes; without it, for the files as
   * they were approved. docs/RELEASES.MD "Approval".
   */
  key?: string;
}

export type EmitReleaseIssue = (issue: ReleaseIssue) => void;
export type ListFiles = (pattern: string) => Promise<string[]>;
export type ReadFile = (path?: string) => Promise<string>;
export type AggregateReadFile = (path: string) => Promise<string>;

export interface LintContext<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
  Addons = Record<string, unknown>,
> {
  /** Absolute path to the governed project root. */
  root: string;
  path: string;
  /** The rule's declaration as authored, without `.mjs`. */
  pattern: string;
  captures: Captures;
  read: ReadFile;
  files: ListFiles;
  emit: EmitIssue;
  addons: Addons;
}

export interface LintMatch<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
> {
  path: string;
  captures: Captures;
}

export interface AggregateLintContext<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
  Addons = Record<string, unknown>,
> {
  /** Absolute path to the governed project root. */
  root: string;
  matches: LintMatch<Captures>[];
  patterns: string[];
  read: AggregateReadFile;
  files: ListFiles;
  emit: EmitIssue;
  addons: Addons;
}

/** The context of one grouping's `lint`. docs/TYPES.MD "groups". */
export interface GroupLintContext<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
  Addons = Record<string, unknown>,
> {
  /** Absolute path to the governed project root. */
  root: string;
  /** The grouping's name, as declared in `groups`. */
  group: string;
  /** The directory holding the group, with a trailing slash, or `.`; the default issue path. */
  path: string;
  /** The rule's declaration as authored, without `.mjs`. */
  pattern: string;
  /** The values of the `by` captures that every member shares. */
  captures: Partial<Captures>;
  matches: LintMatch<Captures>[];
  read: AggregateReadFile;
  files: ListFiles;
  emit: EmitIssue;
  addons: Addons;
}

export type Linter<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
  Addons = Record<string, unknown>,
> = (context: LintContext<Captures, Addons>) => void | Promise<void>;

export type AggregateLinter<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
  Addons = Record<string, unknown>,
> = (context: AggregateLintContext<Captures, Addons>) => void | Promise<void>;

export type GroupLinter<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
  Addons = Record<string, unknown>,
> = (context: GroupLintContext<Captures, Addons>) => void | Promise<void>;

/** The last release, as files: none of its code runs. docs/RELEASES.MD. */
export interface Released {
  /** The commit, for messages. */
  revision: string;
  files: ListFiles;
  /** Reads the file the check is about, or another one the release holds. */
  read: ReadFile;
}

/** The release for a check of many files, with those it matched there. */
export interface ReleasedMatches<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
> {
  revision: string;
  files: ListFiles;
  read: AggregateReadFile;
  matches: LintMatch<Captures>[];
}

/** The context of a rule's or a constraint's `beforeRelease`, once for each file that differs from the last release. */
export interface ReleaseContext<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
  Addons = Record<string, unknown>,
> extends LintContext<Captures, Addons> {
  /** How the file differs from the last release. */
  change: "added" | "modified" | "deleted";
  released: Released;
  emit: EmitReleaseIssue;
}

/** The context of an aggregate constraint's `beforeRelease`. */
export interface AggregateReleaseContext<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
  Addons = Record<string, unknown>,
> extends AggregateLintContext<Captures, Addons> {
  released: ReleasedMatches<Captures>;
  emit: EmitReleaseIssue;
}

/** The context of a grouping's or a declared group's `beforeRelease`; either side may have no matches. */
export interface GroupReleaseContext<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
  Addons = Record<string, unknown>,
> extends GroupLintContext<Captures, Addons> {
  released: ReleasedMatches<Captures>;
  emit: EmitReleaseIssue;
}

export type ReleaseCheck<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
  Addons = Record<string, unknown>,
> = (context: ReleaseContext<Captures, Addons>) => void | Promise<void>;

export type AggregateReleaseCheck<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
  Addons = Record<string, unknown>,
> = (context: AggregateReleaseContext<Captures, Addons>) => void | Promise<void>;

export type GroupReleaseCheck<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
  Addons = Record<string, unknown>,
> = (context: GroupReleaseContext<Captures, Addons>) => void | Promise<void>;

/** Supplies contextual types and returns the same ordinary linter unchanged. */
export function createLinter<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
  Addons = Record<string, unknown>,
>(linter: Linter<Captures, Addons>): Linter<Captures, Addons> {
  return linter;
}

/** Supplies contextual types and returns the same aggregate linter unchanged. */
export function createAggregateLinter<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
  Addons = Record<string, unknown>,
>(linter: AggregateLinter<Captures, Addons>): AggregateLinter<Captures, Addons> {
  return linter;
}

/** Supplies contextual types and returns the same grouping linter unchanged. */
export function createGroupLinter<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
  Addons = Record<string, unknown>,
>(linter: GroupLinter<Captures, Addons>): GroupLinter<Captures, Addons> {
  return linter;
}

/** Supplies contextual types and returns the same rule's or a constraint's `beforeRelease` unchanged. */
export function createReleaseCheck<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
  Addons = Record<string, unknown>,
>(check: ReleaseCheck<Captures, Addons>): ReleaseCheck<Captures, Addons> {
  return check;
}

/** Supplies contextual types and returns the same aggregate constraint's `beforeRelease` unchanged. */
export function createAggregateReleaseCheck<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
  Addons = Record<string, unknown>,
>(check: AggregateReleaseCheck<Captures, Addons>): AggregateReleaseCheck<Captures, Addons> {
  return check;
}

/** Supplies contextual types and returns the same grouping's `beforeRelease` unchanged. */
export function createGroupReleaseCheck<
  Captures extends Record<keyof Captures, CaptureValue> = Record<string, CaptureValue>,
  Addons = Record<string, unknown>,
>(check: GroupReleaseCheck<Captures, Addons>): GroupReleaseCheck<Captures, Addons> {
  return check;
}
