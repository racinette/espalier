export const aggregate = true;
export const targets = ["schema.ts", "queries.ts"];
export function lint({ matches, emit }) {
  emit({ code: "endpoint", message: JSON.stringify(matches.map((match) => [match.path, match.captures])), severity: "info" });
}
