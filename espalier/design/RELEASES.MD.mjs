export const description = "checks against the last release: beforeRelease, and what counts as released";

export const guidance = `\`beforeRelease\` lets a rule judge a change to something already released, and
\`lint.released\` says what counts as a release. Together they take the place of
\`appendOnly\`, \`lint.main\` and \`lint.bases\`. None of this is built yet: \`docs/\`
specifies what the tool does. This document holds the design, the reason for
each choice, and its known limits.`;
