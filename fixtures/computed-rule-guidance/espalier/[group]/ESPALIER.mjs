export function description({ config, pattern, path, captures, needsApproval }) {
  if (pattern !== "[group]" || path !== null || Object.keys(captures).length) throw new Error("dynamic directory context");
  return `operation group (${needsApproval.rules ? "asks" : "free"})`;
}
