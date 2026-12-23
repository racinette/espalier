export function guidance({ config, pattern, path, captures, protection }) {
  return `Policy ${pattern}; path=${path}; captures=${JSON.stringify(captures)}; ${protection}.`;
}
export function lint({ emit }) {
  emit({ code: "policy", message: "Flight policy." });
}
