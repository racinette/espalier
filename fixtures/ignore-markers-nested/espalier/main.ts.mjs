export const description = "the application entry point";

export const guidance = `Wire the packages together and nothing else.`;

export async function lint({ emit }) {
  emit({ code: "root_note", severity: "warning", message: "the root espalier's warning", line: 2 });
  // Attached to a file the child governs, which this espalier does not.
  emit({ path: "packages/web/index.ts", code: "root_reach", severity: "warning", message: "the root espalier, reporting inside the child", line: 3 });
}
