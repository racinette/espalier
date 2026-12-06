// Ignoring a warning at the site. docs/cli/lint/README.MD "Ignoring a warning".
//
// A marker is plain text on a line of a governed file, whatever comment syntax
// surrounds it: espalier does not parse languages, so it cannot tell a comment
// from a string, and does not try. The marker names are spelled in pieces in
// this file so that it does not carry one itself.

import { PROVENANCE } from "./files.js";
import type { SourceSnapshot } from "./execution.js";
import type { Issue } from "./output.js";

const PREFIX = "espalier-ignore";

export type MarkerForm = "line" | "next-line" | "file";

export interface Marker {
  form: MarkerForm;
  /** 1-based line the marker is written on. */
  line: number;
  /** 1-based column the marker's name starts at. */
  column: number;
  /** Distinct, in the order written. */
  codes: string[];
  reason: string;
}

export interface MalformedMarker {
  line: number;
  column: number;
  message: string;
}

/** The two built-in codes a file marker may name, and only a file marker. */
export const MALFORMED = "malformed_ignore";
export const UNUSED = "unused_ignore";
const OWN = new Set([MALFORMED, UNUSED]);
/** A marker aimed at something that cannot be ignored. Never ignorable itself. */
export const FORBIDDEN = "forbidden_ignore";

/**
 * A marker's name immediately followed by a colon, not continuing a longer
 * word. The name decides the form; what follows, up to the next marker on the
 * line, is its body.
 */
const START = new RegExp(`(?<![\\w-])${PREFIX}(-next-line|-file)?:`, "g");

function spelling(form: MarkerForm): string {
  return form === "line" ? PREFIX : `${PREFIX}-${form}`;
}

/**
 * The body after the colon: `code[, code...] (reason)`. The reason runs to the
 * parenthesis that balances the first one, so it may hold parentheses of its
 * own, and anything after it (a comment's closing token) is not the marker's.
 */
function parseBody(body: string): { codes: string[]; reason: string } | string {
  const open = body.indexOf("(");
  const listed = (open === -1 ? body : body.slice(0, open)).trim();
  if (listed === "") return "names no code";
  const codes = listed.split(",").map((code) => code.trim());
  if (codes.some((code) => code === "" || /\s/.test(code))) {
    return "lists something other than codes separated by commas";
  }
  if (open === -1) return "gives no reason in parentheses after its codes";
  let depth = 0;
  let close = -1;
  for (let at = open; at < body.length; at++) {
    if (body[at] === "(") depth += 1;
    else if (body[at] === ")" && --depth === 0) { close = at; break; }
  }
  if (close === -1) return "has a reason with no closing parenthesis";
  const reason = body.slice(open + 1, close).trim();
  if (reason === "") return "has an empty reason";
  return { codes: [...new Set(codes)], reason };
}

/** Every marker in `text`, and every one that does not parse. */
export function scan(text: string): { markers: Marker[]; malformed: MalformedMarker[] } {
  const markers: Marker[] = [];
  const malformed: MalformedMarker[] = [];
  if (!text.includes(PREFIX)) return { markers, malformed };

  const lines = text.split("\n");
  for (const [index, raw] of lines.entries()) {
    const content = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const starts = [...content.matchAll(START)];
    for (const [i, found] of starts.entries()) {
      const form: MarkerForm = found[1] === "-next-line" ? "next-line" : found[1] === "-file" ? "file" : "line";
      const bodyStart = found.index + found[0].length;
      const bodyEnd = starts[i + 1]?.index ?? content.length;
      const line = index + 1;
      const column = found.index + 1;
      const parsed = parseBody(content.slice(bodyStart, bodyEnd));
      if (typeof parsed === "string") malformed.push({ line, column, message: `this ${spelling(form)} marker ${parsed}, so it ignores nothing` });
      else markers.push({ form, line, column, ...parsed });
    }
  }
  return { markers, malformed };
}

export interface SuppressionOptions {
  /** Files whose malformed markers this run reports. */
  inScope: (target: string) => boolean;
  /**
   * Every rule that could report on any file ran: no scope, no `--rule`. Only
   * then can a marker that suppressed nothing be called unused.
   */
  complete: boolean;
}

/** What a forbidden marker was aimed at: `metadata.aimedAt` on its report. */
export type AimedAt = "error" | "built-in" | "unignorable";

function builtin(
  target: string, code: string, message: string, at: { line: number; column: number },
  metadata: Record<string, unknown>, severity: "error" | "warning" = "warning",
): Issue {
  return {
    path: target, code, message, severity, rule: null, pattern: null, captures: {},
    line: at.line, column: at.column, metadata, guidance: null,
  };
}

/** Why a marker may not ignore `issue`, or null when it may. */
function blocking(issue: Issue): AimedAt | null {
  if (issue.rule === null) return "built-in";
  if (issue.severity === "error") return "error";
  if (issue.ignorable === false) return "unignorable";
  return null;
}

// A built-in error is aimed at as a built-in: espalier's own reports are never
// ignored, whatever their severity.
const PRECEDENCE: AimedAt[] = ["built-in", "error", "unignorable"];

/**
 * Applies every marker in the governed files to the issues one espalier
 * collected, and adds the reports about the markers themselves. Returns the
 * issues to report, in order: the collected ones, ignored ones carrying
 * `ignored`, then the built-in reports. Issues are copied, never mutated.
 *
 * Each code a marker names is judged on its own, against what is reported at
 * the marker's site. A warning or info a rule allows to be ignored is ignored.
 * Anything else reported there with that code, an error, a built-in issue or
 * a finding its rule forbids ignoring, makes the marker forbidden for that
 * code, on every run, since that issue was reported in this run. A code
 * nothing reports there is stale, which only a complete run can say.
 *
 * A line marker naming `unused_ignore` or `forbidden_ignore` is aimed at the
 * reports about other markers, so it is judged after them, against them; the
 * reports it adds are not judged again.
 *
 * A file marker naming `unused_ignore` or `malformed_ignore` is the opt-out:
 * it is applied last, to the reports of those two codes in its file, and its
 * own unused codes are reported where nothing can silence them: a marker that
 * could silence the report about itself would make the check mean nothing.
 * The opt-out never covers `forbidden_ignore`. A file marker naming that code
 * is judged like any other: its reports always carry a line, so nothing is
 * reported at the file marker's site, and the code is stale.
 */
export function applyMarkers(collected: Issue[], sources: SourceSnapshot, options: SuppressionOptions): Issue[] {
  interface Scanned { markers: Array<Marker & { used: Set<string> }> }
  const files = new Map<string, Scanned>();
  const reports: Issue[] = [];

  for (const [target, source] of sources) {
    if (!("contents" in source)) continue;
    // Nobody can maintain a marker in a file `build` rewrites.
    if (source.contents.startsWith(PROVENANCE)) continue;
    const { markers, malformed } = scan(source.contents);
    if (markers.length > 0) files.set(target, { markers: markers.map((marker) => ({ ...marker, used: new Set<string>() })) });
    if (!options.inScope(target)) continue;
    for (const problem of malformed) {
      reports.push(builtin(target, MALFORMED, problem.message, problem, {}));
    }
  }

  const issues = collected.map((issue) => {
    if (blocking(issue) !== null || issue.ignored !== undefined) return issue;
    const scanned = files.get(issue.path);
    if (scanned === undefined) return issue;
    const covering = scanned.markers.filter((marker) => {
      if (!marker.codes.includes(issue.code)) return false;
      if (issue.line === null) return marker.form === "file";
      return (marker.form === "line" && marker.line === issue.line) ||
        (marker.form === "next-line" && marker.line + 1 === issue.line);
    }).sort((a, b) => (a.form === b.form ? a.line - b.line : a.form === "line" ? -1 : 1));
    if (covering.length === 0) return issue;
    for (const marker of covering) marker.used.add(issue.code);
    return { ...issue, ignored: { reason: covering[0]!.reason, line: covering[0]!.line } };
  });

  const unused = (target: string, marker: Marker, code: string, message: string): Issue =>
    builtin(target, UNUSED, message, marker, { code, form: marker.form });
  const forbidden = (target: string, marker: Marker, code: string, aimedAt: AimedAt, message: string): Issue =>
    builtin(target, FORBIDDEN, message, marker, { code, form: marker.form, aimedAt }, "error");

  const judge = (target: string, marker: Marker & { used: Set<string> }, code: string, reported: Issue[]): Issue | null => {
    const name = spelling(marker.form);
    const at = marker.form === "file" ? null : marker.form === "line" ? marker.line : marker.line + 1;
    const where = at === null ? "on this file" : `on line ${at}`;
    const kinds = new Set(reported
      .filter((issue) => issue.path === target && issue.code === code && issue.line === at)
      .map(blocking));
    const aimedAt = PRECEDENCE.find((kind) => kinds.has(kind));
    if (aimedAt === "built-in") {
      return forbidden(target, marker, code, aimedAt, `\`${code}\` is reported ${where} by espalier itself, and a built-in issue cannot be ignored; remove it from this ${name} marker`);
    }
    if (aimedAt === "error") {
      return forbidden(target, marker, code, aimedAt, `\`${code}\` is reported ${where} as an error, and an error cannot be ignored; remove it from this ${name} marker`);
    }
    if (aimedAt === "unignorable") {
      return forbidden(target, marker, code, aimedAt, `\`${code}\` is reported ${where} by a rule that forbids ignoring it; fix what it reports instead, and remove it from this ${name} marker`);
    }
    if (marker.used.has(code) || !options.complete) return null;
    return unused(target, marker, code, `no warning or info \`${code}\` is reported ${at === null ? "on this file without a line" : where}; remove it from this ${name} marker`);
  };

  // About other markers: judged once those reports exist.
  const later = (marker: Marker, code: string): boolean =>
    marker.form !== "file" && (code === UNUSED || code === FORBIDDEN);

  for (const pass of [false, true]) {
    const reported = [...issues, ...reports];
    for (const [target, { markers }] of files) {
      for (const marker of markers) {
        for (const code of marker.codes) {
          if (later(marker, code) !== pass) continue;
          if (marker.form === "file" && OWN.has(code)) continue;
          const report = judge(target, marker, code, reported);
          if (report !== null) reports.push(report);
        }
      }
    }
  }

  // The opt-out: a file that only mentions markers, such as the page
  // documenting them, names the two built-in codes in a file marker. It never
  // covers `forbidden_ignore`.
  const settled = reports.map((report) => {
    if (!OWN.has(report.code)) return report;
    const covering = (files.get(report.path)?.markers ?? [])
      .filter((candidate) => candidate.form === "file" && candidate.codes.includes(report.code));
    if (covering.length === 0) return report;
    for (const marker of covering) marker.used.add(report.code);
    return { ...report, ignored: { reason: covering[0]!.reason, line: covering[0]!.line } };
  });

  if (options.complete) {
    for (const [target, { markers }] of files) {
      for (const marker of markers) {
        if (marker.form !== "file") continue;
        for (const code of marker.codes) {
          if (!OWN.has(code) || marker.used.has(code)) continue;
          settled.push(unused(target, marker, code, `nothing in this file reports \`${code}\`, so there is nothing for this ${spelling("file")} marker to ignore`));
        }
      }
    }
  }

  return [...issues, ...settled];
}
