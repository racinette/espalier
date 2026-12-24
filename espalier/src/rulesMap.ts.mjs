export const description = "the map of which rules need approval, and the guide that carries it";

export const guidance = `Two things: the section, which holds what each layer represents and the
map, drawn from the project's own \`needsApproval\` and from the places
\`places.ts\` finds, and the text of the guide at the espalier's
root with that map in it. \`init\`, \`migrate\` and \`build\` all take the guide's text
from here, so none of them undoes what another wrote. Nothing here writes a file.
Specified in \`docs/APPROVAL.MD\` "The rules map" and \`docs/cli/build/README.MD\`.`;
