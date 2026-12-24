export const description = "checks against the last release: beforeRelease, and what counts as a release";

export const guidance = `Specifies \`beforeRelease\` and \`lint.released\`: when a check runs, what it
receives, what counts as a release, and which findings are new. It opens with the
problem in plain words and one example, for a reader who has not met it. The exports
are listed in TYPES.MD, and the reasons for this shape are in \`design/RELEASES.MD\`.
A test runs the example of a released directory from this page.`;
