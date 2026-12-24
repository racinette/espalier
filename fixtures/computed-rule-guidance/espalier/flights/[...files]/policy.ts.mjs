export function guidance({ config, pattern, path, captures, needsApproval }) {
  return `Policy ${pattern}; path=${path}; captures=${JSON.stringify(captures)}; ${needsApproval.rules ? "asks" : "free"}.`;
}
export function lint({ emit }) {
  emit({ code: "policy", message: "Flight policy." });
}
