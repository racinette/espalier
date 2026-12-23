export const instanceOf = "[module].ts.mjs";
export function description({ config, pattern, path, captures, protection }) {
  if (pattern !== "flights/search.ts" || path !== pattern || captures.group !== "flights" || captures.module !== "search") throw new Error("named file context");
  return `flight search (${protection})`;
}
export function guidance({ config, pattern, path, captures, protection }) {
  return `Local ${pattern}; path=${path}; captures=${JSON.stringify(captures)}; ${protection}.`;
}
export function lint({ emit }) {
  emit({ code: "local", message: "Local obligation." });
}
