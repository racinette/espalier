export const aggregate = true;
export const targets = ["schema.ts", "queries.ts"];
export const description = "queries read what the schema admits";
export const guidance = "Every field a query reads is a field of `Request`.";
