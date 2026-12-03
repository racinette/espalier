export const guidance = "The root handler answers health checks and nothing else.";
export function lint({ emit }) {
  emit({ code: "ran_parent_route", message: "ran", severity: "info" });
}
