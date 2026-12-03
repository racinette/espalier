export const description = "the route";
export function lint({ emit }) {
  emit({ code: "ran_contract_route", message: "ran", severity: "info" });
}
