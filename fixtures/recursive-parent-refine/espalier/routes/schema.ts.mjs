export const guidance = "The root schema admits every query.";
export function lint({ emit }) { emit({ code: "ran_parent_schema", message: "ran", severity: "info" }); }
