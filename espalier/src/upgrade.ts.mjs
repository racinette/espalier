export const description = "reading an espalier written before `protection`";

export const guidance = `Holds the one table from the exports \`protection\` replaced to what they say now,
and what counted as an exception without saying so. \`compile.ts\` hands it each
module it reads when asked to, and takes the translated settings back; so
\`lint --base\`, which reads a revision this way, and \`migrate\`, which rewrites
modules by what was found, follow the same table. A layer is judged by itself,
since a base may be upgraded before or after the project that extends it.
A setting is translated along the order \`protection.ts\` gives today. The order
locks had before is kept here too, only so that \`migrate\` can say where the two
differ. Rewriting source text is \`migrate.ts\`'s, never
done here. Specified in \`docs/cli/migrate/README.MD\` "\`protection\`".`;
