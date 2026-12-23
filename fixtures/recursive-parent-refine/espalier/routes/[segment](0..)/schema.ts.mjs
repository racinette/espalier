export const instanceOf = null;
export const description = "the schema";
export function lint({ emit }) { emit({ code: "ran_contract_schema", message: "ran", severity: "info" }); }
