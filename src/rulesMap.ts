// The rules map: which rules of an espalier need approval, and the guide at the
// espalier's root that carries it. docs/APPROVAL.MD "The rules map",
// docs/AUTHORING.MD.
//
// A setting is usually stated once, high up, so a module says nothing about
// the setting that covers it, and a base's modules are not in the project at all.
// The map says both where someone about to change a rule reads first, with what
// each layer represents and, under a base, where its shape is open.

import { existsSync } from "node:fs";
import path from "node:path";
import { NODE_DESCRIPTION, type Espalier } from "./compile.js";
import { AUTHORING_FILENAME, AUTHORING_SENTINEL, shippedAuthoring, skipCoversAuthoring, type Config } from "./config.js";
import { fail } from "./errors.js";
import { directoryModule, directoryOf, settingOf, statements } from "./approval.js";
import { openPlaces, placeStem, type Places } from "./places.js";

const BEGIN = "<!-- espalier rules map: written by espalier build -->";
const END = "<!-- end of the rules map -->";
const HEADING = "## Which rules may change";
const SHAPE_HEADING = "## What may be added here, and which rules may change";

/** The map of an espalier where no rule needs approval and no base is extended. */
export const OPEN_RULES = `${HEADING}\n\nNo rule here needs approval, and nothing comes from a base.`;

/** What stands in the map's place in a base that is not built, as the projects that extend it are. */
export const BASE_RULES = `${HEADING}\n\nThis espalier is a base, and is not built here: a project that extends it has the\nmap in its own guide. \`espalier help approval\` says how to check a change to these\nrules.`;

/** What stands in the map's place until a build writes it. */
const PENDING = `${HEADING}\n\nRun \`espalier build\` to write the map of rules that need approval here.`;

/** Fewer members than this are listed one by one, in this map and in the generated documents. */
export const MANY_MEMBERS = 4;

/** What a rule's setting looks like in the map. */
type Mark = "🔒" | "🔓";

interface Row {
  name: string;
  label: string;
  children: Row[];
  /** The pattern it is a member of, for grouping. */
  pattern?: string;
  /** A file pattern, whose row its companions join. */
  open?: true;
  /** Many members in one row, which is a phrase and no path. */
  many?: true;
}

const leafOf = (at: string): string => at.slice(at.lastIndexOf("/") + 1);

/** The rules map of an espalier, as the Markdown between its markers. */
export function rulesMap(espalier: Espalier, config: Pick<Config, "espalierRoot" | "layers">, nested: readonly string[] = []): string {
  return [...represented(config.layers), ...(espalier.layers.length > 1 ? shapeMap(espalier, config.espalierRoot) : ownMap(espalier, config.espalierRoot)), ...ofNested(nested)].join("\n\n");
}

/** What each layer that says so represents, base first, quoted so that it is clear where its words end. */
function represented(layers: Config["layers"]): string[] {
  if (layers.every(({ description }) => description === null)) return [];
  const quoted = (text: string): string => text.split("\n").map((line) => line.trim() === "" ? ">" : `> ${line}`).join("\n");
  const by = ({ name, label, local }: Config["layers"][number], index: number): string => {
    if (layers.length === 1) return "";
    if (local) return name === null ? "This project:" : `This project, \`${name}\`:`;
    return `${index === 0 ? "The base," : "Added by"} \`${name ?? label}\`:`;
  };
  return ["## What this espalier represents", ...layers.flatMap((layer, index) => {
    if (layer.description === null) return [];
    const intro = by(layer, index);
    return [...(intro === "" ? [] : [intro]), quoted(layer.description)];
  })];
}

const MARKS = "🔒 marks rules that need a person's approval to change, and 🔓 rules beneath one that do not.";

/** The map of an espalier whose rules are all its own: only the marks. */
function ownMap(espalier: Espalier, espalierRoot: string): string[] {
  if ([...statements(espalier).values()].every(({ rules }) => rules !== true)) return [OPEN_RULES];
  const lines = draw(tree(espalier, espalierRoot, null));
  return [HEADING, ...(lines.some((line) => line.endsWith("🔒"))
    ? [fenced(lines), wrap(`${MARKS} Anything that is not listed follows the folder above it. Adding a member, with its first note, is free.`)]
    : ["No rule this project wrote needs approval."])];
}

/** The map of a project on a base, whose rules have no file in it: where the shape is open, and the marks. */
function shapeMap(espalier: Espalier, espalierRoot: string): string[] {
  const bases = espalier.layers.slice(0, -1);
  const places = openPlaces(espalier);
  const lines = draw(tree(espalier, espalierRoot, places));
  const closed = lines.some((line) => line.endsWith("🔒"));
  const from = `This project's shape comes from \`${bases.at(-1)!.label}\`${bases.length > 1 ? " and what it extends" : ""}, whose rules have no file here.`;
  const open = places.all.size > 0;
  return [
    SHAPE_HEADING,
    wrap(open ? `${from} This is their tree and this project's as one, where it is open. A name in brackets is one you choose: for a file or directory you create, and for a member you declare here.` : `${from} They name every path, so there is no place to add a member.`),
    ...(open || closed ? [fenced(lines)] : []),
    ...(places.mirrors.size > 0 ? [wrap("Where a directory mirrors another, its places have the names they have there, and are not listed again.")] : []),
    wrap(closed ? `${MARKS} Anything without a mark, listed or not, follows the folder above it. Adding a member, with its first note, is free everywhere${open ? " in the tree" : ""}.` : "No rule this project wrote needs approval."),
    ...held(espalier, places),
    wrap(`Paths with a fixed name, members and constraints are not listed. \`espalier explain .\` prints the full layout with every rule, \`espalier explain <directory>/\` that of one folder, and \`--concise\` leaves the guidance out.`),
    wrap(`You may also add guidance and checks to a rule of the base${closed ? ", which changes a rule here and so needs approval where this map says 🔒" : ""}. A new pattern, constraint or path is refused here: it belongs in a layer, which \`espalier help config\` describes.`),
  ];
}

/** That a new file needs approval in some of the places, which is a matter of \`files\` and so of no mark here. */
function held(espalier: Espalier, { all }: Places): string[] {
  const by = new Set<string>();
  for (const at of all) {
    const setting = settingOf(espalier, at.endsWith(".mjs") ? at : directoryModule(at), "files");
    if (setting.needed) by.add(directoryOf(setting.by!));
  }
  if (by.size === 0) return [];
  return [wrap(by.has("") ? "Files here need approval too, so a new one does. `espalier explain <path>` answers for one path."
    : `A new file under ${[...by].sort().map((at) => `\`${at}/\``).join(", ")} needs approval, since the files there do.`)];
}

/**
 * The tree the map draws: where the answer changes and what leads there and,
 * with `places`, where the shape is open. Declaring a member is ordinary work,
 * and leaves it as it is.
 */
function tree(espalier: Espalier, espalierRoot: string, places: Places | null): Row {
  const local = espalier.layers.at(-1)!;
  const setting = (module: string): Mark => settingOf(espalier, module, "rules").needed ? "🔒" : "🔓";
  const ownOf = (directory: string): Mark => setting(directoryModule(directory));
  /** The pattern a module declares a member of, by name. */
  const patternOf = (module: string, name: (contract: string) => string): { pattern?: string } => {
    const contract = espalier.modules.get(module)?.contract;
    return contract === undefined ? {} : { pattern: name(contract) };
  };

  const directories = new Set([...espalier.layers.flatMap((layer) => [...layer.directories])].filter((at) => at !== ""));
  const inside = new Map<string, string[]>();
  for (const at of directories) inside.set(directoryOf(at), [...(inside.get(directoryOf(at)) ?? []), at]);
  const modules = new Map<string, string[]>();
  for (const at of new Set([...local.modules, ...(places?.all ?? [])])) {
    if (at.endsWith(".mjs") && leafOf(at) !== NODE_DESCRIPTION) modules.set(directoryOf(at), [...(modules.get(directoryOf(at)) ?? []), at]);
  }

  /** The rows beneath a directory; `listed` is false beneath one that mirrors another. */
  const beneath = (directory: string, listed: boolean): Row[] => {
    const rows: Row[] = [];
    const isOpen = (at: string): boolean => listed && places?.all.has(at) === true;
    for (const at of inside.get(directory) ?? []) {
      const own = ownOf(at);
      const mirrored = listed ? places?.mirrors.get(at) : undefined;
      const children = beneath(at, listed && mirrored === undefined);
      const label = own === ownOf(directory) ? "" : own;
      if (label === "" && children.length === 0 && mirrored === undefined && !isOpen(at)) continue;
      const [only] = children;
      // A directory that only leads to one row, and says nothing itself, shares it.
      if (places !== null && label === "" && mirrored === undefined && children.length === 1 && only!.many !== true) {
        rows.push({ name: `${leafOf(at)}/${only!.name}`, label: only!.label, children: only!.children });
        continue;
      }
      rows.push({ name: `${leafOf(at)}/${mirrored === undefined ? "" : ` (mirrors ${mirrored}/)`}`, label, children, ...patternOf(directoryModule(at), (contract) => `${leafOf(directoryOf(contract))}/`) });
    }
    for (const at of modules.get(directory) ?? []) {
      const own = setting(at);
      const label = own === ownOf(directory) ? "" : own;
      if (label !== "" || isOpen(at)) rows.push({ name: leafOf(at), label, children: [], ...(isOpen(at) ? { open: true } : {}), ...patternOf(at, leafOf) });
    }
    return companions(together(rows)).sort((a, b) => a.name < b.name ? -1 : 1);
  };

  const top = ownOf("");
  return { name: `${espalierRoot}/`, label: top === "🔒" ? top : "", children: beneath("", true) };
}

const fenced = (lines: readonly string[]): string => `\`\`\`text\n${lines.join("\n")}\n\`\`\``;

/** That the espaliers beneath this one answer for themselves; one is added or removed far less often than a rule. */
const ofNested = (nested: readonly string[]): string[] => nested.length === 0 ? []
  : [wrap(`This map covers this espalier alone. ${nested.length === 1 ? "A nested espalier has rules and a map of its own" : "Nested espaliers have rules and maps of their own"}: ${[...nested].sort().map((at) => `\`${at}/\``).join(", ")}.`)];

/**
 * Members that answer otherwise than their folder say so in their own modules,
 * so many of one pattern are one row, which the next one leaves as it is:
 * giving each finished file a setting is ordinary work too.
 */
function together(rows: Row[]): Row[] {
  const members = new Map<string, Row[]>();
  for (const row of rows) {
    if (row.pattern === undefined || row.label === "" || row.children.length > 0) continue;
    const key = `${row.pattern}\n${row.label}`;
    members.set(key, [...(members.get(key) ?? []), row]);
  }
  const many = [...members.values()].filter((group) => group.length >= MANY_MEMBERS);
  const dropped = new Set(many.flat());
  return [...rows.filter((row) => !dropped.has(row)), ...many.map(([first]) => ({ name: `members of ${first!.pattern!} that say so`, label: first!.label, children: [], many: true as const }))];
}

/**
 * File patterns that take the same name in one directory, such as
 * `[component].tsx` and `[component].anchors.ts`, are one row with a list of
 * their extensions, since whoever adds a member names it once.
 */
function companions(rows: Row[]): Row[] {
  const joined = new Map<string, { row: Row; extensions: string[] }>();
  const kept: Row[] = [];
  for (const row of [...rows].sort((a, b) => a.name < b.name ? -1 : 1)) {
    const stem = placeStem(row.name);
    const extensions = row.open !== true ? null : /^\.(?:\{([^[\]{}]*)\}|([^[\]{}]+))\.mjs$/.exec(row.name.slice(stem.length));
    if (extensions === null) { kept.push(row); continue; }
    const key = `${stem}\n${row.label}`;
    const first = joined.get(key);
    if (first === undefined) {
      const entry = { row, extensions: [extensions[1] ?? extensions[2]!] };
      joined.set(key, entry);
      kept.push(row);
      continue;
    }
    first.extensions.push(extensions[1] ?? extensions[2]!);
    first.row.name = `${stem}.{${first.extensions.join(",")}}.mjs`;
  }
  return kept;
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

/** Whether `build` has mapped this espalier since it was upgraded. */
export const guideHasMap = (guide: string | null): boolean => guide !== null && guide.includes(BEGIN) && !guide.includes(PENDING);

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
