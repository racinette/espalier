export const targets = ["**/chart.ts"];

export function lint({ captures, emit }) {
  emit({ code: "ran_above", message: JSON.stringify(captures), severity: "info" });
}
