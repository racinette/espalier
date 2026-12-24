export const description = "reading an espalier written before `needsApproval`";

export const guidance = `Holds the one table from the exports \`needsApproval\` replaced to what they say now,
and what counted as an exception without saying so. \`compile.ts\` hands it each
module it reads when asked to, and takes the translated settings back; so
\`lint --base\`, which reads a revision this way, and \`migrate\`, which rewrites
modules by what was found, follow the same table. Each layer is judged and
translated by itself, since a base may be upgraded before or after the project
that extends it. A freeze or a seal on a pattern becomes a \`beforeRelease\`, whose
source \`migrateApproval.ts\` writes. The lock that
covered a module before is answered here too, only so that \`migrate\` can say
what a project loses. Rewriting source text is \`migrateApproval.ts\`'s, never
done here. Specified in \`docs/cli/migrate/README.MD\` "\`needsApproval\`".`;
