export const instanceOf = "[module].ts.mjs";
export const description = "checking a change against the last release";

export const guidance = `Finds the last release from \`lint.released\`, lists what a \`beforeRelease\` is asked, and
tells the new findings from those the base revision has. \`docs/RELEASES.MD\` is the
specification. A release and the base revision are files here, listed from git and
never written out or compiled, since a release can be large and its rules do not
count: the working tree's rules judge every side. What cannot be found out stops the
run, and only "nothing was released yet" lets it pass, since a check that quietly
compared nothing would look like one that found nothing. Running the checks is
\`lint.ts\`'s, and reading a side while they run is \`execution.ts\`'s.`;
