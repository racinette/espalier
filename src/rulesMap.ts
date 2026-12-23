// The rules map: which rules of an espalier may change, and the guide at the
// espalier's root that carries it. docs/LOCKS.MD "The rules map",
// docs/AUTHORING.MD.
//
// A setting is usually stated once, high up, so a module says nothing about
// the lock that covers it, and a base's modules are not in the project at all.
// The map says both where someone about to change a rule reads first.

import { existsSync } from "node:fs";
import path from "node:path";
import { NODE_DESCRIPTION, type Espalier } from "./compile.js";
import { AUTHORING_FILENAME, AUTHORING_SENTINEL, shippedAuthoring, skipCoversAuthoring, type Config } from "./config.js";
import { fail } from "./errors.js";
import { directorySpeakers, settle } from "./protection.js";

const BEGIN = "<!-- espalier rules map: written by espalier build -->";
const END = "<!-- end of the rules map -->";
const HEADING = "## Which rules may change";

/** The map of an espalier where nothing is protected and no base is extended. */
export const OPEN_RULES = `${HEADING}\n\nEvery rule here is open: nothing is locked, and nothing comes from a base.`;

/** What stands in the map's place until a build writes it. */
const PENDING = `${HEADING}\n\nRun \`espalier build\` to write the map of locked rules here.`;

/** Fewer members than this are listed one by one, in this map and in the generated documents. */
export const MANY_MEMBERS = 4;

interface Row { name: string; label: string; children: Row[]; /** The contract it is a member of, for grouping. */ contract?: string }

const directoryOf = (at: string): string => at.includes("/") ? at.slice(0, at.lastIndexOf("/")) : "";
const leafOf = (at: string): string => at.slice(at.lastIndexOf("/") + 1);

/** The rules map of an espalier, as the Markdown between its markers. */
export function rulesMap(espalier: Espalier, espalierRoot: string): string {
  const local = espalier.layers.at(-1)!;
  const bases = espalier.layers.slice(0, -1);
  if (bases.length === 0 && [...local.protection.values()].every((value) => value === "open")) return OPEN_RULES;

  const setting = (speakers: readonly string[]): "open" | "locked" => settle([local], speakers).protection === "open" ? "open" : "locked";
  const ownOf = (directory: string): "open" | "locked" => setting(directorySpeakers(espalier, directory));
  const inBase = (directory: string): boolean => bases.some((layer) => layer.directories.has(directory));
  const labelOf = (directory: string): string => {
    const own = ownOf(directory);
    if (!inBase(directory)) return own;
    return local.directories.has(directory) || directory === "" ? `base; the project's own rules are ${own}` : "base";
  };

  const directories = new Set([...espalier.layers.flatMap((layer) => [...layer.directories])].filter((at) => at !== ""));
  const inside = new Map<string, string[]>();
  for (const at of directories) inside.set(directoryOf(at), [...(inside.get(directoryOf(at)) ?? []), at]);
  const modules = new Map<string, string[]>();
  for (const at of local.modules) {
    if (leafOf(at) !== NODE_DESCRIPTION) modules.set(directoryOf(at), [...(modules.get(directoryOf(at)) ?? []), at]);
  }

  /** The rows beneath a directory: where the answer changes, and what leads there. */
  const beneath = (directory: string, label: string): Row[] => {
    const rows: Row[] = [];
    for (const at of inside.get(directory) ?? []) {
      const own = labelOf(at);
      const children = beneath(at, own);
      if (own === label && children.length === 0) continue;
      const contract = directorySpeakers(espalier, at)[1];
      rows.push({
        name: `${leafOf(at)}/`, label: own === label ? "" : own, children,
        ...(contract !== undefined && directoryOf(directoryOf(contract)) === directory && directoryOf(contract) !== directory ? { contract: `${leafOf(directoryOf(contract))}/` } : {}),
      });
    }
    for (const at of modules.get(directory) ?? []) {
      const { speakers } = espalier.modules.get(at)!;
      const own = setting(speakers);
      if (own === ownOf(directory)) continue;
      const contract = speakers[1];
      rows.push({
        name: leafOf(at), label: own, children: [],
        ...(contract !== undefined && leafOf(contract) !== NODE_DESCRIPTION ? { contract: leafOf(contract) } : {}),
      });
    }
    return together(rows).sort((a, b) => a.name < b.name ? -1 : 1);
  };

  const rows = beneath("", labelOf(""));
  const lines = draw({ name: `${espalierRoot}/`, label: labelOf(""), children: rows });
  const said = [
    `What is not listed follows the folder above it.${lines.some((line) => line.endsWith("locked")) ? " Changing a locked rule needs approval. Adding a member of a pattern, with its first note, is free." : ""}`,
    ...(bases.length === 0 ? [] : [`A base's rules come from ${bases.map((layer) => `\`${layer.label}\``).join(", ")}: they have no file here and cannot be changed here. You may add to them and declare members of their patterns; \`espalier explain <path>\` says which rule decides a path.`]),
  ];
  return [HEADING, `\`\`\`text\n${lines.join("\n")}\n\`\`\``, ...said.map(wrap)].join("\n\n");
}

/** Members of one contract with one answer, as one row where there are many. */
function together(rows: Row[]): Row[] {
  const members = new Map<string, Row[]>();
  for (const row of rows) {
    if (row.contract === undefined || row.children.length > 0) continue;
    const key = `${row.contract}\n${row.label}`;
    members.set(key, [...(members.get(key) ?? []), row]);
  }
  const many = [...members.values()].filter((group) => group.length >= MANY_MEMBERS);
  const dropped = new Set(many.flat());
  return [...rows.filter((row) => !dropped.has(row)), ...many.map((group) => ({ name: `${group.length} members of ${group[0]!.contract!}`, label: group[0]!.label, children: [] }))];
}

function draw(root: Row): string[] {
  const drawn: { text: string; label: string }[] = [{ text: root.name, label: root.label }];
  const visit = (rows: readonly Row[], indent: string): void => {
    rows.forEach((row, index) => {
      const last = index === rows.length - 1;
      drawn.push({ text: `${indent}${last ? "└─ " : "├─ "}${row.name}`, label: row.label });
      visit(row.children, `${indent}${last ? "   " : "│  "}`);
    });
  };
  visit(root.children, "");
  const width = Math.min(64, Math.max(...drawn.map(({ text }) => text.length)));
  return drawn.map(({ text, label }) => label === "" ? text : `${text.padEnd(width)}  ${label}`);
}

function wrap(text: string): string {
  const lines: string[] = [];
  // A code span is kept on one line.
  for (const word of text.match(/(?:`[^`]*`|\S)+/g) ?? []) {
    const line = lines.at(-1);
    if (line === undefined || line.length + word.length + 1 > 78) lines.push(word);
    else lines[lines.length - 1] = `${line} ${word}`;
  }
  return lines.join("\n");
}

/** Where the guide stands, by repository path; null where `skip` leaves its name to the rule tree or there is no rule tree. */
export function guidePath({ root, espalierRoot, skip }: Pick<Config, "root" | "espalierRoot" | "skip">): string | null {
  return skipCoversAuthoring(skip) && existsSync(path.join(root, espalierRoot)) ? `${espalierRoot}/${AUTHORING_FILENAME}` : null;
}

/** Whether a guide is the shipped one from a release that had no rules map, so nothing has upgraded this espalier since. */
export const guidePredatesMap = (guide: string | null): boolean => guide !== null && guide.startsWith(AUTHORING_SENTINEL) && !guide.includes(BEGIN);

/** Whether the project keeps the guide as its own, having deleted the shipped first line. */
const isOwn = (guide: string | null): boolean => guide !== null && !guide.startsWith(AUTHORING_SENTINEL);

const section = (map: string): string => `${BEGIN}\n\n${map}\n\n${END}`;

/**
 * The guide with a map in it: the shipped text around the map, or, in a copy
 * the project keeps as its own, that copy with only the map between its
 * markers written, at the top where it has none.
 */
export function guideWith(map: string, existing: string | null, at: string): string {
  if (existing === null || !isOwn(existing)) return shippedAuthoring().replace(`${AUTHORING_SENTINEL}\n`, () => `${AUTHORING_SENTINEL}\n\n${section(map)}\n`);
  const eol = existing.includes("\r\n") ? "\r\n" : "\n";
  const written = section(map).replaceAll("\n", eol);
  const start = existing.indexOf(BEGIN);
  const end = existing.indexOf(END);
  if (start === -1 && end === -1) return `${written}${eol}${eol}${existing}`;
  if (start === -1 || end < start) {
    fail("rules_map_markers", `${at} holds one of the rules map's two marker comments, so where the map ends is unknown; delete the marker that is left, with the map beside it, and run espalier build`, { path: at });
  }
  return `${existing.slice(0, start)}${written}${existing.slice(end + END.length)}`;
}

/**
 * The guide as `init` and `migrate` leave it, neither of which compiles to
 * write a map: the shipped text of this release around the map that is there,
 * or, where there is none, `map` or a line saying what writes it. Null where
 * the project keeps the guide as its own.
 */
export function shippedGuide(existing: string | null, at: string, map = PENDING): string | null {
  if (isOwn(existing)) return null;
  const start = existing?.indexOf(BEGIN) ?? -1;
  const end = existing?.indexOf(END) ?? -1;
  const kept = start === -1 || end < start ? map : existing!.slice(start + BEGIN.length, end).trim();
  return guideWith(kept, null, at);
}
