export const instanceOf = "[module].ts.mjs";
export const description = "the lint context handed to rules";

export const guidance = `Built once and used by both the runner and the programmatic API, because
\`docs/API.MD\` promises a rule fails under test for the reason it fails in
production. Two implementations would make that a coincidence. \`createEmit\`
holds one invocation's findings until its caller calls \`settle\`, so that a
repeat forbidding a marker to ignore a finding still reaches the first copy;
every caller settles once the invocation ends, whether it returned or threw.`;
