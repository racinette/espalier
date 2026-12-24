export const description = "which `needsApproval` applies to a module, a directory or a file";

export const guidance = `Holds the one order in which modules speak for a place: a module itself, then
each directory above it. Rules and files are two questions, each answered by the
nearest module that states its key, so nothing here may derive one from the
other. A pattern never speaks for its members, and only a module of one thing
states \`files\`. Only the espalier a command runs on is asked: a base's
statements guard the base's own source, so nothing here may read another
layer's. The rule side reads the order along authored paths, here; the file side
reads it along repository paths, in \`match.ts\`, which resolves them. Specified in
\`docs/APPROVAL.MD\`, with the reasons in \`design/APPROVAL.MD\`.`;
