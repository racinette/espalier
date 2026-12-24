export const description = "whether a module added to an espalier leaves its rules holding";

export const guidance = `Answers one question about an espalier and a module added to it: whether every
rule there still holds as before, the module is a rule of its own, or it takes
something away from a rule. \`classifier\` is the only place that decides it, so
what a project may add to its base and what its own settings ask approval for
cannot drift apart. The espalier's compiled tree answers what would own a path,
through \`match.ts\`'s \`selectChild\`, so this agrees with ownership without
matching again. Which names are members of which pattern is not decided here:
\`compile.ts\` makes a name an instance where instances are composed, and refuses
a wrong one, declared or not. \`checkOverlay\` turns the answers into refusals
for an espalier that extends another: a rule of its own is a layer's to add and
not a project's, and taking something from a base's rule is neither's. No
\`needsApproval\` is read for it.`;
