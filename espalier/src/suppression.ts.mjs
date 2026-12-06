export const instanceOf = "[module].ts.mjs";
export const description = "ignoring a warning at the site";

export const guidance = `Finds the ignore markers in the governed files \`lint\` already holds in its
snapshot, and applies them to one espalier's collected issues, once, after
every check has run. It reads no file of its own, and skips a file \`build\`
wrote. Only a rule's warning or info, and only one its rule does not mark
\`ignorable: false\`, is ever ignored; errors and built-in issues never are,
except the opt-out of a file naming the two built-in warning codes about
markers, which never covers \`forbidden_ignore\`. Each code a marker names is
judged on its own against what is reported at its site. Unused markers are
reported only for a complete run, since a rule may attach an issue to any
path and a scoped run cannot say none did; a forbidden marker is reported by
every run, since the issue it names was reported by that run. This file
spells the marker names in pieces so that it does not carry one itself. See
\`docs/cli/lint/README.MD\` "Ignoring a warning".`;
