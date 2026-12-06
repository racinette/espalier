export const instanceOf = "[module].ts.mjs";
export const description = "ignoring a warning at the site";

export const guidance = `Finds the ignore markers in the governed files \`lint\` already holds in its
snapshot, and applies them to one espalier's collected issues, once, after
every check has run. It reads no file of its own, and skips a file \`build\`
wrote. Only a rule's warning or info is ever ignored; errors and built-in
issues never are, except the opt-out of a file naming the two built-in
marker codes. Unused markers are reported only for a complete run, since a
rule may attach an issue to any path and a scoped run cannot say none did.
This file spells the marker names in pieces so that it does not carry one
itself. See \`docs/cli/lint/README.MD\` "Ignoring a warning".`;
