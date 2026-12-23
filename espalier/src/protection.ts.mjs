export const description = "which `protection` applies to a module, a directory or a file";

export const guidance = `Holds the one order in which modules speak for a place, and the one answer read
from it: \`settle\` for the setting, \`refusesFile\` for whether a file may be
added. The rule side reads the order along authored paths, here; the file side
reads it along repository paths, in \`match.ts\`, which resolves them, and both
hand it to the same two functions. Layers are never merged first: each answers
by its own statements and the strictest answer holds. Specified in
\`docs/LOCKS.MD\`, with the reasons in \`design/PROTECTION.MD\`.`;
