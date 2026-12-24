export const instanceOf = "[module].ts.mjs";
export const description = "which files, aggregates and groups a rule's checks run on";

export const guidance = `Turns a set of files into the invocations of a check: one for each file a rule or a
constraint applies to, one for each aggregate, and one for each group. \`lint.ts\` asks
it for the working tree's files and \`releases.ts\` for those of a revision, by the same
rules, so the two sides of a \`beforeRelease\` are told apart by their files alone. It
is pure: it reads no file, runs no rule, and takes ownership from \`match.ts\`.`;
