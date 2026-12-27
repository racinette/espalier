// Formats and destinations. docs/cli/lint/README.MD "Output".
//
// For commands that expose them, `--format` chooses the encoding and `--out`
// the destination, independently. Everything such a run has to say goes
// through both: issues, the partial-run warning, an operational failure. There
// is no second channel. `create` fixes these to human/stdout so its argument
// arguments after -- belong entirely to the template.

import { closeSync, openSync, writeSync } from "node:fs";
import path from "node:path";
import type { Explanation } from "./explainText.js";
import { renderExplanation } from "./explainText.js";
import type { CaptureValue } from "./match.js";

export type Severity = "error" | "warning" | "info";

export interface Issue {
  path: string;
  code: string;
  message: string;
  severity: Severity;
  /** Espalier-relative module path, or null for built-in issues. */
  rule: string | null;
  /** The rule's declaration without `.mjs`, or null for built-in issues. */
  pattern: string | null;
  captures: Record<string, CaptureValue>;
  line: number | null;
  column: number | null;
  metadata: Record<string, unknown>;
  guidance: string | null;
  /** The grouping of the rule that reported this, when a grouping did. */
  group?: string;
  /**
   * Repo-relative directory of the espalier that reported this, or null for the
   * one the command loaded. docs/cli/lint/README.MD "Nested espaliers".
   */
  espalier?: string | null;
  /**
   * Present only when a marker in the file ignored it: the marker's reason and
   * line. docs/cli/lint/README.MD "Ignoring a warning".
   */
  ignored?: { reason: string; line: number };
  /**
   * Present only on a rule's error whose marker records it as debt, which does
   * not fail the run. docs/cli/lint/README.MD "Recording debt".
   */
  debt?: { reason: string; line: number };
  /**
   * Present only on a rule's finding that no marker may cover, and then always
   * `false`. docs/cli/lint/README.MD "Ignoring a warning".
   */
  ignorable?: false;
  /**
   * Present only on what a person may approve, and then always `true`: a
   * finding of a `beforeRelease`, and a change to a rule or file that needs approval.
   * docs/RELEASES.MD "Approval".
   */
  approvable?: true;
  /**
   * Present only on a finding of a `beforeRelease` that names the thing that
   * breaks, by which an approval is recognized. docs/RELEASES.MD "Approval".
   */
  key?: string;
  /** Not reported; carried so the human formatter can show it. */
  description?: string | null;
  referenceImplementation?: string | null;
}

export type Format = "human" | "jsonl";

/**
 * What the human formatter is summarizing. The encoding is the same either way;
 * "3 files written" and "no issues" are not interchangeable closing lines, and
 * only the caller knows which question was asked.
 */
export type Mode = "lint" | "build" | "explain" | "init" | "adopt" | "create" | "migrate" | "guard" | "unguard";

export type DriftState = "missing" | "changed" | "stale";

/** What a `build` run did to the filesystem. docs/cli/build/README.MD "Output". */
export interface BuildEntry {
  kind: "written" | "deleted" | "drift" | "skipped" | "migrated";
  path: string;
  /** `migrated` only: the build-owned document whose content was preserved. */
  from?: string;
  /** `drift` only. */
  state?: DriftState;
  /** `written` only: the module declares the file optional. */
  optional?: boolean;
  /** The espalier that produced it, or null for the one the command loaded. */
  espalier?: string | null;
}

/** Rendered source without target writes. docs/cli/create/README.MD "Previewing source". */
export interface CreationPreview {
  /** Repository-relative target; directories carry a trailing slash. */
  target: string;
  files: Array<{ path: string; contents: string }>;
}

interface Destination {
  write(text: string): void;
  close(): void;
}

/**
 * Writes all of `text`, however long the descriptor takes to accept it.
 *
 * A piped standard stream is non-blocking once Node has touched it, which
 * starting a lint worker does. A write to a full pipe then fails with EAGAIN
 * instead of waiting, and one larger than the room left is cut short without
 * failing at all. A slow reader delays the run; it does not end it or shorten
 * its report.
 */
const pause = new Int32Array(new SharedArrayBuffer(4));
function writeAll(descriptor: number, text: string): void {
  const bytes = Buffer.from(text, "utf8");
  let offset = 0;
  while (offset < bytes.length) {
    try {
      offset += writeSync(descriptor, bytes, offset, bytes.length - offset);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EAGAIN") throw error;
      Atomics.wait(pause, 0, 0, 5);
    }
  }
}

/**
 * A standard stream. A reader that leaves early, as `head` does, ends the
 * output and not the run: later writes are dropped, and the exit code still
 * reports the result.
 */
export function streamDestination(descriptor: number): Destination {
  let open = true;
  return {
    write: (text) => {
      if (!open) return;
      try {
        writeAll(descriptor, text);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EPIPE") throw error;
        open = false;
      }
    },
    close: () => {},
  };
}

function openDestination(out: string, root: string): Destination {
  if (out === "stdout") return streamDestination(1);
  if (out === "stderr") return streamDestination(2);

  const handle = openSync(path.resolve(root, out), "w");
  return {
    write: (text) => writeAll(handle, text),
    close: () => closeSync(handle),
  };
}

export interface Reporter {
  issue(issue: Issue): void;
  warning(message: string): void;
  failure(
    code: string,
    message: string,
    detail?: Record<string, unknown>,
    espalier?: string | null,
  ): void;
  explanation(answer: Explanation): void;
  help(text: string): void;
  preview(result: CreationPreview): void;
  record(entry: BuildEntry): void;
  buildComplete(files: number): void;
  finish(): void;
}

function serialize(issue: Issue): string {
  return JSON.stringify({
    kind: "issue",
    path: issue.path,
    espalier: issue.espalier ?? null,
    code: issue.code,
    message: issue.message,
    severity: issue.severity,
    rule: issue.rule,
    ...(issue.group === undefined ? {} : { group: issue.group }),
    pattern: issue.pattern,
    captures: issue.captures,
    line: issue.line,
    column: issue.column,
    metadata: issue.metadata,
    guidance: issue.guidance,
    ...(issue.ignorable === false ? { ignorable: false } : {}),
    ...(issue.approvable === true ? { approvable: true } : {}),
    ...(issue.key === undefined ? {} : { key: issue.key }),
    ...(issue.ignored === undefined ? {} : { ignored: issue.ignored }),
    ...(issue.debt === undefined ? {} : { debt: issue.debt }),
  });
}

function indent(text: string, by: string): string {
  return text
    .trim()
    .split("\n")
    .map((line) => `${by}${line}`)
    .join("\n");
}

function describeCaptures(captures: Record<string, CaptureValue>): string {
  const entries = Object.entries(captures);
  if (entries.length === 0) return "";
  const rendered = entries
    .map(([name, value]) =>
      Array.isArray(value) ? `${name} = [${value.join(", ")}]` : `${name} = "${value}"`,
    )
    .join(", ");
  return `   (${rendered})`;
}

class JsonlReporter implements Reporter {
  constructor(private readonly destination: Destination) {}

  issue(issue: Issue): void {
    this.destination.write(`${serialize(issue)}\n`);
  }

  warning(message: string): void {
    this.destination.write(`${JSON.stringify({ kind: "warning", message })}\n`);
  }

  failure(
    code: string,
    message: string,
    detail: Record<string, unknown> = {},
    espalier: string | null = null,
  ): void {
    this.destination.write(
      `${JSON.stringify({ kind: "failure", espalier, code, message, detail })}\n`,
    );
  }

  explanation(answer: Explanation): void {
    // A map entry's parsed name is for drawing the map, not part of the answer.
    const map = "map" in answer && answer.map !== null ? { map: answer.map.map(({ segment: _, ...entry }) => entry) } : {};
    this.destination.write(`${JSON.stringify({ ...answer, ...map })}\n`);
  }

  help(text: string): void {
    this.destination.write(`${JSON.stringify({ kind: "help", text })}\n`);
  }

  preview(result: CreationPreview): void {
    this.destination.write(`${JSON.stringify({ kind: "preview", ...result })}\n`);
  }

  record(entry: BuildEntry): void {
    this.destination.write(`${JSON.stringify({ espalier: null, ...entry })}\n`);
  }

  // JSONL remains a stream of filesystem events; completion is the exit code.
  buildComplete(_files: number): void {}

  finish(): void {
    this.destination.close();
  }
}

class HumanReporter implements Reporter {
  private readonly issues: Issue[] = [];
  private readonly warnings: string[] = [];
  private readonly records: BuildEntry[] = [];
  private completedFiles: number | null = null;
  private failed = false;
  /**
   * A failure of the run this reporter belongs to, as opposed to one inside a
   * child espalier. Only the first kind means there is nothing to summarize;
   * the second leaves every sibling's findings standing, and hiding them here
   * would be the broken package concealing a violation in another.
   */
  private failedHere = false;

  constructor(
    private readonly destination: Destination,
    private readonly mode: Mode,
    private readonly concise: boolean,
  ) {}

  issue(issue: Issue): void {
    this.issues.push(issue);
  }

  warning(message: string): void {
    this.warnings.push(message);
  }

  failure(
    code: string,
    message: string,
    _detail?: Record<string, unknown>,
    espalier: string | null = null,
  ): void {
    this.failed = true;
    if (espalier === null) this.failedHere = true;
    // A person reading a monorepo run needs to know which package could not be
    // built; the path in the message is relative to that package, not to here.
    const whose = espalier === null ? "" : `${espalier}: `;
    this.destination.write(`espalier: ${whose}${message}  (${code})\n`);
  }

  explanation(answer: Explanation): void {
    this.destination.write(renderExplanation(answer, this.concise));
  }

  help(text: string): void {
    this.destination.write(text);
  }

  preview(result: CreationPreview): void {
    const blocks = result.files.map(({ path, contents }) => {
      const heading = `Preview: ${JSON.stringify(path)}`;
      if (contents === "") return `${heading}\n(empty file)`;

      let fenceLength = 3;
      for (const match of contents.matchAll(/`+/g)) {
        fenceLength = Math.max(fenceLength, match[0].length + 1);
      }
      const fence = "`".repeat(fenceLength);
      const newline = contents.endsWith("\n");
      return `${heading}\n${fence}text\n${contents}${newline ? "" : "\n"}${fence}` +
        (newline ? "" : "\n(no trailing newline)");
    });
    if (result.files.length === 0) {
      blocks.push(`Preview: ${JSON.stringify(result.target)}\n(no required files)`);
    }
    blocks.push(`${result.files.length} ${result.files.length === 1 ? "file" : "files"} previewed.`);
    this.destination.write(`${blocks.join("\n\n")}\n`);
  }

  record(entry: BuildEntry): void {
    this.records.push(entry);
  }

  buildComplete(files: number): void {
    this.completedFiles = files;
  }

  private summarizeBuild(): void {
    if (this.records.length === 0) {
      if (!this.failed && this.completedFiles !== null) {
        const files = this.completedFiles;
        this.destination.write(`Generated guidance is up to date (${files} ${files === 1 ? "file" : "files"}).\n`);
      }
      return;
    }

    const counts = new Map<string, number>();
    for (const entry of [...this.records].sort((a, b) => (a.path < b.path ? -1 : 1))) {
      const label = entry.state ?? entry.kind;
      // Ten, not the longest label plus two: `uncovered` was nine characters
      // and ran straight into the path when this padded to nine. The width
      // outlived the label, and narrowing it now would re-fix nothing and
      // reflow every golden.
      // The marker rather than a fifth label: what happened to the file is
      // still that it was written, and the tally should say so. What differs
      // is how much the run is claiming, which belongs beside the path.
      const marker = entry.optional === true ? "  (optional)" : "";
      const subject = entry.kind === "migrated" ? `${entry.from} -> ${entry.path}` : entry.path;
      this.destination.write(`${label.padEnd(10)}${subject}${marker}\n`);
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }

    const summary = [...counts.entries()].map(([label, count]) => `${count} ${label}`).join(", ");
    this.destination.write(`\n${summary}\n`);
  }

  private finding(issue: Issue): void {
    const position =
      issue.line === null
        ? ""
        : `${issue.line}${issue.column === null ? "" : `:${issue.column}`}  `;
    // Said where the finding is read, before anyone writes a marker
    // for it; the build report marks an optional file the same way.
    const mark = issue.debt !== undefined ? `  (${issue.debt.reason})` : issue.ignorable === false ? "  (not ignorable)" : "";
    this.destination.write(`  ${position}${issue.debt === undefined ? issue.severity : "debt"}  ${issue.code}   ${issue.message}${mark}\n`);
  }

  finish(): void {
    // An operational failure here means the run produced nothing to summarize.
    // What it found before that is still shown, without a tally.
    if (this.failedHere && this.issues.length === 0) {
      this.destination.close();
      return;
    }

    if (
      this.mode === "build" ||
      this.mode === "init" ||
      this.mode === "adopt" ||
      this.mode === "create" ||
      this.mode === "migrate" ||
      this.mode === "guard" ||
      this.mode === "unguard"
    ) {
      this.summarizeBuild();
      // Warnings outlive the tally here as they do for `lint`: advice about
      // what was written rather than part of the record of it. No writing
      // command emits one today; the branch is here because the summary and
      // the advice are separate things, and putting the tally last is the
      // decision, not which commands happen to have advice to give.
      for (const warning of this.warnings) this.destination.write(`\n${warning}\n`);
      this.destination.close();
      return;
    }

    // `explain` writes its own payload and has no tally to add.
    if (this.mode === "explain") {
      this.destination.close();
      return;
    }

    // Grouping by path is inherently a buffering operation, which is a
    // formatter's business rather than the runner's.
    // An ignored issue is counted, never shown: the marker beside it in the
    // file is where its reason is read.
    const shown = this.issues.filter((issue) => issue.ignored === undefined);
    const grouped = new Map<string, Issue[]>();
    for (const issue of shown) {
      const bucket = grouped.get(issue.path);
      if (bucket === undefined) grouped.set(issue.path, [issue]);
      else bucket.push(issue);
    }

    // A rule's guidance is printed where the rule first reports, and named after
    // that. Keyed by the text too, since a rule and its groupings each have one.
    const printed = new Map<string, string>();

    for (const [target, issues] of [...grouped.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
      this.destination.write(`\n${target}\n`);

      const rules = new Map<string, Issue[]>();
      for (const issue of issues) {
        const key = JSON.stringify([issue.espalier ?? null, issue.rule]);
        const group = rules.get(key);
        if (group === undefined) rules.set(key, [issue]);
        else group.push(issue);
      }

      for (const group of rules.values()) {
        // Debt is a line and its reason. The guidance is for who has something
        // to fix now, and known debt must not bury that.
        const first = group.find((issue) => issue.debt === undefined);
        if (first === undefined) {
          for (const issue of group) this.finding(issue);
          continue;
        }
        if (first.guidance !== null) {
          const heading = first.description == null ? "Guidance:" : `Guidance (${first.description}):`;
          const key = JSON.stringify([first.espalier ?? null, first.rule, first.group, first.description, first.guidance]);
          const above = printed.get(key);
          if (above === undefined) printed.set(key, target);
          this.destination.write(`\n    ${heading}${above === undefined ? `\n${indent(first.guidance, "      ")}` : ` printed above, under ${above}`}\n`);
        }
        if (first.referenceImplementation != null) {
          this.destination.write(`\n    Reference implementation: ${first.referenceImplementation}\n`);
        }
        if (first.guidance !== null || first.referenceImplementation != null) this.destination.write("\n");

        for (const issue of group) {
          this.finding(issue);

          const recognized = issue.metadata["recognized"];
          if (typeof recognized === "string") {
            const captures = (issue.metadata["captures"] ?? {}) as Record<string, CaptureValue>;
            this.destination.write(
              `\n    The espalier recognizes  ${recognized}/${describeCaptures(captures)}\n`,
            );
            const declared = (issue.metadata["declared"] ?? []) as string[];
            if (declared.length > 0) {
              this.destination.write(`    Declared there:\n`);
              for (const entry of declared) this.destination.write(`      ${entry}\n`);
            }
          }
        }
      }
    }

    const counts = { error: 0, warning: 0, info: 0 };
    const debts = shown.filter((issue) => issue.debt !== undefined).length;
    for (const issue of shown) if (issue.debt === undefined) counts[issue.severity] += 1;
    const ignored = this.issues.length - shown.length;

    const summary = [
      ...(["error", "warning", "info"] as const)
        .filter((severity) => counts[severity] > 0)
        .map((severity) => `${counts[severity]} ${severity}${counts[severity] === 1 ? "" : "s"}`),
      ...(debts > 0 ? [`${debts} debt${debts === 1 ? "" : "s"}`] : []),
      ...(ignored > 0 ? [`${ignored} ignored`] : []),
    ].join(", ");

    if (!this.failedHere) {
      this.destination.write(`\n${summary === "" ? "no issues" : summary}\n`);
      for (const warning of this.warnings) this.destination.write(`${warning}\n`);
    }

    this.destination.close();
  }
}

export function createReporter(
  format: Format,
  out: string,
  root: string,
  mode: Mode,
  /** Presentation only: JSONL always carries the complete explanation. */
  options: { concise?: boolean } = {},
): Reporter {
  const destination = openDestination(out, root);
  return format === "jsonl"
    ? new JsonlReporter(destination)
    : new HumanReporter(destination, mode, options.concise ?? false);
}
