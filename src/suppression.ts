// Ignoring a warning, or recording an error as debt, at the site.
// docs/cli/lint/README.MD "Ignoring a warning" and "Recording debt".
//
// A marker is plain text on a line of a governed file, whatever comment syntax
// surrounds it: espalier does not parse languages, so it cannot tell a comment
// from a string, and does not try. The marker names are spelled in pieces in
// this file so that it does not carry one itself.

import { PROVENANCE } from "./files.js";
import type { SourceSnapshot } from "./execution.js";
import type { Issue } from "./output.js";

const PREFIX = "espalier";

/** `ignore`: a warning does not apply here. `debt`: an error is right, and is owed a fix. */
export type MarkerKind = "ignore" | "debt";
export type MarkerForm = "line" | "next-line" | "file";

export interface Marker {
  kind: MarkerKind;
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
  kind: MarkerKind;
  line: number;
  column: number;
  message: string;
}

const MALFORMED: Record<MarkerKind, string> = { ignore: "malformed_ignore", debt: "malformed_debt" };
const UNUSED: Record<MarkerKind, string> = { ignore: "unused_ignore", debt: "unused_debt" };
/** A marker aimed at something it cannot cover. Never ignorable itself. */
const FORBIDDEN: Record<MarkerKind, string> = { ignore: "forbidden_ignore", debt: "forbidden_debt" };
/** The built-in codes an ignore marker for a file may name, and only that one. */
const OWN = new Set([...Object.values(MALFORMED), ...Object.values(UNUSED)]);
/** Reports about other markers, which exist only once those are judged. */
const LATER = new Set([...Object.values(UNUSED), ...Object.values(FORBIDDEN)]);

/**
 * A marker's name immediately followed by a colon, not continuing a longer
 * word. The name decides the form; what follows, up to the next marker on the
 * line, is its body.
 */
const START = new RegExp(`(?<![\\w-])${PREFIX}-(ignore|debt)(-next-line|-file)?:`, "g");

function spelling({ kind, form }: Pick<Marker, "kind" | "form">): string {
  return `${PREFIX}-${kind}${form === "line" ? "" : `-${form}`}`;
}

/** What a marker that does not work fails to do. */
const NOTHING: Record<MarkerKind, string> = { ignore: "ignores nothing", debt: "records nothing" };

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
  if (!text.includes(`${PREFIX}-`)) return { markers, malformed };

  const lines = text.split("\n");
  for (const [index, raw] of lines.entries()) {
    const content = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const starts = [...content.matchAll(START)];
    for (const [i, found] of starts.entries()) {
      const kind = found[1] as MarkerKind;
      const form: MarkerForm = found[2] === "-next-line" ? "next-line" : found[2] === "-file" ? "file" : "line";
      const bodyStart = found.index + found[0].length;
      const bodyEnd = starts[i + 1]?.index ?? content.length;
      const line = index + 1;
      const column = found.index + 1;
      const parsed = parseBody(content.slice(bodyStart, bodyEnd));
      if (typeof parsed === "string") malformed.push({ kind, line, column, message: `this ${spelling({ kind, form })} marker ${parsed}, so it ${NOTHING[kind]}` });
      else markers.push({ kind, form, line, column, ...parsed });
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
export type AimedAt = "error" | "built-in" | "unignorable" | "approvable" | "not-error";

function builtin(
  target: string, code: string, message: string, at: { line: number; column: number },
  metadata: Record<string, unknown>, severity: "error" | "warning" = "warning",
): Issue {
  return {
    path: target, code, message, severity, rule: null, pattern: null, captures: {},
    line: at.line, column: at.column, metadata, guidance: null,
  };
}

/** Why a marker of this kind may not cover `issue`, or null when it may. */
function blocking(kind: MarkerKind, issue: Issue): AimedAt | null {
  if (issue.rule === null) return "built-in";
  if (kind === "ignore") {
    if (issue.severity === "error") return "error";
    return issue.ignorable === false ? "unignorable" : null;
  }
  if (issue.approvable === true) return "approvable";
  if (issue.severity !== "error") return "not-error";
  return issue.ignorable === false ? "unignorable" : null;
}

/** Whether an issue makes `lint` exit 1: an error nothing covers. */
export const failing = (issue: Issue): boolean =>
  issue.severity === "error" && issue.ignored === undefined && issue.debt === undefined;

// A built-in error is aimed at as a built-in: espalier's own reports are never
// covered, whatever their severity.
const PRECEDENCE: AimedAt[] = ["built-in", "error", "approvable", "not-error", "unignorable"];

/** Why a forbidden marker cannot work, and what to do instead. */
function refusal(kind: MarkerKind, aimedAt: AimedAt, code: string, where: string): string {
  const reported = `\`${code}\` is reported ${where}`;
  switch (aimedAt) {
    case "built-in": return `${reported} by espalier itself, and a built-in issue cannot be ${kind === "ignore" ? "ignored" : "debt"}; remove it`;
    case "error": return `${reported} as an error, and an error cannot be ignored; remove it`;
    case "approvable": return `${reported} by a beforeRelease, whose findings a person approves and which cannot be debt; remove it`;
    case "not-error": return `${reported} as a warning or info, and only an error can be debt; remove it`;
    case "unignorable": return `${reported} by a rule that forbids ${kind === "ignore" ? "ignoring it" : "recording it as debt"}; fix what it reports instead, and remove it`;
  }
}

/**
 * Applies every marker in the governed files to the issues one espalier
 * collected, and adds the reports about the markers themselves. Returns the
 * issues to report, in order: the collected ones, ignored ones carrying
 * `ignored` and those recorded as debt `debt`, then the built-in reports. Issues are copied, never mutated.
 *
 * The two kinds of marker work alike and cover different things: an ignore
 * marker a warning or info, a debt marker an error. A stale debt marker is an
 * error, so that debt which was paid leaves the file.
 *
 * Each code a marker names is judged on its own, against what is reported at
 * the marker's site. What its kind covers, and the rule allows, is covered.
 * Anything else reported there with that code, such as a built-in issue or
 * a finding its rule forbids ignoring, makes the marker forbidden for that
 * code, on every run, since that issue was reported in this run. A code
 * nothing reports there is stale, which only a complete run can say.
 *
 * A line marker naming an unused or forbidden marker's code is aimed at the
 * reports about other markers, so it is judged after them, against them; the
 * reports it adds are not judged again.
 *
 * An ignore marker for a file naming an unused or malformed marker's code is
 * the opt-out: it is applied last, to the reports of that code in its file, and its
 * own unused codes are reported where nothing can silence them: a marker that
 * could silence the report about itself would make the check mean nothing.
 * The opt-out never covers a forbidden marker. A file marker naming its code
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
      reports.push(builtin(target, MALFORMED[problem.kind], problem.message, problem, {}));
    }
  }

  const issues = collected.map((issue) => {
    if (issue.ignored !== undefined) return issue;
    const kind: MarkerKind = issue.severity === "error" ? "debt" : "ignore";
    if (blocking(kind, issue) !== null) return issue;
    const scanned = files.get(issue.path);
    if (scanned === undefined) return issue;
    const covering = scanned.markers.filter((marker) => {
      if (marker.kind !== kind || !marker.codes.includes(issue.code)) return false;
      if (issue.line === null) return marker.form === "file";
      return (marker.form === "line" && marker.line === issue.line) ||
        (marker.form === "next-line" && marker.line + 1 === issue.line);
    }).sort((a, b) => (a.form === b.form ? a.line - b.line : a.form === "line" ? -1 : 1));
    if (covering.length === 0) return issue;
    for (const marker of covering) marker.used.add(issue.code);
    return { ...issue, [kind === "debt" ? "debt" : "ignored"]: { reason: covering[0]!.reason, line: covering[0]!.line } };
  });

  const unused = (target: string, marker: Marker, code: string, message: string): Issue =>
    builtin(target, UNUSED[marker.kind], message, marker, { code, form: marker.form }, marker.kind === "debt" ? "error" : "warning");
  const forbidden = (target: string, marker: Marker, code: string, aimedAt: AimedAt, message: string): Issue =>
    builtin(target, FORBIDDEN[marker.kind], message, marker, { code, form: marker.form, aimedAt }, "error");

  const judge = (target: string, marker: Marker & { used: Set<string> }, code: string, reported: Issue[]): Issue | null => {
    const name = spelling(marker);
    const at = marker.form === "file" ? null : marker.form === "line" ? marker.line : marker.line + 1;
    const where = at === null ? "on this file" : `on line ${at}`;
    const kinds = new Set(reported
      .filter((issue) => issue.path === target && issue.code === code && issue.line === at)
      .map((issue) => blocking(marker.kind, issue)));
    const aimedAt = PRECEDENCE.find((kind) => kinds.has(kind));
    if (aimedAt !== undefined) {
      return forbidden(target, marker, code, aimedAt, `${refusal(marker.kind, aimedAt, code, where)} from this ${name} marker`);
    }
    if (marker.used.has(code) || !options.complete) return null;
    return unused(target, marker, code, `no ${marker.kind === "debt" ? "error" : "warning or info"} \`${code}\` is reported ${at === null ? "on this file without a line" : where}; remove it from this ${name} marker`);
  };

  const optsOut = (marker: Marker): boolean => marker.kind === "ignore" && marker.form === "file";

  // About other markers: judged once those reports exist.
  const later = (marker: Marker, code: string): boolean =>
    marker.form !== "file" && LATER.has(code);

  for (const pass of [false, true]) {
    const reported = [...issues, ...reports];
    for (const [target, { markers }] of files) {
      for (const marker of markers) {
        for (const code of marker.codes) {
          if (later(marker, code) !== pass) continue;
          if (optsOut(marker) && OWN.has(code)) continue;
          const report = judge(target, marker, code, reported);
          if (report !== null) reports.push(report);
        }
      }
    }
  }

  // The opt-out: a file that only mentions markers, such as the page
  // documenting them, names those built-in codes in a file marker. It never
  // covers a forbidden marker.
  const settled = reports.map((report) => {
    if (!OWN.has(report.code)) return report;
    const covering = (files.get(report.path)?.markers ?? [])
      .filter((candidate) => optsOut(candidate) && candidate.codes.includes(report.code));
    if (covering.length === 0) return report;
    for (const marker of covering) marker.used.add(report.code);
    return { ...report, ignored: { reason: covering[0]!.reason, line: covering[0]!.line } };
  });

  if (options.complete) {
    for (const [target, { markers }] of files) {
      for (const marker of markers) {
        if (!optsOut(marker)) continue;
        for (const code of marker.codes) {
          if (!OWN.has(code) || marker.used.has(code)) continue;
          settled.push(unused(target, marker, code, `nothing in this file reports \`${code}\`, so there is nothing for this ${spelling(marker)} marker to ignore`));
        }
      }
    }
  }

  return [...issues, ...settled];
}

/**
 * The debt this run found that the files at a revision did not record, each to
 * be approved. Debt is counted for a file, a code and whether the marker is the
 * file's or a line's: an edit that moves a line adds none, and a file at a new
 * path adds what it brings. A marker whose reason was there already is the old
 * one; a changed reason alone adds nothing. docs/APPROVAL.MD "Debt".
 */
export function addedDebt(issues: readonly Issue[], before: ReadonlyMap<string, string>, base: string): Issue[] {
  const now = new Map<string, Map<number, Issue>>();
  for (const issue of issues) {
    if (issue.debt === undefined) continue;
    const key = JSON.stringify([issue.path, issue.code, issue.line === null]);
    const markers = now.get(key) ?? new Map<number, Issue>();
    now.set(key, markers.set(issue.debt.line, markers.get(issue.debt.line) ?? issue));
  }
  const added: Issue[] = [];
  for (const [key, markers] of now) {
    const [file, code, whole] = JSON.parse(key) as [string, string, boolean];
    const old = scan(before.get(file) ?? "").markers
      .filter((marker) => marker.kind === "debt" && marker.codes.includes(code) && (marker.form === "file") === whole)
      .map(({ reason }) => reason);
    const changed = [...markers.values()].filter(({ debt }) => {
      const at = old.indexOf(debt!.reason);
      if (at !== -1) old.splice(at, 1);
      return at === -1;
    });
    for (const { debt } of changed.slice(old.length)) {
      added.push({
        path: file, code: "debt_added", severity: "error", rule: null, pattern: null, captures: {}, line: debt!.line, column: null, guidance: null,
        message: `\`${code}\` is recorded here as debt and was not in this file at ${base}; fix it, or have the debt approved`,
        metadata: { code, reason: debt!.reason, base }, approvable: true,
      });
    }
  }
  return added;
}
