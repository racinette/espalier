export const instanceOf = "[module].ts.mjs";
export const description = "reading a base revision from git";

export const guidance = `The one module that runs git, for \`lint --base\`, and for the branch
\`migrate\` suggests as \`lint.main\`: the repository walk stays a pure function
of the working tree, and nothing else may import this. A branch that cannot be told
is null, since \`migrate\` only suggests one. Every other git failure becomes \`base_unreadable\` through \`fail\`, never a
silent empty answer, because a check that quietly read nothing would pass.
Working-tree content is hashed by git itself, with the repository's filters,
so a line-ending conversion is never reported as an edit.
\`docs/LOCKS.MD\` "Checking against a base revision" is the specification.`;
