export const aggregate = true;
export const targets = ["page.tsx"];
export function lint({ matches, emit }) {
  emit({ code: "level", message: JSON.stringify(matches.map((match) => [match.path, match.captures])), severity: "info" });
}
