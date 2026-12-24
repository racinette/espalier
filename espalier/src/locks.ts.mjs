export const instanceOf = "[module].ts.mjs";
export const description = "checking a change against the locks, frozen files and append-only collections of a base revision";

export const guidance = `Judges a change against a base revision: the espalier by the locks in force
there, so a change cannot unlock what it edits, and the files by what was
frozen there. \`docs/LOCKS.MD\` "Checking against a base revision" is the
specification. The base is opened as a repository of its own from a temporary
copy, so ownership and freezing are answered by the same code as
everywhere else; nothing here re-derives them. Of an espalier that extends another,
only the project's own layer is compared, by the project's own locks, never the
merged tree: an edit to a base is its developer's, whichever way \`extends\`
reaches it, and is not a project's to report. The revision is still read with
its bases, since their rules say which files its modules govern and which
collections are append-only. Which members of an append-only collection are
old is asked of the commit where the branch left \`lint.main\`, never of that
branch's tip, which may hold members this one has not seen; whether one changed
is asked of the revision \`--base\` names as well, so an approved edit is not
reported by every later commit. Files on both sides
are classified by the base revision's espalier, since that is what a change is
judged by. A module is compared together with every
repository file it imports, read with \`es-module-lexer\`, never with patterns
over source text: a guessed import graph is a lock with a hole in it. The
temporary copy is always removed, whatever the outcome.`;
