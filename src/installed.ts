// Which espalier a project runs, as its folder and its manifests have it: the
// check `migrate` makes before it writes what an older release would misread.
// docs/cli/migrate/README.MD "An older espalier".

import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { PACKAGE_ROOT } from "./version.js";

/** The first release that reads `protection`; an older one skips it. */
export const PROTECTION_RELEASE = "0.18.0";

const before = (major: number, minor: number): boolean => {
  const [first, second] = PROTECTION_RELEASE.split(".").map(Number) as [number, number];
  return major < first || (major === first && minor < second);
};

/** The numbers a version starts with, or a range that stays beside one; null for any other range. */
function pinned(range: string): boolean {
  const version = /^(?:npm:espalier@)?\s*[~^=v]*\s*(\d+)(?:\.(\d+))?(?:\.[\dx*]+)?(?:-[\w.]+)?$/.exec(range.trim());
  // A bare major, such as "0", takes in later releases.
  return version !== null && version[2] !== undefined && before(Number(version[1]), Number(version[2]));
}

/**
 * What would run an older espalier in a project: the one its folder resolves,
 * and the version the nearest manifest that names espalier asks for. Each is
 * said with where it was found. docs/cli/migrate/README.MD "An older espalier".
 */
export function olderEspaliers(root: string): string[] {
  const found: string[] = [];
  const read = (file: string): Record<string, unknown> | null => {
    try { return JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>; } catch { return null; }
  };
  const shown = (file: string): string => path.relative(root, file).split(path.sep).join("/");
  let installed = false;
  let asked = false;
  for (let directory = root; ; directory = path.dirname(directory)) {
    const folder = path.join(directory, "node_modules", "espalier");
    if (!installed && existsSync(path.join(folder, "package.json"))) {
      installed = true;
      const version = /^(\d+)\.(\d+)\./.exec(String(read(path.join(folder, "package.json"))?.["version"]));
      // A checkout linked into a project is the one that runs, whatever it calls itself.
      if (version !== null && before(Number(version[1]), Number(version[2])) && realpathSync(folder) !== realpathSync(PACKAGE_ROOT)) {
        found.push(`${shown(folder)} is ${version.input}`);
      }
    }
    const manifest = asked ? null : read(path.join(directory, "package.json"));
    for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      const range = (manifest?.[field] as Record<string, unknown> | undefined)?.["espalier"];
      if (typeof range !== "string") continue;
      asked = true;
      if (pinned(range)) found.push(`${shown(path.join(directory, "package.json"))} asks for ${range} in ${field}`);
    }
    if (path.dirname(directory) === directory) return found;
  }
}
