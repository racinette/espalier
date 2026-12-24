export const instanceOf = "[module].ts.mjs";
export const description = "what lint and explain both work from";

export const guidance = `Joins the config, the walk and the compiled espalier into one object: the
visible set, what excluded everything else, and who owns each path. A layer
checked by its rules alone is opened without reading a file, since the ignore
file it names is its projects'. It also
answers whether an espalier is nested, by asking the enclosing espalier's walk
about the one path down to it with the same rules and loaders \`openConfig\`
uses, never by walking that espalier's whole tree. A config the espalier above
it ignores as content is skipped and never read, so whether a config is data
is always decided by the espalier above it, not by the config. Nothing
below it reaches back up, and a change that would need it to is a change to
think about twice.`;
