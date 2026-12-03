export const aggregate = true;
export const targets = ["schema.ts", "queries.ts", "components/*.ts"];

export function lint({ matches, patterns, emit }) {
  emit({ code: "ran_endpoint", message: matches.map((match) => match.path).join(" "), severity: "info", metadata: { patterns } });
}
