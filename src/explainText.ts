// The human layout for `espalier explain`. docs/cli/explain/README.MD "Human layout".
//
// Separate from output.ts so the formatter stays a formatter, and separate from
// explain.ts so the answer is built once and encoded twice. The payload here is
// exactly what `--format jsonl` emits; nothing is computed for one format that
// the other does not get.

import type { Protection } from "./protection.js";
import type { CaptureValue, RecursiveStep } from "./match.js";
import type { Segment } from "./pattern.js";
import { drawMap, marksLegend, maskLegend, type MapEntry, type QuotedName, readInside } from "./render.js";

/** Descriptions align here, on every line that has one. */
const COLUMN = 41;
/** A section rule is padded to this. */
const SECTION = 70;
/** Composed prose wraps here and is indented two, so nothing exceeds 80. */
const WIDTH = 78;

export interface ConstraintAnswer {
  name: string;
  rule: string;
  /** Contributing layers, ordered base to local (present when `extends` is set). */
  layers?: string[];
  patterns: string[];
  description: string;
  guidance: string;
  referenceImplementation: string | null;
  captures?: Record<string, CaptureValue>;
  aggregate?: true;
  targets?: string[];
}

/** One declared group: a module at the rule's name with the grouping's captures written in. */
export interface DeclaredGroupAnswer {
  rule: string;
  /** Contributing layers for the owning rule, ordered base to local (present when `extends` is set). */
  layers?: string[];
  pattern: string;
  captures: Record<string, string>;
  description: string | null;
  guidance: string;
  /** Present when the declaration narrows its rule and does not admit the explained file. docs/INSTANCES.MD "Narrowing a group". */
  outside?: true;
}

/** One grouping a rule declares, as `explain` reports it. */
export interface GroupAnswer {
  name: string;
  by: string[];
  description: string | null;
  guidance: string;
  /** Every group must be declared. docs/INSTANCES.MD "Abstract groupings". */
  abstract?: true;
  /** Its old groups do not change. */
  appendOnly?: true;
  /** The group a file belongs to; absent in a prefix answer, where no file is in hand. */
  captures?: Record<string, CaptureValue>;
  /** In a prefix answer, every declared group of this grouping. */
  instances?: DeclaredGroupAnswer[];
  /** In a file answer, the declaration of the file's group, when it has one. */
  instance?: DeclaredGroupAnswer;
}

/** An append-only collection a path is in: what its member is, and the module that says so. docs/LOCKS.MD "Append-only collections". */
export interface AppendOnlyAnswer { unit: "file" | "directory" | "group"; by: string }

export interface RuleAnswer {
  inherited?: Array<Omit<InheritedAnswer, "captures">>;
  groups?: GroupAnswer[];
  /** Every match must be a declared instance. docs/INSTANCES.MD. */
  abstract?: true;
  /** A pattern whose old matches do not change. */
  appendOnly?: true;
  /** The setting of the rule's module, when it is not open. */
  protection?: Protection;
  path: string;
  pattern: string;
  rule: string;
  /** Contributing layers, ordered base to local (present when `extends` is set). */
  layers?: string[];
  description: string | null;
  guidance: string;
  referenceImplementation: string | null;
  required: boolean;
}

/**
 * Where a directory stands beneath a recursive contract, as `explain` reports
 * it: with `requiresNothing` when the contract requires no file in an
 * instance, so nothing says an instance needs its files.
 */
export type RecursiveAnswer = RecursiveStep & { requiresNothing?: true };

export interface PrefixAnswer {
  kind: "explanation";
  prefix: string;
  /** The espalier that answered, or null for the one the command loaded. */
  espalier?: string | null;
  /** Contributing layers for this directory module, ordered base to local (present when `extends` is set). */
  layers?: string[];
  description: string | null;
  body: string;
  /** For a named instance directory, its contract, e.g. \`[group]/\`; its guidance is the contract's to state. */
  instanceOf?: string;
  /** Beneath a recursive contract: the contract, and whether this is an instance or a path directory. */
  recursive?: RecursiveAnswer;
  /** The directory module's reference implementation, a directory its directory matches. docs/TYPES.MD. */
  referenceImplementation: string | null;
  /** The setting of its rules, and which module decided it; absent for the open default. docs/LOCKS.MD. */
  protection?: Protection;
  protectedBy?: string;
  /** The same for its files, which a declared group or a directory may decide apart from the rule. */
  files?: { protection: Protection; protectedBy: string };
  /** The append-only collections it is held by, the smallest member first. */
  appendOnly?: AppendOnlyAnswer[];
  captures: Record<string, CaptureValue>;
  rules: RuleAnswer[];
  /** The same subtree `build` draws, as data. */
  map: MapEntry[] | null;
  closedSet: string | null;
  /** Child espaliers inside the subtree, relative to the prefix. */
  governed: string[];
  constraints: ConstraintAnswer[];
}

export interface InheritedAnswer {
  rule: string; pattern: string; captures: Record<string, CaptureValue>; guidance: string; description: string | null;
}

export interface OwnedAnswer {
  inherited?: InheritedAnswer[];
  groups?: GroupAnswer[];
  /** The owner is abstract and this path is not declared. docs/INSTANCES.MD. */
  abstract?: true;
  /** The setting of its rules, and which module decided it; absent for the open default. docs/LOCKS.MD. */
  protection?: Protection;
  protectedBy?: string;
  /** The same for its files, which a declared group or a directory may decide apart from the rule. */
  files?: { protection: Protection; protectedBy: string };
  /** The append-only collections it is held by, the smallest member first. */
  appendOnly?: AppendOnlyAnswer[];
  kind: "explanation";
  path: string;
  /** The espalier that answered, or null for the one the command loaded. */
  espalier?: string | null;
  /** Beneath a recursive contract: the contract, the instance the file occupies, and what declares it. */
  recursive?: RecursiveAnswer;
  rule: string;
  /** Contributing layers for the owning rule, ordered base to local (present when `extends` is set). */
  layers?: string[];
  pattern: string;
  captures: Record<string, CaptureValue>;
  description: string | null;
  guidance: string;
  referenceImplementation: string | null;
  constraints: ConstraintAnswer[];
}

export interface UndeclaredAnswer {
  kind: "explanation";
  path: string;
  /** The espalier that answered, or null for the one the command loaded. */
  espalier?: string | null;
  rule: null;
  pattern: null;
  captures: Record<string, CaptureValue>;
  recognized: string | null;
  declared: string[];
  constraints: [];
}

export interface UngovernedAnswer {
  kind: "explanation";
  path: string;
  /** The espalier that answered, or null for the one the command loaded. */
  espalier?: string | null;
  /**
   * `"ignore"`, `"espalier"`, `"child"`, or the repo-relative path of the
   * external ignore file whose pattern hid it.
   */
  ignoredBy: string;
  rule: null;
  pattern: null;
  captures: Record<string, CaptureValue>;
  constraints: [];
}

export type Explanation = PrefixAnswer | OwnedAnswer | UndeclaredAnswer | UngovernedAnswer;

export function isPrefixAnswer(answer: Explanation): answer is PrefixAnswer {
  return "prefix" in answer;
}

/**
 * `name` in a fixed column, followed by whatever comes after it.
 *
 * `padEnd` does nothing once the name is already at the column width, which
 * runs the two together with no separator at all — and a path deep enough to
 * overflow the column is exactly the path a reader most needs told apart from
 * its description. Two spaces is the minimum the rest of the layout uses.
 */
function column(name: string, width: number): string {
  return name.length >= width ? `${name}  ` : name.padEnd(width);
}

function head(name: string, description: string | null): string {
  return description === null ? name : column(name, COLUMN) + description;
}

function section(title: string): string {
  const opening = `── ${title} `;
  return opening + "─".repeat(Math.max(0, SECTION - opening.length));
}

function wrap(text: string, indent = "  "): string {
  const lines: string[] = [];
  let current = "";

  for (const word of text.split(/\s+/).filter((entry) => entry !== "")) {
    const candidate = current === "" ? word : `${current} ${word}`;
    if (candidate.length <= WIDTH) {
      current = candidate;
    } else {
      if (current !== "") lines.push(current);
      current = word;
    }
  }

  if (current !== "") lines.push(current);
  return lines.map((line) => indent + line).join("\n");
}

function describeCaptures(captures: Record<string, CaptureValue>, indent: string): string[] {
  return Object.entries(captures).map(
    ([name, value]) =>
      `${indent}${name} = ${Array.isArray(value) ? `[${value.join(", ")}]` : `"${value}"`}`,
  );
}

/**
 * Labelled rows, such as `Owned by` and `Locked by`, with their values in one
 * column: the widest label present sets it. Returns the lines and the column,
 * so continuation lines can align with the values.
 */
function labelled(rows: ReadonlyArray<readonly [label: string, value: string] | null>): { lines: string[]; column: number } {
  const present = rows.filter((row) => row !== null);
  const width = Math.max(...present.map(([label]) => label.length));
  return { lines: present.map(([label, value]) => `  ${label.padEnd(width)}  ${value}`), column: width + 4 };
}

/** The lock, the freeze and the append-only collections an answer reports, as labelled rows. docs/LOCKS.MD. */
function protections(answer: Pick<OwnedAnswer, "protection" | "protectedBy" | "files" | "appendOnly">): Array<readonly [string, string] | null> {
  return [
    answer.protection !== undefined && answer.protection !== "open" ? ["Locked by", answer.protectedBy!] : null,
    answer.files?.protection === "frozen" ? ["Frozen by", answer.files.protectedBy] : null,
    ...(answer.appendOnly ?? []).map(({ unit, by }): readonly [string, string] => ["Append-only", `${by}: once on the main branch, this ${unit === "file" ? "file does not change; add a new one" : `${unit} takes no change and no new file; add a new ${unit}`}`]),
  ];
}

/** The rule and reference-implementation blocks a rule and constraint share. */
function body(
  guidance: string,
  referenceImplementation: string | null,
): string[] {
  const blocks: string[] = [];
  if (guidance !== "") {
    blocks.push(`  Guidance\n${guidance.split("\n").map((line) => `    ${line}`).join("\n")}`);
  }
  if (referenceImplementation !== null) {
    blocks.push(
      `  Reference implementation\n    ${referenceImplementation}`,
    );
  }
  return blocks;
}

/** The groupings a rule declares, and for a file, which group it is in. */
function groupBlocks(groups: GroupAnswer[], concise: boolean): string[] {
  return groups.map((group) => {
    const by = group.by.length === 0 ? "the directory" : group.by.join(", ");
    const lines = [`  Grouped as ${group.name} by ${by}${group.abstract ? ", every group declared" : ""}${group.appendOnly ? ", append-only" : ""}${group.description === null ? "" : `  ${group.description}`}`];
    if (group.captures !== undefined) lines.push(...describeCaptures(group.captures, " ".repeat(12)));
    if (!concise && group.guidance !== "") lines.push("", ...group.guidance.split("\n").map((line) => `    ${line}`));
    if (group.instance !== undefined) {
      lines.push("", `  Declared as ${group.instance.pattern}${group.instance.description === null ? "" : `  ${group.instance.description}`}`);
      if (!concise && group.instance.guidance !== "") lines.push("", ...group.instance.guidance.split("\n").map((line) => `    ${line}`));
      if (group.instance.outside === true) {
        lines.push("", "  Outside: the declaration narrows its rule and does not admit this file (outside_declared_group)");
      }
    }
    if (group.abstract && group.captures !== undefined && group.instance === undefined) {
      lines.push("", "  Undeclared: this group must be declared; see `espalier help instances`");
    }
    for (const instance of group.instances ?? []) {
      lines.push(`    Declared ${instance.pattern}${instance.description === null ? "" : `  ${instance.description}`}`);
    }
    return lines.join("\n");
  });
}

function constraintBlocks(
  constraints: ConstraintAnswer[],
  applying: string,
  concise: boolean,
): string[] {
  if (constraints.length === 0) return [];
  if (concise) {
    const lines = [
      "  Constraints:",
      ...constraints.map((constraint) => `    ${constraint.name}  ${constraint.rule}`),
    ];
    return [lines.join("\n")];
  }
  const blocks = [section(`Constraints applying ${applying}`)];

  for (const constraint of constraints) {
    // No captures here, unlike the owning rule's block. A constraint's captures
    // are the directory segments of the path the reader just typed; repeating
    // them back is noise. `--format jsonl` carries them for anything that wants
    // them.
    blocks.push(
      [
        `  ${column(constraint.name, COLUMN - 2)}${constraint.patterns.join(", ")}`,
        ...(constraint.layers === undefined ? [] : [`    Layer  ${constraint.layers.join(" + ")}`]),
        ...constraint.guidance.split("\n").map((line) => `    ${line}`),
      ].join("\n"),
    );
  }

  return blocks;
}

/**
 * How an instance is declared: in its directory module, or, where it has
 * none, by the rules an overlay writes inside it.
 * docs/INSTANCES.MD "Declaring a directory".
 */
const declaredIn = (by: string): string => by.endsWith("/") ? `declared by the rules in ${by}` : `declared in ${by}`;

/**
 * Whether a directory beneath a recursive contract is an instance of it, and
 * what makes it one, or a path directory. docs/cli/explain/README.MD "A prefix".
 */
function stepLine(step: RecursiveAnswer, prefix: string): string {
  // A contract that requires no file gives an instance nothing to complete.
  const needs = step.requiresNothing === true ? "; none of them is required" : ", which then needs every file the contract requires";
  // One of the contract's children that leads back to it.
  // docs/cli/explain/README.MD "Beneath a recursive directory".
  if (step.child !== undefined) {
    const lead = `A directory of ${step.child}, which leads back to ${step.contract}`;
    if (step.level === true) {
      return step.instance === null
        ? `${lead}: a level of it as well, which becomes an instance once it holds one of the contract's files.`
        : `${lead}: a level of it as well, and an instance of it, occupied by the contract's files.`;
    }
    const where = step.instance === null ? "It lies in a path directory." : `It lies in the instance ${step.instance}.`;
    return `${lead}: each directory beneath it that it does not name is a level of the contract again. ${where}`;
  }
  if (step.parent !== undefined && step.parent === prefix) {
    return step.instance === null
      ? `The directory holding ${step.contract}, and its level of depth zero: it becomes an instance once it holds one of the contract's files${needs}.`
      : step.declaredBy !== null
        ? `The directory holding ${step.contract}, and its level of depth zero: an instance of it, ${declaredIn(step.declaredBy)}${step.requiresNothing === true ? "; none of the contract's files is required" : ", which needs every file the contract or its own refinements require"}.`
        : `The directory holding ${step.contract}, and its level of depth zero: an instance of it, occupied by the contract's files.`;
  }
  if (step.parent !== undefined && step.instance === null) {
    return `Inside ${step.parent || "./"}, the level of depth zero of ${step.contract}, which becomes an instance once it holds one of the contract's files.`;
  }
  if (step.instance === null) {
    // Nothing of the contract's is required in it, though a declared instance
    // inside it may be.
    return step.requiresNothing === true
      ? `A path directory of ${step.contract}: it becomes an instance once it holds one of the contract's files${needs}.`
      : `A path directory of ${step.contract}: none of the contract's files is required in it, and it becomes an instance once it holds one${needs}.`;
  }
  const own = step.instance === prefix;
  const why = step.declaredBy !== null ? declaredIn(step.declaredBy) : "occupied by the contract's files";
  return own
    ? `An instance of ${step.contract}, ${why}.`
    : `Inside the instance ${step.instance} of ${step.contract}, ${why}.`;
}

export function renderExplanation(answer: Explanation, concise = false): string {
  const blocks: string[] = [];

  // Which espalier is speaking, before what it says. Only ever present in a
  // repository with children, and the answer for a path does not depend on the
  // directory the command ran in — so this names the espalier, not the caller.
  const answeredBy =
    answer.espalier === null || answer.espalier === undefined
      ? null
      : `  Answered by  ${answer.espalier}`;

  if (isPrefixAnswer(answer)) {
    const shown = answer.prefix === "" ? "./" : answer.prefix;
    blocks.push(head(shown, answer.description));
    if (answeredBy !== null) blocks.push(answeredBy);
    if (answer.recursive !== undefined) blocks.push(wrap(stepLine(answer.recursive, answer.prefix)));
    else if (answer.instanceOf !== undefined) blocks.push(`  An instance of ${answer.instanceOf}`);
    const protectedBy = labelled([
      answer.layers === undefined ? null : ["Layer", answer.layers.join(" + ")],
      ...protections(answer),
    ]).lines;
    if (protectedBy.length > 0) blocks.push(protectedBy.join("\n"));
    if (!concise && answer.body !== "") blocks.push(answer.body);
    blocks.push(...body("", answer.referenceImplementation));
    if (concise && Object.keys(answer.captures).length > 0) {
      blocks.push(["  Captures:", ...describeCaptures(answer.captures, "    ")].join("\n"));
    }

    // The map `build` draws, from the same code and to the same width less
    // this indent. docs/cli/explain/README.MD "A prefix".
    if (answer.map !== null && answer.map.length > 0) {
      // The prefix's own freeze is stated above, so the map marks only where they change.
      const root = answer.files?.protection === "frozen";
      blocks.push(
        [
          "  Declared here:",
          ...drawMap(answer.map, WIDTH + 2 - 4, root).map((line) => `    ${line}`.trimEnd()),
        ].join("\n"),
      );
      const map = answer.map;
      const quoted = (segment: Segment): QuotedName | undefined => {
        const entry = map.find((each) => each.segment === segment);
        return entry === undefined ? undefined : { directory: entry.path.endsWith("/"), example: entry.example ?? null };
      };
      for (const legend of [marksLegend(answer.map, root), maskLegend(answer.map.map((entry) => entry.segment), quoted)]) {
        // A legend that is a list wraps item by item, each under its own text.
        if (legend !== null) blocks.push(legend.split("\n").map((line) => line.startsWith("- ") ? `  - ${wrap(line.slice(2), "    ").trimStart()}` : wrap(line)).join("\n"));
      }
    }

    if (answer.closedSet !== null) blocks.push(wrap(answer.closedSet));

    if (answer.governed.length > 0) {
      blocks.push(
        [
          "  Governed elsewhere:",
          ...answer.governed.map((name) => `    ${name}`),
          "",
          `  ${readInside(answer.governed.length)}`,
        ].join("\n"),
      );
    }

    if (!concise) {
      for (const rule of answer.rules) {
        blocks.push(section(rule.path));
        if (rule.description !== null) blocks.push(`  ${rule.description}`);
        if (rule.layers !== undefined) blocks.push(`  Layer  ${rule.layers.join(" + ")}`);
        blocks.push(
          ...body(rule.guidance, rule.referenceImplementation),
          ...groupBlocks(rule.groups ?? [], false),
        );
      }
    }

    blocks.push(...constraintBlocks(answer.constraints, `under ${shown}`, concise));
    return `${blocks.join("\n\n")}\n`;
  }

  if ("ignoredBy" in answer) {
    const reason =
      {
        ".espalierignore": "Excluded by a pattern in .espalierignore.",
        worktree: "This path belongs to a linked Git worktree. Run Espalier inside that worktree.",
        espalier: "Invisible unconditionally: espalier does not report on its own machinery.",
        child: "Inside an espalier of its own, which is what answers for this path.",
      }[answer.ignoredBy] ??
      // Anything else is the external ignore file that removed the path from
      // the repository Espalier receives as input.
      `Not visible to espalier because of a pattern from ${answer.ignoredBy}.`;
    const whose = answeredBy === null ? "" : `${answeredBy}\n\n`;
    return `${answer.path} is not governed by espalier.\n\n${whose}  ${reason}\n`;
  }

  if (answer.rule === null) {
    blocks.push(`${answer.path} is not declared.`);
    if (answeredBy !== null) blocks.push(answeredBy);

    if (answer.recognized === null) {
      blocks.push("  The espalier recognizes nothing on this path.");
    } else {
      const lines = [
        `  The espalier recognizes ${answer.recognized}/`,
        ...describeCaptures(answer.captures, "    "),
      ];
      if (answer.declared.length > 0) {
        lines.push("  Declared there:", ...answer.declared.map((entry) => `    ${entry}`));
      }
      blocks.push(lines.join("\n"));
    }

    return `${blocks.join("\n\n")}\n`;
  }

  blocks.push(head(answer.path, answer.description));
  if (answeredBy !== null) blocks.push(answeredBy);
  const owner = labelled([
    ["Owned by", answer.rule.replace(/\.mjs$/, "")],
    answer.layers === undefined ? null : ["Layer", answer.layers.join(" + ")],
    answer.recursive?.instance != null
      ? ["Instance", `${answer.recursive.instance || "./"}${answer.recursive.declaredBy === null ? "" : `, ${declaredIn(answer.recursive.declaredBy)}`}`]
      : null,
    answer.abstract === true ? ["Undeclared", "the contract is abstract; declare this path, or see `espalier help instances`"] : null,
    ...protections(answer),
  ]);
  blocks.push(
    [
      owner.lines[0]!,
      ...describeCaptures(answer.captures, " ".repeat(owner.column)),
      ...owner.lines.slice(1),
    ].join("\n"),
  );
  blocks.push(
    ...body(concise ? "" : answer.guidance, answer.referenceImplementation),
    ...(answer.inherited ?? []).flatMap((base) => [
      `  Inherits ${base.rule}`,
      ...body(concise ? "" : base.guidance, null),
    ]),
    ...groupBlocks(answer.groups ?? [], concise),
  );
  blocks.push(...constraintBlocks(answer.constraints, `to ${answer.path}`, concise));

  return `${blocks.join("\n\n")}\n`;
}
