export const targets = ["route.ts", "components/*.ts"];

export function lint({ captures, emit }) {
  emit({ code: "ran_captures", message: JSON.stringify(captures), severity: "info" });
}
