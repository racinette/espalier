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

function builtin(target: string, code: string, message: string, at: { line: number; column: number }, metadata: Record<string, unknown>): Issue {
  return {
    path: target, code, message, severity: "warning", rule: null, pattern: null, captures: {},
    line: at.line, column: at.column, metadata, guidance: null,
  };
}

/**
 * Applies every marker in the governed files to the issues one espalier
 * collected, and adds the reports about the markers themselves. Returns the
 * issues to report, in order: the collected ones, ignored ones carrying
 * `ignored`, then the built-in reports. Issues are copied, never mutated.
 *
 * Ordinary markers are settled first. A file marker naming `unused_ignore` or
 * `malformed_ignore` is then applied to the reports those produced in its
 * file, and its own unused codes are reported last, where nothing can silence
 * them: a marker that could silence the report about itself would make the
 * check mean nothing.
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
    if (issue.rule === null || issue.severity === "error" || issue.ignored !== undefined) return issue;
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

  if (options.complete) {
    for (const [target, { markers }] of files) {
      for (const marker of markers) {
        for (const code of marker.codes) {
          if (marker.used.has(code)) continue;
          if (marker.form === "file" && OWN.has(code)) continue;
          const name = spelling(marker.form);
          const at = marker.form === "file" ? null : marker.form === "line" ? marker.line : marker.line + 1;
          const where = at === null ? "on this file" : `on line ${at}`;
          const site = [...issues, ...reports].filter((issue) =>
            issue.path === target && issue.code === code && issue.line === at);
          let message: string;
          if (site.some((issue) => issue.severity === "error")) {
            message = `\`${code}\` is reported ${where} as an error, and errors cannot be ignored`;
          } else if (site.some((issue) => issue.rule === null) || OWN.has(code)) {
            message = OWN.has(code)
              ? `built-in issues cannot be ignored; only a file marker can name \`${code}\`, to opt the whole file out`
              : `\`${code}\` is reported ${where} by espalier itself, and built-in issues cannot be ignored`;
          } else {
            message = `no warning or info \`${code}\` is reported ${at === null ? "on this file without a line" : where}; remove it from this ${name} marker`;
          }
          reports.push(unused(target, marker, code, message));
        }
      }
    }
  }

  // The opt-out: a file that only mentions markers, such as the page
  // documenting them, names the two built-in codes in a file marker.
  const settled = reports.map((report) => {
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
