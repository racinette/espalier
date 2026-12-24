export const instanceOf = "[module].ts.mjs";
export function description({ config, pattern, path, captures, needsApproval }) {
  if (pattern !== "flights/search.ts" || path !== pattern || captures.group !== "flights" || captures.module !== "search") throw new Error("named file context");
  return `flight search (${needsApproval.rules ? "asks" : "free"})`;
}
export function guidance({ config, pattern, path, captures, needsApproval }) {
  return `Local ${pattern}; path=${path}; captures=${JSON.stringify(captures)}; ${needsApproval.rules ? "asks" : "free"}.`;
}
export function lint({ emit }) {
  emit({ code: "local", message: "Local obligation." });
}
