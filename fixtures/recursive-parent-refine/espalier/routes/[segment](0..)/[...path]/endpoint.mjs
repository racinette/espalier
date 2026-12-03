export const aggregate = true;
export const targets = ["schema.ts", "route.ts"];
export function lint({ matches, emit }) { emit({ code: "ran_endpoint", message: JSON.stringify(matches.map((match) => match.path)), severity: "info" }); }
