export const instanceOf = "[module].ts.mjs";
export const description = "checking a change against what needs approval at a base revision";

export const guidance = `Judges a change against a base revision: the espalier and the files by what
needed approval there, so a change cannot free what it edits.
\`docs/APPROVAL.MD\` "Checking against a base revision" is the
specification. Approval that a change takes away is a finding of its own,
wherever it goes: a setting taken back or removed, a nearer one that says no, a
file that leaves its group or the espalier, a nested espalier that begins or ends.
The base is opened as a repository of its own from a temporary
copy, so ownership and settings are answered by the same code as
everywhere else; nothing here re-derives them. Of an espalier that extends another,
only the project's own layer is compared, by the project's own settings, never the
merged tree: an edit to a base is its developer's, whichever way \`extends\`
reaches it, and is not a project's to report. The revision is still read with
its bases, since their rules say which files its modules govern. What a change does to
the last release is \`releases.ts\`'s. Files on both sides
are classified by the base revision's espalier, since that is what a change is
judged by. A module is compared together with every
repository file it imports, read with \`es-module-lexer\`, never with patterns
over source text: a guessed import graph is a check with a hole in it. The
temporary copy is always removed, whatever the outcome.`;
